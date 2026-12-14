-- Consumo de Supabase por día y reporte mensual (14/dic/2026)
--
-- Supabase no da el consumo de la factura por API; los registros de tráfico
-- (7 días en Pro) sí dicen qué archivo se pidió. Cada noche la función
-- uso-supabase lee las últimas 24 h, calcula los bytes servidos por bucket
-- (descargas completas × tamaño del archivo + pedazos con Range) y llama a
-- registrar_uso_supabase. El día 1 manda a los admins el total del mes.
-- Es el tráfico de ARCHIVOS (fotos, videos, reels); el total de la factura
-- también incluye la API de datos, que pesa poco al lado de los videos.

create table if not exists public.uso_supabase_diario (
  fecha            date primary key,
  bytes_archivos   bigint not null default 0,
  por_bucket       jsonb not null default '{}'::jsonb,
  peticiones       integer not null default 0,
  desde_cache      integer not null default 0,
  storage_bytes    bigint,
  db_bytes         bigint,
  created_at       timestamptz not null default now()
);

alter table public.uso_supabase_diario enable row level security;
drop policy if exists uso_supabase_admin on public.uso_supabase_diario;
create policy uso_supabase_admin on public.uso_supabase_diario for select to authenticated
  using (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'));
revoke all on public.uso_supabase_diario from anon;
revoke insert, update, delete on public.uso_supabase_diario from authenticated;

-- p_completas: [{bucket, nombre, n}] descargas completas (HTTP 200)
-- p_rangos:    [{bucket, bytes}]     bytes servidos en pedazos (HTTP 206)
create or replace function public.registrar_uso_supabase(
  p_fecha date, p_completas jsonb, p_rangos jsonb, p_peticiones integer, p_desde_cache integer
) returns jsonb
language plpgsql security definer set search_path = public, storage
as $$
declare
  v_por jsonb;
  v_total bigint;
begin
  with completas as (
    select c->>'bucket' as bucket, c->>'nombre' as nombre, (c->>'n')::bigint as n
    from jsonb_array_elements(coalesce(p_completas, '[]'::jsonb)) c
  ), bytes_completas as (
    select c.bucket, sum(c.n * coalesce((o.metadata->>'size')::bigint, 0)) as bytes
    from completas c
    left join storage.objects o on o.bucket_id = c.bucket and o.name = c.nombre
    group by c.bucket
  ), bytes_rangos as (
    select r->>'bucket' as bucket, sum((r->>'bytes')::bigint) as bytes
    from jsonb_array_elements(coalesce(p_rangos, '[]'::jsonb)) r group by 1
  ), juntos as (
    select bucket, sum(bytes) as bytes from (
      select * from bytes_completas union all select * from bytes_rangos
    ) x group by bucket
  )
  select coalesce(jsonb_object_agg(bucket, bytes), '{}'::jsonb), coalesce(sum(bytes), 0)
    into v_por, v_total from juntos where bytes > 0;

  insert into public.uso_supabase_diario (fecha, bytes_archivos, por_bucket, peticiones, desde_cache, storage_bytes, db_bytes)
  values (
    p_fecha, v_total, v_por, coalesce(p_peticiones, 0), coalesce(p_desde_cache, 0),
    (select coalesce(sum((metadata->>'size')::bigint), 0) from storage.objects),
    pg_database_size(current_database())
  )
  on conflict (fecha) do update set
    bytes_archivos = excluded.bytes_archivos, por_bucket = excluded.por_bucket,
    peticiones = excluded.peticiones, desde_cache = excluded.desde_cache,
    storage_bytes = excluded.storage_bytes, db_bytes = excluded.db_bytes, created_at = now();

  return jsonb_build_object('fecha', p_fecha, 'bytes', v_total, 'por_bucket', v_por);
end $$;

-- Totales de un mes (cualquier día del mes en p_mes).
create or replace function public.reporte_uso_supabase(p_mes date)
returns jsonb
language sql security definer set search_path = public
as $$
  with dias as (
    select * from public.uso_supabase_diario
    where fecha >= date_trunc('month', p_mes)::date and fecha < (date_trunc('month', p_mes) + interval '1 month')::date
  ), buckets as (
    select b.key as bucket, sum(b.value::bigint) as bytes
    from dias, jsonb_each_text(dias.por_bucket) b group by 1
  )
  select jsonb_build_object(
    'mes', to_char(p_mes, 'YYYY-MM'),
    'dias_medidos', (select count(*) from dias),
    'bytes_archivos', (select coalesce(sum(bytes_archivos), 0) from dias),
    'por_bucket', (select coalesce(jsonb_object_agg(bucket, bytes), '{}'::jsonb) from buckets),
    'peticiones', (select coalesce(sum(peticiones), 0) from dias),
    'storage_bytes', (select storage_bytes from dias order by fecha desc limit 1),
    'db_bytes', (select db_bytes from dias order by fecha desc limit 1)
  )
$$;

revoke all on function public.registrar_uso_supabase(date, jsonb, jsonb, integer, integer) from public, anon, authenticated;
revoke all on function public.reporte_uso_supabase(date) from public, anon, authenticated;
grant execute on function public.registrar_uso_supabase(date, jsonb, jsonb, integer, integer) to service_role;
grant execute on function public.reporte_uso_supabase(date) to service_role;

-- Crones: cada noche (00:20 hora de México) y el reporte el día 1 a las 9:00.
select cron.unschedule(jobname) from cron.job where jobname in ('uso-supabase-dia', 'uso-supabase-reporte');
select cron.schedule('uso-supabase-dia', '20 6 * * *', $c$
  select net.http_post(
    url:='https://ystxicgrryyzhrxinsbq.supabase.co/functions/v1/uso-supabase',
    headers:='{"Content-Type":"application/json","x-sync-secret":"valera-leads-sync-9f3a7c2e"}'::jsonb,
    body:='{"accion":"dia"}'::jsonb
  );
$c$);
select cron.schedule('uso-supabase-reporte', '0 15 1 * *', $c$
  select net.http_post(
    url:='https://ystxicgrryyzhrxinsbq.supabase.co/functions/v1/uso-supabase',
    headers:='{"Content-Type":"application/json","x-sync-secret":"valera-leads-sync-9f3a7c2e"}'::jsonb,
    body:='{"accion":"reporte"}'::jsonb
  );
$c$);

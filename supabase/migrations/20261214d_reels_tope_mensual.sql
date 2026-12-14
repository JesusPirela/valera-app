-- Tope mensual de tráfico de los reels (14/dic/2026, idea del dueño)
--
-- Para que los reels nunca hagan gastar más de lo que pagamos al mes:
--   · al llegar a DESCARGAS_GB en el mes se apagan las descargas (se pueden ver)
--   · al llegar a TOTAL_GB se pausan hasta el día 1 (los admins siempre los ven)
-- El consumo sale de uso_supabase_diario (lo mide cada noche uso-supabase), así
-- que va con hasta un día de atraso; el tope deja margen para eso.
-- El bloqueo lo hace la BASE (política de Storage): sin cupo nadie puede pedir
-- una URL firmada nueva, aunque se salte la app.

create or replace function public.reels_estado()
returns jsonb
language sql stable security definer set search_path = public
as $$
  with lim as (select 40::numeric as descargas_gb, 50::numeric as total_gb),
  mes as (
    select coalesce(sum((por_bucket->>'vu-reels')::bigint), 0) as bytes
    from public.uso_supabase_diario
    where fecha >= date_trunc('month', (now() at time zone 'America/Mexico_City'))::date
  )
  select jsonb_build_object(
    'gb_mes', round(mes.bytes / 1073741824.0, 2),
    'descargas_gb', lim.descargas_gb,
    'total_gb', lim.total_gb,
    'descargas', mes.bytes < lim.descargas_gb * 1073741824,
    'ver', mes.bytes < lim.total_gb * 1073741824,
    'reanuda', to_char(date_trunc('month', (now() at time zone 'America/Mexico_City')) + interval '1 month', 'YYYY-MM-DD')
  ) from mes, lim
$$;

create or replace function public.reels_permitido()
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin')
      or coalesce((public.reels_estado()->>'ver')::boolean, true)
$$;

revoke all on function public.reels_estado(), public.reels_permitido() from public, anon;
grant execute on function public.reels_estado(), public.reels_permitido() to authenticated, service_role;

-- La política de lectura de los archivos ahora exige cupo.
drop policy if exists vu_reels_archivos_ver on storage.objects;
create policy vu_reels_archivos_ver on storage.objects for select to authenticated
  using (bucket_id = 'vu-reels'
         and exists (select 1 from public.profiles p where p.id = (select auth.uid())
                     and p.role not in ('aliado_admin', 'aliado_agente'))
         and public.reels_permitido());

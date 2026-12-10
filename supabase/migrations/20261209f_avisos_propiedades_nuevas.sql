-- Avisos de propiedad nueva: uno por cada subida, y RESUMEN cuando son muchas.
--
-- Reemplaza el resumen fijo de 10:00 y 17:00 (20261209b). Lo pidió el usuario:
-- "que siga avisando cada que subimos, y si son muchas que haga un resumen:
-- hoy se subieron 30 propiedades para que las subas". Y que a nadie le lleguen
-- 200 de golpe.
--
-- Reglas (cron cada 10 min):
--   · Solo de 8:00 a 21:00 (México). Lo de la noche espera y sale en la
--     mañana como UN resumen.
--   · 3 o menos pendientes  → un aviso por propiedad (como antes).
--   · Más de 3              → un solo aviso: "Se subieron N propiedades…".
--   · Tope del día: tras 8 propiedades avisadas una por una, todo va en
--     resumen, y entre resúmenes pasan al menos 45 min (mientras, se juntan).
-- Exclusivas: siguen con su aviso propio en el disparador.
--
-- Reversión:
--   select cron.unschedule('avisos-propiedades-nuevas');
--   drop function public.avisar_propiedades_nuevas(); drop table public.avisos_props_nuevas;

create table if not exists public.avisos_props_nuevas (
  propiedad_id uuid primary key references public.propiedades(id) on delete cascade,
  avisada_at   timestamptz not null default now(),
  modo         text not null default 'semilla'  -- semilla | individual | resumen
);
alter table public.avisos_props_nuevas enable row level security;

-- Lo que ya está en el catálogo no es nuevo.
insert into public.avisos_props_nuevas (propiedad_id, modo)
select id, 'semilla' from public.propiedades
 where estado = 'disponible' and not coalesce(es_inventario, false)
on conflict do nothing;

create or replace function public.avisar_propiedades_nuevas()
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  c_max_individual_dia constant int := 8;
  c_min_entre_resumenes constant interval := interval '45 minutes';
  v_hora int := extract(hour from (now() at time zone 'America/Mexico_City'));
  v_inicio_dia timestamptz := date_trunc('day', now() at time zone 'America/Mexico_City') at time zone 'America/Mexico_City';
  v_ids uuid[];
  v_n int;
  v_individuales_hoy int;
  v_ultimo_resumen timestamptz;
  v_hoy_total int;
begin
  if v_hora < 8 or v_hora >= 21 then
    return;
  end if;

  select array_agg(p.id order by p.created_at) into v_ids
    from public.propiedades p
   where p.estado = 'disponible'
     and not coalesce(p.es_inventario, false)
     and not coalesce(p.exclusiva, false)
     and not exists (select 1 from public.avisos_props_nuevas a where a.propiedad_id = p.id);
  v_n := coalesce(array_length(v_ids, 1), 0);
  if v_n = 0 then
    return;
  end if;

  select count(*) into v_individuales_hoy from public.avisos_props_nuevas
   where modo = 'individual' and avisada_at >= v_inicio_dia;

  if v_n <= 3 and v_individuales_hoy + v_n <= c_max_individual_dia then
    -- Uno por propiedad, como siempre.
    insert into public.notificaciones (user_id, propiedad_id, titulo, mensaje, tipo, leida, push_enviado)
    select pr.id, p.id,
           '🏠 Nueva propiedad disponible',
           'Se subió: ' || coalesce(p.titulo, 'Propiedad') || ' (' || coalesce(p.codigo, '—') || ')' ||
             coalesce(' en ' || nullif(trim(p.direccion), ''), '') || '. ¡Ya la puedes publicar!',
           'nueva_propiedad', false, false
      from public.propiedades p
     cross join public.profiles pr
     where p.id = any(v_ids)
       and pr.role in ('nuevo', 'prospectador', 'prospectador_plus', 'supervisor', 'asesor', 'gerente')
       and coalesce(pr.activo, true);
    insert into public.avisos_props_nuevas (propiedad_id, modo)
    select unnest(v_ids), 'individual' on conflict do nothing;
    return;
  end if;

  -- Resumen. Si hubo uno hace poco, se espera a que se junten más.
  select max(created_at) into v_ultimo_resumen from public.notificaciones
   where tipo = 'nueva_propiedad' and propiedad_id is null and created_at >= v_inicio_dia;
  if v_ultimo_resumen is not null and v_ultimo_resumen > now() - c_min_entre_resumenes then
    return;
  end if;

  select count(*) into v_hoy_total from public.avisos_props_nuevas
   where modo in ('individual', 'resumen') and avisada_at >= v_inicio_dia;

  insert into public.notificaciones (user_id, titulo, mensaje, tipo, accion_url, leida, push_enviado)
  select pr.id,
         '🏠 Se subieron ' || v_n || ' propiedades nuevas para que las publiques',
         case when v_hoy_total > 0
              then 'Con estas van ' || (v_hoy_total + v_n) || ' hoy. '
              else '' end ||
           'Entra a Propiedades y elige cuáles publicar. Las que le quedan a tus clientes te las avisamos aparte, con su nombre.',
         'nueva_propiedad', '/(prospectador)/propiedades', false, false
    from public.profiles pr
   where pr.role in ('nuevo', 'prospectador', 'prospectador_plus', 'supervisor', 'asesor', 'gerente')
     and coalesce(pr.activo, true);
  insert into public.avisos_props_nuevas (propiedad_id, modo)
  select unnest(v_ids), 'resumen' on conflict do nothing;
end;
$function$;

revoke execute on function public.avisar_propiedades_nuevas() from public, anon, authenticated;

-- Fuera el resumen fijo de 10:00/17:00; entra el de cada 10 min.
do $$ begin perform cron.unschedule('resumen-propiedades-nuevas'); exception when others then null; end $$;
select cron.schedule('avisos-propiedades-nuevas', '*/10 * * * *', $$ select public.avisar_propiedades_nuevas(); $$);

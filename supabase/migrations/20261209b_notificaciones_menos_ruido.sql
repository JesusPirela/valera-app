-- Notificaciones: menos ruido para que se lea lo importante.
--
-- Medido (30 días al 9/dic/2026, sin admins): 25,452 avisos de
-- 'nueva_propiedad' con 4% leídos y 1,564 de 'bajada_precio' con 3%. Cada uno
-- era además un PUSH a ~100 celulares. Con tanto ruido tampoco se leían los
-- importantes: 'alarma_lead' y 'nuevo_cliente' tenían 0% leídos.
--
-- Cambios:
--   1. Propiedad nueva: ya no un aviso por propiedad a todos. Un RESUMEN a las
--      10:00 y 17:00 (hora de México). Las que le quedan a un cliente ya las
--      avisa alertas-match-clientes, con nombre del cliente.
--   2. Bajada de precio: solo a quien PUBLICÓ esa propiedad en los últimos 60
--      días: es quien tiene un anuncio con el precio viejo que corregir.
--   3. Exclusivas: sin cambio (0 en 30 días, no son ruido).
--
-- Reversión: correr supabase/migrations/revertir/20261209b_original.sql y
--   select cron.unschedule('resumen-propiedades-nuevas');

-- 1a) El disparador deja solo la rama de exclusivas.
create or replace function public.notify_prospectadors_nueva_propiedad()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  if new.es_inventario then
    return new;
  end if;
  if tg_op = 'UPDATE' and coalesce(old.es_inventario, false) = false then
    return new;
  end if;

  if new.exclusiva then
    insert into notificaciones (user_id, propiedad_id, titulo, mensaje, tipo)
    select p.id, new.id,
      '★ Propiedad exclusiva disponible',
      'Nueva exclusiva: ' || new.titulo || ' (' || coalesce(new.codigo, '—') || ') en ' || new.direccion,
      'exclusiva'
    from profiles p
    where p.role in ('prospectador_plus', 'supervisor', 'asesor',
                     'aliado_admin', 'aliado_agente');
  end if;
  -- Las demás ya no avisan una por una: ver resumen_propiedades_nuevas().
  return new;
end;
$function$;

-- 1b) Las filas que sembró 20261209_alertas_match_clientes (todo el catálogo
--     de ese día) llevan la hora de la migración. Se les pone su fecha real
--     para que el primer resumen no diga "2,333 propiedades nuevas".
update public.alertas_match_props a
   set procesada_at = p.created_at
  from public.propiedades p
 where p.id = a.propiedad_id
   and a.procesada_at = (select min(procesada_at) from public.alertas_match_props);

-- 1c) El resumen. "Nueva" = apareció en el catálogo (la revisó
--     alertas-match-clientes), aunque se haya creado antes como inventario.
create or replace function public.resumen_propiedades_nuevas()
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_hora  int := extract(hour from (now() at time zone 'America/Mexico_City'));
  v_desde timestamptz;
  v_venta int;
  v_renta int;
  v_total int;
  v_cuando text;
begin
  -- 10:00 cubre desde las 17:00 de ayer; 17:00 cubre desde las 10:00.
  if v_hora < 12 then
    v_desde := now() - interval '17 hours'; v_cuando := 'desde ayer en la tarde';
  else
    v_desde := now() - interval '7 hours';  v_cuando := 'desde la mañana';
  end if;

  select count(*) filter (where p.operacion = 'venta'),
         count(*) filter (where p.operacion = 'renta'),
         count(*)
    into v_venta, v_renta, v_total
    from public.alertas_match_props a
    join public.propiedades p on p.id = a.propiedad_id
   where a.procesada_at >= v_desde
     and p.estado = 'disponible'
     and not coalesce(p.exclusiva, false);

  if v_total = 0 then
    return;
  end if;

  insert into public.notificaciones (user_id, titulo, mensaje, tipo, accion_url, leida, push_enviado)
  select pr.id,
         '🏠 ' || v_total || case when v_total = 1 then ' propiedad nueva' else ' propiedades nuevas' end || ' en el catálogo',
         'Se subieron ' || v_cuando || ': ' || v_venta || ' en venta y ' || v_renta || ' en renta. ' ||
           'Las que le quedan a tus clientes te las avisamos aparte, con su nombre.',
         'nueva_propiedad',
         '/(prospectador)/propiedades',
         false, false
    from public.profiles pr
   where pr.role in ('prospectador', 'prospectador_plus', 'supervisor', 'asesor')
     and coalesce(pr.activo, true);
end;
$function$;

-- México no cambia de horario desde 2022: UTC-6 fijo. 16 UTC = 10:00, 23 UTC = 17:00.
select cron.schedule('resumen-propiedades-nuevas', '0 16,23 * * *', $$ select public.resumen_propiedades_nuevas(); $$);

-- 2) Bajada de precio: solo a quien la publicó (y la tiene anunciada con el
--    precio viejo).
create or replace function public.notif_bajada_precio()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_precio_ant   text;
  v_precio_nuevo text;
  v_pct          integer;
begin
  if new.precio is null or old.precio is null or new.precio >= old.precio then
    return new;
  end if;
  if new.estado <> 'disponible' or coalesce(new.es_inventario, false) then
    return new;
  end if;

  v_precio_ant   := '$' || to_char(old.precio::numeric, 'FM999,999,999');
  v_precio_nuevo := '$' || to_char(new.precio::numeric, 'FM999,999,999');
  v_pct          := round(((old.precio - new.precio) / old.precio) * 100);

  insert into public.notificaciones (user_id, titulo, mensaje, tipo, propiedad_id, leida)
  select distinct pp.user_id,
         '📉 Bajó el precio de una que publicaste',
         coalesce(new.codigo || ' · ', '') || coalesce(new.titulo, 'Propiedad') || '. Antes ' || v_precio_ant ||
           ', ahora ' || v_precio_nuevo || case when v_pct > 0 then ' (−' || v_pct || '%)' else '' end ||
           '. Actualiza el precio en tu anuncio.',
         'bajada_precio',
         new.id,
         false
    from public.propiedad_publicacion pp
    join public.profiles pr on pr.id = pp.user_id
   where pp.propiedad_id = new.id
     and pp.fecha_publicacion > now() - interval '60 days'
     and coalesce(pr.activo, true);

  return new;
end;
$function$;

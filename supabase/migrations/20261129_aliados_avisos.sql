-- Avisos de las cuentas aliadas: solo lo suyo
-- ============================================================================
-- Pedido tal cual: "las notificaciones solo deben ser entre ellos y de cuando
-- nosotros subimos propiedades o cosas de su CRM; no les pueden llegar de otra
-- cosa o de admins".
--
-- Lo que se midió antes de escribir esto:
--
--   * Hoy NO les llega NADA de propiedades. Las cuatro funciones que avisan
--     (nueva propiedad, exclusiva, destacada, bajada de precio) reparten por
--     lista de roles —'prospectador', 'asesor'…— y los dos roles aliados no
--     están en ninguna. O sea que faltaba justo lo que sí se quiere.
--   * SÍ les podía llegar un anuncio interno: crear_anuncio() con "todos"
--     reparte a TODO perfil activo, aliados incluidos. Eso es un admin
--     hablándole al equipo y es lo primero que se pidió cerrar.
--   * `notificaciones.tipo` tiene DEFAULT 'nueva_propiedad'. Por eso el filtro
--     de abajo no se conforma con el tipo: para dar algo por "aviso de
--     propiedad" exige que traiga propiedad_id. Si no, el aviso de "nuevo
--     curso en Valera University" —que se inserta sin tipo— pasaría por
--     propiedad.
--
-- El filtro va en un TRIGGER y no en una política porque las edge functions
-- escriben con la llave de servicio, que se salta RLS pero NO los triggers.
-- Es un solo lugar para todos los que avisan, hoy y los que se agreguen.

-- 1. El filtro ---------------------------------------------------------------

create or replace function public.fn_notif_solo_lo_suyo()
returns trigger
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_rol         text;
  v_org         uuid;
  v_org_autor   uuid;
  v_org_prop    uuid;
  v_prop_aliada boolean;
begin
  select p.role, p.inmobiliaria_id into v_rol, v_org
    from public.profiles p where p.id = new.user_id;

  -- Los de casa, exactamente como siempre.
  if v_rol is null or v_rol not in ('aliado_admin', 'aliado_agente') then
    return new;
  end if;

  -- (a) ENTRE ELLOS: lo escribe alguien de su misma inmobiliaria (o él mismo).
  --     auth.uid() es null cuando escribe el servidor (crones, edge), y ahí
  --     esta puerta simplemente no aplica.
  if auth.uid() is not null and v_org is not null then
    select p.inmobiliaria_id into v_org_autor
      from public.profiles p where p.id = auth.uid();
    if v_org_autor is not distinct from v_org then
      return new;
    end if;
  end if;

  -- (b) PROPIEDADES QUE SUBIMOS NOSOTROS. Exige propiedad_id por el DEFAULT
  --     del tipo. Si la propiedad es de OTRA agencia aliada no es "nuestra"
  --     ni "de ellos": se descarta.
  if new.propiedad_id is not null and new.tipo in ('nueva_propiedad', 'exclusiva') then
    select p.inmobiliaria_id, coalesce(i.es_aliada, false)
      into v_org_prop, v_prop_aliada
      from public.propiedades p
      left join public.inmobiliarias i on i.id = p.inmobiliaria_id
     where p.id = new.propiedad_id;
    if not coalesce(v_prop_aliada, false) or v_org_prop is not distinct from v_org then
      return new;
    end if;
    return null;
  end if;

  -- (c) SU CRM. Todos estos se insertan con user_id = el dueño del cliente,
  --     del lead o de la cita, así que por construcción ya son suyos.
  if new.tipo in (
    'recordatorio',        -- "Cita en 2 horas"
    'cita',                -- "¿La cita se realizó?"
    'alarma_lead',         -- "1 lead sin atender"
    'alarma_retro',        -- retro pendiente de una cita suya
    'nuevo_cliente',       -- "Nuevo registro desde tu link"
    'lead_caliente',       -- lead del chatbot en su propio link
    'coleccion_favorito',  -- su cliente marcó un favorito
    'propiedad_libre'      -- aviso que la propia cuenta pidió
  ) then
    return new;
  end if;

  -- Todo lo demás es de la casa y no es asunto suyo: anuncios internos,
  -- ascensos de rol, tienda, ruleta, cofres, destacadas (las pone un admin),
  -- bajadas de precio, logins del equipo, cursos, pool de leads, apartados,
  -- solicitudes del sitio web. Se descarta en silencio: el que avisa no
  -- revienta, solo no le llega a quien no le toca.
  return null;
end;
$fn$;

revoke execute on function public.fn_notif_solo_lo_suyo() from public, anon, authenticated;

drop trigger if exists trg_notif_solo_lo_suyo on public.notificaciones;
create trigger trg_notif_solo_lo_suyo
  before insert on public.notificaciones
  for each row execute function public.fn_notif_solo_lo_suyo();

-- 2. Que SÍ les llegue la propiedad que subimos -------------------------------
--    Se agregan los dos roles aliados a las dos ramas. Cuál propiedad pasa de
--    verdad lo decide el filtro de arriba (la de otra agencia aliada, no).

create or replace function public.notify_prospectadors_nueva_propiedad()
returns trigger
language plpgsql
security definer
set search_path = public
as $fn$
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
  else
    insert into notificaciones (user_id, propiedad_id, titulo, mensaje, tipo)
    select p.id, new.id,
      'Nueva propiedad disponible',
      'Se publicó: ' || new.titulo || ' (' || coalesce(new.codigo, '—') || ') en ' || new.direccion,
      'nueva_propiedad'
    from profiles p
    where p.role in ('prospectador', 'prospectador_plus', 'supervisor', 'asesor',
                     'aliado_admin', 'aliado_agente');
  end if;

  return new;
end;
$fn$;

-- 3. Los anuncios internos ni se les reparten ---------------------------------
--    El trigger ya tira la notificación, pero sin esto quedaría la fila en
--    anuncio_destinatarios y el anuncio se les abriría en la pantalla de
--    avisos. Se corta en el reparto.

-- ⚠️ La firma va IDÉNTICA a la que ya existe (orden y defaults incluidos). Con
-- los parámetros en otro orden, "create or replace" no reemplaza: crea una
-- SEGUNDA función con el mismo nombre y la llamada de la app queda ambigua.
create or replace function public.crear_anuncio(
  p_titulo text, p_cuerpo text, p_prioridad text default 'normal'::text,
  p_es_reunion boolean default false, p_evento_cuando text default null::text,
  p_pide_confirmacion boolean default false,
  p_roles text[] default '{}'::text[], p_user_ids uuid[] default '{}'::uuid[],
  p_todos boolean default false,
  p_expira_at timestamptz default null::timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = public
as $fn$
declare v_id uuid; v_msg text; v_n int;
begin
  if not public.is_admin() then
    raise exception 'Solo un administrador puede publicar anuncios';
  end if;
  if coalesce(btrim(p_titulo),'') = '' or coalesce(btrim(p_cuerpo),'') = '' then
    raise exception 'El anuncio necesita título y contenido';
  end if;

  insert into public.anuncios(titulo, cuerpo, prioridad, es_reunion, evento_cuando,
                              pide_confirmacion, audiencia, creado_por, expira_at)
  values (btrim(p_titulo), btrim(p_cuerpo), coalesce(p_prioridad,'normal'),
          coalesce(p_es_reunion,false), nullif(btrim(coalesce(p_evento_cuando,'')),''),
          coalesce(p_pide_confirmacion,false),
          jsonb_build_object('todos', coalesce(p_todos,false),
                             'roles', to_jsonb(p_roles),
                             'user_ids', to_jsonb(p_user_ids)),
          auth.uid(), p_expira_at)
  returning id into v_id;

  v_msg := case when coalesce(p_es_reunion,false) and nullif(btrim(coalesce(p_evento_cuando,'')),'') is not null
                then '📅 ' || btrim(p_evento_cuando) || ' — ' || btrim(p_cuerpo)
                else btrim(p_cuerpo) end;

  with base as (
    select pr.id from public.profiles pr
    where coalesce(pr.activo, true) = true and pr.id <> auth.uid()
      -- Un anuncio es el equipo hablando con el equipo. Las cuentas de una
      -- inmobiliaria aliada no son el equipo, y "todos" las incluía.
      and pr.role not in ('aliado_admin', 'aliado_agente')
      and ( coalesce(p_todos,false)
        or (array_length(p_roles,1) is not null and pr.role = any(p_roles))
        or (array_length(p_user_ids,1) is not null and pr.id = any(p_user_ids)) )
  ),
  ins_dest as (
    insert into public.anuncio_destinatarios(anuncio_id, user_id)
    select v_id, id from base on conflict (anuncio_id, user_id) do nothing returning 1
  ),
  ins_notif as (
    insert into public.notificaciones(user_id, titulo, mensaje, tipo)
    select id, btrim(p_titulo), left(v_msg, 500), 'anuncio' from base returning 1
  )
  select count(*) into v_n from ins_dest;

  return jsonb_build_object('anuncio_id', v_id, 'destinatarios', v_n);
end;
$fn$;

-- REVERTIR
--   drop trigger trg_notif_solo_lo_suyo on public.notificaciones;
--   drop function public.fn_notif_solo_lo_suyo();
--   -- y volver a crear notify_prospectadors_nueva_propiedad y crear_anuncio
--   -- sin los dos roles aliados: el respaldo del texto exacto que tenían
--   -- quedó en la tabla respaldo_funciones_avisos_20261129.

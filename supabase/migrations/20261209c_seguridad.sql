-- Auditoría de seguridad del 9/dic/2026. Cada punto se comprobó contra la
-- base real simulando un prospectador y un visitante sin sesión.
-- Reversión: supabase/migrations/revertir/20261209c_original.sql

-- ── 1. Monedas y XP: cualquiera podía regalarse lo que quisiera ───────────
-- award_xp_coins solo revisaba que fuera para uno mismo, no CUÁNTO. Con
-- monedas se canjean premios reales (leads, comisión extra, diseño).
-- Topes medidos sobre 90 días de uso legítimo:
--   un solo premio: máx 1,000 monedas (racha de 100 días) y 1,500 XP
--   un día completo: máx 1,136 monedas y 3,901 XP
-- Los topes quedan por encima: nadie que juegue limpio los toca. Si alguien
-- se pasa, se recorta en silencio y queda en event_log.
create or replace function public.award_xp_coins(p_user_id uuid, p_xp integer, p_coins integer, p_concepto text, p_campo_contador text default null::text)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  c_max_coins_premio constant int := 1000;
  c_max_xp_premio    constant int := 1500;
  c_max_coins_dia    constant int := 1500;
  c_max_xp_dia       constant int := 5000;
  v_coins_hoy int;
  v_xp_hoy    int;
  v_coins     int := least(greatest(coalesce(p_coins, 0), 0), c_max_coins_premio);
  v_xp        int := least(greatest(coalesce(p_xp, 0), 0), c_max_xp_premio);
begin
  if p_user_id is distinct from auth.uid() then
    raise exception 'Access denied';
  end if;

  select coalesce(sum(cantidad), 0) into v_coins_hoy from public.coin_transactions
   where user_id = p_user_id and cantidad > 0 and created_at >= date_trunc('day', now() at time zone 'America/Mexico_City') at time zone 'America/Mexico_City';
  select coalesce(sum(cantidad), 0) into v_xp_hoy from public.xp_transactions
   where user_id = p_user_id and cantidad > 0 and created_at >= date_trunc('day', now() at time zone 'America/Mexico_City') at time zone 'America/Mexico_City';

  v_coins := least(v_coins, greatest(c_max_coins_dia - v_coins_hoy, 0));
  v_xp    := least(v_xp,    greatest(c_max_xp_dia    - v_xp_hoy,    0));

  if v_coins < coalesce(p_coins, 0) or v_xp < coalesce(p_xp, 0) then
    begin
      insert into public.event_log (user_id, evento, props)
      values (p_user_id, 'tope_xp_coins',
              jsonb_build_object('pidio_coins', p_coins, 'pidio_xp', p_xp, 'dado_coins', v_coins, 'dado_xp', v_xp, 'concepto', p_concepto));
    exception when others then null; -- el registro nunca debe tumbar el premio
    end;
  end if;

  insert into public.user_stats (id, xp, valera_coins)
  values (p_user_id, v_xp, v_coins)
  on conflict (id) do update set
    xp           = user_stats.xp + excluded.xp,
    valera_coins = user_stats.valera_coins + excluded.valera_coins;

  if p_campo_contador is not null and p_campo_contador in (
    'total_propiedades','total_clientes','total_cursos',
    'total_seguimientos','total_ventas','total_interacciones'
  ) then
    execute format('update public.user_stats set %I = coalesce(%I, 0) + 1 where id = $1',
                   p_campo_contador, p_campo_contador) using p_user_id;
  end if;

  if v_coins > 0 then
    insert into public.coin_transactions (user_id, cantidad, concepto) values (p_user_id, v_coins, p_concepto);
  end if;
  if v_xp > 0 then
    insert into public.xp_transactions (user_id, cantidad, concepto) values (p_user_id, v_xp, p_concepto);
  end if;
end;
$function$;

-- gastar_coins aceptaba cantidades NEGATIVAS: "gastar -10000" sumaba 10,000.
create or replace function public.gastar_coins(p_user_id uuid, p_cantidad integer, p_concepto text)
 returns boolean
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_saldo integer;
begin
  if p_user_id is distinct from auth.uid() then
    raise exception 'Access denied';
  end if;
  if p_cantidad is null or p_cantidad <= 0 then
    return false;
  end if;

  select valera_coins into v_saldo from public.user_stats where id = p_user_id for update;
  if v_saldo is null or v_saldo < p_cantidad then
    return false;
  end if;

  update public.user_stats set valera_coins = valera_coins - p_cantidad where id = p_user_id;
  insert into public.coin_transactions (user_id, cantidad, concepto) values (p_user_id, -p_cantidad, p_concepto);
  return true;
end;
$function$;

-- ── 2. Avisos falsos: cualquiera podía mandar un push a cualquiera ────────
-- notificar_usuario insertaba sin revisar nada: título, texto y LINK libres,
-- a cualquier usuario. Servía para hacerse pasar por un admin ("entra aquí").
-- Su único uso legítimo desde la app es avisarle al admin que subió una
-- propiedad de constructora que un prospectador registró a un cliente.
create or replace function public.notificar_usuario(p_user_id uuid, p_titulo text, p_mensaje text, p_tipo text default 'recordatorio'::text, p_propiedad_id uuid default null::uuid, p_cliente_id uuid default null::uuid, p_accion_url text default null::text)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_rol text;
begin
  -- El servidor (crones, edge functions) llama sin usuario: sin restricción.
  if auth.uid() is not null then
    select role into v_rol from public.profiles where id = auth.uid();
    if coalesce(v_rol, '') not in ('admin', 'supervisor') and p_user_id is distinct from auth.uid() then
      -- Un prospectador solo puede avisarle al que subió la propiedad.
      if p_tipo is distinct from 'registro_constructora' or p_propiedad_id is null or not exists (
           select 1 from public.propiedades pr where pr.id = p_propiedad_id and pr.created_by = p_user_id) then
        raise exception 'No autorizado';
      end if;
    end if;
    -- Y el link solo puede ir dentro de la app o a WhatsApp: nunca a un
    -- sitio de afuera.
    if p_accion_url is not null and p_accion_url !~ '^(/|https://wa\.me/)' then
      raise exception 'Link no permitido';
    end if;
  end if;

  insert into public.notificaciones (user_id, titulo, mensaje, tipo, propiedad_id, cliente_id, accion_url)
  values (p_user_id, p_titulo, p_mensaje, p_tipo, p_propiedad_id, p_cliente_id, p_accion_url);
end;
$function$;

-- ── 3. Funciones de admin que cualquiera podía llamar ─────────────────────
-- get_actividad_prospectadores devolvía el CORREO de todo el equipo;
-- get_vu_stats_admin, estadísticas internas. Se les pone la guarda al
-- principio sin tocar el resto del cuerpo.
do $$
declare
  f text;
  d text;
begin
  foreach f in array array['get_actividad_prospectadores', 'get_vu_stats_admin'] loop
    d := pg_get_functiondef(('public.' || f)::regproc);
    if position('-- guarda admin/supervisor' in d) = 0 then
      d := regexp_replace(d, E'\\$function\\$\\s*BEGIN',
        E'$function$\nBEGIN\n  -- guarda admin/supervisor (auditoría 9/dic/2026)\n  IF auth.uid() IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role IN (''admin'', ''supervisor'')) THEN\n    RAISE EXCEPTION ''No autorizado'';\n  END IF;', 'i');
      if position('-- guarda admin/supervisor' in d) = 0 then
        raise exception 'No se pudo poner la guarda en %', f;
      end if;
      execute d;
    end if;
  end loop;
end $$;

-- Buscar el id de cualquier usuario por su correo: solo lo usa el servidor
-- (chatbot-eventos, con llave de servicio).
revoke execute on function public.get_profile_id_by_email(text) from public, anon, authenticated;

-- ── 4. Lo que un visitante SIN SESIÓN podía leer ──────────────────────────
-- 4a) Propiedades: la ficha pública y la web de marketing necesitan los datos
--     del anuncio, no los internos. Antes se leía url_origen (el anuncio
--     original: el cliente se brinca a Valera), inv_notas y el resto del
--     seguimiento de inventario. Columnas que usan: app/ficha, app/formulario,
--     web/ficha.php y valerarealestate.com/js/supabase-catalogo.js.
--     ⚠️ Una columna NUEVA de propiedades no será visible sin sesión hasta
--     agregarla aquí.
revoke select on public.propiedades from anon;
grant select (
  id, codigo, titulo, precio, direccion, operacion, tipo, recamaras, banos, medios_banos,
  m2, m2_terreno, estacionamientos, descripcion, descripcion_corta, titulo_en, descripcion_en,
  estado_mx, lat, lng, video_url, destacada, destacada_hasta, destacada_mensaje, es_inventario,
  estado, created_at, zona, amueblada, caracteristicas_texto, entrega_aprox, es_constructora,
  nombre_constructora, exclusiva, inmobiliaria_id, precio_anterior, precio_actualizado_at,
  titulo_busqueda, direccion_busqueda, descripcion_busqueda
) on public.propiedades to anon;

-- 4b) Constructoras: correo, teléfono, coordinador y notas eran públicos.
revoke select on public.constructoras from anon;
grant select (id, nombre, imagen_portada) on public.constructoras to anon;

-- 4c) Formularios de captura: se podían LISTAR todos (y con ellos los tokens
--     de las colecciones de los clientes). Ahora se abre uno por su id.
drop policy if exists fc_public_read on public.formularios_captura;
create or replace function public.formulario_publico(p_id uuid)
 returns table(id uuid, tipo text, ref text, titulo text, campos text[], activo boolean)
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select f.id, f.tipo, f.ref, f.titulo, f.campos, f.activo
    from public.formularios_captura f
   where f.id = p_id and f.activo = true;
$function$;
grant execute on function public.formulario_publico(uuid) to anon, authenticated;

-- 4d) Vista de citas para el ranking: era legible sin sesión.
revoke select on public.citas_venta_para_ranking from anon;

-- ── 5. Tokens de push de todo el equipo ───────────────────────────────────
-- Cualquier usuario leía el push_token de los demás: con él se manda una
-- notificación a su celular por fuera de la app, haciéndose pasar por Valera.
-- La app solo ESCRIBE su propio token; quien los lee es el servidor.
-- ⚠️ Una columna NUEVA de profiles no será visible hasta agregarla aquí.
revoke select on public.profiles from authenticated;
grant select (
  activo, alarmas_so_version, app_platform, app_version, avatar_url, avatares_desbloqueados,
  bloque_id, bloque_id_previo, color_acento, color_ficha, colores_desbloqueados, contesto_fecha,
  contesto_ok, created_at, figura_acento, id, inhabilitada_en, inmobiliaria_id, last_seen,
  no_leads_cofre, nombre, nombre_busqueda, notas_bloque, role, so_version, telefono,
  telefono_marca, telefono_modelo
) on public.profiles to authenticated;

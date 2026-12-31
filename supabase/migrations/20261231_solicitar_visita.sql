-- "Quiero visitarla" con día y hora tentativos, desde la ficha pública (link
-- "con mis datos", ?a=<asesor>) o desde una colección (token). Avisa al asesor
-- en la app (la notificación genera push) con el día y la hora que pidió el cliente.
create or replace function public.solicitar_visita(
  p_codigo text, p_dia text, p_hora text,
  p_token text default null, p_asesor uuid default null
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prop    record;
  v_col     public.colecciones;
  v_agente  uuid;
  v_quien   text := 'Un cliente';
  v_url     text;
  v_dia     text := left(trim(coalesce(p_dia, '')), 40);
  v_hora    text := left(trim(coalesce(p_hora, '')), 20);
begin
  if v_dia = '' or v_hora = '' then return jsonb_build_object('ok', false, 'error', 'Falta día u hora'); end if;

  select id, codigo, titulo into v_prop from propiedades where upper(codigo) = upper(trim(p_codigo)) limit 1;
  if v_prop.id is null then return jsonb_build_object('ok', false); end if;

  if p_token is not null then
    select c.* into v_col from colecciones c join coleccion_items i on i.coleccion_id = c.id
     where c.token = p_token and i.propiedad_id = v_prop.id;
    if v_col.id is null then return jsonb_build_object('ok', false); end if;
    v_agente := v_col.agente_id;
    v_quien := coalesce(nullif(trim(v_col.cliente_nombre), ''), 'Un cliente');
    v_url := '/(prospectador)/coleccion-detalle?id=' || v_col.id;
    update coleccion_items set respuesta = 'visitar', respuesta_motivo = null, visita_avisada_at = now()
     where coleccion_id = v_col.id and propiedad_id = v_prop.id;
  elsif p_asesor is not null then
    select id into v_agente from profiles where id = p_asesor and coalesce(activo, true);
    if v_agente is null then return jsonb_build_object('ok', false); end if;
    v_url := '/(prospectador)/detalle-propiedad?id=' || v_prop.id;
  else
    return jsonb_build_object('ok', false);
  end if;

  -- Contra spam: 3 por casa y origen por hora; 30 por asesor por hora.
  if not fn_limite_peticiones('visita:' || coalesce(p_token, p_asesor::text) || ':' || v_prop.codigo, 3, 3600)
     or not fn_limite_peticiones('visita-asesor:' || v_agente::text, 30, 3600) then
    return jsonb_build_object('ok', false, 'error', 'Demasiadas solicitudes');
  end if;

  insert into notificaciones (user_id, propiedad_id, accion_url, titulo, mensaje, tipo)
  values (
    v_agente, v_prop.id, v_url,
    '📅 Quieren visitar ' || v_prop.codigo || ' · ' || v_dia || ' ' || v_hora,
    v_quien || ' quiere visitar ' || v_prop.codigo || coalesce(' — ' || v_prop.titulo, '')
      || '. Día y hora tentativos: ' || v_dia || ' a las ' || v_hora || '. Escríbele para confirmar.',
    'coleccion_favorito'
  );
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.solicitar_visita(text, text, text, text, uuid) from public;
grant execute on function public.solicitar_visita(text, text, text, text, uuid) to anon, authenticated;

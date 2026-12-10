-- Definiciones ANTES de 20261209b_notificaciones_menos_ruido.sql (para revertir: correr este archivo y select cron.unschedule('resumen-propiedades-nuevas'))
CREATE OR REPLACE FUNCTION public.notify_prospectadors_nueva_propiedad()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.notif_bajada_precio()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_titulo    TEXT;
  v_mensaje   TEXT;
  v_precio_ant   TEXT;
  v_precio_nuevo TEXT;
  v_pct       INTEGER;
BEGIN
  -- Solo cuando el precio baja y ambos valores son conocidos
  IF NEW.precio IS NULL OR OLD.precio IS NULL OR NEW.precio >= OLD.precio THEN
    RETURN NEW;
  END IF;

  -- Solo propiedades disponibles y no de inventario
  IF NEW.estado <> 'disponible' OR COALESCE(NEW.es_inventario, false) THEN
    RETURN NEW;
  END IF;

  v_precio_ant   := '$' || TO_CHAR(OLD.precio::NUMERIC, 'FM999,999,999');
  v_precio_nuevo := '$' || TO_CHAR(NEW.precio::NUMERIC, 'FM999,999,999');
  v_pct          := ROUND(((OLD.precio - NEW.precio) / OLD.precio) * 100);

  v_titulo  := '📉 Bajó el precio: ' || COALESCE(NEW.titulo, 'Propiedad');
  v_mensaje := 'Antes: ' || v_precio_ant || ' → Ahora: ' || v_precio_nuevo
    || CASE WHEN v_pct > 0 THEN ' (−' || v_pct || '%)' ELSE '' END
    || '. ¡Nueva oportunidad!';

  -- Insertar una notificación por cada prospectador/asesor activo
  INSERT INTO public.notificaciones (user_id, titulo, mensaje, tipo, propiedad_id, leida)
  SELECT
    p.id,
    v_titulo,
    v_mensaje,
    'bajada_precio',
    NEW.id,
    false
  FROM public.profiles p
  WHERE p.role IN ('nuevo', 'prospectador', 'prospectador_plus', 'asesor', 'supervisor', 'aliado_admin', 'aliado_agente')
  ON CONFLICT DO NOTHING;

  RETURN NEW;
END;
$function$
;


-- Colección: el cliente contesta de cada casa "Quiero visitarla" o "No es para mí".
--
--   respuesta          visitar | no | NULL (no ha dicho nada)
--   respuesta_motivo   solo con 'no': precio | zona | tamano | otro
--   visita_avisada_at  para no avisarle al asesor dos veces en un día
--
-- "Quiero visitarla" le avisa al asesor (tipo coleccion_favorito, que la app ya
-- pone en "Requiere acción" y abre la colección). "No es para mí" no avisa: se
-- ve en la colección. Las dos funciones de abajo parten de su versión vigente.
ALTER TABLE public.coleccion_items
  ADD COLUMN IF NOT EXISTS respuesta text CHECK (respuesta IN ('visitar', 'no')),
  ADD COLUMN IF NOT EXISTS respuesta_motivo text CHECK (respuesta_motivo IN ('precio', 'zona', 'tamano', 'otro')),
  ADD COLUMN IF NOT EXISTS visita_avisada_at timestamptz;

CREATE OR REPLACE FUNCTION public.coleccion_responder(
  p_token text, p_propiedad_id uuid, p_respuesta text, p_motivo text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_col     public.colecciones;
  v_avisada timestamptz;
  v_cod     text;
  v_tit     text;
BEGIN
  IF p_respuesta IS NOT NULL AND p_respuesta NOT IN ('visitar', 'no') THEN
    RETURN jsonb_build_object('ok', false);
  END IF;

  SELECT c.* INTO v_col
    FROM public.colecciones c
    JOIN public.coleccion_items i ON i.coleccion_id = c.id
   WHERE c.token = p_token AND i.propiedad_id = p_propiedad_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false); END IF;

  -- FOR UPDATE: dos toques seguidos no mandan dos avisos.
  SELECT i.visita_avisada_at INTO v_avisada
    FROM public.coleccion_items i
   WHERE i.coleccion_id = v_col.id AND i.propiedad_id = p_propiedad_id
     FOR UPDATE;

  UPDATE public.coleccion_items
     SET respuesta = p_respuesta,
         respuesta_motivo = CASE WHEN p_respuesta = 'no' AND p_motivo IN ('precio', 'zona', 'tamano', 'otro') THEN p_motivo END,
         -- La que descartó deja de ser favorita.
         favorito = CASE WHEN p_respuesta = 'no' THEN false ELSE favorito END,
         favorito_at = CASE WHEN p_respuesta = 'no' THEN NULL ELSE favorito_at END
   WHERE coleccion_id = v_col.id AND propiedad_id = p_propiedad_id;

  IF p_respuesta = 'visitar' AND (v_avisada IS NULL OR v_avisada < now() - interval '1 day') THEN
    SELECT codigo, titulo INTO v_cod, v_tit FROM public.propiedades WHERE id = p_propiedad_id;
    INSERT INTO public.notificaciones (user_id, propiedad_id, accion_url, titulo, mensaje, tipo)
    VALUES (
      v_col.agente_id, p_propiedad_id,
      '/(prospectador)/coleccion-detalle?id=' || v_col.id,
      '📅 Quieren visitar una propiedad',
      COALESCE(NULLIF(trim(v_col.cliente_nombre), ''), 'Un cliente')
        || ' quiere visitar ' || COALESCE(v_cod, 'una propiedad')
        || COALESCE(' — ' || v_tit, '') || '. Escríbele para agendar.',
      'coleccion_favorito'
    );
    UPDATE public.coleccion_items SET visita_avisada_at = now()
     WHERE coleccion_id = v_col.id AND propiedad_id = p_propiedad_id;
  END IF;

  RETURN jsonb_build_object('ok', true);
END $function$;
-- La abre el cliente sin cuenta: solo sirve con el token de su colección.
GRANT EXECUTE ON FUNCTION public.coleccion_responder(text, uuid, text, text) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.coleccion_publica(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_col public.colecciones;
  v_res jsonb;
BEGIN
  SELECT * INTO v_col FROM public.colecciones WHERE token = p_token;
  IF NOT FOUND THEN RETURN NULL; END IF;

  UPDATE public.colecciones
     SET vistas = vistas + 1, abierta_at = COALESCE(abierta_at, now())
   WHERE id = v_col.id;

  IF v_col.es_invitacion THEN
    SELECT jsonb_build_object(
      'titulo', v_col.titulo,
      'mensaje', v_col.mensaje,
      'cliente_nombre', NULL,
      'es_invitacion', true,
      'agente', NULL,
      'items', COALESCE((
        SELECT jsonb_agg(row_to_json(t) ORDER BY t.created_at DESC)
        FROM (
          SELECT p.id AS propiedad_id, false AS favorito,
                 p.codigo, p.titulo, p.precio, p.direccion, p.operacion, p.tipo,
                 p.recamaras, p.banos, p.medios_banos, p.m2, p.m2_terreno, p.estacionamientos,
                 p.created_at,
                 (SELECT COALESCE(pi.thumb_url, pi.url) FROM public.propiedad_imagenes pi
                  WHERE pi.propiedad_id = p.id ORDER BY pi.orden LIMIT 1) AS imagen
          FROM public.propiedades p
          WHERE (p.directa = true OR p.es_constructora = true)
            AND p.estado = 'disponible' AND p.es_inventario = false
        ) t
      ), '[]'::jsonb)
    ) INTO v_res;
    RETURN v_res;
  END IF;

  IF v_col.es_directas THEN
    SELECT jsonb_build_object(
      'titulo', v_col.titulo,
      'mensaje', v_col.mensaje,
      'cliente_nombre', NULL,
      'es_invitacion', false,
      'agente', (SELECT jsonb_build_object('nombre', pr.nombre, 'telefono', pr.telefono)
                 FROM public.profiles pr WHERE pr.id = v_col.agente_id),
      'items', COALESCE((
        SELECT jsonb_agg(row_to_json(t) ORDER BY t.created_at DESC)
        FROM (
          SELECT p.id AS propiedad_id, false AS favorito,
                 p.codigo, p.titulo, p.precio, p.direccion, p.operacion, p.tipo,
                 p.recamaras, p.banos, p.medios_banos, p.m2, p.m2_terreno, p.estacionamientos,
                 p.created_at,
                 (SELECT COALESCE(pi.thumb_url, pi.url) FROM public.propiedad_imagenes pi
                  WHERE pi.propiedad_id = p.id ORDER BY pi.orden LIMIT 1) AS imagen
          FROM public.propiedades p
          WHERE p.directa = true AND p.estado = 'disponible' AND p.es_inventario = false
        ) t
      ), '[]'::jsonb)
    ) INTO v_res;
    RETURN v_res;
  END IF;

  SELECT jsonb_build_object(
    'titulo', v_col.titulo,
    'mensaje', v_col.mensaje,
    'cliente_nombre', v_col.cliente_nombre,
    'es_invitacion', false,
    'agente', (SELECT jsonb_build_object('nombre', pr.nombre, 'telefono', pr.telefono)
               FROM public.profiles pr WHERE pr.id = v_col.agente_id),
    'items', COALESCE((
      SELECT jsonb_agg(row_to_json(t) ORDER BY t.orden)
      FROM (
        SELECT i.propiedad_id, i.orden, i.favorito, NULLIF(i.motivo, '') AS motivo, i.respuesta, i.respuesta_motivo, p.lat, p.lng,
               p.codigo, p.titulo, p.precio, p.direccion, p.operacion, p.tipo,
               p.recamaras, p.banos, p.medios_banos, p.m2, p.m2_terreno, p.estacionamientos,
               (SELECT COALESCE(pi.thumb_url, pi.url) FROM public.propiedad_imagenes pi
                WHERE pi.propiedad_id = p.id ORDER BY pi.orden LIMIT 1) AS imagen
        FROM public.coleccion_items i JOIN public.propiedades p ON p.id = i.propiedad_id
        WHERE i.coleccion_id = v_col.id
      ) t
    ), '[]'::jsonb)
  ) INTO v_res;
  RETURN v_res;
END;
$function$;

CREATE OR REPLACE FUNCTION public.coleccion_detalle(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_uid uuid := auth.uid(); v_col jsonb;
BEGIN
  SELECT to_jsonb(c) || jsonb_build_object('cliente_telefono', cl.telefono)
    INTO v_col
    FROM public.colecciones c
    LEFT JOIN public.clientes cl ON cl.id = c.cliente_id
   WHERE c.id = p_id AND c.agente_id = v_uid;
  IF v_col IS NULL THEN RAISE EXCEPTION 'Access denied'; END IF;
  RETURN v_col || jsonb_build_object('items', COALESCE((
    SELECT jsonb_agg(row_to_json(t) ORDER BY t.orden)
    FROM (
      SELECT i.propiedad_id, i.orden, i.favorito, i.favorito_at, i.visto_at, i.vistas, i.motivo, i.respuesta, i.respuesta_motivo,
             p.codigo, p.titulo, p.precio, p.direccion, p.operacion, p.tipo,
             p.recamaras, p.banos, p.m2,
             (SELECT COALESCE(pi.thumb_url, pi.url) FROM public.propiedad_imagenes pi
              WHERE pi.propiedad_id = p.id ORDER BY pi.orden LIMIT 1) AS imagen
      FROM public.coleccion_items i JOIN public.propiedades p ON p.id = i.propiedad_id
      WHERE i.coleccion_id = p_id
    ) t
  ), '[]'::jsonb));
END $function$;

SELECT pg_notify('pgrst', 'reload schema');

-- Colección: mapa con las propiedades y una línea de por qué le queda cada una.
--
-- El porqué lo calcula la app con la ficha del cliente y el asesor lo puede
-- cambiar o quitar antes de mandarla. A la página pública solo llega esa frase:
-- nunca el presupuesto ni las notas del cliente.
--   motivo NULL = todavía sin calcular · '' = el asesor lo quitó.
--
-- Las dos funciones parten de su versión vigente; solo se agregan campos.
ALTER TABLE public.coleccion_items ADD COLUMN IF NOT EXISTS motivo text;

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
        SELECT i.propiedad_id, i.orden, i.favorito, NULLIF(i.motivo, '') AS motivo, p.lat, p.lng,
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
      SELECT i.propiedad_id, i.orden, i.favorito, i.favorito_at, i.visto_at, i.vistas, i.motivo,
             p.codigo, p.titulo, p.precio, p.direccion, p.operacion, p.tipo,
             p.recamaras, p.banos, p.m2,
             (SELECT COALESCE(pi.thumb_url, pi.url) FROM public.propiedad_imagenes pi
              WHERE pi.propiedad_id = p.id ORDER BY pi.orden LIMIT 1) AS imagen
      FROM public.coleccion_items i JOIN public.propiedades p ON p.id = i.propiedad_id
      WHERE i.coleccion_id = p_id
    ) t
  ), '[]'::jsonb));
END $function$;

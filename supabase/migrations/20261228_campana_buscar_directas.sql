-- Bot de campañas: las propiedades DIRECTAS van primero.
--
-- propiedades_campana_buscar (la que también usa Make) devuelve solo las 3 más
-- caras por colonia, así que una directa más barata no llegaba al bot. Esta
-- función nueva trae SOLO directas, con los mismos filtros (Querétaro,
-- disponible, foto que WhatsApp acepta, operación, tipo, presupuesto) y
-- buscando todas las colonias de la zona en una sola llamada. La de siempre no
-- se toca.

CREATE OR REPLACE FUNCTION public.propiedades_campana_directas(
  p_zonas text[],
  p_operacion text DEFAULT NULL,
  p_tipo text DEFAULT NULL,
  p_presupuesto numeric DEFAULT NULL
)
 RETURNS TABLE(codigo text, titulo text, precio numeric, foto_path text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'storage'
AS $function$
BEGIN
  RETURN QUERY
  SELECT p.codigo, p.titulo, p.precio, foto.ruta
  FROM public.propiedades p
  CROSS JOIN LATERAL (
    SELECT COALESCE(wa.ruta, orig.ruta) AS ruta
    FROM (SELECT 1) dummy
    LEFT JOIN LATERAL (
      SELECT 'storage/v1/object/public/propiedades/wa/' || p.id || '.jpg' AS ruta
      FROM storage.objects o
      WHERE o.bucket_id = 'propiedades'
        AND o.name = 'wa/' || p.id || '.jpg'
        AND COALESCE((o.metadata->>'size')::bigint, 0) BETWEEN 1 AND 5242880
      LIMIT 1
    ) wa ON TRUE
    LEFT JOIN LATERAL (
      SELECT regexp_replace(pi.url, '^https?://[^/]+/', '') AS ruta
      FROM public.propiedad_imagenes pi
      JOIN storage.objects o
        ON o.bucket_id = 'propiedades'
        AND o.name = regexp_replace(pi.url, '^.*/object/public/propiedades/', '')
      WHERE pi.propiedad_id = p.id
        AND lower(pi.url) ~ '\.(jpe?g|png)$'
        AND COALESCE((o.metadata->>'size')::bigint, 0) BETWEEN 1 AND 5242880
      ORDER BY pi.orden ASC
      LIMIT 1
    ) orig ON TRUE
    WHERE wa.ruta IS NOT NULL OR orig.ruta IS NOT NULL
  ) foto
  WHERE p.directa = true
    AND p.estado = 'disponible'
    AND p.es_inventario = false
    AND p.estado_mx ILIKE 'quer%'
    AND (p_tipo        IS NULL OR p.tipo      = p_tipo)
    AND (p_operacion   IS NULL OR p.operacion = p_operacion)
    AND (p_presupuesto IS NULL OR p.precio   <= p_presupuesto)
    AND EXISTS (
      SELECT 1 FROM unnest(p_zonas) z
      WHERE length(trim(z)) >= 3 AND (
           unaccent(lower(p.titulo))              ILIKE '%' || unaccent(lower(trim(z))) || '%'
        OR unaccent(lower(p.direccion))            ILIKE '%' || unaccent(lower(trim(z))) || '%'
        OR unaccent(lower(COALESCE(p.zona, '')))   ILIKE '%' || unaccent(lower(trim(z))) || '%'
      )
    )
  ORDER BY p.precio DESC NULLS LAST
  LIMIT 20;
END;
$function$;

-- Mismos permisos que propiedades_campana_buscar: solo el servidor (service role).
REVOKE ALL ON FUNCTION public.propiedades_campana_directas(text[], text, text, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.propiedades_campana_directas(text[], text, text, numeric) TO service_role;

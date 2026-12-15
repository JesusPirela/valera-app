-- Flyer del ranking mensual: por prospectador, cuántos clientes metió y
-- cuántas citas se le agendaron en el mes. Lo genera un admin desde
-- Ranking → Mensual → "🖼 Flyer del mes" y lo manda al grupo como imagen.
--
-- No es otro ranking: es una foto del mes con dos números. Por eso cuenta
-- distinto que get_ranking_mensual en dos puntos (pedido así):
--
--   Clientes: SOLO los que registró él. No cuentan los leads de campaña que
--   se le asignaron (es_lead_campania) ni los que le donaron (donado_por).
--   Se toma la fecha en que se registró el cliente.
--
--   Citas: las que nosotros (coordinación) subimos y le asignamos, en el
--   dashboard de citas Y en la tabla de Citas de venta, sin contar doble
--   (citas_venta_para_ranking ya excluye las ligadas al dashboard y las
--   canceladas). Del dashboard cuentan las ya coordinadas y todo lo que viene
--   después (realizada, seguimiento, apartó…); no las que aún están en
--   contacto o coordinación, ni reagendadas/canceladas, ni "no responde".
--   Se toma el mes de la fecha de la cita.

CREATE OR REPLACE FUNCTION public.ranking_flyer_mensual(p_mes date DEFAULT NULL)
RETURNS TABLE(id uuid, nombre text, avatar_url text, clientes integer, citas integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE
  v_ini timestamptz := (date_trunc('month', COALESCE(p_mes, hoy_mx()))::timestamp AT TIME ZONE 'America/Mexico_City');
  v_fin timestamptz := (date_trunc('month', COALESCE(p_mes, hoy_mx()))::timestamp + interval '1 month') AT TIME ZONE 'America/Mexico_City';
  -- Los mismos coordinadores que usa get_ranking_mensual.
  v_coord uuid[] := ARRAY[
    '6735dd82-3c79-4fd3-86cd-870c45fbda94','d0a9694f-f73a-428f-a455-5f039e4b84dc',
    'befd463f-4ed4-4cf4-a3ea-22998f6621b5','9bfe9db6-a274-42b6-a2cd-9bd3237b88cf',
    '90605894-18ed-46ae-a031-5a7ac6193810','9c1db0b4-77a8-4235-af35-b53e606546e5'
  ]::uuid[];
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Solo un admin puede generar el flyer del ranking';
  END IF;

  RETURN QUERY
  WITH base AS (
    SELECT p.id AS uid, p.nombre AS nom, p.avatar_url AS av,
           (SELECT COUNT(*)::int FROM public.clientes c
              WHERE c.responsable_id = p.id AND c.eliminado_at IS NULL
                AND c.es_lead_campania = false AND c.donado_por IS NULL
                AND c.created_at >= v_ini AND c.created_at < v_fin) AS v_cli,
           ((SELECT COUNT(*)::int FROM public.citas_coordinacion ct
               WHERE ct.prospectador_id = p.id
                 AND ct.coordinado_por = ANY(v_coord)
                 AND ct.estado IN ('coordinada','realizada','seguimiento_cierre_alto',
                                   'seguimiento_cierre_bajo','falta_perfilamiento','compra_futuro',
                                   'aparto','recaudando_documentacion','aprobando_credito',
                                   'firma_contrato','escrituracion')
                 AND ct.fecha_cita >= v_ini AND ct.fecha_cita < v_fin)
          + (SELECT COUNT(*)::int FROM public.citas_venta_para_ranking cvr
               WHERE cvr.prospectador_id = p.id
                 AND cvr.fecha_cita >= v_ini AND cvr.fecha_cita < v_fin)) AS v_citas
    FROM public.profiles p
    WHERE p.role IN ('nuevo','prospectador','prospectador_plus','supervisor')
  )
  SELECT b.uid, b.nom, b.av, b.v_cli, b.v_citas
  FROM base b
  WHERE b.v_cli > 0 OR b.v_citas > 0
  ORDER BY b.v_citas DESC, b.v_cli DESC, b.nom;
END $fn$;

REVOKE ALL ON FUNCTION public.ranking_flyer_mensual(date) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.ranking_flyer_mensual(date) TO authenticated;

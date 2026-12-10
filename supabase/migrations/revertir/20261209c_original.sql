-- Definiciones ANTES de 20261209c_seguridad.sql. Para revertir: correr este archivo y además:
--   grant select on public.propiedades, public.constructoras to anon;
--   grant select on public.profiles to authenticated;
--   grant execute on function public.get_profile_id_by_email(text) to anon, authenticated;
--   grant select on public.citas_venta_para_ranking to anon;
--   create policy fc_public_read on public.formularios_captura for select using (activo = true);
--   drop function public.formulario_publico(uuid);
CREATE OR REPLACE FUNCTION public.award_xp_coins(p_user_id uuid, p_xp integer, p_coins integer, p_concepto text, p_campo_contador text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF p_user_id != auth.uid() THEN
    RAISE EXCEPTION 'Access denied';
  END IF;

  INSERT INTO public.user_stats (id, xp, valera_coins)
  VALUES (p_user_id, GREATEST(p_xp, 0), GREATEST(p_coins, 0))
  ON CONFLICT (id) DO UPDATE SET
    xp           = user_stats.xp + GREATEST(EXCLUDED.xp, 0),
    valera_coins = user_stats.valera_coins + GREATEST(EXCLUDED.valera_coins, 0);

  IF p_campo_contador IS NOT NULL AND p_campo_contador IN (
    'total_propiedades','total_clientes','total_cursos',
    'total_seguimientos','total_ventas','total_interacciones'
  ) THEN
    EXECUTE format(
      'UPDATE public.user_stats SET %I = COALESCE(%I, 0) + 1 WHERE id = $1',
      p_campo_contador, p_campo_contador
    ) USING p_user_id;
  END IF;

  IF p_coins > 0 THEN
    INSERT INTO public.coin_transactions (user_id, cantidad, concepto)
    VALUES (p_user_id, p_coins, p_concepto);
  END IF;

  -- Nuevo: registrar XP igual que los coins
  IF p_xp > 0 THEN
    INSERT INTO public.xp_transactions (user_id, cantidad, concepto)
    VALUES (p_user_id, p_xp, p_concepto);
  END IF;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.gastar_coins(p_user_id uuid, p_cantidad integer, p_concepto text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_saldo INTEGER;
BEGIN
  IF p_user_id != auth.uid() THEN
    RAISE EXCEPTION 'Access denied';
  END IF;

  SELECT valera_coins INTO v_saldo FROM public.user_stats WHERE id = p_user_id FOR UPDATE;
  IF v_saldo IS NULL OR v_saldo < p_cantidad THEN
    RETURN FALSE;
  END IF;

  UPDATE public.user_stats SET valera_coins = valera_coins - p_cantidad WHERE id = p_user_id;
  INSERT INTO public.coin_transactions (user_id, cantidad, concepto)
  VALUES (p_user_id, -p_cantidad, p_concepto);
  RETURN TRUE;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.notificar_usuario(p_user_id uuid, p_titulo text, p_mensaje text, p_tipo text DEFAULT 'recordatorio'::text, p_propiedad_id uuid DEFAULT NULL::uuid, p_cliente_id uuid DEFAULT NULL::uuid, p_accion_url text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  INSERT INTO public.notificaciones (user_id, titulo, mensaje, tipo, propiedad_id, cliente_id, accion_url)
  VALUES (p_user_id, p_titulo, p_mensaje, p_tipo, p_propiedad_id, p_cliente_id, p_accion_url);
END;
$function$
;

CREATE OR REPLACE FUNCTION public.get_vu_stats_admin()
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  RETURN json_build_object(
    'total_cursos',      (SELECT COUNT(*)::INT FROM vu_cursos),
    'cursos_publicados', (SELECT COUNT(*)::INT FROM vu_cursos WHERE publicado = TRUE),
    'total_cert',        (SELECT COUNT(*)::INT FROM vu_certificados),
    'total_puntos',      (SELECT COALESCE(SUM(puntos),0)::INT FROM vu_puntos),
    'entregas_pendientes', (SELECT COUNT(*)::INT FROM vu_entregas WHERE estado = 'pendiente'),
    'ranking', (
      SELECT COALESCE(json_agg(t ORDER BY t.puntos DESC), '[]'::json) FROM (
        SELECT
          pr.nombre,
          SUM(vp.puntos)::INT AS puntos,
          COUNT(DISTINCT vc.id)::INT AS certs
        FROM vu_puntos vp
        LEFT JOIN profiles pr ON pr.id = vp.user_id
        LEFT JOIN vu_certificados vc ON vc.user_id = vp.user_id
        GROUP BY pr.nombre
        ORDER BY puntos DESC
        LIMIT 10
      ) t
    )
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION public.get_actividad_prospectadores()
 RETURNS TABLE(id uuid, propiedad_id uuid, user_id uuid, tipo text, created_at timestamp with time zone, propiedad_codigo text, propiedad_titulo text, prospectador_email text, prospectador_nombre text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  RETURN QUERY
  SELECT
    pa.id,
    pa.propiedad_id,
    pa.user_id,
    pa.tipo,
    pa.created_at,
    pr.codigo::TEXT,
    pr.titulo::TEXT,
    au.email::TEXT,
    pf.nombre::TEXT
  FROM propiedad_actividad pa
  JOIN propiedades pr    ON pr.id = pa.propiedad_id
  JOIN auth.users au     ON au.id = pa.user_id
  LEFT JOIN profiles pf  ON pf.id = pa.user_id
  ORDER BY pa.created_at DESC;
END;
$function$
;


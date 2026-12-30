-- Comentarios de Facebook e Instagram que Make manda a los admin
-- (función aviso-comentario).
--
--   motivo: queja | vender | otro
--   Tipos de notificación nuevos:
--     comentario_red    queja u otro comentario
--     comentario_venta  alguien quiere vender o rentar su casa (oportunidad)
--
-- El registro existe para no avisar dos veces del mismo comentario. Registro y
-- notificaciones se borran a los 90 días: llevan el nombre y el texto de una
-- persona, y la limpieza semanal se salta a los admin.

CREATE TABLE IF NOT EXISTS public.avisos_comentarios (
  red           text NOT NULL CHECK (red IN ('facebook', 'instagram')),
  comentario_id text NOT NULL,
  motivo        text NOT NULL CHECK (motivo IN ('queja', 'vender', 'otro')),
  pagina        text,
  autor         text,
  comentario    text,
  enlace        text,
  notificados   integer NOT NULL DEFAULT 0,
  creado_en     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (red, comentario_id)
);
CREATE INDEX IF NOT EXISTS avisos_comentarios_creado_idx ON public.avisos_comentarios (creado_en);

-- Solo el servidor: RLS prendido y sin políticas.
ALTER TABLE public.avisos_comentarios ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.avisos_comentarios FROM anon, authenticated;
GRANT ALL ON public.avisos_comentarios TO service_role;

-- La lista vigente al 30/dic/2026 más los dos tipos nuevos.
ALTER TABLE public.notificaciones DROP CONSTRAINT IF EXISTS notificaciones_tipo_check;
ALTER TABLE public.notificaciones ADD CONSTRAINT notificaciones_tipo_check CHECK (tipo = ANY (ARRAY[
  'nueva_propiedad', 'destacada', 'exclusiva', 'recordatorio', 'nuevo_cliente', 'login',
  'tienda', 'ruleta', 'cofre', 'lead_caliente', 'apartado', 'registro_constructora', 'sistema',
  'cita', 'ascenso_rol', 'bajada_precio', 'coleccion_favorito', 'solicitud_web', 'anuncio',
  'alarma_lead', 'alarma_retro', 'propiedad_libre', 'match_cliente', 'reel_visto',
  'aviso_chatbot', 'reactivar_cliente', 'coleccion_abierta',
  'comentario_red', 'comentario_venta'
]));

-- Registro y notificaciones van juntos: o quedan los dos o ninguno. Así un
-- fallo a medias nunca deja una queja marcada como avisada sin haberlo sido,
-- y Make puede reintentar. Devuelve NULL si el comentario ya se había avisado.
CREATE OR REPLACE FUNCTION public.registrar_aviso_comentario(
  p_red text, p_comentario_id text, p_motivo text, p_pagina text, p_autor text,
  p_comentario text, p_enlace text, p_titulo text, p_mensaje text
) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v_n integer;
BEGIN
  INSERT INTO public.avisos_comentarios (red, comentario_id, motivo, pagina, autor, comentario, enlace)
  VALUES (p_red, p_comentario_id, p_motivo, p_pagina, p_autor, p_comentario, p_enlace)
  ON CONFLICT (red, comentario_id) DO NOTHING;
  IF NOT FOUND THEN RETURN NULL; END IF;

  INSERT INTO public.notificaciones (user_id, tipo, titulo, mensaje, accion_url, leida, push_enviado)
  SELECT p.id, CASE WHEN p_motivo = 'vender' THEN 'comentario_venta' ELSE 'comentario_red' END,
         p_titulo, p_mensaje, p_enlace, false, false
    FROM public.profiles p
   WHERE p.role = 'admin';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n = 0 THEN RAISE EXCEPTION 'No hay ningún admin a quien avisar'; END IF;

  UPDATE public.avisos_comentarios SET notificados = v_n
   WHERE red = p_red AND comentario_id = p_comentario_id;
  RETURN v_n;
END $function$;

CREATE OR REPLACE FUNCTION public.purgar_avisos_comentarios()
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  DELETE FROM public.notificaciones
   WHERE tipo IN ('comentario_red', 'comentario_venta') AND created_at < now() - interval '90 days';
  DELETE FROM public.avisos_comentarios WHERE creado_en < now() - interval '90 days';
$function$;

REVOKE ALL ON FUNCTION public.registrar_aviso_comentario(text, text, text, text, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.purgar_avisos_comentarios() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.registrar_aviso_comentario(text, text, text, text, text, text, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.purgar_avisos_comentarios() TO service_role;

-- Todos los días a las 3:40 de la mañana (hora de México).
SELECT cron.unschedule('purgar-avisos-comentarios')
 WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'purgar-avisos-comentarios');
SELECT cron.schedule('purgar-avisos-comentarios', '40 9 * * *', $c$ SELECT public.purgar_avisos_comentarios() $c$);

SELECT pg_notify('pgrst', 'reload schema');

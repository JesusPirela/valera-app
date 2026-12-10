-- Los avisos de "leads sin atender" se quitan solos al atenderlos.
--
-- Reporte (9/dic/2026): un prospectador con "417 pendientes por atender" en
-- Avisos, casi todos "2 leads sin atender · el primero es …", repetidos.
--
-- Por qué pasaba:
--   1. generar_alarmas() mete un aviso NUEVO cada 5–60 minutos (hasta 16 al
--      día) y nunca quita los anteriores. Cada uno es una foto del momento,
--      pero se quedaban todos.
--   2. Esos avisos no se quitan con "Marcar leídas" (a propósito: son de
--      acción) y atender el lead tampoco los quitaba: solo tocarlos uno por uno.
--   3. "Atendido" solo contaba con los botones de "Leads de campaña". Si el
--      lead se contactaba desde su ficha, el CRM o Mi día, seguía "sin atender"
--      y la alarma seguía sonando.
--
-- Ahora:
--   · Cada persona tiene a lo más UN aviso de leads sin atender: el último.
--     Al llegar uno nuevo se borra el anterior.
--   · Al atender un lead (WhatsApp o llamada, desde cualquier pantalla), se
--     borran sus avisos ("Nuevo lead de campaña" y la alarma) y el aviso
--     general se actualiza con los que quedan, o se borra si ya no queda
--     ninguno.
--   · El ritmo de la alarma (5 → 20 → 60 min, tope 16 al día) se lleva en
--     alarma_envios, porque ya no se puede contar con los avisos que se borran.
--
-- Funciones partidas de su versión más reciente:
--   generar_alarmas            → 20261050_arreglar_posponer.sql
--   registrar_contacto_cliente → 20260803d_misiones_crm_e_interaccion.sql

-- ── 1. Bitácora del ritmo de la alarma ────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.alarma_envios (
  id         bigserial PRIMARY KEY,
  user_id    uuid        NOT NULL,
  tipo       text        NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS alarma_envios_user_tipo_fecha
  ON public.alarma_envios (user_id, tipo, created_at DESC);
ALTER TABLE public.alarma_envios ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.alarma_envios FROM anon, authenticated;

-- Lo de las últimas 24 h, para que el ritmo no se reinicie al instalar esto.
INSERT INTO public.alarma_envios (user_id, tipo, created_at)
SELECT n.user_id, n.tipo, n.created_at
  FROM public.notificaciones n
 WHERE n.tipo = 'alarma_lead'
   AND n.created_at > now() - interval '24 hours'
   AND NOT EXISTS (SELECT 1 FROM public.alarma_envios);

-- ── 2. El aviso general de una persona, al día ────────────────────────────
-- Mismos criterios que generar_alarmas(): lead de campaña suyo, de los
-- últimos 7 días, sin WhatsApp ni llamada, y no pospuesto.
CREATE OR REPLACE FUNCTION public.actualizar_aviso_leads(p_uid uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE
  v_n       int;
  v_ejemplo text;
  v_cliente uuid;
BEGIN
  IF p_uid IS NULL THEN RETURN; END IF;

  SELECT COUNT(*)::int,
         (array_agg(c.nombre ORDER BY c.created_at))[1],
         CASE WHEN COUNT(*) = 1 THEN (array_agg(c.id ORDER BY c.created_at))[1] END
    INTO v_n, v_ejemplo, v_cliente
    FROM public.clientes c
   WHERE c.responsable_id = p_uid
     AND c.es_lead_campania
     AND c.eliminado_at IS NULL
     AND COALESCE(c.wa_count, 0) = 0 AND COALESCE(c.call_count, 0) = 0
     AND c.created_at > now() - interval '7 days'
     AND NOT EXISTS (
       SELECT 1 FROM public.alarma_pospuesta ap
        WHERE ap.user_id = p_uid AND ap.tipo = 'alarma_lead'
          AND ap.referencia_id = c.id AND ap.hasta > now());

  IF v_n = 0 THEN
    DELETE FROM public.notificaciones WHERE user_id = p_uid AND tipo = 'alarma_lead';
    RETURN;
  END IF;

  -- Se corrige el texto sin tocar si ya se leyó ni volver a mandar el push.
  -- Solo si cambió: esto corre cada 5 minutos para todos.
  WITH nuevo AS (
    SELECT '🔔 ' || v_n || (CASE WHEN v_n = 1 THEN ' lead sin atender' ELSE ' leads sin atender' END) AS titulo,
           CASE WHEN v_n = 1
                THEN v_ejemplo || ' sigue sin contactar. Mándale WhatsApp o llámalo, o pospón el aviso.'
                ELSE 'Tienes ' || v_n || ' leads sin contactar, el primero es ' || v_ejemplo ||
                     '. Mándales WhatsApp o llámalos, o pospón el aviso.' END AS mensaje
  )
  UPDATE public.notificaciones n
     SET titulo = nuevo.titulo, mensaje = nuevo.mensaje, cliente_id = v_cliente
    FROM nuevo
   WHERE n.user_id = p_uid AND n.tipo = 'alarma_lead'
     AND (n.titulo, n.mensaje, n.cliente_id) IS DISTINCT FROM (nuevo.titulo, nuevo.mensaje, v_cliente);
END $fn$;
REVOKE ALL ON FUNCTION public.actualizar_aviso_leads(uuid) FROM PUBLIC, anon, authenticated;

-- ── 3. Al llegar una alarma nueva, se va la anterior ──────────────────────
-- Vale para las dos fuentes: generar_alarmas() y sync-leads-facebook (que la
-- mete en cuanto cae el lead).
CREATE OR REPLACE FUNCTION public.alarma_lead_reemplaza_anterior()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
BEGIN
  INSERT INTO public.alarma_envios (user_id, tipo, created_at)
  VALUES (NEW.user_id, NEW.tipo, NEW.created_at);
  DELETE FROM public.notificaciones
   WHERE user_id = NEW.user_id AND tipo = 'alarma_lead'
     AND id <> NEW.id AND created_at <= NEW.created_at;
  RETURN NULL;
END $fn$;

DROP TRIGGER IF EXISTS trg_alarma_lead_reemplaza_anterior ON public.notificaciones;
CREATE TRIGGER trg_alarma_lead_reemplaza_anterior
  AFTER INSERT ON public.notificaciones
  FOR EACH ROW WHEN (NEW.tipo = 'alarma_lead')
  EXECUTE FUNCTION public.alarma_lead_reemplaza_anterior();

-- ── 4. Al atender un lead, se van sus avisos ──────────────────────────────
CREATE OR REPLACE FUNCTION public.quitar_avisos_lead_atendido()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE
  v_antes boolean := OLD.es_lead_campania AND OLD.eliminado_at IS NULL
                     AND COALESCE(OLD.wa_count, 0) = 0 AND COALESCE(OLD.call_count, 0) = 0;
  v_ahora boolean := NEW.es_lead_campania AND NEW.eliminado_at IS NULL
                     AND COALESCE(NEW.wa_count, 0) = 0 AND COALESCE(NEW.call_count, 0) = 0
                     AND NEW.responsable_id IS NOT DISTINCT FROM OLD.responsable_id;
BEGIN
  -- Solo cuando deja de estar pendiente para quien lo tenía: lo contactó,
  -- se borró, dejó de ser lead o se le pasó a otra persona.
  IF NOT COALESCE(v_antes, false) OR COALESCE(v_ahora, false) OR OLD.responsable_id IS NULL THEN
    RETURN NULL;
  END IF;
  DELETE FROM public.notificaciones
   WHERE user_id = OLD.responsable_id AND cliente_id = OLD.id
     AND tipo IN ('alarma_lead', 'nuevo_cliente');
  PERFORM public.actualizar_aviso_leads(OLD.responsable_id);
  RETURN NULL;
END $fn$;

DROP TRIGGER IF EXISTS trg_quitar_avisos_lead_atendido ON public.clientes;
CREATE TRIGGER trg_quitar_avisos_lead_atendido
  AFTER UPDATE OF wa_count, call_count, eliminado_at, es_lead_campania, responsable_id ON public.clientes
  FOR EACH ROW EXECUTE FUNCTION public.quitar_avisos_lead_atendido();

-- ── 5. Contactar desde la ficha, el CRM o Mi día también es atender ───────
-- Esas pantallas registran el contacto con esta función pero no subían los
-- contadores que mira la alarma. Solo se sube en el PRIMER contacto (si los
-- dos están en 0): "Leads de campaña" ya los sube por su cuenta y así no se
-- cuenta doble.
CREATE OR REPLACE FUNCTION public.registrar_contacto_cliente(p_cliente_id uuid, p_canal text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_uid uuid := auth.uid(); v_tipo text; v_hoy date;
BEGIN
  IF v_uid IS NULL OR p_cliente_id IS NULL THEN RETURN jsonb_build_object('ok', false); END IF;
  v_tipo := CASE WHEN p_canal = 'llamada' THEN 'llamada' ELSE 'mensaje' END;
  IF NOT EXISTS (SELECT 1 FROM public.clientes WHERE id = p_cliente_id AND responsable_id = v_uid) THEN
    RETURN jsonb_build_object('ok', true, 'nuevo', false, 'motivo', 'ajeno');
  END IF;

  UPDATE public.clientes
     SET wa_count   = CASE WHEN v_tipo = 'mensaje' THEN 1 ELSE wa_count END,
         call_count = CASE WHEN v_tipo = 'llamada' THEN 1 ELSE call_count END,
         primer_contacto_at = COALESCE(primer_contacto_at, now())
   WHERE id = p_cliente_id
     AND es_lead_campania
     AND COALESCE(wa_count, 0) = 0 AND COALESCE(call_count, 0) = 0;

  v_hoy := (now() AT TIME ZONE 'America/Mexico_City')::date;
  IF EXISTS (SELECT 1 FROM public.interacciones
             WHERE user_id = v_uid AND cliente_id = p_cliente_id AND tipo = v_tipo
               AND (created_at AT TIME ZONE 'America/Mexico_City')::date = v_hoy) THEN
    RETURN jsonb_build_object('ok', true, 'nuevo', false, 'repetido', true);
  END IF;
  INSERT INTO public.interacciones (user_id, cliente_id, tipo, descripcion)
  VALUES (v_uid, p_cliente_id, v_tipo, CASE WHEN v_tipo = 'llamada' THEN 'Llamada al cliente' ELSE 'Contacto por WhatsApp' END);
  RETURN jsonb_build_object('ok', true, 'nuevo', true);
END $$;

-- ── 6. generar_alarmas: ritmo desde alarma_envios y limpieza ──────────────
CREATE OR REPLACE FUNCTION public.generar_alarmas()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE
  v_hora  int := EXTRACT(hour FROM (now() AT TIME ZONE 'America/Mexico_City'));
  v_leads int := 0;
  v_uid   uuid;
BEGIN
  -- Limpieza (también fuera de horario): avisos de personas que ya no tienen
  -- leads pendientes (los venció el plazo de 7 días o los pospusieron todos).
  FOR v_uid IN SELECT DISTINCT n.user_id FROM public.notificaciones n WHERE n.tipo = 'alarma_lead' LOOP
    PERFORM public.actualizar_aviso_leads(v_uid);
  END LOOP;
  DELETE FROM public.alarma_envios WHERE created_at < now() - interval '2 days';

  IF v_hora < 8 OR v_hora >= 21 THEN
    RETURN jsonb_build_object('ok', true, 'fuera_de_horario', true, 'hora_mx', v_hora);
  END IF;

  WITH pendientes AS (
    SELECT c.responsable_id AS uid,
           COUNT(*)::int    AS n,
           (array_agg(c.nombre ORDER BY c.created_at))[1] AS ejemplo,
           -- Solo sirve si hay UNO: con varios no hay a quién apuntar y el
           -- título ya dice cuántos son.
           CASE WHEN COUNT(*) = 1
                THEN (array_agg(c.id ORDER BY c.created_at))[1]
           END AS cliente
      FROM public.clientes c
     WHERE c.responsable_id IS NOT NULL
       AND c.es_lead_campania
       AND c.eliminado_at IS NULL
       -- Aquí es donde "atender" apaga la alarma: los botones de WhatsApp y
       -- Llamar (en "Leads de campaña", la ficha, el CRM o Mi día) suben
       -- estos dos contadores.
       AND COALESCE(c.wa_count, 0) = 0 AND COALESCE(c.call_count, 0) = 0
       AND c.created_at > now() - interval '7 days'
       AND NOT EXISTS (
         SELECT 1 FROM public.alarma_pospuesta ap
          WHERE ap.user_id = c.responsable_id AND ap.tipo = 'alarma_lead'
            AND ap.referencia_id = c.id AND ap.hasta > now())
     GROUP BY c.responsable_id
  ), llevadas AS (
    -- Cuántas alarmas lleva ya cada persona hoy, y cuándo fue la última. Se
    -- cuentan en alarma_envios: los avisos viejos ya se borran.
    SELECT e.user_id, COUNT(*)::int AS hoy, MAX(e.created_at) AS ultima
      FROM public.alarma_envios e
     WHERE e.tipo = 'alarma_lead'
       AND e.created_at > now() - interval '24 hours'
     GROUP BY e.user_id
  ), listos AS (
    SELECT p.* FROM pendientes p
      LEFT JOIN llevadas l ON l.user_id = p.uid
     WHERE COALESCE(l.hoy, 0) < 16
       -- Los primeros 4 cada 5 minutos, luego cada 20, después cada hora.
       AND (l.ultima IS NULL OR l.ultima < now() - (
             CASE WHEN COALESCE(l.hoy, 0) < 4  THEN interval '5 minutes'
                  WHEN COALESCE(l.hoy, 0) < 10 THEN interval '20 minutes'
                  ELSE interval '60 minutes'
             END))
  ), insertados AS (
    INSERT INTO public.notificaciones (user_id, titulo, mensaje, tipo, cliente_id, accion_url, push_enviado)
    SELECT l.uid,
           '🔔 ' || l.n || (CASE WHEN l.n = 1 THEN ' lead sin atender' ELSE ' leads sin atender' END),
           CASE WHEN l.n = 1
                THEN l.ejemplo || ' sigue sin contactar. Mándale WhatsApp o llámalo, o pospón el aviso.'
                ELSE 'Tienes ' || l.n || ' leads sin contactar, el primero es ' || l.ejemplo ||
                     '. Mándales WhatsApp o llámalos, o pospón el aviso.' END,
           'alarma_lead', l.cliente, '/leads-campania', false
      FROM listos l
    RETURNING 1
  )
  SELECT COUNT(*) INTO v_leads FROM insertados;

  RETURN jsonb_build_object('ok', true, 'avisos_leads', v_leads, 'hora_mx', v_hora);
END $fn$;

-- ── 7. Limpieza de lo que ya se juntó ─────────────────────────────────────
-- a) De las alarmas repetidas, solo la última de cada persona.
DELETE FROM public.notificaciones n
 WHERE n.tipo = 'alarma_lead'
   AND EXISTS (SELECT 1 FROM public.notificaciones m
                WHERE m.user_id = n.user_id AND m.tipo = 'alarma_lead'
                  AND (m.created_at, m.id) > (n.created_at, n.id));

-- b) Esa última, al día con lo que de verdad queda pendiente (o fuera).
DO $$
DECLARE v_uid uuid;
BEGIN
  FOR v_uid IN SELECT DISTINCT user_id FROM public.notificaciones WHERE tipo = 'alarma_lead' LOOP
    PERFORM public.actualizar_aviso_leads(v_uid);
  END LOOP;
END $$;

-- c) "Nuevo lead de campaña" de leads que ya se atendieron o se borraron.
DELETE FROM public.notificaciones n
 USING public.clientes c
 WHERE n.tipo = 'nuevo_cliente'
   AND n.cliente_id = c.id
   AND c.es_lead_campania
   AND (COALESCE(c.wa_count, 0) > 0 OR COALESCE(c.call_count, 0) > 0 OR c.eliminado_at IS NOT NULL);

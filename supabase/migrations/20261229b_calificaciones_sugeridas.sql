-- Historial del nivel de interés que sugiere la app (lib/calificacion.ts).
--
-- Sirve para comprobar si la regla acierta: qué sugirió, por qué, cuándo, y
-- qué nivel eligió después el asesor. Sin esto no hay con qué medirla.
-- Todo es nuevo: no cambia tablas ni funciones existentes.

CREATE TABLE IF NOT EXISTS public.calificaciones_sugeridas (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  cliente_id   uuid NOT NULL REFERENCES public.clientes(id) ON DELETE CASCADE,
  user_id      uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  version      int  NOT NULL,
  nivel        text NOT NULL CHECK (nivel IN ('alto', 'medio', 'bajo')),
  puntos       int,
  porque       text[] NOT NULL DEFAULT '{}',
  estado       text,          -- etapa del cliente en ese momento
  nivel_asesor text,          -- el que ya tenía puesto, si tenía
  elegido      text,          -- el que puso el asesor DESPUÉS de la sugerencia
  elegido_at   timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_calif_sug_cliente
  ON public.calificaciones_sugeridas (cliente_id, id DESC);
-- Sin políticas: solo se escribe por las funciones de abajo.
ALTER TABLE public.calificaciones_sugeridas ENABLE ROW LEVEL SECURITY;

-- Último contacto real de cada cliente: {cliente_id: fecha}. Cada quien ve los
-- suyos; admin y gerente, los de todos. Las notas no cuentan como contacto.
CREATE OR REPLACE FUNCTION public.ultimo_contacto_clientes(p_responsable uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT COALESCE(jsonb_object_agg(x.cliente_id, x.ult), '{}'::jsonb)
  FROM (
    SELECT i.cliente_id, max(i.created_at) AS ult
    FROM public.interacciones i
    JOIN public.clientes c ON c.id = i.cliente_id
    WHERE i.tipo IN ('mensaje', 'llamada', 'visita')
      AND c.eliminado_at IS NULL
      AND (p_responsable IS NULL OR c.responsable_id = p_responsable)
      AND (c.responsable_id = auth.uid() OR EXISTS (
        SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role IN ('admin', 'gerente')))
    GROUP BY i.cliente_id
  ) x;
$$;
REVOKE ALL ON FUNCTION public.ultimo_contacto_clientes(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ultimo_contacto_clientes(uuid) TO authenticated;

-- Guarda las sugerencias de los clientes PROPIOS, solo cuando cambian.
CREATE OR REPLACE FUNCTION public.registrar_calificaciones(p_version int, p_filas jsonb)
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_uid uuid := auth.uid(); v_n int;
BEGIN
  IF v_uid IS NULL OR jsonb_typeof(p_filas) <> 'array' OR jsonb_array_length(p_filas) > 2000 THEN RETURN 0; END IF;
  INSERT INTO public.calificaciones_sugeridas (cliente_id, user_id, version, nivel, puntos, porque, estado, nivel_asesor)
  SELECT c.id, v_uid, p_version, f.nivel, f.puntos, COALESCE(f.porque, '{}'), c.estado, c.nivel_interes
  FROM (SELECT DISTINCT ON (r.id) r.*
        FROM jsonb_to_recordset(p_filas) AS r(id uuid, nivel text, puntos int, porque text[]) ORDER BY r.id) f
  JOIN public.clientes c ON c.id = f.id AND c.responsable_id = v_uid AND c.eliminado_at IS NULL
  LEFT JOIN LATERAL (
    SELECT s.nivel, s.version FROM public.calificaciones_sugeridas s
    WHERE s.cliente_id = c.id ORDER BY s.id DESC LIMIT 1
  ) ult ON true
  WHERE f.nivel IN ('alto', 'medio', 'bajo')
    AND (ult.nivel IS DISTINCT FROM f.nivel OR ult.version IS DISTINCT FROM p_version);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END $$;
REVOKE ALL ON FUNCTION public.registrar_calificaciones(int, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.registrar_calificaciones(int, jsonb) TO authenticated;

-- Cuando el asesor pone o cambia el nivel, queda junto a la última sugerencia.
CREATE OR REPLACE FUNCTION public.fn_calificacion_elegida()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  UPDATE public.calificaciones_sugeridas
     SET elegido = NEW.nivel_interes, elegido_at = now()
   WHERE id = (SELECT max(id) FROM public.calificaciones_sugeridas WHERE cliente_id = NEW.id);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.fn_calificacion_elegida() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS tr_calificacion_elegida ON public.clientes;
CREATE TRIGGER tr_calificacion_elegida
  AFTER UPDATE OF nivel_interes ON public.clientes
  FOR EACH ROW WHEN (NEW.nivel_interes IS NOT NULL AND OLD.nivel_interes IS DISTINCT FROM NEW.nivel_interes)
  EXECUTE FUNCTION public.fn_calificacion_elegida();

-- Aviso al asesor cuando su cliente abre la colección que le mandó.
--
-- Hoy solo se avisa si marca una favorita. Las aperturas ya se cuentan
-- (coleccion_publica suma `vistas`); aquí solo se agregan disparadores: no se
-- cambia ninguna función existente.
--   · Avisa la primera vez y, si vuelve después de 24 horas, otra vez.
--   · No avisa si la abre alguien del equipo con su sesión iniciada.
--   · El aviso se va completando con las propiedades que abrió.
--   · Si algo falla aquí, el cliente ve su colección igual.

-- Parte de la lista vigente (20261229_reactivar_cliente.sql) + 'coleccion_abierta'.
ALTER TABLE public.notificaciones DROP CONSTRAINT IF EXISTS notificaciones_tipo_check;
ALTER TABLE public.notificaciones ADD CONSTRAINT notificaciones_tipo_check CHECK (tipo IN (
  'nueva_propiedad', 'destacada', 'exclusiva', 'recordatorio', 'nuevo_cliente', 'login', 'tienda',
  'ruleta', 'cofre', 'lead_caliente', 'apartado', 'registro_constructora', 'sistema', 'cita',
  'ascenso_rol', 'bajada_precio', 'coleccion_favorito', 'solicitud_web', 'anuncio', 'alarma_lead',
  'alarma_retro', 'propiedad_libre', 'match_cliente', 'reel_visto', 'aviso_chatbot',
  'reactivar_cliente', 'coleccion_abierta'
));

ALTER TABLE public.colecciones ADD COLUMN IF NOT EXISTS aviso_apertura_at timestamptz;

CREATE OR REPLACE FUNCTION public.fn_coleccion_abierta()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_quien text;
BEGIN
  IF auth.uid() IS NOT NULL OR NEW.es_directas OR NEW.es_invitacion
     OR NEW.aviso_apertura_at > now() - interval '24 hours'
     OR NOT EXISTS (SELECT 1 FROM public.coleccion_items WHERE coleccion_id = NEW.id) THEN
    RETURN NEW;
  END IF;
  v_quien := COALESCE(NULLIF(trim(NEW.cliente_nombre), ''), 'Un cliente');
  BEGIN
    INSERT INTO public.notificaciones (user_id, accion_url, titulo, mensaje, tipo)
    VALUES (
      NEW.agente_id,
      '/(prospectador)/coleccion-detalle?id=' || NEW.id,
      '👀 ' || v_quien || CASE WHEN NEW.aviso_apertura_at IS NULL THEN ' abrió tu colección' ELSE ' volvió a abrir tu colección' END,
      'Está viendo las propiedades que le mandaste. Es buen momento para escribirle.',
      'coleccion_abierta'
    );
    NEW.aviso_apertura_at := now();
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'fn_coleccion_abierta: %', SQLERRM;
  END;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.fn_coleccion_abierta() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS tr_coleccion_abierta ON public.colecciones;
CREATE TRIGGER tr_coleccion_abierta
  BEFORE UPDATE OF vistas ON public.colecciones
  FOR EACH ROW WHEN (NEW.vistas > OLD.vistas)
  EXECUTE FUNCTION public.fn_coleccion_abierta();

-- Al abrir la ficha de una propiedad, se anota en el aviso de esa colección.
CREATE OR REPLACE FUNCTION public.fn_coleccion_vio_propiedad()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_lista text;
BEGIN
  IF auth.uid() IS NOT NULL THEN RETURN NULL; END IF;
  SELECT string_agg(p.codigo, ', ' ORDER BY i.vistas DESC, i.orden) INTO v_lista
    FROM public.coleccion_items i JOIN public.propiedades p ON p.id = i.propiedad_id
   WHERE i.coleccion_id = NEW.coleccion_id AND i.visto_at IS NOT NULL;
  UPDATE public.notificaciones SET mensaje = 'Abrió: ' || v_lista || '. Es buen momento para escribirle.'
   WHERE id = (
     SELECT n.id FROM public.notificaciones n JOIN public.colecciones c ON c.id = NEW.coleccion_id
      WHERE n.user_id = c.agente_id AND n.tipo = 'coleccion_abierta'
        AND n.accion_url = '/(prospectador)/coleccion-detalle?id=' || c.id
        AND n.created_at > now() - interval '24 hours'
      ORDER BY n.created_at DESC LIMIT 1)
     AND v_lista IS NOT NULL;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'fn_coleccion_vio_propiedad: %', SQLERRM;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.fn_coleccion_vio_propiedad() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS tr_coleccion_vio_propiedad ON public.coleccion_items;
CREATE TRIGGER tr_coleccion_vio_propiedad
  AFTER UPDATE OF vistas ON public.coleccion_items
  FOR EACH ROW WHEN (NEW.vistas > OLD.vistas)
  EXECUTE FUNCTION public.fn_coleccion_vio_propiedad();

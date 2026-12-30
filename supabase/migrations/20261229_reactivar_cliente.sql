-- Reactivación por match: aviso nuevo "reactivar_cliente".
--
-- Cuando entra una propiedad que le queda a un cliente DORMIDO (3 semanas sin
-- contacto, o en "no contesta"), alertas-match-clientes ya no manda el aviso
-- normal de match: manda este, que en la app sale como popup y con el mensaje
-- de reactivación listo para mandar por WhatsApp.
--
-- Parte de la lista VIVA de tipos (25, la última la puso
-- 20261221c_avisos_chatbot.sql) y solo agrega 'reactivar_cliente'.

ALTER TABLE public.notificaciones DROP CONSTRAINT IF EXISTS notificaciones_tipo_check;
ALTER TABLE public.notificaciones ADD CONSTRAINT notificaciones_tipo_check CHECK (tipo = ANY (ARRAY[
  'nueva_propiedad', 'destacada', 'exclusiva', 'recordatorio', 'nuevo_cliente', 'login', 'tienda',
  'ruleta', 'cofre', 'lead_caliente', 'apartado', 'registro_constructora', 'sistema', 'cita',
  'ascenso_rol', 'bajada_precio', 'coleccion_favorito', 'solicitud_web', 'anuncio', 'alarma_lead',
  'alarma_retro', 'propiedad_libre', 'match_cliente', 'reel_visto', 'aviso_chatbot',
  'reactivar_cliente'
]::text[]));

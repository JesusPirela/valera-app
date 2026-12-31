-- Lo que la gente dice en el micrófono del buscador de Propiedades, en TEXTO
-- (el audio nunca se guarda). Sirve para corregir lo que no se entiende con
-- frases reales. Solo lo lee el servidor y se borra a los 90 días.
CREATE TABLE IF NOT EXISTS public.busquedas_voz (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  texto      text NOT NULL,
  creado_en  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS busquedas_voz_user_idx ON public.busquedas_voz (user_id, creado_en);
ALTER TABLE public.busquedas_voz ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.busquedas_voz FROM anon, authenticated;
GRANT ALL ON public.busquedas_voz TO service_role;

SELECT cron.unschedule('purgar-busquedas-voz')
 WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'purgar-busquedas-voz');
SELECT cron.schedule('purgar-busquedas-voz', '50 9 * * *',
  $c$ DELETE FROM public.busquedas_voz WHERE creado_en < now() - interval '90 days' $c$);

SELECT pg_notify('pgrst', 'reload schema');

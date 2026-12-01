-- 20261127_aliados_3 quitó telefono/email a authenticated, pero no a anon (ni a
-- PUBLIC): sin sesión se seguían leyendo. anon queda solo con lo no sensible.
BEGIN;

REVOKE SELECT ON public.inmobiliarias FROM PUBLIC, anon;
GRANT SELECT (id, nombre, logo_url, sitio_web, exclusiva, es_aliada, comparte_catalogo, created_at)
  ON public.inmobiliarias TO anon;

COMMIT;

SELECT pg_notify('pgrst', 'reload schema');

-- REVERTIR
--   grant select on public.inmobiliarias to anon;

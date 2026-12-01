-- inmobiliarias tiene SELECT por columna (20261127_aliados_3): toda columna
-- nueva necesita su GRANT o cualquier consulta que la pida falla completa.
GRANT SELECT (comparte_catalogo) ON public.inmobiliarias TO authenticated;

SELECT pg_notify('pgrst', 'reload schema');

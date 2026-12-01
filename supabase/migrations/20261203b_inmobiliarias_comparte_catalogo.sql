-- CUENTAS DE INMOBILIARIA ALIADA · catálogo compartido, por inmobiliaria.
--
-- Hoy el feed general de Valera (prospectador-propiedades) esconde TODO lo
-- que es de una inmobiliaria aliada, salvo a su propio dueño (ver el filtro
-- TEMPORAL en (prospectador)/propiedades.tsx) — el catálogo compartido entre
-- agencias todavía no estaba listo. Se pidió activarlo para UNA agencia en
-- particular (Inversa Arquitectura y Real Estate): sus propiedades deben
-- verse también en el catálogo general, no solo en el suyo.
--
-- En vez de hacerlo por nombre a mano en el código, la bandera vive en la
-- base: así se puede prender para otra agencia después sin tocar la app.
alter table public.inmobiliarias
  add column if not exists comparte_catalogo boolean not null default false;

comment on column public.inmobiliarias.comparte_catalogo is
  'true = sus propiedades se ven también en el catálogo GENERAL de Valera, no solo en el suyo propio.';

update public.inmobiliarias
   set comparte_catalogo = true
 where trim(nombre) ilike 'Inversa Arquitectura y Real Estate';

SELECT pg_notify('pgrst', 'reload schema');

-- REVERTIR
--   alter table public.inmobiliarias drop column comparte_catalogo;

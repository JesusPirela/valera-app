-- Alertas al asesor: "esta propiedad que acaban de subir le queda a tu cliente".
--
-- La edge function alertas-match-clientes revisa cada 10 min las propiedades
-- disponibles que todavía no pasó por aquí, las cruza contra los clientes
-- activos (presupuesto + zona + operación, con el mismo intérprete de
-- lib/match-propiedades.ts que usa "Propiedades para este cliente") y manda UN
-- aviso por asesor y propiedad.
--
-- Reversión:
--   select cron.unschedule('alertas-match-clientes');
--   drop table public.alertas_match_props;
--   (el CHECK de notificaciones puede quedarse: solo agrega un valor)

-- 1) Qué propiedades ya se revisaron. Una fila por propiedad: así una
--    propiedad que tarda en publicarse (inventario → catálogo) se revisa el
--    día que de verdad aparece, no el día que se creó.
create table if not exists public.alertas_match_props (
  propiedad_id uuid primary key references public.propiedades(id) on delete cascade,
  procesada_at timestamptz not null default now(),
  asesores     int not null default 0,
  clientes     int not null default 0
);
alter table public.alertas_match_props enable row level security;
-- Sin políticas: solo la escribe y la lee el servidor (llave de servicio).

-- 2) Lo que ya está en el catálogo HOY no es "nuevo": se marca revisado sin
--    avisar. Si no, el primer ciclo mandaría miles de avisos de una vez.
insert into public.alertas_match_props (propiedad_id, procesada_at)
select id, now() from public.propiedades
 where estado = 'disponible' and es_inventario = false
on conflict do nothing;

-- 3) El tipo de aviso nuevo. Se parte de la definición VIGENTE en la base
--    (9/dic/2026), no del último .sql: ver reference_deploy_pipeline.
alter table public.notificaciones drop constraint if exists notificaciones_tipo_check;
alter table public.notificaciones add constraint notificaciones_tipo_check check (tipo = any (array[
  'nueva_propiedad','destacada','exclusiva','recordatorio','nuevo_cliente','login','tienda',
  'ruleta','cofre','lead_caliente','apartado','registro_constructora','sistema','cita',
  'ascenso_rol','bajada_precio','coleccion_favorito','solicitud_web','anuncio','alarma_lead',
  'alarma_retro','propiedad_libre',
  'match_cliente'
]::text[]));

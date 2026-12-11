-- Historial de Valera IA (11/dic/2026)
--
-- Valera IA ya no es solo de admins: el equipo la usa en modo "personal"
-- (función valera-ai-equipo), que solo lee datos de quien pregunta con SU
-- sesión (RLS). Aquí queda TODO lo que se le pregunta, para que los admins
-- revisen si alguien intenta sacar información que no le toca.
--
--   modo: directo   → se contestó desde la base, sin IA (0 tokens)
--         ia        → se usó un modelo de IA
--         limite    → la persona ya gastó sus preguntas con IA del día
--         bloqueado → la pregunta pedía algo prohibido; no se contestó
--         admin     → pregunta de un admin en el chat completo (valera-ai)
--         error     → falló algo
--
-- Solo los admins pueden leerla y marcarla como revisada. Nadie con sesión
-- puede escribir: la llenan las edge functions con la llave de servicio.

create table if not exists public.ia_historial (
  id           bigserial primary key,
  user_id      uuid references public.profiles(id) on delete set null,
  rol          text,
  pregunta     text not null,
  respuesta    text,
  modo         text not null check (modo in ('directo','ia','limite','bloqueado','admin','error')),
  intencion    text,
  herramientas text[],
  modelo       text,
  sospechosa   boolean not null default false,
  motivo       text,
  revisada     boolean not null default false,
  created_at   timestamptz not null default now()
);

create index if not exists ia_historial_user_fecha on public.ia_historial (user_id, created_at desc);
create index if not exists ia_historial_fecha on public.ia_historial (created_at desc);
create index if not exists ia_historial_sospechosas on public.ia_historial (created_at desc) where sospechosa;

alter table public.ia_historial enable row level security;

drop policy if exists ia_historial_admin_select on public.ia_historial;
create policy ia_historial_admin_select on public.ia_historial
  for select to authenticated
  using (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'));

drop policy if exists ia_historial_admin_revisar on public.ia_historial;
create policy ia_historial_admin_revisar on public.ia_historial
  for update to authenticated
  using (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'))
  with check (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'));

-- Ni anon ni usuarios insertan/borran; el admin solo puede cambiar "revisada".
revoke all on public.ia_historial from anon;
revoke insert, delete, truncate on public.ia_historial from authenticated;
revoke update on public.ia_historial from authenticated;
grant select on public.ia_historial to authenticated;
grant update (revisada) on public.ia_historial to authenticated;

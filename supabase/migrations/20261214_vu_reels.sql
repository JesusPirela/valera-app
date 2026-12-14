-- Reels de Valera University (14/dic/2026)
--
-- Videos cortos verticales que suben los admins. El archivo vive en Cloudflare
-- R2 (no cobra por reproducciones ni descargas); aquí solo va la ficha.
-- La edge function reels-r2 firma las URLs para subir, ver y descargar.
-- Verlos es opcional; vu_reels_vistos solo sirve para marcar "nuevo".

create table if not exists public.vu_reels (
  id           uuid primary key default gen_random_uuid(),
  titulo       text not null check (char_length(titulo) between 1 and 120),
  descripcion  text check (descripcion is null or char_length(descripcion) <= 600),
  r2_key       text not null unique,
  peso_bytes   bigint,
  publicado    boolean not null default true,
  orden        integer not null default 0,
  created_by   uuid references public.profiles(id) on delete set null,
  created_at   timestamptz not null default now()
);
create index if not exists vu_reels_lista on public.vu_reels (publicado, orden desc, created_at desc);

create table if not exists public.vu_reels_vistos (
  user_id   uuid not null references public.profiles(id) on delete cascade,
  reel_id   uuid not null references public.vu_reels(id) on delete cascade,
  visto_at  timestamptz not null default now(),
  primary key (user_id, reel_id)
);

alter table public.vu_reels enable row level security;
alter table public.vu_reels_vistos enable row level security;

-- Ver: cualquier cuenta del equipo (no aliados) ve los publicados; admin ve todos.
drop policy if exists vu_reels_ver on public.vu_reels;
create policy vu_reels_ver on public.vu_reels for select to authenticated
  using (
    (publicado and exists (select 1 from public.profiles p where p.id = (select auth.uid())
                             and p.role not in ('aliado_admin', 'aliado_agente')))
    or exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin')
  );

-- Crear/editar/borrar: solo admin.
drop policy if exists vu_reels_admin on public.vu_reels;
create policy vu_reels_admin on public.vu_reels for all to authenticated
  using (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'))
  with check (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'));

-- Vistos: cada quien los suyos.
drop policy if exists vu_reels_vistos_propios on public.vu_reels_vistos;
create policy vu_reels_vistos_propios on public.vu_reels_vistos for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

revoke all on public.vu_reels, public.vu_reels_vistos from anon;

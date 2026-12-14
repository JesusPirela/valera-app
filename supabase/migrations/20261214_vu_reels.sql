-- Reels de Valera University (14/dic/2026)
--
-- Videos cortos verticales que suben los admins. El archivo vive en Supabase
-- Storage (bucket privado vu-reels, máx. 100 MB por video, fuera de la base de
-- datos); aquí solo va la ficha. La app usa URLs firmadas para ver/descargar.
-- Verlos es opcional; vu_reels_vistos solo sirve para marcar "nuevo".

create table if not exists public.vu_reels (
  id           uuid primary key default gen_random_uuid(),
  titulo       text not null check (char_length(titulo) between 1 and 120),
  descripcion  text check (descripcion is null or char_length(descripcion) <= 600),
  archivo      text not null unique,   -- ruta dentro del bucket vu-reels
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

-- ── Archivos (Storage) ──────────────────────────────────────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('vu-reels', 'vu-reels', false, 104857600, array['video/mp4', 'video/quicktime', 'video/webm', 'video/x-m4v'])
on conflict (id) do update
  set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- Ver/descargar (URL firmada): equipo, no aliados.
drop policy if exists vu_reels_archivos_ver on storage.objects;
create policy vu_reels_archivos_ver on storage.objects for select to authenticated
  using (bucket_id = 'vu-reels' and exists (select 1 from public.profiles p where p.id = (select auth.uid())
                                             and p.role not in ('aliado_admin', 'aliado_agente')));

-- Subir/borrar: solo admin.
drop policy if exists vu_reels_archivos_subir on storage.objects;
create policy vu_reels_archivos_subir on storage.objects for insert to authenticated
  with check (bucket_id = 'vu-reels' and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'));
drop policy if exists vu_reels_archivos_borrar on storage.objects;
create policy vu_reels_archivos_borrar on storage.objects for delete to authenticated
  using (bucket_id = 'vu-reels' and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'));

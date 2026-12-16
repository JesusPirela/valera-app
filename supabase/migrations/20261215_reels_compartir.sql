-- Compartir reels con clientes por enlace (15/dic/2026)
--
-- · El admin marca qué reels se pueden compartir (compartible). Los de
--   capacitación interna se quedan sin botón.
-- · Cada persona genera SU enlace (/reel/<token>), con o sin sus datos de
--   contacto. Se reutiliza el mismo token para el mismo reel/persona/modo, así
--   que compartir mil veces no llena la base.
-- · La página pública pide el video a la función reel-publico, que firma una
--   URL temporal y respeta el tope mensual de reels (reels_estado).
-- · La portada (para la vista previa de WhatsApp) va en un bucket PÚBLICO
--   aparte: es una imagen chica sin nada sensible.

alter table public.vu_reels add column if not exists compartible boolean not null default false;
alter table public.vu_reels add column if not exists portada text;   -- ruta en vu-reels-portadas

create table if not exists public.vu_reels_compartidos (
  token         text primary key,
  reel_id       uuid not null references public.vu_reels(id) on delete cascade,
  user_id       uuid references public.profiles(id) on delete set null,
  con_contacto  boolean not null default false,
  vistas        integer not null default 0,
  ultima_vista  timestamptz,
  created_at    timestamptz not null default now(),
  unique (reel_id, user_id, con_contacto)
);

alter table public.vu_reels_compartidos enable row level security;
drop policy if exists vu_reels_compartidos_ver on public.vu_reels_compartidos;
create policy vu_reels_compartidos_ver on public.vu_reels_compartidos for select to authenticated
  using (user_id = (select auth.uid())
         or exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'));
revoke all on public.vu_reels_compartidos from anon;
revoke insert, update, delete on public.vu_reels_compartidos from authenticated;

-- Genera (o reutiliza) el enlace de quien comparte.
create or replace function public.reel_compartir(p_reel uuid, p_con_contacto boolean)
returns text
language plpgsql security definer set search_path = public, extensions
as $$
declare
  v_yo uuid := auth.uid();
  v_token text;
begin
  if v_yo is null or not exists (
    select 1 from public.profiles p where p.id = v_yo and coalesce(p.activo, true)
      and p.role not in ('aliado_admin', 'aliado_agente')
  ) then
    raise exception 'No autorizado';
  end if;
  if not exists (select 1 from public.vu_reels r where r.id = p_reel and r.publicado and r.compartible) then
    raise exception 'Este reel no se puede compartir';
  end if;

  select c.token into v_token from public.vu_reels_compartidos c
   where c.reel_id = p_reel and c.user_id = v_yo and c.con_contacto = coalesce(p_con_contacto, false);
  if v_token is not null then return v_token; end if;

  loop
    -- 10 caracteres base62-ish: no adivinable, corto para WhatsApp.
    v_token := substr(translate(encode(gen_random_bytes(12), 'base64'), '+/=', 'xyz'), 1, 10);
    begin
      insert into public.vu_reels_compartidos (token, reel_id, user_id, con_contacto)
      values (v_token, p_reel, v_yo, coalesce(p_con_contacto, false));
      return v_token;
    exception when unique_violation then
      -- choque de token (casi imposible) o carrera con el mismo reel/persona
      select c.token into v_token from public.vu_reels_compartidos c
       where c.reel_id = p_reel and c.user_id = v_yo and c.con_contacto = coalesce(p_con_contacto, false);
      if v_token is not null then return v_token; end if;
    end;
  end loop;
end $$;

-- Lo mínimo para la vista previa de WhatsApp (la usa reel.php con la llave pública).
create or replace function public.reel_vista_previa(p_token text)
returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object('titulo', r.titulo, 'descripcion', r.descripcion, 'portada', r.portada)
  from public.vu_reels_compartidos c
  join public.vu_reels r on r.id = c.reel_id
  where c.token = p_token and r.publicado and r.compartible
$$;

revoke all on function public.reel_compartir(uuid, boolean) from public, anon;
grant execute on function public.reel_compartir(uuid, boolean) to authenticated;
revoke all on function public.reel_vista_previa(text) from public;
grant execute on function public.reel_vista_previa(text) to anon, authenticated;

-- ── Portadas (públicas, máx. 1 MB, solo imágenes) ───────────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('vu-reels-portadas', 'vu-reels-portadas', true, 1048576, array['image/jpeg', 'image/webp', 'image/png'])
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists vu_reels_portadas_subir on storage.objects;
create policy vu_reels_portadas_subir on storage.objects for insert to authenticated
  with check (bucket_id = 'vu-reels-portadas' and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'));
drop policy if exists vu_reels_portadas_borrar on storage.objects;
create policy vu_reels_portadas_borrar on storage.objects for delete to authenticated
  using (bucket_id = 'vu-reels-portadas' and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'));

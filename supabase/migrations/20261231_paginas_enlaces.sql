-- Página de enlaces del asesor (/a/<id>), editable desde su perfil.
create table if not exists public.paginas_enlaces (
  user_id     uuid primary key references public.profiles(id) on delete cascade,
  titulo      text check (char_length(titulo) <= 80),
  bio         text check (char_length(bio) <= 300),
  links       jsonb not null default '[]'::jsonb,   -- [{ "texto": "Instagram", "url": "https://..." }]
  destacadas  text[] not null default '{}',          -- códigos VR- en orden
  updated_at  timestamptz not null default now(),
  constraint paginas_enlaces_links_arr check (jsonb_typeof(links) = 'array' and jsonb_array_length(links) <= 10),
  constraint paginas_enlaces_dest_max check (coalesce(array_length(destacadas, 1), 0) <= 12)
);
alter table public.paginas_enlaces enable row level security;
drop policy if exists paginas_enlaces_propia on public.paginas_enlaces;
create policy paginas_enlaces_propia on public.paginas_enlaces for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
-- La lectura pública la hace el servidor (bot-campania ?asesor_publico) con la llave de servicio.

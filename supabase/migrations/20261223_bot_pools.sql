-- Pools de asesores para el bot de campañas: a una campaña se le asigna una
-- pool y cada lead que el bot deja perfilado le llega, por turno, al asesor
-- de la pool que lleva más tiempo sin recibir uno.
create table if not exists public.bot_pools (
  id uuid primary key default gen_random_uuid(),
  nombre text not null,
  miembros uuid[] not null default '{}',
  created_at timestamptz not null default now()
);
alter table public.bot_pools enable row level security;
drop policy if exists bot_pools_leer on public.bot_pools;
create policy bot_pools_leer on public.bot_pools for select to authenticated using (true);
drop policy if exists bot_pools_staff on public.bot_pools;
create policy bot_pools_staff on public.bot_pools for all to authenticated
  using (public.es_staff_campanias()) with check (public.es_staff_campanias());

alter table public.campanias add column if not exists bot_pool_id uuid references public.bot_pools(id) on delete set null;

-- Siguiente asesor de la pool: el que hace más tiempo no recibe un lead del bot.
create or replace function public.bot_siguiente_de_pool(p_pool uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select m from unnest((select miembros from public.bot_pools where id = p_pool)) m
  join public.profiles p on p.id = m
  left join lateral (select max(asignado_at) ult from public.bot_conversaciones where asignado_a = m) u on true
  order by u.ult nulls first, random()
  limit 1
$$;

insert into public.bot_pools (nombre, miembros)
select 'Pool asesores', array[
  'd4f1ad69-c2b1-4f78-9fc8-626881bf27c3'::uuid, -- Martin Ballesteros
  'c89c6876-5b13-42c8-b11e-86e6b48360b3'::uuid, -- Ruben Admin
  '7a821101-8d1d-42c2-ac23-00105ae6fe43'::uuid, -- Roberto Betito
  '1ac09f2f-1bfd-4424-8693-b09f7ba36f00'::uuid  -- Andres Asesor
]
where not exists (select 1 from public.bot_pools where nombre = 'Pool asesores');

-- CRM de propietarios y bandeja de campaña para el rol GERENTE.
--
-- Lo que hacía falta, y por qué:
--
--   1. Un lead de campaña no tenía estado propio. La pantalla vieja
--      (campaign-leads.tsx) leía de `campaign_leads`, que está MUERTA: 1 fila,
--      la última de junio. La tabla viva es `leads_campania` (508 filas, con
--      altas de hoy). Ahí se agregan las dos cubetas que se pidieron:
--      "por contactar" (nadie le ha marcado) y "por atender" (ya contestó y
--      falta seguimiento).
--
--   2. Un propietario es un cliente con tipo_operacion = 'captacion'. Ya
--      existía esa opción en el alta, pero sin dónde guardar lo suyo: dónde
--      tiene la propiedad, si la vende o la renta, y el enlace a la ficha de
--      la Valera App.
--
--   3. Un gerente NO podía hacer nada de esto. En leads_campania solo veía los
--      leads ya ligados a un cliente suyo, y en clientes podía mirar todo pero
--      no dar de alta ni editar lo ajeno (eso era solo de admin).
--
-- Para revertir, al final del archivo está el SQL de vuelta atrás.

-- ── 1. Las dos cubetas de un lead de campaña ────────────────────────────────
alter table public.leads_campania
  add column if not exists estado text not null default 'nuevo';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.leads_campania'::regclass
      and conname = 'leads_campania_estado_check'
  ) then
    alter table public.leads_campania
      add constraint leads_campania_estado_check
      check (estado in ('nuevo', 'por_contactar', 'por_atender', 'en_crm', 'descartado'));
  end if;
end $$;

-- Los que ya entraron al CRM se marcan como tales: cliente_id es la prueba.
update public.leads_campania set estado = 'en_crm'
where cliente_id is not null and estado = 'nuevo';

create index if not exists idx_leads_campania_estado
  on public.leads_campania (estado, created_at desc);

-- ── 2. Lo que necesita un propietario ───────────────────────────────────────
alter table public.clientes
  -- Si quiere VENDER o RENTAR su propiedad. Ojo: no es tipo_operacion, que
  -- vale 'captacion' justamente para marcar que esta persona es propietaria.
  add column if not exists prop_operacion text,
  -- Dónde tiene la propiedad, en texto libre: colonia, fraccionamiento o
  -- dirección. No se reusa zona_busqueda, que es lo que BUSCA un comprador.
  add column if not exists prop_ubicacion text,
  -- El enlace a la ficha de la Valera App. Se guarda el id de la propiedad y
  -- no una URL pegada a mano: así el enlace nunca queda roto, y si la
  -- propiedad se borra esto se pone en NULL solo.
  add column if not exists propiedad_id uuid;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.clientes'::regclass
      and conname = 'clientes_prop_operacion_check'
  ) then
    alter table public.clientes
      add constraint clientes_prop_operacion_check
      check (prop_operacion is null or prop_operacion in ('venta', 'renta'));
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.clientes'::regclass
      and conname = 'clientes_propiedad_id_fkey'
  ) then
    alter table public.clientes
      add constraint clientes_propiedad_id_fkey
      foreign key (propiedad_id) references public.propiedades(id) on delete set null;
  end if;
end $$;

-- El CRM de propietarios filtra siempre por esto.
create index if not exists idx_clientes_propietarios
  on public.clientes (tipo_operacion, updated_at desc)
  where tipo_operacion = 'captacion';

-- ── 3. Permisos del gerente ─────────────────────────────────────────────────
--
-- Se usa una función y no "role = 'gerente'" suelto en cada política: si el
-- perfil no existe, role es NULL y una comparación suelta se comporta distinto
-- según cómo esté escrita. Aquí siempre devuelve true o false, nunca NULL.
create or replace function public.es_gerente()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select p.role = 'gerente' from public.profiles p where p.id = auth.uid()),
    false
  );
$$;

revoke execute on function public.es_gerente() from public, anon;
grant execute on function public.es_gerente() to authenticated, service_role;

-- El gerente ve y mueve los leads de campaña. Es su bandeja: sin esto, la
-- pantalla le sale vacía porque solo veía los leads ya ligados a un cliente
-- suyo.
drop policy if exists leads_campania_gerente_select on public.leads_campania;
create policy leads_campania_gerente_select on public.leads_campania
  for select to authenticated
  using (public.es_gerente());

drop policy if exists leads_campania_gerente_update on public.leads_campania;
create policy leads_campania_gerente_update on public.leads_campania
  for update to authenticated
  using (public.es_gerente())
  with check (public.es_gerente());

-- El gerente ya MIRABA todos los clientes (gerente_select_clientes). Lo que no
-- podía era dar de alta ni editar los que no son suyos, y las dos cosas hacen
-- falta para pasar un lead al CRM y para llevar el de propietarios.
drop policy if exists clientes_insert_gerente on public.clientes;
create policy clientes_insert_gerente on public.clientes
  for insert to authenticated
  with check (public.es_gerente());

drop policy if exists clientes_update_gerente on public.clientes;
create policy clientes_update_gerente on public.clientes
  for update to authenticated
  using (public.es_gerente())
  with check (public.es_gerente());

-- Ojo con lo que NO se le dio: borrar. clientes_delete sigue siendo del
-- responsable o de un admin.

-- ── Para revertir todo esto ─────────────────────────────────────────────────
--
-- drop policy if exists clientes_update_gerente on public.clientes;
-- drop policy if exists clientes_insert_gerente on public.clientes;
-- drop policy if exists leads_campania_gerente_update on public.leads_campania;
-- drop policy if exists leads_campania_gerente_select on public.leads_campania;
-- drop function if exists public.es_gerente();
-- drop index if exists public.idx_clientes_propietarios;
-- alter table public.clientes
--   drop constraint if exists clientes_propiedad_id_fkey,
--   drop constraint if exists clientes_prop_operacion_check,
--   drop column if exists propiedad_id,
--   drop column if exists prop_ubicacion,
--   drop column if exists prop_operacion;
-- drop index if exists public.idx_leads_campania_estado;
-- alter table public.leads_campania
--   drop constraint if exists leads_campania_estado_check,
--   drop column if exists estado;

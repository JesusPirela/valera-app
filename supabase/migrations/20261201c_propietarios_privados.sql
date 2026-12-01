-- La cartera de propietarios es PRIVADA de cada usuario.
--
-- 20261201b dejaba que un gerente editara cualquier propietario
-- (tipo_operacion = 'captacion'), aunque fuera de otra persona. Se pidió que
-- no: cada quien gestiona lo suyo y punto. La pantalla ya solo lista los
-- propios; esto cierra también la puerta de atrás.

drop policy if exists clientes_update_gerente on public.clientes;
create policy clientes_update_gerente on public.clientes
  for update to authenticated
  using (
    public.es_gerente()
    and responsable_id = (select auth.uid())
  )
  with check (
    public.es_gerente()
    and responsable_id = (select auth.uid())
  );

-- El alta ya era a su nombre (20261201b) y mirar no cambia.

-- ── Para revertir solo esto ─────────────────────────────────────────────────
--
-- drop policy if exists clientes_update_gerente on public.clientes;
-- create policy clientes_update_gerente on public.clientes
--   for update to authenticated
--   using (public.es_gerente() and (responsable_id = (select auth.uid())
--          or tipo_operacion = 'captacion'))
--   with check (public.es_gerente() and (responsable_id = (select auth.uid())
--          or tipo_operacion = 'captacion'));

-- El gerente gestiona LO SUYO. Corrige lo que la migración anterior dejó
-- demasiado abierto.
--
-- 20261201_crm_propietarios.sql le dio al gerente INSERT y UPDATE sobre
-- CUALQUIER cliente de la empresa. Eso es más de lo que hace falta: con eso
-- podía editar en silencio, desde cualquier pantalla, los clientes de
-- compradores de todos los asesores.
--
-- Lo que de verdad necesita:
--   * Crear clientes a SU nombre (es lo que hace la bandeja de campaña).
--   * Editar los suyos.
--   * Editar propietarios (tipo_operacion = 'captacion'), que es el CRM que
--     le toca llevar. Ahí la pantalla avisa cuando el propietario es de otra
--     persona, antes de guardar.
--
-- Mirar lo de los demás no cambia: `gerente_select_clientes` sigue igual.

-- ── Alta: siempre a su nombre ───────────────────────────────────────────────
drop policy if exists clientes_insert_gerente on public.clientes;
create policy clientes_insert_gerente on public.clientes
  for insert to authenticated
  with check (
    public.es_gerente()
    and responsable_id = (select auth.uid())
  );

-- ── Edición: lo suyo, y los propietarios ────────────────────────────────────
drop policy if exists clientes_update_gerente on public.clientes;
create policy clientes_update_gerente on public.clientes
  for update to authenticated
  using (
    public.es_gerente()
    and (
      responsable_id = (select auth.uid())
      or tipo_operacion = 'captacion'
    )
  )
  with check (
    public.es_gerente()
    and (
      responsable_id = (select auth.uid())
      or tipo_operacion = 'captacion'
    )
  );

-- Los leads de campaña se quedan como están: un gerente los ve y los mueve
-- todos, porque repartir el embudo es justo su trabajo. Lo que no es suyo
-- viene marcado en pantalla, y pasar uno al CRM lo deja a su nombre.

-- ── Para revertir solo esto ─────────────────────────────────────────────────
--
-- Vuelve a las políticas abiertas de 20261201_crm_propietarios.sql:
--
-- drop policy if exists clientes_insert_gerente on public.clientes;
-- create policy clientes_insert_gerente on public.clientes
--   for insert to authenticated with check (public.es_gerente());
-- drop policy if exists clientes_update_gerente on public.clientes;
-- create policy clientes_update_gerente on public.clientes
--   for update to authenticated
--   using (public.es_gerente()) with check (public.es_gerente());

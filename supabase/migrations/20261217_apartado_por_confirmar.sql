-- Apartado por confirmar.
--
-- Antes: cuando un prospectador ponía a su cliente en "Apartó / Compró", el
-- estado se guardaba al instante y a los admins solo les llegaba un aviso
-- "Apartado por verificar" que los mandaba a la ficha. O sea que el apartado
-- ya contaba (ranking, cierres, XP) antes de que nadie lo revisara.
--
-- Ahora:
--   1. Si quien lo marca NO es admin (ni cuenta aliada, cuyos clientes son
--      suyos), el cliente se queda en su estado y queda "⏳ Apartado por
--      confirmar" (apartado_pendiente_at). Lo hace un trigger, así que cubre
--      todos los caminos: CRM, ficha, formulario, Valeria.
--   2. A los admins les llega el aviso. Al tocarlo eligen Sí o No
--      (resolver_apartado). Sí → pasa a "Apartó / Compró". No → se queda como
--      estaba y al prospectador le llega el motivo.
--   3. El premio de "Venta cerrada" (200 XP, 50 monedas, +1 venta) se da aquí,
--      en la base, cuando el cliente REALMENTE pasa a compro. Antes lo daba la
--      app al marcarlo, aunque nadie lo hubiera confirmado.
--
-- Reversión: drop trigger aa_apartado_pendiente on public.clientes;
--            drop trigger tr_premio_venta on public.clientes;
--            drop function public.fn_apartado_pendiente(); drop function public.fn_premio_venta();
--            drop function public.resolver_apartado(uuid, boolean, text);
--            y volver a 20260618_notif_apartado.sql para fn_notif_apartado.

alter table public.clientes
  add column if not exists apartado_pendiente_at  timestamptz,
  add column if not exists apartado_pendiente_por uuid references public.profiles(id) on delete set null;

-- ── 1. Detener el "compro" de quien no es admin ─────────────────────────────
-- "aa_" para que corra antes que cualquier otro BEFORE trigger de clientes
-- (Postgres los ejecuta en orden alfabético): los demás ya ven el estado real.
create or replace function public.fn_apartado_pendiente()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_rol text;
begin
  -- Ya es compro (lo aprobó un admin o lo puso uno): no queda nada pendiente.
  if new.estado = 'compro' and (tg_op = 'INSERT' or old.estado is distinct from 'compro') then
    -- Sin sesión (cron, servicio) o admin: pasa directo.
    if v_uid is null or public.is_admin() then
      new.apartado_pendiente_at := null;
      new.apartado_pendiente_por := null;
      return new;
    end if;
    select role into v_rol from public.profiles where id = v_uid;
    if v_rol in ('aliado_admin', 'aliado_agente') then
      new.apartado_pendiente_at := null;
      new.apartado_pendiente_por := null;
      return new;
    end if;
    -- Se queda como estaba, con la solicitud apuntada.
    if tg_op = 'INSERT' then
      new.estado := 'seguimiento_cierre';
      new.apartado_pendiente_at := now();
    else
      new.estado := old.estado;
      new.apartado_pendiente_at := coalesce(old.apartado_pendiente_at, now());
    end if;
    new.apartado_pendiente_por := v_uid;
    return new;
  end if;

  -- Si quien lo pidió lo cambia a otra etapa mientras espera, la solicitud se
  -- retira (se equivocó o el cliente se echó para atrás).
  if tg_op = 'UPDATE' and old.apartado_pendiente_at is not null
     and new.estado is distinct from old.estado and new.estado <> 'compro' then
    new.apartado_pendiente_at := null;
    new.apartado_pendiente_por := null;
  end if;
  return new;
end;
$$;

drop trigger if exists aa_apartado_pendiente on public.clientes;
create trigger aa_apartado_pendiente
  before insert or update on public.clientes
  for each row execute function public.fn_apartado_pendiente();

-- ── 2. El aviso a admins sale al PEDIRLO, no al quedar en compro ────────────
create or replace function public.fn_notif_apartado()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_resp text;
begin
  if new.apartado_pendiente_at is not null
     and (tg_op = 'INSERT' or old.apartado_pendiente_at is null) then
    select nombre into v_resp from public.profiles
     where id = coalesce(new.apartado_pendiente_por, new.responsable_id);
    insert into public.notificaciones (user_id, cliente_id, titulo, mensaje, tipo)
    select p.id, new.id,
      '🔔 Apartado por confirmar',
      coalesce(v_resp, 'Un prospectador') || ' dice que ' || coalesce(new.nombre, 'un cliente')
        || ' apartó. Toca para confirmar si es correcto.',
      'apartado'
      from public.profiles p
     where p.role = 'admin';
  end if;
  return new;
end;
$$;
-- (el trigger tr_notif_apartado ya existe: AFTER INSERT OR UPDATE ON clientes)

-- ── 3. Premio de venta cerrada, en la base ──────────────────────────────────
create or replace function public.fn_premio_venta()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_rol text;
begin
  if new.estado = 'compro' and new.responsable_id is not null
     and (tg_op = 'INSERT' or old.estado is distinct from 'compro') then
    select role into v_rol from public.profiles where id = new.responsable_id;
    if v_rol is null or v_rol in ('admin', 'aliado_admin', 'aliado_agente') then
      return new;
    end if;
    insert into public.user_stats (id, xp, valera_coins, total_ventas)
    values (new.responsable_id, 200, 50, 1)
    on conflict (id) do update set
      xp           = user_stats.xp + 200,
      valera_coins = user_stats.valera_coins + 50,
      total_ventas = coalesce(user_stats.total_ventas, 0) + 1;
    insert into public.xp_transactions (user_id, cantidad, concepto)
    values (new.responsable_id, 200, 'Venta cerrada 🎉');
    insert into public.coin_transactions (user_id, cantidad, concepto)
    values (new.responsable_id, 50, 'Venta cerrada 🎉');
  end if;
  return new;
end;
$$;

drop trigger if exists tr_premio_venta on public.clientes;
create trigger tr_premio_venta
  after insert or update of estado on public.clientes
  for each row execute function public.fn_premio_venta();

-- ── 4. Sí / No del admin ────────────────────────────────────────────────────
create or replace function public.resolver_apartado(p_cliente uuid, p_aprobar boolean, p_motivo text default null)
returns text
language plpgsql security definer set search_path = public
as $$
declare
  v_c record;
  v_quien uuid;
  v_motivo text := nullif(trim(coalesce(p_motivo, '')), '');
begin
  if not public.is_admin() then
    raise exception 'Solo un admin puede confirmar apartados';
  end if;

  select id, nombre, responsable_id, apartado_pendiente_at, apartado_pendiente_por
    into v_c from public.clientes where id = p_cliente for update;
  if not found then raise exception 'El cliente ya no existe'; end if;
  if v_c.apartado_pendiente_at is null then
    raise exception 'Este apartado ya no está pendiente (otro admin ya lo resolvió o el prospectador lo retiró)';
  end if;
  v_quien := coalesce(v_c.apartado_pendiente_por, v_c.responsable_id);

  if p_aprobar then
    -- Lo corre un admin: el trigger 1 lo deja pasar y el 3 da el premio.
    update public.clientes
       set estado = 'compro', apartado_pendiente_at = null, apartado_pendiente_por = null,
           updated_at = now()
     where id = p_cliente;
  else
    update public.clientes
       set apartado_pendiente_at = null, apartado_pendiente_por = null
     where id = p_cliente;
  end if;

  if v_quien is not null then
    insert into public.notificaciones (user_id, cliente_id, titulo, mensaje, tipo)
    values (v_quien, p_cliente,
      case when p_aprobar then '✅ Apartado confirmado' else '❌ Apartado no confirmado' end,
      case when p_aprobar
        then 'Se confirmó el apartado de ' || coalesce(v_c.nombre, 'tu cliente') || '. ¡Felicidades! 🎉'
        else 'El apartado de ' || coalesce(v_c.nombre, 'tu cliente') || ' no se confirmó'
             || coalesce(': ' || v_motivo, '.') || ' Sigue en su etapa anterior.'
      end,
      'sistema');
  end if;

  -- El aviso queda atendido para TODOS los admins, con lo que se decidió.
  update public.notificaciones
     set leida = true,
         mensaje = mensaje || E'\n\n' ||
           case when p_aprobar then '✅ Confirmado' else '❌ No confirmado' || coalesce(': ' || v_motivo, '') end
   where cliente_id = p_cliente and tipo = 'apartado'
     and created_at >= v_c.apartado_pendiente_at - interval '1 minute';

  return case when p_aprobar then 'aprobado' else 'rechazado' end;
end;
$$;

revoke all on function public.resolver_apartado(uuid, boolean, text) from public, anon;
grant execute on function public.resolver_apartado(uuid, boolean, text) to authenticated;

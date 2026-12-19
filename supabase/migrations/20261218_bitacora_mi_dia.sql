-- Bitácora de "Mi día".
--
-- "Mi día" era solo la lista de pendientes. Ahora, debajo, queda el registro
-- de lo que el prospectador HIZO ese día, por hora: publicaciones, WhatsApps,
-- llamadas, seguimientos, clientes nuevos, cambios de etapa, citas y sus
-- propias notas. Se puede ver cualquier día anterior, y los admins (también
-- supervisor y gerente, igual que en "Gráfica") la ven por prospectador.
--
-- Casi todo ya se guardaba en otras tablas (interacciones, seguimientos_dia,
-- publicacion_log, recordatorios, clientes, citas_coordinacion). Solo faltaban
-- dos cosas, que van a la tabla nueva `bitacora`:
--   · las notas que escribe el prospectador sobre su día;
--   · los cambios de etapa de un cliente (nadie los registraba con hora y
--     autor), con un trigger en clientes.
--
-- Reversión: drop function public.bitacora_semana(uuid, date, date); drop function public.bitacora_dia(uuid, date);
--            drop trigger tr_bitacora_etapa on public.clientes;
--            drop function public.fn_bitacora_etapa(); drop function public.etiqueta_estado_cliente(text);
--            drop table public.bitacora;

create table if not exists public.bitacora (
  id         uuid        primary key default gen_random_uuid(),
  user_id    uuid        not null references auth.users(id) on delete cascade,
  tipo       text        not null check (tipo in ('nota', 'etapa', 'apartado')),
  cliente_id uuid        references public.clientes(id) on delete set null,
  texto      text        not null check (length(texto) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index if not exists ix_bitacora_user_created on public.bitacora (user_id, created_at);

alter table public.bitacora enable row level security;

drop policy if exists bitacora_select on public.bitacora;
create policy bitacora_select on public.bitacora for select using (
  user_id = auth.uid()
  or exists (select 1 from public.profiles where id = auth.uid() and role in ('admin', 'supervisor', 'gerente'))
);
-- Desde la app solo se escriben y borran NOTAS propias; las etapas las pone el trigger.
drop policy if exists bitacora_insert on public.bitacora;
create policy bitacora_insert on public.bitacora for insert
  with check (user_id = auth.uid() and tipo = 'nota' and cliente_id is null);
drop policy if exists bitacora_delete on public.bitacora;
create policy bitacora_delete on public.bitacora for delete
  using (user_id = auth.uid() and tipo = 'nota');

-- Nombre bonito de cada etapa (los mismos de ESTADOS en crm.tsx).
create or replace function public.etiqueta_estado_cliente(p text)
returns text language sql immutable as $$
  select case p
    when 'primer_contacto'    then 'Primer contacto'
    when 'por_perfilar'       then 'Por perfilar'
    when 'buscando_opciones'  then 'Buscando opciones'
    when 'no_contesta'        then 'No contesta'
    when 'cita_por_agendar'   then 'Cita por agendar'
    when 'cita_a_futuro'      then 'Cita a futuro'
    when 'cita_agendada'      then 'Cita agendada'
    when 'seguimiento_cierre' then 'Seg. de cierre'
    when 'compro'             then 'Apartó / Compró'
    when 'compro_externo'     then 'Compró/Apartó c/ext.'
    when 'descartado'         then 'Descartado'
    else coalesce(p, '—')
  end
$$;

-- Cambio de etapa (o solicitud de apartado) → a la bitácora de quien lo hizo.
-- Sin sesión (cron, servicio) no se apunta: no lo hizo una persona.
create or replace function public.fn_bitacora_etapa()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then return new; end if;
  if new.estado is distinct from old.estado then
    insert into public.bitacora (user_id, tipo, cliente_id, texto)
    values (v_uid, 'etapa', new.id,
            public.etiqueta_estado_cliente(old.estado) || ' → ' || public.etiqueta_estado_cliente(new.estado));
  end if;
  if new.apartado_pendiente_at is not null and old.apartado_pendiente_at is null then
    insert into public.bitacora (user_id, tipo, cliente_id, texto)
    values (v_uid, 'apartado', new.id, 'Pidió confirmar el apartado');
  end if;
  return new;
end;
$$;

drop trigger if exists tr_bitacora_etapa on public.clientes;
create trigger tr_bitacora_etapa
  after update of estado, apartado_pendiente_at on public.clientes
  for each row execute function public.fn_bitacora_etapa();

-- Todo lo de un día de una persona, en orden de hora (día de México).
create or replace function public.bitacora_dia(p_user_id uuid default null, p_dia date default null)
returns table (
  id text, hora timestamptz, tipo text, titulo text, detalle text,
  cliente_id uuid, propiedad_id uuid
)
language plpgsql stable security definer set search_path = public
as $$
#variable_conflict use_column
declare
  v_uid uuid := coalesce(p_user_id, auth.uid());
  v_dia date := coalesce(p_dia, (now() at time zone 'America/Mexico_City')::date);
  v_ini timestamptz;
  v_fin timestamptz;
begin
  if auth.uid() is null then raise exception 'Access denied'; end if;
  if v_uid <> auth.uid() and not exists (
    select 1 from public.profiles where profiles.id = auth.uid() and role in ('admin', 'supervisor', 'gerente')
  ) then
    raise exception 'Access denied';
  end if;

  v_ini := v_dia::timestamp at time zone 'America/Mexico_City';
  v_fin := (v_dia + 1)::timestamp at time zone 'America/Mexico_City';

  return query
  -- Publicaciones
  select 'p' || pl.id::text, pl.created_at, 'publicacion'::text,
         'Publicó ' || coalesce(pr.codigo, 'una propiedad'),
         pr.titulo,
         null::uuid, pl.propiedad_id
    from public.publicacion_log pl
    left join public.propiedades pr on pr.id = pl.propiedad_id
   where pl.user_id = v_uid and pl.created_at >= v_ini and pl.created_at < v_fin

  union all
  -- WhatsApp, llamadas, visitas y notas en clientes
  select 'i' || i.id::text, i.created_at,
         case i.tipo
           when 'llamada' then 'llamada'
           when 'mensaje' then 'whatsapp'
           when 'visita'  then 'visita'
           when 'estado_cambiado' then 'etapa'
           else case when i.descripcion = 'Información del cliente actualizada.' then 'edicion' else 'nota_cliente' end
         end,
         case i.tipo
           when 'llamada' then 'Llamó a '
           when 'mensaje' then 'WhatsApp a '
           when 'visita'  then 'Visita con '
           when 'estado_cambiado' then ''
           else case when i.descripcion = 'Información del cliente actualizada.' then 'Actualizó los datos de ' else 'Nota en ' end
         end || coalesce(c.nombre, 'un cliente'),
         case when i.descripcion in ('Llamada al cliente', 'Contacto por WhatsApp', 'Información del cliente actualizada.')
              then null else i.descripcion end,
         i.cliente_id, null::uuid
    from public.interacciones i
    left join public.clientes c on c.id = i.cliente_id
   where i.user_id = v_uid and i.created_at >= v_ini and i.created_at < v_fin
     and i.descripcion not like 'Cliente registrado%'

  union all
  -- Seguimientos (los "✓ Listo" y los que suman a misiones)
  select 's' || sd.cliente_id::text, sd.created_at, 'seguimiento'::text,
         'Seguimiento a ' || coalesce(c.nombre, 'un cliente'),
         case when c.proximo_contacto > now()
              then 'Próximo contacto: ' || to_char(c.proximo_contacto at time zone 'America/Mexico_City', 'DD/MM HH24:MI')
         end,
         sd.cliente_id, null::uuid
    from public.seguimientos_dia sd
    left join public.clientes c on c.id = sd.cliente_id
   where sd.user_id = v_uid and sd.fecha = v_dia

  union all
  -- Recordatorios completados
  select 'r' || r.id::text, r.completado_at, 'recordatorio'::text,
         'Completó: ' || coalesce(r.titulo, 'recordatorio'),
         null::text, r.cliente_id, null::uuid
    from public.recordatorios r
   where r.user_id = v_uid and r.completado and r.completado_at >= v_ini and r.completado_at < v_fin

  union all
  -- Clientes nuevos (registrados por él o leads que le llegaron)
  select 'c' || c.id::text, c.created_at,
         case when c.es_lead_campania then 'lead' else 'cliente' end,
         case when c.es_lead_campania then 'Le llegó el lead ' else 'Registró a ' end || coalesce(c.nombre, 'un cliente'),
         public.etiqueta_estado_cliente(c.estado),
         c.id, null::uuid
    from public.clientes c
   where c.responsable_id = v_uid and c.eliminado_at is null
     and c.created_at >= v_ini and c.created_at < v_fin

  union all
  -- Citas: las que se le agendaron ese día...
  select 'ca' || cc.id::text, cc.created_at, 'cita_agendada'::text,
         'Se agendó cita con ' || coalesce(c.nombre, 'un cliente'),
         case when cc.fecha_cita is not null
              then 'Para el ' || to_char(cc.fecha_cita at time zone 'America/Mexico_City', 'DD/MM') || ' a las '
                   || to_char(cc.fecha_cita at time zone 'America/Mexico_City', 'HH24:MI')
         end,
         cc.cliente_id, null::uuid
    from public.citas_coordinacion cc
    left join public.clientes c on c.id = cc.cliente_id
   where cc.prospectador_id = v_uid and cc.created_at >= v_ini and cc.created_at < v_fin

  union all
  -- ...y las que tocaban ese día, a su hora
  select 'cd' || cc.id::text, cc.fecha_cita, 'cita'::text,
         'Cita con ' || coalesce(c.nombre, 'un cliente'),
         replace(coalesce(cc.estado, ''), '_', ' '),
         cc.cliente_id, null::uuid
    from public.citas_coordinacion cc
    left join public.clientes c on c.id = cc.cliente_id
   where cc.prospectador_id = v_uid and cc.fecha_cita >= v_ini and cc.fecha_cita < v_fin

  union all
  -- Notas del día, cambios de etapa y solicitudes de apartado
  select 'b' || b.id::text, b.created_at,
         case b.tipo when 'nota' then 'nota' else b.tipo end,
         case b.tipo
           when 'nota'     then 'Nota'
           when 'apartado' then 'Apartado por confirmar: ' || coalesce(c.nombre, 'un cliente')
           else coalesce(c.nombre, 'Un cliente') || ' cambió de etapa'
         end,
         case b.tipo when 'apartado' then null else b.texto end,
         b.cliente_id, null::uuid
    from public.bitacora b
    left join public.clientes c on c.id = b.cliente_id
   where b.user_id = v_uid and b.created_at >= v_ini and b.created_at < v_fin

  order by 2;
end;
$$;

revoke all on function public.bitacora_dia(uuid, date) from public, anon;
grant execute on function public.bitacora_dia(uuid, date) to authenticated;

-- Cuántas cosas hubo cada día de un rango (para los puntitos de la tira de la
-- semana en "Mi día"). Usa bitacora_dia, que ya revisa quién puede verlo.
create or replace function public.bitacora_semana(p_user_id uuid, p_desde date, p_hasta date)
returns table (dia date, total int)
language sql stable security definer set search_path = public
as $$
  select g::date, (select count(*)::int from public.bitacora_dia(p_user_id, g::date))
    from generate_series(p_desde::timestamp, least(p_hasta, p_desde + 41)::timestamp, interval '1 day') g
$$;

revoke all on function public.bitacora_semana(uuid, date, date) from public, anon;
grant execute on function public.bitacora_semana(uuid, date, date) to authenticated;

-- ══════════════════════════════════════════════════════════════════════════
-- Bot de campañas: una campaña en "modo bot" no le reparte sus leads a un
-- asesor al llegar. Primero los platica el bot (función bot-campania); cuando
-- un lead queda LISTO (perfilado, con cita propuesta o pidió hablar con
-- alguien) aparece en "Listos" de esa campaña para asignarlo a un asesor, o
-- se le manda solo al asesor automático de la campaña. Al asignarlo se crea
-- el cliente directo en el CRM del asesor, con su perfil y la plática.
-- ══════════════════════════════════════════════════════════════════════════

alter table public.campanias
  add column if not exists modo_bot boolean not null default false,
  -- Si está puesto, los leads listos le llegan solos a este asesor.
  add column if not exists bot_asesor_auto uuid references public.profiles(id) on delete set null;

create table if not exists public.bot_conversaciones (
  id           uuid primary key default gen_random_uuid(),
  lead_id      uuid unique references public.leads_campania(id) on delete cascade,
  campania_id  uuid references public.campanias(id) on delete cascade,
  nombre       text,
  telefono     text,
  -- pendiente: el bot no le ha escrito · conversando · listo: para asignar
  -- no_interesa · sin_respuesta · asignado: ya está en el CRM de un asesor
  estado       text not null default 'pendiente'
               check (estado in ('pendiente', 'conversando', 'listo', 'no_interesa', 'sin_respuesta', 'asignado')),
  motivo_listo text check (motivo_listo in ('perfilado', 'cita', 'pidio_asesor')),
  perfil       jsonb not null default '{}'::jsonb,
  mensajes     jsonb not null default '[]'::jsonb,
  cita         jsonb,
  -- true mientras el bot no esté conectado a WhatsApp: la plática se hace en
  -- el simulador (alguien escribe como si fuera el cliente).
  simulacion   boolean not null default true,
  listo_at     timestamptz,
  asignado_a   uuid references public.profiles(id) on delete set null,
  asignado_at  timestamptz,
  cliente_id   uuid references public.clientes(id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists bot_conv_campania_idx on public.bot_conversaciones (campania_id, estado);

alter table public.bot_conversaciones enable row level security;
drop policy if exists bot_conv_staff on public.bot_conversaciones;
create policy bot_conv_staff on public.bot_conversaciones for all
  using (public.es_staff_campanias()) with check (public.es_staff_campanias());
drop policy if exists bot_conv_asignado on public.bot_conversaciones;
create policy bot_conv_asignado on public.bot_conversaciones for select
  using (asignado_a = auth.uid());

-- ── Pasar un lead listo al CRM de un asesor ──────────────────────────────
create or replace function public.bot_asignar(p_conv uuid, p_asesor uuid)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  cv  public.bot_conversaciones;
  ca  public.campanias;
  cid uuid;
  pf  jsonb;
  op  text;
  cred text;
  nota text;
  platica text;
  es_servidor boolean := coalesce(current_setting('request.jwt.claims', true)::json->>'role', '') = 'service_role';
begin
  if not (es_servidor or public.es_staff_campanias()) then
    raise exception 'Solo admin o supervisor pueden asignar leads del bot';
  end if;
  select * into cv from public.bot_conversaciones where id = p_conv for update;
  if cv.id is null then raise exception 'No existe esa conversación'; end if;
  if cv.estado = 'asignado' and cv.cliente_id is not null then return cv.cliente_id; end if;
  if not exists (select 1 from public.profiles where id = p_asesor) then raise exception 'Asesor no válido'; end if;
  select * into ca from public.campanias where id = cv.campania_id;

  pf := coalesce(cv.perfil, '{}'::jsonb);
  op := case when pf->>'operacion' in ('venta', 'renta') then pf->>'operacion' else 'venta' end;
  cred := case lower(coalesce(pf->>'pago', ''))
            when 'contado' then 'contado' when 'bancario' then 'bancario'
            when 'infonavit' then 'infonavit' when 'cofinavit' then 'infonavit'
            when 'fovissste' then 'fovisste' when 'fovisste' then 'fovisste'
            when '' then null else 'otro' end;

  nota := '🤖 Perfilado por el bot (' || coalesce(ca.nombre, 'campaña') || ').'
    || coalesce(' Zona: ' || (pf->>'zona') || '.', '')
    || coalesce(' Presupuesto: $' || to_char((pf->>'presupuesto')::numeric, 'FM999,999,999') || '.', '')
    || coalesce(' Pago: ' || (pf->>'pago') || '.', '')
    || coalesce(' Recámaras: ' || (pf->>'recamaras') || '.', '')
    || coalesce(' Para: ' || (pf->>'cuando') || '.', '')
    || case when cv.cita is not null
         then ' 📅 CITA PROPUESTA POR EL BOT (NO CONFIRMADA): ' || coalesce(cv.cita->>'texto', '') || '. Confírmasela por WhatsApp.'
         else '' end
    || case when cv.motivo_listo = 'pidio_asesor' then ' Pidió hablar con un asesor.' else '' end;

  insert into public.clientes (
    nombre, telefono, fuente_lead, estado, responsable_id, es_lead_campania,
    enviado_crm, enviado_crm_at, tipo_operacion, zona_busqueda, presupuesto, tipo_credito,
    notas, primer_contacto_at, respuesta_cliente, wa_count
  ) values (
    coalesce(nullif(cv.nombre, ''), 'Lead de campaña'), cv.telefono, 'campana_fb',
    case when cv.cita is not null then 'cita_por_agendar' else 'buscando_opciones' end,
    p_asesor, true, true, now(), op, pf->>'zona', pf->>'presupuesto', cred,
    nota, cv.created_at, true, 1
  ) returning id into cid;

  update public.leads_campania set cliente_id = cid, estado = 'en_crm' where id = cv.lead_id;

  select string_agg((case when m->>'rol' = 'bot' then 'Valera: ' else 'Cliente: ' end) || (m->>'texto'), E'\n')
    into platica from jsonb_array_elements(cv.mensajes) m;
  insert into public.interacciones (cliente_id, user_id, tipo, descripcion)
  values (cid, p_asesor, 'nota', nota || coalesce(E'\n\n💬 Plática con el bot:\n' || platica, ''));

  insert into public.notificaciones (user_id, tipo, cliente_id, titulo, mensaje, leida, push_enviado, accion_url)
  values (p_asesor, 'nuevo_cliente', cid,
    case when cv.cita is not null then '🤖📅 Lead con cita propuesta' else '🤖 Lead perfilado por el bot' end,
    coalesce(cv.nombre, 'Un lead') || ' de ' || coalesce(ca.nombre, 'campaña')
      || case when cv.cita is not null then ' quiere visitar el ' || coalesce(cv.cita->>'texto', '') || '. Confírmale por WhatsApp.'
              else ' ya está perfilado. Escríbele.' end,
    false, false, '/(prospectador)/detalle-cliente?id=' || cid);

  update public.bot_conversaciones
     set estado = 'asignado', asignado_a = p_asesor, asignado_at = now(), cliente_id = cid, updated_at = now()
   where id = cv.id;
  return cid;
end $$;
grant execute on function public.bot_asignar(uuid, uuid) to authenticated, service_role;

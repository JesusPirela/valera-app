-- Leads de campaña agrupados POR CAMPAÑA, para saber cuál funcionó mejor.
--
-- Por campaña: leads, contactados, respondió sí / no / sin marcar, perfilados,
-- citas y ventas. Si se le pone lo que costó la campaña (opcional), la app
-- saca el costo por lead, por perfilado, por cita y por venta.
--
-- Cómo se cuenta cada cosa (decidido con el dueño, 17/dic/2026):
--   · Contactado:   se le mandó WhatsApp o se le llamó (wa_count/call_count).
--   · No respondió: marcado "No" en la bandeja, o en estado "No contesta".
--   · Sin marcar:   nadie marcó ni Sí ni No (y no está en "No contesta").
--   · Cita:         tiene cita en coordinación, o aparece en el Excel de citas
--                   (citas_venta, que no apunta al cliente: se cruza por los
--                   últimos 10 dígitos del teléfono), o su estado ya es de cita.
--   · Venta:        estado "Compró", o aparece en cierres (Apartado, Trámite,
--                   Escriturado; no "Caído"), también por teléfono.
--   · Perfilado:    pasó de Por perfilar / Primer contacto / No contesta, sin
--                   estar descartado; o ya tuvo cita o venta.
--   · Los clientes BORRADOS se cuentan (como descartados): sin ellos la campaña
--     se vería mejor de lo que fue.
--
-- Quién ve qué: admin y supervisor ven todas las campañas con todos sus leads;
-- cada asesor ve las campañas de las que tiene leads, contando solo los suyos.

alter table public.campanias
  add column if not exists costo numeric(12,2),
  add column if not exists costo_por uuid references auth.users(id) on delete set null,
  add column if not exists costo_at timestamptz;

-- Los dígitos del teléfono (últimos 10) para cruzar con citas_venta y cierres.
create or replace function public.tel10(t text) returns text
language sql immutable as $$
  select nullif(right(regexp_replace(coalesce(t, ''), '\D', '', 'g'), 10), '')
$$;

create index if not exists citas_venta_tel10_idx on public.citas_venta (public.tel10(telefono));
create index if not exists cierres_tel10_idx on public.cierres (public.tel10(telefono));

create or replace function public.es_staff_campanias() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role in ('admin', 'supervisor'))
$$;

-- Una fila por lead con todo ya calculado. p_uid: ver los de otra persona
-- (solo staff). Sin p_uid: staff ve todo, asesor solo lo suyo.
create or replace function public.campanias_leads_base(p_uid uuid default null)
returns table (
  campania_id uuid, campania text, cliente_id uuid, nombre text, telefono text,
  asesor text, fecha_lead timestamptz, estado text, borrado boolean,
  contactado boolean, respondio boolean, no_respondio boolean, sin_marcar boolean,
  perfilado boolean, cita boolean, venta boolean, etapa_venta text
)
language plpgsql stable security definer set search_path = public as $$
declare
  staff boolean := public.es_staff_campanias();
  ver uuid := case when p_uid is not null and staff then p_uid
                   when staff then null
                   else auth.uid() end;
begin
  if auth.uid() is null then raise exception 'Access denied'; end if;
  return query
  with b as (
    select c.id, c.nombre, c.telefono, c.estado, c.responsable_id, c.eliminado_at,
           c.wa_count, c.call_count, c.respuesta_cliente,
           coalesce(l.lead_created_at, l.created_at, c.created_at) as fecha_lead,
           ca.id as camp_id, coalesce(ca.nombre, '(sin campaña)') as camp_nombre,
           public.tel10(c.telefono) as t10
    from clientes c
    left join lateral (
      select * from leads_campania x where x.cliente_id = c.id order by x.created_at limit 1
    ) l on true
    left join campanias ca on ca.id = l.campania_id
    where (coalesce(c.es_lead_campania, false) or coalesce(c.en_bandeja_leads, false) or l.id is not null)
      -- Los borrados cuentan solo si vienen de una campaña (para no inflarla);
      -- los que se pasaron a la bandeja a mano y se borraron no dicen nada.
      and (l.id is not null or c.eliminado_at is null)
      and (ver is null or c.responsable_id = ver)
  ), m as (
    select b.*,
      exists (select 1 from citas_coordinacion cc where cc.cliente_id = b.id)
        or (b.t10 is not null and exists (select 1 from citas_venta v where public.tel10(v.telefono) = b.t10))
        or b.estado in ('cita_agendada', 'seguimiento_cierre', 'compro') as tiene_cita,
      (select x.etapa from cierres x
        where b.t10 is not null and public.tel10(x.telefono) = b.t10 and x.etapa <> 'Caído'
        order by x.created_at desc limit 1) as etapa
    from b
  )
  select m.camp_id, m.camp_nombre, m.id, m.nombre, m.telefono,
         (select p.nombre from profiles p where p.id = m.responsable_id),
         m.fecha_lead, m.estado, m.eliminado_at is not null,
         coalesce(m.wa_count, 0) + coalesce(m.call_count, 0) > 0,
         m.respuesta_cliente is true,
         m.respuesta_cliente is false or m.estado = 'no_contesta',
         m.respuesta_cliente is null and m.estado is distinct from 'no_contesta',
         (m.eliminado_at is null and m.estado not in ('por_perfilar', 'primer_contacto', 'no_contesta', 'descartado'))
           or m.tiene_cita or m.etapa is not null or m.estado = 'compro',
         m.tiene_cita,
         m.etapa is not null or m.estado = 'compro',
         coalesce(m.etapa, case when m.estado = 'compro' then 'Compró' end)
  from m;
end $$;

-- Los números por campaña.
create or replace function public.campanias_embudo(p_uid uuid default null)
returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(f order by (f->>'ventas')::int desc, (f->>'citas')::int desc, (f->>'leads')::int desc), '[]'::jsonb)
  from (
    select jsonb_build_object(
      'id', b.campania_id,
      'nombre', b.campania,
      'estado', ca.estado,
      'asignado', (select p.nombre from profiles p where p.id = ca.asignado_a),
      'captacion', b.campania ilike '%captaci%',
      'costo', ca.costo,
      'puede_costo', b.campania_id is not null and (public.es_staff_campanias() or ca.asignado_a = auth.uid()),
      'desde', min(b.fecha_lead), 'hasta', max(b.fecha_lead),
      'leads', count(*),
      'borrados', count(*) filter (where b.borrado),
      'contactados', count(*) filter (where b.contactado),
      'respondio', count(*) filter (where b.respondio),
      'no_respondio', count(*) filter (where b.no_respondio),
      'sin_marcar', count(*) filter (where b.sin_marcar),
      'perfilados', count(*) filter (where b.perfilado),
      'citas', count(*) filter (where b.cita),
      'ventas', count(*) filter (where b.venta)
    ) as f
    from public.campanias_leads_base(p_uid) b
    left join campanias ca on ca.id = b.campania_id
    group by b.campania_id, b.campania, ca.estado, ca.asignado_a, ca.costo
  ) t
$$;

-- La "hoja de Excel" de una campaña: sus leads, uno por fila.
-- p_campania null = los leads que no vienen de ninguna campaña.
create or replace function public.campania_detalle(p_campania uuid, p_uid uuid default null)
returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(to_jsonb(b) - 'campania_id' - 'campania' order by b.fecha_lead desc), '[]'::jsonb)
  from public.campanias_leads_base(p_uid) b
  where b.campania_id is not distinct from p_campania
$$;

-- Poner (o quitar, con null) lo que costó la campaña: staff o el asesor asignado.
create or replace function public.campania_poner_costo(p_campania uuid, p_costo numeric)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (public.es_staff_campanias()
          or exists (select 1 from campanias where id = p_campania and asignado_a = auth.uid())) then
    raise exception 'Access denied';
  end if;
  if p_costo is not null and p_costo < 0 then raise exception 'El costo no puede ser negativo'; end if;
  update campanias set costo = p_costo, costo_por = auth.uid(), costo_at = now() where id = p_campania;
end $$;

revoke all on function public.campanias_leads_base(uuid) from public, anon;
revoke all on function public.campanias_embudo(uuid) from public, anon;
revoke all on function public.campania_detalle(uuid, uuid) from public, anon;
revoke all on function public.campania_poner_costo(uuid, numeric) from public, anon;
revoke all on function public.es_staff_campanias() from public, anon;
grant execute on function public.campanias_leads_base(uuid) to authenticated;
grant execute on function public.campanias_embudo(uuid) to authenticated;
grant execute on function public.campania_detalle(uuid, uuid) to authenticated;
grant execute on function public.campania_poner_costo(uuid, numeric) to authenticated;
grant execute on function public.es_staff_campanias() to authenticated;

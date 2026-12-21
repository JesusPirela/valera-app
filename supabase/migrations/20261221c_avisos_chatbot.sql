-- ══════════════════════════════════════════════════════════════════════════
-- Avisos del chatbot de WhatsApp (el de Make, el que recontacta clientes).
--
-- Cuando un cliente le pide al chatbot una visita, una llamada o hablar con
-- una persona, Make llama a la edge function aviso-chatbot y se crea un aviso
-- para el asesor dueño. En la app le salta una ventana con la ficha del
-- cliente y dos botones (Llamar / WhatsApp). No se confirma ninguna cita: solo
-- se avisa y se facilita el contacto.
--
-- No es el "Bot de campañas" (bot_conversaciones): ese es otro bot, para los
-- leads nuevos de campaña.
--
-- Reversión:
--   drop function if exists public.atender_aviso_chatbot(uuid, text);
--   drop table if exists public.avisos_chatbot;
--   drop table if exists public.chatbot_propiedades_mostradas;
--   (y volver a poner el check de notificaciones de 20261216_reels_cliente_y_estadisticas.sql)
-- ══════════════════════════════════════════════════════════════════════════

create table if not exists public.avisos_chatbot (
  id                    uuid primary key default gen_random_uuid(),
  -- Siempre 52 + 10 dígitos (la edge function lo normaliza; llega como 521…).
  telefono              text not null check (telefono ~ '^52[0-9]{10}$'),
  nombre                text,
  asesor_id             uuid references public.profiles(id) on delete set null,
  chatbot_lead_id       uuid references public.chatbot_leads(id) on delete set null,
  cliente_id            uuid references public.clientes(id) on delete set null,
  motivo                text not null check (motivo in ('visita', 'llamada', 'asesor')),
  -- Lo que pidió, tal cual lo dijo ("el sábado en la mañana"). No es una cita.
  dia_hora_pedida       text,
  resumen               text,
  operacion             text check (operacion in ('compra', 'renta')),
  tipo_propiedad        text,
  zonas_actuales        text[] not null default '{}',
  zonas_anteriores      text[] not null default '{}',
  presupuesto_min       numeric,
  presupuesto_max       numeric,
  forma_pago            text check (forma_pago in ('contado', 'infonavit', 'fovissste', 'bancario', 'otro')),
  recamaras             int,
  para_cuando           text,
  propiedades_mostradas text[] not null default '{}',
  propiedades_interes   text[] not null default '{}',
  datos_faltantes       text[] not null default '{}',
  estado                text not null default 'pendiente' check (estado in ('pendiente', 'atendido')),
  creado_en             timestamptz not null default now(),
  actualizado_en        timestamptz not null default now(),
  atendido_en           timestamptz,
  atendido_por          text check (atendido_por in ('llamada', 'whatsapp')),
  atendido_por_usuario  uuid references public.profiles(id) on delete set null
);

-- Un solo aviso pendiente por cliente: si vuelve a pedir algo, se actualiza.
create unique index if not exists avisos_chatbot_pendiente_tel
  on public.avisos_chatbot (telefono) where estado = 'pendiente';
create index if not exists avisos_chatbot_asesor_idx
  on public.avisos_chatbot (asesor_id, estado, creado_en desc);

alter table public.avisos_chatbot enable row level security;

-- Cada asesor ve los suyos; admin, supervisor y gerente ven todos.
-- Nadie escribe directo: crea la edge function (service role) y se atiende
-- con atender_aviso_chatbot().
drop policy if exists avisos_chatbot_select on public.avisos_chatbot;
create policy avisos_chatbot_select on public.avisos_chatbot for select using (
  asesor_id = auth.uid()
  or exists (select 1 from public.profiles where id = auth.uid() and role in ('admin', 'supervisor', 'gerente'))
);

-- ── Marcar como atendido (al tocar Llamar o WhatsApp) ────────────────────
create or replace function public.atender_aviso_chatbot(p_id uuid, p_por text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_lead uuid;
begin
  if p_por not in ('llamada', 'whatsapp') then
    raise exception 'atendido_por inválido: %', p_por;
  end if;

  update public.avisos_chatbot a
     set estado = 'atendido', atendido_en = now(), atendido_por = p_por,
         atendido_por_usuario = auth.uid(), actualizado_en = now()
   where a.id = p_id
     and a.estado = 'pendiente'
     and (a.asesor_id = auth.uid()
          or exists (select 1 from public.profiles where id = auth.uid() and role in ('admin', 'supervisor', 'gerente')))
  returning a.chatbot_lead_id into v_lead;

  -- Ya lo atendió una persona: el lead del chatbot deja de "esperar asesor".
  if v_lead is not null then
    update public.chatbot_leads set estado = 'atendido' where id = v_lead and estado <> 'atendido';
  end if;
end;
$$;

revoke all on function public.atender_aviso_chatbot(uuid, text) from public, anon;
grant execute on function public.atender_aviso_chatbot(uuid, text) to authenticated;

-- ── Qué propiedades le mandó el chatbot a cada teléfono ──────────────────
-- La llena buscar-propiedades con los códigos que de verdad envió (no se
-- deducen del texto). Solo la usan las edge functions (service role).
create table if not exists public.chatbot_propiedades_mostradas (
  telefono   text not null,
  codigo     text not null,
  enviada_at timestamptz not null default now(),
  primary key (telefono, codigo)
);
alter table public.chatbot_propiedades_mostradas enable row level security;

-- ── Tipo de notificación para el push ────────────────────────────────────
-- Parte de la versión más reciente: 20261216_reels_cliente_y_estadisticas.sql
alter table public.notificaciones drop constraint if exists notificaciones_tipo_check;
alter table public.notificaciones add constraint notificaciones_tipo_check check (tipo = any (array[
  'nueva_propiedad','destacada','exclusiva','recordatorio','nuevo_cliente','login','tienda','ruleta',
  'cofre','lead_caliente','apartado','registro_constructora','sistema','cita','ascenso_rol',
  'bajada_precio','coleccion_favorito','solicitud_web','anuncio','alarma_lead','alarma_retro',
  'propiedad_libre','match_cliente','reel_visto','aviso_chatbot'
]));

-- ── Tiempo real: la ventana salta en cuanto llega el aviso ───────────────
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
     where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'avisos_chatbot'
  ) then
    alter publication supabase_realtime add table public.avisos_chatbot;
  end if;
end $$;

select pg_notify('pgrst', 'reload schema');

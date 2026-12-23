-- ══════════════════════════════════════════════════════════════════════════
-- Avisos del bot de Facebook Messenger al asesor (edge notificar-lead-messenger).
--
-- Cada fila es un aviso: a quién, de qué página, el último mensaje y el
-- historial de la plática (la tabla notificaciones no tiene dónde guardarlo).
-- También sirve de candado: máximo un aviso por psid + página cada 7 días,
-- aunque Make mande dos peticiones al mismo tiempo (reservar_aviso_messenger).
--
-- Solo la usa la edge function con service role: RLS activado, sin políticas
-- y sin permisos para anon ni authenticated.
--
-- Reversión:
--   drop function if exists public.reservar_aviso_messenger(text, text, text, uuid, text, text, text);
--   drop table if exists public.messenger_avisos;
-- ══════════════════════════════════════════════════════════════════════════

create table if not exists public.messenger_avisos (
  id               uuid primary key default gen_random_uuid(),
  psid             text not null,            -- ID del cliente en Messenger (texto, puede ser muy largo)
  pagina_id        text not null,
  pagina_nombre    text,
  asesor_id        uuid references public.profiles(id) on delete set null,
  asesor_texto     text,                     -- lo que mandó Make, tal cual ("Nombre - https://wa.me/…")
  mensaje          text,                     -- último mensaje del cliente
  historial        text,                     -- plática, del turno más reciente al más antiguo
  -- reservado: se apartó el turno y se está creando el aviso
  -- enviado:   la notificación quedó guardada (con o sin push)
  -- fallido:   no se guardó nada; no cuenta para el límite de 7 días
  estado           text not null default 'reservado' check (estado in ('reservado', 'enviado', 'fallido')),
  notificacion_id  uuid references public.notificaciones(id) on delete set null,
  push_ok          boolean,
  push_detalle     text,
  error            text,
  creado_en        timestamptz not null default now()
);

create index if not exists messenger_avisos_cliente_idx
  on public.messenger_avisos (psid, pagina_id, creado_en desc);

alter table public.messenger_avisos enable row level security;
revoke all on table public.messenger_avisos from public, anon, authenticated;

-- ── Apartar el turno de forma atómica ────────────────────────────────────
-- El candado (advisory lock de la transacción) hace que dos peticiones del
-- mismo psid + página se formen: la segunda espera a que la primera inserte
-- y entonces ya ve su fila y sale como duplicado.
-- Devuelve el id de la fila nueva, o null si ya hubo un aviso en 7 días.
create or replace function public.reservar_aviso_messenger(
  p_psid text, p_pagina_id text, p_pagina_nombre text, p_asesor_id uuid,
  p_asesor_texto text, p_mensaje text, p_historial text
) returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('messenger:' || p_pagina_id || ':' || p_psid, 0));

  if exists (
    select 1 from public.messenger_avisos
     where psid = p_psid and pagina_id = p_pagina_id
       and estado <> 'fallido'
       and creado_en > now() - interval '7 days'
  ) then
    return null;
  end if;

  insert into public.messenger_avisos (psid, pagina_id, pagina_nombre, asesor_id, asesor_texto, mensaje, historial)
  values (p_psid, p_pagina_id, p_pagina_nombre, p_asesor_id, p_asesor_texto, p_mensaje, p_historial)
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.reservar_aviso_messenger(text, text, text, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.reservar_aviso_messenger(text, text, text, uuid, text, text, text) to service_role;

select pg_notify('pgrst', 'reload schema');

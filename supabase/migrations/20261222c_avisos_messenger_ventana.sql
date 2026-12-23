-- ══════════════════════════════════════════════════════════════════════════
-- Los clientes de Messenger también salen en la ventana de avisos del asesor.
--
-- El bot de Messenger le manda al cliente el WhatsApp del asesor (wa.me) con
-- un mensaje ya escrito que trae un código corto (M-7KQ2). El asesor ve ese
-- código en la ventana y, cuando le llega el WhatsApp, sabe quién es.
--
-- 1. avisos_chatbot acepta avisos sin teléfono (Messenger no lo da), con la
--    página, el psid, el último mensaje, la plática y el código.
-- 2. messenger_avisos guarda el código, y reservar_aviso_messenger lo genera
--    (y lo devuelve también si es duplicado, para que el link lleve el mismo).
--
-- Parte de las versiones más recientes:
--   avisos_chatbot              → 20261221c_avisos_chatbot.sql
--   reservar_aviso_messenger    → 20261222b_messenger_avisos.sql
-- ══════════════════════════════════════════════════════════════════════════

-- ── 1. avisos_chatbot: canal Messenger ───────────────────────────────────
alter table public.avisos_chatbot
  add column if not exists canal             text not null default 'whatsapp',
  add column if not exists codigo            text,
  add column if not exists psid              text,
  add column if not exists pagina_id         text,
  add column if not exists pagina_nombre     text,
  add column if not exists mensaje           text,
  add column if not exists historial         text,
  add column if not exists messenger_aviso_id uuid references public.messenger_avisos(id) on delete set null;

alter table public.avisos_chatbot drop constraint if exists avisos_chatbot_canal_check;
alter table public.avisos_chatbot add constraint avisos_chatbot_canal_check check (canal in ('whatsapp', 'messenger'));

-- El teléfono ya no es obligatorio en Messenger (en WhatsApp sí).
alter table public.avisos_chatbot alter column telefono drop not null;
alter table public.avisos_chatbot drop constraint if exists avisos_chatbot_telefono_check;
alter table public.avisos_chatbot add constraint avisos_chatbot_telefono_check check (
  (canal = 'whatsapp' and telefono ~ '^52[0-9]{10}$')
  or (canal = 'messenger' and psid is not null and pagina_id is not null
      and (telefono is null or telefono ~ '^52[0-9]{10}$'))
);

-- Un solo aviso pendiente por cliente de Messenger (si vuelve, se actualiza).
create unique index if not exists avisos_chatbot_pendiente_psid
  on public.avisos_chatbot (pagina_id, psid) where estado = 'pendiente' and canal = 'messenger';
create unique index if not exists avisos_chatbot_codigo
  on public.avisos_chatbot (codigo) where codigo is not null;

-- ── 2. El código, en el registro de Messenger ────────────────────────────
alter table public.messenger_avisos add column if not exists codigo text;
create unique index if not exists messenger_avisos_codigo on public.messenger_avisos (codigo) where codigo is not null;

-- Cambia lo que devuelve: antes solo el id, ahora id + código + si es duplicado.
drop function if exists public.reservar_aviso_messenger(text, text, text, uuid, text, text, text);

create or replace function public.reservar_aviso_messenger(
  p_psid text, p_pagina_id text, p_pagina_nombre text, p_asesor_id uuid,
  p_asesor_texto text, p_mensaje text, p_historial text
) returns table (id uuid, codigo text, duplicado boolean)
language plpgsql security definer set search_path = public
as $$
#variable_conflict use_column
declare
  -- Sin 0/O, 1/I/L ni 5/S: se dictan y se leen sin confundirse.
  v_letras constant text := 'ABCDEFGHJKMNPQRTUVWXYZ2346789';
  v_id uuid;
  v_codigo text;
  v_previo record;
  i int;
begin
  perform pg_advisory_xact_lock(hashtextextended('messenger:' || p_pagina_id || ':' || p_psid, 0));

  select m.id, m.codigo into v_previo
    from public.messenger_avisos m
   where m.psid = p_psid and m.pagina_id = p_pagina_id
     and m.estado <> 'fallido'
     and m.creado_en > now() - interval '7 days'
   order by m.creado_en desc
   limit 1;
  if found then
    return query select v_previo.id, v_previo.codigo, true;
    return;
  end if;

  -- Código corto que no esté usado (con 29^4 ≈ 700 mil combinaciones).
  loop
    v_codigo := 'M-';
    for i in 1..4 loop
      v_codigo := v_codigo || substr(v_letras, 1 + floor(random() * length(v_letras))::int, 1);
    end loop;
    exit when not exists (select 1 from public.messenger_avisos m where m.codigo = v_codigo)
          and not exists (select 1 from public.avisos_chatbot a where a.codigo = v_codigo);
  end loop;

  insert into public.messenger_avisos (psid, pagina_id, pagina_nombre, asesor_id, asesor_texto, mensaje, historial, codigo)
  values (p_psid, p_pagina_id, p_pagina_nombre, p_asesor_id, p_asesor_texto, p_mensaje, p_historial, v_codigo)
  returning messenger_avisos.id into v_id;

  return query select v_id, v_codigo, false;
end;
$$;

revoke all on function public.reservar_aviso_messenger(text, text, text, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.reservar_aviso_messenger(text, text, text, uuid, text, text, text) to service_role;

select pg_notify('pgrst', 'reload schema');

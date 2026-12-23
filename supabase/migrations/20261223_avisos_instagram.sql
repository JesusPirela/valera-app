-- ══════════════════════════════════════════════════════════════════════════
-- Los clientes del bot de Instagram también salen en la ventana de avisos.
--
-- Llegan por la misma edge function que Messenger (notificar-lead-messenger)
-- con canal = 'instagram': psid es el ID de Instagram del cliente y pagina_id
-- el de la cuenta de Instagram. Funcionan igual que los de Messenger (sin
-- teléfono al inicio, con código o con el WhatsApp que dé el cliente).
--
-- Parte de la versión más reciente: 20261222c_avisos_messenger_ventana.sql
-- ══════════════════════════════════════════════════════════════════════════

-- Canal: también 'instagram'.
alter table public.avisos_chatbot drop constraint if exists avisos_chatbot_canal_check;
alter table public.avisos_chatbot add constraint avisos_chatbot_canal_check
  check (canal in ('whatsapp', 'messenger', 'instagram'));

-- Teléfono: obligatorio en WhatsApp; en Messenger e Instagram es opcional,
-- pero entonces hace falta el ID del cliente y el de la página o cuenta.
alter table public.avisos_chatbot drop constraint if exists avisos_chatbot_telefono_check;
alter table public.avisos_chatbot add constraint avisos_chatbot_telefono_check check (
  (canal = 'whatsapp' and telefono ~ '^52[0-9]{10}$')
  or (canal in ('messenger', 'instagram') and psid is not null and pagina_id is not null
      and (telefono is null or telefono ~ '^52[0-9]{10}$'))
);

-- Un solo aviso pendiente por cliente (si vuelve, se actualiza), ahora
-- separado por canal: el mismo número de ID en Messenger e Instagram son
-- personas distintas.
drop index if exists public.avisos_chatbot_pendiente_psid;
create unique index if not exists avisos_chatbot_pendiente_psid
  on public.avisos_chatbot (canal, pagina_id, psid)
  where estado = 'pendiente' and canal in ('messenger', 'instagram');

select pg_notify('pgrst', 'reload schema');

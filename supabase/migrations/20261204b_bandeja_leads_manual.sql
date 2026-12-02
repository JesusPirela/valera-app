-- Poder mandar CUALQUIER ficha a la bandeja de leads de campaña, sin mentir
-- sobre de dónde vino.
--
-- La bandeja se filtraba por `es_lead_campania`, que significa "entró por una
-- campaña de Meta". Usar esa misma bandera para meter ahí a un cliente
-- capturado a mano tendría dos efectos feos:
--   * el cockpit cuenta los leads de campaña con `es_lead_campania` y el
--     número quedaría inflado con gente que nunca vino de una campaña;
--   * el popup que insiste con los leads pendientes empezaría a sonar por
--     fichas que no son leads.
--
-- Por eso se separan las dos ideas: de dónde VINO una ficha, y dónde ESTÁ
-- ahora. El origen no se toca nunca; esto solo dice que está en la bandeja.
alter table public.clientes
  add column if not exists en_bandeja_leads boolean not null default false;

comment on column public.clientes.en_bandeja_leads is
  'La ficha está en la bandeja de leads aunque no haya venido de una campaña. '
  'El origen lo sigue diciendo es_lead_campania, que no se toca.';

create index if not exists idx_clientes_en_bandeja_leads
  on public.clientes (en_bandeja_leads)
  where en_bandeja_leads = true;

-- ── Para revertir ───────────────────────────────────────────────────────────
-- drop index if exists public.idx_clientes_en_bandeja_leads;
-- alter table public.clientes drop column if exists en_bandeja_leads;

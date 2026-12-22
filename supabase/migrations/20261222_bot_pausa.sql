-- Tomar la plática: una persona pausa al bot con un lead y le escribe ella
-- misma desde el número del bot (función bot-campania, acción "humano").
-- Mientras está pausado, lo que escriba el cliente se guarda en la plática y
-- se le avisa a quien la tomó; ni el bot ni Make le contestan.
alter table public.bot_conversaciones
  add column if not exists bot_pausado boolean not null default false,
  add column if not exists pausado_por uuid references public.profiles(id) on delete set null,
  add column if not exists pausado_at  timestamptz;

-- Novedades de la app ("notas del parche") — 11/dic/2026
--
-- Un resumen corto de lo que cambió en la app, escrito para el equipo.
--   · La primera vez que alguien entra después de publicarse, le sale en un
--     popup (NovedadesPopup). Al tocar "Entendido" ya no vuelve a salir.
--   · Después siempre se pueden volver a ver en Valera IA → 📰 Novedades.
--   · Valera IA también las contesta ("¿qué hay de nuevo?") sin gastar IA.
--
-- Cómo publicar una nueva (SQL Editor, como admin):
--   insert into public.novedades_app (titulo, puntos)
--   values ('Título corto', array['Primer cambio…', 'Segundo cambio…']);
-- roles = null → todo el equipo; o array['prospectador','nuevo'] para limitarla.
-- publicada = false la esconde sin borrarla.

create table if not exists public.novedades_app (
  id          bigserial primary key,
  fecha       date not null default ((now() at time zone 'America/Mexico_City')::date),
  titulo      text not null,
  resumen     text,
  puntos      text[] not null default '{}',
  roles       text[],
  publicada   boolean not null default true,
  created_at  timestamptz not null default now()
);

create index if not exists novedades_app_id_desc on public.novedades_app (id desc) where publicada;

-- Hasta qué novedad vio cada persona (un solo número: se ven en orden).
create table if not exists public.novedades_vistas (
  user_id     uuid primary key references public.profiles(id) on delete cascade,
  ultima_id   bigint not null,
  updated_at  timestamptz not null default now()
);

alter table public.novedades_app enable row level security;
alter table public.novedades_vistas enable row level security;

-- Leer: las publicadas que le tocan a su rol. El admin ve todas (también las no publicadas).
drop policy if exists novedades_app_leer on public.novedades_app;
create policy novedades_app_leer on public.novedades_app
  for select to authenticated
  using (
    public.is_admin()
    or (publicada and exists (
      select 1 from public.profiles p where p.id = (select auth.uid())
         and p.role not in ('aliado_admin', 'aliado_agente')
         and (novedades_app.roles is null or p.role = any(novedades_app.roles))))
  );

drop policy if exists novedades_app_admin on public.novedades_app;
create policy novedades_app_admin on public.novedades_app
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

revoke all on public.novedades_app from anon;
grant select, insert, update, delete on public.novedades_app to authenticated;
grant usage, select on sequence public.novedades_app_id_seq to authenticated;

-- novedades_vistas solo se toca por las funciones de abajo.
revoke all on public.novedades_vistas from anon, authenticated;

-- Las que esta persona todavía no ha visto (más nueva primero, máx. 5).
-- Alguien que nunca ha visto ninguna (cuenta nueva) solo recibe la última:
-- no tiene caso enseñarle el historial entero de cambios.
create or replace function public.mis_novedades_pendientes()
returns setof public.novedades_app
language plpgsql stable security definer set search_path to 'public' as $fn$
declare
  v_uid  uuid := auth.uid();
  v_rol  text;
  v_ult  bigint;
begin
  if v_uid is null then return; end if;
  select role into v_rol from public.profiles where id = v_uid;
  -- Las cuentas aliadas (otra agencia) no reciben las novedades internas.
  if v_rol in ('aliado_admin', 'aliado_agente') then return; end if;
  select ultima_id into v_ult from public.novedades_vistas where user_id = v_uid;

  return query
    select n.* from public.novedades_app n
     where n.publicada
       and (n.roles is null or v_rol = any(n.roles) or v_rol = 'admin')
       and (v_ult is null or n.id > v_ult)
     order by n.id desc
     limit case when v_ult is null then 1 else 5 end;
end $fn$;

-- "Entendido": ya vio hasta esta novedad.
create or replace function public.marcar_novedades_vistas(p_hasta bigint)
returns void
language plpgsql security definer set search_path to 'public' as $fn$
begin
  if auth.uid() is null then return; end if;
  insert into public.novedades_vistas (user_id, ultima_id)
  values (auth.uid(), p_hasta)
  on conflict (user_id) do update
    set ultima_id = greatest(public.novedades_vistas.ultima_id, excluded.ultima_id),
        updated_at = now();
end $fn$;

revoke all on function public.mis_novedades_pendientes() from public, anon;
revoke all on function public.marcar_novedades_vistas(bigint) from public, anon;
grant execute on function public.mis_novedades_pendientes() to authenticated;
grant execute on function public.marcar_novedades_vistas(bigint) to authenticated;

-- La primera.
insert into public.novedades_app (titulo, resumen, puntos)
select 'Valera IA para todo el equipo',
       'Lo nuevo de esta semana:',
       array[
         'Valera IA ya está para todos: toca el botón flotante y pregúntale por tus clientes, tus citas, tus números o busca propiedades.',
         'También te explica cómo usar la app: pregúntale con tus palabras ("¿cómo coordino una cita?") o toca "📘 ¿Cómo se usa la app?".',
         'Los avisos de "leads sin atender" ahora se quitan solos en cuanto contactas al lead.',
         'Desde ahora, cada actualización te sale aquí la primera vez, y siempre la puedes volver a ver en Valera IA → 📰 Novedades.'
       ]
where not exists (select 1 from public.novedades_app);

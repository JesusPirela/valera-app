-- Reels: enlace ligado a un cliente del CRM + aviso al abrirlo + estadísticas (16/dic/2026)
--
-- · Al compartir, el asesor puede escoger a uno de SUS clientes. El enlace
--   queda ligado a ese cliente y en su historial se anota "Se le envió el video".
-- · Cuando el cliente lo abre, al asesor le llega un push ("Juan vio el video…")
--   y se anota en el historial. Máximo un aviso cada 6 h por enlace, para que
--   un cliente que lo ve cinco veces no le llene el celular.
-- · reels_estadisticas(): tablero solo para admins (vistos del equipo,
--   enlaces, aperturas, quién comparte más).

alter table public.vu_reels_compartidos
  add column if not exists cliente_id uuid references public.clientes(id) on delete cascade,
  add column if not exists notificado_at timestamptz;

-- El enlace genérico sigue siendo uno por reel/persona/modo; el de cliente,
-- uno por reel/persona/modo/cliente.
alter table public.vu_reels_compartidos drop constraint if exists vu_reels_compartidos_reel_id_user_id_con_contacto_key;
create unique index if not exists vu_reels_compartidos_generico_uk
  on public.vu_reels_compartidos (reel_id, user_id, con_contacto) where cliente_id is null;
create unique index if not exists vu_reels_compartidos_cliente_uk
  on public.vu_reels_compartidos (reel_id, user_id, con_contacto, cliente_id) where cliente_id is not null;
create index if not exists vu_reels_compartidos_cliente_ix on public.vu_reels_compartidos (cliente_id) where cliente_id is not null;

-- Nuevo tipo de aviso.
alter table public.notificaciones drop constraint if exists notificaciones_tipo_check;
alter table public.notificaciones add constraint notificaciones_tipo_check check (tipo = any (array[
  'nueva_propiedad','destacada','exclusiva','recordatorio','nuevo_cliente','login','tienda','ruleta',
  'cofre','lead_caliente','apartado','registro_constructora','sistema','cita','ascenso_rol',
  'bajada_precio','coleccion_favorito','solicitud_web','anuncio','alarma_lead','alarma_retro',
  'propiedad_libre','match_cliente','reel_visto'
]));

drop function if exists public.reel_compartir(uuid, boolean);
create or replace function public.reel_compartir(p_reel uuid, p_con_contacto boolean, p_cliente uuid default null)
returns text
language plpgsql security definer set search_path = public, extensions
as $$
declare
  v_yo uuid := auth.uid();
  v_con boolean := coalesce(p_con_contacto, false);
  v_token text;
  v_titulo text;
begin
  if v_yo is null or not exists (
    select 1 from public.profiles p where p.id = v_yo and coalesce(p.activo, true)
      and p.role not in ('aliado_admin', 'aliado_agente')
  ) then
    raise exception 'No autorizado';
  end if;
  select r.titulo into v_titulo from public.vu_reels r where r.id = p_reel and r.publicado and r.compartible;
  if v_titulo is null then
    raise exception 'Este reel no se puede compartir';
  end if;
  if p_cliente is not null and not exists (
    select 1 from public.clientes c where c.id = p_cliente and c.eliminado_at is null
      and (c.responsable_id = v_yo
           or exists (select 1 from public.profiles p where p.id = v_yo and p.role = 'admin'))
  ) then
    raise exception 'Ese cliente no es tuyo';
  end if;

  select c.token into v_token from public.vu_reels_compartidos c
   where c.reel_id = p_reel and c.user_id = v_yo and c.con_contacto = v_con
     and c.cliente_id is not distinct from p_cliente;

  while v_token is null loop
    v_token := substr(translate(encode(gen_random_bytes(12), 'base64'), '+/=', 'xyz'), 1, 10);
    begin
      insert into public.vu_reels_compartidos (token, reel_id, user_id, con_contacto, cliente_id)
      values (v_token, p_reel, v_yo, v_con, p_cliente);
    exception when unique_violation then
      v_token := null;
      select c.token into v_token from public.vu_reels_compartidos c
       where c.reel_id = p_reel and c.user_id = v_yo and c.con_contacto = v_con
         and c.cliente_id is not distinct from p_cliente;
    end;
  end loop;

  if p_cliente is not null then
    insert into public.interacciones (cliente_id, user_id, tipo, descripcion)
    values (p_cliente, v_yo, 'reel', 'Se le envió el video «' || v_titulo || '»');
  end if;
  return v_token;
end $$;
revoke all on function public.reel_compartir(uuid, boolean, uuid) from public, anon;
grant execute on function public.reel_compartir(uuid, boolean, uuid) to authenticated;

-- La llama reel-publico (service role) cada vez que se abre un enlace.
create or replace function public.reel_registrar_vista(p_token text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  c record;
begin
  update public.vu_reels_compartidos
     set vistas = vistas + 1, ultima_vista = now()
   where token = p_token
  returning token, user_id, cliente_id, notificado_at, reel_id into c;
  if c.token is null or c.cliente_id is null or c.user_id is null then return; end if;
  if c.notificado_at is not null and c.notificado_at > now() - interval '6 hours' then return; end if;

  insert into public.notificaciones (user_id, tipo, titulo, mensaje, cliente_id)
  select c.user_id, 'reel_visto', '🎬 Tu cliente vio el video',
         coalesce(nullif(trim(cl.nombre), ''), 'Tu cliente') || ' abrió «' || r.titulo
           || '» que le mandaste. Buen momento para llamarle.',
         cl.id
    from public.clientes cl, public.vu_reels r, public.profiles p
   where cl.id = c.cliente_id and r.id = c.reel_id and p.id = c.user_id
     and coalesce(p.activo, true) and cl.eliminado_at is null;

  insert into public.interacciones (cliente_id, user_id, tipo, descripcion)
  select c.cliente_id, c.user_id, 'reel_visto', 'Vio el video «' || r.titulo || '»'
    from public.vu_reels r where r.id = c.reel_id;

  update public.vu_reels_compartidos set notificado_at = now() where token = c.token;
end $$;
revoke all on function public.reel_registrar_vista(text) from public, anon, authenticated;
grant execute on function public.reel_registrar_vista(text) to service_role;

-- Tablero de reels (solo admins).
create or replace function public.reels_estadisticas()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_equipo int;
begin
  if not exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin') then
    raise exception 'Solo admins';
  end if;
  select count(*) into v_equipo from public.profiles p
   where coalesce(p.activo, true) and p.role not in ('aliado_admin', 'aliado_agente');

  return jsonb_build_object(
    'equipo', v_equipo,
    'reels', coalesce((
      select jsonb_agg(x order by x.orden nulls last, x.created_at desc) from (
        select r.id, r.titulo, r.publicado, r.compartible, r.orden, r.created_at,
          (select count(distinct v.user_id) from public.vu_reels_vistos v where v.reel_id = r.id) as vistos_equipo,
          (select count(*) from public.vu_reels_compartidos c where c.reel_id = r.id) as enlaces,
          (select count(*) from public.vu_reels_compartidos c where c.reel_id = r.id and c.cliente_id is not null) as a_clientes,
          (select coalesce(sum(c.vistas), 0) from public.vu_reels_compartidos c where c.reel_id = r.id) as aperturas,
          (select count(*) from public.vu_reels_compartidos c where c.reel_id = r.id and c.vistas > 0) as enlaces_abiertos
        from public.vu_reels r
      ) x), '[]'::jsonb),
    'personas', coalesce((
      select jsonb_agg(y order by y.aperturas desc, y.enlaces desc) from (
        select p.nombre, count(*) as enlaces,
               count(*) filter (where c.cliente_id is not null) as a_clientes,
               coalesce(sum(c.vistas), 0) as aperturas
          from public.vu_reels_compartidos c join public.profiles p on p.id = c.user_id
         group by p.id, p.nombre
         limit 20
      ) y), '[]'::jsonb)
  );
end $$;
revoke all on function public.reels_estadisticas() from public, anon;
grant execute on function public.reels_estadisticas() to authenticated;

-- ── 1) Comentarios del cliente en cada casa de una colección ───────────────
create table if not exists public.coleccion_comentarios (
  id            uuid primary key default gen_random_uuid(),
  coleccion_id  uuid not null references public.colecciones(id) on delete cascade,
  propiedad_id  uuid not null references public.propiedades(id) on delete cascade,
  texto         text not null check (char_length(texto) between 1 and 500),
  created_at    timestamptz not null default now()
);
create index if not exists coleccion_comentarios_col_idx on public.coleccion_comentarios (coleccion_id, created_at);
alter table public.coleccion_comentarios enable row level security;
drop policy if exists coleccion_comentarios_agente on public.coleccion_comentarios;
create policy coleccion_comentarios_agente on public.coleccion_comentarios for select to authenticated
  using (exists (select 1 from public.colecciones c where c.id = coleccion_id and (c.agente_id = auth.uid() or public.is_admin())));

-- El cliente comenta desde el link (sin sesión): se valida que la casa sea de esa colección.
create or replace function public.coleccion_comentar(p_token text, p_propiedad_id uuid, p_texto text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_col public.colecciones; v_txt text := left(trim(coalesce(p_texto, '')), 500); v_cod text;
begin
  if v_txt = '' then return jsonb_build_object('ok', false); end if;
  select c.* into v_col from colecciones c join coleccion_items i on i.coleccion_id = c.id
   where c.token = p_token and i.propiedad_id = p_propiedad_id;
  if v_col.id is null then return jsonb_build_object('ok', false); end if;
  if not fn_limite_peticiones('comentario:' || p_token, 20, 3600) then
    return jsonb_build_object('ok', false, 'error', 'Demasiados comentarios, espera un rato');
  end if;
  insert into coleccion_comentarios (coleccion_id, propiedad_id, texto) values (v_col.id, p_propiedad_id, v_txt);
  select codigo into v_cod from propiedades where id = p_propiedad_id;
  insert into notificaciones (user_id, propiedad_id, accion_url, titulo, mensaje, tipo)
  values (v_col.agente_id, p_propiedad_id, '/(prospectador)/coleccion-detalle?id=' || v_col.id,
    '💬 Comentario en ' || coalesce(v_cod, 'una casa'),
    coalesce(nullif(trim(v_col.cliente_nombre), ''), 'Tu cliente') || ' comentó: "' || left(v_txt, 160) || '"',
    'coleccion_favorito');
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.coleccion_comentarios_de(p_token text)
returns table (propiedad_id uuid, texto text, created_at timestamptz)
language sql security definer set search_path = public stable as $$
  select k.propiedad_id, k.texto, k.created_at from coleccion_comentarios k
  join colecciones c on c.id = k.coleccion_id where c.token = p_token order by k.created_at;
$$;

revoke all on function public.coleccion_comentar(text, uuid, text) from public;
revoke all on function public.coleccion_comentarios_de(text) from public;
grant execute on function public.coleccion_comentar(text, uuid, text) to anon, authenticated;
grant execute on function public.coleccion_comentarios_de(text) to anon, authenticated;

-- ── 2) Vistas de la ficha pública (por día y origen) ──────────────────────
create table if not exists public.propiedad_vistas (
  propiedad_id uuid not null references public.propiedades(id) on delete cascade,
  dia          date not null default (now() at time zone 'America/Mexico_City')::date,
  origen       text not null default 'ficha',
  n            int not null default 0,
  primary key (propiedad_id, dia, origen)
);
alter table public.propiedad_vistas enable row level security;
drop policy if exists propiedad_vistas_leer on public.propiedad_vistas;
create policy propiedad_vistas_leer on public.propiedad_vistas for select to authenticated using (true);

create or replace function public.registrar_vista_ficha(p_codigo text, p_origen text default 'ficha')
returns void language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_o text := case when p_origen in ('ficha', 'coleccion', 'buscador', 'enlaces') then p_origen else 'ficha' end;
begin
  select id into v_id from propiedades where upper(codigo) = upper(trim(p_codigo)) limit 1;
  if v_id is null then return; end if;
  insert into propiedad_vistas as v (propiedad_id, origen, n) values (v_id, v_o, 1)
  on conflict (propiedad_id, dia, origen) do update set n = v.n + 1;
end $$;
revoke all on function public.registrar_vista_ficha(text, text) from public;
grant execute on function public.registrar_vista_ficha(text, text) to anon, authenticated;

-- ── 3) Reporte para el propietario (link secreto por propiedad) ───────────
create table if not exists public.reporte_propietario (
  token        text primary key,
  propiedad_id uuid not null unique references public.propiedades(id) on delete cascade,
  creado_por   uuid references public.profiles(id),
  created_at   timestamptz not null default now()
);
alter table public.reporte_propietario enable row level security;

create or replace function public.crear_reporte_propietario(p_propiedad_id uuid)
returns text language plpgsql security definer set search_path = public as $$
declare v_tok text;
begin
  if auth.uid() is null then raise exception 'No autenticado'; end if;
  -- Solo asesores en adelante.
  if not exists (select 1 from profiles where id = auth.uid() and role in ('asesor', 'supervisor', 'gerente', 'admin') and coalesce(activo, true)) then
    raise exception 'Solo asesores en adelante pueden generar el reporte';
  end if;
  select token into v_tok from reporte_propietario where propiedad_id = p_propiedad_id;
  if v_tok is null then
    v_tok := replace(gen_random_uuid()::text, '-', '');
    insert into reporte_propietario (token, propiedad_id, creado_por) values (v_tok, p_propiedad_id, auth.uid());
  end if;
  return v_tok;
end $$;

create or replace function public.reporte_propietario_datos(p_token text)
returns jsonb language plpgsql security definer set search_path = public stable as $$
declare v_pid uuid; v_desde timestamptz; r jsonb;
begin
  select propiedad_id, created_at into v_pid, v_desde from reporte_propietario where token = p_token;
  if v_pid is null then return null; end if;
  select jsonb_build_object(
    'propiedad', (select jsonb_build_object('codigo', p.codigo, 'titulo', p.titulo, 'precio', p.precio, 'direccion', p.direccion,
        'estado', p.estado, 'alta', p.created_at,
        'portada', (select url from propiedad_imagenes i where i.propiedad_id = p.id order by orden limit 1))
      from propiedades p where p.id = v_pid),
    'vistas_total', (select coalesce(sum(n), 0) from propiedad_vistas where propiedad_id = v_pid),
    'vistas_30d', (select coalesce(sum(n), 0) from propiedad_vistas where propiedad_id = v_pid and dia >= current_date - 30),
    'vistas_semanas', (select coalesce(jsonb_agg(jsonb_build_object('semana', s, 'n', n) order by s), '[]'::jsonb) from (
        select date_trunc('week', dia)::date s, sum(n) n from propiedad_vistas
         where propiedad_id = v_pid and dia >= current_date - 56 group by 1) w),
    'publicaciones', (select coalesce(sum(coalesce(veces_publicada, 1)), 0) from propiedad_publicacion where propiedad_id = v_pid and publicada),
    'asesores_publicando', (select count(distinct user_id) from propiedad_publicacion where propiedad_id = v_pid and publicada),
    'enviada_a_clientes', (select count(*) from coleccion_items where propiedad_id = v_pid),
    'favoritos', (select count(*) from coleccion_items where propiedad_id = v_pid and favorito),
    'quieren_visitar', (select count(*) from coleccion_items where propiedad_id = v_pid and respuesta = 'visitar'),
    'visitas_agendadas', (select count(*) from citas_coordinacion where propiedad_id = v_pid and estado <> 'cancelada'),
    'visitas_realizadas', (select count(*) from citas_coordinacion where propiedad_id = v_pid and estado in ('realizada', 'aparto')),
    'actualizado', now()
  ) into r;
  return r;
end $$;

revoke all on function public.crear_reporte_propietario(uuid) from public;
revoke all on function public.reporte_propietario_datos(text) from public;
grant execute on function public.crear_reporte_propietario(uuid) to authenticated;
grant execute on function public.reporte_propietario_datos(text) to anon, authenticated;

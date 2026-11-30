-- Equipo: un admin ve TODAS las cuentas, sin excepción
-- ============================================================================
-- Pedido tal cual: "cómo la encuentro siendo admin; los admins deben estar por
-- encima de todo y poder verlo todo".
--
-- El caso que lo destapó: la cuenta "Asesor Alexis Valdivia" se pasó a
-- aliado_agente y desapareció de Equipo. No estaba perdida —seguía en Equipo →
-- Usuarios aliados— pero el admin no tenía por qué saber eso para encontrarla.
--
-- Lo que se midió antes de tocar:
--
--   * get_prospectadores() es la ÚNICA fuente de esa lista y tiene UN solo
--     consumidor: app/(admin)/prospectadores.tsx. Ensancharla no se desborda
--     a ningún picker ni a ninguna audiencia de anuncios.
--   * La lista filtraba por lista blanca de roles. Eso ya se había tenido que
--     parchar cuatro veces —supervisor (jun), asesor (jun), gerente (sep), y
--     ahora los aliados—. Cada rol nuevo volvía a esconder gente. Se quita la
--     lista blanca en vez de alargarla por quinta vez.
--   * Los 'admin' tampoco salían NUNCA, desde siempre. La pantalla ya los
--     contemplaba (esconde Eliminar e Inhabilitar si role = 'admin'), pero la
--     consulta no los devolvía, así que ese código no se ejecutaba jamás.
--
-- Qué NO se ensancha: el permiso. La función la pueden llamar admin y
-- supervisor. Al supervisor se le sigue devolviendo la lista de siempre: la
-- pantalla ni le abre (lo redirige), y "los admins ven todo" no dice nada de
-- los supervisores. Ensanchar a los dos sería regalar los correos y la última
-- conexión de los admins y de las cuentas de fuera a quien no lo pidió.

-- Respaldo del texto exacto que tenía, para poder volver sin reconstruirlo.
create table if not exists public.respaldo_funciones_equipo_20261129 (
  nombre text, definicion text, guardado_en timestamptz default now()
);

insert into public.respaldo_funciones_equipo_20261129 (nombre, definicion)
select p.proname, pg_get_functiondef(p.oid)
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname = 'get_prospectadores' and p.prokind = 'f';

-- El tipo de retorno cambia (entra inmobiliaria_nombre), así que no basta
-- "create or replace": hay que tirarla y volverla a crear. Y al recrearla se
-- vuelven a aplicar search_path y permisos, que no sobreviven al drop.
drop function if exists public.get_prospectadores();

create function public.get_prospectadores()
returns table (
  id uuid,
  email text,
  nombre text,
  created_at timestamptz,
  last_seen timestamptz,
  role text,
  valera_coins integer,
  app_version text,
  app_platform text,
  activo boolean,
  inhabilitada_en timestamptz,
  telefono_marca text,
  telefono_modelo text,
  inmobiliaria_nombre text   -- solo las cuentas aliadas traen algo aquí
)
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_rol      text;
  v_es_admin boolean;
begin
  select p.role into v_rol from public.profiles p where p.id = auth.uid();

  -- Ojo: cada referencia va calificada (p.algo, au.algo). Los nombres de
  -- salida de arriba —id, email, nombre, role, activo— se llaman igual que
  -- columnas de las tablas, y sin calificar Postgres no sabe a cuál te
  -- refieres y revienta en tiempo de ejecución.
  v_es_admin := v_rol = 'admin'
    or current_setting('request.jwt.claims', true)::jsonb->>'role' = 'service_role';

  if not v_es_admin and v_rol is distinct from 'supervisor' then
    raise exception 'No autorizado';
  end if;

  return query
  select
    p.id,
    au.email::text,
    p.nombre,
    p.created_at,
    p.last_seen,
    p.role,
    coalesce(us.valera_coins, 0)::integer,
    p.app_version,
    p.app_platform,
    p.activo,
    p.inhabilitada_en,
    p.telefono_marca,
    p.telefono_modelo,
    case when p.role in ('aliado_admin', 'aliado_agente') then i.nombre else null end
  from public.profiles p
  join auth.users au on au.id = p.id
  left join public.user_stats us on us.id = p.id
  left join public.inmobiliarias i on i.id = p.inmobiliaria_id
  -- El admin ve todo. Al supervisor se le deja la lista de siempre.
  where v_es_admin
     or p.role in ('prospectador', 'prospectador_plus', 'nuevo', 'supervisor', 'asesor', 'gerente')
  order by p.created_at desc;
end;
$fn$;

revoke execute on function public.get_prospectadores() from public;
revoke execute on function public.get_prospectadores() from anon;
grant  execute on function public.get_prospectadores() to authenticated, service_role;

-- REVERTIR
--   drop function public.get_prospectadores();
--   -- y volver a crear la versión anterior: el texto exacto quedó en
--   -- respaldo_funciones_equipo_20261129. Al revertir hay que quitar también
--   -- inmobiliaria_nombre de app/(admin)/prospectadores.tsx.

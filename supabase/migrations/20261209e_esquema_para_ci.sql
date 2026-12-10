-- Revisión de la base antes de cada deploy (GitHub Actions).
--
-- El código a veces usa una columna o función que se guardó en git pero nunca
-- se aplicó a la base: semana del 30/nov, 135 errores ("column ... does not
-- exist", "function ... not found"). scripts/revisar-esquema.mjs compara lo que
-- pide el código contra esta lista y, si falta algo, el deploy se detiene.
--
-- La función devuelve SOLO NOMBRES (tablas, columnas, funciones), nunca datos,
-- y pide una clave propia que vive en privado.ci_clave y en el secreto de
-- GitHub SCHEMA_CHECK_KEY. Esa clave no sirve para nada más.
--
-- La clave NO va en este archivo: se inserta aparte.
-- Reversión: drop function public.esquema_para_ci(text); drop schema privado cascade;

create schema if not exists privado;
revoke all on schema privado from public, anon, authenticated;
create table if not exists privado.ci_clave (clave text primary key);

create or replace function public.esquema_para_ci(p_clave text)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
begin
  if p_clave is null or not exists (select 1 from privado.ci_clave where clave = p_clave) then
    raise exception 'No autorizado';
  end if;
  return jsonb_build_object(
    'tablas', (
      select jsonb_object_agg(t, cols) from (
        select c.table_name t, jsonb_agg(c.column_name order by c.column_name) cols
          from information_schema.columns c
         where c.table_schema = 'public'
         group by c.table_name
      ) x),
    'funciones', (
      select jsonb_agg(distinct p.proname order by p.proname)
        from pg_proc p where p.pronamespace = 'public'::regnamespace)
  );
end;
$function$;

revoke execute on function public.esquema_para_ci(text) from public;
grant execute on function public.esquema_para_ci(text) to anon, authenticated;

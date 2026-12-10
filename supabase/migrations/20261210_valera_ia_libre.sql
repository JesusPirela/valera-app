-- Valera IA "libre": que pueda responder CUALQUIER pregunta sobre los datos,
-- no solo las 18 consultas fijas que tenía. La IA escribe un SELECT y esta
-- función lo corre, con candados:
--
--   · Solo la llama la edge function valera-ai con la llave de servicio, y
--     esa función solo atiende a admin/supervisor (_shared/auth.ts).
--   · Solo lectura: una sola sentencia SELECT/WITH, y además la transacción
--     se pone READ ONLY: aunque algo se colara, la base rechaza escribir.
--   · 8 s máximo, 500 filas máximo.
--   · Fuera de su alcance: otros esquemas (auth = cuentas y contraseñas,
--     storage, cron, privado…), tokens de push y de Mercado Libre.
--
-- Reversión: drop function public.ia_consulta(text); drop function public.ia_columnas(text);

create or replace function public.ia_consulta(p_sql text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_sql text := btrim(coalesce(p_sql, ''));
  v_res jsonb;
begin
  -- Solo el servidor (llave de servicio): un usuario de la app no la puede llamar.
  if auth.uid() is not null then
    raise exception 'No autorizado';
  end if;

  v_sql := regexp_replace(v_sql, ';\s*$', '');
  if v_sql !~* '^\s*(select|with)\s' then
    raise exception 'Solo se permiten consultas SELECT';
  end if;
  if position(';' in v_sql) > 0 then
    raise exception 'Una sola consulta a la vez';
  end if;
  if position('"' in v_sql) > 0 then
    raise exception 'No uses comillas dobles';
  end if;
  if v_sql ~* '\m(insert|update|delete|merge|drop|alter|create|grant|revoke|truncate|copy|call|do|execute|prepare|listen|notify|vacuum|analyze|reindex|cluster|lock|refresh|comment|security|set_config|pg_read|pg_ls|pg_stat_file|lo_import|lo_export|dblink|pg_sleep)\M' then
    raise exception 'La consulta usa una palabra no permitida';
  end if;
  if v_sql ~* '\m(auth|storage|cron|net|vault|privado|extensions|graphql|graphql_public|realtime|supabase_functions|supabase_migrations|pg_catalog|information_schema|pgsodium)\s*\.' then
    raise exception 'Solo se pueden consultar tablas de la app';
  end if;
  if v_sql ~* '(push_token|ml_integracion|access_token|refresh_token|password|secret)' then
    raise exception 'Esa información es privada';
  end if;

  set local transaction read only;
  set local statement_timeout = '8s';

  execute format('select coalesce(jsonb_agg(t), ''[]''::jsonb) from (select * from (%s) q limit 500) t', v_sql)
    into v_res;
  return v_res;
end;
$function$;

revoke execute on function public.ia_consulta(text) from public, anon, authenticated;
grant execute on function public.ia_consulta(text) to service_role;

-- Columnas de una tabla (para que la IA no adivine nombres).
create or replace function public.ia_columnas(p_tabla text)
 returns jsonb
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select coalesce(jsonb_agg(jsonb_build_object('columna', column_name, 'tipo', data_type) order by ordinal_position), '[]'::jsonb)
    from information_schema.columns
   where table_schema = 'public' and table_name = p_tabla
     and column_name not in ('push_token', 'push_token_alarmas')
     and auth.uid() is null;
$function$;

revoke execute on function public.ia_columnas(text) from public, anon, authenticated;
grant execute on function public.ia_columnas(text) to service_role;

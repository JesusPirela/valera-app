-- Novedades automáticas: cada cambio que los prospectadores van a notar trae
-- su nota en novedades/*.json (en git, junto al código). Al publicarse la web,
-- GitHub Actions corre scripts/publicar-novedades.mjs, que llama a esta
-- función por cada archivo. Ya nadie tiene que pegar un INSERT a mano.
--
-- La nota se identifica por su slug (el nombre del archivo): publicar dos
-- veces la misma no la duplica. Si se corrige el texto del archivo, se
-- actualiza la misma nota (mismo id), así que no le vuelve a salir en popup a
-- quien ya la vio.
--
-- Usa la misma clave privada que la revisión de esquema (privado.ci_clave /
-- secreto SCHEMA_CHECK_KEY): esa clave solo sirve para tareas del deploy.
-- Reversión: drop function public.publicar_novedad_ci(text,text,text,text,text[],text[]);
--            alter table public.novedades_app drop column slug;

alter table public.novedades_app add column if not exists slug text;
create unique index if not exists novedades_app_slug_uq on public.novedades_app (slug) where slug is not null;

create or replace function public.publicar_novedad_ci(
  p_clave text, p_slug text, p_titulo text, p_resumen text, p_puntos text[], p_roles text[]
)
 returns text
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_id bigint;
begin
  if p_clave is null or not exists (select 1 from privado.ci_clave where clave = p_clave) then
    raise exception 'No autorizado';
  end if;
  if coalesce(trim(p_slug), '') = '' or coalesce(trim(p_titulo), '') = '' or coalesce(array_length(p_puntos, 1), 0) = 0 then
    raise exception 'La novedad % necesita slug, titulo y al menos un punto', coalesce(p_slug, '(sin slug)');
  end if;

  select id into v_id from public.novedades_app where slug = p_slug;
  if v_id is null then
    insert into public.novedades_app (slug, titulo, resumen, puntos, roles, publicada)
    values (p_slug, trim(p_titulo), nullif(trim(coalesce(p_resumen, '')), ''), p_puntos, p_roles, true);
    return 'nueva';
  end if;

  update public.novedades_app
     set titulo = trim(p_titulo),
         resumen = nullif(trim(coalesce(p_resumen, '')), ''),
         puntos = p_puntos,
         roles = p_roles
   where id = v_id
     and (titulo, coalesce(resumen, ''), puntos, coalesce(roles, '{}'))
         is distinct from (trim(p_titulo), coalesce(trim(p_resumen), ''), p_puntos, coalesce(p_roles, '{}'));
  return case when found then 'actualizada' else 'igual' end;
end;
$function$;

revoke execute on function public.publicar_novedad_ci(text, text, text, text, text[], text[]) from public;
grant execute on function public.publicar_novedad_ci(text, text, text, text, text[], text[]) to anon, authenticated;

-- Límite de peticiones para los servicios públicos (formularios, IA).
-- Cada llamada suma 1 a su clave (p. ej. 'lead:ip:1.2.3.4') dentro de una
-- ventana de tiempo; si pasa del máximo, la función devuelve false.
create table if not exists public.limite_peticiones (
  clave   text primary key,
  inicio  timestamptz not null default now(),
  n       int not null default 0
);
alter table public.limite_peticiones enable row level security;
-- Sin políticas: solo la llave de servicio (edge functions) la usa.

create or replace function public.fn_limite_peticiones(p_clave text, p_max int, p_segundos int)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare v_n int;
begin
  insert into limite_peticiones as l (clave, inicio, n) values (p_clave, now(), 1)
  on conflict (clave) do update
    set n = case when l.inicio < now() - make_interval(secs => p_segundos) then 1 else l.n + 1 end,
        inicio = case when l.inicio < now() - make_interval(secs => p_segundos) then now() else l.inicio end
  returning n into v_n;
  -- Limpieza ocasional de claves viejas.
  if random() < 0.01 then delete from limite_peticiones where inicio < now() - interval '1 day'; end if;
  return v_n <= p_max;
end $$;

revoke all on function public.fn_limite_peticiones(text, int, int) from public, anon, authenticated;
grant execute on function public.fn_limite_peticiones(text, int, int) to service_role;

-- Calificación de cada propiedad (0-100): qué tan completa está la ficha.
-- Solo para admins/supervisores. La pantalla de propiedades del admin la pinta
-- en cada tarjeta y deja filtrar y ordenar por ella.
--
--   Fotos ............ 30  (10+ fotos 30 · 5-9 → 20 · 1-4 → 8 · ninguna 0)
--   Pin en el mapa ... 20
--   Descripción ...... 15  (300+ letras 15 · 120-299 → 10 · algo → 4)
--   Precio ........... 15
--   Datos ............ 20  (5 c/u: m², recámaras, baños, y estacionamientos
--                           en depto / m² de terreno en casa. Lo que no aplica
--                           al tipo, p. ej. recámaras en un terreno, se da.)
--
-- Medido al 9/dic/2026 sobre 2,399 disponibles: 311 sin pin, 190 con menos de
-- 5 fotos, 68 con descripción corta, 30 sin precio.
--
-- Reversión: drop function public.calificacion_propiedades();

create or replace function public.calificacion_propiedades()
 returns table(id uuid, calificacion int, faltan text[])
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
begin
  if not exists (select 1 from public.profiles where profiles.id = auth.uid() and role in ('admin', 'supervisor')) then
    raise exception 'No autorizado';
  end if;

  return query
  with f as (
    select propiedad_id, count(*)::int n from public.propiedad_imagenes group by propiedad_id
  ), base as (
    select p.id, p.tipo,
           coalesce(f.n, 0) fotos,
           (p.lat is not null and p.lng is not null) pin,
           length(coalesce(trim(p.descripcion), '')) largo,
           coalesce(p.precio, 0) > 0 con_precio,
           coalesce(p.m2, 0) > 0 con_m2,
           coalesce(p.m2_terreno, 0) > 0 con_terreno,
           coalesce(p.recamaras, 0) > 0 con_rec,
           coalesce(p.banos, 0) > 0 con_banos,
           coalesce(p.estacionamientos, 0) > 0 con_est
      from public.propiedades p
      left join f on f.propiedad_id = p.id
  ), puntos as (
    select b.*,
      case when fotos >= 10 then 30 when fotos >= 5 then 20 when fotos >= 1 then 8 else 0 end p_fotos,
      case when pin then 20 else 0 end p_pin,
      case when largo >= 300 then 15 when largo >= 120 then 10 when largo > 0 then 4 else 0 end p_desc,
      case when con_precio then 15 else 0 end p_precio,
      -- m²: en terreno cuenta el del terreno.
      case when (tipo = 'terreno' and con_terreno) or (tipo <> 'terreno' and con_m2) or tipo is null and (con_m2 or con_terreno) then 5 else 0 end p_m2,
      case when tipo in ('terreno', 'local') or con_rec then 5 else 0 end p_rec,
      case when tipo = 'terreno' or con_banos then 5 else 0 end p_banos,
      case when tipo = 'departamento' then (case when con_est then 5 else 0 end)
           when tipo = 'casa' then (case when con_terreno then 5 else 0 end)
           else 5 end p_extra
      from base b
  )
  select pt.id,
         (p_fotos + p_pin + p_desc + p_precio + p_m2 + p_rec + p_banos + p_extra)::int,
         array_remove(array[
           case when fotos = 0 then 'Sin fotos' when fotos < 5 then 'Pocas fotos (' || fotos || ')' when fotos < 10 then 'Menos de 10 fotos' end,
           case when not pin then 'Sin pin en el mapa' end,
           case when largo = 0 then 'Sin descripción' when largo < 120 then 'Descripción muy corta' when largo < 300 then 'Descripción corta' end,
           case when not con_precio then 'Sin precio' end,
           case when p_m2 = 0 then 'Sin m²' end,
           case when p_rec = 0 then 'Sin recámaras' end,
           case when p_banos = 0 then 'Sin baños' end,
           case when p_extra = 0 then case when tipo = 'departamento' then 'Sin estacionamientos' else 'Sin m² de terreno' end end
         ], null)
    from puntos pt
   order by pt.id;  -- orden fijo: la app la pide en bloques de 1000
end;
$function$;

revoke execute on function public.calificacion_propiedades() from public, anon;
grant execute on function public.calificacion_propiedades() to authenticated;

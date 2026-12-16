-- Estadísticas de reels: detalle de un reel (16/dic/2026). Solo admins.
--   vieron:   quién del equipo lo vio y cuándo
--   faltan:   quién del equipo activo no lo ha visto
--   clientes: a qué clientes se les mandó, quién lo mandó y cuántas veces lo abrieron
create or replace function public.reels_quien_vio(p_reel uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  if not exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin') then
    raise exception 'Solo admins';
  end if;
  return jsonb_build_object(
    'vieron', coalesce((
      select jsonb_agg(jsonb_build_object('nombre', coalesce(p.nombre, 'Sin nombre'), 'fecha', v.visto_at) order by v.visto_at desc)
        from public.vu_reels_vistos v join public.profiles p on p.id = v.user_id
       where v.reel_id = p_reel), '[]'::jsonb),
    'faltan', coalesce((
      select jsonb_agg(coalesce(p.nombre, 'Sin nombre') order by p.nombre)
        from public.profiles p
       where coalesce(p.activo, true) and p.role not in ('aliado_admin', 'aliado_agente')
         and not exists (select 1 from public.vu_reels_vistos v where v.reel_id = p_reel and v.user_id = p.id)), '[]'::jsonb),
    'clientes', coalesce((
      select jsonb_agg(jsonb_build_object(
               'cliente', coalesce(cl.nombre, 'Sin nombre'), 'asesor', coalesce(p.nombre, 'Sin nombre'),
               'vistas', c.vistas, 'ultima', c.ultima_vista) order by c.ultima_vista desc nulls last, c.created_at desc)
        from public.vu_reels_compartidos c
        join public.clientes cl on cl.id = c.cliente_id
        left join public.profiles p on p.id = c.user_id
       where c.reel_id = p_reel), '[]'::jsonb),
    'enlaces_sin_cliente', coalesce((
      select jsonb_agg(jsonb_build_object('asesor', coalesce(p.nombre, 'Sin nombre'), 'vistas', c.vistas, 'ultima', c.ultima_vista)
             order by c.vistas desc)
        from public.vu_reels_compartidos c left join public.profiles p on p.id = c.user_id
       where c.reel_id = p_reel and c.cliente_id is null), '[]'::jsonb)
  );
end $$;
revoke all on function public.reels_quien_vio(uuid) from public, anon;
grant execute on function public.reels_quien_vio(uuid) to authenticated;

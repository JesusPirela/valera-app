// ¿Esta persona trabaja con el bot de campañas? Asesor y roles de arriba
// siempre; los demás (p. ej. un prospectador plus) si tienen una campaña a su
// nombre o están en una pool de asesores. A quien sí: en la barra de abajo
// va "Chats" y Misiones pasa a su Perfil.
import { useQuery } from '@tanstack/react-query'
import { supabase } from './supabase'

const ROLES_SIEMPRE = ['asesor', 'supervisor', 'gerente', 'admin']

export function useUsaBotCampanias(rol: string | null | undefined): boolean {
  const esAliado = !!rol && rol.startsWith('aliado')
  const porRol = ROLES_SIEMPRE.includes(rol ?? '')
  const { data = false } = useQuery({
    queryKey: ['usa-bot-campanias', rol],
    enabled: !!rol && !esAliado && !porRol,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) return false
      // OJO: "campanias" solo la puede leer admin/supervisor (RLS): a un
      // prospectador esa consulta le da 0 aunque la campaña sea suya. Por eso
      // se revisa lo que él sí puede ver: si está en una pool o si tiene leads
      // de campaña a su nombre.
      const [{ count: pools }, { count: leads }, { count: camps }] = await Promise.all([
        supabase.from('bot_pools').select('id', { count: 'exact', head: true }).contains('miembros', [user.id]),
        supabase.from('clientes').select('id', { count: 'exact', head: true }).eq('responsable_id', user.id).eq('es_lead_campania', true).is('eliminado_at', null),
        supabase.from('campanias').select('id', { count: 'exact', head: true }).eq('asignado_a', user.id),
      ])
      return (pools ?? 0) > 0 || (leads ?? 0) > 0 || (camps ?? 0) > 0
    },
  })
  if (!rol || esAliado) return false
  return porRol || data
}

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
    queryKey: ['usa-bot-campanias'],
    enabled: !!rol && !esAliado && !porRol,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) return false
      const [{ count: camps }, { count: pools }] = await Promise.all([
        supabase.from('campanias').select('id', { count: 'exact', head: true }).eq('asignado_a', user.id),
        supabase.from('bot_pools').select('id', { count: 'exact', head: true }).contains('miembros', [user.id]),
      ])
      return (camps ?? 0) > 0 || (pools ?? 0) > 0
    },
  })
  if (!rol || esAliado) return false
  return porRol || data
}

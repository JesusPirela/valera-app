// Clientes "recién añadidos" al CRM de Leads del asesor.
//
// Cada vez que a un asesor le llega un cliente (al llegar el lead de la
// campaña, cuando el bot se lo pasa o cuando el admin lo pasa a mano) el
// servidor deja una notificación con este título (ver alCrmDeLeads en
// supabase/functions/bot-campania). Mientras esté sin leer (y sea de los
// últimos 3 días):
//   · sale el popup (PopupLeadsCampania),
//   · la pestaña Clientes de abajo se pinta de rojo con el número,
//   · el botón "📣 Leads" del CRM se pinta de rojo,
//   · el lead lleva la etiqueta "🆕 Recién añadido".
// Se apaga en cuanto el asesor abre la ficha de ese cliente o lo atiende.
import { useQuery } from '@tanstack/react-query'
import { supabase } from './supabase'
import { getUsuarioActual } from './sesion'

export const TITULO_LEAD = '📥 Nuevo en tu CRM de Leads'
export const HORAS_NUEVO = 72
export const LEADS_NUEVOS_KEY = ['leads-nuevos']

export function useLeadsNuevos(enabled = true) {
  return useQuery({
    queryKey: LEADS_NUEVOS_KEY,
    enabled,
    staleTime: 30_000,
    refetchInterval: 60_000,
    queryFn: async () => {
      const { data: { user } } = await getUsuarioActual()
      if (!user) return { ids: [] as string[], count: 0 }
      const desde = new Date(Date.now() - HORAS_NUEVO * 3600_000).toISOString()
      const { data } = await supabase.from('notificaciones').select('cliente_id')
        .eq('user_id', user.id).eq('leida', false).like('titulo', `${TITULO_LEAD}%`)
        .gte('created_at', desde).limit(300)
      const ids = [...new Set(((data ?? []) as { cliente_id: string | null }[]).map(x => x.cliente_id).filter(Boolean))] as string[]
      return { ids, count: ids.length }
    },
  })
}

/** Apaga la marca de "recién añadido" de un cliente (ya lo vio o lo atendió). */
export async function marcarLeadVisto(clienteId: string) {
  try {
    const { data: { user } } = await getUsuarioActual()
    if (!user) return
    await supabase.from('notificaciones').update({ leida: true })
      .eq('user_id', user.id).eq('cliente_id', clienteId).eq('leida', false).like('titulo', `${TITULO_LEAD}%`)
  } catch { /* no es crítico */ }
}

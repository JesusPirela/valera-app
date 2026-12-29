// Etapas del embudo del bot de campañas (las mismas columnas que ve el admin en
// el embudo). Se usan también junto al nombre del cliente en Chats y en Leads
// de campaña, para que el asesor sepa en qué va cada uno.
export type EtapaBot = 'pendiente' | 'esperando' | 'conversando' | 'asignado' | 'descartado'

export const ETAPA_BOT: Record<EtapaBot, { txt: string; icono: string; color: string }> = {
  pendiente: { txt: 'Sin contactar', icono: '🤖', color: '#64748b' },
  esperando: { txt: 'Esperando respuesta', icono: '⏳', color: '#d97706' },
  conversando: { txt: 'Platicando', icono: '💬', color: '#0284c7' },
  asignado: { txt: 'En CRM', icono: '👤', color: '#7c3aed' },
  descartado: { txt: 'Descartado', icono: '✖', color: '#dc2626' },
}

/** Etapa de una plática según su estado y si el cliente ya contestó alguna vez. */
export function etapaBot(estado: string, respondio: boolean): EtapaBot {
  if (estado === 'no_interesa' || estado === 'sin_respuesta') return 'descartado'
  if (estado === 'asignado') return 'asignado'
  if (estado === 'pendiente') return 'pendiente'
  return respondio ? 'conversando' : 'esperando'   // conversando o listo
}

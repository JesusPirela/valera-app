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

// El texto que Facebook manda solo al picarle "Enviar mensaje" en el anuncio
// ("¡Hola! Completé el formulario…") no es que el cliente haya contestado.
// (Mismo criterio que el bot en supabase/functions/bot-campania.)
const AUTOMATICO_RE = /^\s*(¡?\s*(hola|hello|hi)!?\s*)?(complet[eé] el formulario|i filled (out|in) (your|the) form)|gracias por (su|tu) mensaje|lo responderemos|(te|le) (responderemos|atenderemos) (lo antes|en breve|a la brevedad)|mensaje autom[aá]tico/i
/** ¿El cliente contestó de verdad alguna vez? */
export const respondioDeVerdad = (ms: { rol?: string; texto?: string }[] | null | undefined) =>
  (ms ?? []).some(m => m.rol === 'cliente' && !AUTOMATICO_RE.test(String(m.texto ?? '')))

/** Etapa de una plática según su estado y si el cliente ya contestó alguna vez. */
export function etapaBot(estado: string, respondio: boolean): EtapaBot {
  if (estado === 'no_interesa' || estado === 'sin_respuesta') return 'descartado'
  if (estado === 'asignado') return 'asignado'
  if (estado === 'pendiente') return 'pendiente'
  return respondio ? 'conversando' : 'esperando'   // conversando o listo
}

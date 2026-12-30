// En qué sección va cada aviso, y cuáles cuentan para el globo rojo del menú.
//
// Medido al 9/dic/2026 (30 días): se leían el 4% de los avisos de propiedad
// nueva y el 0% de "lead sin atender". Todo pesaba igual y el contador vivía
// en 200+, así que nadie lo miraba. Ahora:
//   · accion: algo que hay que HACER. No se quita con "Marcar leídas": solo
//     tocándolo (que lleva a atenderlo).
//   · oportunidad: algo que te puede dar una venta.
//   · novedad: información. No cuenta para el globo rojo.

export type Categoria = 'accion' | 'oportunidad' | 'novedad'

export const TIPOS_ACCION = [
  'alarma_lead', 'nuevo_cliente', 'lead_caliente', 'aviso_chatbot', 'cita', 'recordatorio',
  'alarma_retro', 'apartado', 'coleccion_favorito', 'reel_visto',
  // Cliente dormido al que le cayó una propiedad: hay que escribirle.
  'reactivar_cliente',
] as const

export const TIPOS_OPORTUNIDAD = [
  // Su cliente está viendo la colección que le mandó.
  'coleccion_abierta',
  'match_cliente', 'bajada_precio', 'exclusiva', 'destacada', 'propiedad_libre',
] as const

const ACCION = new Set<string>(TIPOS_ACCION)
const OPORTUNIDAD = new Set<string>(TIPOS_OPORTUNIDAD)

export function categoria(tipo: string | null | undefined): Categoria {
  if (tipo && ACCION.has(tipo)) return 'accion'
  if (tipo && OPORTUNIDAD.has(tipo)) return 'oportunidad'
  return 'novedad'
}

/** Tipos que cuentan para el globo rojo del menú. */
export const TIPOS_CON_GLOBO: string[] = [...TIPOS_ACCION, ...TIPOS_OPORTUNIDAD]

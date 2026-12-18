// Valeria: "¿qué pasó con tu cita?" — citas que ya pasaron y siguen sin confirmar.
//
// Antes lo preguntaba una notificación ("❓ ¿La cita se realizó?") y un banner
// en Notificaciones; ahora vive SOLO aquí (decisión del dueño, 18/dic/2026). Se
// pregunta al abrir el chat y con "citas por confirmar". Hace lo mismo que el
// modal ConfirmarCitaModal: la RPC confirmar_cita con el mismo desenlace,
// resultado, motivo y seguimiento. Sin IA.
//
// Todo va en el texto de los botones (__conf:<cita>:<paso>…), sin estado.
import { supabase } from './supabase'
import type { AccionValeria, RespuestaLocal } from './valeria-acciones'

export type CitaPorConfirmar = {
  id: string; cliente_id: string; cliente_nombre: string; cliente_telefono: string | null
  propiedad_id: string | null; propiedad_codigo: string | null; fecha_cita: string
}

// Las mismas opciones del modal.
const RESULTADOS = ['Muy interesado', 'Interesado', 'Lo va a pensar', 'No le gustó', 'Apartó la propiedad']
const MOTIVOS = ['Cliente canceló', 'Cliente no asistió', 'Asesor no asistió', 'Otro']

export async function citasPorConfirmar(): Promise<CitaPorConfirmar[]> {
  const { data, error } = await supabase.rpc('get_citas_por_confirmar')
  if (error) return []
  return ((data ?? []) as CitaPorConfirmar[]).sort((a, b) => a.fecha_cita.localeCompare(b.fecha_cita))
}

const cuando = (f: string) => new Date(f).toLocaleString('es-MX', { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' })

function pregunta(c: CitaPorConfirmar, total: number, intro = ''): RespuestaLocal {
  const cuantas = total > 1 ? `Tienes ${total} citas que ya pasaron sin confirmar. ` : ''
  return {
    texto: `${intro}${cuantas}¿Qué pasó con la cita de ${c.cliente_nombre}${c.propiedad_codigo ? ` en ${c.propiedad_codigo}` : ''} (${cuando(c.fecha_cita)})?`,
    acciones: [
      { k: 'pedir', etiqueta: '✅ Se realizó', texto: `__conf:${c.id}:r` },
      { k: 'pedir', etiqueta: '❌ No se realizó', texto: `__conf:${c.id}:n` },
      { k: 'pedir', etiqueta: '📅 Se reagendó', texto: `__conf:${c.id}:g` },
      { k: 'pedir', etiqueta: '⏭ Después', texto: `__conf:${c.id}:x` },
    ],
  }
}

/** Lo que se pregunta al abrir el chat (null si no hay nada pendiente). */
export async function preguntaPendiente(intro = ''): Promise<RespuestaLocal | null> {
  const l = await citasPorConfirmar()
  return l.length ? pregunta(l[0], l.length, intro) : null
}

/** "citas por confirmar", "qué citas tengo pendientes"… */
export const pideConfirmar = (texto: string) => {
  const t = texto.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  return /\bcitas?\b/.test(t) && /\b(por confirmar|sin confirmar|pendientes? de confirmar|confirmar|que paso|pasadas)\b/.test(t)
}

export type PasoConfirmar = { resp: RespuestaLocal } | { reagendar: { clienteId: string; clienteNombre: string } }

async function confirmar(citaId: string, args: Record<string, unknown>): Promise<string | null> {
  const { data, error } = await supabase.rpc('confirmar_cita', { p_cita_id: citaId, ...args })
  if (error) return error.message
  if ((data as any)?.ok === false) return (data as any).error ?? 'No se pudo guardar.'
  return null
}

/** Un botón __conf:… */
export async function seguirConfirmar(clave: string): Promise<PasoConfirmar | null> {
  const m = clave.match(/^__conf:([0-9a-f-]{36}):(r|n|g|x)(?::(\d+))?(?::(\d+))?$/)
  if (!m) return null
  const [, id, paso, a, b] = m
  const lista = await citasPorConfirmar()
  const c = lista.find(x => x.id === id)
  if (!c) return { resp: lista.length ? pregunta(lista[0], lista.length, 'Esa cita ya estaba confirmada.\n\n') : { texto: 'Esa cita ya estaba confirmada.' } }

  if (paso === 'x') {
    const resto = lista.filter(x => x.id !== id)
    return { resp: resto.length ? pregunta(resto[0], resto.length, 'Va, esa te la vuelvo a preguntar después.\n\n') : { texto: 'Va, te la vuelvo a preguntar después.' } }
  }
  if (paso === 'g') return { reagendar: { clienteId: c.cliente_id, clienteNombre: c.cliente_nombre } }

  if (paso === 'n') {
    if (a === undefined) {
      return { resp: { texto: `¿Por qué no se realizó la cita con ${c.cliente_nombre}?`, acciones: MOTIVOS.map((t, i) => ({ k: 'pedir' as const, etiqueta: t, texto: `__conf:${id}:n:${i}` })) } }
    }
    const err = await confirmar(id, { p_desenlace: 'no_realizada', p_motivo: MOTIVOS[+a] ?? 'Otro' })
    if (err) return { resp: { texto: `No se pudo guardar: ${err}` } }
    return { resp: await hecho(`Anotado: la cita con ${c.cliente_nombre} no se realizó (${MOTIVOS[+a]}).`, id) }
  }

  // paso === 'r' (se realizó): resultado → seguimiento
  if (a === undefined) {
    return { resp: { texto: `¿Cómo le fue a ${c.cliente_nombre}?`, acciones: RESULTADOS.map((t, i) => ({ k: 'pedir' as const, etiqueta: t, texto: `__conf:${id}:r:${i}` })) } }
  }
  if (b === undefined) {
    const op: AccionValeria[] = [
      { k: 'pedir', etiqueta: 'En 3 días', texto: `__conf:${id}:r:${a}:3` },
      { k: 'pedir', etiqueta: 'En una semana', texto: `__conf:${id}:r:${a}:7` },
      { k: 'pedir', etiqueta: 'No, gracias', texto: `__conf:${id}:r:${a}:0` },
    ]
    return { resp: { texto: '¿Te pongo un recordatorio para darle seguimiento?', acciones: op } }
  }
  let seguimiento: string | null = null
  if (+b > 0) { const d = new Date(); d.setDate(d.getDate() + +b); d.setHours(10, 0, 0, 0); seguimiento = d.toISOString() }
  const err = await confirmar(id, { p_desenlace: 'realizada', p_resultado: RESULTADOS[+a] ?? 'Interesado', p_proximo_seguimiento: seguimiento })
  if (err) return { resp: { texto: `No se pudo guardar: ${err}` } }
  return { resp: await hecho(`✅ Listo: la cita con ${c.cliente_nombre} se realizó (${RESULTADOS[+a]})${seguimiento ? ` y te recuerdo darle seguimiento en ${+b === 7 ? 'una semana' : `${b} días`}` : ''}.`, id) }
}

/** Después de confirmar una: si quedan, pregunta por la siguiente. */
async function hecho(texto: string, id: string): Promise<RespuestaLocal> {
  const resto = (await citasPorConfirmar()).filter(x => x.id !== id)
  return resto.length ? pregunta(resto[0], resto.length, `${texto}\n\n`) : { texto }
}

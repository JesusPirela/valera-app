// Valeria: órdenes sobre un cliente, sin IA.
//
//   "Cambia a Juan a cita a futuro"            → estado del cliente
//   "Ponle una nota a Pedro: quiere alberca"   → nota en su historial
//   "Recuérdame llamarle a Ana el lunes a las 10" → recordatorio
//   "Mueve la cita de Juan al jueves a las 5"  → reagendar (lib/valeria-cita.ts)
//
// Hacen lo mismo que los botones de la ficha del cliente (detalle-cliente.tsx):
// misma tabla, mismas reglas (RLS: solo tus clientes; "Apartó" de un asesor
// queda por confirmar, ver 20261217_apartado_por_confirmar).
import { supabase } from './supabase'
import { registrarAccion } from './gamification'
import { parchearListasClientes } from './queryClient'
import { esAliado } from './permisos'
import { extraerNombre, type AccionValeria, type RespuestaLocal } from './valeria-acciones'
import { leerDia, leerHora, fechaLegible, empezarReagenda, empezarCitaCon, type Paso } from './valeria-cita'

export type ResultadoComando = { resp: RespuestaLocal } | { cita: Paso }

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim()

// Estados que se pueden poner y cómo los dice la gente.
const ESTADOS: { valor: string; label: string; re: RegExp }[] = [
  { valor: 'por_perfilar', label: 'Por perfilar', re: /\bpor perfilar\b/ },
  { valor: 'primer_contacto', label: 'Primer contacto', re: /\bprimer contacto\b/ },
  { valor: 'no_contesta', label: 'No contesta', re: /\bno (contesta|responde|me contesta|me responde|contesto|respondio)\b/ },
  { valor: 'buscando_opciones', label: 'Buscando opciones', re: /\bbuscando opciones\b/ },
  { valor: 'cita_por_agendar', label: 'Cita por agendar', re: /\bcita por agendar\b/ },
  { valor: 'cita_a_futuro', label: 'Cita a futuro', re: /\b(cita )?a futuro\b/ },
  { valor: 'cita_agendada', label: 'Cita agendada', re: /\bcita agendada\b/ },
  { valor: 'seguimiento_cierre', label: 'Seg. de cierre', re: /\b(seg(uimiento)?\.? de cierre|en cierre|seguimiento cierre)\b/ },
  { valor: 'compro', label: 'Apartó / Compró', re: /\b(aparto|compro|ya aparto|ya compro|apartado|cerro|cerro venta)\b/ },
  { valor: 'descartado', label: 'Descartado', re: /\b(descartad\w*|descarta\w*)\b/ },
]
const RAZONES = [
  { value: 'precio', label: 'Precio fuera de rango' }, { value: 'sin_respuesta', label: 'Sin respuesta' },
  { value: 'competencia', label: 'Eligió otra agencia' }, { value: 'cambio_opinion', label: 'Cambió de opinión' },
  { value: 'sin_interes', label: 'Sin interés real' }, { value: 'timing', label: 'No es el momento' }, { value: 'otro', label: 'Otro' },
]

type Pend =
  | { tipo: 'estado'; estado: string; razon?: string }
  | { tipo: 'nota'; nota: string }
  | { tipo: 'recordatorio'; titulo: string; cuando: string }
  | { tipo: 'reagendar'; texto: string }
// Lo que queda esperando a que se elija el cliente (o la razón). La clave va en el botón.
const pendientes = new Map<string, Pend>()
const guardarPend = (p: Pend) => { const k = Math.random().toString(36).slice(2, 9); pendientes.set(k, p); return k }

type Cli = { id: string; nombre: string | null }
async function buscarClientes(nombre: string): Promise<Cli[]> {
  const palabras = nombre.split(' ').filter(w => w.length > 1).slice(0, 3)
  if (!palabras.length) return []
  let q = supabase.from('clientes').select('id, nombre').is('eliminado_at', null)
  for (const w of palabras) q = q.ilike('nombre', `%${w.replace(/[%_,()]/g, '')}%`)
  const { data } = await q.order('updated_at', { ascending: false }).limit(6)
  return (data ?? []) as Cli[]
}

/** ¿Es una de estas órdenes? (ya en minúsculas y sin acentos) */
export function detectarComando(texto: string): Pend['tipo'] | null {
  const t = norm(texto)
  if (/^\s*(como|que|por que|para que|donde|cuando|cual|cuant)/.test(t)) return null
  if (/\b(muev\w*|mueve|reagend\w*|recorr\w*|cambi\w*|pas\w*|adelant\w*|atras\w*)\b/.test(t) && /\bcita\b/.test(t) && !ESTADOS.some(e => e.re.test(t))) return 'reagendar'
  if (/\b(recuerdame|recordarme|recordatorio|avisame|avisarme|hazme acordar)\b/.test(t)) return 'recordatorio'
  if (/\bnotas?\b/.test(t) && /\b(pon\w*|agreg\w*|anot\w*|escrib\w*|guard\w*|deja\w*|mete\w*|haz\w*|nueva)\b/.test(t)) return 'nota'
  if (/\b(anotale|apuntale)\b/.test(t)) return 'nota'
  const verboEstado = /\b(cambi\w*|pon\w*|pas\w*|mueve|muev\w*|marc\w*|deja\w*|actualiz\w*|estado|etapa|ya|descart\w*)\b/.test(t)
  if (verboEstado && ESTADOS.some(e => e.re.test(t))) return 'estado'
  return null
}

/** Resuelve la orden. null si al final no era una (sigue el camino normal). */
export async function resolverComando(texto: string): Promise<ResultadoComando | null> {
  const tipo = detectarComando(texto)
  if (!tipo) return null
  const t = norm(texto)

  let pend: Pend
  let paraNombre = texto
  if (tipo === 'estado') {
    const e = ESTADOS.find(x => x.re.test(t))!
    pend = { tipo: 'estado', estado: e.valor }
    // Lo que dice el estado no es parte del nombre.
    // (se quitan por palabra, comparando sin acentos, para no perder "Pérez")
    const VOCAB = new Set('por perfilar primer contacto no contesta responde contesto respondio me buscando opciones cita agendar a futuro agendada seg seguimiento de cierre en aparto compro apartado cerro venta descartado descartada descarta descartalo descartala descartar estado etapa ya como'.split(' '))
    paraNombre = texto.split(/\s+/).filter(w => !VOCAB.has(norm(w).replace(/[^a-z]/g, ''))).join(' ')
  } else if (tipo === 'nota') {
    // "nota a Pedro: quiere alberca" / "anótale a Pedro que quiere alberca"
    const m = texto.match(/^(.*?)(?::|\s+que\s+|\s+-\s+)(.+)$/i)
    const nota = (m?.[2] ?? '').trim()
    if (!nota) return { resp: { texto: '¿Qué le anoto? Escríbelo así: "nota a Pedro: quiere alberca".' } }
    pend = { tipo: 'nota', nota }
    paraNombre = m![1].replace(/\b(nota|notas|anotale|apuntale|ponle|ponerle|agregale|una|la)\b/gi, ' ')
  } else if (tipo === 'recordatorio') {
    const titulo = texto
      .replace(/^.*?\b(recu[eé]rdame|recordarme|av[ií]same|avisarme|hazme acordar)\b\s*(que\s+|de\s+)?/i, '')
      .replace(/\b(recordatorio)\b/i, '').trim()
    pend = { tipo: 'recordatorio', titulo: titulo || 'Recordatorio', cuando: texto }
    // El cliente suele ir después de "a": "llamarle a Ana el lunes".
    paraNombre = titulo
  } else {
    pend = { tipo: 'reagendar', texto }
  }

  const nombre = extraerNombre(paraNombre)
    .split(' ').filter(w => !/^(cita|nota|recordatorio|futuro|agendada|perfilar|contacto|opciones|cierre|contesta|responde)$/i.test(norm(w))).join(' ')

  // El recordatorio puede ir sin cliente ("recuérdame pagar la luz").
  if (tipo === 'recordatorio' && !nombre) return ejecutar(pend, null)
  if (!nombre) {
    return { resp: { texto: `¿De qué cliente? Escríbelo con su nombre, por ejemplo: "${ejemplo(tipo)}".` } }
  }
  const lista = await buscarClientes(nombre)
  if (lista.length === 1) return ejecutar(pend, lista[0])
  if (tipo === 'recordatorio' && lista.length === 0) return ejecutar(pend, null)
  if (lista.length === 0) return { resp: { texto: `No encontré a "${nombre}" entre tus clientes. Revisa cómo está escrito.` } }
  const k = guardarPend(pend)
  return {
    resp: {
      texto: `Encontré ${lista.length} clientes con "${nombre}". ¿Cuál?`,
      acciones: lista.map(c => ({ k: 'pedir' as const, etiqueta: `👤 ${c.nombre ?? 'Sin nombre'}`, texto: `__cmd:${k}:${c.id}` })),
    },
  }
}

const ejemplo = (t: Pend['tipo']) =>
  t === 'estado' ? 'cambia a Juan Pérez a cita a futuro' : t === 'nota' ? 'nota a Juan Pérez: quiere alberca'
    : t === 'reagendar' ? 'mueve la cita de Juan Pérez al jueves a las 5' : 'recuérdame llamarle a Juan Pérez el lunes a las 10'

/** Botón con el cliente (o la razón de descarte) ya elegido. */
export async function comandoElegido(clave: string): Promise<ResultadoComando | null> {
  const m = clave.match(/^__cmd:(\w+):([0-9a-f-]{36})(?::(\w+))?$/)
  if (!m) return null
  const pend = pendientes.get(m[1])
  if (!pend) return { resp: { texto: 'Eso ya no está en curso; pídemelo otra vez.' } }
  if (pend.tipo === 'estado' && m[3]) pend.razon = m[3]
  const { data } = await supabase.from('clientes').select('id, nombre').eq('id', m[2]).maybeSingle()
  if (!data) return { resp: { texto: 'Ya no encontré a ese cliente.' } }
  return ejecutar(pend, data as Cli)
}

async function quienSoy() {
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('no se pudo verificar tu sesión')
  const { data: p } = await supabase.from('profiles').select('role').eq('id', user.id).maybeSingle()
  return { id: user.id, role: (p?.role as string) ?? '' }
}

const verFicha = (c: Cli): AccionValeria => ({ k: 'ruta', etiqueta: `👤 Ver a ${c.nombre ?? 'el cliente'}`, ruta: `/(prospectador)/detalle-cliente?id=${c.id}` })

async function ejecutar(pend: Pend, c: Cli | null): Promise<ResultadoComando> {
  const yo = await quienSoy()
  const nom = c?.nombre ?? 'el cliente'

  if (pend.tipo === 'reagendar') return { cita: await empezarReagenda(c!, pend.texto) }

  if (pend.tipo === 'nota') {
    const { error } = await supabase.from('interacciones').insert({ cliente_id: c!.id, user_id: yo.id, tipo: 'nota', descripcion: pend.nota })
    if (error) return { resp: { texto: `No pude guardar la nota: ${error.message}` } }
    if (!esAliado(yo.role)) registrarAccion(yo.id, 'agregar_interaccion').catch(() => {})
    return { resp: { texto: `📝 Listo, le anoté a ${nom}: "${pend.nota}".`, acciones: [verFicha(c!)] } }
  }

  if (pend.tipo === 'recordatorio') {
    // Día y hora del texto; si no dice, mañana a las 10.
    let dia = leerDia(pend.cuando)
    const hora = leerHora(pend.cuando)
    if (!dia) { const d = new Date(); d.setHours(0, 0, 0, 0); if (!hora) d.setDate(d.getDate() + 1); dia = d }
    const f = new Date(dia); f.setHours(hora?.h ?? 10, hora?.m ?? 0, 0, 0)
    if (f.getTime() < Date.now()) f.setDate(f.getDate() + 1)
    const titulo = pend.titulo.replace(/\s+(el|este|para el|hoy|mañana|manana|pasado)\b.*$/i, '').trim() || pend.titulo
    const { error } = await supabase.from('recordatorios').insert({
      cliente_id: c?.id ?? null, user_id: yo.id, titulo: titulo.charAt(0).toUpperCase() + titulo.slice(1), fecha_hora: f.toISOString(),
    })
    if (error) return { resp: { texto: `No pude guardar el recordatorio: ${error.message}` } }
    const supuesto = !leerDia(pend.cuando) || !hora ? ' (no me dijiste cuándo exactamente; si quieres otra hora, dímelo)' : ''
    return {
      resp: {
        texto: `⏰ Listo: "${titulo}" el ${fechaLegible(f).replace(/\.$/, '')}${c ? `, en la ficha de ${nom}` : ''}. Te aviso a esa hora${supuesto}.`,
        acciones: c ? [verFicha(c)] : [],
      },
    }
  }

  // ── Estado ──
  const e = ESTADOS.find(x => x.valor === pend.estado)!
  if (pend.estado === 'cita_agendada') {
    // Cita agendada sin cita no sirve: se agenda de una vez.
    return { cita: await empezarCitaCon(c!.id) }
  }
  if (pend.estado === 'descartado' && !pend.razon) {
    const k = guardarPend(pend)
    return {
      resp: {
        texto: `¿Por qué descartas a ${nom}?`,
        acciones: RAZONES.map(r => ({ k: 'pedir' as const, etiqueta: r.label, texto: `__cmd:${k}:${c!.id}:${r.value}` })),
      },
    }
  }
  const ahora = new Date().toISOString()
  const { data: tocadas, error } = await supabase.from('clientes')
    .update({ estado: e.valor, updated_at: ahora, ...(pend.razon ? { razon_descarte: pend.razon } : {}) })
    .eq('id', c!.id).select('id, estado')
  if (error) return { resp: { texto: `No pude cambiarlo: ${error.message}` } }
  if (!tocadas?.length) return { resp: { texto: `No tienes permiso para cambiar a ${nom}.` } }
  parchearListasClientes(lista => lista.map(cl => cl.id !== c!.id ? cl : { ...cl, estado: (tocadas[0] as any).estado, updated_at: ahora }))
  if (pend.estado === 'compro' && yo.role !== 'admin') {
    return { resp: { texto: `✅ Solicitud enviada: un admin confirma el apartado de ${nom}. Mientras tanto se queda como "⏳ Apartado por confirmar".`, acciones: [verFicha(c!)] } }
  }
  const razon = pend.razon ? ` (${RAZONES.find(r => r.value === pend.razon)?.label})` : ''
  return { resp: { texto: `✅ Listo: ${nom} ahora está en "${e.label}"${razon}.`, acciones: [verFicha(c!)] } }
}

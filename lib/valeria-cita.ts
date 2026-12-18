// Valeria: agendar una cita DENTRO del chat, sin IA.
//
// Se le pueden dar todos los datos de una vez ("agenda a Juan Pérez mañana a
// las 5 en VR-2953") o ir contestando lo que pregunte, uno por uno: cliente,
// propiedad, día y hora. Al final se confirma y se guarda IGUAL que el botón
// "Agendar cita" de la ficha del cliente (guardarCitaNueva lo usan los dos).
import { supabase } from './supabase'
import { registrarAccion } from './gamification'
import { parchearListasClientes } from './queryClient'
import { extraerNombre, type RespuestaLocal } from './valeria-acciones'
import { telDe, clientePorTelefono, insertarCliente } from './valeria-clientes'

export type PropCita = {
  id: string; codigo: string | null; titulo: string | null
  direccion?: string | null; nombre_constructora: string | null
}
export type BorradorCita = {
  paso: 'cliente' | 'nuevo_nombre' | 'nuevo_tel' | 'nuevo_op' | 'propiedad' | 'dia' | 'hora' | 'confirmar'
  /** id vacío = cliente nuevo, se registra al confirmar la cita. */
  cliente?: { id: string; nombre: string }
  /** Cliente que todavía no está en el CRM: se le van pidiendo los datos. */
  nuevo?: { nombre?: string; telefono?: string; operacion?: 'venta' | 'renta' }
  /** 'reagendar': mover la cita que ya existe (citaId) en vez de crear otra. */
  modo?: 'nueva' | 'reagendar'
  citaId?: string
  /** Lo último que se buscó y no apareció (para ofrecer registrarlo). */
  buscado?: string
  propiedad?: PropCita
  dia?: Date        // a las 00:00
  hora?: { h: number; m: number }
}

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
const RE_CODIGO = /\bvr[\s-]?(\d{1,6})\b/i
const DIAS = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado']
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
// Lo que no es nombre de cliente además de lo de valeria-acciones.
const NO_NOMBRE = new Set([...MESES, 'las', 'am', 'pm', 'hrs', 'horas', 'hora', 'media', 'cuarto', 'medio', 'dia', 'proximo', 'proxima', 'siguiente'])

const hoy0 = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d }
const masDias = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x }

/** "hoy", "mañana", "pasado mañana", "el viernes", "el 20", "20 de diciembre", "20/12". */
export function leerDia(texto: string): Date | null {
  // "a las 10 de la mañana" habla de la hora, no del día.
  const t = norm(texto).replace(/\b(de|en|por) la manana\b/g, ' ')
  const base = hoy0()
  if (/\bpasado manana\b/.test(t)) return masDias(base, 2)
  if (/\bmanana\b/.test(t)) return masDias(base, 1)
  if (/\bhoy\b/.test(t)) return base
  // 20/12 o 20-12(-2026)
  let m = t.match(/\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?\b/)
  if (m) {
    const anio = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : base.getFullYear()
    let d = new Date(anio, +m[2] - 1, +m[1])
    if (!m[3] && d < base) d = new Date(anio + 1, +m[2] - 1, +m[1])
    return isNaN(d.getTime()) || d.getDate() !== +m[1] ? null : d
  }
  // 20 de diciembre
  m = t.match(/\b(\d{1,2})\s*(?:de\s+)?(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre|ene|feb|mar|abr|may|jun|jul|ago|sept|sep|set|oct|nov|dic)\b\.?(?:\s+(?:de(?:l)?\s+)?(\d{4}))?/)
  if (m) {
    const mes = MESES.findIndex(x => x.startsWith((m![2] === 'set' || m![2] === 'setiembre' ? 'sep' : m![2]).slice(0, 3)))
    let d = new Date(base.getFullYear(), mes, +m[1])
    if (d < base) d = new Date(base.getFullYear() + 1, mes, +m[1])
    return d.getDate() === +m[1] ? d : null
  }
  const dsem = DIAS.findIndex(d => new RegExp(`\\b${d}\\b`).test(t))
  if (dsem >= 0) {
    let n = (dsem - base.getDay() + 7) % 7
    if (n === 0) n = 7
    return masDias(base, n)
  }
  // "el 20" / "el dia 20"
  m = t.match(/\bel (?:dia )?(\d{1,2})\b(?!\s*(?::|am|pm|hrs|horas))/)
  if (m && +m[1] >= 1 && +m[1] <= 31) {
    let d = new Date(base.getFullYear(), base.getMonth(), +m[1])
    if (d < base) d = new Date(base.getFullYear(), base.getMonth() + 1, +m[1])
    return d
  }
  return null
}

/** "a las 5", "5pm", "17:30", "10 am", "5 de la tarde", "a las 4 y media". */
export function leerHora(texto: string, soloHora = false): { h: number; m: number } | null {
  const t = norm(texto)
  let h: number | null = null, min = 0, marcada = false, sufijo = ''
  let m = t.match(/\b(\d{1,2}):(\d{2})\s*(a\.?\s?m\.?|p\.?\s?m\.?|hrs?|horas)?/)
  if (m) { h = +m[1]; min = +m[2]; sufijo = m[3] ?? ''; marcada = !!m[3] || h > 12 }
  if (h === null) {
    m = t.match(/\b(\d{1,2})\s*(a\.?\s?m\.?|p\.?\s?m\.?|hrs?\b|horas\b)/)
    if (m) { h = +m[1]; sufijo = m[2]; marcada = true }
  }
  if (h === null) {
    m = t.match(/\b(\d{1,2}) (?:de|en|por) la (?:manana|tarde|noche)\b/)
    if (m) h = +m[1]
  }
  if (h === null) {
    m = t.match(/\ba (?:las|la) (\d{1,2})\b/)
    if (m) h = +m[1]
  }
  // Contestando "¿a qué hora?" basta el número solo: "5".
  if (h === null && soloHora) {
    m = t.trim().match(/^(\d{1,2})$/)
    if (m) h = +m[1]
  }
  if (h === null || h > 23 || min > 59) return null
  if (/\by media\b/.test(t)) min = 30
  else if (/\by cuarto\b/.test(t)) min = 15
  const pm = /^p/.test(sufijo) || /\b(p\.?\s?m\.?|de la tarde|de la noche|en la tarde|en la noche|por la tarde|por la noche)\b/.test(t)
  const am = /^a/.test(sufijo) || /\b(a\.?\s?m\.?|de la manana|en la manana|por la manana)\b/.test(t)
  if (pm && h < 12) h += 12
  else if (am && h === 12) h = 0
  // Sin a.m./p.m.: de 1 a 7 casi siempre es en la tarde (nadie enseña a las 5 a.m.).
  else if (!pm && !am && !marcada && h >= 1 && h <= 7) h += 12
  return { h, m: min }
}

function fechaDe(b: BorradorCita): Date | null {
  if (!b.dia || !b.hora) return null
  const d = new Date(b.dia); d.setHours(b.hora.h, b.hora.m, 0, 0)
  return d
}

export const fechaLegible = (d: Date) =>
  `${d.toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' })}, ${d.toLocaleTimeString('es-MX', { hour: 'numeric', minute: '2-digit' })}`

const PROPS_SELECT = 'id, codigo, titulo, direccion, nombre_constructora'

async function propPorCodigo(num: string): Promise<PropCita | null> {
  const { data } = await supabase.from('propiedades').select(PROPS_SELECT)
    .ilike('codigo', `VR-${num}`).eq('estado', 'disponible').eq('es_inventario', false).limit(1).maybeSingle()
  return (data as PropCita) ?? null
}

async function buscarProps(q: string): Promise<PropCita[]> {
  const limpio = q.replace(/[%_,()]/g, '').trim()
  if (limpio.length < 2) return []
  const { data } = await supabase.from('propiedades').select(PROPS_SELECT)
    .eq('estado', 'disponible').eq('es_inventario', false)
    .or(`codigo.ilike.%${limpio}%,titulo.ilike.%${limpio}%,direccion.ilike.%${limpio}%`)
    .limit(5)
  return (data ?? []) as PropCita[]
}

async function buscarClientes(nombre: string) {
  const palabras = nombre.split(' ').filter(w => w.length > 1).slice(0, 3)
  if (!palabras.length) return []
  let q = supabase.from('clientes').select('id, nombre').is('eliminado_at', null)
  for (const w of palabras) q = q.ilike('nombre', `%${w.replace(/[%_,()]/g, '')}%`)
  const { data } = await q.order('updated_at', { ascending: false }).limit(6)
  return (data ?? []) as { id: string; nombre: string | null }[]
}

const nombreCliente = (texto: string) =>
  extraerNombre(texto).split(' ').filter(w => !NO_NOMBRE.has(norm(w))).join(' ')

export type Paso = { borrador: BorradorCita | null; resp: RespuestaLocal; guardar?: boolean; noEntendi?: boolean }

// "para un cliente nuevo", "no lo tengo registrado"…
const RE_NUEVO = /\b((cliente|clienta|prospecto|persona) nuev[oa]|nuev[oa] (cliente|clienta|prospecto)|es nuev[oa]|no (lo |la )?tengo (registrad|en el crm)|no esta (registrad|en el crm)|sin registrar)/

/**
 * Registra el cliente nuevo de una cita, igual que el formulario de
 * "Nuevo cliente": nota en su historial, aviso a los admins y puntos.
 */
export async function crearClienteNuevo(n: NonNullable<BorradorCita['nuevo']>, userId: string): Promise<string> {
  return insertarCliente(
    { nombre: (n.nombre ?? '').trim(), telefono: n.telefono, tipo_operacion: n.operacion ?? 'venta' },
    userId, 'Cliente registrado en el CRM (desde Valeria, al agendarle cita).',
  )
}

const CANCELAR = { k: 'pedir' as const, etiqueta: '✖ Cancelar', texto: '__cita:cancelar' }

/** ¿Ya tiene una cita pendiente? Entonces se mueve, no se agenda otra. */
async function citaPendiente(clienteId: string) {
  const { data } = await supabase.from('citas_coordinacion')
    .select('id, fecha_cita, propiedades(codigo)')
    .eq('cliente_id', clienteId)
    .in('estado', ['coordinada', 'reagendada', 'en_coordinacion', 'buscando_opciones'])
    .is('confirmada_at', null)
    .order('fecha_cita', { ascending: false }).limit(1).maybeSingle()
  return data as { id: string; fecha_cita: string | null; propiedades: { codigo: string | null } | null } | null
}

/** Lee del texto lo que traiga (propiedad, día, hora) y lo junta al borrador. */
async function absorber(b: BorradorCita, texto: string) {
  const dia = leerDia(texto); if (dia) b.dia = dia
  const hora = leerHora(texto, b.paso === 'hora'); if (hora) b.hora = hora
  const cod = texto.match(RE_CODIGO)
  if (cod) {
    const p = await propPorCodigo(cod[1])
    if (p) b.propiedad = p
    return { codigoNoEncontrado: p ? null : `VR-${cod[1]}` }
  }
  return { codigoNoEncontrado: null as string | null }
}

/** Lo que ya está decidido de la cita, para que se vea en cada pregunta. */
function resumen(b: BorradorCita): string {
  const l: string[] = []
  if (b.cliente) l.push(`👤 ${b.cliente.nombre}`)
  if (b.propiedad) l.push(`🏠 ${b.propiedad.codigo}${b.propiedad.titulo ? ` — ${b.propiedad.titulo}` : ''}`)
  if (b.dia) l.push(`📅 ${b.dia.toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' })}`)
  return l.join('\n')
}

/** Pregunta lo siguiente que falta, o pide confirmar. */
async function siguiente(b: BorradorCita, aviso = ''): Promise<Paso> {
  const pre = aviso ? `${aviso}\n\n` : ''
  if (!b.cliente && b.nuevo) {
    const n = b.nuevo
    if (!n.nombre) {
      b.paso = 'nuevo_nombre'
      return { borrador: b, resp: { texto: `${pre}Va, lo registro como cliente nuevo. ¿Cómo se llama?`, acciones: [CANCELAR] } }
    }
    if (!n.telefono) {
      b.paso = 'nuevo_tel'
      return { borrador: b, resp: { texto: `${pre}¿Cuál es el teléfono de ${n.nombre}? (10 dígitos)`, acciones: [CANCELAR] } }
    }
    if (!n.operacion) {
      b.paso = 'nuevo_op'
      return {
        borrador: b,
        resp: {
          texto: `${pre}¿${n.nombre} busca comprar o rentar?`,
          acciones: [
            { k: 'pedir', etiqueta: '🏠 Comprar', texto: '__cita:op:venta' },
            { k: 'pedir', etiqueta: '🔑 Rentar', texto: '__cita:op:renta' },
            CANCELAR,
          ],
        },
      }
    }
    b.cliente = { id: '', nombre: n.nombre }
  }
  if (!b.cliente) {
    b.paso = 'cliente'
    return {
      borrador: b,
      resp: {
        texto: `${pre}¿Con qué cliente es la cita? Escríbeme su nombre. Si todavía no está en tu CRM, toca "Es cliente nuevo".`,
        acciones: [{ k: 'pedir', etiqueta: '➕ Es cliente nuevo', texto: '__cita:nuevo' }, CANCELAR],
      },
    }
  }
  if (!b.propiedad) {
    b.paso = 'propiedad'
    return { borrador: b, resp: { texto: `${pre}Cita con ${b.cliente.nombre}. ¿Qué propiedad van a ver? Escribe el código (VR-1234) o parte del nombre o la colonia.`, acciones: [CANCELAR] } }
  }
  if (!b.dia) {
    b.paso = 'dia'
    const base = hoy0()
    // Las próximas dos semanas, en botones chicos. Cualquier otra fecha se escribe.
    const dias = Array.from({ length: 14 }, (_, n) => masDias(base, n))
    return {
      borrador: b,
      resp: {
        texto: `${pre}${resumen(b)}\n\n¿Qué día? Toca uno, o escribe cualquier otra fecha (ej. "el 22", "8 de enero").`,
        acciones: [
          ...dias.map((d, i) => ({
            k: 'pedir' as const, chip: true,
            etiqueta: i === 0 ? 'Hoy' : i === 1 ? 'Mañana' : d.toLocaleDateString('es-MX', { weekday: 'short', day: 'numeric', month: 'short' }).replace(/\./g, ''),
            texto: `__cita:dia:${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`,
          })),
          ...(b.propiedad && b.modo !== 'reagendar' ? [{ k: 'pedir' as const, etiqueta: '🏠 Cambiar propiedad', texto: '__cita:cambiar_prop' }] : []),
          CANCELAR,
        ],
      },
    }
  }
  if (!b.hora) {
    b.paso = 'hora'
    // De 8:00 a.m. a 8:00 p.m. cada media hora; si es hoy, solo las que no han pasado.
    const ahora = Date.now()
    const horas: [number, number][] = []
    for (let h = 8; h <= 20; h++) for (const m of [0, 30]) if (!(h === 20 && m === 30)) horas.push([h, m])
    const libres = horas.filter(([h, m]) => { const d = new Date(b.dia!); d.setHours(h, m, 0, 0); return d.getTime() > ahora })
    return {
      borrador: b,
      resp: {
        texto: `${pre}${resumen(b)}\n\n¿A qué hora? Toca una, o escribe cualquier otra (ej. "7:15 pm", "9 am").`,
        acciones: [
          ...libres.map(([h, m]) => ({
            k: 'pedir' as const, chip: true,
            etiqueta: new Date(2000, 0, 1, h, m).toLocaleTimeString('es-MX', { hour: 'numeric', minute: '2-digit' }),
            texto: `__cita:hora:${h}:${m}`,
          })),
          { k: 'pedir' as const, etiqueta: '📅 Cambiar día', texto: '__cita:cambiar_dia' },
          CANCELAR,
        ],
      },
    }
  }
  const fecha = fechaDe(b)!
  if (fecha.getTime() < Date.now()) {
    b.hora = undefined
    if (b.dia < hoy0()) b.dia = undefined
    return siguiente(b, `Esa fecha ya pasó (${fechaLegible(fecha)}).`)
  }
  b.paso = 'confirmar'
  return {
    borrador: b,
    resp: {
      texto: `${pre}${b.modo === 'reagendar' ? '¿Muevo la cita a este día y hora?' : '¿Agendo esta cita?'}\n\n👤 ${b.cliente.nombre}${b.cliente.id ? '' : ` (cliente nuevo · ${b.nuevo?.telefono} · ${b.nuevo?.operacion === 'renta' ? 'renta' : 'compra'}; lo registro en tu CRM)`}\n🏠 ${b.propiedad.codigo}${b.propiedad.titulo ? ` — ${b.propiedad.titulo}` : ''}\n📅 ${fechaLegible(fecha)}\n\nSi algo está mal, escríbeme el cambio (ej. "a las 6").`,
      acciones: [
        { k: 'pedir', etiqueta: b.modo === 'reagendar' ? '✅ Mover la cita' : '✅ Agendar cita', texto: '__cita:ok' },
        { k: 'pedir', etiqueta: '🕐 Cambiar hora', texto: '__cita:cambiar_hora' },
        { k: 'pedir', etiqueta: '📅 Cambiar día', texto: '__cita:cambiar_dia' },
        ...(b.modo !== 'reagendar' ? [{ k: 'pedir' as const, etiqueta: '🏠 Cambiar propiedad', texto: '__cita:cambiar_prop' }] : []),
        CANCELAR,
      ],
    },
  }
}

async function ponerCliente(b: BorradorCita, c: { id: string; nombre: string | null }): Promise<Paso> {
  const pend = await citaPendiente(c.id)
  if (pend) {
    const cuando = pend.fecha_cita ? ` el ${fechaLegible(new Date(pend.fecha_cita))}` : ''
    return {
      borrador: null,
      resp: {
        texto: `${c.nombre} ya tiene una cita pendiente${pend.propiedades?.codigo ? ` para ${pend.propiedades.codigo}` : ''}${cuando}. Si quieres cambiarla, muévela desde su ficha.`,
        acciones: [{ k: 'ruta', etiqueta: '📅 Mover esa cita', ruta: `/(prospectador)/detalle-cliente?id=${c.id}&reagendar=1` }],
      },
    }
  }
  b.cliente = { id: c.id, nombre: c.nombre || 'Cliente' }
  return siguiente(b)
}

/** Empezar la cita ya con el cliente (p. ej. recién registrado en el chat). */
/**
 * "Mueve la cita de Juan al jueves a las 5": se busca su cita pendiente y se
 * piden (o se toman del texto) el día y la hora nuevos. Al confirmar, la app
 * usa confirmar_cita('reagendada'), la misma función de la ficha del cliente.
 */
export async function empezarReagenda(cliente: { id: string; nombre: string | null }, texto = ''): Promise<Paso> {
  const { data } = await supabase.from('citas_coordinacion')
    .select('id, fecha_cita, propiedad_externa, propiedades(id, codigo, titulo, nombre_constructora)')
    .eq('cliente_id', cliente.id)
    .in('estado', ['coordinada', 'reagendada', 'en_coordinacion', 'buscando_opciones'])
    .is('confirmada_at', null)
    .order('fecha_cita', { ascending: false }).limit(1).maybeSingle()
  const c = data as any
  if (!c) {
    return {
      borrador: null,
      resp: {
        texto: `${cliente.nombre} no tiene una cita pendiente que mover. ¿Le agendo una nueva?`,
        acciones: [{ k: 'pedir', etiqueta: '📅 Agendarle una cita', texto: `__citacon:${cliente.id}` }],
      },
    }
  }
  const prop: PropCita = c.propiedades
    ? { id: c.propiedades.id, codigo: c.propiedades.codigo, titulo: c.propiedades.titulo, nombre_constructora: c.propiedades.nombre_constructora }
    : { id: '', codigo: c.propiedad_externa ?? 'Sin propiedad', titulo: null, nombre_constructora: null }
  const b: BorradorCita = { paso: 'dia', modo: 'reagendar', citaId: c.id, cliente: { id: cliente.id, nombre: cliente.nombre ?? 'Cliente' }, propiedad: prop }
  const dia = leerDia(texto); if (dia) b.dia = dia
  const hora = leerHora(texto); if (hora) b.hora = hora
  const antes = c.fecha_cita ? `Ahora está para el ${fechaLegible(new Date(c.fecha_cita))}.` : ''
  return siguiente(b, antes)
}

export async function empezarCitaCon(clienteId: string, textoCita = ''): Promise<Paso> {
  const { data } = await supabase.from('clientes').select('id, nombre').eq('id', clienteId).maybeSingle()
  if (!data) return { borrador: null, resp: { texto: 'Ya no encontré a ese cliente.' } }
  // Lo que ya venía en el perfil ("VR-2526, lunes 21 de diciembre 2pm").
  const b: BorradorCita = { paso: 'cliente' }
  if (textoCita.trim()) await absorber(b, textoCita)
  return ponerCliente(b, data)
}

/** Primer mensaje: "agenda una cita con Juan mañana a las 5 en VR-2953". */
export async function empezarCita(texto: string): Promise<Paso> {
  const b: BorradorCita = { paso: 'cliente' }
  const { codigoNoEncontrado } = await absorber(b, texto)
  const aviso = codigoNoEncontrado ? `No encontré ${codigoNoEncontrado} disponible; luego te pregunto la propiedad.` : ''
  if (RE_NUEVO.test(norm(texto))) {
    b.nuevo = { nombre: nombreCliente(texto) || undefined, telefono: telDe(texto) ?? undefined }
    return siguiente(b, aviso)
  }
  const nombre = nombreCliente(texto)
  if (!nombre) return siguiente(b, aviso)
  const lista = await buscarClientes(nombre)
  if (lista.length === 1) return ponerCliente(b, lista[0])
  return elegirCliente(b, nombre, lista, aviso)
}

function elegirCliente(b: BorradorCita, nombre: string, lista: { id: string; nombre: string | null }[], aviso = ''): Paso {
  b.paso = 'cliente'
  const pre = aviso ? `${aviso}\n\n` : ''
  if (!lista.length) {
    b.buscado = nombre
    return {
      borrador: b,
      resp: {
        texto: `${pre}No encontré a "${nombre}" entre tus clientes. Escribe su nombre como está en el CRM, o regístralo como nuevo.`,
        acciones: [{ k: 'pedir', etiqueta: `➕ Registrar a ${nombre}`, texto: '__cita:nuevo' }, CANCELAR],
      },
    }
  }
  return {
    borrador: b,
    resp: {
      texto: `${pre}Encontré ${lista.length} clientes con "${nombre}". ¿Con cuál es la cita?`,
      acciones: [...lista.map(c => ({ k: 'pedir' as const, etiqueta: `👤 ${c.nombre ?? 'Sin nombre'}`, texto: `__cita:cliente:${c.id}` })),
        { k: 'pedir' as const, etiqueta: '➕ Es otro, cliente nuevo', texto: '__cita:nuevo' }, CANCELAR],
    },
  }
}

/**
 * Siguiente mensaje mientras hay una cita a medias. Regresa null cuando el
 * texto no tiene que ver con la cita: entonces se deja la cita y el mensaje
 * sigue su camino normal (otra orden o la IA).
 */
export async function seguirCita(b: BorradorCita, texto: string): Promise<Paso | null> {
  const t = norm(texto).trim()
  if (t === '__cita:cancelar' || /^(cancela|cancelar|cancelala|olvidalo|ya no|no|nada|dejalo)\b/.test(t)) {
    return { borrador: null, resp: { texto: 'Listo, no agendé nada.' } }
  }
  let m = texto.match(/^__cita:cliente:([0-9a-f-]{36})$/)
  if (m) {
    const { data } = await supabase.from('clientes').select('id, nombre').eq('id', m[1]).maybeSingle()
    if (!data) return { borrador: null, resp: { texto: 'Ya no encontré a ese cliente.' } }
    return ponerCliente(b, data)
  }
  if (t === '__cita:nuevo') { b.nuevo = { nombre: b.buscado }; b.cliente = undefined; return siguiente(b) }
  m = texto.match(/^__cita:op:(venta|renta)$/)
  if (m && b.nuevo) { b.nuevo.operacion = m[1] as 'venta' | 'renta'; return siguiente(b) }
  if (b.paso === 'nuevo_nombre') {
    const nom = texto.replace(/^\s*(se llama|es|su nombre es|nombre:?)\s+/i, '').replace(/[+\d][\d\s().-]{7,}\d/g, '').trim()
    if (nom.length < 2 || nom.split(/\s+/).length > 6) return siguiente(b, 'Escríbeme solo su nombre, por ejemplo "Juan Pérez".')
    b.nuevo = { ...b.nuevo, nombre: nom.replace(/\s+/g, ' '), telefono: b.nuevo?.telefono ?? telDe(texto) ?? undefined }
    return siguiente(b)
  }
  if (b.paso === 'nuevo_tel') {
    const tel = telDe(texto)
    if (!tel) return siguiente(b, 'Ese teléfono no me cuadra. Escríbelo con sus 10 dígitos, por ejemplo 4421234567.')
    // ¿Ya lo tiene en su CRM con ese teléfono? Entonces se usa ese cliente.
    const ya = await clientePorTelefono(tel)
    if (ya) {
      b.nuevo = undefined
      const r = await ponerCliente(b, ya)
      r.resp.texto = `Ese teléfono ya es de ${ya.nombre} en tu CRM; agendo con él.\n\n${r.resp.texto}`
      return r
    }
    b.nuevo = { ...b.nuevo, telefono: tel }
    return siguiente(b)
  }
  if (b.paso === 'nuevo_op') {
    if (/\b(compr\w*|venta|vender)\b/.test(t)) { b.nuevo = { ...b.nuevo, operacion: 'venta' }; return siguiente(b) }
    if (/\b(rent\w*|alquil\w*)\b/.test(t)) { b.nuevo = { ...b.nuevo, operacion: 'renta' }; return siguiente(b) }
  }
  if (b.paso === 'cliente' && RE_NUEVO.test(t)) { b.nuevo = { nombre: nombreCliente(texto) || b.buscado }; return siguiente(b) }
  if (t === '__cita:cambiar_hora') { b.hora = undefined; return siguiente(b) }
  if (t === '__cita:cambiar_dia') { b.dia = undefined; b.hora = undefined; return siguiente(b) }
  if (t === '__cita:cambiar_prop') { b.propiedad = undefined; return siguiente(b) }
  m = texto.match(/^__cita:dia:(\d+)-(\d+)-(\d+)$/)
  if (m) { b.dia = new Date(+m[1], +m[2] - 1, +m[3]); return siguiente(b) }
  m = texto.match(/^__cita:hora:(\d+):(\d+)$/)
  if (m) { b.hora = { h: +m[1], m: +m[2] }; return siguiente(b) }
  m = texto.match(/^__cita:prop:([0-9a-f-]{36})$/)
  if (m) {
    const { data } = await supabase.from('propiedades').select(PROPS_SELECT).eq('id', m[1]).maybeSingle()
    if (data) b.propiedad = data as PropCita
    return siguiente(b)
  }
  if (t === '__cita:ok') {
    if (!b.cliente || !b.propiedad || !fechaDe(b)) return siguiente(b)
    if (fechaDe(b)!.getTime() < Date.now()) return siguiente(b)
    return { borrador: b, resp: { texto: '' }, guardar: true }
  }

  // Texto libre: lo que traiga de día, hora o código se toma siempre.
  const antes = JSON.stringify([b.dia, b.hora, b.propiedad?.id])
  const { codigoNoEncontrado } = await absorber(b, texto)
  const cambio = JSON.stringify([b.dia, b.hora, b.propiedad?.id]) !== antes

  if (b.paso === 'cliente') {
    const nombre = nombreCliente(texto)
    if (nombre) {
      const lista = await buscarClientes(nombre)
      if (lista.length === 1) return ponerCliente(b, lista[0])
      return elegirCliente(b, nombre, lista)
    }
  }
  if (b.paso === 'propiedad' && !b.propiedad) {
    // El número solo también es código: "2953".
    const num = t.match(/^\D*(\d{2,6})\D*$/)
    if (num && !codigoNoEncontrado) {
      const p = await propPorCodigo(num[1])
      if (p) { b.propiedad = p; return siguiente(b) }
    }
    if (codigoNoEncontrado) return siguiente(b, `No encontré ${codigoNoEncontrado} entre las propiedades disponibles.`)
    if (texto.trim().split(/\s+/).length <= 6) {
      const props = await buscarProps(texto.trim())
      if (props.length === 1) { b.propiedad = props[0]; return siguiente(b) }
      if (props.length > 1) {
        return {
          borrador: b,
          resp: {
            texto: '¿Cuál de estas?',
            acciones: [...props.map(p => ({ k: 'pedir' as const, etiqueta: `🏠 ${p.codigo} — ${(p.titulo ?? p.direccion ?? '').slice(0, 40)}`, texto: `__cita:prop:${p.id}` })), CANCELAR],
          },
        }
      }
      return { borrador: b, resp: { texto: `No encontré propiedades disponibles con "${texto.trim()}". Prueba con el código (VR-1234).`, acciones: [CANCELAR] } }
    }
  }
  if (cambio || codigoNoEncontrado) {
    return siguiente(b, codigoNoEncontrado ? `No encontré ${codigoNoEncontrado} entre las propiedades disponibles.` : '')
  }
  // No entendí y parece otra cosa (una pregunta, otra orden): se suelta la cita.
  if (texto.trim().split(/\s+/).length > 6 || /\?/.test(texto)) return null
  const ayuda: Record<BorradorCita['paso'], string> = {
    cliente: 'No entendí el nombre del cliente.',
    nuevo_nombre: 'No entendí el nombre.',
    nuevo_tel: 'No entendí el teléfono.',
    nuevo_op: 'Dime si busca comprar o rentar.',
    propiedad: 'No entendí la propiedad.',
    dia: 'No entendí el día.',
    hora: 'No entendí la hora.',
    confirmar: 'No entendí el cambio.',
  }
  return { ...(await siguiente(b, ayuda[b.paso])), noEntendi: true }
}

/**
 * Guarda una cita nueva. Es lo mismo que hace el botón "Agendar cita" de la
 * ficha del cliente: el cliente pasa a "cita agendada", queda un recordatorio
 * una hora antes para confirmarla, se registra la cita para coordinación y se
 * cuentan los puntos.
 */
export async function guardarCitaNueva(args: {
  userId: string
  cliente: { id: string; nombre: string }
  propiedad: { id: string; codigo: string | null }
  fecha: Date
}): Promise<{ citaId: string | null; error?: string }> {
  const { userId, cliente, propiedad, fecha } = args
  const ahora = new Date().toISOString()
  await supabase.from('clientes').update({
    estado: 'cita_agendada',
    proximo_contacto: fecha.toISOString(),
    updated_at: ahora,
  }).eq('id', cliente.id)

  const horaStr = fecha.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })
  await supabase.from('recordatorios').insert({
    cliente_id: cliente.id,
    user_id: userId,
    titulo: `Confirmar cita con ${cliente.nombre}`,
    descripcion: `Cita para ${propiedad.codigo} a las ${horaStr}. ¿Ya la confirmaste?`,
    fecha_hora: new Date(fecha.getTime() - 60 * 60 * 1000).toISOString(),
  })

  const { data: citaCreada, error } = await supabase.from('citas_coordinacion').insert({
    cliente_id: cliente.id,
    prospectador_id: userId,
    propiedad_id: propiedad.id,
    estado: 'coordinada',
    fecha_cita: fecha.toISOString(),
  }).select('id').maybeSingle()
  if (error) return { citaId: null, error: error.message }

  registrarAccion(userId, 'agendar_cita').catch(() => {})
  parchearListasClientes(lista => lista.map(cl => cl.id !== cliente.id ? cl
    : { ...cl, estado: 'cita_agendada', proximo_contacto: fecha.toISOString(), updated_at: ahora }))
  return { citaId: citaCreada?.id ?? null }
}

export { fechaDe }

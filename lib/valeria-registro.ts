// Valeria: registrar un cliente DENTRO del chat, campo por campo, sin IA.
//
// Pide lo mismo que el formulario de "Nuevo cliente" (app/(prospectador)/
// cliente-form.tsx): nombre, teléfono y tipo de operación; para venta y
// captación zona y presupuesto (obligatorios), crédito y correo; para renta
// presupuesto y zonas (obligatorios), personas, mascotas, mudanza y póliza.
// Después nivel de interés, origen y notas. Lo opcional se puede saltar. Al
// final enseña el resumen, deja corregir cualquier campo y guarda igual que el
// formulario (lib/valeria-clientes.ts).
import type { AccionValeria, RespuestaLocal } from './valeria-acciones'
import { extraerNombre, detectarTipo } from './valeria-acciones'
import { clientePorTelefono, insertarCliente } from './valeria-clientes'
import { leerPerfil, esPerfil, telefonoMx } from './valeria-perfil'

type Datos = {
  nombre?: string; telefono?: string; tipo_operacion?: 'venta' | 'renta' | 'captacion'
  zona_busqueda?: string; presupuesto?: string; tipo_credito?: string; email?: string
  num_personas?: string; tiene_mascotas?: boolean; detalle_mascotas?: string
  fecha_mudanza?: string; problemas_poliza?: boolean
  nivel_interes?: 'alto' | 'medio' | 'bajo'; fuente_lead?: string; notas?: string
}
export type BorradorRegistro = {
  paso: string | null          // la clave del campo que se está preguntando, o 'confirmar'
  datos: Datos
  saltados: string[]           // opcionales que se saltaron (para no volver a preguntarlos)
  editando?: boolean           // corrigiendo un campo: al contestar se vuelve al resumen
  dupOk?: boolean              // ya se avisó que el teléfono existe y se quiso seguir
  luegoCita?: boolean          // "regístralo y sácale cita": al guardar sigue la cita
  cita?: string                // propiedad / día / hora que venían en el perfil, para la cita
  duplicado?: { id: string; nombre: string }  // ya existe un cliente suyo con ese teléfono
}
export type PasoRegistro = {
  borrador: BorradorRegistro | null; resp: RespuestaLocal; guardar?: boolean
  /** No se entendió la respuesta: la app puede preguntarle al clasificador. */
  noEntendi?: boolean
  /** Usar un cliente que YA existe (mismo teléfono) para la cita, en vez de registrarlo otra vez. */
  usarCliente?: { id: string; cita: string }
}

const SALTAR = '__saltar'
const CANCELAR: AccionValeria = { k: 'pedir', etiqueta: '✖ Cancelar', texto: '__reg:cancelar' }
const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim()

type Opcion = { etiqueta: string; valor: string }
type Campo = {
  clave: keyof Datos
  titulo: string
  pregunta: (d: Datos) => string
  aplica?: (d: Datos) => boolean
  opcional?: boolean
  opciones?: Opcion[]
  /** Convierte lo escrito en el valor; null = no se entendió. */
  leer?: (texto: string) => unknown
  mostrar?: (v: unknown) => string
}

const esRenta = (d: Datos) => d.tipo_operacion === 'renta'
const SI_NO: Opcion[] = [{ etiqueta: '✅ Sí', valor: 'si' }, { etiqueta: '❌ No', valor: 'no' }]
const leerSiNo = (t: string) => /^(si|sip|simon|claro|tiene|correcto)\b/.test(norm(t)) ? true : /^(no|nop|nel|ninguna?)\b/.test(norm(t)) ? false : null
const CREDITOS: Opcion[] = [
  { etiqueta: 'Contado', valor: 'contado' }, { etiqueta: 'Bancario', valor: 'bancario' },
  { etiqueta: 'Infonavit', valor: 'infonavit' }, { etiqueta: 'Fovissste', valor: 'fovisste' }, { etiqueta: 'Otro', valor: 'otro' },
]
const FUENTES: Opcion[] = [
  { etiqueta: 'Marketplace', valor: 'marketplace' }, { etiqueta: 'Tokko', valor: 'tokko' },
  { etiqueta: 'Campaña FB', valor: 'campana_fb' }, { etiqueta: 'Grupo FB', valor: 'grupo_fb' }, { etiqueta: 'Otro', valor: 'otro' },
]
const OPERACIONES: Opcion[] = [
  { etiqueta: '🏠 Venta', valor: 'venta' }, { etiqueta: '🔑 Renta', valor: 'renta' }, { etiqueta: '🔍 Captación', valor: 'captacion' },
]
const INTERES: Opcion[] = [
  { etiqueta: '🔥 Alto', valor: 'alto' }, { etiqueta: '🌡️ Medio', valor: 'medio' }, { etiqueta: '❄️ Bajo', valor: 'bajo' },
]
// Escrito a mano: "infonavit", "por banco", "de contado"…
const porOpcion = (ops: Opcion[], extra: Record<string, RegExp> = {}) => (t: string) => {
  const n = norm(t)
  for (const o of ops) if (extra[o.valor]?.test(n) || n.includes(norm(o.etiqueta).replace(/[^a-z ]/g, '').trim())) return o.valor
  return null
}
const texto = (min = 2) => (t: string) => (t.trim().length >= min ? t.trim() : null)
const etiquetaDe = (ops: Opcion[]) => (v: unknown) => ops.find(o => o.valor === v)?.etiqueta.replace(/^\S+\s(?=\S)/, '') ?? String(v)

const CAMPOS: Campo[] = [
  { clave: 'nombre', titulo: 'Nombre', pregunta: () => '¿Cómo se llama el cliente?',
    leer: t => { const n = t.replace(/^\s*(se llama|es|su nombre es|nombre:?)\s+/i, '').replace(/[+\d][\d\s().-]{7,}\d/g, '').trim(); return n.length >= 2 && n.split(/\s+/).length <= 6 && /^[a-záéíóúüñ.' ]+$/i.test(n) && !/\b(quiero|agend\w*|cita|registr\w*|cliente|para el|otra|otro|necesito|puedes|ayuda)\b/i.test(n) ? n.replace(/\s+/g, ' ') : null } },
  { clave: 'telefono', titulo: 'Teléfono', pregunta: d => `¿Cuál es el teléfono de ${d.nombre}? (10 dígitos)`, leer: t => telefonoMx(t).tel },
  { clave: 'tipo_operacion', titulo: 'Operación', pregunta: d => `¿${d.nombre} busca comprar, rentar, o es captación (tiene una propiedad para vender o rentar)?`,
    opciones: OPERACIONES, mostrar: etiquetaDe(OPERACIONES),
    leer: porOpcion(OPERACIONES, { venta: /\b(compr\w*|venta)\b/, renta: /\b(rent\w*|alquil\w*)\b/, captacion: /\b(captac\w*|vend\w*|propietari\w*|dueñ\w*|duen\w*)\b/ }) },
  // Venta y captación
  { clave: 'zona_busqueda', titulo: 'Zona de interés', aplica: d => !esRenta(d), pregunta: () => '¿Qué zona o colonias le interesan?', leer: texto() },
  { clave: 'presupuesto', titulo: 'Presupuesto', aplica: d => !esRenta(d), pregunta: () => '¿Cuál es su presupuesto? (ej. "$1,500,000" o "hasta 800 mil")', leer: texto(1) },
  { clave: 'tipo_credito', titulo: 'Crédito', aplica: d => !esRenta(d), opcional: true, opciones: CREDITOS, mostrar: etiquetaDe(CREDITOS),
    pregunta: () => '¿Cómo va a pagar?', leer: porOpcion(CREDITOS, { contado: /\b(contado|efectivo|cash)\b/, bancario: /\b(banc\w*|hipotec\w*)\b/, fovisste: /\bfoviss?s?te\b/ }) },
  { clave: 'email', titulo: 'Correo', aplica: d => !esRenta(d), opcional: true, pregunta: () => '¿Tiene correo?',
    leer: t => (/^\S+@\S+\.\S+$/.test(t.trim()) ? t.trim().toLowerCase() : null) },
  // Renta
  { clave: 'presupuesto', titulo: 'Presupuesto máximo', aplica: esRenta, pregunta: () => '¿Cuánto puede pagar de renta al mes? (ej. "$8,000")', leer: texto(1) },
  { clave: 'zona_busqueda', titulo: 'Zonas de interés', aplica: esRenta, pregunta: () => '¿En qué zonas o colonias busca?', leer: texto() },
  { clave: 'num_personas', titulo: 'Personas', aplica: esRenta, opcional: true, pregunta: () => '¿Cuántas personas vivirían ahí? (ej. "2 adultos, 1 niño")', leer: texto(1) },
  { clave: 'tiene_mascotas', titulo: 'Mascotas', aplica: esRenta, opcional: true, opciones: SI_NO, pregunta: () => '¿Tiene mascotas?',
    leer: leerSiNo, mostrar: v => (v ? 'Sí' : 'No') },
  { clave: 'detalle_mascotas', titulo: 'Detalle de mascotas', aplica: d => esRenta(d) && d.tiene_mascotas === true, opcional: true,
    pregunta: () => '¿Qué mascotas? (ej. "1 perro mediano")', leer: texto() },
  { clave: 'fecha_mudanza', titulo: 'Mudanza', aplica: esRenta, opcional: true, pregunta: () => '¿Cuándo piensa mudarse? (ej. "en 2 meses")', leer: texto() },
  { clave: 'problemas_poliza', titulo: 'Problemas con la póliza', aplica: esRenta, opcional: true, opciones: SI_NO,
    pregunta: () => '¿Tiene problemas con los requisitos de la póliza?', leer: leerSiNo, mostrar: v => (v ? 'Sí' : 'No') },
  // Todos
  { clave: 'nivel_interes', titulo: 'Interés', opcional: true, opciones: INTERES, mostrar: etiquetaDe(INTERES), pregunta: () => '¿Qué tanto interés tiene?',
    leer: porOpcion(INTERES, { alto: /\b(alto|mucho|caliente)\b/, medio: /\b(medio|regular|tibio)\b/, bajo: /\b(bajo|poco|frio)\b/ }) },
  { clave: 'fuente_lead', titulo: 'Origen', opcional: true, opciones: FUENTES, mostrar: etiquetaDe(FUENTES), pregunta: () => '¿De dónde llegó?',
    leer: porOpcion(FUENTES, { marketplace: /\bmarket\w*\b/, campana_fb: /\b(campana|anuncio)\b/, grupo_fb: /\bgrupo\b/ }) },
  { clave: 'notas', titulo: 'Notas', opcional: true, pregunta: () => '¿Alguna nota sobre el cliente?', leer: texto(1) },
]

const camposQueAplican = (d: Datos) => CAMPOS.filter(c => !c.aplica || c.aplica(d))
const campo = (b: BorradorRegistro) => camposQueAplican(b.datos).find(c => c.clave === b.paso)
const valorMostrado = (c: Campo, v: unknown) => (c.mostrar ? c.mostrar(v) : String(v))

/** Pregunta el siguiente campo que falta, o enseña el resumen. */
function siguiente(b: BorradorRegistro, aviso = ''): PasoRegistro {
  const pre = aviso ? `${aviso}\n\n` : ''
  b.editando = false
  const falta = camposQueAplican(b.datos).find(c => b.datos[c.clave] === undefined && !b.saltados.includes(c.clave))
  if (falta) return preguntar(b, falta, pre)
  b.paso = 'confirmar'
  const lineas = camposQueAplican(b.datos)
    .filter(c => b.datos[c.clave] !== undefined)
    .map(c => `• ${c.titulo}: ${valorMostrado(c, b.datos[c.clave])}`)
  return {
    borrador: b,
    resp: {
      texto: `${pre}¿Lo registro así?\n\n${lineas.join('\n')}`,
      acciones: [
        { k: 'pedir', etiqueta: '✅ Registrar cliente', texto: '__reg:ok' },
        { k: 'pedir', etiqueta: '✏️ Corregir algo', texto: '__reg:corregir' },
        CANCELAR,
      ],
    },
  }
}

function preguntar(b: BorradorRegistro, c: Campo, pre = ''): PasoRegistro {
  b.paso = c.clave
  const acciones: AccionValeria[] = [
    ...(c.opciones ?? []).map(o => ({ k: 'pedir' as const, etiqueta: o.etiqueta, texto: `__reg:v:${o.valor}` })),
    ...(c.opcional ? [{ k: 'pedir' as const, etiqueta: '⏭ Saltar', texto: `__reg:v:${SALTAR}` }] : []),
    CANCELAR,
  ]
  const opc = c.opcional ? ' (opcional)' : ''
  return { borrador: b, resp: { texto: `${pre}${c.pregunta(b.datos)}${opc}`, acciones } }
}

/** "Registrar aquí en el chat": arranca con lo que ya venía en el mensaje. */
export async function empezarRegistro(nombre?: string, telefono?: string, luegoCita = false, perfilTexto = ''): Promise<PasoRegistro> {
  const b: BorradorRegistro = { paso: null, datos: {}, saltados: [], luegoCita }
  // Si el pedido ya traía el perfil ("registra y agenda: Juan Pérez / 442… / VR-2526…").
  if (perfilTexto && esPerfil(perfilTexto)) return aplicarPerfil(b, perfilTexto, luegoCita ? 'Va: primero lo registro y luego seguimos con la cita.' : '')
  if (luegoCita) {
    if (nombre) b.datos.nombre = nombre
    if (telefono) b.datos.telefono = telefono
    return siguiente(b, 'Va: primero lo registro y en cuanto quede, seguimos con la cita. Te pregunto los datos uno por uno; lo que diga "opcional" lo puedes saltar.')
  }
  if (nombre) b.datos.nombre = nombre
  if (telefono) b.datos.telefono = telefono
  return siguiente(b, nombre || telefono
    ? `Va, registro a ${[nombre, telefono].filter(Boolean).join(' · ')}. Te pregunto lo demás; lo que diga "opcional" lo puedes saltar.`
    : 'Va, te pregunto los datos uno por uno; lo que diga "opcional" lo puedes saltar.')
}

/** Lo que el texto trae para registrar: "registra a Juan Pérez 4421234567". */
export function datosDelPedido(textoPedido: string) {
  return { nombre: extraerNombre(textoPedido) || undefined, telefono: telefonoMx(textoPedido).tel ?? undefined }
}

/**
 * Siguiente mensaje mientras hay un registro a medias. Regresa null si el
 * mensaje claramente es otra cosa (una pregunta): se deja el registro.
 */
export async function seguirRegistro(b: BorradorRegistro, entrada: string): Promise<PasoRegistro | null> {
  const t = norm(entrada)
  if (t === '__reg:cancelar' || /^(cancela|cancelar|cancelalo|olvidalo|ya no|dejalo)\b/.test(t)) {
    return { borrador: null, resp: { texto: 'Listo, no registré a nadie.' } }
  }
  if (t === '__reg:ok') {
    if (b.paso !== 'confirmar') return siguiente(b)
    return { borrador: b, resp: { texto: '' }, guardar: true }
  }
  if (t === '__reg:corregir') {
    const hechos = camposQueAplican(b.datos).filter(c => b.datos[c.clave] !== undefined || b.saltados.includes(c.clave))
    return {
      borrador: b,
      resp: {
        texto: '¿Qué quieres corregir?',
        acciones: [...hechos.map(c => ({ k: 'pedir' as const, etiqueta: `✏️ ${c.titulo}`, texto: `__reg:re:${c.clave}` })), CANCELAR],
      },
    }
  }
  const re = entrada.match(/^__reg:re:(\w+)$/)
  if (re) {
    const c = camposQueAplican(b.datos).find(x => x.clave === re[1])
    if (!c) return siguiente(b)
    b.saltados = b.saltados.filter(x => x !== c.clave)
    const r = preguntar(b, c)
    b.editando = true
    return r
  }
  if (t === '__reg:seguir') { b.dupOk = true; b.duplicado = undefined; return siguiente(b) }
  if (t === '__reg:usar' && b.duplicado) {
    return { borrador: null, resp: { texto: '' }, usarCliente: { id: b.duplicado.id, cita: b.cita ?? '' } }
  }

  // A media captura pidió OTRA cosa ("quiero agendar otra cita para él"): no es
  // la respuesta al campo. Si ya se encontró al cliente, la cita es con él; si
  // no, se deja el registro y el mensaje sigue su camino normal.
  if (!entrada.startsWith('__') && b.paso !== 'notas') {
    const tipo = detectarTipo(t)
    if (tipo === 'agendar' && b.duplicado) {
      return { borrador: null, resp: { texto: '' }, usarCliente: { id: b.duplicado.id, cita: [b.cita, entrada].filter(Boolean).join(' ') } }
    }
    if (tipo && !(tipo === 'registrar' && b.paso === 'confirmar')) return null
  }

  // Mandó varios datos de una vez (el perfil completo, o parte): se toma todo.
  if (!entrada.startsWith('__') && esPerfil(entrada)) return aplicarPerfil(b, entrada)

  const c = campo(b)
  if (!c) return siguiente(b)
  // "Mario 4421112233" contestando el nombre: se toman los dos.
  if (c.clave === 'nombre' && !entrada.startsWith('__') && telefonoMx(entrada).tel && !b.datos.telefono) {
    b.datos.telefono = telefonoMx(entrada).tel!
  }

  // Botón (opción o saltar) o texto escrito.
  const boton = entrada.match(/^__reg:v:(.+)$/)
  let valor: unknown
  if (boton) {
    if (boton[1] === SALTAR) {
      if (!c.opcional) return preguntar(b, c, 'Ese dato sí hace falta.\n\n')
      b.saltados.push(c.clave)
      delete b.datos[c.clave]
      return b.editando ? siguienteTrasEditar(b) : siguiente(b)
    }
    valor = c.opciones === SI_NO ? boton[1] === 'si' : boton[1]
  } else {
    if (c.opcional && /^(saltar|salta|siguiente|no se|nose|ninguno|ninguna|no tiene|n\/a|na|-)$/.test(t)) {
      b.saltados.push(c.clave)
      return b.editando ? siguienteTrasEditar(b) : siguiente(b)
    }
    valor = c.leer ? c.leer(entrada) : entrada.trim()
    if (valor === null || valor === undefined || valor === '') {
      // Una pregunta a media captura (y no es un campo de texto libre): se suelta.
      if (/\?\s*$/.test(entrada) && !['notas', 'zona_busqueda', 'nombre'].includes(c.clave)) return null
      const pista = c.opciones ? ' Toca una opción.' : c.clave === 'telefono' ? ' Escríbelo con sus 10 dígitos, por ejemplo 4421234567.' : ''
      return { ...preguntar(b, c, `No entendí.${pista}\n\n`), noEntendi: true }
    }
  }

  ;(b.datos as Record<string, unknown>)[c.clave] = valor
  // Si dijo que no tiene mascotas, no se pregunta el detalle.
  if (c.clave === 'tiene_mascotas' && valor === false) delete b.datos.detalle_mascotas
  // Cambió el tipo de operación: los campos de la otra se vuelven a preguntar.
  if (c.clave === 'tipo_operacion' && b.editando) {
    for (const k of ['zona_busqueda', 'presupuesto', 'tipo_credito', 'email', 'num_personas', 'tiene_mascotas', 'detalle_mascotas', 'fecha_mudanza', 'problemas_poliza'] as (keyof Datos)[]) delete b.datos[k]
    b.saltados = []
    return siguiente(b)
  }

  // ¿Ese teléfono ya es de un cliente suyo?
  if (c.clave === 'telefono' && !b.dupOk) {
    const ya = await clientePorTelefono(valor as string)
    if (ya) return avisoDuplicado(b, ya)
  }
  return b.editando ? siguienteTrasEditar(b) : siguiente(b)
}

const siguienteTrasEditar = (b: BorradorRegistro) => siguiente(b)

/**
 * Ese teléfono ya es de un cliente suyo. Lo normal es que sea la misma persona:
 * se ofrece primero sacarle la cita a ESE cliente (con lo que ya venía).
 */
function avisoDuplicado(b: BorradorRegistro, ya: { id: string; nombre: string | null }, pre = ''): PasoRegistro {
  const nom = ya.nombre ?? 'ese cliente'
  b.duplicado = { id: ya.id, nombre: nom }
  const quiereCita = b.luegoCita || !!b.cita
  return {
    borrador: b,
    resp: {
      texto: `${pre ? `${pre}\n\n` : ''}Ojo: ya tienes a ${nom} con ese teléfono en tu CRM.${quiereCita ? ' ¿Le saco la cita a ese mismo cliente?' : ''}`,
      acciones: [
        ...(quiereCita ? [{ k: 'pedir' as const, etiqueta: `📅 Sacarle la cita a ${nom} (el que ya tienes)`, texto: '__reg:usar' }] : []),
        { k: 'ruta', etiqueta: `👤 Ver a ${nom}`, ruta: `/(prospectador)/detalle-cliente?id=${ya.id}` },
        { k: 'pedir', etiqueta: '➡️ Registrarlo de todos modos (otro cliente)', texto: '__reg:seguir' },
        CANCELAR,
      ],
    },
  }
}

const TITULO: Record<string, string> = {
  nombre: 'nombre', telefono: 'teléfono', tipo_operacion: 'operación', zona_busqueda: 'zona', presupuesto: 'presupuesto',
  tipo_credito: 'crédito', email: 'correo', num_personas: 'personas', tiene_mascotas: 'mascotas', detalle_mascotas: 'mascotas',
  fecha_mudanza: 'mudanza', problemas_poliza: 'póliza', nivel_interes: 'interés', fuente_lead: 'origen', notas: 'notas',
}

/** Toma todo lo que trae un perfil y pregunta solo lo que falte. */
async function aplicarPerfil(b: BorradorRegistro, entrada: string, intro = ''): Promise<PasoRegistro> {
  const p = leerPerfil(entrada)
  const tomados: string[] = []
  for (const [k, v] of Object.entries(p.datos) as [keyof Datos, unknown][]) {
    if (v === undefined) continue
    if (k === 'notas' && b.datos.notas) b.datos.notas = `${b.datos.notas} · ${v}`
    else (b.datos as Record<string, unknown>)[k] = v
    b.saltados = b.saltados.filter(x => x !== k)
    const t = k === 'notas' ? `notas (${String(v)})` : TITULO[k] ?? k
    if (!tomados.includes(t)) tomados.push(t)
  }
  if (p.cita) { b.cita = [b.cita, p.cita].filter(Boolean).join(' '); tomados.push(`la cita (${p.cita})`) }
  const partes = [
    intro,
    tomados.length ? `Tomé ${tomados.join(', ')}.` : '',
    p.cita && !b.luegoCita ? 'Lo de la cita lo usamos al terminar de registrarlo.' : '',
    ...p.avisos,
  ].filter(Boolean)
  if (p.cita) b.luegoCita = true
  // ¿Ese teléfono ya es de un cliente suyo?
  if (p.datos.telefono && !b.dupOk) {
    const ya = await clientePorTelefono(p.datos.telefono)
    if (ya) return avisoDuplicado(b, ya, partes.join(' '))
  }
  return siguiente(b, partes.join(' '))
}

/** Guarda al cliente. Regresa su id. */
export async function guardarRegistro(b: BorradorRegistro, userId: string): Promise<string> {
  const d = b.datos
  const renta = d.tipo_operacion === 'renta'
  const payload: Record<string, unknown> = {
    nombre: (d.nombre ?? '').trim(),
    telefono: d.telefono,
    tipo_operacion: d.tipo_operacion ?? 'venta',
    fuente_lead: d.fuente_lead ?? 'otro',
    estado: 'por_perfilar',
    nivel_interes: d.nivel_interes ?? null,
    notas: d.notas ?? null,
    presupuesto: d.presupuesto ?? null,
    zona_busqueda: d.zona_busqueda ?? null,
    email: !renta ? d.email ?? null : null,
    tipo_credito: !renta ? d.tipo_credito ?? null : null,
    num_personas: renta ? d.num_personas ?? null : null,
    tiene_mascotas: renta ? d.tiene_mascotas ?? null : null,
    detalle_mascotas: renta && d.tiene_mascotas ? d.detalle_mascotas ?? null : null,
    fecha_mudanza: renta ? d.fecha_mudanza ?? null : null,
    problemas_poliza: renta ? d.problemas_poliza ?? null : null,
  }
  return insertarCliente(payload, userId, 'Cliente registrado en el CRM (desde Valeria).')
}

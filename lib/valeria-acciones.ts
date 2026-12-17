// Valeria: pedidos que se resuelven DENTRO de la app, sin IA (0 tokens).
//
// "Mándame las fotos de VR-3021", "el PDF de VR-3021 en inglés", "registra a
// Juan Pérez 4421234567", "agenda una cita con Juan", "haz una colección para
// Juan", "mensaje de seguimiento a Juan", "borra al cliente Juan"…
//
// Se reconoce con reglas (palabras clave + código VR + nombre del cliente) y se
// contesta con botones que hacen lo mismo que los botones de la app: abren la
// propiedad y bajan las fotos o generan el PDF, abren la agenda del cliente,
// etc. Nada se salta reglas: las fotos siguen el mismo lote, borrar pide
// confirmación y usa la misma función de la base (papelera), y la base solo
// deja ver/tocar los clientes que a cada quien le tocan.
//
// Si el texto no es claramente uno de estos pedidos, regresa null y la
// pregunta sigue a la IA como siempre.
import { supabase } from './supabase'

export type AccionValeria =
  | { k: 'ruta'; etiqueta: string; ruta: string }
  // Se hace AHÍ MISMO en el chat (lib/ficha-acciones.ts), sin abrir la propiedad.
  | { k: 'ficha'; etiqueta: string; propiedadId: string; codigo: string; que: 'fotos' | 'pdf' | 'pdf_en' }
  | { k: 'whatsapp'; etiqueta: string; telefono: string; texto: string; clienteId: string }
  | { k: 'borrar'; etiqueta: string; clienteId: string; nombre: string }
  | { k: 'pedir'; etiqueta: string; texto: string }   // vuelve a preguntar (p. ej. al elegir cliente)
  | { k: 'enlace'; etiqueta: string; url: string }     // WhatsApp a Valera para coordinar la cita
  | { k: 'grupo'; etiqueta: string; clave: string }    // vuelve a abrir el mensaje del grupo de citas

export type RespuestaLocal = { texto: string; acciones?: AccionValeria[] }

type Tipo = 'fotos' | 'pdf' | 'registrar' | 'agendar' | 'coleccion' | 'seguimiento' | 'borrar'

// minúsculas y sin acentos
const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')

const RE_CODIGO = /\bvr[\s-]?(\d{1,6})\b/i
// "pdf del 2953": el número solo, sin VR (así lo escriben en la práctica).
const RE_NUMERO = /\b(\d{2,5})\b/

export function detectarTipo(t: string): Tipo | null {
  // Preguntas de "cómo se hace" van a la guía (IA), no son una orden.
  // (Excepto si trae un código VR y pide fotos/PDF: "¿qué fotos tiene VR-3021?".)
  const corto = t.trim().split(/\s+/).length <= 4
  const hayCodigo = RE_CODIGO.test(t) || RE_NUMERO.test(t)
  const pideArchivo = hayCodigo && /\b(pdf|ficha|fotos?|imagenes?)\b/.test(t)
  if (/^\s*[¿]?\s*(como|que|por ?que|para que|donde|cuando|cual|cuantas?|cuantos?)\b/.test(t) && !pideArchivo) return null
  const quiere = /\b(pasa|pasame|manda|mandame|mandale|envia|enviame|dame|quiero|necesito|ocupo|descarga|descargar|baja|bajar|genera|generar|saca|sacar|comparte|compartir|hazme|haz|crea|crear|puedes|podrias|me das|me pasas|me mandas)\b/.test(t)
  if (/\b(borra|borrar|borralo|elimina|eliminar|eliminalo|quita|quitar|manda a la papelera)\b/.test(t) && /\b(client[ea]s?|a |al )/.test(t + ' ')) return 'borrar'
  // "Fotos" sola o "pdf del 2953" también cuentan.
  if (/\b(pdf|ficha)\b/.test(t) && (quiere || hayCodigo || corto)) return 'pdf'
  if (/\b(fotos?|imagenes?|fotografias?)\b/.test(t) && (quiere || hayCodigo || corto)) return 'fotos'
  if (/\b(registra|registrar|registrame|agrega|agregar|anota|anotar|da de alta|dar de alta|alta de|nuevo cliente|nueva clienta|crea un cliente|crear cliente)\b/.test(t)) return 'registrar'
  if (/\b(agenda|agendar|agendale|agendame|programa|programar)\b/.test(t) && /\b(cita|visita|recorrido|con|a|al)\b/.test(t)) return 'agendar'
  if (/^\s*(una |nueva )?(cita|visita|recorrido) (con|para|a)\b/.test(t)) return 'agendar'
  if (/\bcoleccion(es)?\b/.test(t) && (quiere || /\b(nueva|para)\b/.test(t))) return 'coleccion'
  if (/\bseguimiento\b/.test(t) || (/\bmensaje\b/.test(t) && /\b(a|al|para)\b/.test(t) && quiere)) return 'seguimiento'
  return null
}

// Palabras que NO son parte del nombre del cliente.
const RELLENO = new Set(`
  a al el la los las lo le les un una unos unas de del con para por en y o que mi mis su sus tu tus me te se
  cliente clienta clientes favor porfa porfavor plis please hola oye valeria valera ia
  borra borrar borralo elimina eliminar eliminalo quita quitar papelera manda mandame mandale envia enviame
  enviale pasa pasame dame quiero necesito ocupo puedes podrias hazme haz crea crear genera generar saca
  registra registrar registrame agrega agregar anota anotar alta dar da nuevo nueva nuevos
  agenda agendar agendale agendame programa programar cita citas visita recorrido
  coleccion colecciones mensaje mensajes seguimiento whatsapp whats wa
  hoy manana pasado semana lunes martes miercoles jueves viernes sabado domingo tarde noche
  fotos foto imagenes pdf ficha ingles english propiedad casa
  este esta ese esa numero telefono tel cel celular se llama llamado llamada nombre
`.split(/\s+/).filter(Boolean))

/** "Agenda una cita con Juan…": eso lo lleva valeria-cita.ts, paso a paso. */
export const esAgendar = (texto: string) => detectarTipo(norm(texto)) === 'agendar'

export function extraerNombre(textoOriginal: string): string {
  return textoOriginal
    .replace(RE_CODIGO, ' ')
    .replace(/[+\d][\d\s().-]{7,}\d/g, ' ')          // teléfonos
    .split(/[\s,.;:!?¿¡"“”()]+/)
    .filter(w => w.length > 1 && /^[a-záéíóúüñ]+$/i.test(w) && !RELLENO.has(norm(w)))
    .slice(0, 4)
    .join(' ')
}

export function extraerTelefono(texto: string): string | null {
  const m = texto.match(/[+\d][\d\s().-]{8,}\d/)
  if (!m) return null
  const d = m[0].replace(/\D/g, '')
  return d.length >= 10 ? d : null
}

type Cli = { id: string; nombre: string | null; telefono: string | null }

async function buscarClientes(nombre: string): Promise<Cli[]> {
  const palabras = nombre.split(' ').filter(w => w.length > 1).slice(0, 3)
  if (!palabras.length) return []
  let q = supabase.from('clientes').select('id, nombre, telefono').is('eliminado_at', null)
  for (const w of palabras) q = q.ilike('nombre', `%${w.replace(/[%_,()]/g, '')}%`)
  const { data } = await q.order('updated_at', { ascending: false }).limit(6)
  return (data ?? []) as Cli[]
}

const primerNombre = (n: string | null) => (n ?? '').trim().split(/\s+/)[0] || ''

function waTel(tel: string | null): string | null {
  if (!tel) return null
  let p = tel.replace(/\D/g, '')
  if (p.startsWith('5252')) p = p.slice(2)
  if (p.startsWith('521') && p.length === 13) p = '52' + p.slice(3)
  if (p.length === 10) p = '52' + p
  return p.length >= 12 ? p : null
}

function accionesCliente(tipo: Tipo, c: Cli): AccionValeria[] {
  const id = c.id, nom = c.nombre || 'Cliente'
  switch (tipo) {
    case 'agendar':
      return [{ k: 'ruta', etiqueta: `📅 Agendar cita con ${nom}`, ruta: `/(prospectador)/detalle-cliente?id=${id}&agendar=1` }]
    case 'coleccion':
      return [{ k: 'ruta', etiqueta: `📁 Crear colección para ${nom}`,
        ruta: `/(prospectador)/colecciones?nuevoCliente=${id}&nuevoClienteNombre=${encodeURIComponent(nom)}` }]
    case 'borrar':
      return [{ k: 'borrar', etiqueta: `🗑 Borrar a ${nom}`, clienteId: id, nombre: nom }]
    case 'seguimiento': {
      const tel = waTel(c.telefono)
      const pn = primerNombre(c.nombre)
      if (!tel) return [{ k: 'ruta', etiqueta: `👤 Abrir a ${nom} (no tiene teléfono)`, ruta: `/(prospectador)/detalle-cliente?id=${id}` }]
      const plantillas = [
        ['💬 Seguimiento', `Hola ${pn}, ¿cómo estás? Te escribo para dar seguimiento a tu búsqueda de propiedad. ¿Sigues interesado(a)? Quedo a tus órdenes para lo que necesites.`],
        ['🏠 Después de la visita', `Hola ${pn}, ¿qué te pareció la propiedad que visitamos? Quedo a tus órdenes para cualquier duda.`],
        ['📅 Retomar la cita', `Hola ${pn}, para recordarte que tenemos pendiente ver la propiedad, ¿te queda bien entre semana o fin de semana?`],
        ['✨ Nueva opción', `Hola ${pn}, encontré una propiedad que puede interesarte. ¿Tienes unos minutos para que te cuente los detalles?`],
      ]
      return plantillas.map(([e, t]) => ({ k: 'whatsapp' as const, etiqueta: e, telefono: tel, texto: t, clienteId: id }))
    }
    default:
      return []
  }
}

const VERBO: Record<string, string> = {
  agendar: 'agendarle la cita', coleccion: 'hacerle la colección', borrar: 'borrarlo', seguimiento: 'mandarle el mensaje',
}

/**
 * Intenta resolver el pedido sin IA. `historial` sirve para recordar el
 * último código VR mencionado ("ahora el PDF").
 */
export async function resolverLocal(texto: string, historial: string[] = []): Promise<RespuestaLocal | null> {
  const t = norm(texto)
  const tipo = detectarTipo(t)
  if (!tipo) return null

  // ── Propiedades: fotos / PDF ──
  if (tipo === 'fotos' || tipo === 'pdf') {
    let m = texto.match(RE_CODIGO) ?? texto.match(RE_NUMERO)
    // "Fotos" sola: la última propiedad de la que se habló.
    if (!m) for (const h of [...historial].reverse()) { m = h.match(RE_CODIGO); if (m) break }
    if (!m) return { texto: `¿De qué propiedad? Escríbeme su código, por ejemplo: "${tipo === 'pdf' ? 'PDF de VR-1234' : 'fotos de VR-1234'}".` }
    const codigo = `VR-${m[1]}`
    const { data: p } = await supabase.from('propiedades').select('id, codigo, titulo').ilike('codigo', codigo).limit(1).maybeSingle()
    if (!p) return { texto: `No encontré la propiedad ${codigo}. Revisa el código.` }
    const titulo = p.titulo ? ` — ${p.titulo}` : ''
    if (tipo === 'fotos') {
      return {
        texto: `Listo, ${p.codigo}${titulo}. Toca el botón y te bajo las fotos.`,
        acciones: [{ k: 'ficha', etiqueta: '📸 Descargar fotos', propiedadId: p.id, codigo: p.codigo, que: 'fotos' }],
      }
    }
    const ingles = /\b(ingles|english)\b/.test(t)
    return {
      texto: `Listo, ${p.codigo}${titulo}. Toca el botón y te genero la ficha en PDF${ingles ? ' en inglés' : ''}.`,
      acciones: [
        { k: 'ficha', etiqueta: `📄 PDF${ingles ? ' en inglés' : ''}`, propiedadId: p.id, codigo: p.codigo, que: ingles ? 'pdf_en' : 'pdf' },
        ...(ingles ? [] : [{ k: 'ficha' as const, etiqueta: '🇬🇧 En inglés', propiedadId: p.id, codigo: p.codigo, que: 'pdf_en' as const }]),
      ],
    }
  }

  // ── Registrar cliente ──
  if (tipo === 'registrar') {
    const nombre = extraerNombre(texto)
    const tel = extraerTelefono(texto)
    const qs = [nombre && `nombre=${encodeURIComponent(nombre)}`, tel && `telefono=${tel}`].filter(Boolean).join('&')
    return {
      texto: nombre || tel
        ? `Te abro el registro ya con ${[nombre, tel].filter(Boolean).join(' y ')}. Completa lo que falte y guarda.`
        : 'Te abro el registro de cliente nuevo.',
      acciones: [{ k: 'ruta', etiqueta: '👤 Registrar cliente', ruta: `/(prospectador)/cliente-form${qs ? `?${qs}` : ''}` }],
    }
  }

  // ── Acciones sobre un cliente ──
  const nombre = extraerNombre(texto)
  if (!nombre) {
    if (tipo === 'coleccion') {
      return { texto: 'Te abro tus colecciones para crear una nueva.', acciones: [{ k: 'ruta', etiqueta: '📁 Nueva colección', ruta: '/(prospectador)/colecciones' }] }
    }
    return { texto: `¿Con qué cliente? Dime su nombre, por ejemplo: "${tipo === 'agendar' ? 'agenda una cita con Juan Pérez' : tipo === 'borrar' ? 'borra al cliente Juan Pérez' : 'mensaje de seguimiento a Juan Pérez'}".` }
  }
  const lista = await buscarClientes(nombre)
  if (lista.length === 0) return { texto: `No encontré a "${nombre}" entre tus clientes. Revisa cómo está escrito.` }
  if (lista.length === 1) {
    const c = lista[0]
    const textoTipo: Record<string, string> = {
      agendar: `Te abro a ${c.nombre} para agendar la cita.`,
      coleccion: `Te abro la colección nueva para ${c.nombre}; luego le agregas las propiedades.`,
      borrar: `¿Seguro que quieres borrar a ${c.nombre}? Se va a la papelera.`,
      seguimiento: c.telefono ? `Escoge el mensaje para ${c.nombre} y se abre WhatsApp con su chat.` : `${c.nombre} no tiene teléfono registrado.`,
    }
    return { texto: textoTipo[tipo] ?? '', acciones: accionesCliente(tipo, c) }
  }
  return {
    texto: `Encontré ${lista.length} clientes con "${nombre}". ¿A cuál quieres ${VERBO[tipo] ?? 'usar'}?`,
    acciones: lista.flatMap(c => {
      if (tipo === 'seguimiento') return [{ k: 'pedir' as const, etiqueta: `👤 ${c.nombre ?? 'Sin nombre'}`, texto: `__cliente:${c.id}:seguimiento` }]
      return accionesCliente(tipo, c)
    }),
  }
}

/** Segundo paso cuando hubo varios clientes con el mismo nombre (seguimiento). */
export async function resolverClienteElegido(clave: string): Promise<RespuestaLocal | null> {
  const m = clave.match(/^__cliente:([0-9a-f-]{36}):(\w+)$/)
  if (!m) return null
  const { data: c } = await supabase.from('clientes').select('id, nombre, telefono').eq('id', m[1]).maybeSingle()
  if (!c) return { texto: 'Ya no encontré a ese cliente.' }
  return {
    texto: c.telefono ? `Escoge el mensaje para ${c.nombre} y se abre WhatsApp con su chat.` : `${c.nombre} no tiene teléfono registrado.`,
    acciones: accionesCliente(m[2] as Tipo, c as Cli),
  }
}

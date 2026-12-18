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
  // vuelve a preguntar (p. ej. al elegir cliente). chip: botón chico en renglón (días, horas).
  | { k: 'pedir'; etiqueta: string; texto: string; chip?: boolean }
  | { k: 'enlace'; etiqueta: string; url: string }     // WhatsApp a Valera para coordinar la cita
  | { k: 'grupo'; etiqueta: string; clave: string }    // vuelve a abrir el mensaje del grupo de citas

export type RespuestaLocal = { texto: string; acciones?: AccionValeria[] }

type Tipo = 'fotos' | 'pdf' | 'registrar' | 'agendar' | 'coleccion' | 'seguimiento' | 'borrar'

// minúsculas y sin acentos
const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')

const RE_CODIGO = /\bvr[\s-]?(\d{1,6})\b/i
// "pdf del 2953": el número solo, sin VR (así lo escriben en la práctica).
const RE_NUMERO = /\b(\d{2,5})\b/

// Preguntas de "¿cómo se hace…?": Valeria ofrece hacerlo ella misma.
const RE_COMO = /^\s*(como|de que (manera|forma)|que (tengo|hay) que|que (debo|hago|pasos)|donde (se|puedo|le)|se puede|puedo yo)\b/
// Otras preguntas (cuántos, cuándo, qué es…) son de datos o de criterio: van a la IA.
const RE_PREGUNTA = /^\s*(que|por ?que|para que|donde|cuando|cual|cuales|cuantas?|cuantos?|quien|quienes)\b/

/** "¿Cómo agendo una cita?", "¿dónde registro un cliente?"… */
export const esPreguntaComo = (t: string) => RE_COMO.test(sinSaludo(t))

// "Hola, ¿cómo…?", "oye valeria, agenda…": el saludo no cuenta.
const sinSaludo = (t: string) => t
  .replace(/^[\s¿¡,.!]*((hola|oye|oiga|buenas|buen dia|buenos dias|buenas tardes|buenas noches|hey|valeria|valera|disculpa|una pregunta)[\s,.!¿¡]+)+/, '')
  .replace(/^[\s¿¡]+/, '')

// Pedir algo, dicho de cualquier forma: "pásame", "¿me puedes…?", "ayúdame a…", "quisiera"…
const RE_QUIERE = /\b(pas\w*|mand\w*|envi\w*|dame|da(me|le)|quiero|quisiera|necesito|ocupo|descarg\w*|baj\w*|gener\w*|sac\w*|compart\w*|haz\w*|hac\w*|crea\w*|cree\w*|arm\w*|puedes|podrias|pudieras|ayud\w*|me das|me pasas|me mandas|me ayudas|me haces|seria|gustaria|porfa\w*|favor)\b/

/**
 * Qué pide el texto (ya en minúsculas y sin acentos). `forzar` ignora la forma
 * de pregunta: se usa cuando la persona ya dijo "sí, hazlo tú".
 */
export function detectarTipo(texto: string, forzar = false): Tipo | null {
  const t = sinSaludo(texto)
  const corto = t.trim().split(/\s+/).length <= 4
  const hayCodigo = RE_CODIGO.test(t) || RE_NUMERO.test(t)
  const pideArchivo = hayCodigo && /\b(pdf|ficha|fotos?|imagenes?|fotografias?)\b/.test(t)
  // Preguntas de datos ("¿cuántos clientes borré?") no son una orden.
  if (!forzar && !pideArchivo && RE_PREGUNTA.test(t) && !RE_COMO.test(t)) return null
  const quiere = RE_QUIERE.test(t)

  if (/\b(borr\w*|elimin\w*|quit\w*|papelera|dar de baja|da de baja|dale de baja)\b/.test(t)
      && /\b(client[ea]s?|lead|contacto|a|al|la|lo)\b/.test(t)
      && !/\b(foto|fotos|filtro|nota|recordatorio|coleccion)\b/.test(t)) return 'borrar'
  // "Fotos" sola o "pdf del 2953" también cuentan.
  if (/\b(pdf|ficha( tecnica)?|brochure|folleto)\b/.test(t) && (quiere || hayCodigo || corto || RE_COMO.test(t))) return 'pdf'
  if (/\b(fotos?|imagenes?|fotografias?)\b/.test(t) && !/\b(quit\w*|borr\w*|elimin\w*|cambi\w*|sub\w*|agreg\w*)\b/.test(t) && (quiere || hayCodigo || corto || RE_COMO.test(t))) return 'fotos'
  if (/\b(agend\w*|program\w*|reserv\w*|apart\w*|coordin\w*)\b/.test(t) && /\b(cita|citas|visita|recorrido|con|a|al|para|cliente)\b/.test(t)
      && !/\b(reagend\w*|mover|cambiar)\b/.test(t)) return 'agendar'
  if (/^\s*(una |nueva |otra )?(cita|visita|recorrido) (con|para|a)\b/.test(t)) return 'agendar'
  if (/\b(haz\w*|hac\w*|crea\w*|pon\w*|arm\w*|sac\w*|necesito|quiero|nueva|otra)\b/.test(t) && /\b(cita|visita|recorrido)\b/.test(t) && /\b(con|para|a|al|cliente)\b/.test(t)) return 'agendar'
  if (/\b(registr\w*|agreg\w*|anot\w*|ingres\w*|captur\w*|da de alta|dar de alta|dame de alta|dale de alta|dal[oa] de alta|darl[oa] de alta|alta (de|a)|nuevo cliente|nueva clienta|cliente nuev[oa]|clienta nueva|(crea\w*|hac\w*|haz\w*|guard\w*) (un |una |el |la |a )?(cliente|clienta|contacto|prospecto))\b/.test(t)) return 'registrar'
  if (/\bcolecci\w*\b/.test(t) && (quiere || /\b(nueva|para|otra)\b/.test(t) || RE_COMO.test(t))) return 'coleccion'
  if (/\bseguimiento\b/.test(t) && !/\bseguimiento (cierre|de cierre)\b/.test(t)) return 'seguimiento'
  if (/\b(mensaje|whats\w*|wha|recado)\b/.test(t) && /\b(a|al|para)\b/.test(t) && (quiere || /\b(escrib\w*)\b/.test(t))) return 'seguimiento'
  if (/\b(escribele|escribirle|contactal[oa]|contactar a|recuerdale)\b/.test(t)) return 'seguimiento'
  return null
}

// Palabras que NO son parte del nombre del cliente.
const RELLENO = new Set(`
  a al el la los las lo le les un una unos unas de del con para por en y o que mi mis su sus tu tus me te se
  cliente clienta clientes favor porfa porfavor plis please hola oye ia
  borra borrar borralo elimina eliminar eliminalo quita quitar papelera manda mandame mandale envia enviame
  enviale pasa pasame dame quiero necesito ocupo puedes podrias hazme haz crea crear genera generar saca
  registra registrar registrame agrega agregar anota anotar alta dar da nuevo nueva nuevos
  agenda agendar agendale agendame programa programar cita citas visita recorrido
  coleccion colecciones mensaje mensajes seguimiento whatsapp whats wa
  hoy manana pasado semana lunes martes miercoles jueves viernes sabado domingo tarde noche
  fotos foto imagenes pdf ficha ingles english propiedad casa
  este esta ese esa numero telefono tel cel celular se llama llamado llamada nombre
  agendarme agendarle agendes agendo agendas agendalo agendala programale reserva reservar aparta apartar coordina coordinar
  ayudas ayuda ayudame ayudarme hagas hacer haces hazle hazlo crees armes arma armale quisiera gustaria seria pudieras
  registres registrarle registralo registrala agregues agregalo agregala ingresa ingresar captura capturar contacto prospecto
  mandarle mandes envies escribele escribirle contactalo contactala recuerdale recado
  borres elimines borrarlo eliminarlo borrala eliminala baja quitalo quitala lead
  registrarme agendarnos armar pasas mandas haces das puedo hago descargo
  sacar sacarle sacale sacarme hacerle ponerle darle agendarle tambien despues luego primero
  darlo darla dalo dala dame dale dele denle
  cambia cambiar cambiale cambialo cambiala mueve mover muevele muevela muevelo reagenda reagendar reagendale marca marcalo marcala pon ponlo ponla ponle deja dejalo dejala actualiza descarta descartalo descartala apunta apuntale anotale
  oye oiga bueno ok okay va dale tambien otra otro vez ahora solo pero pues entonces ya yo nos queremos llamo nombres
`.split(/\s+/).filter(Boolean))

/** "Agenda una cita con Juan…": eso lo lleva valeria-cita.ts, paso a paso.
 *  "¿Cómo agendo?" no: primero se le ofrece (resolverLocal). */
export const esAgendar = (texto: string, forzar = false) => {
  const t = norm(texto)
  return detectarTipo(t, forzar) === 'agendar' && (forzar || !esPreguntaComo(t))
}

/** "Hazlo tú", "sí, dale", "quiero que lo hagas tú"… después de pedir algo. */
export const esRegistrarYCita = (texto: string) => {
  const t = norm(texto)
  return /\b(registr\w*|(dar|da|dale|dal[oa]|darl[oa]|dame) de alta|alta (de|a)|cliente nuev[oa]|nuevo cliente|agreg\w*|anot\w*|captur\w*|ingres\w*)\b/.test(t)
    && /\b(cita|citas|visita|recorrido|agend\w*)\b/.test(t)
}

export const esHazloTu = (texto: string) => {
  const t = norm(texto).replace(/[¿?¡!.,]/g, ' ').trim()
  return t.split(/\s+/).length <= 9 && /\b(hazlo|hazla|hazmelo|hazmela|lo hagas|la hagas|lo haces|la haces|hagas tu|haces tu|hazlo tu|dale|adelante|andale|va pues|si por favor|si porfa|si hazlo|si quiero|ayudame tu|tu hazlo|hacerlo tu|lo puedes hacer|puedes hacerlo)\b/.test(t)
}

// Verbos con pronombre pegado ("registrarlo", "sácale", "agéndamela"…): no son
// nombres. Se reconocen por la raíz de un verbo que se usa con Valeria; las
// terminaciones genéricas (-arlo, -arle…) solo en palabras largas, para no
// tocar nombres como Carla, Carlo o Marla.
const RAIZ_VERBO = /^(registr|agend|program|apart|coordin|reserv|sac|hac|hag|pon|mand|envi|escrib|contact|recuerd|agreg|anot|captur|ingres|borr|elimin|quit|cre|busc|llam|dej|ayud|separ|gener|descarg|baj|compart|necesit|quier|ocup|pued|podr|guard|muestr)/
const CLITICO = /(arle|erle|irle|arlo|arla|erlo|erla|irlo|irla|arme|erme|irme|arte|ale|ele|ame|eme|ales|anos|enos|selo|sela|melo|mela|telo|tela|le|lo|la|me|nos|les|los|las|ar|er|ir)$/
const esVerbo = (w: string) =>
  (RAIZ_VERBO.test(w) && CLITICO.test(w) && w.length >= 4) ||
  (w.length >= 8 && /(arlo|arla|arle|erlo|erla|erle|irlo|irla|irle|arme|erme|irme|andole|endole|andolo|endolo)$/.test(w))

export function extraerNombre(textoOriginal: string): string {
  return textoOriginal
    // "Oye Valeria, …" / "…, Valeria": se le habla a ella, no es el cliente.
    .replace(/^[\s¿¡]*((hola|oye|oiga|hey|buenas)[\s,]+)?valer(i)?a\b[\s,:!]*/i, ' ')
    .replace(/[\s,]+valer(i)?a[\s?!.]*$/i, ' ')
    .replace(RE_CODIGO, ' ')
    .replace(/[+\d][\d\s().-]{7,}\d/g, ' ')          // teléfonos
    .split(/[\s,.;:!?¿¡"“”()]+/)
    .filter(w => w.length > 1 && /^[a-záéíóúüñ]+$/i.test(w) && !RELLENO.has(norm(w)) && !esVerbo(norm(w)))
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
// Lo que se ofrece cuando preguntan "¿cómo se hace…?": hacerlo aquí mismo.
const OFERTA: Record<Tipo, { texto: string; boton: string; pedir: string }> = {
  agendar: { texto: 'Te la agendo yo aquí mismo: te pregunto el cliente, la propiedad, el día y la hora, y al final te dejo el mensaje para el grupo. También me lo puedes decir de una vez, por ejemplo: "agenda a Juan Pérez mañana a las 5 en VR-2953".', boton: '📅 Agendar una cita', pedir: 'agenda una cita' },
  registrar: { texto: 'Te abro el registro yo misma. Si me dices el nombre y el teléfono ya te los dejo escritos, por ejemplo: "registra a Juan Pérez 4421234567".', boton: '👤 Registrar cliente', pedir: 'registra un cliente nuevo' },
  coleccion: { texto: 'Te la armo desde aquí. Dime para quién, por ejemplo: "haz una colección para Juan Pérez".', boton: '📁 Nueva colección', pedir: 'haz una colección' },
  seguimiento: { texto: 'Te dejo el mensaje listo y se abre WhatsApp con su chat. Dime a quién, por ejemplo: "mensaje de seguimiento a Juan Pérez".', boton: '💬 Mandar seguimiento', pedir: 'mensaje de seguimiento' },
  borrar: { texto: 'Lo mando a la papelera desde aquí (te pido confirmación antes). Dime a quién, por ejemplo: "borra al cliente Juan Pérez".', boton: '🗑 Borrar un cliente', pedir: 'borra un cliente' },
  fotos: { texto: 'Te las bajo yo desde aquí. Dime el código, por ejemplo: "fotos de VR-2953".', boton: '📸 Bajar fotos', pedir: 'fotos' },
  pdf: { texto: 'Te genero el PDF desde aquí. Dime el código, por ejemplo: "PDF de VR-2953".', boton: '📄 Sacar el PDF', pedir: 'pdf' },
}

export async function resolverLocal(texto: string, historial: string[] = [], forzar = false): Promise<RespuestaLocal | null> {
  const t = norm(texto)
  const tipo = detectarTipo(t, forzar)
  if (!tipo) return null

  // "¿Cómo agendo una cita?": no se explica, se ofrece hacerlo. Con un botón
  // para quien de verdad solo quiere saber cómo (eso sí va a la guía / IA).
  const pideArchivo = (tipo === 'fotos' || tipo === 'pdf') && (RE_CODIGO.test(texto) || RE_NUMERO.test(texto))
  if (!forzar && !pideArchivo && esPreguntaComo(t)) {
    const o = OFERTA[tipo]
    return {
      texto: `¡Eso lo puedo hacer yo! ${o.texto}`,
      acciones: [
        { k: 'pedir', etiqueta: o.boton, texto: o.pedir },
        { k: 'pedir', etiqueta: '📖 Solo explícame cómo', texto: `__ia:${texto}` },
      ],
    }
  }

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

  // ── Registrar cliente: aquí en el chat (campo por campo) o en el formulario ──
  if (tipo === 'registrar') {
    const nombre = extraerNombre(texto)
    const tel = extraerTelefono(texto)
    const qs = [nombre && `nombre=${encodeURIComponent(nombre)}`, tel && `telefono=${tel}`].filter(Boolean).join('&')
    return {
      texto: `¿Cómo lo quieres registrar${nombre ? ` (${[nombre, tel].filter(Boolean).join(' · ')})` : ''}? Te puedo ir preguntando los datos aquí en el chat, o abrirte el formulario.`,
      acciones: [
        { k: 'pedir', etiqueta: '💬 Aquí en el chat', texto: `__reg:empezar|${nombre ?? ''}|${tel ?? ''}` },
        { k: 'ruta', etiqueta: '📝 Abrir el formulario', ruta: `/(prospectador)/cliente-form${qs ? `?${qs}` : ''}` },
      ],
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

// Guía de la app para Valera IA (la "memoria local").
//
// Cuando alguien del equipo pregunta CÓMO se hace algo en la app ("¿cómo
// coordino una cita?"), valera-ai-equipo busca aquí, SIN IA, los artículos
// que tienen que ver y solo esos 1–3 se le pasan al modelo. Así la IA explica
// con sus palabras pero con los botones y pasos reales, sin inventar, y gasta
// unos cientos de tokens en vez de miles.
//
// Para agregar o corregir un artículo basta editar este archivo y desplegar
// valera-ai-equipo. Las respuestas guardadas de un artículo se invalidan
// solas cuando su texto cambia (ver huellaArticulo).
//
// Reglas para escribirlos:
//   - Los nombres de botones y pantallas, EXACTOS como se ven en la app.
//   - Solo lo que le sirve a quien lo va a leer (campo "para").
//   - Nada de datos internos: nombres de compañeros, cifras, permisos.

export type Articulo = {
  id: string
  titulo: string
  /** Roles que lo pueden ver. 'admin' ve todos. */
  para: string[]
  pantalla: string
  pasos: string[]
  despues?: string
  errores?: string[]
  /** Palabras con las que la gente lo pregunta (sin acentos, minúsculas). */
  claves: string[]
}

const PROSPECCION = ['nuevo', 'prospectador', 'prospectador_plus', 'supervisor']

export const ARTICULOS: Articulo[] = [
  {
    id: 'agregar-cliente',
    titulo: 'Cómo registrar un cliente nuevo en el CRM',
    para: PROSPECCION,
    pantalla: 'Clientes → Nuevo',
    pasos: [
      'Entra a la pestaña Clientes y toca "Nuevo".',
      'Llena lo obligatorio (lo que tiene *): Nombre completo, Teléfono, Tipo de operación, Presupuesto y Zona de interés.',
      'Si lo sabes, agrega Origen del lead (Marketplace, Grupo FB, Referido…), Tipo de crédito (Infonavit, Bancario, Contado…), Nivel de interés y Notas. En renta te pregunta además cuándo se muda, cuántas personas son y si tiene mascotas.',
      'En Seguimiento pon la fecha y hora de tu próximo contacto.',
      'Toca "Registrar cliente".',
    ],
    despues: 'El cliente queda en tu CRM como tuyo. Si le pusiste próximo contacto, ese día te aparece en Mi día para que no se te pase.',
    errores: [
      'Si te equivocaste en un dato, abre su ficha y toca "Editar".',
      'Antes de registrarlo búscalo en Clientes para no duplicarlo. Si ya hay repetidos, en "🔁 Clientes duplicados" los puedes revisar y limpiar.',
      'Si la app no logra confirmar tu sesión o no hay señal, el cliente queda guardado en tu celular y se sube solo después.',
    ],
    claves: ['cliente', 'clientes', 'nuevo cliente', 'registrar', 'registro', 'agregar', 'agrego', 'dar de alta', 'alta', 'crm', 'lead nuevo', 'nuevo lead', 'capturar', 'editar cliente', 'duplicado', 'duplicados'],
  },
  {
    id: 'seguimiento-cliente',
    titulo: 'Cómo darle seguimiento a un cliente (estados, notas y recordatorios)',
    para: PROSPECCION,
    pantalla: 'Clientes → ficha del cliente',
    pasos: [
      'En Clientes toca al cliente para abrir su ficha. Arriba tienes "Llamar" y "WhatsApp": úsalos desde aquí para que el contacto quede apuntado.',
      'Mueve su estado en la franja de colores de arriba según cómo va: Por perfilar → Primer contacto → No contesta → Cita por agendar → Cita a futuro → Cita agendada → Seg. de cierre → Apartó / Compró (o Descartado).',
      'Cada vez que hables con él toca "Seguimiento", escribe qué pasó (ej. "Llamé, envié propiedades") y toca "✓ Guardar seguimiento".',
      'Para no perderle el hilo toca "Agendar" en Pendientes y crea un recordatorio con fecha y hora.',
      'Las notas largas (qué busca, qué quedó pendiente) van en Notas.',
    ],
    despues: 'Los clientes con próximo contacto de hoy o vencido te salen en Mi día y arriba del CRM como "⚠ SEGUIMIENTOS VENCIDOS". Cada seguimiento cuenta para tus misiones.',
    errores: [
      'Al pasarlo a Descartado te pregunta por qué: contéstalo, ayuda a ver qué mejorar.',
      'Si ves "👁 Cliente de otra persona — solo lectura", no es tuyo y no lo puedes mover.',
      'Si no lo vas a poder atender, en su ficha puedes donarlo: "🎁 Donar al pool" o "👤 Donar a una persona".',
      'En el CRM puedes filtrar por Estado, Zona, Presupuesto, Interés u Operación, y cambiar entre "Ver como lista" y "Ver como tabla".',
    ],
    claves: ['seguimiento', 'seguimientos', 'estado', 'estados', 'etapa', 'mover', 'cambiar estado', 'notas', 'nota', 'recordatorio', 'recordatorios', 'pendiente', 'pendientes', 'proximo contacto', 'vencido', 'vencidos', 'descartar', 'descartado', 'donar', 'dono', 'regalar', 'ficha del cliente', 'filtrar', 'crm', 'no contesta', 'compro', 'aparto'],
  },
  {
    id: 'agendar-cita',
    titulo: 'Cómo agendar (coordinar) una cita',
    para: PROSPECCION,
    pantalla: 'Clientes → ficha del cliente, o Propiedades → ficha de la propiedad',
    pasos: [
      'Desde el cliente: entra a Clientes y toca a tu cliente.',
      'Toca el botón "Agendar cita".',
      'En "¿Qué propiedad va a ver?" busca por código, título o dirección (ej. VR-1701) y elígela.',
      'En "¿Cuándo?" pon la fecha y hora.',
      'Toca "Agendar y avisar".',
      'Otra forma, desde la casa: abre la propiedad, toca "📅 Coordinar cita con Valera", elige al cliente en "Seleccionar cliente" (o "+ Agregar nuevo cliente" si no está), pon la fecha y toca "Guardar y agendar".',
    ],
    despues: 'La cita queda coordinada y te queda un recordatorio una hora antes. Se abre WhatsApp con el mensaje listo para mandárnoslo y después el mensaje para pegar en el grupo de citas. Si cerraste sin copiarlo, en la ficha del cliente la tarjeta de la cita tiene el botón para volver a armar el mensaje del grupo.',
    errores: [
      'Para cambiar la fecha no hagas otra cita: en la ficha del cliente el botón ahora dice "Reagendar" y ahí eliges "Mover la cita".',
      'Si la propiedad ya se vendió, la app te avisa antes de dejarte coordinar.',
      'Si el cliente no está en tus clientes, primero agrégalo (o usa "+ Agregar nuevo cliente" desde la propiedad).',
    ],
    claves: ['cita', 'citas', 'agendar', 'agendo', 'agenda', 'coordinar', 'coordino', 'coordina', 'visita', 'visitar', 'mostrar', 'ensenar', 'reagendar', 'mover', 'cambiar fecha', 'grupo de citas', 'ver la casa'],
  },
  {
    id: 'publicar-propiedad',
    titulo: 'Cómo publicar una propiedad y que te cuente',
    para: PROSPECCION,
    pantalla: 'Propiedades → ficha de la propiedad',
    pasos: [
      'En Propiedades elige una casa. El filtro "sin publicar" te ayuda a encontrar las que todavía no has subido.',
      'Abre su ficha. Baja las fotos o el video con "⬇ Guardar" y copia el texto con "📋 Copiar" en la Descripción.',
      'Publícala en tu Facebook.',
      'Regresa a la ficha y toca "📢 Marcar como publicada". Eso es lo que cuenta para tus números y tus misiones.',
    ],
    despues: 'En "Estado de publicación" ves cuántas veces se ha publicado y en "Quiénes la publicaron" quién más la subió.',
    errores: [
      'Si la marcaste por error toca "↩ Deshacer última publicación (si fue por error)".',
      'Si sale "🚦 Ya publicaste esta casa este mes" o "Esta propiedad está saturada", es el tope de publicación: publica otra (ver el artículo del tope).',
    ],
    claves: ['publicar', 'publico', 'publicacion', 'publicada', 'subir', 'subo', 'facebook', 'marketplace', 'anuncio', 'marcar como publicada', 'fotos', 'descripcion', 'deshacer'],
  },
  {
    id: 'tope-publicacion',
    titulo: 'El tope de publicación: por qué no me deja publicar una casa',
    para: PROSPECCION,
    pantalla: 'Propiedades',
    pasos: [
      'Tope personal: cada quien puede publicar la misma propiedad una vez cada 30 días. Si ya la publicaste sale "🚦 Ya publicaste esta casa este mes" y te dice en cuántos días la vuelves a tener.',
      'Tope del equipo: si entre todos ya se publicó 10 veces este mes, la casa queda "saturada" (sale "🚦 Esta propiedad está saturada") y se desbloquea sola en la fecha que te indica.',
      'Mientras tanto publica otra propiedad: cuenta igual para tus números.',
    ],
    despues: 'La razón: cuando la misma casa aparece muchas veces, Facebook lo toma como anuncio duplicado, lo baja y puede restringir la cuenta. Dejando el anuncio el mes completo dura arriba y lo ve más gente.',
    errores: [
      'Si de verdad necesitas una casa saturada, pide luz verde a dirección.',
    ],
    claves: ['tope', 'limite', 'no me deja publicar', 'saturada', 'saturado', 'en pausa', 'bloqueada', 'ya publicaste', '30 dias', 'duplicado', 'restringir', 'semaforo publicacion'],
  },
  {
    id: 'colecciones',
    titulo: 'Cómo mandar varias propiedades en un solo link (colecciones)',
    para: PROSPECCION,
    pantalla: 'Clientes → 📁 Colecciones (o desde la ficha del cliente)',
    pasos: [
      'En Clientes toca "📁 Colecciones" y luego "Nueva colección". También puedes empezar desde la ficha del cliente, en "Colección — Propiedades para mandárselas".',
      'Ponle un título (ej. "Casas en Zibatá para Juan"), elige al cliente (opcional) y, si quieres, un mensaje para él.',
      'Toca "Crear y elegir propiedades →" y con "Agregar propiedades" busca por código, título o zona. Lo ideal son 4 o 5 que le encajen.',
      'Mándala con "Enviar por WhatsApp" o "Copiar link". "Con formulario" manda el link con un formulario para que el cliente deje sus datos.',
    ],
    despues: 'En la colección ves cuántas veces la abrieron ("👁 La abrió"), cuáles marcó como favoritas ("❤️ Favorita del cliente") y quién se registró en el formulario.',
    errores: [
      'Si borras la colección, el link deja de funcionar para el cliente.',
    ],
    claves: ['coleccion', 'colecciones', 'varias propiedades', 'varias casas', 'un solo link', 'link', 'mandar opciones', 'favoritas', 'favorito', 'corazon', 'seleccion', 'formulario'],
  },
  {
    id: 'leads-campania',
    titulo: 'Cómo atender tus leads de campaña',
    para: PROSPECCION,
    pantalla: 'Clientes → 📣 Leads',
    pasos: [
      'En Clientes toca "📣 Leads". Ahí están los clientes que llegaron de los anuncios y te tocaron a ti.',
      'El color dice qué tan urgente es: verde = nuevo o ya atendido, amarillo = más de 20 min sin atender, rojo = más de 1 hora sin atender.',
      'Contáctalo con el botón "WhatsApp" o "Llamar": la app lo apunta sola.',
      'Si le hablaste por fuera de la app (WhatsApp Web, tu celular), toca "Ya lo contacté" y elige "Por WhatsApp o mensaje" o "Por llamada".',
      'En "¿Te contestó?" apunta si respondió, y en "Lo que contestó" ves lo que puso en el formulario del anuncio.',
      'Cuando ya es un cliente real, en "Mandar al CRM" elige "A clientes" o "A propietarios".',
    ],
    despues: 'En cuanto lo contactas deja de contar como "sin atender": se apaga su alarma y se quita su aviso de Avisos.',
    errores: [
      'Si apuntaste un contacto de más, usa "Quitar uno de WhatsApp" o "Quitar una llamada".',
      'Un lead no se atiende solo con abrir la tabla: hay que tocar WhatsApp, Llamar o "Ya lo contacté".',
    ],
    claves: ['lead', 'leads', 'campana', 'campania', 'anuncio', 'semaforo', 'rojo', 'amarillo', 'verde', 'urgente', 'atender', 'atiendo', 'ya lo contacte', 'mandar al crm', 'a propietarios', 'facebook'],
  },
  {
    id: 'alarma-leads',
    titulo: 'La alarma de leads sin atender y cómo apagarla',
    para: PROSPECCION,
    pantalla: 'Mi día (panel de la alarma) y Avisos',
    pasos: [
      'La alarma suena cuando tienes leads de campaña de los últimos 7 días que nadie ha contactado. Solo entre 8 am y 9 pm, y se va espaciando si sigue sin atenderse.',
      'Para apagarla, atiende al lead: botón "WhatsApp", "Llamar" o "Ya lo contacté" (en Leads de campaña, la ficha, el CRM o Mi día).',
      'Si ahorita no puedes, en Mi día el panel de la alarma tiene "Posponer" con 1 hora, 4 horas o Mañana.',
    ],
    despues: 'En Avisos el aviso de "leads sin atender" se actualiza solo con los que te faltan y desaparece cuando ya no queda ninguno. Si lo sigues viendo, desliza hacia abajo para refrescar.',
    errores: [
      'Posponer solo la calla un rato: el lead sigue contando como sin atender hasta que lo contactas.',
    ],
    claves: ['alarma', 'alarmas', 'suena', 'sonido', 'apagar', 'callar', 'silenciar', 'posponer', 'pendientes', 'sin atender', 'avisos', 'notificacion', 'notificaciones', 'molesta', 'no se borra', 'no se quita'],
  },
  {
    id: 'misiones-racha',
    titulo: 'Misiones, racha, XP y Valera Coins',
    para: PROSPECCION,
    pantalla: 'Misiones',
    pasos: [
      'En la pestaña Misiones están las "⚡ Misiones Diarias" (se reinician cada día a medianoche) y las "🏆 Misiones Base" (progreso permanente, nunca se reinician).',
      'Cada misión cumplida te da XP y Valera Coins. Las monedas se gastan en la Tienda.',
      'La racha sube cuando cumples tu meta diaria: completar 1, 2 o 3 misiones diarias según la meta que elijas en "🎯 Mi meta diaria" (Tranquilo, Constante o Intenso). Abrir la app ya no basta.',
      'Los protectores 🛡️ salvan tu racha si faltas un día: se usan solos. Ganas 1 cada 5 niveles y también se compran con monedas.',
    ],
    despues: 'Si se te rompió la racha, durante unos días aparece "Reparar racha" pagando con monedas.',
    errores: [
      'Si una misión no avanza, toca "Sincronizar" en Misiones.',
      'El precio del protector sube con cada compra de la semana y se reinicia el lunes.',
    ],
    claves: ['mision', 'misiones', 'racha', 'xp', 'nivel', 'monedas', 'coins', 'valera coins', 'tienda', 'protector', 'meta diaria', 'reparar racha', 'puntos', 'se me rompio'],
  },
]

// ── Búsqueda local (sin IA) ─────────────────────────────────────────────────

const sinAcento = (x: string) => x.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

const VACIAS = new Set(['el', 'la', 'los', 'las', 'un', 'una', 'de', 'del', 'al', 'que', 'en', 'por', 'para', 'con', 'me', 'mi', 'mis', 'se', 'le', 'lo', 'es', 'como', 'cual', 'puedo', 'hago', 'debo', 'hay', 'su', 'sus', 'tu', 'tus', 'te', 'yo', 'hola', 'oye', 'favor', 'porfa', 'app', 'aplicacion', 'valera', 'donde', 'cuando', 'porque', 'por que', 'no', 'si'])

// Raíz corta para que "agendo", "agendar" y "agendé", o "cita" y "citas", coincidan.
const raiz = (w: string) => w.replace(/s$/, '').slice(0, 5)

function palabras(t: string): string[] {
  return sinAcento(t).replace(/[^a-z0-9ñ ]/g, ' ').split(/\s+/).filter(w => w.length > 2 && !VACIAS.has(w))
}

/** ¿La pregunta es de "cómo se usa la app"? */
export function esPreguntaDeUso(pregunta: string): boolean {
  const t = ' ' + sinAcento(pregunta).replace(/[¿?¡!.,]/g, ' ') + ' '
  return /\b(como|donde|para que|que es|que significa|que hago|no me deja|no puedo|no aparece|no se (me )?(borra|quita)n?|por que|porque|se puede|que son|me (sale|aparece|dice)|sale|dice que|sigue|explica|tutorial|ayuda|funciona|pasos|paso a paso)\b/.test(t)
}

export function articulosPara(rol: string): Articulo[] {
  return rol === 'admin' ? ARTICULOS : ARTICULOS.filter(a => a.para.includes(rol))
}

/** Los artículos que más tienen que ver con la pregunta, mejor primero. */
export function buscarArticulos(pregunta: string, rol: string, max = 3): { articulo: Articulo; puntos: number }[] {
  const q = sinAcento(pregunta)
  const ws = palabras(pregunta)
  const res: { articulo: Articulo; puntos: number }[] = []
  for (const a of articulosPara(rol)) {
    let puntos = 0
    const titulo = new Set(palabras(a.titulo).map(raiz))
    const claves1 = new Set(a.claves.filter(c => !c.includes(' ')).map(raiz))
    for (const w of ws) {
      const r = raiz(w)
      if (claves1.has(r)) puntos += 2
      else if (titulo.has(r)) puntos += 1
    }
    // Frases ("ya lo contacte", "grupo de citas") cuentan más.
    for (const c of a.claves) if (c.includes(' ') && q.includes(c)) puntos += 3
    if (puntos > 0) res.push({ articulo: a, puntos })
  }
  res.sort((x, y) => y.puntos - x.puntos)
  // Solo los que se acercan al mejor: si uno es claro, no se mandan de relleno.
  const mejor = res[0]?.puntos ?? 0
  return res.filter(r => r.puntos >= Math.max(2, mejor / 2)).slice(0, max)
}

/** El artículo en texto, para el modelo o para contestarlo tal cual. */
export function articuloATexto(a: Articulo): string {
  return [
    `### ${a.titulo}`,
    `Pantalla: ${a.pantalla}`,
    'Pasos:',
    ...a.pasos.map((p, i) => `${i + 1}. ${p}`),
    a.despues ? `Qué pasa después: ${a.despues}` : '',
    a.errores?.length ? 'Ojo:\n' + a.errores.map(e => `- ${e}`).join('\n') : '',
  ].filter(Boolean).join('\n')
}

/** Versión para el chat cuando no hay IA (tope del día o IA caída). */
export function articuloAChat(a: Articulo): string {
  return [
    `**${a.titulo}**`,
    `📍 ${a.pantalla}`,
    '',
    ...a.pasos.map((p, i) => `${i + 1}. ${p}`),
    a.despues ? `\n${a.despues}` : '',
    a.errores?.length ? '\n**Ojo:**\n' + a.errores.map(e => `- ${e}`).join('\n') : '',
  ].filter(x => x !== '').join('\n')
}

/** Huella corta del texto del artículo: si se edita, sus respuestas guardadas ya no se reutilizan. */
export function huellaArticulo(a: Articulo): string {
  const s = JSON.stringify(a)
  let h = 5381
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0
  return h.toString(36)
}

/** Lista de temas para el botón "¿Cómo se usa?". */
export function indiceGuia(rol: string): string {
  const lista = articulosPara(rol)
  if (!lista.length) return 'Todavía no hay guías para tu rol.'
  return '**Te puedo explicar cómo:** 📘\n' + lista.map(a => `- ${a.titulo}`).join('\n') +
    '\n\nPregúntame con tus palabras, por ejemplo: "¿cómo coordino una cita?"'
}

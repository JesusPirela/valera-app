// El mensaje que se pega en el grupo de citas.
//
// Lo que se pidió: que toda cita que se agenda se avise en el grupo SIEMPRE
// con los mismos datos y en el mismo orden. Cuando cada quien escribe el suyo
// de memoria, a uno se le olvidan las mascotas, otro no pone quién coordinó, y
// el que recibe la cita tiene que ir preguntando lo que falta.
//
// Aquí vive el orden de los campos y nada más. Lo que hay en la ficha del
// cliente se rellena solo; lo que falta lo pregunta el formulario
// (components/MensajeGrupoCitas.tsx) y, al copiarlo, se guarda de vuelta en la
// ficha para no volver a preguntarlo la próxima vez.
//
// ⚠️ ESTE MENSAJE NO SE MANDA SOLO. WhatsApp no deja abrir un GRUPO desde un
// link: wa.me y whatsapp://send apuntan a un número de persona. Por eso el
// botón es "Copiar", y el pegado lo hace quien agenda.
//
// Ojo con los campos que se rellenan desde la ficha: NO son los mismos que las
// columnas. En la base, "póliza" se guarda al revés (`problemas_poliza`) y
// "forma de pago" se llama `tipo_credito`. Las dos traducciones están abajo,
// en un solo sitio, para que no se vuelvan a cruzar.

export type OperacionCita = 'renta' | 'venta'

export type CampoGrupo = {
  /** Con qué se guarda el valor mientras se llena el formulario. */
  clave: string
  /** Cómo se llama el renglón, tanto en el formulario como en el mensaje. */
  etiqueta: string
  /** Valores que se ponen de un toque, para no escribirlos. */
  opciones?: string[]
  /** Si no se contesta, el renglón NO sale y el mensaje se copia igual. */
  opcional?: boolean
  /** Lo que se escribe en gris dentro del campo vacío. */
  ayuda?: string
  /** Lo sabe la app y no se edita: nombre, propiedad, fecha, prospectador. */
  fijo?: boolean
  /** Deja escribir varios renglones (las propiedades de una cita de venta). */
  largo?: boolean
}

/** Las etiquetas de forma de pago, en el orden en que se ofrecen. */
export const FORMAS_DE_PAGO = ['Contado', 'Bancario', 'Infonavit', 'Fovissste', 'Otro'] as const

/** Lo que guarda la columna `tipo_credito` ↔ lo que se lee en el mensaje. */
const CREDITO_A_ETIQUETA: Record<string, string> = {
  contado: 'Contado', bancario: 'Bancario', infonavit: 'Infonavit',
  fovisste: 'Fovissste', otro: 'Otro',
}
const ETIQUETA_A_CREDITO: Record<string, string> = Object.fromEntries(
  Object.entries(CREDITO_A_ETIQUETA).map(([k, v]) => [v, k]),
)

export const POLIZA_DE_ACUERDO = 'De acuerdo'
export const POLIZA_NO = 'No está de acuerdo'

// ── El orden. Esto es lo que se pidió, tal cual ──────────────────────────────

const CAMPOS_RENTA: CampoGrupo[] = [
  { clave: 'nombre',       etiqueta: 'Nombre completo', fijo: true },
  { clave: 'mudanza',      etiqueta: 'Se muda',         ayuda: '¿Para cuándo tiene pensado mudarse?' },
  { clave: 'personas',     etiqueta: 'Personas',        ayuda: '¿Cuántas personas se mudarían?' },
  { clave: 'mascotas',     etiqueta: 'Mascotas',        ayuda: '¿Cuántas y de qué tamaño?', opciones: ['No'] },
  { clave: 'propiedad',    etiqueta: 'Propiedad',       fijo: true },
  { clave: 'poliza',       etiqueta: 'Póliza',          ayuda: '¿Está de acuerdo?', opciones: [POLIZA_DE_ACUERDO, POLIZA_NO] },
  { clave: 'cita',         etiqueta: 'Cita',            fijo: true },
  { clave: 'coordino',     etiqueta: 'Coordinó',        ayuda: '¿Quién te la coordinó?' },
  { clave: 'prospectador', etiqueta: 'Prospectador',    fijo: true },
]

const CAMPOS_VENTA: CampoGrupo[] = [
  { clave: 'nombre',       etiqueta: 'Nombre',        fijo: true },
  { clave: 'pago',         etiqueta: 'Forma de pago', ayuda: '¿Cómo va a pagar?', opciones: [...FORMAS_DE_PAGO] },
  { clave: 'correo',       etiqueta: 'Correo',        ayuda: 'Si tiene', opcional: true },
  { clave: 'zonas',        etiqueta: 'Zonas',         ayuda: 'Si hay zonas que le interesen', opcional: true },
  { clave: 'propiedad',    etiqueta: 'Propiedades',   ayuda: '¿Cuál o cuáles van a ver?', largo: true },
  { clave: 'cita',         etiqueta: 'Cita',          fijo: true },
  { clave: 'coordino',     etiqueta: 'Coordinó',      ayuda: '¿Quién te la coordinó?' },
  { clave: 'prospectador', etiqueta: 'Prospectador',  fijo: true },
]

export function camposDe(operacion: OperacionCita): CampoGrupo[] {
  return operacion === 'renta' ? CAMPOS_RENTA : CAMPOS_VENTA
}

export type ValoresGrupo = Record<string, string>

/** Lo que la ficha del cliente puede aportar sin preguntar nada. */
export type ClienteParaGrupo = {
  nombre?: string | null
  email?: string | null
  tipo_credito?: string | null
  zona_busqueda?: string | null
  num_personas?: string | null
  tiene_mascotas?: boolean | null
  detalle_mascotas?: string | null
  fecha_mudanza?: string | null
  problemas_poliza?: boolean | null
}

/** Lo que solo sabe la pantalla desde donde se abre. */
export type ContextoCita = {
  /** "VR-1234" o el texto de una propiedad de fuera. */
  propiedad: string
  fecha: Date
  prospectador: string
  /** Si ya se escribió antes para esta cita. */
  coordino?: string | null
}

/**
 * La fecha como se escribe en el grupo: "martes 8 de diciembre, 7:00 a.m.".
 *
 * Partida en dos a proposito. Un solo toLocaleString en es-MX mete una coma
 * detras del dia de la semana ("martes, 8 de diciembre, 07:00 a.m.") y pone el
 * cero de las horas; en un renglon que se lee de corrido eso estorba.
 */
export function fechaDeCita(fecha: Date): string {
  const dia = fecha
    .toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' })
    .replace(',', '')
  const hora = fecha.toLocaleTimeString('es-MX', { hour: 'numeric', minute: '2-digit' })
  return `${dia}, ${hora}`
}

/**
 * Arranca el formulario con todo lo que ya se sabe.
 *
 * Un campo que la ficha no tiene se queda VACÍO a propósito, para que lo
 * pregunte el formulario. Nunca se rellena con un "N/A" ni con un valor
 * inventado: un dato inventado en el grupo es peor que un hueco.
 */
export function prellenar(
  operacion: OperacionCita,
  cliente: ClienteParaGrupo,
  ctx: ContextoCita,
): ValoresGrupo {
  const base: ValoresGrupo = {
    nombre: (cliente.nombre ?? '').trim(),
    propiedad: ctx.propiedad,
    cita: fechaDeCita(ctx.fecha),
    prospectador: ctx.prospectador,
    coordino: (ctx.coordino ?? '').trim(),
  }
  if (operacion === 'renta') {
    return {
      ...base,
      mudanza: (cliente.fecha_mudanza ?? '').trim(),
      personas: (cliente.num_personas ?? '').trim(),
      // `tiene_mascotas` en null significa "nadie preguntó", no "no tiene".
      mascotas: cliente.tiene_mascotas == null ? ''
        : cliente.tiene_mascotas
          ? ((cliente.detalle_mascotas ?? '').trim() || 'Sí')
          : 'No',
      // La columna guarda el PROBLEMA, no el acuerdo: se lee al revés.
      poliza: cliente.problemas_poliza == null ? ''
        : cliente.problemas_poliza ? POLIZA_NO : POLIZA_DE_ACUERDO,
    }
  }
  return {
    ...base,
    pago: CREDITO_A_ETIQUETA[(cliente.tipo_credito ?? '').toLowerCase()] ?? (cliente.tipo_credito ?? '').trim(),
    correo: (cliente.email ?? '').trim(),
    zonas: (cliente.zona_busqueda ?? '').trim(),
  }
}

/** Los campos que todavía están vacíos y sí hacen falta. */
export function faltantes(operacion: OperacionCita, valores: ValoresGrupo): CampoGrupo[] {
  return camposDe(operacion).filter(c => !c.opcional && !(valores[c.clave] ?? '').trim())
}

/**
 * El mensaje, listo para pegar.
 *
 * Los asteriscos son el negrita de WhatsApp. Un campo opcional vacío no deja
 * un renglón huérfano: desaparece.
 */
export function armarMensaje(operacion: OperacionCita, valores: ValoresGrupo): string {
  const titulo = operacion === 'renta' ? '*CITA DE RENTA*' : '*CITA DE VENTA*'
  const renglones = camposDe(operacion)
    .map(c => {
      const v = (valores[c.clave] ?? '').trim()
      if (!v) return null
      return `*${c.etiqueta}:* ${v}`
    })
    .filter((v): v is string => v !== null)
  return `${titulo}\n\n${renglones.join('\n')}`
}

/**
 * Lo que hay que guardar en `clientes` para no volver a preguntarlo.
 *
 * Solo devuelve lo que CAMBIÓ y tiene contenido: así una ficha que ya estaba
 * bien no se toca, y un campo que alguien dejó en blanco no borra lo que ya
 * había escrito otra persona.
 */
export function cambiosParaElCliente(
  operacion: OperacionCita,
  valores: ValoresGrupo,
  cliente: ClienteParaGrupo,
): Record<string, string | boolean | null> {
  const cambios: Record<string, string | boolean | null> = {}
  const puso = (clave: string) => (valores[clave] ?? '').trim()

  if (operacion === 'renta') {
    const mudanza = puso('mudanza')
    if (mudanza && mudanza !== (cliente.fecha_mudanza ?? '')) cambios.fecha_mudanza = mudanza

    const personas = puso('personas')
    if (personas && personas !== (cliente.num_personas ?? '')) cambios.num_personas = personas

    const mascotas = puso('mascotas')
    if (mascotas) {
      const tiene = mascotas.toLowerCase() !== 'no'
      if (tiene !== cliente.tiene_mascotas) cambios.tiene_mascotas = tiene
      // El detalle solo tiene sentido si tiene; y "Sí" a secas no es detalle.
      const detalle = tiene && mascotas.toLowerCase() !== 'sí' && mascotas.toLowerCase() !== 'si' ? mascotas : null
      if (detalle && detalle !== (cliente.detalle_mascotas ?? '')) cambios.detalle_mascotas = detalle
    }

    const poliza = puso('poliza')
    if (poliza === POLIZA_DE_ACUERDO || poliza === POLIZA_NO) {
      const problema = poliza === POLIZA_NO
      if (problema !== cliente.problemas_poliza) cambios.problemas_poliza = problema
    }
    return cambios
  }

  const pago = puso('pago')
  const credito = ETIQUETA_A_CREDITO[pago]
  if (credito && credito !== (cliente.tipo_credito ?? '')) cambios.tipo_credito = credito

  const correo = puso('correo')
  if (correo && correo !== (cliente.email ?? '')) cambios.email = correo

  const zonas = puso('zonas')
  if (zonas && zonas !== (cliente.zona_busqueda ?? '')) cambios.zona_busqueda = zonas

  return cambios
}

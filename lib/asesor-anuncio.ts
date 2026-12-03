// A quién hay que marcarle por un anuncio que se importó.
//
// EL PROBLEMA
// La MLS de EasyBroker es un escaparate de anuncios de OTRAS inmobiliarias.
// Cuando se importa uno con la extensión "Enviar a Valera", el formulario se
// llena solo —título, precio, fotos— pero el campo "Asesor de contacto"
// quedaba vacío, y es el único que de verdad sirve para trabajar la propiedad:
// sin él nadie sabe a quién marcarle para pedir la visita. De las 104
// publicaciones de la MLS que ya están en la app, el asesor se escogió a mano,
// una por una.
//
// Esa relación ya existe y no cambia: lo de 7R es con ARTURO, lo de Brigo con
// Sebastián, lo de Riscos con Tomás. Lo que faltaba era que la app la leyera.
//
// CÓMO SE RECONOCE
// La ficha de la MLS no se puede leer desde un servidor (pide sesión), así que
// el reconocimiento se hace aquí, con el código de la página que entrega la
// extensión —o el que se pega a mano—. Cuatro señales, de la más segura a la
// menos:
//
//   1. EL TELÉFONO. No depende de cómo esté armada la página: basta con que el
//      número aparezca. Y es prácticamente imposible de confundir —diez
//      dígitos son únicos—, así que vale más que cualquier coincidencia de
//      texto. 56 de los 72 asesores tienen teléfono.
//   2. EL NOMBRE COMPLETO. Nombre y apellido, nunca el nombre de pila suelto:
//      "ANA" sale en cualquier texto, "Christian Islas" no.
//   3. EL LINK DE LA AGENCIA. EasyBroker le da una ruta propia a cada
//      inmobiliaria (/agent/agencies/7r-real-estate).
//   4. EL NOMBRE DE LA INMOBILIARIA en el texto. El último recurso, y el único
//      que normalmente no llena el campo solo: ver `zonaDeContacto`.
//
// CUÁNDO NO SE DECIDE
// Si una señal apunta a dos asesores, no se elige: se avisa y lo escoge quien
// importa. Es el mismo criterio que en accountability —adivinar el contacto
// equivocado cuesta más que preguntar—. Y si ninguna señal da nada, el campo
// se queda vacío, que es como estaba antes de todo esto.
//
// Este archivo no toca la base ni React a propósito: así se puede probar
// suelto contra fichas de ejemplo y contra la lista real de asesores. Quien lo
// llama trae los asesores y decide qué hacer con lo que se reconoció.

export type AsesorRef = {
  id: string
  nombre: string
  inmobiliaria?: string | null
  telefono?: string | null
}

export type Senal = 'telefono' | 'nombre' | 'agencia' | 'marca'

export type AsesorDelAnuncio =
  | { tipo: 'uno'; asesor: AsesorRef; senal: Senal; seguro: boolean }
  | { tipo: 'varios'; asesores: AsesorRef[]; senal: Senal }

/**
 * Qué señales valen para llenar el campo solo.
 *
 * Las tres primeras identifican. El nombre de la inmobiliaria suelto, en
 * general, solo sugiere —y está medido por qué: ver `zonaDeContacto`—; una
 * sugerencia se dice, "parece que es de VIVENDO", pero no se escribe en el
 * formulario.
 *
 * La excepción es la marca que lleva un número: 7R, ML2, Cuarenta38. En
 * español no hay palabras con dígitos, así que esas no chocan por casualidad
 * con el texto del anuncio, que es de donde venían todos los errores medidos.
 */
const SENAL_SEGURA: Record<Senal, boolean> = {
  telefono: true, nombre: true, agencia: true, marca: false,
}

const sinTildes = (t: string) =>
  t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** Minúsculas, sin acentos y sin signos: "7R Real-Estate" → "7r real estate". */
const norm = (t: string) =>
  sinTildes(t).replace(/[^a-z0-9ñ]+/g, ' ').trim()

/** Los últimos 10 dígitos, que es el teléfono mexicano sin lada de país. */
const diezDigitos = (tel: string) => {
  const d = tel.replace(/\D/g, '')
  return d.length >= 10 ? d.slice(-10) : ''
}

/**
 * El texto que se lee en la página.
 *
 * Se tiran script y style ANTES que las etiquetas: si no, el código
 * JavaScript de la página entra como si fuera texto y mete miles de palabras
 * que nadie ve en pantalla.
 */
export function textoVisible(html: string): string {
  return html
    .replace(/<(script|style|noscript|svg)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&#?\w{2,8};/g, ' ')
    .replace(/\s+/g, ' ')
}

/**
 * Nombres de plaza que también son la marca de alguien.
 *
 * Hay un asesor cuya inmobiliaria se registró como "puebla". Buscar esa
 * palabra en el texto le asignaría todos los anuncios de Puebla, que es
 * justamente lo contrario de reconocer de quién es el anuncio.
 */
const LUGARES = new Set([
  'puebla', 'queretaro', 'monterrey', 'guadalajara', 'cdmx', 'mexico',
  'ciudad de mexico', 'jalisco', 'nuevo leon', 'leon', 'merida', 'cancun',
  'san luis potosi', 'guanajuato', 'morelia', 'toluca', 'tijuana', 'puerto vallarta',
])

/**
 * Los asesores de la propia Valera no se reconocen solos.
 *
 * La MLS se navega con la sesión de Valera abierta, así que el nombre y el
 * teléfono de la casa salen en la cabecera de CUALQUIER ficha. Reconocerlos
 * ahí le pondría un asesor de Valera a un anuncio que es de otra inmobiliaria.
 */
const esDeCasa = (a: AsesorRef) =>
  /valera/.test(norm(`${a.nombre} ${a.inmobiliaria ?? ''}`))

/**
 * La marca, entera y como palabra suelta.
 *
 * Con `includes` a secas, "ABR" cazaría dentro de "abril" y "TORY" dentro de
 * "territory". Los dos textos llegan normalizados y con un espacio a cada
 * lado, así que basta con pedir espacios alrededor.
 */
const contiene = (textoNorm: string, marca: string) => textoNorm.includes(` ${marca} `)

/** El nombre del asesor, normalizado. */
const nombreNorm = (a: AsesorRef) => norm(a.nombre ?? '')

/**
 * El nombre de la inmobiliaria, si sirve para reconocerla.
 *
 * Se piden 4 letras o un dígito. Es lo que separa "VIVENDO" o "7R" —que solo
 * salen en la página si el anuncio es suyo— de siglas de tres letras como GPI
 * o JOP, que caen dentro de cualquier palabra y en cualquier anuncio.
 */
function marcaNorm(a: AsesorRef): string {
  const m = norm(String(a.inmobiliaria ?? ''))
  if (!m) return ''
  if (m.length < 4 && !/\d/.test(m)) return ''
  if (LUGARES.has(m)) return ''
  return m
}

/** Una señal resuelve si apunta a un solo asesor. */
function resolver(lista: AsesorRef[], senal: Senal): AsesorDelAnuncio | null {
  if (lista.length === 0) return null
  if (lista.length === 1) {
    return { tipo: 'uno', asesor: lista[0], senal, seguro: SENAL_SEGURA[senal] }
  }
  return { tipo: 'varios', asesores: lista, senal }
}

/**
 * El asesor al que pertenece el anuncio, o null si la página no lo dice.
 *
 * @param html  El código de la página, tal como lo entrega la extensión.
 * @param asesores  Los asesores dados de alta en la app.
 */
export function reconocerAsesor(html: string, asesores: AsesorRef[]): AsesorDelAnuncio | null {
  // Solo EasyBroker. En los portales abiertos una ficha lista "propiedades
  // similares" de otras inmobiliarias, y ahí la marca que aparece ya no es
  // necesariamente la del anuncio.
  if (!/easybroker\.com/i.test(html)) return null

  const lista = asesores.filter(a => !esDeCasa(a))
  if (lista.length === 0) return null

  const texto = textoVisible(html)
  const textoNorm = ' ' + norm(texto) + ' '

  // ── 1. El teléfono ───────────────────────────────────────────────────────
  // Se buscan números con pinta de teléfono en todo el código —también en los
  // href de tel: y wa.me, que no siempre se escriben en pantalla— y se
  // comparan por los últimos 10 dígitos. Así "442 866 5239", "(442) 8665239" y
  // "+52 442 866 5239" cuentan igual.
  const telefonos = new Set<string>()
  for (const m of html.matchAll(/\+?\d[\d\s().-]{8,18}\d/g)) {
    const t = diezDigitos(m[0])
    if (t.length === 10) telefonos.add(t)
  }
  const porTelefono = lista.filter(a => {
    const t = diezDigitos(String(a.telefono ?? ''))
    return t.length === 10 && telefonos.has(t)
  })
  const r1 = resolver(porTelefono, 'telefono')
  if (r1) return r1

  // ── 2. El nombre completo ────────────────────────────────────────────────
  // Nombre y apellido como mínimo: un nombre de pila suelto sale en cualquier
  // texto. Y si dos coinciden porque uno está contenido en el otro —"Jose
  // Perez" dentro de "Jose Perez Ruiz"— gana el completo, que es el que de
  // verdad está escrito en la página.
  const porNombre = lista.filter(a => {
    const n = nombreNorm(a)
    return n.includes(' ') && n.length >= 6 && contiene(textoNorm, n)
  })
  const masLargo = porNombre.filter(a => !porNombre.some(b =>
    b !== a && nombreNorm(b) !== nombreNorm(a) && nombreNorm(b).includes(nombreNorm(a))))
  const r2 = resolver(masLargo, 'nombre')
  if (r2) return r2

  // ── 3. El link de la agencia ─────────────────────────────────────────────
  const slugs = [...new Set(
    [...html.matchAll(/\/agent\/agencies\/([a-z0-9][a-z0-9_-]{1,80})/gi)].map(m => norm(m[1])),
  )]
  if (slugs.length > 0) {
    const textoSlugs = ' ' + slugs.join(' ') + ' '
    const porAgencia = lista.filter(a => {
      const m = marcaNorm(a)
      return !!m && contiene(textoSlugs, m)
    })
    const r3 = resolver(porAgencia, 'agencia')
    if (r3) return r3
  }

  // ── 4. El nombre de la inmobiliaria, donde van los datos de contacto ─────
  const zona = ' ' + norm(zonaDeContacto(texto)) + ' '
  const porMarca = lista.filter(a => {
    const m = marcaNorm(a)
    return !!m && contiene(zona, m)
  })
  const r4 = resolver(porMarca, 'marca')
  // Una marca con número no caza por casualidad, así que esa sí llena el campo.
  return r4?.tipo === 'uno' && /\d/.test(marcaNorm(r4.asesor))
    ? { ...r4, seguro: true }
    : r4
}

/**
 * El trozo de la página donde se presenta quien publica.
 *
 * Buscar el nombre de la inmobiliaria en TODO el texto no funciona, y está
 * medido: sobre 60 anuncios reales de la MLS, "URBANA" cazó en 5 por frases
 * como "zona urbana" y "mancha urbana". Los nombres de inmobiliaria son
 * palabras normales del español y las descripciones son largas: la colisión no
 * es rara, es lo esperable.
 *
 * Así que la marca solo cuenta si aparece donde se presenta el que publica: al
 * lado de un teléfono, o junto a una etiqueta de contacto. No hace falta saber
 * cómo está armada la página —ni qué clases usa— y lo que queda fuera es
 * justamente la descripción del inmueble, que es de donde venían los errores.
 */
function zonaDeContacto(texto: string): string {
  const ANCHO = 200
  const trozos: string[] = []
  const marcar = (re: RegExp) => {
    for (const m of texto.matchAll(re)) {
      const i = m.index ?? 0
      trozos.push(texto.slice(Math.max(0, i - ANCHO), i + m[0].length + ANCHO))
    }
  }
  // Teléfonos de 10 dígitos, escritos como se escriben.
  marcar(/(?:\+?52[\s.-]?)?(?:\(?\d{2,3}\)?[\s.-]?)\d{3,4}[\s.-]?\d{4}\b/g)
  // Y las etiquetas con las que un portal presenta a quien publica.
  marcar(/publicad[oa] por|compartid[oa] por|inmobiliaria|agencia|asesor|broker|datos de contacto|contactar a/gi)
  return trozos.join(' | ')
}

/** Cómo se dice el asesor reconocido: "ARTURO (7R)". */
export function etiquetaAsesor(a: AsesorRef): string {
  const inmo = (a.inmobiliaria ?? '').trim()
  return inmo && norm(inmo) !== norm(a.nombre) ? `${a.nombre} (${inmo})` : a.nombre
}

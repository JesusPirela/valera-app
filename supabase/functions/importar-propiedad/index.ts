import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { quienLlama, noAutorizado } from '../_shared/auth.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

function getMeta(html: string, prop: string): string {
  for (const attr of ['property', 'name', 'itemprop']) {
    const pats = [
      new RegExp(`<meta[^>]+${attr}=["']${prop}["'][^>]+content=["']([^"']*)["']`, 'i'),
      new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+${attr}=["']${prop}["']`, 'i'),
    ]
    for (const p of pats) {
      const m = html.match(p)
      if (m?.[1]) return m[1].trim()
    }
  }
  return ''
}

/**
 * El link del anuncio, sacado del propio HTML.
 *
 * Cuando se importa pegando el código en vez del link, no hay nada que
 * guardar como origen: la propiedad queda sin saber de dónde salió, y meses
 * después nadie puede volver al anuncio a comprobar el precio o si sigue
 * disponible.
 *
 * Casi todos los portales escriben su propia dirección dentro de la página
 * (og:url para compartir en redes, canonical para los buscadores). Se lee de
 * ahí, en orden de fiabilidad.
 */
function urlDelAnuncio(html: string): string {
  const candidatos = [
    getMeta(html, 'og:url'),
    html.match(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i)?.[1] ?? '',
    html.match(/<link[^>]+href=["']([^"']+)["'][^>]+rel=["']canonical["']/i)?.[1] ?? '',
    getMeta(html, 'twitter:url'),
    urlAutoReferenciada(html),
  ]
  for (const c of candidatos) {
    const u = decodeEntities(String(c || '')).trim()
    // Se descartan los relativos y los larguísimos: hubo propiedades con
    // páginas enteras guardadas donde iba el link.
    if (/^https?:\/\//i.test(u) && u.length <= 500) return u
  }
  return ''
}

/**
 * El link del anuncio deducido de las rutas que la propia página se escribe a
 * sí misma.
 *
 * El panel de agente de EasyBroker —de donde se copia el código cuando el
 * portal bloquea la lectura desde servidor— no trae og:url, ni canonical, ni
 * twitter:url: de 71 propiedades importadas pegando el código, las 71
 * quedaron sin saber de dónde salieron. Pero la página sí repite su propia
 * ruta por todos lados: enlaces, formularios y atributos data-*.
 *
 * Medido contra fichas reales de EasyBroker (3 de 3): la ruta del anuncio
 * aparece 15 veces y es la ÚNICA ruta de anuncio del documento. Por eso la más
 * repetida es la suya, y por un margen enorme.
 *
 * Se limita a EasyBroker a propósito: en otros portales una ficha suele listar
 * "propiedades similares", y ahí la ruta más repetida ya no sería la propia.
 */
function urlAutoReferenciada(html: string): string {
  if (!/easybroker\.com/i.test(html)) return ''
  const cuenta = new Map<string, number>()
  const re = /(?:https?:\/\/([a-z0-9.-]*easybroker\.com))?(\/(?:agent\/mls_properties|agent\/properties|listings)\/([a-z0-9][a-z0-9-]{7,160}))/gi
  let host = ''
  for (const m of html.matchAll(re)) {
    // Los slugs de EasyBroker salen del título del anuncio, así que siempre
    // traen varias palabras. Pedir dos guiones descarta rutas fijas del sitio
    // (/listings/search y parecidas) sin dejar fuera ningún anuncio real.
    if ((m[3].match(/-/g) ?? []).length < 2) continue
    if (m[1] && !host) host = m[1].toLowerCase()
    const ruta = m[2].toLowerCase()
    cuenta.set(ruta, (cuenta.get(ruta) ?? 0) + 1)
  }
  if (cuenta.size === 0) return ''
  const orden = [...cuenta.entries()].sort((a, b) => b[1] - a[1])
  // Si hay más de un candidato, el primero tiene que DOBLAR al segundo. Entre
  // dos anuncios parejos no se adivina: vale más pedir el link que guardar uno
  // equivocado.
  if (orden.length > 1 && orden[0][1] < orden[1][1] * 2) return ''
  return `https://${host || 'www.easybroker.com'}${orden[0][0]}`
}

function parseNum(val: unknown): number | null {
  if (val == null) return null
  const s = String(val).trim().replace(/\s/g, '')
  // Formato europeo/español: "4.080" o "1.234.567" (punto = miles, coma = decimal)
  if (/^\d{1,3}(\.\d{3})+(,\d*)?$/.test(s)) {
    const n = parseFloat(s.replace(/\./g, '').replace(',', '.'))
    return isNaN(n) ? null : n
  }
  // Formato US/MX: coma = miles, punto = decimal
  const n = parseFloat(s.replace(/,/g, ''))
  return isNaN(n) ? null : n
}

// Topes de credibilidad de un conteo. NO son topes de captura: si la ficha
// dice 7 recamaras, se guardan 7. Lo que se descarta es un numero MAL LEIDO
// (los m2 o un ano colandose como recamaras). Antes esto era Math.min, y por
// eso el inventario entero no tenia NI UNA propiedad de 6 recamaras.
// Mismos valores que lib/conteos.ts (las edge functions no pueden importar
// de lib/, hay que cambiar los dos a la vez).
const TOPE = { recamaras: 30, banos: 30, mediosBanos: 10, estacionamientos: 50 }

/**
 * Cuántas fotos se traen como máximo.
 *
 * Estaba en 30 para las listas de fotos que vienen de una fuente ESTRUCTURADA
 * (la API de EasyBroker, el JSON de TuFicha/NocNok, la carpeta del aviso en
 * inmuebles24) y en 40 para los barridos genéricos. Medido en la base: hay
 * propiedades con 45, 49, 51 y 52 fotos, y un bulto de 11 clavadas en 30
 * exacto — eso último es el tope recortando, no anuncios de 30 fotos.
 *
 * Cuando la lista viene de una fuente estructurada, son LAS fotos de la
 * propiedad y no hay por qué tirar ninguna: el tope solo existe para que una
 * página rara no meta mil. El barrido genérico sí se queda más corto: ahí
 * entran logos e íconos que ningún filtro atrapa del todo.
 */
const TOPE_FOTOS = 100
const TOPE_FOTOS_GENERICO = 60

function conteo(n: number | null, tope: number): number | null {
  if (n === null || !isFinite(n)) return null
  const r = Math.round(n)
  return r < 0 || r > tope ? null : r
}

function mapTipo(s: string): 'casa' | 'departamento' | 'local' | 'terreno' | null {
  const l = s.toLowerCase()
  // "casa" primero: en México "casa en condominio" es una casa, no un depto.
  // "residencia(?!l)": evita que "Residencial" (común en nombres de zona) marque casa.
  if (/\bcasa\b|house|home|residencia(?!l)|singlefamily|townhouse|villa|chalet/.test(l)) return 'casa'
  if (/departamento|\bdepto\b|apartment|\bcondo\b|loft|penthouse|\bflat\b/.test(l)) return 'departamento'
  if (/local|comercial|oficina|office|bodega|nave/.test(l)) return 'local'
  if (/terreno|lot\b|land\b|lote|predio/.test(l)) return 'terreno'
  return null
}

function mapOp(s: string): 'venta' | 'renta' | null {
  const l = s.toLowerCase()
  if (/sale|venta|preventa/.test(l)) return 'venta'
  if (/rent|renta|alquiler|lease/.test(l)) return 'renta'
  return null
}

// Detecta el NOMBRE DEL MODELO de un desarrollo (ej. "Lisboa VI") a partir del
// patrón "Modelo <X>" en título/og:title/h1, o del slug "...modelo-<x>/" del URL.
// Muchas constructoras (GP Vivienda, etc.) publican una página por modelo.
function tituloModelo(s: string): string {
  return s.replace(/\b\w/g, ch => ch.toUpperCase())
}
function detectarModelo(html: string, titulo: string, url: string): string {
  const ogt = getMeta(html, 'og:title')
  const titleTag = html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1] ?? ''
  const h1 = (html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? '').replace(/<[^>]+>/g, ' ')
  // Se prueban en orden de mejor mayúsculas/limpieza. `titulo` y `<title>` suelen
  // traer "Lisboa VI" bien escrito; og:title a veces lo pasa a "Lisboa Vi".
  const fuentes = [titulo, titleTag, ogt, h1]
    .map(x => decodeEntities(String(x || '')).replace(/\s+/g, ' ').trim())
    .filter(Boolean)
  // "Modelo <nombre>" hasta " en/de/del", un separador (| : - –) o el final.
  const re = /modelo\s+([A-Za-zÁÉÍÓÚÑáéíóúñ0-9.]+(?:\s+[A-Za-zÁÉÍÓÚÑáéíóúñ0-9.]+){0,3}?)(?=\s+(?:en|de|del)\b|\s*[|:\-–]|\s*$)/i
  for (const f of fuentes) {
    const m = f.match(re)
    const nombre = m?.[1]?.trim()
    if (nombre && nombre.length >= 2 && nombre.length <= 40) return nombre
  }
  // Respaldo: slug del URL "...-modelo-lisboa-vi/"
  const slug = url.match(/modelo-([a-z0-9-]+?)\/?(?:$|[?#])/i)?.[1]
  if (slug) {
    const nombre = slug.replace(/-/g, ' ').trim()
    if (nombre.length >= 2 && nombre.length <= 40) return tituloModelo(nombre)
  }
  return ''
}

// Parser dedicado: GP Vivienda (y otras constructoras con WordPress) publican un
// bloque <... ModeloActual_InfoJson>{...}</...> con la ubicación estructurada
// (proyecto/fraccionamiento, municipio y estado). Es mucho más confiable que
// adivinar la ubicación del texto libre.
function parseInfoJsonWp(html: string): { proyecto: string; zona: string; estado: string } | null {
  const m = html.match(/ModeloActual_InfoJson[^>]*>\s*(\{[\s\S]*?\})\s*</i)
  if (!m) return null
  try {
    const j = JSON.parse(m[1])
    const proyecto = String(j.proyecto ?? '').trim()
    const zona = String(j.zona ?? '').trim()
    const estado = String(j.estado ?? '').trim()
    if (!estado && !zona && !proyecto) return null
    return { proyecto, zona, estado }
  } catch { return null }
}

function htmlText(s: string): string {
  return decodeEntities(
    s
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
      .replace(/<[^>]+>/g, ''),
  ).trim()
}

// Normaliza una URL de imagen. Por defecto quita el query (params de resize/caché)
// para deduplicar. PERO Firebase Storage y las URLs firmadas NECESITAN su query
// (alt=media&token=…, firmas de S3) o devuelven 403 — en esos casos se conserva
// completa. Decodifica &amp; primero (algunos portales codifican la URL en HTML).
function limpiarUrlImg(u: string): string {
  // decodeEntities: &amp; -> &  (HTML).  & -> &  y  \/ -> /  (escapes de JSON,
  // cuando la URL viene dentro de un <script> con datos, ej. Sadasi/Remix).
  const dec = decodeEntities(u).replace(/\\u0026/gi, '&').replace(/\\\//g, '/').trim()
  try {
    const p = new URL(dec)
    if (/(^|\.)firebasestorage\.googleapis\.com$/i.test(p.hostname) ||
        // EasyBroker firma sus imágenes con ?s=…&version=…  Sin esa firma el
        // servidor responde 403 y la foto se guarda como un enlace muerto: se
        // importaban las 10 y en la ficha salían las 10 casillas en blanco.
        (/(^|\.)easybroker\.com$/i.test(p.hostname) && p.searchParams.has('s')) ||
        p.searchParams.has('token') || p.searchParams.get('alt') === 'media' ||
        p.searchParams.has('X-Amz-Signature') || p.searchParams.has('Signature') || p.searchParams.has('Expires')) {
      return dec
    }
    return dec.split('?')[0]
  } catch {
    return dec.split('?')[0]
  }
}

// Junta las medidas de una misma foto de WordPress (/wp-content/uploads/):
//   foto.webp · foto-scaled.webp · foto-rotated.webp · foto-1536x1157.webp
// y se queda con la más grande, en el lugar donde apareció la primera.
// Las URLs que no son de WordPress pasan tal cual.
function dedupTamanosWp(urls: string[]): string[] {
  const orden: string[] = []
  const mejor = new Map<string, { url: string; peso: number }>()
  for (const u of urls) {
    let clave = u
    let peso = Number.MAX_SAFE_INTEGER
    if (/\/wp-content\/uploads\//i.test(u)) {
      const m = u.match(/^(.*?)(?:-(\d+)x\d+|-scaled|-rotated)(\.(?:jpe?g|png|webp|avif))$/i)
      if (m) {
        clave = m[1] + m[3]
        peso = m[2] ? parseInt(m[2], 10) : 2560 // -scaled: WP lo deja en 2560 px
      }
    }
    const cur = mejor.get(clave)
    if (!cur) { orden.push(clave); mejor.set(clave, { url: u, peso }) }
    else if (peso > cur.peso) mejor.set(clave, { url: u, peso })
  }
  return orden.map(k => mejor.get(k)!.url)
}

/**
 * ¿El anuncio dice que se renta amueblada?
 *
 * Se lee del título y la descripción, que es donde lo escribe todo el mundo
 * ("casa amueblada en renta", "se renta sin amueblar"). Solo para RENTA: en
 * venta el campo no existe y marcarlo no significaría nada.
 *
 * Nunca adivina. Si el texto no habla de muebles devuelve null y el campo se
 * queda vacío para que lo ponga quien publica: marcar mal una propiedad es
 * peor que no marcarla, porque después nadie lo vuelve a revisar.
 *
 * Medido contra las 57 rentas que el equipo ya había marcado a mano: coincide
 * en 51 y en las otras 6 se abstiene (el texto no menciona muebles por ningún
 * lado; la persona lo supo por fuera). Ni una sola vez dijo lo contrario que
 * una persona.
 */
function detectarAmueblada(titulo: string, descripcion: string, operacion: string | null): boolean | null {
  if (operacion !== 'renta') return null
  const t = `${titulo ?? ''} ${descripcion ?? ''}`.toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
  // "Semi amueblado" no es ni una cosa ni la otra y el campo solo tiene dos
  // casillas: que lo decida una persona.
  if (/\bsemi[\s-]?amuebla/.test(t)) return null
  const sin = /\bsin\s+amuebla\w*|\bno\s+(?:esta\s+|viene\s+|se\s+entrega\s+)?amueblad[oa]\b|\bsin\s+muebles\b|\bsin\s+mobiliario\b|\bno\s+incluye\s+(?:los\s+)?muebles\b|\bunfurnished\b/.test(t)
  // Solo el ADJETIVO ("amueblado/a"), nunca el verbo: "sin amueblar" lleva
  // "amueblar" dentro y no puede contar como que sí lo está.
  const con = /\bamueblad[oa]s?\b|\bamoblad[oa]s?\b|\bfurnished\b|\bcon\s+muebles\b/.test(t)
  if (con && sin) return null   // dice las dos cosas
  if (con) return true
  if (sin) return false
  // El anuncio no habla de muebles. En renta eso significa SIN amueblar, y no
  // es una suposición: de las 48 rentas que el equipo marcó como amuebladas,
  // las 48 lo dicen en el título o la descripción. Ninguna se lo calló —
  // amueblar es lo que justifica cobrar más, nadie lo omite. Al revés sí pasa:
  // 6 de las 9 marcadas "sin amueblar" no lo mencionan, porque no hay nada que
  // presumir.
  //
  // Sin esto el campo quedaba vacío en 231 de 306 rentas y el filtro "Sin
  // amueblar" solo encontraba 9: inservible.
  //
  // El importador PROPONE, no decide: el campo se ve en el formulario antes de
  // guardar y se puede cambiar de un toque.
  //
  // Con una excepción: si no se pudo leer la descripción, el silencio no
  // significa nada y no se concluye. Se mide sobre la descripción y no sobre
  // el título, porque un título largo no describe la propiedad.
  // De las 307 rentas de la base, ninguna tiene la descripción vacía y solo 3
  // bajan de 40 caracteres: el corte deja fuera lo que de verdad llegó roto,
  // sin estorbar en lo demás.
  if ((descripcion ?? '').replace(/\s+/g, ' ').trim().length < 40) return null
  return false
}

/**
 * Cuántas fotos DICE el anuncio que tiene.
 *
 * Hace falta porque una página puede traer menos fotos en su código de las que
 * tiene de verdad: EasyBroker pinta las primeras 10 y carga el resto cuando
 * abres el visor, así que el importador se llevaba 10 de 16 sin que nadie se
 * enterara. Medido en la base: 391 propiedades tienen EXACTAMENTE 10 fotos,
 * contra 65 con 9 y 42 con 11 — ese bulto es el recorte, no la realidad.
 *
 * La señal buena es el texto alternativo de la foto ("foto 1 de 16"), que lo
 * escribe el propio portal y no se confunde con nada. El "16 fotos" suelto se
 * usa solo como respaldo, y por eso se exige que vaya pegado a la palabra.
 * Devuelve 0 cuando no hay forma de saberlo: no se inventa un número.
 */
function fotosQueDiceTener(html: string): number {
  const alt = html.match(/\bfotos?\s+\d+\s+de\s+(\d+)\b/i) ?? html.match(/\bphotos?\s+\d+\s+of\s+(\d+)\b/i)
  if (alt) { const n = parseInt(alt[1], 10); if (n > 0 && n < 400) return n }
  const suelto = html.match(/>\s*(\d{1,3})\s*(?:fotos?|im[aá]genes|photos?)\s*</i)
  if (suelto) { const n = parseInt(suelto[1], 10); if (n > 0 && n < 400) return n }
  return 0
}

/**
 * Cuántas fotos distintas trae DE VERDAD el código de una ficha de EasyBroker.
 *
 * Las barras se desescapan primero: dentro de un <script> la dirección viaja
 * como `property_images\/5719711\/100018736\/`, y contra eso una expresión que
 * espera barras normales no casa nada.
 */
function cuentaFotosEb(html: string): number {
  const plano = html.replace(/\\\//g, '/')
  return new Set([...plano.matchAll(/property_images\/(\d+)\/(\d+)\//g)].map(m => m[2])).size
}

/** La página dice tener más fotos de las que trae en el código. */
function faltanFotos(html: string): boolean {
  const dice = fotosQueDiceTener(html)
  return dice > 0 && cuentaFotosEb(html) < dice
}

/**
 * Por qué no salió ninguna foto, en una frase que se pueda leer en pantalla.
 *
 * Sirve para no tener que adivinar la próxima vez: dice si el código traía
 * direcciones de fotos y no se pudieron usar, o si directamente no traía
 * ninguna (que es lo que pasa cuando se copia la página en vez del código, o
 * cuando la galería la pinta el JavaScript y el código fuente no la incluye).
 */
function diagnosticoFotos(html: string, pegado: boolean): string {
  const menciones = (re: RegExp) => (html.match(re) ?? []).length
  const assets = menciones(/assets\.easybroker\.com/gi)
  const carpetas = menciones(/property_images/gi)
  const etiquetas = menciones(/<img\b/gi)
  const kb = Math.round(html.length / 1024)
  // El portal contesto una pantalla de "demuestra que no eres un robot" en vez
  // del anuncio. Medido con Lamudi: devuelve 12 KB de verificacion, de ahi se
  // sacaba un titulo ("Security verification") y cero fotos, y parecia que el
  // anuncio no tenia.
  if (/security verification|just a moment|cf-chl|checking your browser|captcha|unusual traffic/i.test(html)) {
    return 'El portal no dejo leer el anuncio desde el servidor: contesto una pantalla ' +
      'de verificacion ("no soy un robot"). Importa pegando el codigo: abre el anuncio ' +
      'en tu navegador, Ctrl+U, Ctrl+A, Ctrl+C y pegalo aqui.'
  }
  if (assets || carpetas) {
    return `No se pudo usar ninguna foto, aunque el código sí menciona fotos ` +
      `(${assets} de assets.easybroker.com, ${carpetas} rutas de fotos en ${kb} KB). ` +
      `Avísale a soporte con el link: es un formato nuevo.`
  }
  if (etiquetas === 0) {
    return pegado
      ? `El código pegado (${kb} KB) no trae ni una etiqueta de imagen. Suele pasar ` +
        `cuando se copia la página tal como se ve en vez del código (Ctrl+U).`
      : `La página descargada (${kb} KB) no trae ni una etiqueta de imagen.`
  }
  return `El código trae ${etiquetas} imágenes pero ninguna es del anuncio ` +
    `(suelen ser logos e íconos). Las fotos quizá las pinta el JavaScript, que no ` +
    `aparece en el código fuente: en ese caso hay que subirlas a mano.`
}

// Decodifica las entidades HTML más comunes en portales en español.
// Necesario para que las expresiones de etiquetas (Recámaras, Construcción, m²…)
// hagan match aunque el portal las codifique (&aacute;, &ntilde;, &sup2;…).
function decodeEntities(s: string): string {
  return s
    .replace(/&aacute;/gi, 'á').replace(/&eacute;/gi, 'é').replace(/&iacute;/gi, 'í')
    .replace(/&oacute;/gi, 'ó').replace(/&uacute;/gi, 'ú').replace(/&ntilde;/gi, 'ñ')
    .replace(/&uuml;/gi, 'ü')
    .replace(/&sup2;/gi, '²').replace(/&middot;/gi, '·')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"').replace(/&#0?39;/g, "'").replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, n) => { try { return String.fromCharCode(parseInt(n, 10)) } catch { return '' } })
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => { try { return String.fromCharCode(parseInt(n, 16)) } catch { return '' } })
}

// ── Coordenadas del mapa embebido en la ficha ───────────────────────────────
// Varios portales (EasyBroker entre ellos) pintan un mapa de Google con la
// ubicación EXACTA de la propiedad en la propia página. Es mucho más preciso
// que geocodificar el texto de la dirección (que solo ubica la colonia, no la
// casa). Se prueban varios formatos, del más propio de ficha inmobiliaria al
// más genérico de un embed de Maps, y se valida que el par caiga dentro de
// México: así un par de decimales sueltos que no sean coordenadas (ej. un
// precio con centavos quedándose pegado a otro número) no se cuela como si lo
// fuera.
function dentroDeMexico(lat: number, lng: number): boolean {
  return lat >= 14 && lat <= 33 && lng >= -118 && lng <= -86
}
function extraerLatLng(html: string): { lat: number; lng: number } | null {
  const candidatos: [number, number][] = []

  // 1) JSON-LD / JSON de ficha: "latitude": X, "longitude": Y (en cualquier orden
  //    de aparición dentro del mismo objeto, con hasta 80 caracteres entre ambos).
  for (const m of html.matchAll(/"latitude"\s*:\s*"?(-?\d{1,2}\.\d+)"?[^{}]{0,80}?"longitude"\s*:\s*"?(-?\d{1,3}\.\d+)"?/gi)) {
    candidatos.push([parseFloat(m[1]), parseFloat(m[2])])
  }
  // 2) Centro de un mapa de Google Maps JS: {lat: X, lng: Y}
  for (const m of html.matchAll(/\blat["']?\s*:\s*(-?\d{1,2}\.\d{3,})\s*,\s*["']?lng["']?\s*:\s*(-?\d{1,3}\.\d{3,})/gi)) {
    candidatos.push([parseFloat(m[1]), parseFloat(m[2])])
  }
  // 3) new google.maps.LatLng(lat, lng)
  for (const m of html.matchAll(/google\.maps\.LatLng\(\s*(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)\s*\)/gi)) {
    candidatos.push([parseFloat(m[1]), parseFloat(m[2])])
  }
  // 4) Embed de Google Maps (iframe): el parámetro "pb" trae !2d{lng}!3d{lat} —
  //    orden invertido respecto a todo lo demás, es el propio formato de Google.
  for (const m of html.matchAll(/!2d(-?\d{1,3}\.\d+)!3d(-?\d{1,2}\.\d+)/gi)) {
    candidatos.push([parseFloat(m[2]), parseFloat(m[1])])
  }
  // 5) Link suelto a Google Maps: .../maps?q=lat,lng o .../maps/@lat,lng,17z
  for (const m of html.matchAll(/google\.com\/maps(?:\/@|\?q=|\/search\/)(-?\d{1,2}\.\d+),\s*(-?\d{1,3}\.\d+)/gi)) {
    candidatos.push([parseFloat(m[1]), parseFloat(m[2])])
  }
  // 6) Atributos data-lat(itude)/data-lng(itude) en el mismo elemento, en
  //    cualquier orden.
  for (const m of html.matchAll(/data-lat(?:itude)?=["'](-?\d{1,2}\.\d+)["'][^>]{0,150}?data-lng(?:itude)?=["'](-?\d{1,3}\.\d+)["']/gi)) {
    candidatos.push([parseFloat(m[1]), parseFloat(m[2])])
  }
  for (const m of html.matchAll(/data-lng(?:itude)?=["'](-?\d{1,3}\.\d+)["'][^>]{0,150}?data-lat(?:itude)?=["'](-?\d{1,2}\.\d+)["']/gi)) {
    candidatos.push([parseFloat(m[2]), parseFloat(m[1])])
  }

  for (const [lat, lng] of candidatos) {
    if (!isNaN(lat) && !isNaN(lng) && dentroDeMexico(lat, lng)) return { lat, lng }
  }
  return null
}

// ── Vinte (vinte.com.mx) ─────────────────────────────────────────────────────
// La URL tiene formato /{estado}/{desarrollo}. Algunos desarrollos embeben los
// modelos en un JSON-LD RealEstateListing > offers (ej. Catania); otros solo
// usan HTML con secciones id="property-market-{slug}" (ej. Punta Cuerna).
// Las imágenes están en S3: multimedia/{desarrollo}/models{slug}/galery/*.
// Devuelve un array de modelos o [] si no es una página Vinte reconocida.
interface VinteModelo {
  nombre: string
  precio: number
  recamaras: number | null
  banos: number | null
  mediosBanos?: number | null
  estacionamientos: number | null
  m2: string | null
  m2Terreno?: string | null
  imagenes: string[]
  direccion: string
  desarrollo: string
  // Solo cuando un mismo desarrollo mezcla casas y departamentos (La Vista Alta)
  tipo?: 'casa' | 'departamento'
}

function _vinteImgBySlug(html: string): Map<string, string[]> {
  const imgBySlug = new Map<string, string[]>()
  for (const m of html.matchAll(/https?:\/\/[^"'\s<>]*vinte\.com\.mx\/[^"'\s<>]+\.(?:jpe?g|png|webp)/gi)) {
    const imgUrl = m[0]
    const sm = imgUrl.match(/models([a-z0-9_-]+)\/galery\//i)
    if (sm) {
      const slug = sm[1].toLowerCase().replace(/[^a-z0-9]/g, '')
      if (!imgBySlug.has(slug)) imgBySlug.set(slug, [])
      const arr = imgBySlug.get(slug)!
      if (!arr.includes(imgUrl)) arr.push(imgUrl)
    }
  }
  return imgBySlug
}

function parseVinteModelos(html: string, url: string): VinteModelo[] {
  try {
    if (!/(^|\.)vinte\.com\.mx$/i.test(new URL(url).hostname)) return []
  } catch { return [] }

  const segs = new URL(url).pathname.split('/').filter(Boolean)
  const desarrollo = tituloModelo((segs[1] ?? '').replace(/-/g, ' '))
  const estadoRaw = tituloModelo((segs[0] ?? '').replace(/-/g, ' '))

  const imgBySlug = _vinteImgBySlug(html)

  // RUTA 1: JSON-LD RealEstateListing
  const nodes = extractJsonLdNodes(html)
  const listing = nodes.find(n => ldType(n).includes('RealEstateListing'))
  if (listing && Array.isArray(listing.offers) && listing.offers.length > 0) {
    const modelos: VinteModelo[] = []
    for (const offer of listing.offers) {
      const seller = offer.seller ?? offer
      const nombre = String(seller.name ?? '').trim()
      if (!nombre) continue

      const precio = parseNum(offer.price) ?? 0
      const recamaras = conteo(parseNum(seller.numberOfRooms), TOPE.recamaras)
      const banos = conteo(parseNum(seller.numberOfBathroomsTotal), TOPE.banos)

      const desc = String(seller.description ?? '')
      const m2Match = desc.match(/([\d.]+)\s*m[²2]/i)
      const m2 = m2Match ? String(parseFloat(m2Match[1])) : null

      const estMatch = desc.match(/[Ee]stacionamientos?\s+(\d+)/)
      const estacionamientos = estMatch ? parseInt(estMatch[1], 10) : 2

      const addr = seller.address ?? {}
      const localidad = String(addr.addressLocality ?? '').trim()
      const region = String(addr.addressRegion ?? '').trim()
      const direccion = [desarrollo, localidad, region].filter(Boolean).join(', ')

      const slug = nombre.toLowerCase()
        .normalize('NFD').replace(/[̀-ͯ]/g, '')
        .replace(/[^a-z0-9]/g, '')
      const imgs = imgBySlug.get(slug) ?? (seller.image ? [String(seller.image)] : [])

      modelos.push({ nombre, precio, recamaras, banos, estacionamientos, m2, imagenes: imgs, direccion, desarrollo })
    }
    if (modelos.length > 0) {
      // Cruzar con secciones HTML para: (1) corregir precios, (2) agregar modelos
      // que están en HTML pero no en JSON-LD (ej. Vizzini en Real Segovia)
      const htmlSections = [...html.matchAll(/id="property-market-([a-z0-9-]+)"\s+role="tabpanel"/gi)]
      if (htmlSections.length > 0) {
        const htmlSlugs = htmlSections.map(m => m[1].toLowerCase())

        // Nombres display del nav para modelos HTML
        const nombrePorSlugHtml = new Map<string, string>()
        for (const m of html.matchAll(/href="#property-market-([a-z0-9-]+)"[^>]*>[\s\S]{0,400}?<h3[^>]*>([\s\S]*?)<\/h3>/gi)) {
          const s = m[1].toLowerCase()
          const n = decodeEntities(m[2].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim()
          if (n && !nombrePorSlugHtml.has(s)) nombrePorSlugHtml.set(s, n)
        }

        // Slugs de modelos ya obtenidos de JSON-LD
        const slugsJsonLd = new Set(modelos.map(m =>
          m.nombre.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '')
        ))

        for (let i = 0; i < htmlSlugs.length; i++) {
          const sSlug = htmlSlugs[i].replace(/[^a-z0-9]/g, '')
          const endIdx = i + 1 < htmlSlugs.length ? htmlSections[i + 1].index! : html.length
          const sec = html.slice(htmlSections[i].index!, endIdx)

          // Precio de la sección HTML (más fiable que JSON-LD)
          const pm = sec.match(/Desde\s*\$\s*([\d,]+(?:,\d{3})+)/i)
            ?? sec.match(/\$\s*([\d,]+(?:,\d{3})+)/)
          const precioHtml = pm ? parseInt(pm[1].replace(/,/g, ''), 10) : 0

          // Verificar si este slug HTML ya tiene correspondencia en JSON-LD
          const modeloExistente = modelos.find(m => {
            const ms = m.nombre.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '')
            return ms === sSlug || ms.startsWith(sSlug) || sSlug.startsWith(ms)
          })

          if (modeloExistente) {
            // Sobreescribir precio con el de la página
            if (precioHtml > 100_000) modeloExistente.precio = precioHtml
          } else {
            // Modelo nuevo que no estaba en JSON-LD — extraer specs del HTML
            if (/AGOTADO/i.test(sec.slice(0, 800))) continue
            const recM = sec.match(/Rec[aá]maras<\/dt>\s*<dd[^>]*>\s*([\d]+)/i)
            const banM = sec.match(/Ba[ñn]os<\/dt>\s*<dd[^>]*>\s*([\d]+)/i)
            const m2M = sec.match(/Metros de construcci[oó]n<\/dt>\s*<dd[^>]*>\s*([\d.]+)/i)
            const estM = sec.match(/Estacionamientos?<\/dt>\s*<dd[^>]*>\s*([\d]+)/i)
            const slugKey = htmlSlugs[i].replace(/[^a-z0-9]/g, '')
            const nombre = nombrePorSlugHtml.get(htmlSlugs[i]) ?? tituloModelo(htmlSlugs[i].replace(/-/g, ' '))
            modelos.push({
              nombre,
              precio: precioHtml > 100_000 ? precioHtml : 0,
              recamaras: recM ? parseInt(recM[1], 10) : null,
              banos: banM ? parseInt(banM[1], 10) : null,
              estacionamientos: estM ? parseInt(estM[1], 10) : null,
              m2: m2M ? m2M[1] : null,
              imagenes: imgBySlug.get(slugKey) ?? [],
              direccion: modelos[0]?.direccion ?? desarrollo,
              desarrollo,
            })
          }
        }
      }
      return modelos
    }
  }

  // RUTA 2: Fallback HTML — secciones id="property-market-{slug}"
  // Extrae slugs en orden de aparición en el HTML
  const slugMatches = [...html.matchAll(/id="property-market-([a-z0-9-]+)"\s+role="tabpanel"/gi)]
  if (slugMatches.length === 0) return []

  // Extraer nombre display de cada modelo desde el nav de tabs
  const nombrePorSlug = new Map<string, string>()
  for (const m of html.matchAll(/href="#property-market-([a-z0-9-]+)"[^>]*>[\s\S]{0,400}?<h3[^>]*>([\s\S]*?)<\/h3>/gi)) {
    const slug = m[1].toLowerCase()
    const nombre = decodeEntities(m[2].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim()
    if (nombre && !nombrePorSlug.has(slug)) nombrePorSlug.set(slug, nombre)
  }

  // Precio a nivel de desarrollo (ej. "$1,759,000*") como precio por defecto
  const precioDevMatch = html.match(/\$\s*([\d,]+(?:,\d{3})+)/)
  const precioDesarrollo = precioDevMatch
    ? parseInt(precioDevMatch[1].replace(/,/g, ''), 10)
    : 0

  // Localidad y estado para dirección
  const localM = html.match(/fa-map-marker-alt[^<]{0,80}<\/i>\s*([^<]{3,60}?)\s*<\//)
  const localidad = localM ? localM[1].trim() : ''
  const direccionBase = [desarrollo, localidad, estadoRaw].filter(Boolean).join(', ')

  const slugsOrdenados = slugMatches.map(m => m[1].toLowerCase())
  const modelos: VinteModelo[] = []

  for (let i = 0; i < slugsOrdenados.length; i++) {
    const slug = slugsOrdenados[i]
    const marker = slugMatches[i].index!
    const endIdx = i + 1 < slugsOrdenados.length ? slugMatches[i + 1].index! : html.length
    const seccion = html.slice(marker, endIdx)

    // Saltar modelos agotados
    if (/AGOTADO/i.test(seccion.slice(0, 800))) continue

    // Extraer specs desde dt/dd
    const recM = seccion.match(/Rec[aá]maras<\/dt>\s*<dd[^>]*>\s*([\d]+)/i)
    const banM = seccion.match(/Ba[ñn]os<\/dt>\s*<dd[^>]*>\s*([\d]+)/i)
    const m2M = seccion.match(/Metros de construcci[oó]n<\/dt>\s*<dd[^>]*>\s*([\d.]+)/i)
    const estM = seccion.match(/Estacionamientos?<\/dt>\s*<dd[^>]*>\s*([\d]+)/i)

    const recamaras = recM ? parseInt(recM[1], 10) : null
    const banos = banM ? parseInt(banM[1], 10) : null
    const m2 = m2M ? m2M[1] : null
    const estacionamientos = estM ? parseInt(estM[1], 10) : null

    // Precio del modelo si viene en la sección, si no usar el del desarrollo
    const precioM = seccion.match(/\$\s*([\d,]+(?:,\d{3})+)/)
    const precio = precioM ? parseInt(precioM[1].replace(/,/g, ''), 10) : precioDesarrollo

    // Imágenes del modelo (solo las del bucket models{slug}/galery/)
    const slugKey = slug.replace(/[^a-z0-9]/g, '')
    const imgs = imgBySlug.get(slugKey) ?? []

    const nombre = nombrePorSlug.get(slug) ?? tituloModelo(slug.replace(/-/g, ' '))
    modelos.push({ nombre, precio, recamaras, banos, estacionamientos, m2, imagenes: imgs, direccion: direccionBase, desarrollo })
  }

  return modelos
}

// ── La Vista Alta (lavistaalta.com) — una sola página con todos los modelos ──
// Cada modelo es una sección con id "casa-<x>" o "loft-<x>" cuyo encabezado
// dice "<NOMBRE> [Desde] N m² R Recámaras B Baños" (B.5 = B baños + 1 medio).
// Las fotos de la galería están en enlaces de lightbox con la versión grande
// (…_full.webp); la fachada va suelta en un <img>. La página no publica precio
// por modelo, solo "Casas desde $3M / Departamentos desde $2.2M", así que el
// precio se deja vacío para no ponerle a Rubí (168 m²) el de Cuarzo (109 m²).
function parseLaVistaAltaModelos(html: string, url: string): VinteModelo[] {
  try {
    if (!/(^|\.)lavistaalta\.com$/i.test(new URL(url).hostname)) return []
  } catch { return [] }
  const desarrollo = 'La Vista Alta'
  const direccion = 'Residencial La Vista, El Refugio, Querétaro'
  const marcas = [...html.matchAll(/id="(casa-[a-z0-9-]+|loft-[a-z0-9-]+|ubicacion|casas-en-venta-queretaro|contacto)"/gi)]
    .map(m => ({ id: m[1].toLowerCase(), pos: m.index! }))
  const texto = (s: string) => decodeEntities(s.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()
  const modelos: VinteModelo[] = []
  for (let i = 0; i < marcas.length; i++) {
    const { id, pos } = marcas[i]
    if (!/^(casa|loft)-/.test(id)) continue
    const fin = marcas.slice(i + 1).find(m => m.pos > pos)?.pos ?? html.length
    const sec = html.slice(html.indexOf('>', pos) + 1, fin)
    const t = texto(sec)
    // El nombre va en mayúsculas ("CUARZO", "LOFT GRAND 3 PREMIUM"); sin /i
    // en esa parte para no arrastrar texto de antes.
    const m = t.match(/([A-ZÁÉÍÓÚÑ0-9][A-ZÁÉÍÓÚÑ0-9 ]*?)\s+(?:[Dd]esde\s+)?([\d.,]+)\s*m²\s+(\d+)\s*Rec[aá]maras?\s+([\d.]+)\s*Ba[nñ]os?/)
    if (!m) continue
    const nombre = tituloModelo(m[1].trim().toLowerCase())
    const banoF = parseFloat(m[4])
    // Fotos: la versión grande del lightbox; si una miniatura no tiene enlace
    // (la fachada), se usa tal cual. Orden: fachada/edificio, interiores, plano.
    // El enlace grande NO se llama como su miniatura (4_lmp_cocina.webp abre
    // Master_premiun_cocina_normal.webp), así que se empareja por posición:
    // cada <img> dentro de un <a> de lightbox se cambia por el href de ese <a>.
    const todas: string[] = []
    let enlace: string | null = null
    for (const tk of sec.matchAll(/<a\b[^>]*>|<\/a>|<img\b[^>]*>/gi)) {
      const tag = tk[0]
      if (/^<\/a/i.test(tag)) { enlace = null; continue }
      if (/^<a/i.test(tag)) {
        const href = tag.match(/href="([^"]+\.(?:webp|jpe?g|png))"/i)?.[1]
        enlace = /fusion-lightbox/i.test(tag) && href ? href : null
        continue
      }
      const src = tag.match(/\ssrc="(https?:\/\/[^"]+\.(?:webp|jpe?g|png))"/i)?.[1]
      const foto = enlace ?? src
      if (foto && !todas.includes(foto)) todas.push(foto)
    }
    const esPortada = (u: string) => /fachada|multifamiliar|conjunto/i.test(u)
    const esPlano = (u: string) => /\/pa_[^/]+$/i.test(u)
    const imagenes = [
      ...todas.filter(esPortada),
      ...todas.filter(u => !esPortada(u) && !esPlano(u)),
      ...todas.filter(u => esPlano(u) && !esPortada(u)),
    ]
    modelos.push({
      nombre,
      precio: 0,
      recamaras: parseInt(m[3], 10) || null,
      banos: Math.floor(banoF) || null,
      mediosBanos: banoF % 1 >= 0.5 ? 1 : null,
      estacionamientos: null,
      m2: String(Math.round(parseFloat(m[2].replace(/,/g, '')))),
      imagenes,
      direccion,
      desarrollo,
      tipo: id.startsWith('loft-') ? 'departamento' : 'casa',
    })
  }
  return modelos
}

// Descripción común del desarrollo, solo con lo que dice la propia página.
function descripcionLaVistaAlta(html: string): string {
  const t = decodeEntities(html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ')
  const amen = ['Teatro al aire libre', 'Parque central', 'Juegos infantiles', 'Ciclovía', 'Cancha de pádel',
    'Cancha de fútbol', 'Palapas de descanso', 'Doble filtro de seguridad', 'Terraza con alberca']
    .filter(a => t.includes(a))
  const cerca = [...t.matchAll(/(\d+(?:-\d+)?\s*min\.)\s+((?:Del\s+)?[A-ZÁÉÍÓÚ][^0-9]*?)(?=\s+\d+(?:-\d+)?\s*min\.|\s+Centro de ventas)/g)]
    .map(x => `${x[2].trim().replace(/^Del\s+/, '')} (${x[1].replace(/\.$/, '')})`)
  const partes = [
    'Vista Alta, desarrollo de casas y departamentos dentro de La Vista Residencial, a un lado de El Refugio, Querétaro, sobre Fray Junípero Serra.',
  ]
  if (amen.length) partes.push('Amenidades: ' + amen.join(', ') + '.')
  if (cerca.length) partes.push('Cerca de: ' + cerca.join(' · ') + '.')
  if (/Infonavit/i.test(t)) partes.push('Acepta contado, crédito bancario, Cofinavit, Infonavit, FOVISSSTE y otros esquemas.')
  return partes.join('\n\n')
}

// ── BPC Casa (bpccasa.com.mx) — fraccionamientos con varios modelos ──────────
// La página /fraccionamientos/{slug}/ es un SPA de Vite pre-renderizado: cada
// modelo aparece como una tarjeta con el patrón de texto
//   "<Nombre> Desde $X MXN  Y m²  Z recámaras  W baños"
// (W.5 = W baños + 1 medio). La ubicación y el nombre del fraccionamiento vienen
// en el JSON-LD (ApartmentComplex), y "Cochera para N autos" es la cochera común
// a todos los modelos. Devuelve un modelo por tarjeta para que la app deje
// elegir e importar uno por uno.
async function parseBpcCasaModelos(html: string, url: string): Promise<VinteModelo[]> {
  let fracc = ''
  try {
    if (!/(^|\.)bpccasa\.com\.mx$/i.test(new URL(url).hostname)) return []
    fracc = (new URL(url).pathname.match(/\/fraccionamientos\/([^/]+)/i)?.[1] ?? '').toLowerCase()
  } catch { return [] }
  const modelos: VinteModelo[] = []

  // Nombre del fraccionamiento + dirección desde el JSON-LD.
  let desarrollo = ''
  let direccion = ''
  const ld = html.match(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/i)
  if (ld) {
    try {
      const j = JSON.parse(ld[1])
      desarrollo = String(j.name ?? '')
      const a = j.address ?? {}
      direccion = [a.streetAddress, a.addressLocality].filter(Boolean).join(', ')
    } catch { /* JSON-LD no parseable */ }
  }

  // Cochera común: "Cochera para N autos".
  const coch = html.replace(/<[^>]+>/g, ' ').match(/Cochera\s+para\s+(\d+)\s+autos?/i)
  const estac = coch ? parseInt(coch[1], 10) : null

  const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')

  // Galería completa por modelo: el HTML del listado solo trae la fachada; las
  // demás fotos (sala, cocina, recámaras…) están en el bundle JS de Vite, en
  // objetos con src:`/images/fraccionamientos/<fracc>/modelos/<slug>/…webp`. Se
  // descarga el bundle y se extraen SOLO las de ESTE fraccionamiento (así no se
  // mezcla con otro que reuse el mismo nombre de modelo).
  const imgsPorSlug = new Map<string, string[]>()
  const addImg = (slug: string, path: string) => {
    const full = 'https://bpccasa.com.mx' + path
    const arr = imgsPorSlug.get(slug) ?? []
    if (!arr.includes(full)) arr.push(full)
    imgsPorSlug.set(slug, arr)
  }
  // Fallback: la fachada que ya viene en el HTML del listado. De paso se detecta
  // el slug REAL del fraccionamiento en el path de imágenes: puede diferir del de
  // la URL (ej. URL /kiara-residencial pero imágenes /images/…/kiara/…).
  let imgFracc = fracc
  for (const m of html.matchAll(/\/images\/fraccionamientos\/([a-z0-9-]+)\/modelos\/([a-z0-9-]+)\/[^"'\s?]+\.(?:webp|jpe?g|png)/gi)) {
    if (!imgFracc || imgFracc === fracc) imgFracc = m[1].toLowerCase()
    addImg(m[2].toLowerCase(), m[0])
  }
  let jsText = ''
  try {
    const jsRef = html.match(/<script[^>]*src="(\/assets\/[^"]+\.js)"/i)?.[1]
    if (jsRef && imgFracc) {
      const jsRes = await fetch('https://bpccasa.com.mx' + jsRef, { headers: BROWSER_HEADERS })
      if (jsRes.ok) {
        jsText = await jsRes.text()
        const reJs = new RegExp(`/images/fraccionamientos/${imgFracc}/modelos/([a-z0-9-]+)/[^"'\\\`?\\s]+\\.(?:webp|jpe?g|png)`, 'gi')
        const nuevas = new Map<string, string[]>()
        for (const m of jsText.matchAll(reJs)) {
          const slug = m[1].toLowerCase()
          const arr = nuevas.get(slug) ?? []
          if (!arr.includes(m[0])) arr.push(m[0])
          nuevas.set(slug, arr)
        }
        // El bundle trae la galería completa → reemplaza la fachada suelta.
        for (const [slug, paths] of nuevas) {
          paths.sort()  // 01-fachada, 02-…, orden natural con fachada primero
          imgsPorSlug.set(slug, paths.map(p => 'https://bpccasa.com.mx' + p))
        }
      }
    }
  } catch { /* si falla el bundle, queda al menos la fachada del HTML */ }

  // Texto plano (sin svg ni tags) para leer las tarjetas.
  const texto = html.replace(/<svg[\s\S]*?<\/svg>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
  // El precio (y la palabra "Desde") son OPCIONALES: algunos modelos muestran
  // "$1,673,000 MXN" sin "Desde", y otros no traen precio (ej. Tulipán). Se ancla
  // en los specs (m²/recámaras/baños), que sí traen todas las tarjetas, para no
  // perder modelos.
  const re = /([A-Za-zÁÉÍÓÚáéíóúñÑ]+)\s+(?:(?:Desde\s+)?\$([\d,]+)\s*MXN\s+)?([\d.]+)\s*m²\s+(\d+)\s*rec[aá]maras?\s+([\d.]+)\s*ba[nñ]os?/gi
  let mm: RegExpExecArray | null
  const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  while ((mm = re.exec(texto)) !== null) {
    const nombre = mm[1].trim()
    const precio = mm[2] ? (parseInt(mm[2].replace(/,/g, ''), 10) || 0) : 0
    const m2raw = mm[3]                       // "136.10" (para emparejar en el JS)
    const m2 = String(Math.round(parseFloat(m2raw)))
    const recamaras = parseInt(mm[4], 10) || null
    const banoF = parseFloat(mm[5])
    const banos = Math.floor(banoF)
    const mediosBanos = (banoF - Math.floor(banoF)) >= 0.5 ? 1 : null

    // Terreno: el bundle JS tiene {nombre:`X`,terreno:`A m²`,m2:`B m²`,…}. Se
    // empareja por nombre + m² de construcción (único: otro fraccionamiento
    // reusa el nombre "Lisboa" pero con otro m²), para no tomar el terreno ajeno.
    let m2Terreno: string | null = null
    if (jsText) {
      const reT = new RegExp('nombre:`' + escRe(nombre) + '`,\\s*terreno:`([\\d.]+)\\s*m²`,\\s*m2:`' + escRe(m2raw) + '\\s*m²`', 'i')
      const tm = jsText.match(reT)
      if (tm) m2Terreno = String(Math.round(parseFloat(tm[1])))
    }

    modelos.push({
      nombre, precio, recamaras, banos, mediosBanos, estacionamientos: estac,
      m2, m2Terreno, imagenes: imgsPorSlug.get(norm(nombre)) ?? [], direccion, desarrollo,
    })
  }
  return modelos
}

// ── Sadasi (sadasi.com) — parser multi-modelo ────────────────────────────
// Soporta páginas de DESARROLLO (2 segmentos: /{ciudad-estado}/{desarrollo})
// que listan varios modelos. Para páginas de modelo individual (3 segmentos)
// devuelve [] y el flujo genérico ya maneja el resto (ver bloque SADASI más
// abajo en serve()).
//
// SADASI embebe un array de productos en un bloque <script> como JSON plano;
// los campos clave son: model_name, price, square_meters_of_construction,
// square_meters_of_land, number_of_bedrooms, number_of_bathrooms,
// parking_spaces. Las imágenes están en Firebase Storage.
function parseSadasiModelos(html: string, url: string): VinteModelo[] {
  try {
    const u = new URL(url)
    if (!/(^|\.)sadasi\.com$/i.test(u.hostname)) return []
    const segs = u.pathname.split('/').filter(Boolean)
    // Páginas de modelo individual (3 segmentos) → flujo genérico
    if (segs.length !== 2) return []
  } catch { return [] }

  const segs = new URL(url).pathname.split('/').filter(Boolean)
  const ciudadEstado = segs[0]   // ej. "queretaro-queretaro"
  const desarrolloSlug = segs[1] // ej. "ex-hacienda-el-jacal"
  const desarrolloNombre = tituloModelo(desarrolloSlug.replace(/-/g, ' '))
  const ciudadNombre = tituloModelo(ciudadEstado.replace(/-/g, ' ').split(' ').slice(0, -1).join(' ') || ciudadEstado.replace(/-/g, ' '))
  const direccionBase = `${desarrolloNombre}, ${ciudadNombre}`

  // ── Pre-index: todas las imágenes Firebase agrupadas por product_id ──────
  // Las URLs de Firebase tienen el formato:
  //   /v0/b/sadasi-integraciones.appspot.com/o/products%2F{PRODUCT_ID}%2F...
  // Agrupar por product_id permite recuperar TODAS las fotos de cada modelo
  // desde el HTML completo sin depender del tamaño del snippet local.
  // Palabras clave en la URL de Firebase que indican imagen NO es foto de la
  // propiedad: banners promocionales, concursos, logos de marca, etc.
  // Nota: "ganar" cubre "gana-un-millon", "ganar-premio", etc.
  //       "modelo-" NO se filtra porque es la fachada principal de cada modelo.
  const SADASI_JUNK = /concurso|sorteo|ganar?[-_%]|participa|promo[-_%]|banner[-_%]|campa[nñ]|publicidad|newsletter|flyer[-_%]|evento[-_%]/i
  const imgsByProductId = new Map<string, string[]>()
  for (const m of html.matchAll(/https?:\/\/firebasestorage\.googleapis\.com\/[^\s"'<>\\]+/gi)) {
    const raw = m[0].replace(/\\u0026/gi, '&').replace(/\\\//g, '/').replace(/&amp;/gi, '&')
    const idM = raw.match(/products(?:%2F|\/)([a-zA-Z0-9]{15,})/i)
    if (!idM) continue
    const pathPart = raw.split('?')[0]
    if (!/\.(jpg|jpeg|png|webp)/i.test(pathPart)) continue
    // Excluir imágenes promocionales/banners
    if (SADASI_JUNK.test(decodeURIComponent(pathPart))) continue
    const productId = idM[1]
    const cleaned = limpiarUrlImg(raw)
    if (!cleaned) continue
    if (!imgsByProductId.has(productId)) imgsByProductId.set(productId, [])
    const arr = imgsByProductId.get(productId)!
    if (!arr.includes(cleaned)) arr.push(cleaned)
  }

  // Dado un fragmento de texto (cerca de un modelo), extrae su product_id y
  // devuelve TODAS las imágenes de ese producto del índice completo.
  function imgsParaContexto(ctx: string): string[] {
    const m = ctx.match(/products(?:%2F|\/)([a-zA-Z0-9]{15,})/i)
    if (!m) return []
    return imgsByProductId.get(m[1]) ?? []
  }

  // ── RUTA 1: JSON embebido en <script> ──────────────────────────────────
  // SADASI inyecta los datos de cada modelo como JSON en el HTML (Remix/SSR).
  const modelos: VinteModelo[] = []
  const jsonBlocks = html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)
  for (const block of jsonBlocks) {
    const src = block[1]
    if (!src.includes('model_name') && !src.includes('square_meters_of_construction')) continue
    for (const objMatch of src.matchAll(/\{[^{}]*"model_name"[^{}]*\}/g)) {
      try {
        const dec = decodeEntities(objMatch[0]).replace(/\\u0026/gi, '&').replace(/\\\//g, '/')
        const obj = JSON.parse(dec)
        const nombre = String(obj.model_name ?? obj.name ?? '').trim()
        if (!nombre) continue
        const precio = parseNum(obj.price ?? obj.listing_price ?? 0) ?? 0
        const m2 = obj.square_meters_of_construction
          ? String(Math.round(parseFloat(obj.square_meters_of_construction))) : null
        const m2Terreno = obj.square_meters_of_land
          ? String(Math.round(parseFloat(obj.square_meters_of_land))) : null
        const recamaras = obj.number_of_bedrooms != null ? parseInt(obj.number_of_bedrooms, 10) : null
        const banos = obj.number_of_bathrooms != null ? parseFloat(obj.number_of_bathrooms) : null
        const estacionamientos = obj.parking_spaces != null ? parseInt(obj.parking_spaces, 10) : null

        // Contexto amplio alrededor del objeto para encontrar el product_id
        const ctxStart = Math.max(0, objMatch.index! - 200)
        const ctxEnd = Math.min(src.length, objMatch.index! + objMatch[0].length + 1000)
        const ctx = src.slice(ctxStart, ctxEnd)
        // Si el product_id está en el JSON mismo (campo "id" o similar), usarlo primero
        const productIdFromJson = String(obj.id ?? obj.product_id ?? obj.firebase_id ?? '').trim()
        const imgs = (productIdFromJson && imgsByProductId.has(productIdFromJson))
          ? imgsByProductId.get(productIdFromJson)!
          : imgsParaContexto(ctx)

        if (!modelos.some(m => m.nombre.toLowerCase() === nombre.toLowerCase())) {
          modelos.push({ nombre, precio, recamaras, banos: banos ? Math.floor(banos) : null,
            estacionamientos, m2, m2Terreno, imagenes: imgs, direccion: direccionBase, desarrollo: desarrolloNombre })
        }
      } catch { /* JSON malformado — continuar */ }
    }
  }
  if (modelos.length > 0) return modelos

  // ── RUTA 2: HTML — enlaces a modelos (/ciudad-estado/desarrollo/modelo) ──
  const linkPat = new RegExp(`href=["']\\/${ciudadEstado}\\/${desarrolloSlug}\\/([a-z0-9][a-z0-9-]*)["']`, 'gi')
  const slugsSeen = new Set<string>()
  for (const m of html.matchAll(linkPat)) slugsSeen.add(m[1])
  if (slugsSeen.size === 0) return []

  // Todos los índices de cada ocurrencia del href para delimitar secciones
  const hrefOccurrences: { slug: string; idx: number }[] = []
  for (const slug of slugsSeen) {
    let pos = 0
    const needle = `/${ciudadEstado}/${desarrolloSlug}/${slug}`
    while (true) {
      const i = html.indexOf(needle, pos)
      if (i === -1) break
      hrefOccurrences.push({ slug, idx: i })
      pos = i + 1
    }
  }
  hrefOccurrences.sort((a, b) => a.idx - b.idx)

  for (let i = 0; i < hrefOccurrences.length; i++) {
    const { slug, idx } = hrefOccurrences[i]
    // Tomar la sección desde antes de este href hasta antes del siguiente
    const secStart = Math.max(0, idx - 600)
    const nextIdx = hrefOccurrences[i + 1]?.idx ?? html.length
    const secEnd = Math.min(html.length, Math.max(idx + 4000, nextIdx))
    const sec = html.slice(secStart, secEnd)
    if (/AGOTADO/i.test(sec.slice(0, 1500))) continue

    const precioM = sec.match(/\$\s*([\d,]+(?:,\d{3})+)/)
    const precio = precioM ? parseInt(precioM[1].replace(/,/g, ''), 10) : 0

    const tituloM = sec.match(/<h[1-6][^>]*>(?:<[^>]+>)?([^<]{2,60}?)(?:<\/[^>]+>)?<\/h[1-6]>/i)
    const nombreRaw = tituloM ? decodeEntities(tituloM[1]).trim() : ''
    const nombre = nombreRaw.replace(/^Casa\s+modelo\s+/i, '').trim()
      || tituloModelo(slug.replace(/-/g, ' '))

    const m2Raw = sec.match(/([\d.]+)\s*m[²2]/i)
    const m2 = m2Raw ? String(Math.round(parseFloat(m2Raw[1]))) : null
    const recM = sec.match(/(\d)\s*[Rr]ec[aá]mara/i)
    const banM = sec.match(/([\d.]+)\s*[Bb]a[ñn]o/i)
    const estM = sec.match(/(\d)\s*[Ee]stacionamiento/i)

    // Imágenes: product_id del contexto → todas las fotos del producto
    const imgs = imgsParaContexto(sec)

    if (!modelos.some(m => m.nombre.toLowerCase() === nombre.toLowerCase())) {
      modelos.push({
        nombre,
        precio,
        recamaras: recM ? parseInt(recM[1], 10) : null,
        banos: banM ? Math.floor(parseFloat(banM[1])) : null,
        estacionamientos: estM ? parseInt(estM[1], 10) : null,
        m2,
        imagenes: imgs,
        direccion: direccionBase,
        desarrollo: desarrolloNombre,
      })
    }
  }
  return modelos
}

// ── Terrasoles Residencial (terrasolesresidencial.mx) — WordPress/Elementor ──
// /prototipos/casas/ y /prototipos/departamentos/ listan TODOS los modelos en
// una sola página (no hay página individual por modelo). Cada uno vive en un
// bloque <div class="proto-card">…</div> con markup propio del sitio (clases
// proto-*, no un theme genérico), así que se parsea con selectores de texto
// dedicados en vez del flujo genérico de specs.
//
// Dentro de cada tarjeta, "proto-galeria" viene DESPUÉS de "proto-planos" (los
// planos arquitectónicos PLANTA BAJA/ALTA) en el HTML — se usa esa posición
// para quedarse solo con las fotos reales y no mezclar dibujos de planos como
// si fueran fotos de la propiedad.
function parseTerrasolesModelos(html: string, url: string): VinteModelo[] {
  try {
    if (!/(^|\.)terrasolesresidencial\.mx$/i.test(new URL(url).hostname)) return []
  } catch { return [] }

  const desarrollo = 'Terrasoles Residencial'
  const direccion = 'Terrasoles Residencial, Nuevo Querétaro, Querétaro'

  const modelos: VinteModelo[] = []
  const marcadores = [...html.matchAll(/<div class="proto-card">/g)]

  for (let i = 0; i < marcadores.length; i++) {
    const inicio = marcadores[i].index!
    const fin = i + 1 < marcadores.length ? marcadores[i + 1].index! : html.length
    const tarjeta = html.slice(inicio, fin)

    const nombre = decodeEntities(tarjeta.match(/<h3>([^<]+)<\/h3>/)?.[1] ?? '').trim()
    if (!nombre) continue

    const m2M = tarjeta.match(/proto-m2["'][^>]*>\s*<strong>([\d.]+)\s*m/i)
    const m2 = m2M ? String(Math.round(parseFloat(m2M[1]))) : null

    const precioM = tarjeta.match(/class="num">\s*\$\s*([\d,]+)/)
    const precio = precioM ? parseInt(precioM[1].replace(/,/g, ''), 10) : 0

    let recamaras: number | null = null, banos: number | null = null, mediosBanos: number | null = null
    let estacionamientos: number | null = null
    for (const spec of tarjeta.matchAll(/<div class="val">([^<]*)<\/div>\s*<div class="lab">([\s\S]*?)<\/div>/g)) {
      const valor = spec[1].trim()
      const etiqueta = spec[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase()
      if (etiqueta.includes('recámara') || etiqueta.includes('recamara')) {
        recamaras = parseInt(valor, 10) || null
      } else if (etiqueta.includes('baño')) {
        const f = parseFloat(valor)
        if (!isNaN(f)) { banos = Math.floor(f); mediosBanos = (f - Math.floor(f)) >= 0.5 ? 1 : null }
      } else if (etiqueta.includes('estacionamiento') || etiqueta.includes('cajon') || etiqueta.includes('cajón')) {
        estacionamientos = parseInt(valor, 10) || null
      }
    }

    // Solo la galería de fotos reales, nunca los planos (que van antes en el HTML).
    const idxGaleria = tarjeta.indexOf('proto-galeria')
    const imagenes: string[] = []
    if (idxGaleria !== -1) {
      for (const m of tarjeta.slice(idxGaleria).matchAll(/data-back="([^"]+)"/g)) {
        if (!imagenes.includes(m[1])) imagenes.push(m[1])
      }
    }

    modelos.push({
      nombre, precio, recamaras, banos, mediosBanos, estacionamientos,
      m2, m2Terreno: null, imagenes, direccion, desarrollo,
    })
  }

  return modelos
}

// ── Ruba (ruba.mx) — CMS Strapi vía API pública ───────────────────────────
// URLs tipo /ruba-casa/{ciudad}/{desarrollo} — ej. /ruba-casa/queretaro/paseo-de-santiago.
// El HTML de la página es un shell de Next.js App Router: los datos reales
// (modelos, precios, galería) NO están ahí, se piden en el navegador a la API
// pública de su CMS Strapi (cms.ruba.mx). Por eso esta función NO recibe
// `html` — hace su propio fetch a esa API directo, igual que TuFicha.
//
// OJO: el mismo nombre de desarrollo se repite en varias ciudades (ej. "Paseo
// de Santiago" existe en Mexicali Y Querétaro, como desarrollos distintos) —
// por eso el filtro de la API va por ruba_api_desarrollo Y por el slug de la
// ciudad a la vez; filtrar solo por desarrollo puede traer el de otra ciudad.
async function buscarRubaDesarrollo(url: string): Promise<{ modelos: VinteModelo[]; tipo: 'casa' | 'departamento' | null }> {
  const vacio = { modelos: [] as VinteModelo[], tipo: null as 'casa' | 'departamento' | null }
  let ciudadSlug = '', desarrolloSlug = ''
  try {
    const u = new URL(url)
    if (!/(^|\.)ruba\.mx$/i.test(u.hostname)) return vacio
    const segs = u.pathname.split('/').filter(Boolean)
    // segs = ['ruba-casa', '{ciudad}', '{desarrollo}']
    if (segs.length < 3 || segs[0] !== 'ruba-casa') return vacio
    ciudadSlug = segs[1]
    desarrolloSlug = segs[2]
  } catch { return vacio }

  const qs = new URLSearchParams({
    'filters[ruba_api_desarrollo][$eq]': desarrolloSlug,
    'filters[ciudad][slug][$eq]': ciudadSlug,
    'populate[Modelos]': '*',
    'populate[Extracto]': '*',
    'populate[ciudad]': '*',
    'populate[tipo]': '*',
  })
  // Galeria es una relación anidada: necesita su propio populate profundo, no
  // alcanza con populate=* (Strapi solo popula un nivel por default).
  const qsConGaleria = qs.toString() + '&populate[Galeria][populate]=*'

  let registro: any
  try {
    const res = await fetch(`https://cms.ruba.mx/api/casas?${qsConGaleria}`, { headers: BROWSER_HEADERS })
    if (!res.ok) return vacio
    const json = await res.json()
    registro = json?.data?.[0]
  } catch (e) {
    console.error('[importar-propiedad] error consultando API de Ruba:', e)
    return vacio
  }
  if (!registro) return vacio

  const a = registro.attributes ?? {}
  const desarrollo = String(a.Titulo_Principal ?? desarrolloSlug)
  const ciudadNombre = String(a.ciudad?.data?.attributes?.Nombre ?? ciudadSlug)
  const direccion = `${desarrollo}, ${ciudadNombre}`

  // Specs: Ruba los guarda a nivel DESARROLLO (Extracto), no por modelo — todos
  // los modelos de un mismo desarrollo comparten recámaras/baños/cochera.
  const ext = a.Extracto ?? {}
  const recamaras = ext.Recamaras != null ? conteo(parseNum(ext.Recamaras), TOPE.recamaras) : null
  const banoF = ext.Banos != null ? parseFloat(String(ext.Banos)) : null
  const banos = banoF != null && !isNaN(banoF) ? Math.floor(banoF) : null
  const mediosBanos = banoF != null && !isNaN(banoF) && (banoF - Math.floor(banoF)) >= 0.5 ? 1 : null
  const estacionamientos = ext.Cochera != null ? conteo(parseNum(ext.Cochera), TOPE.estacionamientos) : null

  // Galería del desarrollo (amenidades/fachada) — Ruba no publica fotos por
  // modelo individual, todos los modelos de un desarrollo comparten galería.
  const imagenes: string[] = (a.Galeria?.Slider?.data ?? [])
    .map((img: any) => img?.attributes?.url ? `https://cms.ruba.mx${img.attributes.url}` : '')
    .filter((u: string) => u)

  const modelos: VinteModelo[] = []
  for (const m of (a.Modelos ?? []) as any[]) {
    const nombre = String(m?.Nombre_modelo ?? '').trim()
    if (!nombre) continue

    // "Desde $1,110,000.00 MXN" → 1110000
    const precioMatch = String(m?.Precio ?? '').match(/\$\s*([\d,]+)/)
    const precio = precioMatch ? parseInt(precioMatch[1].replace(/,/g, ''), 10) : 0

    // "Construcción 47.42 m²" / "Construcción 185 m² | 155.27 m² Habitables"
    const m2Match = String(m?.Medida ?? '').match(/Construcci[oó]n\s*([\d.]+)\s*m/i)
    const m2 = m2Match ? String(Math.round(parseFloat(m2Match[1]))) : null

    modelos.push({ nombre, precio, recamaras, banos, mediosBanos, estacionamientos, m2, m2Terreno: null, imagenes, direccion, desarrollo })
  }

  const tipoNombre = String(a.tipo?.data?.attributes?.Nombre ?? '').toLowerCase()
  const tipo: 'casa' | 'departamento' | null = tipoNombre.includes('depart') ? 'departamento' : tipoNombre.includes('casa') ? 'casa' : null

  return { modelos, tipo }
}

// ── Tokko Broker, plantilla clásica "TFW" ───────────────────────────────────
// La usan muchas inmobiliarias mexicanas con su propio dominio (sgbienesraices,
// etc.). Es HTML servido de corrido, no el Next.js de ficha.info: los datos
// vienen en cuadros con etiqueta, que es mucho más confiable que adivinarlos
// del texto libre. Sin esto la ficha entraba sin ubicación ninguna.

const _planoTk = (s: string) =>
  (s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').toLowerCase()

// Estado canónico → cómo puede venir escrito. Incluye municipios y ciudades
// grandes porque Tokko casi nunca escribe el estado: pone "El Marqués" o
// "Guadalajara". Es la misma tabla que usa la app en lib/estados-mexico.ts.
const _ESTADOS_TK: [string, string[]][] = [
  ['Querétaro', ['queretaro', 'qro', 'el marques', 'corregidora', 'san juan del rio', 'tequisquiapan', 'huimilpan', 'pedro escobedo']],
  ['Nuevo León', ['nuevo leon', 'monterrey', 'san pedro garza', 'apodaca', 'santa catarina', 'san nicolas de los garza']],
  ['Jalisco', ['jalisco', 'guadalajara', 'zapopan', 'tlaquepaque', 'tonala', 'puerto vallarta', 'tlajomulco']],
  ['Ciudad de México', ['ciudad de mexico', 'cdmx', 'distrito federal']],
  ['Estado de México', ['estado de mexico', 'edomex', 'toluca', 'naucalpan', 'tlalnepantla', 'ecatepec', 'metepec', 'huixquilucan', 'atizapan']],
  ['Puebla', ['puebla', 'cholula', 'atlixco']],
  ['Guanajuato', ['guanajuato', 'irapuato', 'celaya', 'san miguel de allende', 'leon gto', 'leon, gto']],
  ['Aguascalientes', ['aguascalientes']],
  ['Baja California Sur', ['baja california sur', 'los cabos', 'cabo san lucas', 'san jose del cabo']],
  ['Baja California', ['baja california', 'tijuana', 'mexicali', 'ensenada', 'rosarito']],
  ['Campeche', ['campeche']],
  ['Chiapas', ['chiapas', 'tuxtla', 'san cristobal de las casas']],
  ['Chihuahua', ['chihuahua', 'ciudad juarez', 'cd juarez']],
  ['Coahuila', ['coahuila', 'saltillo', 'torreon', 'monclova', 'piedras negras']],
  ['Colima', ['colima', 'manzanillo']],
  ['Durango', ['durango']],
  ['Guerrero', ['guerrero', 'acapulco', 'chilpancingo', 'zihuatanejo', 'ixtapa']],
  ['Hidalgo', ['hidalgo', 'pachuca', 'tulancingo', 'tizayuca']],
  ['Michoacán', ['michoacan', 'morelia', 'uruapan']],
  ['Morelos', ['morelos', 'cuernavaca', 'jiutepec', 'temixco']],
  ['Nayarit', ['nayarit', 'tepic', 'nuevo vallarta', 'bahia de banderas']],
  ['Oaxaca', ['oaxaca', 'huatulco', 'puerto escondido']],
  ['Quintana Roo', ['quintana roo', 'cancun', 'playa del carmen', 'tulum', 'cozumel', 'riviera maya']],
  ['San Luis Potosí', ['san luis potosi', 'slp']],
  ['Sinaloa', ['sinaloa', 'culiacan', 'mazatlan', 'los mochis']],
  ['Sonora', ['sonora', 'hermosillo', 'ciudad obregon', 'nogales']],
  ['Tabasco', ['tabasco', 'villahermosa']],
  ['Tamaulipas', ['tamaulipas', 'tampico', 'reynosa', 'matamoros', 'nuevo laredo', 'ciudad victoria']],
  ['Tlaxcala', ['tlaxcala', 'apizaco']],
  ['Veracruz', ['veracruz', 'xalapa', 'jalapa', 'boca del rio', 'coatzacoalcos', 'orizaba']],
  ['Yucatán', ['yucatan', 'merida', 'progreso yuc']],
  ['Zacatecas', ['zacatecas', 'fresnillo']],
]
function _estadoTk(texto: string): string {
  const t = ' ' + _planoTk(texto) + ' '
  for (const [estado, variantes] of _ESTADOS_TK) {
    for (const v of variantes) if (t.includes(v)) return estado
  }
  return ''
}

type TokkoFicha = {
  titulo: string; descripcion: string; precio: string; direccion: string; estado: string
  tipoTexto: string; m2: string; m2Terreno: string
  recamaras: number | null; banos: number | null; mediosBanos: number | null
  estacionamientos: number | null; operacion: 'venta' | 'renta' | null; imagenes: string[]
}

function parseTokkoTfw(html: string, url: string): TokkoFicha | null {
  // Sólo las fichas de la plantilla clásica: traen los assets /tfw/ y el cuadro
  // de detalles. Se reconoce por el marcado, no por el dominio, para que sirva
  // con cualquier inmobiliaria que use Tokko.
  const esTokko = /static\.tokkobroker\.com\/tfw\//i.test(html) &&
                  /ficha_detalle_item|lista_superficies/i.test(html)
  if (!esTokko) return null

  // Cuadro "DETALLES DEL INMUEBLE": <b>Etiqueta</b><br/>Valor
  const det: Record<string, string> = {}
  for (const m of html.matchAll(/<div class="ficha_detalle_item">\s*<b>([^<]+)<\/b>\s*<br\s*\/?>\s*([\s\S]*?)<\/div>/gi)) {
    det[_planoTk(m[1]).trim()] = htmlText(m[2]).replace(/\s+/g, ' ').trim()
  }

  // Listas <li>Etiqueta: Valor</li> (superficies e información básica)
  const lista = (id: string): Record<string, string> => {
    const i = html.indexOf('id="' + id + '"')
    if (i < 0) return {}
    const fin = html.indexOf('</ul>', i)
    const out: Record<string, string> = {}
    for (const m of html.slice(i, fin < 0 ? i + 2000 : fin).matchAll(/<li>([\s\S]*?)<\/li>/gi)) {
      const t = htmlText(m[1]).replace(/\s+/g, ' ').trim()
      const p = t.split(/\s*:\s*/)
      if (p.length >= 2) out[_planoTk(p[0]).trim()] = p.slice(1).join(':').trim()
    }
    return out
  }
  const sup = lista('lista_superficies')
  const basica = lista('lista_informacion_basica')

  // Conserva el decimal: un terreno de 67.5 m² no es de 68.
  const num = (v: string | undefined): string => {
    if (!v) return ''
    const n = parseFloat(String(v).replace(/[^\d.,]/g, '').replace(/,/g, ''))
    return isNaN(n) ? '' : String(Math.round(n * 100) / 100)
  }

  // ── Fotos de la galería ──────────────────────────────────────────────────
  // Tokko nombra los archivos de dos formas: "<idPropiedad>_<hash>.jpg" y, en
  // fichas viejas, sólo "<hash>.jpg". Por eso NO se puede exigir el id: eso
  // dejaba un departamento de Zibatá con 0 de sus 10 fotos. Sólo se descarta
  // una foto cuando trae un id distinto al de esta ficha (sería de otra).
  const idFicha = url.match(/\/p\/(\d+)/)?.[1] ?? ''
  const imagenes: string[] = []
  for (const m of html.matchAll(/data-thumb="(https:\/\/static\.tokkobroker\.com\/pictures\/[^"]+)"/gi)) {
    const u = decodeEntities(m[1])
    const idFoto = u.match(/\/pictures\/(\d{1,12})_/)?.[1]
    if (idFoto && idFicha && idFoto !== idFicha) continue
    if (!imagenes.includes(u)) imagenes.push(u)
  }

  // ── Ubicación ────────────────────────────────────────────────────────────
  // El cuadro de detalles da la colonia/fraccionamiento sin más ("Ciudad
  // Meseta"). El municipio y el estado SÓLO están en el alt de las fotos
  // ("...en Ciudad Meseta, Querétaro ..."), y se toman únicamente si vienen
  // pegados después de esa misma ubicación: el pie de página trae la dirección
  // de la OFICINA de la inmobiliaria, y leerla de ahí etiquetaría como de su
  // ciudad las propiedades que esa agencia vende en otros estados.
  const ubic = det['ubicacion'] ?? ''
  const titulo = htmlText(html.match(/class="title-address"[^>]*>([\s\S]*?)<\/div>/i)?.[1] ?? '')
  let lugar = ubic
  if (ubic) {
    for (const m of html.matchAll(/alt="Foto ([^"]+)"/gi)) {
      const alt = decodeEntities(m[1])
      const i = _planoTk(alt).indexOf(_planoTk(ubic))
      if (i < 0) continue
      let resto = alt.slice(i)
      const j = titulo ? _planoTk(resto).indexOf(_planoTk(titulo)) : -1
      if (j > 0) resto = resto.slice(0, j)
      resto = resto.replace(/\s+/g, ' ').replace(/[\s,]+$/, '').trim()
      if (resto.length > ubic.length && resto.length < 90) { lugar = resto; break }
    }
  }
  const estado = _estadoTk(lugar || titulo)

  // Descripción: el HTML viene escapado dentro del div.
  let descripcion = ''
  const dm = html.match(/id="prop-desc"[^>]*>([\s\S]*?)<\/div>/i)
  if (dm) descripcion = htmlText(decodeEntities(dm[1])).replace(/\n{3,}/g, '\n\n').trim()

  // ── Operación y precio, emparejados dentro del mismo bloque ──────────────
  // No basta con buscar la clase suelta en todo el HTML: hay un script con
  // "operation-type-div-renta-temporal" que hacía pasar una VENTA de 2.8
  // millones por una renta.
  const ops: { op: 'venta' | 'renta'; precio: string }[] = []
  for (const m of html.matchAll(/operation-type-div[^>]*>([^<]*)<[\s\S]{0,400}?operation-val[^>]*>\s*<span>\s*(?:MXN|MN|USD|\$)?\s*([\d.,]*)/gi)) {
    const etiqueta = _planoTk(htmlText(m[1]))
    const op = etiqueta.includes('venta') ? 'venta'
             : (etiqueta.includes('renta') || etiqueta.includes('alquiler')) ? 'renta' : null
    if (op) ops.push({ op, precio: num(m[2]) })
  }
  // Si la publican en venta y en renta, manda la venta (es como se carga aquí).
  const elegida = ops.find(o => o.op === 'venta') ?? ops[0] ?? null

  return {
    titulo,
    descripcion,
    precio: elegida?.precio ?? '',
    // "Ciudad Meseta, Querétaro" — sin repetir el estado si el lugar ya lo trae.
    direccion: [lugar, estado].filter(Boolean)
      .filter((v, i, a) => i === 0 || !_planoTk(a[0]).includes(_planoTk(v))).join(', '),
    estado,
    tipoTexto: det['tipo de inmueble'] ?? '',
    // "Total construido" es lo que va en construcción, no la superficie
    // cubierta ni la del terreno.
    m2: num(sup['total construido'] ?? det['total construido']),
    m2Terreno: num(sup['terreno'] ?? det['terreno']),
    recamaras: conteo(parseNum(basica['recamaras'] ?? det['recamaras']), TOPE.recamaras),
    banos: conteo(parseNum(basica['banos'] ?? det['banos']), TOPE.banos),
    mediosBanos: conteo(parseNum(basica['medios banos'] ?? det['medios banos']), TOPE.mediosBanos),
    estacionamientos: conteo(parseNum(basica['estacionamientos']), TOPE.estacionamientos),
    operacion: elegida?.op ?? null,
    imagenes,
  }
}

// ── JSON-LD (schema.org) ──────────────────────────────────────────────────
// Lamudi y muchos otros portales publican los datos en bloques
// <script type="application/ld+json">. Devuelve todos los nodos aplanados.
function extractJsonLdNodes(html: string): any[] {
  const out: any[] = []
  const blocks = html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)
  const walk = (o: any) => {
    if (!o || typeof o !== 'object') return
    if (Array.isArray(o)) { o.forEach(walk); return }
    out.push(o)
    if (o['@graph']) walk(o['@graph'])
  }
  for (const b of blocks) {
    try { walk(JSON.parse(b[1].trim())) } catch { /* ignore malformed */ }
  }
  return out
}

function ldType(node: any): string {
  const t = node?.['@type']
  return Array.isArray(t) ? t.join(' ') : String(t ?? '')
}

// Normaliza una etiqueta a minúsculas sin acentos ni signos: "Recámaras" → "recamaras".
function normLabel(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z ]/g, '').replace(/\s+/g, ' ').trim()
}

// Strips thousands separators from a raw number string (supports 4.080 and 4,080).
function stripThousands(s: string): string {
  if (/^\d{1,3}(\.\d{3})+$/.test(s.trim())) return s.replace(/\./g, '')
  return s.replace(/,/g, '')
}

// Texto visible de la página, sin scripts, estilos ni etiquetas. Buscar sobre
// esto (y no sobre el HTML crudo) evita que un nombre de archivo o una clase
// CSS haga match: en gpvivienda.com, "construccion.svg" era el ícono de OTRA
// casa listada más abajo y el importador le robaba los m² a esa.
function textoPlano(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
}

// Superficies de construcción y terreno a partir del texto visible.
//
// Hay dos formatos en la calle y son ambiguos entre sí:
//   valor→etiqueta:  "122 m² Constr. 108 m² Terreno"     (gpvivienda)
//   etiqueta→valor:  "Construcción 180 m² Terreno 200 m²" (portales clásicos)
// Leer el primero con la regla del segundo (o al revés) devuelve el número de la
// otra superficie. Como una misma página es consistente, se cuenta cuál de las
// dos formas aparece más y se usa esa para ambas superficies.
const RE_POST = /([\d,.]+)\s*m[²2][^\d]{0,15}?(constr(?:\.|u)|terreno)/gi
const RE_PRE  = /(constr(?:\.|ucci[oó]n|uido)|terreno)[^\d]{0,25}([\d,.]+)\s*m[²2]/gi

function superficies(texto: string): { constr: string | null; terreno: string | null } {
  const post = [...texto.matchAll(RE_POST)].map(m => ({ etq: m[2].toLowerCase(), val: m[1] }))
  const pre  = [...texto.matchAll(RE_PRE)].map(m => ({ etq: m[1].toLowerCase(), val: m[2] }))
  const usar = post.length >= pre.length ? post : pre
  const primero = (p: string) => usar.find(x => x.etq.startsWith(p))?.val ?? null
  return { constr: primero('constr'), terreno: primero('terreno') }
}

function firstInt(v: unknown): number | null {
  if (v == null) return null
  const s = String(v)
  // Miles con separador punto o coma: "4.080", "4,080", "1.234.567"
  const th = s.match(/\d{1,3}(?:[,.]\d{3})+/)
  if (th) return parseInt(th[0].replace(/[,.]/g, ''), 10)
  // Entero simple
  const m = s.match(/\d+/)
  return m ? parseInt(m[0], 10) : null
}

// Extrae el "cuadro de características" como mapa etiqueta→valor.
// Cubre dos patrones muy comunes:
//  a) "Etiqueta: <valor numérico>" dentro de un nodo (Tokko/reval, Inmobay <li>)
//  b) wpsight (gminmobiliaria): <div class="listing-details-label">Etiqueta</div>
//     … <div class="listing-details-value">valor</div>
function extractSpecs(dhtml: string): Record<string, string> {
  const specs: Record<string, string> = {}
  for (const m of dhtml.matchAll(/>\s*([A-Za-zÁÉÍÓÚáéíóúñÑ.\s]{3,28}?)\s*:\s*([0-9][^<]{0,28})</g)) {
    const k = normLabel(m[1])
    if (k && !(k in specs)) specs[k] = m[2].trim()
  }
  for (const m of dhtml.matchAll(/listing-details-label["'][^>]*>\s*([^<]+?)\s*<[\s\S]{0,160}?listing-details-value["'][^>]*>\s*([^<]+?)\s*</gi)) {
    const k = normLabel(m[1])
    if (k) specs[k] = m[2].trim()
  }
  return specs
}

const BROWSER_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'es-MX,es;q=0.9,en;q=0.5',
}

// User-Agent de Googlebot. Algunos portales protegidos por AWS WAF (pincali.com)
// o firewalls que sólo miran el UA dejan pasar a los buscadores con el HTML
// completo prerenderizado (con JSON-LD, og tags, etc.). Se usa como capa de
// respaldo cuando el fetch normal choca con un desafío anti-bot.
const BOT_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'es-MX,es;q=0.9,en;q=0.5',
}

// Certificados intermedios/raíz que algunos portales NO envían en su cadena TLS,
// haciendo que Deno los rechace ("UnknownIssuer"). Inmobay (*.inmobay.com) está
// firmado por "Sectigo Public Server Authentication CA DV R36" pero su servidor
// manda un intermedio equivocado. Se agregan como CA de confianza ADICIONAL
// (no reemplazan las raíces por defecto), así el resto de sitios no se afecta.
const EXTRA_CA_CERTS = [
`-----BEGIN CERTIFICATE-----
MIIGTDCCBDSgAwIBAgIQOXpmzCdWNi4NqofKbqvjsTANBgkqhkiG9w0BAQwFADBf
MQswCQYDVQQGEwJHQjEYMBYGA1UEChMPU2VjdGlnbyBMaW1pdGVkMTYwNAYDVQQD
Ey1TZWN0aWdvIFB1YmxpYyBTZXJ2ZXIgQXV0aGVudGljYXRpb24gUm9vdCBSNDYw
HhcNMjEwMzIyMDAwMDAwWhcNMzYwMzIxMjM1OTU5WjBgMQswCQYDVQQGEwJHQjEY
MBYGA1UEChMPU2VjdGlnbyBMaW1pdGVkMTcwNQYDVQQDEy5TZWN0aWdvIFB1Ymxp
YyBTZXJ2ZXIgQXV0aGVudGljYXRpb24gQ0EgRFYgUjM2MIIBojANBgkqhkiG9w0B
AQEFAAOCAY8AMIIBigKCAYEAljZf2HIz7+SPUPQCQObZYcrxLTHYdf1ZtMRe7Yeq
RPSwygz16qJ9cAWtWNTcuICc++p8Dct7zNGxCpqmEtqifO7NvuB5dEVexXn9RFFH
12Hm+NtPRQgXIFjx6MSJcNWuVO3XGE57L1mHlcQYj+g4hny90aFh2SCZCDEVkAja
EMMfYPKuCjHuuF+bzHFb/9gV8P9+ekcHENF2nR1efGWSKwnfG5RawlkaQDpRtZTm
M64TIsv/r7cyFO4nSjs1jLdXYdz5q3a4L0NoabZfbdxVb+CUEHfB0bpulZQtH1Rv
38e/lIdP7OTTIlZh6OYL6NhxP8So0/sht/4J9mqIGxRFc0/pC8suja+wcIUna0HB
pXKfXTKpzgis+zmXDL06ASJf5E4A2/m+Hp6b84sfPAwQ766rI65mh50S0Di9E3Pn
2WcaJc+PILsBmYpgtmgWTR9eV9otfKRUBfzHUHcVgarub/XluEpRlTtZudU5xbFN
xx/DgMrXLUAPaI60fZ6wA+PTAgMBAAGjggGBMIIBfTAfBgNVHSMEGDAWgBRWc1hk
lfmSGrASKgRieaFAFYghSTAdBgNVHQ4EFgQUaMASFhgOr872h6YyV6NGUV3LBycw
DgYDVR0PAQH/BAQDAgGGMBIGA1UdEwEB/wQIMAYBAf8CAQAwHQYDVR0lBBYwFAYI
KwYBBQUHAwEGCCsGAQUFBwMCMBsGA1UdIAQUMBIwBgYEVR0gADAIBgZngQwBAgEw
VAYDVR0fBE0wSzBJoEegRYZDaHR0cDovL2NybC5zZWN0aWdvLmNvbS9TZWN0aWdv
UHVibGljU2VydmVyQXV0aGVudGljYXRpb25Sb290UjQ2LmNybDCBhAYIKwYBBQUH
AQEEeDB2ME8GCCsGAQUFBzAChkNodHRwOi8vY3J0LnNlY3RpZ28uY29tL1NlY3Rp
Z29QdWJsaWNTZXJ2ZXJBdXRoZW50aWNhdGlvblJvb3RSNDYucDdjMCMGCCsGAQUF
BzABhhdodHRwOi8vb2NzcC5zZWN0aWdvLmNvbTANBgkqhkiG9w0BAQwFAAOCAgEA
YtOC9Fy+TqECFw40IospI92kLGgoSZGPOSQXMBqmsGWZUQ7rux7cj1du6d9rD6C8
ze1B2eQjkrGkIL/OF1s7vSmgYVafsRoZd/IHUrkoQvX8FZwUsmPu7amgBfaY3g+d
q1x0jNGKb6I6Bzdl6LgMD9qxp+3i7GQOnd9J8LFSietY6Z4jUBzVoOoz8iAU84OF
h2HhAuiPw1ai0VnY38RTI+8kepGWVfGxfBWzwH9uIjeooIeaosVFvE8cmYUB4TSH
5dUyD0jHct2+8ceKEtIoFU/FfHq/mDaVnvcDCZXtIgitdMFQdMZaVehmObyhRdDD
4NQCs0gaI9AAgFj4L9QtkARzhQLNyRf87Kln+YU0lgCGr9HLg3rGO8q+Y4ppLsOd
unQZ6ZxPNGIfOApbPVf5hCe58EZwiWdHIMn9lPP6+F404y8NNugbQixBber+x536
WrZhFZLjEkhp7fFXf9r32rNPfb74X/U90Bdy4lzp3+X1ukh1BuMxA/EEhDoTOS3l
7ABvc7BYSQubQ2490OcdkIzUh3ZwDrakMVrbaTxUM2p24N6dB+ns2zptWCva6jzW
r8IWKIMxzxLPv5Kt3ePKcUdvkBU/smqujSczTzzSjIoR5QqQA6lN1ZRSnuHIWCvh
JEltkYnTAH41QJ6SAWO66GrrUESwN/cgZzL4JLEqz1Y=
-----END CERTIFICATE-----`,
`-----BEGIN CERTIFICATE-----
MIIFijCCA3KgAwIBAgIQdY39i658BwD6qSWn4cetFDANBgkqhkiG9w0BAQwFADBf
MQswCQYDVQQGEwJHQjEYMBYGA1UEChMPU2VjdGlnbyBMaW1pdGVkMTYwNAYDVQQD
Ey1TZWN0aWdvIFB1YmxpYyBTZXJ2ZXIgQXV0aGVudGljYXRpb24gUm9vdCBSNDYw
HhcNMjEwMzIyMDAwMDAwWhcNNDYwMzIxMjM1OTU5WjBfMQswCQYDVQQGEwJHQjEY
MBYGA1UEChMPU2VjdGlnbyBMaW1pdGVkMTYwNAYDVQQDEy1TZWN0aWdvIFB1Ymxp
YyBTZXJ2ZXIgQXV0aGVudGljYXRpb24gUm9vdCBSNDYwggIiMA0GCSqGSIb3DQEB
AQUAA4ICDwAwggIKAoICAQCTvtU2UnXYASOgHEdCSe5jtrch/cSV1UgrJnwUUxDa
ef0rty2k1Cz66jLdScK5vQ9IPXtamFSvnl0xdE8H/FAh3aTPaE8bEmNtJZlMKpnz
SDBh+oF8HqcIStw+KxwfGExxqjWMrfhu6DtK2eWUAtaJhBOqbchPM8xQljeSM9xf
iOefVNlI8JhD1mb9nxc4Q8UBUQvX4yMPFF1bFOdLvt30yNoDN9HWOaEhUTCDsG3X
ME6WW5HwcCSrv0WBZEMNvSE6Lzzpng3LILVCJ8zab5vuZDCQOc2TZYEhMbUjUDM3
IuM47fgxMMxF/mL50V0yeUKH32rMVhlATc6qu/m1dkmU8Sf4kaWD5QazYw6A3OAS
VYCmO2a0OYctyPDQ0RTp5A1NDvZdV3LFOxxHVp3i1fuBYYzMTYCQNFu31xR13NgE
SJ/AwSiItOkcyqex8Va3e0lMWeUgFaiEAin6OJRpmkkGj80feRQXEgyDet4fsZfu
+Zd4KKTIRJLpfSYFplhym3kT2BFfrsU4YjRosoYwjviQYZ4ybPUHNs2iTG7sijbt
8uaZFURww3y8nDnAtOFr94MlI1fZEoDlSfB1D++N6xybVCi0ITz8fAr/73trdf+L
HaAZBav6+CuBQug4urv7qv094PPK306Xlynt8xhW6aWWrL3DkJiy4Pmi1KZHQ3xt
zwIDAQABo0IwQDAdBgNVHQ4EFgQUVnNYZJX5khqwEioEYnmhQBWIIUkwDgYDVR0P
AQH/BAQDAgGGMA8GA1UdEwEB/wQFMAMBAf8wDQYJKoZIhvcNAQEMBQADggIBAC9c
mTz8Bl6MlC5w6tIyMY208FHVvArzZJ8HXtXBc2hkeqK5Duj5XYUtqDdFqij0lgVQ
YKlJfp/imTYpE0RHap1VIDzYm/EDMrraQKFz6oOht0SmDpkBm+S8f74TlH7Kph52
gDY9hAaLMyZlbcp+nv4fjFg4exqDsQ+8FxG75gbMY/qB8oFM2gsQa6H61SilzwZA
Fv97fRheORKkU55+MkIQpiGRqRxOF3yEvJ+M0ejf5lG5Nkc/kLnHvALcWxxPDkjB
JYOcCj+esQMzEhonrPcibCTRAUH4WAP+JWgiH5paPHxsnnVI84HxZmduTILA7rpX
DhjvLpr3Etiga+kFpaHpaPi8TD8SHkXoUsCjvxInebnMMTzD9joiFgOgyY9mpFui
TdaBJQbpdqQACj7LzTWb4OE4y2BThihCQRxEV+ioratF4yUQvNs+ZUH7G6aXD+u5
dHn5HrwdVw1Hr8Mvn4dGp+smWg9WY7ViYG4A++MnESLn/pmPNPW56MORcr3Ywx65
LvKRRFHQV80MNNVIIb/bE/FmJUNS0nAiNs2fxBx1IK1jcmMGDw4nztJqDby1ORrp
0XZ60Vzk50lJLVU3aPAaOpg+VBeHVOmmJ1CJeyAvP/+/oYtKR5j/K3tJPsMpRmAY
QqszKbrAKbkTidOIijlBO8n9pu0f9GBj39ItVQGL
-----END CERTIFICATE-----`,
]

// Cliente HTTP con las CA extra. Si createHttpClient no está disponible, queda undefined.
let extraCaClient: unknown
try {
  extraCaClient = (Deno as any).createHttpClient({ caCerts: EXTRA_CA_CERTS })
} catch { extraCaClient = undefined }

// Detecta la página-desafío de Cloudflare / anti-bot (NO es el contenido real).
// Portales como inmuebles24 devuelven un "Just a moment…" con un reto de JS que
// los proxies simples no resuelven; hay que reconocerlo para no extraer basura.
function esDesafioBot(html: string): boolean {
  // Se mira más allá de los primeros 4 KB: el muro de EasyBroker trae su aviso
  // DESPUÉS de la plantilla de la página (cabecera, menús), pasado el corte, y
  // por eso se colaba como si fuera el anuncio.
  const h = html.slice(0, 20000).toLowerCase()
  return /just a moment|attention required|cf-browser-verification|challenge-platform|_cf_chl|cf_chl_opt|verifying you are human|performing security verification|enable javascript and cookies|datadome|px-captcha|gokuprops|awswafcookie|awswaf|token\.awswaf/.test(h) ||
    // El muro de EasyBroker, en español. Sin esto, el desbloqueador devolvía
    // 12 KB de "Desactiva tu VPN", la función los daba por buenos (pesaban más
    // que el mínimo) y la propiedad se importaba con UNA foto (la de la vista
    // previa) o con ninguna, en vez de reintentar por el otro camino.
    /desactiva tu vpn|verificaci[oó]n de seguridad de este sitio|no complet[oó] la verificaci[oó]n/.test(h)
}

// Unblocker con renderizado (ScraperAPI). Solo se usa si está configurada la
// variable SCRAPER_API_KEY (secreto de la función). Es la única forma de pasar
// el Cloudflare de inmuebles24 y similares desde el servidor. `render=true`
// ejecuta el JS del reto; `premium`/`country_code=mx` usa IPs residenciales MX.
async function fetchViaUnblocker(url: string): Promise<string | null> {
  return (await fetchUnblockerRapido(url)) ?? (await fetchUnblockerLento(url))
}

/** El camino rapido (~10-35s). Puede devolver la pagina a medio pintar. */
async function fetchUnblockerRapido(url: string): Promise<string | null> {
  const key = (globalThis as any).Deno?.env?.get?.('SCRAPER_API_KEY')
  if (!key) return null

  // Primero el endpoint SÍNCRONO. El comentario de abajo decía que en el plan
  // free era intermitente, y era cierto entonces; con el plan actual responde
  // en ~10s y trae el HTML correcto (probado contra easybroker). El asíncrono
  // tarda 55s de espera y es lo que hacía fallar la importación de EasyBroker
  // con "el servicio de desbloqueo no respondió a tiempo".
  //
  // Si falla, se sigue al asíncrono de siempre: no se pierde nada.
  try {
    const directa = `https://api.scraperapi.com/?api_key=${encodeURIComponent(key)}` +
      `&url=${encodeURIComponent(url)}&render=true&country_code=mx`
    const r = await fetch(directa, { signal: AbortSignal.timeout(35_000) })
    if (r.ok) {
      const html = await r.text()
      // Pesar más de 2 KB no significa que sea el anuncio: el muro de
      // EasyBroker pesa 12 KB. Si lo que llegó es un muro se sigue al
      // asíncrono, que rota de IP y suele pasar.
      if (html && html.length > 2000 && !esDesafioBot(html)) return html
    }
  } catch { /* se intenta con el asíncrono */ }
  return null
}

/**
 * El camino LENTO (~55s), que ademas renderiza mas tiempo.
 *
 * Eso ultimo importa mas de lo que parece: la galeria de EasyBroker carga
 * sus fotos en diferido, asi que lo que se captura depende de cuanto espere
 * el navegador. Medido el 26/nov/2026 sobre la MISMA ficha: por el camino
 * rapido salieron 10 fotos y por este 34.
 */
async function fetchUnblockerLento(url: string): Promise<string | null> {
  const key = (globalThis as any).Deno?.env?.get?.('SCRAPER_API_KEY')
  if (!key) return null

  // Se usa la API ASÍNCRONA de ScraperAPI: el endpoint síncrono con render en el
  // plan free es intermitente (Cloudflare bloquea la IP de datacenter y devuelve
  // 500), pero el async reintenta/rota internamente hasta lograrlo. Se envía el
  // job con render (ejecuta el reto de Cloudflare) e IP de México, y se sondea el
  // resultado hasta ~90s (las 3 capas previas ya pudieron gastar hasta ~40s,
  // dejando margen para no acercarse al límite de ejecución de la función).
  try {
    const sub = await fetch('https://async.scraperapi.com/jobs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apiKey: key, url, apiParams: { render: true, country_code: 'mx' } }),
    })
    if (!sub.ok) return null
    const job = await sub.json()
    const statusUrl = job?.statusUrl
    if (!statusUrl) return null
    const deadline = Date.now() + 55_000
    let espera = 3000  // primer chequeo pronto; luego cada 4s
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, espera))
      espera = 4000
      let sj: any
      try {
        const st = await fetch(statusUrl)
        if (!st.ok) continue
        sj = await st.json()
      } catch (_) { continue }
      if (sj?.status === 'finished') {
        const body = sj?.response?.body
        return (body && body.length > 500 && !esDesafioBot(body)) ? body : null
      }
      if (sj?.status === 'failed') return null
    }
  } catch (_) { /* el unblocker falló o agotó cuota */ }
  return null
}

// fetch con límite de tiempo: si un portal se cuelga sin responder, no
// queremos que arrastre a la función entera hasta el timeout de la plataforma.
async function fetchConTimeout(url: string, opts: any, timeoutMs: number): Promise<Response> {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal })
  } finally {
    clearTimeout(t)
  }
}

// Intenta una capa de descarga y normaliza el resultado: null si no sirvió,
// { html, desafio } si sí (desafio=true cuando lo que llegó es una página
// anti-bot, para distinguir "bloqueado" de "no se pudo conectar").
async function intentarCapa(
  url: string, headers: Record<string, string>, timeoutMs: number, minLen: number,
): Promise<{ html: string; desafio: boolean } | null> {
  try {
    const opts: any = { headers }
    if (extraCaClient) opts.client = extraCaClient
    const res = await fetchConTimeout(url, opts, timeoutMs)
    if (!res.ok) return null
    const t = await res.text()
    if (!t || t.length < minLen) return null
    if (esDesafioBot(t)) return { html: '', desafio: true }
    return { html: t, desafio: false }
  } catch (_) {
    return null
  }
}

// Descarga el HTML. Estrategia en capas:
//  1) fetch directo (con CA extra para portales con cadena TLS incompleta).
//  1b) reintento con UA de Googlebot: portales tras AWS WAF (pincali) o
//      firewalls que sólo filtran por UA sirven el HTML completo a buscadores.
//  2) proxy de lectura simple (allorigins) para sitios sin anti-bot fuerte.
//  3) unblocker con render (ScraperAPI) para Cloudflare/anti-bot — requiere key.
// Las capas 1, 1b y 2 son intentos independientes contra la misma página, así
// que se lanzan EN PARALELO (antes eran secuenciales: si la 1 tardaba en fallar,
// la 1b y la 2 ni siquiera habían empezado). Se usa la primera que sirva.
// Cada capa tiene su propio timeout para que la suma nunca acerque a la
// función al límite de ejecución de la plataforma.
async function fetchHtml(url: string): Promise<string> {
  // EasyBroker bloquea el fetch directo desde datacenter con Cloudflare y SIEMPRE
  // requiere el unblocker con render. Se va directo y, si falla, se corta ahí
  // mismo — NO caer a las capas de abajo (que aquí siempre fallan igual) ni
  // reintentar el unblocker de nuevo: sumar ambos intentos (~90s c/u) puede
  // acercarse a 200s y hacer que la plataforma mate la función a medias,
  // dando "Failed to send a request" en vez de un error legible.
  let host = ''
  try { host = new URL(url).hostname } catch { /* url rara */ }
  if (/(^|\.)easybroker\.com$/i.test(host)) {
    // Las URLs de /agent/... son del panel privado: aunque el navegador las
    // redirige a la ficha pública, el desbloqueador recibe apenas 2 KB sin una
    // sola foto. La misma propiedad en /listings/<slug> devuelve 92 KB con sus
    // imágenes. Así que se traduce antes de pedirla.
    const publica = url.replace(
      /^(https?:\/\/[^/]*easybroker\.com)\/agent\/(?:mls_properties|properties)\/([^/?#]+).*$/i,
      '$1/listings/$2',
    )
    // SE PIDE DOS VECES CUANDO FALTAN FOTOS, y no es capricho.
    //
    // La galeria de EasyBroker carga en diferido: el renderizado rapido
    // alcanza a capturar las primeras y el resto todavia no existen en el
    // codigo. Medido el 26/nov/2026 sobre fichas reales: por el camino
    // rapido una ficha de 16 fotos daba 10, y la misma ficha por el camino
    // lento daba 34 de 34 en otro anuncio.
    //
    // Como la pagina SI dice cuantas tiene (el texto de cada foto es
    // "foto 1 de 16" y el boton dice "16 fotos"), se puede saber si falto
    // alguna sin adivinar: si faltan, se repite por el camino lento y se
    // conserva la version que traiga mas. El segundo intento solo ocurre
    // cuando de verdad falta algo, asi que una ficha completa sigue
    // tardando lo de siempre.
    const rapida = await fetchUnblockerRapido(publica)
    if (rapida && !faltanFotos(rapida)) return rapida
    const lenta = await fetchUnblockerLento(publica)
    if (rapida && lenta) return cuentaFotosEb(lenta) > cuentaFotosEb(rapida) ? lenta : rapida
    const viaApi = lenta ?? rapida
    if (viaApi) return viaApi
    throw new Error('No se pudo acceder a este anuncio de EasyBroker (el servicio de desbloqueo no respondió a tiempo o no está configurado). Copia la ficha y pégala manualmente en el campo de descripción.')
  }

  const proxy = `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`
  const resultados = await Promise.allSettled([
    intentarCapa(url, BROWSER_HEADERS, 12_000, 1),
    intentarCapa(url, BOT_HEADERS, 12_000, 500),
    intentarCapa(proxy, BROWSER_HEADERS, 15_000, 200),
  ])

  let huboDesafio = false
  for (const r of resultados) {
    if (r.status === 'fulfilled' && r.value) {
      if (r.value.desafio) huboDesafio = true
      else return r.value.html
    }
  }

  // Última capa: unblocker con render (inmuebles24 y otros con Cloudflare).
  const viaApi = await fetchViaUnblocker(url)
  if (viaApi) return viaApi

  if (huboDesafio) {
    throw new Error('Este portal bloquea accesos automáticos con Cloudflare (anti-bot). Para importarlo hay que configurar un servicio unblocker (SCRAPER_API_KEY) en la función; mientras tanto, copia la ficha y pégala manualmente.')
  }
  throw new Error('No se pudo acceder a la página. El sitio puede estar bloqueando accesos automáticos o tener un certificado de seguridad incompleto. Copia la ficha y pégala manualmente en el campo de descripción.')
}

// ── Next.js __NEXT_DATA__ extractor ─────────────────────────────────────────
function extractNextData(html: string): any {
  const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i)
  if (!m) return null
  try { return JSON.parse(m[1]) } catch { return null }
}

// Recorre un objeto buscando la primera hoja que parezca ser la propiedad.
function findPropertyNode(obj: any, depth = 0): any {
  if (depth > 6 || !obj || typeof obj !== 'object') return null
  const keys = Object.keys(obj)
  const looksLikeProp = keys.some(k =>
    /^(precio|price|valorVenta|habitaciones|bedrooms|recamaras|imagenes|fotos|photos|images|title|description|bathrooms|rooms|area|nid|area_construida|price_cop|tipo_inmueble)$/.test(k))
  if (looksLikeProp) return obj
  for (const k of keys) {
    const val = obj[k]
    if (Array.isArray(val)) {
      // Buscar dentro de los primeros 3 elementos del array
      for (const item of val.slice(0, 3)) {
        if (item && typeof item === 'object' && !Array.isArray(item)) {
          const found = findPropertyNode(item, depth + 1)
          if (found) return found
        }
      }
      continue
    }
    const found = findPropertyNode(val, depth + 1)
    if (found) return found
  }
  return null
}

// ── NocNok platform helper ────────────────────────────────────────────────────
// realtydreamsmexico.com and other NocNok-powered sites embed all property data
// in Next.js RSC flight format: self.__next_f.push([1,"...escaped JSON..."]).
// This helper decodes the outer JS string escape sequences and then extracts
// the "property":{...} object using a proper brace-depth parser that accounts
// for string values (so braces inside descriptions don't confuse the counter).
function extractNocNokProperty(html: string): Record<string, unknown> | null {
  const PUSH_PREFIX = 'self.__next_f.push([1,"'
  const PROP_MARKER = '\\"property\\":'
  let searchFrom = 0
  while (true) {
    const pushStart = html.indexOf(PUSH_PREFIX, searchFrom)
    if (pushStart === -1) return null
    const contentStart = pushStart + PUSH_PREFIX.length
    // Quick check: does this block contain the property key?
    const nextPush = html.indexOf(PUSH_PREFIX, contentStart + 1)
    const blockEnd = nextPush !== -1 ? nextPush : Math.min(contentStart + 400000, html.length)
    if (!html.slice(contentStart, blockEnd).includes(PROP_MARKER)) {
      searchFrom = contentStart
      continue
    }
    // Decode JS string escape sequences from the push argument
    const chars: string[] = []
    let i = contentStart
    while (i < html.length) {
      const ch = html[i]
      if (ch === '\\' && i + 1 < html.length) {
        const nx = html[i + 1]
        if (nx === '"') { chars.push('"'); i += 2; continue }
        if (nx === '\\') { chars.push('\\'); i += 2; continue }
        if (nx === 'n') { chars.push('\n'); i += 2; continue }
        if (nx === 'r') { chars.push('\r'); i += 2; continue }
        if (nx === 't') { chars.push('\t'); i += 2; continue }
        chars.push(nx); i += 2; continue
      }
      if (ch === '"') break // end of JS string
      chars.push(ch); i++
    }
    const content = chars.join('')
    // Find "property":{ and extract the object with a proper depth/string parser
    const pkIdx = content.indexOf('"property":')
    if (pkIdx === -1) { searchFrom = contentStart; continue }
    let j = pkIdx + '"property":'.length // points to '{'
    let depth = 0
    let inStr = false
    while (j < content.length) {
      const c = content[j]
      if (inStr) {
        if (c === '\\') { j += 2; continue }
        if (c === '"') inStr = false
      } else {
        if (c === '"') inStr = true
        else if (c === '{') depth++
        else if (c === '}') { depth--; if (depth === 0) break }
      }
      j++
    }
    if (depth !== 0) { searchFrom = contentStart; continue }
    try {
      return JSON.parse(content.slice(pkIdx + '"property":'.length, j + 1)) as Record<string, unknown>
    } catch { searchFrom = contentStart; continue }
  }
}

// ── EasyBroker: construir respuesta a partir de un objeto de la API ──────────
function buildEbApiResponse(p: any, corsH: Record<string, string>): Response {
  // La API de EB NO marca la operación con `active`: se toma la primera (o la que
  // traiga monto). type 'rental' → renta.
  const ops: any[] = Array.isArray(p.operations) ? p.operations : []
  const opObj = ops.find((o: any) => o?.amount) ?? ops[0] ?? null
  const opType = opObj?.type === 'rental' ? 'renta' : 'venta'
  const precio = opObj?.amount ? String(Math.round(Number(opObj.amount))) : ''
  const tipo = mapTipo(String(p.property_type ?? ''))
  const loc = p.location ?? {}
  // location trae `name` ("Colonia, Municipio, Estado") y `street`, NO city/state.
  const direccion = String(loc.name ?? loc.street ?? '').trim()
  let zona: 'queretaro' | 'monterrey' | 'puebla' | null = null
  const locStr = `${loc.name ?? ''} ${loc.street ?? ''}`.toLowerCase()
  if (/quer[eé]taro|\bqro\b/.test(locStr))          zona = 'queretaro'
  else if (/monterrey|nuevo\s*le[oó]n|\bmty\b/.test(locStr)) zona = 'monterrey'
  else if (/puebla/.test(locStr))                 zona = 'puebla'
  const imagenes: string[] = (p.images ?? [])
    .sort((a: any, b: any) => (a.position ?? 0) - (b.position ?? 0))
    .map((i: any) => i.url ?? i.original_url ?? '')
    .filter(Boolean)
    .slice(0, TOPE_FOTOS)
  // location.latitude/longitude vienen con la ubicación EXACTA del pin que el
  // agente puso en EasyBroker — mucho más preciso que geocodificar `direccion`
  // (que solo ubica la colonia). Se valida contra México por si acaso viniera
  // vacío/cero en vez de null (0,0 pasaría la validación de "no es null").
  const latApi = parseNum(loc.latitude)
  const lngApi = parseNum(loc.longitude)
  const coordsOk = latApi != null && lngApi != null && dentroDeMexico(latApi, lngApi)
  return new Response(JSON.stringify({
    titulo: p.title ?? '', descripcion: p.description ?? '',
    precio, direccion, zona, modelo: '',
    recamaras: p.bedrooms ?? null, banos: p.bathrooms ?? null,
    mediosBanos: p.half_bathrooms ?? null, estacionamientos: p.parking_spaces ?? null,
    m2: p.construction_size ? String(p.construction_size) : '',
    m2Terreno: p.lot_size ? String(p.lot_size) : '',
    tipo, operacion: opType, imagenes,
    amueblada: detectarAmueblada(String(p.title ?? ''), String(p.description ?? ''), opType),
    lat: coordsOk ? latApi : null, lng: coordsOk ? lngApi : null,
  }), { headers: corsH })
}

// Busca una propiedad en el catálogo de EasyBroker por el slug de la URL. La API
// de EB en la LISTA ya NO devuelve public_url, así que se compara contra el
// TÍTULO de cada propiedad (que sí viene y del que se genera el slug). Con eso el
// catálogo propio (~5 páginas para 199 props, <1s) vuelve a resolverse por API
// rápido, sin caer al scraping. Devuelve la propiedad COMPLETA (fetch por id) para
// que buildEbApiResponse tenga todos los campos (imágenes, descripción, etc.).
const _norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
// Palabras que NO identifican nada: las tiene media Querétaro. Si se cuentan,
// "casa-en-renta-...-queretaro" coincide con CUALQUIER casa en renta de
// Querétaro. Pasó de verdad: al importar la casa de Zen Life Residencial II, el
// buscador devolvió "CASA EN RENTA CENTRO QUERÉTARO, AVENIDA UNIVERSIDADES"
// —otra propiedad, con otro precio y otras fotos— porque compartían justo esas
// tres palabras y el umbral pedía tres.
const PALABRAS_VACIAS = new Set([
  'casa', 'casas', 'depa', 'depto', 'departamento', 'departamentos', 'local',
  'locales', 'terreno', 'terrenos', 'oficina', 'oficinas', 'bodega', 'villa',
  'renta', 'rentar', 'venta', 'vender', 'preventa', 'nueva', 'nuevo',
  'residencial', 'condominio', 'fraccionamiento', 'privada', 'coto',
  'queretaro', 'mexico', 'marques', 'corregidora', 'juriquilla',
  'zona', 'col', 'colonia', 'calle', 'avenida', 'blvd', 'boulevard',
  'recamaras', 'banos', 'metros', 'amueblada', 'amueblado',
])

async function buscarEbPorSlug(apiKey: string, urlSlug: string): Promise<any | null> {
  const todasLasPalabras = new Set(_norm(urlSlug).split('-').filter(w => w.length > 3))
  // Solo puntúan las palabras que distinguen una propiedad de otra.
  const slugWords = new Set([...todasLasPalabras].filter(w => !PALABRAS_VACIAS.has(w)))
  // Sin ninguna palabra distintiva no hay forma de identificarla: mejor
  // devolver null y que el scraping de HTML traiga los datos de la página real,
  // que traer la propiedad equivocada.
  if (slugWords.size < 1) return null
  const H = { accept: 'application/json', 'X-Authorization': apiKey }
  for (let page = 1; page <= 20; page++) {
    let j: any
    try {
      const r = await fetch(`https://api.easybroker.com/v1/properties?limit=50&page=${page}`, { headers: H })
      if (!r.ok) break
      j = await r.json()
    } catch { break }
    const props: any[] = j?.content ?? []
    if (!props.length) break
    let mejor: any = null; let mejorComun = 0
    for (const p of props) {
      // 1) por public_url (por si algún día lo devuelve). 2) por TÍTULO.
      const propSlug = (p.public_url ?? '').split('/').filter(Boolean).pop()?.toLowerCase() ?? ''
      if (propSlug && propSlug === urlSlug) return await ebPropCompleta(apiKey, p)
      const titleWords = new Set(
        _norm(p.title ?? '').split(/[^a-z0-9]+/)
          .filter((w: string) => w.length > 3 && !PALABRAS_VACIAS.has(w)),
      )
      const common = [...slugWords].filter(w => titleWords.has(w)).length
      if (common > mejorComun) { mejorComun = common; mejor = p }
    }
    // Match fuerte: TODAS las palabras distintivas del slug, o al menos dos.
    // Con una sola no alcanza: "zenlife" podría estar en varias propiedades del
    // mismo desarrollo y acabaríamos trayendo la casa del vecino.
    const suficientes = slugWords.size === 1 ? 1 : Math.max(2, Math.ceil(slugWords.size * 0.6))
    if (mejor && mejorComun >= suficientes) {
      return await ebPropCompleta(apiKey, mejor)
    }
    if (props.length < 50) break // Última página
  }
  return null
}
// La lista trae campos resumidos; para el detalle completo (imágenes, descripción)
// se pide la propiedad por su public_id.
async function ebPropCompleta(apiKey: string, p: any): Promise<any> {
  try {
    const r = await fetch(`https://api.easybroker.com/v1/properties/${p.public_id}`, {
      headers: { accept: 'application/json', 'X-Authorization': apiKey },
    })
    if (r.ok) return await r.json()
  } catch { /* usa el resumen */ }
  return p
}

// ── EasyBroker: importar desde URL de easybroker.com ───────────────────────
async function importarEasyBroker(url: string): Promise<Response | null> {
  let parsed: URL
  try { parsed = new URL(url) } catch { return null }
  if (!/(?:^|\.)easybroker\.com$/i.test(parsed.hostname)) return null

  const corsH = { ...corsHeaders, 'Content-Type': 'application/json' }
  const apiKey = (Deno as any).env?.get?.('EASYBROKER_API_KEY')

  // URL con EB-XXXXXX explícito → fetch directo por ID
  const idMatch = parsed.pathname.match(/\/(EB-[A-Z0-9]+)/i)
  if (idMatch) {
    if (!apiKey) return null
    const r = await fetch(`https://api.easybroker.com/v1/properties/${idMatch[1].toUpperCase()}`, {
      headers: { accept: 'application/json', 'X-Authorization': apiKey },
    })
    if (r.ok) return buildEbApiResponse(await r.json(), corsH)
    return null
  }

  const segments = parsed.pathname.split('/').filter(Boolean)

  // URL de agente/MLS/listing → buscar por TÍTULO en el catálogo propio (rápido,
  // <1s). Si está (propiedad propia) se devuelve al instante por API. Si NO está
  // (propiedad de otro agente en la red MLS) se cae al scraping genérico de HTML.
  const urlSlug = segments[segments.length - 1] ?? ''
  if (urlSlug.length < 10) return null // No parece un slug de propiedad
  if (!apiKey) return null

  const match = await buscarEbPorSlug(apiKey, urlSlug)
  if (match) return buildEbApiResponse(match, corsH)

  return null
}

serve(async (req) => {
  // Gasta créditos de ScraperAPI: solo gente de la app (o el servidor). (auditoría 9/dic/2026)
  if (req.method !== 'OPTIONS') {
    const q = await quienLlama(req)
    if (!q) return noAutorizado(corsHeaders)
  }
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  try {
    const body = await req.json()
    const url: string = body?.url ?? ''
    // HTML pegado: cuando un portal bloquea el scraping desde servidor (EasyBroker
    // con AWS WAF), el usuario abre el anuncio en SU navegador (IP residencial que
    // sí pasa), copia el código y lo pega. Aquí se parsea directo, sin fetch.
    const htmlPegado: string | null = (typeof body?.html === 'string' && body.html.length > 500) ? body.html : null
    // Lo pegado tiene que ser el CODIGO de la pagina, no la pagina.
    // Seleccionar el anuncio con Ctrl+A y copiarlo da el texto visible: el
    // titulo, el precio y las recamaras se leen igual, asi que la importacion
    // parecia funcionar... y llegaba sin una sola foto, porque las direcciones
    // de las fotos solo existen en el codigo.
    if (htmlPegado && !/<\s*(?:html|head|body|div|img|script|meta|section)\b/i.test(htmlPegado)) {
      throw new Error(
        'Eso parece el texto del anuncio, no su codigo. En el navegador: Ctrl+U ' +
        '(se abre una pestana con el codigo), ahi Ctrl+A y Ctrl+C, y pega eso. ' +
        'Si copias la pagina tal como se ve, no vienen las fotos.')
    }

    if (!htmlPegado && (!url || !/^https?:\/\//.test(url))) throw new Error('URL inválida')

    // ── EasyBroker nativo (API o error temprano para URLs de agente) ──────────
    // Solo si NO viene HTML pegado (con HTML pegado se va directo al parser).
    if (!htmlPegado && url) {
      const ebApiResp = await importarEasyBroker(url)
      if (ebApiResp) return ebApiResp
    }

    // ── brokers.tuhabi.mx ──────────────────────────────────────────────────
    // SPA privada que requiere login — el HTML es un shell vacío. Antes de
    // fetchHtml: sin esto se esperaban ~12-15s del fetch universal (3 capas +
    // proxy) para terminar lanzando este mismo error de todos modos.
    if (!htmlPegado && /brokers\.tuhabi\.mx/i.test(url)) {
      throw new Error(
        'El portal de brokers de TuHabi requiere inicio de sesión y no puede importarse automáticamente. ' +
        'Usa el enlace público de tuficha.mx si el portal lo genera, o copia los datos manualmente.'
      )
    }

    // ── TuFicha (tuficha.mx) — API pública de Habi/TuHabi MX ─────────────────
    // SPA React: los datos salen de la API de Habi, no del HTML. Va ANTES de
    // fetchHtml a propósito — es la causa de la lentitud reportada: el fetch
    // universal (3 intentos en paralelo + proxy allorigins, hasta 15s) se
    // pedía igual y el HTML resultante (un shell vacío de React) se tiraba sin
    // usar ni un solo dato de ahí. Ahora tuficha.mx no toca fetchHtml para nada.
    if (!htmlPegado && /tuficha\.mx/i.test(url)) {
      const idMatch = url.match(/inmueble[_/](\d+)/) ?? url.match(/inmueble_id=(\d+)/)
      if (!idMatch) throw new Error('No se encontró el ID de inmueble en la URL de TuFicha.')
      const propertyId = idMatch[1]

      // Desde dic/2026 tuficha.mx lee sus fichas de get_public_listing (sin
      // llave); la consulta vieja con x-api-key contesta 401. Se intenta la
      // nueva primero y la vieja queda de respaldo.
      const pubRes = await fetch(
        `https://apiv2.habi.co/cms-globack-api/get_public_listing?id=${propertyId}&country=MX`,
        { headers: { 'Origin': 'https://tuficha.mx', 'Referer': 'https://tuficha.mx/', ...BROWSER_HEADERS } },
      ).catch(() => null)
      const pub = pubRes?.ok ? (await pubRes.json().catch(() => null))?.data : null
      if (pubRes && (pubRes.status === 404 || pubRes.status === 400)) {
        throw new Error('Este inmueble ya no está disponible en TuFicha (se vendió o el link está incompleto).')
      }
      if (pub && typeof pub === 'object' && pub.availability) {
        const CDN = 'https://d1yv9l2s30ohmg.cloudfront.net/'
        const locHay = [pub.metropolitan_zone, pub.city, pub.median_zone].join(' ').toLowerCase()
        const zonaPub = /quer[eé]taro|qro\b/.test(locHay) ? 'queretaro'
          : /monterrey|nuevo\s*le[oó]n|\bmty\b/.test(locHay) ? 'monterrey'
          : /puebla/.test(locHay) ? 'puebla' : null
        const precioPub = parseNum(pub.price)
        const areaPub = parseNum(pub.area)
        const imagenesPub: string[] = (Array.isArray(pub.images) ? pub.images : [])
          .filter((i: any) => i?.url)
          .sort((a: any, b: any) => (a.order ?? 0) - (b.order ?? 0))
          .map((i: any) => String(i.url).startsWith('http') ? String(i.url) : CDN + String(i.url).replace(/^\//, ''))
          .slice(0, TOPE_FOTOS)
        const lugar = [pub.neighborhood, pub.city].filter(Boolean)
        const lat = parseNum(pub.location?.lat), lng = parseNum(pub.location?.lng)
        return new Response(JSON.stringify({
          titulo: String(pub.title ?? '').trim()
            || [pub.property_type, pub.neighborhood, pub.city].filter(Boolean).join(' en '),
          descripcion: pub.description ?? '',
          precio: precioPub && precioPub >= 1000 ? String(Math.round(precioPub)) : '',
          direccion: lugar.join(', '),
          zona: zonaPub,
          modelo: '',
          recamaras: conteo(parseNum(pub.rooms), TOPE.recamaras),
          banos: conteo(parseNum(pub.bathrooms), TOPE.banos),
          mediosBanos: null,
          estacionamientos: conteo(parseNum(pub.garages), TOPE.estacionamientos),
          m2: areaPub ? String(Math.round(areaPub)) : '',
          m2Terreno: '',
          tipo: mapTipo(String(pub.property_type ?? '')),
          operacion: 'venta',
          imagenes: imagenesPub,
          ...(lat && lng ? { lat, lng } : {}),
        }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
      }

      const habiRes = await fetch(
        `https://apiv2.habi.co/cms-globack-api/get_property_card?property_id=${propertyId}&country=MX`,
        {
          headers: {
            'x-api-key': 'eevddBBln771X9bIi7ltt5uooE4lxWef4ITpZR2n',
            'Content-Type': 'application/json',
            'Origin': 'https://tuficha.mx',
            'Referer': 'https://tuficha.mx/',
            ...BROWSER_HEADERS,
          },
        }
      )
      if (!habiRes.ok) throw new Error(`Error al obtener datos de TuFicha (HTTP ${habiRes.status})`)
      const habiJson = await habiRes.json()
      if (!habiJson?.data?.property) throw new Error('La propiedad no fue encontrada en TuFicha.')

      const p   = habiJson.data.property
      const det = p.property_detail ?? {}
      const ico = habiJson.data.icon_details?.distribution_details ?? {}

      // Título: si viene vacío construir desde tipo + colonia
      const tituloTf = p.title?.trim()
        || [det.property_type, det.suburb, det.city_name].filter(Boolean).join(' en ')

      let precioTf = ''
      let operacionTf: 'venta' | 'renta' | null = null
      const pv = parseNum(det.price)
      if (pv && pv >= 1000) { precioTf = String(Math.round(pv)); operacionTf = 'venta' }
      else {
        const rv = parseNum(det.price_old)
        if (rv && rv >= 1000) { precioTf = String(Math.round(rv)); operacionTf = 'venta' }
      }

      const areaVal = parseNum(det.area ?? ico.area)

      // Dirección y zona
      const parts = [det.suburb, det.city_name].filter(Boolean)
      let zonaTf: 'queretaro' | 'monterrey' | 'puebla' | null = null
      const locHay = [det.metropolitan_zone, det.city_name, det.median_zone].join(' ').toLowerCase()
      if (/quer[eé]taro|qro\b/.test(locHay))                zonaTf = 'queretaro'
      else if (/monterrey|nuevo\s*le[oó]n|\bmty\b/.test(locHay)) zonaTf = 'monterrey'
      else if (/puebla/.test(locHay))                        zonaTf = 'puebla'

      // Imágenes: URLs relativas → CDN Habi MX
      const CDN = 'https://d1yv9l2s30ohmg.cloudfront.net/'
      const imagenesTf: string[] = Array.isArray(p.images)
        ? p.images
            .sort((a: any, b: any) => (a.order ?? 0) - (b.order ?? 0))
            .map((img: any) => {
              const u = typeof img === 'string' ? img : (img.url ?? '')
              return u.startsWith('http') ? u : (u ? CDN + u : '')
            })
            .filter((u: string) => u)
            .slice(0, TOPE_FOTOS)
        : []

      return new Response(JSON.stringify({
        titulo: tituloTf,
        descripcion: p.description ?? '',
        precio: precioTf,
        direccion: parts.length ? parts.join(', ') : '',
        zona: zonaTf,
        modelo: '',
        recamaras: conteo(parseNum(det.room_num ?? ico.number_rooms), TOPE.recamaras),
        banos: conteo(parseNum(det.bath ?? ico.toilets), TOPE.banos),
        mediosBanos: null,
        estacionamientos: conteo(parseNum(det.garage ?? ico.garages), TOPE.estacionamientos),
        m2: areaVal ? String(Math.round(areaVal)) : '',
        m2Terreno: '',
        tipo: mapTipo(String(det.property_type ?? '')),
        operacion: operacionTf,
        imagenes: imagenesTf,
      }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
    }

    // ── Ruba (ruba.mx) — API pública de su CMS Strapi ────────────────────────
    // Igual que TuFicha: va ANTES de fetchHtml porque no lo necesita para nada
    // (el HTML es un shell de Next.js sin los datos; estos viven en cms.ruba.mx).
    if (!htmlPegado && /(^|\.)ruba\.mx$/i.test(new URL(url).hostname)) {
      const { modelos: rubaModelos, tipo: rubaTipo } = await buscarRubaDesarrollo(url)
      if (rubaModelos.length > 0) {
        const primero = rubaModelos[0]
        const loc = primero.direccion.toLowerCase()
        const zonaRuba = /quer[eé]taro/.test(loc) ? 'queretaro'
          : /monterrey|nuevo\s*le[oó]n/.test(loc) ? 'monterrey'
          : /puebla/.test(loc) ? 'puebla' : null
        return new Response(JSON.stringify({
          titulo: '',
          descripcion: '',
          precio: primero.precio > 0 ? String(primero.precio) : '',
          direccion: primero.direccion,
          zona: zonaRuba,
          modelo: primero.nombre,
          recamaras: primero.recamaras,
          banos: primero.banos,
          mediosBanos: primero.mediosBanos ?? null,
          estacionamientos: primero.estacionamientos,
          m2: primero.m2 ?? '',
          m2Terreno: null,
          tipo: rubaTipo ?? 'casa',
          operacion: 'venta',
          imagenes: primero.imagenes,
          _modelos: rubaModelos,
          _desarrollo: primero.desarrollo,
          _empresa_matriz: 'Ruba',
        }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
      }
    }

    const html = htmlPegado ?? await fetchHtml(url)

    // ── Vinte: devuelve todos los modelos del desarrollo ──────────────────────
    const vinteModelos = parseVinteModelos(html, url)
    if (vinteModelos.length > 0) {
      const primero = vinteModelos[0]
      return new Response(JSON.stringify({
        titulo: '',
        descripcion: '',
        precio: primero.precio > 0 ? String(primero.precio) : '',
        direccion: primero.direccion,
        zona: null,
        modelo: primero.nombre,
        recamaras: primero.recamaras,
        banos: primero.banos,
        mediosBanos: null,
        estacionamientos: primero.estacionamientos,
        m2: primero.m2 ?? '',
        m2Terreno: null,
        tipo: 'casa',
        operacion: 'venta',
        imagenes: primero.imagenes,
        _modelos: vinteModelos,
        // Mismo motivo que en la respuesta general: si se importó pegando
        // el código, el link solo puede salir del propio HTML.
        urlOriginal: urlDelAnuncio(html),
        _desarrollo: primero.desarrollo,
      }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
    }

    // ── Sadasi: devuelve todos los modelos del desarrollo ─────────────────────
    const sadasiModelos = parseSadasiModelos(html, url)
    if (sadasiModelos.length > 0) {
      const primero = sadasiModelos[0]
      return new Response(JSON.stringify({
        titulo: '',
        descripcion: '',
        precio: primero.precio > 0 ? String(primero.precio) : '',
        direccion: primero.direccion,
        zona: null,
        modelo: primero.nombre,
        recamaras: primero.recamaras,
        banos: primero.banos,
        mediosBanos: null,
        estacionamientos: primero.estacionamientos,
        m2: primero.m2 ?? '',
        m2Terreno: primero.m2Terreno ?? null,
        tipo: 'casa',
        operacion: 'venta',
        imagenes: primero.imagenes,
        _modelos: sadasiModelos,
        // Mismo motivo que en la respuesta general: si se importó pegando
        // el código, el link solo puede salir del propio HTML.
        urlOriginal: urlDelAnuncio(html),
        _desarrollo: primero.desarrollo,
        _empresa_matriz: 'Sadasi',   // marca la constructora al importar
      }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
    }

    // ── BPC Casa: devuelve todos los modelos del fraccionamiento ──────────────
    const bpcModelos = await parseBpcCasaModelos(html, url)
    if (bpcModelos.length > 0) {
      const primero = bpcModelos[0]
      const loc = (primero.direccion || '').toLowerCase()
      const zonaBpc = /quer[eé]taro/.test(loc) ? 'queretaro'
        : /monterrey|nuevo\s*le[oó]n/.test(loc) ? 'monterrey'
        : /puebla/.test(loc) ? 'puebla' : null
      return new Response(JSON.stringify({
        titulo: '',
        descripcion: '',
        precio: primero.precio > 0 ? String(primero.precio) : '',
        direccion: primero.direccion,
        zona: zonaBpc,
        modelo: primero.nombre,
        recamaras: primero.recamaras,
        banos: primero.banos,
        mediosBanos: primero.mediosBanos ?? null,
        estacionamientos: primero.estacionamientos,
        m2: primero.m2 ?? '',
        m2Terreno: primero.m2Terreno ?? null,
        tipo: 'casa',
        operacion: 'venta',
        imagenes: primero.imagenes,
        _modelos: bpcModelos,
        // Mismo motivo que en la respuesta general: si se importó pegando
        // el código, el link solo puede salir del propio HTML.
        urlOriginal: urlDelAnuncio(html),
        _desarrollo: primero.desarrollo,
        _empresa_matriz: 'BPC Casa',   // marca la constructora al importar
      }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
    }

    // ── Terrasoles Residencial: devuelve todos los modelos de /prototipos/{casas|departamentos}/ ──
    const terrasolesModelos = parseTerrasolesModelos(html, url)
    if (terrasolesModelos.length > 0) {
      const primero = terrasolesModelos[0]
      const tipoTerrasoles = /\/departamentos\//i.test(new URL(url).pathname) ? 'departamento' : 'casa'
      return new Response(JSON.stringify({
        titulo: '',
        descripcion: '',
        precio: primero.precio > 0 ? String(primero.precio) : '',
        direccion: primero.direccion,
        zona: 'queretaro',
        modelo: primero.nombre,
        recamaras: primero.recamaras,
        banos: primero.banos,
        mediosBanos: primero.mediosBanos ?? null,
        estacionamientos: primero.estacionamientos,
        m2: primero.m2 ?? '',
        m2Terreno: null,
        tipo: tipoTerrasoles,
        operacion: 'venta',
        imagenes: primero.imagenes,
        _modelos: terrasolesModelos,
        // Mismo motivo que en la respuesta general: si se importó pegando
        // el código, el link solo puede salir del propio HTML.
        urlOriginal: urlDelAnuncio(html),
        _desarrollo: primero.desarrollo,
        _empresa_matriz: 'Terrasoles',   // marca la constructora al importar
      }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
    }

    // ── La Vista Alta: casas y departamentos en una sola página ──────────────
    const lvaModelos = parseLaVistaAltaModelos(html, url)
    if (lvaModelos.length > 0) {
      const primero = lvaModelos[0]
      return new Response(JSON.stringify({
        titulo: '',
        descripcion: descripcionLaVistaAlta(html),
        precio: '',
        direccion: primero.direccion,
        zona: 'queretaro',
        modelo: primero.nombre,
        recamaras: primero.recamaras,
        banos: primero.banos,
        mediosBanos: primero.mediosBanos ?? null,
        estacionamientos: null,
        m2: primero.m2 ?? '',
        m2Terreno: null,
        tipo: primero.tipo ?? 'casa',
        operacion: 'venta',
        imagenes: primero.imagenes,
        _modelos: lvaModelos,
        urlOriginal: urlDelAnuncio(html),
        _desarrollo: primero.desarrollo,
        _empresa_matriz: 'Casas Riscos',
      }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
    }

    // Versión con entidades decodificadas: se usa para extraer etiquetas/valores.
    const dhtml = decodeEntities(html)
    // Cuadro de características etiqueta→valor (Tokko/reval, Inmobay, gminmobiliaria…).
    const specs = extractSpecs(dhtml)
    const getSpec = (...keys: string[]): string | null => {
      for (const k of keys) if (specs[k] != null) return specs[k]
      return null
    }
    const specInt = (...keys: string[]): number | null => firstInt(getSpec(...keys))

    let titulo = ''
    let descripcion = ''
    let precio = ''
    let direccion = ''
    let recamaras: number | null = null
    let banos: number | null = null
    let mediosBanos: number | null = null
    let estacionamientos: number | null = null
    let m2 = ''
    let m2Terreno = ''
    let tipo: 'casa' | 'departamento' | 'local' | 'terreno' | null = null
    let operacion: 'venta' | 'renta' | null = null
    // Las tres ciudades principales llevan su clave; cualquier otro estado se
    // guarda con su nombre, como ya hay en la base ("Jalisco", "Quintana Roo").
    let zona: string | null = null
    let imagenes: string[] = []
    let lat: number | null = null
    let lng: number | null = null

    // brokers.tuhabi.mx y tuficha.mx se resuelven ANTES de fetchHtml (ver arriba,
    // antes de "const html = …") — no usan el HTML de la página para nada.

    // ── 0b2. ficha.info (fichas de Tokko Broker) ────────────────────────────
    // Next.js App Router con RSC streaming. Los datos vienen embebidos en los
    // scripts self.__next_f.push([1,"..."]) — extractNocNokProperty ya lee ese
    // formato. El objeto "property" contiene todo: tipo, precio, m2, fotos, etc.
    if (/ficha\.info\/p\//i.test(url)) {
      const np = extractNocNokProperty(html)
      if (np) {
        if (!tipo) tipo = mapTipo(String((np as any).type?.name ?? ''))

        if (!precio) {
          const ops = (np as any).operations as Record<string, string[]> | undefined
          const rawSale = String(ops?.Sale?.[0] ?? ops?.sale?.[0] ?? '').replace(/\D/g, '')
          const rawRent = String(ops?.Rent?.[0] ?? ops?.rent?.[0] ?? '').replace(/\D/g, '')
          if (rawSale) { precio = rawSale; operacion = 'venta' }
          else if (rawRent) { precio = rawRent; operacion = 'renta' }
        }

        for (const m of ((np as any).measurement ?? []) as any[]) {
          if (m.key === 'total_surface' && !m2) m2 = String(m.original_value ?? '')
          if (m.key === 'surface' && !m2Terreno) m2Terreno = String(m.original_value ?? '')
        }

        for (const b of ((np as any).basic_info ?? []) as any[]) {
          const v = parseNum(b.value)
          if (b.key === 'suite_amount'       && recamaras       === null) recamaras       = conteo(v, TOPE.recamaras)
          if (b.key === 'bathroom_amount'    && banos           === null) banos           = conteo(v, TOPE.banos)
          if (b.key === 'toilet_amount'      && mediosBanos     === null) mediosBanos     = conteo(v, TOPE.mediosBanos)
          if (b.key === 'parking_lot_amount' && estacionamientos=== null) estacionamientos= conteo(v, TOPE.estacionamientos)
        }

        if (!direccion) {
          const loc = String((np as any).location ?? (np as any).address ?? '')
          if (loc) direccion = loc.replace(/\|/g, ',').replace(/\s{2,}/g, ' ').trim()
        }

        if (!zona) {
          const l = String((np as any).location ?? '').toLowerCase()
          if (/quer[eé]taro/.test(l))                zona = 'queretaro'
          else if (/monterrey|nuevo\s*le[oó]n/.test(l)) zona = 'monterrey'
          else if (/puebla/.test(l))                 zona = 'puebla'
        }

        if (!imagenes.length) {
          const imgs = (np as any).pictures?.images
          if (Array.isArray(imgs)) imagenes = imgs.filter(Boolean).slice(0, TOPE_FOTOS)
        }
      }

      // Título desde edited_ficha.title (más limpio que property.address)
      if (!titulo) {
        const m = html.match(/"edited_ficha"\s*:\s*\{[^{}]{0,800}"title"\s*:\s*"([^"]+)"/)
        if (m?.[1]) titulo = decodeEntities(m[1])
      }

      // Descripción en texto plano desde los chunks RSC (id:T<hex>,<texto>)
      if (!descripcion) {
        const allRsc = [...html.matchAll(/self\.__next_f\.push\(\[1,"([\s\S]*?)"\]\)/g)]
          .map(b => b[1]
            .replace(/\\"/g, '"').replace(/\\\\/g, '\\')
            .replace(/\\n/g, '\n').replace(/\\r/g, '\r').replace(/\\t/g, '\t')
            .replace(/\\u([0-9a-fA-F]{4})/g, (_, c) => String.fromCharCode(parseInt(c, 16)))
          ).join('')
        // Tomar el chunk de texto plano (el de menor tamaño entre los T<hex>,<text>)
        // ficha.info emite dos: HTML (~17:T7fa) y plano (~18:T518)
        const txtMatches = [...allRsc.matchAll(/\d+:T[0-9a-f]+,([\s\S]+?)(?=\n?\d+:|$)/g)]
        const plainChunk = txtMatches.reduce<string | null>((best, m) =>
          (!best || m[1].length < best.length) ? m[1] : best, null)
        if (plainChunk) {
          descripcion = plainChunk
            .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
            .replace(/\s+/g, ' ').trim().slice(0, 3000)
        }
      }
    }

    // ── 0b3. Tokko Broker, plantilla clásica (sgbienesraices y similares) ───
    // Se reconoce por el marcado, no por el dominio: cualquier inmobiliaria con
    // Tokko entra por aquí. Manda sobre el camino genérico porque sus datos
    // vienen etiquetados uno por uno en vez de adivinados del texto.
    let tokkoTrajoFotos = false
    {
      const tk = parseTokkoTfw(html, url)
      if (tk) {
        if (!titulo)      titulo      = tk.titulo
        if (!descripcion) descripcion = tk.descripcion
        if (!precio)      precio      = tk.precio
        if (!direccion)   direccion   = tk.direccion
        if (!m2)          m2          = tk.m2
        if (!m2Terreno)   m2Terreno   = tk.m2Terreno
        if (recamaras        === null) recamaras        = tk.recamaras
        if (banos            === null) banos            = tk.banos
        if (mediosBanos      === null) mediosBanos      = tk.mediosBanos
        if (estacionamientos === null) estacionamientos = tk.estacionamientos
        if (!tipo)      tipo      = mapTipo(tk.tipoTexto)
        if (!operacion) operacion = tk.operacion
        if (!zona && tk.estado) {
          zona = tk.estado === 'Querétaro'  ? 'queretaro'
               : tk.estado === 'Nuevo León' ? 'monterrey'
               : tk.estado === 'Puebla'     ? 'puebla'
               : tk.estado
        }
        if (!imagenes.length && tk.imagenes.length) {
          imagenes = tk.imagenes
          tokkoTrajoFotos = true
        }
      }
    }

    // ── 0c. NocNok platform (realtydreamsmexico.com y similares) ────────────
    if (html.includes('nocnok-img')) {
      const np = extractNocNokProperty(html)
      if (np) {
        if (np.title) titulo = String(np.title)
        if (np.description) descripcion = String(np.description)
        const sp = parseNum(np.salePrice)
        const rp = parseNum(np.rentPrice)
        if (sp) { precio = String(Math.round(sp)); operacion = 'venta' }
        else if (rp) { precio = String(Math.round(rp)); operacion = 'renta' }
        if (!operacion) operacion = np.isSale ? 'venta' : np.isRent ? 'renta' : null
        recamaras = conteo(parseNum(np.bedrooms), TOPE.recamaras)
        banos = conteo(parseNum(np.fullBathrooms), TOPE.banos)
        mediosBanos = conteo(parseNum(np.halfBathrooms), TOPE.mediosBanos)
        estacionamientos = conteo(parseNum(np.parkingSpaces), TOPE.estacionamientos)
        const cs = parseNum(np.constructionSize); if (cs) m2 = String(Math.round(cs))
        const ls = parseNum(np.lotSize); if (ls) m2Terreno = String(Math.round(ls))
        if (!tipo) tipo = mapTipo(String(np.type ?? '') + ' ' + String(np.subtype ?? ''))
        if (!direccion) {
          const parts = [np.settlement, np.county, np.state].filter(Boolean).map(String)
          if (parts.length) direccion = parts.join(', ')
        }
        if (!zona) {
          const loc = [np.state ?? '', np.county ?? ''].join(' ').toLowerCase()
          if (/quer[eé]taro/.test(loc)) zona = 'queretaro'
          else if (/monterrey|nuevo\s*le[oó]n/.test(loc)) zona = 'monterrey'
          else if (/puebla/.test(loc)) zona = 'puebla'
        }
        if (Array.isArray(np.pictureUrls)) {
          imagenes = (np.pictureUrls as unknown[]).slice(0, TOPE_FOTOS).map(u => String(u))
        }
      }
    }

    // ── 0d. Inmobay — tipo/operación desde slug + __NEXT_DATA__ ─────────────────
    if (/inmobay\.com/i.test(url)) {
      // Slug contiene tipo y operación siempre (ej: "terreno-en-venta-hacienda-...")
      const slugMatch = url.match(/\/(?:propiedad|property)\/([^/?#]+)/i)
      if (slugMatch) {
        const slugWords = slugMatch[1].replace(/-/g, ' ')
        if (!tipo) tipo = mapTipo(slugWords)
        if (!operacion) operacion = mapOp(slugWords)
        if (!zona) {
          if (/quer[eé]taro|queretaro/.test(slugMatch[1])) zona = 'queretaro'
          else if (/monterrey|nuevo[\s-]?leon/.test(slugMatch[1])) zona = 'monterrey'
          else if (/puebla/.test(slugMatch[1])) zona = 'puebla'
        }
      }
      // __NEXT_DATA__ si el sitio usa Next.js (datos embebidos en el HTML)
      const nd = extractNextData(html)
      if (nd) {
        const pn = findPropertyNode(nd)
        if (pn) {
          if (!titulo && (pn.titulo ?? pn.title)) titulo = String(pn.titulo ?? pn.title)
          if (!descripcion && pn.description) descripcion = htmlText(String(pn.description))
          const sp = parseNum(pn.precio ?? pn.price ?? pn.precio_venta ?? pn.sale_price)
          if (sp && !precio) { precio = String(Math.round(sp)); operacion = operacion ?? 'venta' }
          const beds = parseNum(pn.recamaras ?? pn.bedrooms ?? pn.habitaciones)
          if (beds != null && recamaras === null) recamaras = conteo(beds, TOPE.recamaras)
          const bths = parseNum(pn.banos ?? pn.bathrooms ?? pn.banos_completos)
          if (bths != null && banos === null) banos = conteo(bths, TOPE.banos)
          const est = parseNum(pn.estacionamientos ?? pn.parking ?? pn.garage)
          if (est != null && estacionamientos === null) estacionamientos = conteo(est, TOPE.estacionamientos)
          const m2c = parseNum(pn.m2 ?? pn.area ?? pn.superficie_construida ?? pn.construccion)
          if (m2c && !m2) m2 = String(Math.round(m2c))
          const m2t = parseNum(pn.m2_terreno ?? pn.lot_size ?? pn.terreno)
          if (m2t && !m2Terreno) m2Terreno = String(Math.round(m2t))
        }
      }
      // Imágenes: patrón amplio para cualquier ruta de Inmobay (CDN puede variar)
      if (!imagenes.length) {
        const inm: string[] = []
        for (const m of html.matchAll(/https?:\/\/[^\s"'<>]+inmobay\.com\/[^\s"'<>?]+\.(?:jpg|jpeg|png|webp)/gi)) {
          const u = m[0].split('?')[0]
          if (!inm.includes(u)) inm.push(u)
        }
        if (inm.length) imagenes = inm.slice(0, TOPE_FOTOS)
      }
    }

    // ── 0e. inmuebles24: tipo/operación desde el slug de la URL ─────────────────
    // El título contiene el nombre de la colonia (p. ej. "Villas La Joya"), y
    // "villa" haría que mapTipo lo clasifique como casa. El slug es autoritativo:
    // "…-departamento-en-venta-villas-la-joya-<id>".
    if (/inmuebles24\.com/i.test(url)) {
      const sm = url.match(/\/clasificado\/([^/?#]+)/i)
      if (sm) {
        const words = sm[1].replace(/-/g, ' ')
        const tm = words.match(/\b(departamento|depto|casa|terreno|lote|local|oficina|bodega|nave|penthouse|loft|villa)\b/i)
        if (tm && !tipo) tipo = mapTipo(tm[1])
        const om = words.match(/\ben\s+(venta|renta|preventa|alquiler)\b/i)
        if (om && !operacion) operacion = mapOp(om[1])
      }
    }

    // ── 1. EasyBroker: JSON embebido HTML-encoded ─────────────────────────────
    // El HTML puede contener &quot;Property ID&quot; dentro de un atributo HTML.
    // Usamos un extractor con contador de profundidad para soportar JSON anidado.
    let ebData: Record<string, any> | null = null
    {
      const KEY = '&quot;Property ID&quot;'
      const keyIdx = html.indexOf(KEY)
      if (keyIdx !== -1) {
        // Buscar la llave de apertura { más cercana hacia atrás
        let braceStart = keyIdx
        while (braceStart > 0 && html[braceStart] !== '{') braceStart--
        if (html[braceStart] === '{') {
          // Decodificar entidades HTML en la subcadena
          const raw = html.slice(braceStart, Math.min(braceStart + 30000, html.length))
          const dec = raw.replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#39;/g, "'")
          // Encontrar la llave de cierre } correspondiente contando profundidad
          let depth = 0, i = 0, inStr = false
          for (; i < dec.length; i++) {
            const c = dec[i]
            if (inStr) {
              if (c === '\\') { i++; continue }
              if (c === '"') inStr = false
            } else {
              if (c === '"') inStr = true
              else if (c === '{') depth++
              else if (c === '}') { depth--; if (depth === 0) break }
            }
          }
          if (depth === 0) {
            try { ebData = JSON.parse(dec.slice(0, i + 1)) } catch { /* continúa */ }
          }
        }
      }
    }
    const ebMatch = ebData !== null
    if (ebData) {
      try {
        const eb = ebData

        recamaras       = conteo(parseNum(eb['Bedrooms']), TOPE.recamaras)
        banos           = conteo(parseNum(eb['Bathrooms'] ?? eb['Full Bathrooms']), TOPE.banos)
        mediosBanos     = conteo(parseNum(eb['Half Bathrooms'] ?? eb['Half Baths']), TOPE.mediosBanos)
        estacionamientos = conteo(parseNum(eb['Parking Spaces'] ?? eb['Parking']), TOPE.estacionamientos)

        const constArea = parseNum(eb['Area M2'] ?? eb['Construction M2'] ?? eb['Constructed Area'])
        if (constArea) m2 = String(constArea)
        const lotArea = parseNum(eb['Lot M2'] ?? eb['Lot Size M2'] ?? eb['Land M2'])
        if (lotArea) m2Terreno = String(lotArea)

        // El precio puede venir como número o como objeto { amount, currency }
        const extractPrice = (v: any): number | null => {
          if (v == null) return null
          if (typeof v === 'object') return parseNum(v?.amount ?? v?.Amount)
          return parseNum(v)
        }
        const saleP = extractPrice(eb['Sale Price'] ?? eb['sale_price'])
        const rentP = extractPrice(eb['Rent Price'] ?? eb['rent_price'])
        if (saleP)      { precio = String(Math.round(saleP)); operacion = operacion || 'venta' }
        else if (rentP) { precio = String(Math.round(rentP)); operacion = operacion || 'renta' }

        if (eb['Property Type']) tipo = mapTipo(String(eb['Property Type']))
        if (eb['Operation Type']) operacion = mapOp(String(eb['Operation Type'])) ?? operacion

        const parts = [eb['Property Neighborhood'], eb['Property City'], eb['Property State']].filter(Boolean).map(String)
        if (parts.length) direccion = parts.join(', ')

        const locStr = [eb['Property City'], eb['Property State']].filter(Boolean).join(' ').toLowerCase()
        if (/quer[eé]taro/.test(locStr))                              zona = 'queretaro'
        else if (/monterrey|nuevo\s*le[oó]n/.test(locStr))           zona = 'monterrey'
        else if (/puebla/.test(locStr))                               zona = 'puebla'
      } catch { /* continue */ }
    }

    // ── 2. JSON-LD schema.org (Lamudi y portales estándar) ────────────────────
    let ldPrice = ''
    if (!ebMatch) {
      const nodes = extractJsonLdNodes(html)
      // Nodo de la propiedad: tipo inmobiliario o que traiga oferta/recámaras.
      const propNode = nodes.find(n =>
        /Residence|House|Apartment|RealEstate|Product|Offer|Place|Accommodation/i.test(ldType(n)) &&
        (n.offers || n.numberOfBedrooms != null || n.numberOfRooms != null || n.floorSize || n.name)
      )
      if (propNode) {
        if (propNode.name && !titulo) titulo = decodeEntities(String(propNode.name)).trim()
        if (propNode.description && !descripcion) descripcion = htmlText(String(propNode.description))

        const beds = parseNum(propNode.numberOfBedrooms ?? propNode.numberOfRooms)
        if (beds != null && recamaras === null) recamaras = conteo(beds, TOPE.recamaras)
        const baths = parseNum(propNode.numberOfBathroomsTotal ?? propNode.numberOfBathrooms)
        if (baths != null && banos === null) banos = conteo(baths, TOPE.banos)

        const floor = propNode.floorSize?.value ?? propNode.floorSize
        const floorN = parseNum(typeof floor === 'object' ? floor?.value : floor)
        if (floorN && !m2) m2 = String(Math.round(floorN))

        const offer = Array.isArray(propNode.offers) ? propNode.offers[0] : propNode.offers
        const p = parseNum(offer?.price ?? offer?.lowPrice ?? offer?.highPrice)
        if (p) { ldPrice = String(Math.round(p)); operacion = operacion || mapOp(ldType(offer) + ' ' + (offer?.businessFunction ?? '')) }

        if (!tipo) tipo = mapTipo(ldType(propNode) + ' ' + (titulo || ''))

        // Dirección desde address (objeto PostalAddress o string)
        const addr = propNode.address
        if (addr && !direccion) {
          if (typeof addr === 'string') direccion = decodeEntities(addr).trim()
          else {
            const ap = [addr.streetAddress, addr.addressLocality, addr.addressRegion].filter(Boolean).map((x: any) => decodeEntities(String(x)))
            if (ap.length) direccion = ap.join(', ')
          }
        }
      }
      // Operación desde breadcrumb del JSON-LD (Lamudi: "Venta")
      if (!operacion) {
        const crumb = nodes.find(n => /BreadcrumbList/i.test(ldType(n)))
        const names = (crumb?.itemListElement ?? []).map((e: any) => e?.name).filter(Boolean).join(' ')
        operacion = mapOp(names)
      }
    }

    // ── 3. Descripción completa desde markup conocido ─────────────────────────
    // EasyBroker: <p class="text-description">; otros portales: contenedores comunes.
    // Se ejecuta también cuando ya hay una descripción MUY corta: en pincali/
    // EasyBroker el JSON-LD trae un resumen pobre ("Casa en condominio en X")
    // mientras el cuerpo (text-description) tiene la ficha real y más rica.
    if (!descripcion || descripcion.length < 80) {
      const descSelectors = [
        /<p[^>]+class="[^"]*text-description[^"]*"[^>]*>([\s\S]*?)<\/p>/i,                 // EasyBroker
        /<div[^>]+class="[^"]*listing-description[^"]*"[^>]*>([\s\S]*?)<\/div>/i,          // wpsight (gminmobiliaria)
        /<div[^>]+(?:id|class)="[^"]*(?:descripcion|description|property-description)[^"]*"[^>]*>([\s\S]*?)<\/div>/i,
      ]
      for (const sel of descSelectors) {
        const m = html.match(sel)
        if (m?.[1]) {
          const cand = htmlText(m[1])
          if (cand.length > 30 && cand.length > descripcion.length) { descripcion = cand; break }
        }
      }
    }

    // ── 4. Título ─────────────────────────────────────────────────────────────
    if (!titulo) {
      titulo = getMeta(html, 'og:title')
            || getMeta(html, 'twitter:title')
            || (html.match(/<title>([^<]+)<\/title>/)?.[1] ?? '')
    }
    titulo = decodeEntities(titulo)
      .replace(/\s*[-|–·]\s*(easy\s*broker|easybroker|gm\s*agencia|gm\s*inmobiliaria|lamudi|inmobay|reval|inmuebles\s*24|inmuebles24).*/i, '')
      // Quita precios incrustados en el título (Inmobay: "Departamento en Venta MXN 4,200,000.00 ...")
      .replace(/\s*(?:MXN|MX\$|USD|\$)\s*[\d][\d,]*(?:\.\d+)?/i, '')
      .replace(/\s+ubicad[oa]\s+en\s+.*/i, '')
      .replace(/\s*\|\s*[^|]*$/, '')
      .trim()

    // ── 5. Dirección desde el título ("... ubicada en <Lugar>") ───────────────
    if (!direccion) {
      const ogt = decodeEntities(getMeta(html, 'og:title') || titulo)
      const mUbic = ogt.match(/ubicad[oa]\s+en\s+(.+?)(?:\s*$)/i)
      if (mUbic) direccion = mUbic[1].replace(/\s*[-|].*$/, '').trim()
    }

    // ── 6. Descripción fallback desde meta og ─────────────────────────────────
    if (!descripcion) {
      const cand = decodeEntities(getMeta(html, 'og:description') || getMeta(html, 'description'))
      // Evita basura tipo "valerareal.inmobay.com" o dominios/sitios muy cortos.
      if (cand.length > 40 && !/^[\w.-]+\.(com|mx|net|org)\b/i.test(cand)) descripcion = cand
    }

    // ── 7. Campos del cuadro de características (spec map) ─────────────────────
    // El spec map ya cubre reval (Tokko), Inmobay y gminmobiliaria (wpsight).
    // JSON-LD (Lamudi) tiene prioridad porque ya pobló estos campos arriba.
    if (recamaras === null) {
      recamaras = conteo(specInt('recamaras', 'dormitorios', 'habitaciones', 'recamara') ??
        firstInt(dhtml.match(/(\d+)\s*rec[aá]maras?/i)?.[1]), TOPE.recamaras)
    }
    // Baños con medio en una sola cifra: "2½ Baños", "2 1/2 baños", "2.5 baños"
    // (común en constructoras como GP Vivienda) → 2 completos + 1 medio baño.
    {
      const mBanoMedio = dhtml.match(/(\d+)\s*(?:½|1\s*\/\s*2|[.,]5)\s*ba[ñn]os?/i)
      if (mBanoMedio) {
        if (banos === null)       banos       = conteo(parseInt(mBanoMedio[1], 10), TOPE.banos)
        if (mediosBanos === null) mediosBanos = 1
      }
    }
    if (banos === null) {
      const full = dhtml.match(/(\d+)\s*ba[ñn]os?\s*completos?/i)?.[1]
      banos = conteo(firstInt(full) ?? specInt('banos', 'banos completos', 'bano') ??
        firstInt(dhtml.match(/(\d+)\s*ba[ñn]os?/i)?.[1]), TOPE.banos)
    }
    if (mediosBanos === null) {
      mediosBanos = conteo(specInt('medios banos', 'num medios banos', 'medio bano') ??
        firstInt(dhtml.match(/(\d+)\s*medios?\s*ba[ñn]os?/i)?.[1]), TOPE.mediosBanos)
    }
    if (estacionamientos === null) {
      estacionamientos = conteo(specInt('estacionamientos', 'estacionamiento', 'cocheras', 'cajones', 'parking', 'garage') ??
        firstInt(dhtml.match(/(\d+)\s*(?:estacionamientos?|cajones?|parking)/i)?.[1]), TOPE.estacionamientos)
    }

    // ── 8. Superficies (construcción / terreno) ───────────────────────────────
    // Se busca sobre el texto visible, no sobre el HTML: así "construccion.svg"
    // (un ícono) ya no cuenta como la etiqueta "construcción".
    // El patrón "122 m² Constr." (valor ANTES de la etiqueta) se prueba primero,
    // porque con "122 m² Constr. 108 m² Terreno" el patrón inverso se saltaría al
    // 108 del terreno. La ventana entre número y etiqueta se deja corta a
    // propósito para que no cruce de una ficha a la otra.
    const sup = superficies(textoPlano(dhtml))
    if (!m2) {
      const sp = specInt('construccion', 'construida', 'superficie construida', 'sup construida', 'total construido', 'construido', 'm construccion')
      // Lamudi: <div class="area-value">306 m²</div>
      const lam = dhtml.match(/area-value["'][^>]*>\s*([\d,.]+)/i)
      if (sp != null) m2 = String(sp)
      else if (lam) m2 = stripThousands(lam[1])
      else if (sup.constr) m2 = stripThousands(sup.constr)
    }
    if (!m2Terreno) {
      const sp = specInt('terreno', 'superficie terreno', 'superficie del terreno', 'sup terreno', 'm terreno')
      // Lamudi: <span class="lot-area-value">251 m²</span>
      const lot = dhtml.match(/lot-area-value["'][^>]*>\s*([\d,.]+)/i)
      if (sp != null) m2Terreno = String(sp)
      else if (lot) m2Terreno = stripThousands(lot[1])
      else if (sup.terreno) m2Terreno = stripThousands(sup.terreno)
    }

    // ── 9. Precio (orden de prioridad por fiabilidad) ─────────────────────────
    if (!precio) {
      // a) JSON-LD
      if (ldPrice) precio = ldPrice
      // a2) microdata / meta de precio (gminmobiliaria: itemprop="price" content="12300")
      if (!precio) {
        const mp = getMeta(html, 'product:price:amount') || getMeta(html, 'og:price:amount')
          || html.match(/itemprop=["']price["'][^>]+content=["']([\d.,]+)["']/i)?.[1]
          || html.match(/content=["']([\d.,]+)["'][^>]+itemprop=["']price["']/i)?.[1] || ''
        const n = parseNum(mp)
        if (n && n >= 1000) precio = String(Math.round(n))
      }
      // b) og:title con MXN/$ (Inmobay)
      if (!precio) {
        const ot = decodeEntities(getMeta(html, 'og:title')).match(/(?:MXN|MX\$|\$)\s*([\d][\d,]*(?:\.\d{1,2})?)/i)
        if (ot) precio = ot[1].replace(/,/g, '').split('.')[0]
      }
      // c) "MXN 17,899,000" en el cuerpo (Tokko/reval)
      if (!precio) {
        const mxn = dhtml.match(/MXN\s*\$?\s*([\d]{1,3}(?:,[\d]{3})+(?:\.\d+)?)/i)
        if (mxn) precio = mxn[1].replace(/,/g, '').split('.')[0]
      }
      // d) Genérico "$X,XXX..." ignorando mantenimiento/enganche/apartado
      if (!precio) {
        for (const m of dhtml.matchAll(/\$\s*([\d]{1,3}(?:,[\d]{3})+(?:\.\d+)?)/g)) {
          const ctx = dhtml.slice(Math.max(0, (m.index ?? 0) - 32), m.index).toLowerCase()
          if (/manten|engan|aparta|abono|m²|metro/.test(ctx)) continue
          precio = m[1].replace(/,/g, '').split('.')[0]
          break
        }
      }
    }

    // ── 10. Imágenes: CDNs conocidos + genéricos, deduplicadas ────────────────
    // Skipped when already populated (e.g. by NocNok parser from pictureUrls)
    if (!imagenes.length) {
    const imgPatterns = [
      /https?:\/\/[^\s"'<>?]*tuhabi\.(?:mx|co)\/[^\s"'<>?]+\.(?:jpg|jpeg|png|webp)/gi,     // TuHabi MX/CO
      /https?:\/\/[^\s"'<>?]*habi\.co\/[^\s"'<>?]+\.(?:jpg|jpeg|png|webp)/gi,               // Habi (filial)
      // EasyBroker: CON su query. Las imágenes van FIRMADAS (?s=…&version=…) y
      // sin la firma el servidor responde 403, así que se guardaban enlaces
      // muertos: las fotos se importaban pero salían en blanco en la ficha.
      /https?:\/\/assets\.easybroker\.com\/property_images\/[^\s"'<>?]+\.(?:jpg|jpeg|png|webp)(?:\?[^\s"'<>]+)?/gi,
      /https?:\/\/static\.tokkobroker\.com\/pictures\/[^\s"'<>?]+\.(?:jpg|jpeg|png|webp)/gi,    // reval (Tokko)
      /https?:\/\/[^\s"'<>?]*inmobay\.com\/[^\s"'<>?]+\.(?:jpg|jpeg|png|webp)/gi, // inmobay (cualquier ruta)
      // WordPress (gminmobiliaria, paxcobienesraices). avif: hay sitios que con
      // su plugin de optimización ya SOLO guardan .avif (no existe el .jpg) y la
      // propiedad entraba con la pura imagen de redes sociales.
      /https?:\/\/[^\s"'<>?]+\/wp-content\/uploads\/[^\s"'<>?]+\.(?:jpg|jpeg|png|webp|avif)/gi,
      /https?:\/\/[^\s"'<>?]+\.(?:cloudfront\.net|amazonaws\.com)\/[^\s"'<>?]+\.(?:jpg|jpeg|png|webp)/gi,
      // Lamudi: URLs base64 SIN extensión (img.lamudi.com.mx/<token>)
      /https?:\/\/img\.lamudi\.com\.mx\/[^\s"'<>)]+/gi,
      // Firebase Storage (Sadasi, etc.): CON su query (alt=media&token=…) que es
      // obligatorio para cargar. &amp; incluido porque la URL viene HTML-escapada.
      /https?:\/\/firebasestorage\.googleapis\.com\/[^\s"'<>]+?\.(?:jpg|jpeg|png|webp)(?:\?[^\s"'<>]*)?/gi,
    ]
    // Las fotos no siempre viven en etiquetas <img>. Muchos portales las
    // llevan dentro de un <script> con datos JSON, y ahi las barras van
    // escapadas:  https:\/\/assets.easybroker.com\/property_images\/...
    // Contra ese texto las expresiones de arriba no casan NADA y la propiedad
    // se importa sin una sola foto, aunque la pagina las tenga todas. Se
    // busca sobre una copia con los escapes deshechos (de JSON y de HTML),
    // ademas de sobre el original.
    const htmlFotos = html
      .replace(/\\\//g, '/')
      .replace(/\\u002[fF]/g, '/')
      .replace(/&#0?47;/g, '/')
    const rawImgs: string[] = []
    for (const pat of imgPatterns) {
      for (const m of html.matchAll(pat)) rawImgs.push(limpiarUrlImg(m[0]))
      if (htmlFotos !== html) {
        for (const m of htmlFotos.matchAll(pat)) rawImgs.push(limpiarUrlImg(m[0]))
      }
    }
    // Descarta logos, íconos, avatares y recortes (no son fotos de la propiedad).
    // og-propiedad-NNNN: tarjeta para redes que arma el sitio (Pax), no una foto.
    const junk = /(logo|icon|favicon|avatar|sprite|placeholder|cropped-|whatsapp-image-2021|og-propiedad-\d|-32x32|-150x150|-180x180|-192x192|-270x270)/i
    const limpiados = rawImgs.filter(u => !junk.test(u))
    // Dedup conservando la variante más grande de cada imagen.
    const best = new Map<string, { url: string; w: number }>()
    for (const u of limpiados) {
      let base = u
      let w = 999999
      const lam = u.match(/img\.lamudi\.com\.mx\/(.+)$/)
      if (lam) {
        // El token base64 codifica la imagen ("key") y el tamaño ("resize"):
        // deduplicamos por la imagen real y conservamos el ancho mayor.
        try {
          let tok = lam[1].replace(/-/g, '+').replace(/_/g, '/')
          while (tok.length % 4) tok += '='
          const j = JSON.parse(atob(tok))
          base = `lamudi:${j?.key ?? lam[1]}`
          w = Number(j?.edits?.resize?.width) || 0
        } catch { base = u; w = 999999 }
      } else {
        const m = u.match(/-(\d+)x(\d+)(\.(?:jpe?g|png|webp|avif))$/i)
        w = m ? parseInt(m[1], 10) : 999999
        base = m ? u.replace(/-\d+x\d+(\.(?:jpe?g|png|webp|avif))$/i, '$1') : u
      }
      const cur = best.get(base)
      if (!cur || w > cur.w) best.set(base, { url: u, w })
    }
    imagenes = [...best.values()].map(v => v.url)
    } // end !imagenes.length block

    // ── 10a-eb. EasyBroker (pincali y portales EB): sólo la carpeta de ESTA
    // propiedad. Las fotos viven en
    //   assets.easybroker.com/property_images/<carpetaPropiedad>/<foto>/EB-XXXX.jpg
    // y la página incluye galerías de "propiedades similares" (otras carpetas).
    // Se conserva la carpeta del og:image/JSON-LD (la principal) o, si no se
    // puede leer, la carpeta que más fotos aporta.
    if (imagenes.some(u => /assets\.easybroker\.com\/property_images\//.test(u))) {
      const folderOf = (u: string) => u.match(/property_images\/(\d+)\//)?.[1] ?? ''
      let target = folderOf(getMeta(html, 'og:image') || getMeta(html, 'og:image:secure_url'))
      if (!target) {
        const count = new Map<string, number>()
        for (const u of imagenes) { const f = folderOf(u); if (f) count.set(f, (count.get(f) ?? 0) + 1) }
        let max = 0
        for (const [f, n] of count) if (n > max) { max = n; target = f }
      }
      if (target) {
        imagenes = imagenes.filter(u =>
          !/assets\.easybroker\.com\/property_images\//.test(u) || folderOf(u) === target)
      }

      // La MISMA foto aparece dos veces: la del og:image lleva ?height=300
      // (miniatura) y la de la galería va a tamaño completo. Como ahora se
      // conserva el query para no perder la firma, las dos se veían distintas
      // y la portada salía duplicada. Se agrupa por la ruta de la foto y se
      // prefiere la que NO pide un tamaño reducido.
      const porFoto = new Map<string, string>()
      for (const u of imagenes) {
        if (!/assets\.easybroker\.com\/property_images\//.test(u)) { porFoto.set(u, u); continue }
        const clave = u.split('?')[0]
        const previa = porFoto.get(clave)
        const esChica = /[?&](height|width)=/i.test(u)
        if (!previa || (/[?&](height|width)=/i.test(previa) && !esChica)) porFoto.set(clave, u)
      }
      imagenes = [...porFoto.values()]
    }

    // ── 10a-navent. inmuebles24 / Navent: fotos del aviso en máxima resolución ─
    // Las fotos viven en img*.naventcdn.com/avisos/<carpeta>/<tamaño>/<id>.jpg.
    // La página trae la galería del aviso + miniaturas de "propiedades similares"
    // (otras carpetas). Se agrupa por carpeta y se toma la que MÁS fotos tiene
    // (la propiedad), reconstruyendo cada foto en 1200x1200 (la variante grande).
    if (imagenes.length < 3 && /naventcdn\.com\/avisos\//i.test(html)) {
      const porCarpeta = new Map<string, Set<string>>()
      for (const m of html.matchAll(/(https?:\/\/[a-z0-9.]*naventcdn\.com\/avisos\/[\d/]+?)\/\d+x\d+\/(\d+)\.(?:jpe?g|png|webp)/gi)) {
        const carpeta = m[1]
        if (!porCarpeta.has(carpeta)) porCarpeta.set(carpeta, new Set())
        porCarpeta.get(carpeta)!.add(m[2])
      }
      let mejor = ''
      let max = 0
      for (const [carpeta, ids] of porCarpeta) {
        if (ids.size > max) { max = ids.size; mejor = carpeta }
      }
      if (mejor && max >= 1) {
        imagenes = [...porCarpeta.get(mejor)!].map(id => `${mejor}/1200x1200/${id}.jpg`).slice(0, TOPE_FOTOS)
      }
    }

    // ── 10a-wix. Wix (static.wixstatic.com): fotos reales, sin íconos ni logos ─
    // Los sitios Wix sirven muchísimas variantes de static.wixstatic.com: íconos de
    // amenidades, logos, redes sociales y miniaturas borrosas. Filtramos a fotos de
    // contenido: media-id con hash largo (descarta íconos con nombre tipo
    // "football.png"/"facebook.png") que además aparezcan grandes (≥200px) o como
    // placeholder borroso de galería (blur_ = foto real que Wix carga en diferido).
    // Se reconstruye la URL original (sin el transform /v1/fill/…) para máxima calidad.
    if (imagenes.length < 3 && /static\.wixstatic\.com\/media\//i.test(html)) {
      const info = new Map<string, { w: number; blur: boolean }>()
      for (const m of html.matchAll(/https:\/\/static\.wixstatic\.com\/media\/[^"'\s)]+/gi)) {
        const u = m[0]
        const idm = u.match(/\/media\/([0-9a-f]{6,}_[0-9a-f]{16,}(?:~mv2)?\.(?:jpe?g|png|webp))/i)
        if (!idm) continue
        const id = idm[1]
        const wm = u.match(/[,/]w_(\d+)/)
        const w = wm ? parseInt(wm[1], 10) : 9999
        const blur = /[,/]blur_/.test(u)
        const cur = info.get(id) ?? { w: 0, blur: false }
        info.set(id, { w: Math.max(cur.w, w), blur: cur.blur || blur })
      }
      const wix = [...info.entries()]
        .filter(([, v]) => v.w >= 200 || v.blur)
        .map(([id]) => `https://static.wixstatic.com/media/${id}`)
      if (wix.length) imagenes = [...new Set([...imagenes, ...wix])].slice(0, TOPE_FOTOS_GENERICO)
    }

    // ── 10b. Fallback genérico: cualquier <img>/<source>, resolviendo rutas
    // relativas a absolutas. Cubre sitios propios de desarrolladoras que no usan
    // un CDN conocido (p. ej. procesadesarrollos.com.mx, con src="img/foto.webp").
    // Si las fotos vienen de la galería de Tokko ya están completas; dejar
    // entrar el barrido genérico sólo metería logos e íconos de la plantilla.
    if (imagenes.length < 3 && !tokkoTrajoFotos) {
      const found: string[] = []
      const addImg = (raw: string) => {
        if (!raw) return
        const v = raw.trim()
        if (!v || v.startsWith('data:')) return
        try {
          const abs = new URL(decodeEntities(v), url).href
          // La extensión se valida en la RUTA (sin query); la URL final conserva
          // el query si lo necesita (Firebase/firmadas) vía limpiarUrlImg.
          if (/\.(jpe?g|png|webp)$/i.test(abs.split('?')[0])) {
            const final = limpiarUrlImg(abs)
            if (!found.includes(final)) found.push(final)
          }
        } catch { /* url inválida/relativa irresoluble */ }
      }
      // src / lazy-load attrs (toma la primera URL si viene un srcset)
      for (const m of html.matchAll(/<(?:img|source)[^>]+(?:src|data-src|data-original|data-lazy|data-srcset)=["']([^"']+)["']/gi)) {
        addImg(m[1].split(',')[0].trim().split(/\s+/)[0])
      }
      for (const m of html.matchAll(/srcset=["']([^"']+)["']/gi)) {
        addImg(m[1].split(',')[0].trim().split(/\s+/)[0])
      }
      // Descarta logos, íconos y adornos; conserva fotos.
      const junkGen = /(logo|icon|favicon|avatar|sprite|placeholder|banner|header|footer|whatsapp|bg[-_]|background)/i
      const limpiadosGen = found.filter(u => !junkGen.test(u))
      if (limpiadosGen.length) {
        imagenes = [...new Set([...imagenes, ...limpiadosGen])].slice(0, TOPE_FOTOS_GENERICO)
      }
    }

    // ── 11. Fallbacks finales para tipo / operación / imágenes / zona ─────────
    if (!tipo) {
      tipo = mapTipo(titulo + ' ' + getMeta(html, 'og:title'))
    }
    // Sitios de desarrolladora (gpvivienda…) no dicen "casa" en el título ni en
    // og:title. Se decide por la palabra dominante del texto visible, exigiendo
    // ventaja clara para no clasificar mal un portal que menciona ambas.
    if (!tipo) {
      const t = textoPlano(dhtml).toLowerCase()
      const cuenta = (re: RegExp) => (t.match(re) ?? []).length
      const candidatos: [typeof tipo, number][] = [
        ['casa',          cuenta(/\bcasas?\b/g)],
        ['departamento',  cuenta(/\bdepartamentos?\b|\bdeptos?\b/g)],
        ['local',         cuenta(/\blocales?\b|\boficinas?\b|\bbodegas?\b/g)],
        ['terreno',       cuenta(/\bterrenos?\b|\blotes?\b/g)],
      ]
      candidatos.sort((a, b) => b[1] - a[1])
      const [mejor, nMejor] = candidatos[0]
      const nSegundo = candidatos[1][1]
      if (nMejor >= 3 && nMejor >= nSegundo * 3) tipo = mejor
    }
    if (!operacion) {
      const snippet = titulo + ' ' + getMeta(html, 'og:title') + ' ' + url + ' ' + html.slice(0, 3000)
      operacion = /\brenta\b|alquiler/i.test(snippet) ? 'renta' : 'venta'
    }
    if (!imagenes.length) {
      const og = getMeta(html, 'og:image') || getMeta(html, 'og:image:secure_url')
      if (og) imagenes = [limpiarUrlImg(og)]
    }
    if (!zona) {
      const haystack = (direccion + ' ' + titulo + ' ' + url).toLowerCase()
      if (/quer[eé]taro|qro\b/.test(haystack))               zona = 'queretaro'
      else if (/monterrey|nuevo\s*le[oó]n|\bmty\b/.test(haystack)) zona = 'monterrey'
      else if (/puebla/.test(haystack))                  zona = 'puebla'
    }

    // ── Sadasi (sadasi.com) ────────────────────────────────────────────────
    // Trae los m² en un JSON de la página y la ubicación/modelo en la ruta del
    // URL: /<ciudad-estado>/<desarrollo>/<modelo>. Ej:
    // /aguascalientes-aguascalientes/villas-de-montecassino/milan
    let modeloHint = ''
    try {
      if (/(^|\.)sadasi\.com$/i.test(new URL(url).hostname)) {
        const segs = new URL(url).pathname.split('/').filter(Boolean)
        if (segs.length >= 2 && !direccion) {
          const desarrollo = tituloModelo(segs[1].replace(/-/g, ' '))
          const ubic = [...new Set(tituloModelo(segs[0].replace(/-/g, ' ')).split(' '))].join(' ')
          direccion = `${desarrollo}, ${ubic}`
        }
        // La página embebe VARIOS modelos del desarrollo; hay que tomar los datos
        // del modelo EXACTO de esta URL (por slug/título), no del primero que
        // aparezca — si no, salían recámaras/m² de otro modelo (o faltaban).
        const slugMod = (segs[2] ?? '').replace(/-/g, ' ').toLowerCase().trim()
        const tituloNorm = (titulo ?? '').toLowerCase().trim()
        let mejor: any = null
        for (const om of html.matchAll(/\{[^{}]*"model_name"[^{}]*\}/g)) {
          try {
            const obj = JSON.parse(decodeEntities(om[0]).replace(/\\u0026/gi, '&').replace(/\\\//g, '/'))
            const nm = String(obj.model_name ?? obj.name ?? '').toLowerCase().trim()
            if (!nm) continue
            if (nm === slugMod || nm === tituloNorm) { mejor = obj; break }        // match exacto
            if (!mejor && (slugMod.includes(nm) || nm.includes(slugMod))) mejor = obj // parcial
          } catch { /* json malformado */ }
        }
        if (mejor) {
          if (mejor.number_of_bedrooms != null)  recamaras = parseInt(String(mejor.number_of_bedrooms), 10) || recamaras
          if (mejor.number_of_bathrooms != null) banos = Math.floor(parseFloat(String(mejor.number_of_bathrooms))) || banos
          if (mejor.parking_spaces != null)      estacionamientos = parseInt(String(mejor.parking_spaces), 10) || estacionamientos
          if (mejor.square_meters_of_construction) m2 = String(Math.round(parseFloat(String(mejor.square_meters_of_construction))))
          if (mejor.square_meters_of_land)         m2Terreno = String(Math.round(parseFloat(String(mejor.square_meters_of_land))))
        }
        // Fallback (sin match): tomar el primer valor del HTML, como con m².
        if (!m2)       { const mc = html.match(/square_meters_of_construction"\s*:\s*([\d.]+)/i); if (mc) m2 = String(Math.round(parseFloat(mc[1]))) }
        if (!m2Terreno){ const ml = html.match(/square_meters_of_land"\s*:\s*([\d.]+)/i);         if (ml) m2Terreno = String(Math.round(parseFloat(ml[1]))) }
        if (recamaras == null)       { const nb = html.match(/number_of_bedrooms"\s*:\s*"?(\d+)/i);        if (nb) recamaras = parseInt(nb[1], 10) || null }
        // Sadasi describe los deptos como "X habitaciones" (no "recámaras"); tomar
        // el número de la descripción del modelo. Ej: "Departamento de 2 habitaciones".
        if (recamaras == null)       { const rm = ((descripcion || '') + ' ' + html).match(/(\d+)\s*(?:rec[aá]maras?|habitaci[oó]n(?:es)?)/i); if (rm) recamaras = parseInt(rm[1], 10) || null }
        // FUENTE AUTORITATIVA de Sadasi: array de features del modelo, ej.
        // {"feature":"Recamaras","quantity":3}, {"feature":"Baños","quantity":3.5}
        // (3.5 = 3 baños + 1 medio baño), {"feature":"Espacios para auto","quantity":2}.
        // Sobrescribe lo demás porque describe EXACTAMENTE este modelo (la descripción
        // a veces trae el número como palabra "tres" y otros "N recámaras" son de otro modelo).
        for (const fm of html.matchAll(/"feature"\s*:\s*"([^"]+)"\s*,\s*"quantity"\s*:\s*([\d.]+)/g)) {
          const fn = fm[1].toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
          const q = parseFloat(fm[2])
          if (!isFinite(q) || q <= 0) continue
          if (/recamara|habitacion|dormitor/.test(fn)) recamaras = Math.round(q)
          else if (/bano/.test(fn)) { banos = Math.floor(q); if (q - Math.floor(q) >= 0.5) mediosBanos = 1 }
          else if (/espacio|auto|estacionamiento|cajon|cochera|garage/.test(fn)) estacionamientos = Math.round(q)
          else if (/construccion/.test(fn)) m2 = String(Math.round(q))
          else if (/terreno/.test(fn)) m2Terreno = String(Math.round(q))
        }
        if (banos == null)           { const nba = html.match(/number_of_bathrooms"\s*:\s*"?([\d.]+)/i);   if (nba) banos = Math.floor(parseFloat(nba[1])) || null }
        if (estacionamientos == null){ const np = html.match(/parking_spaces"\s*:\s*"?(\d+)/i);            if (np) estacionamientos = parseInt(np[1], 10) || null }

        // Sadasi titula la página con el nombre del modelo (ej. "Milán").
        if (titulo && titulo.length <= 30 && !/\s(en|de)\s/i.test(titulo)) modeloHint = titulo.trim()
        // Tipo: Sadasi vende DEPARTAMENTOS como "planta baja/alta", "roof top",
        // loft, penthouse; y CASAS como "Casa modelo". La ruta/título lo delata.
        const rutaTit = (new URL(url).pathname + ' ' + (titulo ?? '')).toLowerCase()
        if (/planta\s*(baja|alta)|departamento|\bdepto\b|\bloft\b|penthouse|roof\s*top|roof\s*garden/.test(rutaTit)) tipo = 'departamento'
        else if (!tipo && /\bcasa\b/.test(rutaTit)) tipo = 'casa'
      }
    } catch { /* URL inválida */ }

    const modelo = detectarModelo(html, titulo, url) || modeloHint

    // Enriquecer la ubicación con el JSON estructurado de WordPress (GP Vivienda,
    // etc.). Si trae estado y la dirección no lo menciona, se arma una dirección
    // limpia "proyecto, municipio, estado" para que el estado_mx salga correcto.
    const info = parseInfoJsonWp(html)
    if (info?.estado) {
      const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
      if (!direccion || !norm(direccion).includes(norm(info.estado))) {
        direccion = [info.proyecto, info.zona, info.estado].filter(Boolean).join(', ')
      }
    }

    // ── casasplatino.com — specs autoritativos del modelo principal ───────────
    // El HTML genérico saca bien título/precio/imágenes, pero los specs viven en
    // un bloque "Otras características" ("2 Habitaciones", "2 Lugares de
    // estacionamiento") y en <b class="terrain"> (Construcción / Terreno, con el
    // número DESPUÉS del ícono SVG). Sobrescribimos aquí con esos valores reales.
    try {
      if (/(^|\.)casasplatino\.com$/i.test(new URL(url).hostname)) {
        const carM = dhtml.match(/Otras\s+características([\s\S]*?)(?:<span class="price"|<\/section)/i)
        const carTxt = carM ? carM[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ') : ''
        if (carTxt) {
          const rec = carTxt.match(/(\d+)\s*(?:Habitacion|Rec[aá]mara|Dormitor)/i)
          recamaras = rec ? conteo(parseInt(rec[1], 10), TOPE.recamaras) : null
          const est = carTxt.match(/(\d+)\s*Lugares?\s+de\s+estacionamiento/i)
          estacionamientos = est ? conteo(parseInt(est[1], 10), TOPE.estacionamientos) : estacionamientos
          // El sitio no siempre publica baños; si no está, no lo inventamos.
          const ba = carTxt.match(/(\d+(?:\.\d+)?)\s*Ba[nñ]os?/i)
          if (ba) { const bv = parseFloat(ba[1]); banos = Math.floor(bv); mediosBanos = (bv - Math.floor(bv) >= 0.5) ? 1 : null }
          else { banos = null; mediosBanos = null }
        }
        // Construcción / Terreno: primer par (= modelo principal); el número va
        // después del <svg> del ícono, así que lo quitamos antes de leerlo.
        m2 = ''; m2Terreno = ''
        for (const tb of dhtml.matchAll(/<b class="terrain">([\s\S]*?)<\/b>/gi)) {
          const inner = tb[1].replace(/<svg[\s\S]*?<\/svg>/gi, ' ').replace(/<[^>]+>/g, ' ')
          const numM = inner.match(/([\d.]+)\s*(?:㎡|m²|m2)/i)
          if (!numM) continue
          const val = String(Math.round(parseFloat(numM[1])))
          if (/construcci/i.test(inner) && !m2) m2 = val
          else if (/terreno/i.test(inner) && !m2Terreno) m2Terreno = val
        }
        // Tipo: casa (tiene terreno) salvo que el modelo se anuncie como depto.
        tipo = /departamento|\bdepto\b|planta\s*(?:baja|alta)|penthouse|\bloft\b/i.test(`${titulo} ${url}`)
          ? 'departamento' : 'casa'
        if (!operacion) operacion = 'venta'
        // Dirección: nombre del desarrollo desde el breadcrumb (posición 2). No
        // fijamos ciudad/estado porque Casas Platino vende en varias plazas.
        if (!direccion) {
          const bc = html.match(/"position"\s*:\s*2\s*,\s*"name"\s*:\s*"([^"]+)"/)
          if (bc) direccion = decodeEntities(bc[1])
        }
      }
    } catch { /* URL inválida */ }

    // WordPress guarda cada foto en varias medidas: el original, la versión
    // "-scaled" (o "-rotated") y recortes "-1536x1157". El dedup de arriba solo
    // juntaba el original con sus recortes, así que una foto -scaled y su
    // -1536x1157 entraban como dos (paxcobienesraices: 32 fotos, eran 23).
    imagenes = dedupTamanosWp(imagenes)

    // Muchas fichas dicen "Estacionamiento: 2 Plazas" (la etiqueta ANTES del
    // número) y el lector de arriba solo entiende "2 estacionamientos".
    // Se exige ":" para no leer "estacionamiento 24/7" ni "a 2 min".
    if (estacionamientos === null) {
      const mEst = textoPlano(dhtml).match(/\b(?:estacionamientos?|cocheras?|cajones?(?:\s+de\s+estacionamiento)?|garage)\s*:\s*(?:para\s+)?(\d{1,2})\b(?!\s*(?:\/|%|m\b|m²|min))/i)
      if (mEst) estacionamientos = conteo(parseInt(mEst[1], 10), TOPE.estacionamientos)
    }

    // Los editores de WordPress dejan párrafos vacíos entre cada línea y la
    // descripción llegaba con 4-9 saltos seguidos. Máximo un renglón en blanco.
    descripcion = descripcion.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()

    const coords = extraerLatLng(html)
    if (coords) { lat = coords.lat; lng = coords.lng }

    return new Response(JSON.stringify({
      titulo, descripcion, precio, direccion, zona, modelo,
      recamaras, banos, mediosBanos, estacionamientos,
      m2, m2Terreno, tipo, operacion, imagenes, lat, lng,
      amueblada: detectarAmueblada(titulo, descripcion, operacion),
      // Cuando no sale ni una foto, el aviso dice que se vio dentro del
      // codigo. Antes la importacion contestaba "titulo, precio, 3 rec." y
      // se quedaba callada sobre las fotos: quien importaba no se enteraba
      // hasta guardar la propiedad vacia.
      // El aviso ya no es solo para "no salió ninguna": también para "salieron
      // menos de las que el anuncio dice tener", que es el caso de EasyBroker
      // (pinta 10 y carga el resto al abrir el visor). Antes esas 6 que
      // faltaban no las echaba de menos nadie.
      avisoFotos: imagenes.length === 0
        ? diagnosticoFotos(html, htmlPegado != null)
        : (() => {
            const dice = fotosQueDiceTener(html)
            if (dice <= imagenes.length) return null
            return `El anuncio dice que tiene ${dice} fotos y solo se pudieron leer ${imagenes.length}. ` +
              `El portal no publica el resto en el código de la página: se cargan al abrir la galería. ` +
              `Las que falten hay que agregarlas a mano.`
          })(),
      fotosQueDiceTener: fotosQueDiceTener(html),
      // Para que la propiedad recuerde de dónde salió aunque se haya
      // importado pegando el código y no el link.
      urlOriginal: urlDelAnuncio(html),
    }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } })

  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return new Response(JSON.stringify({ error: msg }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
})

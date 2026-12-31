// Entiende una búsqueda dicha como se habla: "casa en Zibatá de 3 recámaras,
// hasta 3 millones y con alberca" → filtros + lo que queda para buscar en texto.
//
// Sin IA: reglas fijas. La usa el micrófono del buscador de Propiedades y
// también quien escribe la frase completa. Lo que no reconoce NO se inventa:
// se queda como texto a buscar, y lo que la app no sabe filtrar (baños, metros)
// se regresa en `sinFiltro` para decírselo a la persona.
//
// Cómo queda el texto (lo entiende el buscador, ver terminosBusqueda):
//   ", " = que cumpla las dos cosas     "zibata, alberca"
//   " o " = cualquiera de las dos       "zibata o zakia"

import { normalizar } from './texto'
import { detectarEstadoMexico } from './estados-mexico'

export type FraseEntendida = {
  busqueda: string
  operacion: 'venta' | 'renta' | null
  tipo: 'casa' | 'departamento' | 'local' | 'terreno' | null
  recamaras: number | null
  precioMin: string
  precioMax: string
  amueblada: boolean | null
  /** Dijo las dos: "en venta o en renta". */
  ambas: boolean
  /** 'todas' si nombró un lugar fuera de Querétaro; null = no dijo. */
  estado: 'queretaro' | 'todas' | null
  sinFiltro: string[]
  /** Lo que queda en `busqueda` lo dijo como lugar ("en Zibatá"). */
  lugar: boolean
  /** Palabras que dijo sueltas, ni "en …" ni "con …": pueden ser plática. */
  sueltas: string[]
  /** Cuántos filtros reconoció (sin contar el texto que queda). */
  filtros: number
}

const NUM: Record<string, number> = {
  un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10,
  once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16, diecisiete: 17, dieciocho: 18, diecinueve: 19,
  veinte: 20, veinticinco: 25, treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60, setenta: 70, ochenta: 80, noventa: 90,
  cien: 100, ciento: 100, doscientos: 200, trescientos: 300, cuatrocientos: 400, quinientos: 500, seiscientos: 600,
  setecientos: 700, ochocientos: 800, novecientos: 900,
}
const PAL = Object.keys(NUM).sort((a, b) => b.length - a.length).join('|')
// Un número en cifras o en palabras ("ochocientos cincuenta", "treinta y cinco").
const N = `(?:\\d+(?:\\.\\d+)?|(?:${PAL})(?:\\s+(?:y\\s+)?(?:${PAL}))*)`
const UNI = '(?:millones|millon|mdp|mdd|melones|melon|mil|k|m)'
// Un monto: "3 millones", "3.5 mdp", "millon y medio", "2 millones 800 mil", "$2500000"
const MONTO = `(?:medio\\s+millon|(?:${N}\\s+y\\s+medio\\s+millones)|(?:${N}\\s*)?${UNI}(?![a-z])(?:\\s+y\\s+medio|(?:\\s+(?:con\\s+)?${N}(?:\\s*mil\\b)?(?!\\s*(?:rec|cuart|habit|dorm|ban|m2|metro|plant|piso|estac|coche)))?)|\\d{4,}(?:\\.\\d+)?)`

function aNum(t: string): number {
  if (/^\d/.test(t)) return parseFloat(t)
  return t.split(/\s+/).reduce((s, w) => s + (NUM[w] ?? 0), 0)
}

/** El monto en pesos. "2 millones 800" y "2 millones 800 mil" son lo mismo. */
export function montoDe(texto: string): number | null {
  const t = texto.trim()
  if (/^medio\s+millon/.test(t)) return 500_000
  let m = t.match(new RegExp(`^(${N})\\s+y\\s+medio\\s+millones$`))
  if (m) return (aNum(m[1]) + 0.5) * 1e6
  m = t.match(new RegExp(`^(${N})?\\s*(${UNI})(?:\\s+(y\\s+medio)|\\s+(?:con\\s+)?(${N})\\s*(mil)?)?$`))
  if (m) {
    const mil = m[2] === 'mil' || m[2] === 'k'
    const base = (m[1] ? aNum(m[1]) : 1) * (mil ? 1000 : 1e6)
    if (m[3]) return base + (mil ? 500 : 500_000)
    if (!m[4]) return Math.round(base)
    const r = aNum(m[4])
    return Math.round(base + (mil ? r : r < 1000 ? r * 1000 : r))
  }
  return /^\d{4,}(\.\d+)?$/.test(t) ? Math.round(parseFloat(t)) : null
}

const MAX = '(?:hasta|(?:como\\s+)?maximo|no\\s+mas\\s+de|menos\\s+de|menor(?:es)?\\s+(?:a|de|que)|(?:por\\s+)?debajo\\s+de|tope(?:\\s+de)?|que\\s+no\\s+pasen?\\s+de|abajo\\s+de)'
const MIN = '(?:desde|minimo|(?:al|por\\s+lo)\\s+menos|mas\\s+de|mayor(?:es)?\\s+(?:a|de|que)|arriba\\s+de|(?:por\\s+)?encima\\s+de|a\\s+partir\\s+de|partiendo\\s+de)'
const CERCA = '(?:(?:como\\s+)?(?:de\\s+)?(?:unos|alrededor\\s+de|aproximadamente|mas\\s+o\\s+menos|cerca\\s+de|como)(?:\\s+de)?)'

// Palabras que solo acompañan: se quitan de las orillas de lo que queda.
const RELLENO = new Set(('a al algo alguna alguno algun algunas algunos aqui ahi busco buscame busca buscar buscando ando anda andan estoy esta mira miren oiga necesito ocupo quiero quisiera quiere quieren '
  + 'dame damelas muestrame muestra ensename enseñame encuentra encuentrame hay tienes tienen tengo ver hola oye valeria por favor porfa gracias pues este eh em mmm bueno '
  + 'me te le les lo la las el los un una unos unas de del en con sin que y e o para por su sus mi mis se es sea sean este esta esten tenga tengan tiene cuente cuenten incluya '
  + 'propiedad propiedades inmueble inmuebles opcion opciones cliente clienta persona familia pareja senor senora presupuesto precio costo valor cueste cuesten valga pesos mxn '
  + 'zona colonia lado cerca cercana cercano ubicada ubicado ubicadas fraccionamiento rumbo area maximo minimo tope mas menos tambien ademas porque solo disponible disponibles haya hayan habra existe existen exista existan tengas manejan manejen ensename busques busquen buscas busca encuentres muestres pongas pon agrega agregame agregale agregues anade anadele suma sumale incluye incluyeme incluyas mejor ahora pero mismo misma mismos mismas esos esas ese esa ellos ellas entonces bien ok igual igualmente dije dicho pedi pido digo fijate manten mantener manteniendo mantenme conserva conservar conservando deja dejame dejalo dejando respeta respetando anterior todo checa checame revisa revisame vamos ir misma sigue').split(' '))
// Estas sí significan algo aunque empiecen con relleno.
const COMPLETAS = /^(una planta|un piso|un nivel|una sola planta|un solo piso|un solo nivel|la vista|la pradera|la vida|la loma|la joya|la espiga|el refugio|el mirador|el pueblito|el campanario|el marques|el roble|los olvera|los heroes|las trojes|la piedad)\b/

function orillas(t: string): string {
  let w = t.split(/\s+/).filter(Boolean)
  while (w.length && RELLENO.has(w[0]) && !COMPLETAS.test(w.join(' '))) w = w.slice(1)
  while (w.length && RELLENO.has(w[w.length - 1])) w = w.slice(0, -1)
  return w.join(' ')
}

/** `opAntes`: lo que ya buscaba, para saber si "hasta 15" son miles o millones. */
export function entenderFrase(texto: string, opAntes: string | null = null): FraseEntendida {
  const r: FraseEntendida = {
    busqueda: '', operacion: null, tipo: null, recamaras: null, precioMin: '', precioMax: '',
    amueblada: null, estado: null, sinFiltro: [], ambas: false, lugar: false, sueltas: [], filtros: 0,
  }
  // Un código manda sobre todo lo demás.
  const cod = normalizar(texto).match(/\bv\s*\.?\s*r\s*[-.]?\s*(\d{1,5})\b/)
  if (cod) return { ...r, busqueda: `VR-${cod[1]}`, filtros: 1 }

  let t = ' ' + normalizar(texto)
    .replace(/(\d)[,.](?=\d{3}(?!\d))/g, '$1').replace(/(\d)[,.](?=\d{3}(?!\d))/g, '$1') // 2,500,000
    .replace(/(\d),(\d)/g, '$1.$2')   // "2,5 millones"
    .replace(/(\d)\s*\.\s+/g, '$1 | ') // punto final tras un número
    .replace(/[$¡!¿?"“”()]/g, ' ')
    .replace(/\s*[;:,]\s*|\.(?!\d)\s*/g, ' | ')
    .replace(/\s+/g, ' ') + ' '

  // Quita lo reconocido y deja una marca, para no pegar lo de antes con lo de después.
  const toma = (re: string, f: (m: RegExpMatchArray) => boolean | void) => {
    const m = t.match(new RegExp(re))
    if (!m || f(m) === false) return false
    t = (t.slice(0, m.index) + ' | ' + t.slice(m.index! + m[0].length)).replace(/\s+/g, ' ')
    return true
  }

  // "busca en las dos zonas": no es un lugar.
  while (toma('\\b(?:(?:busca\\w*|en|por|de)\\s+)*(?:las\\s+|los\\s+)?(?:dos|tres|ambas|ambos|esas|esos|todas\\s+esas)\\s+(?:zonas|lugares|colonias|partes|lados|opciones)\\b', () => {}));

  // ── Recámaras ──
  const REC = '(?:recamaras?|rec\\b|cuartos?(?!\\s+de)|habitacion(?:es)?|dormitorios?|alcobas?)'
  const poner = (n: number) => { if (n >= 1 && n <= 10) r.recamaras = r.recamaras == null ? n : Math.min(r.recamaras, n); else return false }
  toma(`\\b(?:de\\s+|con\\s+|entre\\s+)*(${N})\\s+(?:a|o|y|u)\\s+(${N})\\s+${REC}`, m => poner(Math.min(aNum(m[1]), aNum(m[2]))))
    || toma(`\\b(?:de\\s+|con\\s+)*mas\\s+de\\s+(${N})\\s+${REC}`, m => poner(aNum(m[1]) + 1))
    || toma(`\\b(?:de\\s+|con\\s+|que\\s+tengan?\\s+|minimo\\s+|al\\s+menos\\s+|por\\s+lo\\s+menos\\s+|desde\\s+)*(${N})\\s*(?:o\\s+mas\\s+|\\+\\s*)?${REC}(?:\\s+(?:o\\s+mas|minimo|para\\s+arriba|en\\s+adelante))?`, m => poner(aNum(m[1])))

  // ── Lo que la app no filtra: se avisa ──
  if (toma(`\\b(?:de\\s+|con\\s+|y\\s+|minimo\\s+|al\\s+menos\\s+|mas\\s+de\\s+)*(?:${N}\\s+y\\s+medio\\s+|${N}\\s+)(?:banos?)(?:\\s+(?:y\\s+medio|completos?))*`, () => {})) r.sinFiltro.push('baños')
  if (toma(`\\b(?:de\\s+|con\\s+|y\\s+|minimo\\s+|al\\s+menos\\s+|mas\\s+de\\s+|hasta\\s+)*${N}\\s*(?:m2|mts?2?|metros?)\\b(?:\\s+cuadrados?)?(?:\\s+de\\s+(?:construccion|terreno))?`, () => {})) r.sinFiltro.push('metros')
  if (toma(`\\b(?:de\\s+|con\\s+|y\\s+|para\\s+)*${N}\\s+(?:cajon(?:es)?(?:\\s+de\\s+estacionamiento)?|estacionamientos?|coches?|carros?|autos?|cocheras?)`, () => {})) r.sinFiltro.push('estacionamientos')

  // ── Amueblada (va antes que renta: "sin amueblar") ──
  toma('\\b(?:que\\s+)?(?:no\\s+(?:este\\s+)?amueblad[oa]s?|sin\\s+(?:amueblar|muebles?))\\b', () => { r.amueblada = false })
    || toma('\\b(?:que\\s+este\\s+)?(?:semi)?(?:amueblad[oa]s?|con\\s+muebles)\\b', () => { r.amueblada = true })

  // ── Operación ──
  const renta = toma('\\b(?:(?:en|de|para|a|quiere|busca)\\s+)*(?:rentar(?:la|lo)?|rentas?|rentad[oa]s?|alquiler|alquilar|arrendar)\\b', () => {})
  const venta = toma('\\b(?:(?:en|de|para|a|la|quiere|busca)\\s+)*(?:comprar(?:la|lo)?|compra|ventas?)\\b', () => {})
  r.operacion = renta && !venta ? 'renta' : venta && !renta ? 'venta' : null
  r.ambas = renta && venta
  if (r.amueblada != null) r.operacion = 'renta'

  // ── Tipo ──
  const tipos = new Set<NonNullable<FraseEntendida['tipo']>>()
  while (toma('\\b(?:(?:o|y)\\s+)?(?:una?s?\\s+|las?\\s+|los\\s+|el\\s+)?casas?(?!\\s+(?:club|de\\s+campo))(?:\\s+habitacion)?(?:\\s+solas?)?\\b', () => { tipos.add('casa') }));
  while (toma('\\b(?:(?:o|y)\\s+)?(?:un[oa]?s?\\s+|los\\s+|el\\s+)?(?:departamentos?|deptos?|depas?|apartamentos?|flats?|lofts?)\\b', () => { tipos.add('departamento') }));
  while (toma('\\b(?:(?:o|y)\\s+)?(?:un[oa]?s?\\s+|los\\s+|el\\s+)?(?:terrenos?|lotes?)\\b', () => { tipos.add('terreno') }));
  while (toma('\\b(?:(?:o|y)\\s+)?(?:un[oa]?s?\\s+|los\\s+|el\\s+)?(?:local(?:es)?(?:\\s+comercial(?:es)?)?)\\b', () => { tipos.add('local') }));
  if (tipos.size === 1) r.tipo = [...tipos][0]

  // ── Precio ──
  // Sin unidad ("entre 2 y 3 millones", "hasta 3"): en venta son millones y en
  // renta miles, que es como se habla.
  const enRenta = (r.operacion ?? opAntes) === 'renta'
  const suelto = (x: string) => montoDe(x) ?? (() => {
    const n = aNum(x)
    if (!(n > 0)) return null
    if (n >= 1000) return n
    return enRenta || n >= 100 ? n * 1000 : n <= 60 ? n * 1e6 : null
  })()
  const unidad = (x: string) => /millon|mdp|melon|\dm|\sm\b/.test(x) ? 1e6 : /mil|k/.test(x) ? 1000 : 0
  const FIN = '(?:\\s*(?:de\\s+)?pesos|\\s*mxn)?(?:\\s+(?:al\\s+mes|mensuales|por\\s+mes))?'
  const NOREC = '(?!\\s*(?:rec|cuart|habit|dorm|ban|m2|metro|plant|piso|nivel|estac|coche|min|km|ano))'
  const pon = (min: number | null, max: number | null) => {
    if (min != null) r.precioMin = String(Math.round(min))
    if (max != null) r.precioMax = String(Math.round(max))
  }
  toma(`\\b(?:entre|de|desde)\\s+(${MONTO}|${N})\\s+(?:y|a|hasta|o)\\s+(?:los\\s+)?(${MONTO}|${N}\\b${NOREC})${FIN}`, m => {
    let a = montoDe(m[1]); const b = suelto(m[2])
    if (b == null) return false
    // "entre 2 y 3 millones": el primero toma la unidad del segundo.
    if (a == null) { const n = aNum(m[1]); a = n >= 1000 ? n : n * (unidad(' ' + m[2]) || (enRenta ? 1000 : 1e6)) }
    pon(Math.min(a, b), Math.max(a, b))
  }) || (() => {
    const NUMP = `(?:los\\s+|un\\s+presupuesto\\s+de\\s+)?(${MONTO}|${N}\\b${NOREC})`
    const max = toma(`\\b(?:(?:de|con|a|y|por|presupuesto|precio|un|es)\\s+)*${MAX}\\s+${NUMP}${FIN}`, m => { const n = suelto(m[1]); if (n == null) return false; pon(null, n) })
      || toma(`(${MONTO})${FIN}\\s+(?:como\\s+)?(?:maximo|de\\s+tope|para\\s+abajo|o\\s+menos)\\b`, m => pon(null, montoDe(m[1])))
    const min = toma(`\\b(?:(?:de|con|a|y|por|precio)\\s+)*${MIN}\\s+${NUMP}${FIN}`, m => { const n = suelto(m[1]); if (n == null) return false; pon(n, null) })
      || toma(`(${MONTO})${FIN}\\s+(?:como\\s+minimo|minimo|para\\s+arriba|en\\s+adelante|o\\s+mas)\\b`, m => pon(montoDe(m[1]), null))
    if (max || min) return true
    // "como de 3 millones": un poco abajo y un poco arriba.
    if (toma(`\\b${CERCA}\\s+(${MONTO})${FIN}`, m => { const n = montoDe(m[1])!; pon(n * 0.85, n * 1.15) })) return true
    // Un monto solo es su presupuesto.
    return toma(`(?:\\b(?:(?:de|con|por|en|a|un|su|mi|presupuesto|precio|tiene|tengo|trae|es)\\s+)+)?(?<![a-z0-9])(${MONTO})(?![a-z0-9])${FIN}`, m => pon(null, montoDe(m[1])))
  })()

  // ── Lo que queda: lugares y características ──
  t = t.replace(/\b(?:que\s+(?:tengan?|cuenten?\s+con|incluyan?|sean?|esten?)|(?:que\s+)?cuenten?\s+con|con)\b/g, ' # ')
    .replace(/\b(?:cerca\s+de(?:l)?|por\s+(?:la\s+zona\s+de|el\s+rumbo\s+de|el\s+lado\s+de)|en\s+la\s+zona\s+de|por\s+la|ubicad[oa]s?\s+en|en|por)\b/g, ' @ ')
    .replace(/\s(?:o|y)\s+@\s/g, ' o ')
    .replace(/\bpara\b/g, ' # ')
  const partes: string[] = []
  let previoLugar = false
  for (const trozo of t.split(/(?=[|@#])/)) {
    const lugar = trozo.startsWith('@')
    const limpio = trozo.replace(/[|@#]/g, ' ').trim()
    if (!limpio) continue
    // "Zibatá o Zakia" y "Zibatá y Zakia" = cualquiera de los lugares;
    // "alberca y jardín" = las dos cosas.
    const opciones = limpio.split(/\s+(?:o|u)\s+(?:en\s+)?/).map(orillas).filter(Boolean)
    if (!opciones.length) continue
    if (lugar) r.lugar = true
    const antesDe = partes.length
    const sub = opciones.map(o => o.split(/\s+(?:y|e)\s+(?:en\s+)?/).map(orillas).filter(x => x && !/^\d+$/.test(x)))
    // "en Zibatá, Zakia o El Refugio": la lista sigue siendo de lugares.
    if (previoLugar && trozo.startsWith('|') && opciones.length > 1) partes.push([partes.pop(), ...sub.flat()].join(' o '))
    else if (lugar) partes.push(sub.flat().join(' o '))
    else if (opciones.length > 1) partes.push(sub.flat().join(' o '))
    else partes.push(...sub[0])
    if (!lugar && !trozo.startsWith('#') && !(previoLugar && opciones.length > 1)) r.sueltas.push(...partes.slice(antesDe))
    previoLugar = lugar
  }
  const finales: string[] = []
  for (const p of partes.filter(Boolean)) {
    const est = detectarEstadoMexico(p)
    if (/^(?:(?:ciudad|estado) de |santiago de )?queretaro$/.test(p)) { r.estado = 'queretaro'; continue }
    if (est && normalizar(est) !== 'queretaro' && !/\b(?:tec|tecnologico|universidad|avenida|av|calle|plaza|carretera)\b/.test(p)) r.estado = 'todas'
    if (!finales.includes(p)) finales.push(p)
  }
  r.busqueda = finales.join(', ')
  r.filtros = [r.operacion, r.tipo, r.recamaras, r.precioMin || r.precioMax || null, r.amueblada, r.estado].filter(x => x != null).length
  return r
}

export type FiltrosFrase = Pick<FraseEntendida, 'busqueda' | 'operacion' | 'tipo' | 'recamaras' | 'precioMin' | 'precioMax' | 'amueblada'>

const DE_CERO = /^(?:\W*(?:y|ahora|mejor|ok|bueno)\s+)*(?:(?:haz\s+)?(?:una\s+)?(?:nueva\s+busqueda|busqueda\s+nueva|otra\s+busqueda)|(?:empieza|empezar|empecemos|empiezo|comienza|comenzar)\s+de\s+(?:nuevo|cero)|(?:borra|limpia|quita|reinicia)(?:r|me)?\s+(?:todo|la\s+busqueda|(?:todos\s+)?los\s+filtros))\b[\s,.:]*/

/**
 * Se platica: primero "depa en venta en Real Solare" y luego "con presupuesto
 * máximo de 1 millón 50 mil". Lo segundo se SUMA a lo que ya está puesto.
 * Empieza una búsqueda nueva si nombra otro lugar sin más ("casa en Zibatá"),
 * si pide tipo y operación completos, o si lo dice ("nueva búsqueda").
 * `limpiar` = solo pidió borrar.
 */
// Características que se dicen sin "con": "casa en Zibatá, alberca, una planta".
const CARACTERISTICA = /\b(?:alberca|piscina|jardin|patio|terraza|roof|balcon|estudio|oficina|bodega|gimnasio|gym|casa club|elevador|vigilancia|seguridad|privada|coto|planta|piso|pisos|nivel|niveles|plantas|recamara|cuarto|vestidor|closet|cocina|sala|cisterna|panel|paneles|solares|vista|lago|golf|esquina|parque|infonavit|fovissste|credito|creditos|bancario|contado|escriturad[oa]|preventa|entrega|inmediata|nuev[oa]s?|estrenar|remodelad[oa]|remate|oportunidad|inversion|mascotas?|amplia|amplio|equipad[oa]|lujo|minimalista|moderna|escuelas?|universidad|cochera|garage|asador|cancha|jacuzzi|sotano|loft|penthouse|duplex|bardead[oa]|comercial|industrial|campestre|servicios)\b/

export function combinarFrase(antes: FiltrosFrase, texto: string, esLugar: (termino: string) => boolean = () => false): { f: FraseEntendida; filtros: FiltrosFrase; sumada: boolean; limpiar: boolean; ignoradas: string[] } {
  const n = normalizar(texto).trim()
  const cero = n.match(DE_CERO)
  const dicho = cero ? n.slice(cero[0].length) : n
  const f = entenderFrase(cero ? dicho : texto, cero ? null : antes.operacion)
  // Con "hasta 4 millones" nadie busca renta, ni compra con "hasta 20 mil". En el
  // inventario casi ninguna renta llega a 300 mil y casi ninguna venta baja de ahí.
  if (!f.operacion && !f.ambas) {
    const p = parseFloat(f.precioMax || f.precioMin) || 0
    const op = p >= 300_000 ? 'venta' : p >= 1000 && p <= 200_000 ? 'renta' : null
    if (op) { f.operacion = op; f.filtros++ }
  }
  const solo: FiltrosFrase = { busqueda: f.busqueda, operacion: f.operacion, tipo: f.tipo, recamaras: f.recamaras, precioMin: f.precioMin, precioMax: f.precioMax, amueblada: f.amueblada }
  // Una palabra suelta que no es zona, desarrollo ni característica ("igual",
  // "fíjate") es plática: no se busca. Si es lo ÚNICO que dijo, sí se busca.
  const habiaAlgo = !!(antes.busqueda.trim() || antes.operacion || antes.tipo || antes.recamaras != null || antes.precioMin || antes.precioMax || antes.amueblada != null)
  const ignoradas: string[] = []
  if (f.busqueda && !/^VR-/.test(f.busqueda)) {
    const partes = f.busqueda.split(', ')
    const raras = partes.filter(x => f.sueltas.includes(x) && !CARACTERISTICA.test(x) && !x.split(' o ').some(esLugar))
    if (raras.length && (f.filtros || raras.length < partes.length || habiaAlgo && f.sinFiltro.length)) {
      ignoradas.push(...raras)
      solo.busqueda = f.busqueda = partes.filter(x => !raras.includes(x)).join(', ')
    }
  }
  const algo = !!(f.filtros || f.busqueda)
  if (cero) return { f, filtros: solo, sumada: false, limpiar: !algo, ignoradas }
  const habia = habiaAlgo
  const codigo = /^VR-/i.test(f.busqueda) || /^vr\W*\d+$/i.test(antes.busqueda.trim())
  // Cómo empieza, o un "mejor", "ahora", "el mismo" en medio, dice si sigue hablando de lo mismo.
  const sigue = /^\W*(?:agrega\w*|anade\w*|suma\w*|incluye\w*|y|pero|tambien|ademas|mejor|ahora|entonces|con|sin|que|de|solo|en|por)\b/.test(n)
    || /\b(?:mejor|ahora|mism[oa]s?|igual|tambien|conserv\w*|manten\w*|anterior)\b/.test(n)
  const nueva = !habia || codigo || !algo || (f.busqueda ? !sigue : !!(f.tipo && f.operacion && !sigue))
  if (nueva) return { f, filtros: solo, sumada: false, limpiar: false, ignoradas }

  const num = (v: string) => parseFloat(v.replace(/[^0-9.]/g, '')) || 0
  const cambiaOp = f.operacion != null && antes.operacion != null && f.operacion !== antes.operacion
  let min = f.precioMin, max = f.precioMax
  // De venta a renta el precio de antes ya no sirve. Aunque antes no hubiera
  // dicho venta: "hasta 1.2 millones" no es un precio de renta.
  const tope = num(antes.precioMax) || num(antes.precioMin)
  const absurdo = tope > 0 && (f.operacion === 'renta' ? tope >= 300_000 : f.operacion === 'venta' ? tope < 200_000 : false)
  if (!cambiaOp && !absurdo) {
    if (!min && !max) { min = antes.precioMin; max = antes.precioMax }
    else if (!min && num(antes.precioMin) < num(max)) min = antes.precioMin
    else if (!max && num(antes.precioMax) > num(min)) max = antes.precioMax
  }
  let busqueda = antes.busqueda.trim()
  if (f.busqueda) {
    const conLugar = (g: string) => g.split(' o ').some(esLugar)
    const grupos = busqueda ? busqueda.split(', ') : []
    const nuevos = f.busqueda.split(', ')
    const donde = grupos.findIndex(conLugar)
    const cambia = /^\W*(?:pero|entonces)\b|\b(?:mejor|ahora)\b/.test(n) && !/\btambien\b/.test(n)
    const suma = /^\W*(?:y|tambien|ademas|agrega\w*|anade\w*|suma\w*|incluye\w*)\b|\btambien\b/.test(n)
    // Los grupos que ya estaban con uno agregado o cambiado, sin repetir.
    const lugares = nuevos.filter(conLugar)
    if (!lugares.length && f.lugar) lugares.push(nuevos[0])
    const extras = nuevos.filter(x => !lugares.includes(x))
    if (!grupos.length) grupos.push(...lugares)
    else if (lugares.length) {
      const i = donde >= 0 ? donde : grupos.length === 1 && (cambia || suma) ? 0 : -1
      // "también en Zakia" = cualquiera de los dos; "mejor en Zakia" = ese.
      if (i >= 0) grupos[i] = [...new Set([...(suma && !cambia ? grupos[i].split(' o ') : []), ...lugares.join(' o ').split(' o ')])].join(' o ')
      // Antes solo había dicho "con alberca": el lugar se agrega.
      else grupos.push(...lugares)
    }
    // "con alberca" = además del lugar.
    busqueda = [...new Set([...grupos, ...extras])].join(', ')
  }
  return {
    f, sumada: true, limpiar: false, ignoradas,
    filtros: {
      busqueda, operacion: f.ambas ? null : f.operacion ?? antes.operacion, tipo: f.tipo ?? antes.tipo, recamaras: f.recamaras ?? antes.recamaras,
      precioMin: min, precioMax: max, amueblada: f.operacion === 'venta' ? null : f.amueblada ?? antes.amueblada,
    },
  }
}

/**
 * Los nombres de zonas y desarrollos que salen en las direcciones ("Milenio III,
 * Querétaro" → "milenio iii", "milenio"). Así el buscador distingue un lugar de
 * una característica: "a 4 min del Tec Milenio" en una descripción no hace que
 * una casa de Corregidora esté en Milenio.
 */
export function lugaresDe(direcciones: (string | null | undefined)[]): Set<string> {
  const n = new Map<string, number>()
  for (const d of direcciones) {
    const suyos = new Set<string>()
    for (const parte of normalizar(d).split(',')) {
      const x = parte.replace(/[^a-z0-9ñ ]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^(?:fraccionamiento|fracc|residencial|condominio|colonia|col)\s+/, '')
      if (x.length < 4 || /^\d+$/.test(x)) continue
      for (const y of [x, x.replace(/\s+(?:i{1,3}|iv|v|\d+)$/, '')]) { suyos.add(y); suyos.add(y.replace(/^(?:el|la|los|las)\s+/, '')) }
    }
    suyos.forEach(x => n.set(x, (n.get(x) ?? 0) + 1))
  }
  return new Set([...n].filter(([, c]) => c >= 2).map(([x]) => x))
}

/** "zibata o zakia, alberca" → [["zibata","zakia"],["alberca"]] (y de o). */
export function terminosBusqueda(texto: string): string[][] {
  return normalizar(texto.trim()).split(/,\s+/)
    .map(g => g.split(/\s+o\s+/).map(x => x.trim()).filter(Boolean)).filter(g => g.length)
}

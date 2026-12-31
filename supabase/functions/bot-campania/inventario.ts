// Búsqueda avanzada en el inventario y supervisor de respuestas del bot.
//
// buscarAvanzado: la usa el agente (herramienta "buscar_propiedades") y
// entiende lo que la búsqueda simple no: varias zonas a la vez (con el mapa de
// zonas.ts), características ("jardín", "recámara en planta baja", "2
// estacionamientos"), zonas descartadas y "parecidas a la VR-455" por
// distancia (lat/lng de las fichas). Ordena por qué tan bien encaja, no solo
// por precio. Todo sale de la base: la IA no puede inventar casas.
//
// revisarRespuesta: antes de mandar, revisa que la respuesta no mencione
// códigos que no existen, precios que no coinciden ni promesas que no están en
// la ficha (entrega inmediata, acepta Infonavit…). Si algo falla, se le pide a
// la IA que corrija.
import { resolverZona, ubicar, normal } from './zonas.ts'

export type PropAv = {
  codigo: string; titulo: string; precio: number; foto: string | null
  recamaras: number | null; banos: number | null; m2: number | null; zona: string | null
  ubicacion?: string | null; extras?: string | null; estacionamientos?: number | null; texto?: string
}

export type Filtros = {
  zonas?: string[]; excluir_zonas?: string[]
  presupuesto_max?: number; presupuesto_min?: number
  recamaras_min?: number; banos_min?: number; tipo?: string
  caracteristicas?: string[]
  parecida_a?: string; radio_km?: number
  cerca_de?: string   // un lugar: "Estadio Corregidora", "HEB El Mirador", "UAQ"…
  limite?: number; excluir_codigos?: string[]
  mas_barato_que?: number   // "algo más barato": solo por debajo de este precio y de menor a mayor
}

// Cómo puede venir escrita cada característica en la descripción de la ficha.
const SINONIMOS: Record<string, string[]> = {
  jardin: ['jardin', 'patio', 'area verde', 'areas verdes'],
  alberca: ['alberca', 'piscina'],
  'planta baja': ['planta baja', 'recamara en pb', 'recamara pb', 'habitacion en planta baja', 'recamara abajo'],
  terraza: ['terraza', 'roof', 'rooftop', 'roof garden'],
  'roof garden': ['roof garden', 'rooftop', 'roof top', 'terraza'],
  'casa club': ['casa club', 'club house', 'clubhouse'],
  seguridad: ['seguridad', 'vigilancia', 'caseta', 'acceso controlado', 'privada'],
  privada: ['privada', 'cerrada', 'acceso controlado'],
  mascotas: ['mascotas', 'pet', 'pet friendly'],
  amueblada: ['amueblad'],
  estudio: ['estudio', 'oficina', 'home office'],
  'cuarto de servicio': ['cuarto de servicio', 'cuarto servicio'],
  'nueva': ['nueva', 'preventa', 'estrenar', 'a estrenar'],
  gimnasio: ['gimnasio', 'gym'],
  'cerca de escuelas': ['escuela', 'colegio', 'universidad'],
}
const sinonimos = (c: string) => {
  const k = normal(c)
  return SINONIMOS[k] ?? Object.entries(SINONIMOS).find(([n, ss]) => k.includes(n) || ss.some(s => k.includes(s)))?.[1] ?? [k]
}

const km = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2
  return 12742 * Math.asin(Math.sqrt(x))
}

// Lugares conocidos de Querétaro con sus coordenadas (sacadas de OpenStreetMap,
// el mismo mapa de la app, dic 2026). Los servicios gratuitos de mapas bloquean
// las peticiones desde los servidores de Supabase, así que se buscan aquí
// primero. Para agregar uno: su forma de decirlo (sin acentos) y lat/lng.
// soloDistancia: nombres que también son calles en otros lados ("5 de Febrero"): no se
// busca en las descripciones, solo cuenta la distancia en el mapa.
const LUGARES: { nombre: string; dice: RegExp; lat: number; lng: number; radio?: number; soloDistancia?: boolean }[] = [
  { nombre: 'Estadio Corregidora', dice: /estadio/, lat: 20.57764, lng: -100.36632 },
  { nombre: 'Centro Histórico', dice: /centro historico|plaza de armas|jardin zenea|el centro de queretaro/, lat: 20.59304, lng: -100.3916 },
  { nombre: 'Antea', dice: /antea/, lat: 20.67448, lng: -100.43622 },
  { nombre: 'Galerías Querétaro', dice: /galerias/, lat: 20.57781, lng: -100.40527 },
  { nombre: 'Uptown Juriquilla', dice: /uptown/, lat: 20.67573, lng: -100.43141 },
  { nombre: 'Paseo Querétaro', dice: /paseo queretaro/, lat: 20.65678, lng: -100.47558 },
  { nombre: 'Plaza Boulevares', dice: /boulevares/, lat: 20.61434, lng: -100.38792 },
  { nombre: 'UAQ', dice: /\buaq\b|universidad autonoma de queretaro/, lat: 20.57974, lng: -100.41088 },
  { nombre: 'Tec de Monterrey', dice: /\btec\b|tecnologico de monterrey/, lat: 20.61319, lng: -100.40591 },
  { nombre: 'Universidad Anáhuac', dice: /anahuac/, lat: 20.68098, lng: -100.31381 },
  { nombre: 'UNAM Juriquilla', dice: /unam/, lat: 20.70555, lng: -100.4443 },
  // El aeropuerto está a ~20 km del centro: las casas más cercanas (Sendas, Ciudad Maderas, Real Solare) quedan a 6-10 km.
  { nombre: 'Aeropuerto', dice: /aeropuerto/, lat: 20.62173, lng: -100.19651, radio: 10 },
  { nombre: 'Av. 5 de Febrero', dice: /5 de febrero|cinco de febrero/, lat: 20.63306, lng: -100.4269, radio: 4, soloDistancia: true },
  { nombre: 'Ciudad del Sol', dice: /ciudad del sol/, lat: 20.63894, lng: -100.49365, radio: 3 },
  { nombre: 'Santa Rosa Jáuregui', dice: /santa rosa jauregui/, lat: 20.74178, lng: -100.4472, radio: 4 },
  { nombre: 'Central de Autobuses', dice: /central de autobuses|camionera/, lat: 20.57768, lng: -100.35928 },
  { nombre: 'Querétaro 2000', dice: /queretaro 2000/, lat: 20.62041, lng: -100.39708 },
  { nombre: 'Alameda', dice: /alameda/, lat: 20.58792, lng: -100.3879 },
  { nombre: 'Parque Bicentenario', dice: /bicentenario/, lat: 20.73505, lng: -100.45195 },
  { nombre: 'Hospital General', dice: /hospital general/, lat: 20.57501, lng: -100.41735 },
  { nombre: 'Hospital Ángeles', dice: /hospital angeles|angeles/, lat: 20.58139, lng: -100.41574 },
  { nombre: 'Star Médica', dice: /star medica/, lat: 20.61731, lng: -100.40737 },
  { nombre: 'HEB El Mirador', dice: /heb.*mirador|mirador.*heb|h-e-b.*mirador/, lat: 20.59136, lng: -100.33425 },
  { nombre: 'Costco', dice: /costco/, lat: 20.61408, lng: -100.39344 },
  { nombre: 'Walmart El Pueblito', dice: /walmart.*pueblito/, lat: 20.53917, lng: -100.43529 },
  { nombre: 'La Pirámide (El Pueblito)', dice: /piramide/, lat: 20.54216, lng: -100.45218 },
  { nombre: 'Plaza de Toros Santa María', dice: /plaza de toros|santa maria/, lat: 20.5749, lng: -100.40529 },
  { nombre: 'Acueducto', dice: /acueducto|los arcos/, lat: 20.59514, lng: -100.37448 },
  { nombre: 'Cimatario', dice: /cimatario/, lat: 20.58112, lng: -100.39176 },
  { nombre: 'Bernardo Quintana', dice: /bernardo quintana/, lat: 20.54496, lng: -100.39547 },
  { nombre: 'Constituyentes', dice: /constituyentes/, lat: 20.62455, lng: -100.39067 },
  { nombre: 'Parque Industrial El Marqués', dice: /parque industrial.*marques/, lat: 20.56061, lng: -100.27802 },
  { nombre: 'Parque Industrial Querétaro', dice: /parque industrial/, lat: 20.82607, lng: -100.43816 },
]

// Ubicar un lugar en el mapa (lo mismo que usa el mapa de la app: OpenStreetMap).
// Solo dentro del área de Querétaro. Se guarda en memoria para no repetir.
const lugares = new Map<string, { lat: number; lng: number; nombre: string } | null>()
export async function ubicarLugar(lugar: string): Promise<{ lat: number; lng: number; nombre: string } | null> {
  const k = normal(lugar)
  const conocido = LUGARES.find(l => l.dice.test(k))
  if (conocido) return { lat: conocido.lat, lng: conocido.lng, nombre: conocido.nombre }
  if (lugares.has(k)) return lugares.get(k)!
  const q = /quer[eé]taro|qro/i.test(lugar) ? lugar : `${lugar}, Querétaro`
  let res: { lat: number; lng: number; nombre: string } | null = null
  try {
    // Caja del área metropolitana (Querétaro, Corregidora, El Marqués, Juriquilla).
    const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=mx&accept-language=es&viewbox=-100.60,20.85,-100.15,20.45&bounded=1&q=${encodeURIComponent(q)}`
    const r = await fetch(url, { headers: { 'User-Agent': 'ValeraApp-bot/1.0' }, signal: AbortSignal.timeout(6000) })
    const j = await r.json()
    if (j?.[0]) res = { lat: Number(j[0].lat), lng: Number(j[0].lon), nombre: String(j[0].display_name ?? lugar).split(',').slice(0, 2).join(',') }
  } catch (e) { console.warn('[inventario] nominatim', String(e)) }
  if (!res) {
    try {
      const r = await fetch(`https://photon.komoot.io/api/?limit=1&lat=20.59&lon=-100.39&q=${encodeURIComponent(q)}`, { signal: AbortSignal.timeout(6000) })
      const f = (await r.json())?.features?.[0]
      const [lng, lat] = f?.geometry?.coordinates ?? []
      if (lat && lng && lat > 20.4 && lat < 20.9 && lng > -100.65 && lng < -100.1) res = { lat, lng, nombre: String(f.properties?.name ?? lugar) }
    } catch (e) { console.warn('[inventario] photon', String(e)) }
  }
  lugares.set(k, res)
  return res
}

const COLS = 'id, codigo, titulo, precio, tipo, recamaras, banos, m2, estacionamientos, direccion, zona, estado_mx, lat, lng, destacada, directa, caracteristicas_texto, descripcion_corta, descripcion'

// deno-lint-ignore no-explicit-any
function base(db: any, f: Filtros) {
  let q = db.from('propiedades').select(COLS)
    .eq('estado', 'disponible').eq('es_inventario', false).eq('operacion', 'venta').ilike('estado_mx', 'quer%')
  // Sin tipo dicho: CASAS (los anuncios son de casas). Departamentos solo si los pide.
  q = q.eq('tipo', f.tipo || 'casa')
  // "Más barato": el tope es estricto (sin el 5 % extra) y el piso baja con él.
  if (f.mas_barato_que) {
    const tope = Math.min(f.mas_barato_que - 1, f.presupuesto_max ?? Infinity)
    return q.lte('precio', tope).gte('precio', Math.round(tope * 0.45))
  }
  if (f.presupuesto_max) q = q.lte('precio', Math.round(f.presupuesto_max * 1.05))
  if (f.presupuesto_min) q = q.gte('precio', Math.round(f.presupuesto_min * 0.8))
  else if (f.presupuesto_max) q = q.gte('precio', Math.round(f.presupuesto_max * 0.45))
  return q
}

// deno-lint-ignore no-explicit-any
// Pidió CENTRO SUR (no la zona sur completa): Capital Sur y Zen Life (El Marqués)
// NUNCA se le mandan; el bot solo puede sugerírselas. Para "zona sur" en general sí entran.
const EL_MARQUES_SUR = /capital sur|zen life/
export function soloCentroSur(zonas: (string | null | undefined)[]): boolean {
  const t = zonas.filter(Boolean).map(z => normal(String(z)))
  return t.some(z => /centro sur/.test(z) && !/\bsur\b/.test(z.replace(/\b(centro|capital) sur\b/g, ' '))) && !t.some(z => EL_MARQUES_SUR.test(z))
}
export function esDeElMarquesSur(p: { titulo?: string | null; direccion?: string | null }): boolean {
  return EL_MARQUES_SUR.test(normal(`${p.titulo ?? ''} ${p.direccion ?? ''}`))
}

// WhatsApp solo acepta JPG/PNG: el resto se convierte con el proxy gratuito que ya usa la app (wsrv.nl).
export const aJpg = (url: string) => /\.(jpe?g|png)(\?|$)/i.test(url) ? url : `https://wsrv.nl/?url=${encodeURIComponent(url)}&w=1200&output=jpg&q=80`

export async function buscarAvanzado(db: any, f: Filtros): Promise<PropAv[]> {
  const limite = Math.min(Math.max(f.limite ?? 5, 1), 8)
  const excluir = new Set(f.excluir_codigos ?? [])
  // Zonas → textos a buscar en la dirección/título (mapa de zonas.ts).
  const principales = new Set<string>(), secundarios = new Set<string>()
  const porZona: string[][] = []
  for (const z of f.zonas ?? []) {
    const r = resolverZona(z)
    r.principales.forEach(k => principales.add(k))
    r.secundarios.forEach(k => secundarios.add(k))
    if (r.principales.length) porZona.push(r.principales)
  }
  // "Parecida a la VR-455": misma zona aproximada por distancia.
  let centro: { lat: number; lng: number } | null = null
  let refCentro = f.parecida_a ?? ''
  if (f.cerca_de) {
    const lug = await ubicarLugar(f.cerca_de)
    if (lug) { centro = { lat: lug.lat, lng: lug.lng }; refCentro = f.cerca_de }
    // Cada lugar con su radio (el aeropuerto está lejos de todo: 10 km).
    const radioLugar = LUGARES.find(l => l.dice.test(normal(f.cerca_de!)))?.radio
    if (radioLugar && !f.radio_km) f = { ...f, radio_km: radioLugar }
  }
  // Cómo se nombra el lugar en las descripciones ("estadio corregidora",
  // "estadio"): muchas fichas no tienen coordenadas exactas (comparten el punto
  // de su zona), pero su descripción dice "a 5 minutos del Estadio Corregidora".
  const clavesLugar: string[] = []
  if (f.cerca_de) {
    const conocido = LUGARES.find(l => l.dice.test(normal(f.cerca_de!)))
    const limpio = normal(f.cerca_de).replace(/^(cerca|por|junto|a lado|al lado)( de| del| a| al)?\s+/, '').replace(/^(el|la|los|las)\s+/, '').trim()
    if (!conocido?.soloDistancia) for (const k of [conocido ? normal(conocido.nombre) : '', limpio]) if (k.length >= 3 && !clavesLugar.includes(k)) clavesLugar.push(k)
    // "Estadio Corregidora" también se escribe solo "el estadio".
    if (conocido && /^estadio/.test(normal(conocido.nombre))) clavesLugar.push('estadio')
  }
  if (f.cerca_de && !centro && !(f.zonas ?? []).length) {
    // No se ubicó en el mapa: se busca como colonia/zona por su nombre.
    const r0 = resolverZona(f.cerca_de)
    r0.principales.forEach(k => principales.add(k)); r0.secundarios.forEach(k => secundarios.add(k))
    if (r0.principales.length) porZona.push(r0.principales)
    f = { ...f, cerca_de: undefined }
  }
  if (!centro && f.parecida_a) {
    const { data: ref } = await db.from('propiedades').select('lat, lng, direccion').eq('codigo', f.parecida_a.toUpperCase()).maybeSingle()
    if (ref?.lat && ref?.lng) centro = { lat: Number(ref.lat), lng: Number(ref.lng) }
    excluir.add(f.parecida_a.toUpperCase())
  }
  // deno-lint-ignore no-explicit-any
  const filas: any[] = []
  const traer = async (textos: string[]) => {
    if (!textos.length) return
    const or = textos.slice(0, 30).flatMap(t => [`direccion.ilike.%${t}%`, `titulo.ilike.%${t}%`]).join(',')
    const { data, error } = await base(db, f).or(or).limit(200)
    if (error) { console.warn('[inventario] buscar', error.message); return }
    for (const p of data ?? []) if (!filas.some(x => x.codigo === p.codigo)) filas.push(p)
  }
  // Lo mismo, pero buscando en la DESCRIPCIÓN de la ficha (sin acentos).
  const traerDesc = async (textos: string[], tope = 120) => {
    const ts = textos.map(t => normal(t)).filter(t => t.length >= 3).slice(0, 15)
    if (!ts.length) return
    const { data, error } = await base(db, f).or(ts.map(t => `descripcion_busqueda.like.%${t}%`).join(',')).limit(tope)
    if (error) { console.warn('[inventario] buscar desc', error.message); return }
    for (const p of data ?? []) if (!filas.some(x => x.codigo === p.codigo)) filas.push(p)
  }
  if (principales.size) await traer([...principales])
  // Cerca de un lugar: también las que lo nombran en su descripción.
  if (clavesLugar.length) await traerDesc(clavesLugar)
  // Pocas en la colonia que pidió: las que la mencionan en su descripción
  // ("a minutos de Centro Sur") entran de respaldo, con menos puntos.
  if (principales.size && filas.length < limite) await traerDesc([...principales], 60)
  // Las colonias "de respaldo" (el resto de la zona) solo si el cliente habló de
  // la zona completa. Si pidió una colonia ("Centro Sur"), se busca SOLO ahí y,
  // si no hay, el bot lo pasa al asesor (no le manda de Milenio o El Mirador).
  const pidioZonaCompleta = (f.zonas ?? []).some(z => /\b(zona|norte|sur|oriente|poniente)\b/i.test(z) && !/centro sur|capital sur/i.test(z))
  if (filas.length < limite * 2 && secundarios.size && pidioZonaCompleta) await traer([...secundarios])
  if (!principales.size && !secundarios.size) {
    // Sin zona: o por distancia a la de referencia, o lo mejor dentro del presupuesto.
    const { data } = await base(db, f).limit(300)
    for (const p of data ?? []) if (!filas.some(x => x.codigo === p.codigo)) filas.push(p)
  }
  if (soloCentroSur(f.zonas ?? [])) for (let i = filas.length - 1; i >= 0; i--) if (esDeElMarquesSur(filas[i])) filas.splice(i, 1)
  const zonasNo = (f.excluir_zonas ?? []).map(normal).filter(Boolean)
  const carac = (f.caracteristicas ?? []).map(c => ({ c, ss: sinonimos(c) }))
  const recMin = f.recamaras_min ?? 0
  // Baños: si pidió "3 baños completos", nada con menos (sin dato, se deja).
  if (f.banos_min) for (let i = filas.length - 1; i >= 0; i--) if (filas[i].banos != null && Number(filas[i].banos) < f.banos_min) filas.splice(i, 1)
  const puntuadas = filas.map(p => {
    const dir = normal(`${p.titulo ?? ''} ${p.direccion ?? ''}`)
    const desc = normal(`${p.caracteristicas_texto ?? ''} ${p.descripcion_corta ?? ''} ${p.descripcion ?? ''}`)
    let pts = 0
    // Lo que su descripción dice de la ubicación (para que el bot lo pueda citar).
    let menciona: string | null = null
    const frag = (k: string) => { const i = desc.indexOf(k); return i < 0 ? null : desc.slice(Math.max(0, i - 45), i + k.length + 35).replace(/\s+/g, ' ').trim() }
    if ([...principales].some(k => dir.includes(normal(k)))) pts += 4
    else if ([...secundarios].some(k => dir.includes(normal(k)))) pts += 1.5
    else { const k = [...principales].map(normal).find(k => desc.includes(k)); if (k) { pts += 1.5; menciona = frag(k) } }
    const lugarEnDesc = clavesLugar.find(k => desc.includes(k)) ?? null
    if (lugarEnDesc) { pts += 3.5; menciona = frag(lugarEnDesc) }
    if (recMin) pts += (p.recamaras ?? 0) >= recMin ? 3 : -3
    // Características: cada una que tenga suma; "2 estacionamientos" se mide con el campo.
    const tiene: string[] = []
    for (const { c, ss } of carac) {
      const nEst = normal(c).match(/(\d)\s*(estacionamiento|cajon|auto|coche)/)
      const ok = nEst ? (p.estacionamientos ?? 0) >= Number(nEst[1]) : ss.some(s => desc.includes(s))
      if (ok) { pts += 2.5; tiene.push(c) }
    }
    // Precio: mejor cerca del tope (lo que puede pagar), no lo más barato.
    // Dentro del presupuesto primero; hasta 5 % arriba solo de respaldo.
    // Si pidió algo más barato, estar cerca del tope no suma.
    if (f.presupuesto_max && !f.mas_barato_que) { const r = Number(p.precio) / f.presupuesto_max; pts += r > 1 ? -1 : r >= 0.75 ? 1.5 : r >= 0.6 ? 0.5 : -0.5 }
    if (p.tipo === 'casa' && f.tipo !== 'departamento') pts += 1
    if (p.destacada) pts += 0.5
    let dist: number | null = null
    if (centro && p.lat && p.lng) { dist = km(centro, { lat: Number(p.lat), lng: Number(p.lng) }); pts += dist <= (f.radio_km ?? 4) ? 3 : dist <= (f.radio_km ?? 4) * 2 ? 1 : -2 }
    else if (centro && !lugarEnDesc) pts -= 3   // sin ubicación en el mapa ni en la descripción: no se puede saber si está cerca
    // Las DIRECTAS primero, pero solo si cumplen TODO lo que pidió: la colonia
    // (no una de respaldo), dentro del presupuesto, cerca del lugar y con las
    // características. Si no, compiten como cualquier otra.
    if (p.directa
      && (!principales.size || [...principales].some(k => dir.includes(normal(k))))
      && (!f.presupuesto_max || Number(p.precio) <= f.presupuesto_max)
      && (!centro || !!lugarEnDesc || (dist != null && dist <= (f.radio_km ?? 4)))
      && tiene.length === carac.length) pts += 3
    // A cuál de las zonas que pidió pertenece (para alternarlas).
    const grupo = porZona.findIndex(ks => ks.some(k => dir.includes(normal(k))))
    return { p, pts, tiene, dist, dir, grupo, menciona, lugarEnDesc }
  }).filter(x => !excluir.has(x.p.codigo) && !zonasNo.some(z => x.dir.includes(z))
    // Si pidió un mínimo de recámaras, no se mandan las que tienen menos ni las sin dato.
    && !(recMin && (x.p.recamaras == null || Number(x.p.recamaras) < recMin))
    // "Cerca de un lugar": las que de verdad quedan cerca en el mapa (máx. 2 veces
    // el radio) o las que su descripción dice que están cerca de ese lugar (las
    // coordenadas de muchas fichas son el punto de su zona, no la casa exacta).
    && !(f.cerca_de && centro && !x.lugarEnDesc && (x.dist == null || x.dist > (f.radio_km ?? 4) * 2))
    && !(f.cerca_de && x.lugarEnDesc && x.dist != null && x.dist > (f.radio_km ?? 4) * 4))
  // Con presupuesto: lo más cercano al tope primero. Sin presupuesto: de menor a mayor precio.
  puntuadas.sort((a, b) => b.pts - a.pts || (f.presupuesto_max && !f.mas_barato_que ? Number(b.p.precio) - Number(a.p.precio) : Number(a.p.precio) - Number(b.p.precio)))
  // Si pidió varias zonas ("El Mirador y Corregidora"), se alternan: la mejor
  // de cada una, luego la segunda de cada una…
  let elegidas = puntuadas.slice(0, limite)
  if (porZona.length > 1) {
    const colas = porZona.map((_, i) => puntuadas.filter(x => x.grupo === i))
    const resto = puntuadas.filter(x => x.grupo < 0)
    const mezcla: typeof puntuadas = []
    for (let k = 0; mezcla.length < limite && colas.some(c => c.length > k); k++) for (const c of colas) if (c[k] && mezcla.length < limite) mezcla.push(c[k])
    elegidas = [...mezcla, ...resto].slice(0, limite)
  }
  // Pidió una zona COMPLETA ("zona norte"): una de cada colonia primero (antes
  // salían puras de Juriquilla porque ahí hay más), luego las demás.
  else if (pidioZonaCompleta && elegidas.length > 1) {
    const prin = [...principales].map(normal)
    const col = (x: typeof puntuadas[number]) => prin.find(k => normal(`${x.p.titulo ?? ''} ${x.p.direccion ?? ''}`).includes(k)) ?? '_'
    const vistos = new Set<string>(), primero: typeof puntuadas = [], despues: typeof puntuadas = []
    for (const x of puntuadas) { const c = col(x); if (c !== '_' && !vistos.has(c)) { vistos.add(c); primero.push(x) } else despues.push(x) }
    elegidas = [...primero, ...despues].slice(0, limite)
  }
  if (f.mas_barato_que) elegidas = [...elegidas].sort((a, b) => Number(a.p.precio) - Number(b.p.precio))
  // Foto para WhatsApp: la primera JPG/PNG de la ficha.
  const ids = elegidas.map(x => x.p.id)
  const fotos: Record<string, string> = {}
  if (ids.length) {
    const { data: im } = await db.from('propiedad_imagenes').select('propiedad_id, url, orden').in('propiedad_id', ids).order('orden')
    for (const x of (im ?? []) as { propiedad_id: string; url: string }[]) if (!fotos[x.propiedad_id] && /\.(jpe?g|png)(\?|$)/i.test(x.url)) fotos[x.propiedad_id] = x.url
    // Sin JPG/PNG (fotos en webp, que WhatsApp no acepta): la primera, convertida a JPG.
    for (const x of (im ?? []) as { propiedad_id: string; url: string }[]) if (!fotos[x.propiedad_id] && x.url) fotos[x.propiedad_id] = aJpg(x.url)
  }
  return elegidas.map(({ p, tiene, dist, menciona }) => ({
    codigo: p.codigo, titulo: p.titulo, precio: Number(p.precio), foto: fotos[p.id] ?? null,
    recamaras: p.recamaras ?? null, banos: p.banos ?? null, m2: p.m2 ?? null, estacionamientos: p.estacionamientos ?? null,
    zona: ubicar(p.direccion, p.titulo) ?? p.zona ?? null, ubicacion: ubicar(p.direccion, p.titulo),
    extras: [tiene.length ? `Tiene: ${tiene.join(', ')}` : '', dist != null ? `a ${dist.toFixed(1)} km de ${refCentro}` : '',
      menciona ? `Su descripción dice: "…${menciona}…"` : '',
      String(p.caracteristicas_texto || p.descripcion_corta || '').replace(/\s+/g, ' ').slice(0, 200)].filter(Boolean).join(' · ') || null,
  }))
}

// Ficha completa de una propiedad (herramienta "ver_propiedad").
// deno-lint-ignore no-explicit-any
export async function verPropiedad(db: any, codigo: string) {
  const { data: p } = await db.from('propiedades').select(`${COLS}, m2_terreno, estado`).eq('codigo', String(codigo).toUpperCase()).maybeSingle()
  if (!p) return { error: `No existe la propiedad ${codigo}.` }
  return {
    codigo: p.codigo, disponible: p.estado === 'disponible', estado: p.estado, titulo: p.titulo, precio: Number(p.precio), tipo: p.tipo,
    recamaras: p.recamaras, banos: p.banos, m2_construccion: p.m2, m2_terreno: p.m2_terreno, estacionamientos: p.estacionamientos,
    ubicacion: ubicar(p.direccion, p.titulo) ?? p.zona, colonia_y_municipio: String(p.direccion ?? '').split(',').map((x: string) => x.trim()).filter((x: string) => x && !/^\d/.test(x)).slice(0, 3).join(', '),
    descripcion: String(p.descripcion ?? p.caracteristicas_texto ?? p.descripcion_corta ?? '').replace(/\s+/g, ' ').slice(0, 1500),
  }
}

// ── "Algo más barato" ──────────────────────────────────────────────────────
// ¿El cliente dice que está caro o pide algo más económico?
export function pideMasBarato(mensaje: string): boolean {
  const m = normal(mensaje)
  if (/\bno (me )?(esta|estan|es|son|parece|parecen|se me hace|se me hacen) (tan |muy |nada )?car[ao]s?\b/.test(m)) return false
  // "¿cuál es la más barata?" pregunta por las que ya vio, no pide otras.
  if (/\b(cual|cuales)\b.{0,25}\b(la|las) mas (barat|economic|accesible)/.test(m)) return false
  return /\b(mas|menos) (barat|economic|accesible|car[ao])/.test(m) && !/\bmas car[ao]/.test(m)
    || /\balgo (barat|economic|accesible)/.test(m)
    || /\b(menor|menos) precio\b|\bprecio mas bajo\b/.test(m)
    || /\b(esta|estan|es|son|muy|poco|algo|hace|hacen|parece|parecen|veo|demasiado) car[ao]s?\b/.test(m)
    || /\b(sale|salen|fuera|pasa|pasan) de(l)? (mi )?presupuesto\b/.test(m)
}
// Precio del que hay que bajar: el de la casa que citó o nombró; si no, el de
// la más barata de la última tanda. null = dio su propio presupuesto (manda ese).
export function precioDeReferencia(o: { citado?: number | null; montos: number[]; enviadas: number[]; ultimaTanda: number[] }): number | null {
  if (o.citado) return o.citado
  if (o.montos.length) return o.enviadas.find(p => o.montos.some(n => Math.abs(n - p) / p <= 0.02)) ?? null
  return o.ultimaTanda.length ? Math.min(...o.ultimaTanda) : null
}

// La corrección interna no se le cuenta al cliente: él nunca vio el borrador
// ("Perdón por el dato de precio que te di antes…" sin haberle dado ninguno).
export function quitarDisculpa(texto: string): string {
  const pide = /\b(perd[oó]n|perdona|disculpa|disculpe|una disculpa|me equivoqu[eé]|corrijo|correcci[oó]n)/i
  const limpio = texto.split(/(?<=[.!?…])[ \t]+|(?=\n)/).map(fr => {
    if (!pide.test(fr)) return fr
    // Si la frase también trae datos de casas, solo se quita la parte de la disculpa.
    const i = fr.search(/[;:,]/)
    const resto = i >= 0 ? fr.slice(i + 1).trim() : ''
    return /\d/.test(resto) ? resto.charAt(0).toUpperCase() + resto.slice(1) : ''
  }).filter(Boolean).join(' ').replace(/ *\n */g, '\n').trim()
  return limpio.length >= 20 ? limpio : texto
}

// Al cliente no se le dicen códigos (VR-…): suena a sistema. Se cambian por el
// precio, que es como él la ubica. Las ligas de ficha se quedan como están.
export function quitarCodigos(texto: string, precios: Map<string, number>): string {
  const ligas: string[] = []
  return texto.replace(/https?:\/\/\S+|\S+\/ficha\/\S+/gi, l => `\u0001${ligas.push(l) - 1}\u0001`)
    .replace(/\s*[([](?:\s*(?:c[oó]digo|clave|ref\.?|referencia)?:?\s*VR-\d+\s*(?:,|y|\/)?)+[)\]]/gi, '')
    .replace(/(\b(?:la|las|casa|casas|propiedad|opci[oó]n|departamento)\s+)?\bVR-(\d+)\b(\s+(?:de|en|por)\s+\$)?/gi, (_t, antes, num, sigue) => {
      const p = precios.get(`VR-${num}`)
      if (sigue) return `${antes ?? 'la '}${sigue.trimStart()}`
      return p ? `${antes ?? 'la '}de $${Math.round(p).toLocaleString('en-US')}` : antes ? `${antes}que viste` : 'la que viste'
    })
    .replace(/(^|[.!?]\s+)la (de|que)/g, '$1La $2')
    .replace(/\u0001(\d+)\u0001/g, (_t, i) => ligas[Number(i)])
}

// ── Supervisor ─────────────────────────────────────────────────────────────
// Devuelve el problema (para pedirle a la IA que corrija) o null si está bien.
const PROMESAS: [RegExp, RegExp][] = [
  [/entrega inmediata|lista para (entrega|habitar|mudarte)/i, /entrega inmediata|lista para|para habitar/i],
  [/escriturad[ao]|escrituras en (orden|regla)/i, /escritur/i],
  [/acepta(n|mos)?\s+(cr[eé]dito\s+)?(infonavit|fovissste|cofinavit|cr[eé]dito)/i, /infonavit|fovissste|cofinavit|credito/i],
  [/venta entre particulares|due[ñn]o directo/i, /particular|dueno directo/i],
  [/(son|esos son|es) todos? (los )?(modelos|lo que tenemos|las que tenemos)/i, /^$/],
  [/sin enganche|enganche de \$?\d/i, /enganche/i],
]
export function revisarRespuesta(texto: string, conocidas: Map<string, { precio: number; texto: string }>, presupuestos: number[] = []): string | null {
  const t = texto ?? ''
  const codigos = [...new Set((t.match(/VR-\d+/gi) ?? []).map(c => c.toUpperCase()))]
  const raras = codigos.filter(c => !conocidas.has(c))
  if (raras.length) return `Mencionaste ${raras.join(', ')}, que no está en el inventario que tienes. Solo menciona propiedades que te devolvió la búsqueda.`
  // Precios: cada monto grande que diga debe ser de una propiedad conocida o un presupuesto del cliente.
  // Sin separadores de miles ("$2,550,000" → 2550000). "107 m²" son metros, no millones.
  let limpio = t
  while (/(\d),(\d{3})/.test(limpio)) limpio = limpio.replace(/(\d),(\d{3})/, '$1$2')
  const montos = [...limpio.matchAll(/\$?\s?(\d+(?:\.\d+)?)\s*(millones|millón|mdp|m(?![²2a-zá-ú])|mil\b)?/gi)]
    .map(m => { const n = Number(m[1]); const u = (m[2] ?? '').toLowerCase(); return u.startsWith('m') && u !== 'mil' ? n * 1e6 : u === 'mil' ? n * 1000 : n })
    .filter(n => n >= 300_000)
  const precios = [...conocidas.values()].map(v => v.precio).filter(Boolean)
  const cerca = (n: number, xs: number[]) => xs.some(x => Math.abs(n - x) / x <= 0.03)
  const malos = montos.filter(n => !cerca(n, precios) && !cerca(n, presupuestos))
  if (malos.length && precios.length) return `Dijiste un precio (${malos.map(n => `$${n.toLocaleString('es-MX')}`).join(', ')}) que no coincide con ninguna propiedad. Usa los precios exactos de la ficha.`
  // Promesas que la ficha no respalda.
  const fichas = normal([...conocidas.values()].map(v => v.texto).join(' '))
  for (const [dice, respaldo] of PROMESAS) {
    const m = t.match(dice)
    // "eso NO lo tenemos confirmado" / "el asesor te confirma si es entrega inmediata" no es prometer.
    const antes = m ? normal(t.slice(Math.max(0, (m.index ?? 0) - 60), (m.index ?? 0) + m[0].length + 40)) : ''
    const negado = /\bno\b|confirm|asesor|preguntar|verific/.test(antes)
    if (m && !negado && !(respaldo.source !== '^$' && respaldo.test(fichas))) return `Afirmaste algo que no viene en la ficha ("${t.match(dice)?.[0]}"). No lo afirmes: di que el asesor se lo confirma.`
  }
  return null
}

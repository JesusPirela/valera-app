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
  recamaras_min?: number; tipo?: string
  caracteristicas?: string[]
  parecida_a?: string; radio_km?: number
  limite?: number; excluir_codigos?: string[]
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

const COLS = 'id, codigo, titulo, precio, tipo, recamaras, banos, m2, estacionamientos, direccion, zona, estado_mx, lat, lng, destacada, caracteristicas_texto, descripcion_corta, descripcion'

// deno-lint-ignore no-explicit-any
function base(db: any, f: Filtros) {
  let q = db.from('propiedades').select(COLS)
    .eq('estado', 'disponible').eq('es_inventario', false).eq('operacion', 'venta').ilike('estado_mx', 'quer%')
  if (f.tipo) q = q.eq('tipo', f.tipo)
  else q = q.in('tipo', ['casa', 'departamento'])
  if (f.presupuesto_max) q = q.lte('precio', Math.round(f.presupuesto_max * 1.05))
  if (f.presupuesto_min) q = q.gte('precio', Math.round(f.presupuesto_min * 0.8))
  else if (f.presupuesto_max) q = q.gte('precio', Math.round(f.presupuesto_max * 0.45))
  return q
}

// deno-lint-ignore no-explicit-any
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
  if (f.parecida_a) {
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
  if (principales.size) await traer([...principales])
  if (filas.length < limite * 2 && secundarios.size) await traer([...secundarios])
  if (!principales.size && !secundarios.size) {
    // Sin zona: o por distancia a la de referencia, o lo mejor dentro del presupuesto.
    const { data } = await base(db, f).limit(300)
    filas.push(...(data ?? []))
  }
  const zonasNo = (f.excluir_zonas ?? []).map(normal).filter(Boolean)
  const carac = (f.caracteristicas ?? []).map(c => ({ c, ss: sinonimos(c) }))
  const recMin = f.recamaras_min ?? 0
  const puntuadas = filas.map(p => {
    const dir = normal(`${p.titulo ?? ''} ${p.direccion ?? ''}`)
    const desc = normal(`${p.caracteristicas_texto ?? ''} ${p.descripcion_corta ?? ''} ${p.descripcion ?? ''}`)
    let pts = 0
    if ([...principales].some(k => dir.includes(normal(k)))) pts += 4
    else if ([...secundarios].some(k => dir.includes(normal(k)))) pts += 1.5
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
    if (f.presupuesto_max) { const r = Number(p.precio) / f.presupuesto_max; pts += r > 1 ? -1 : r >= 0.75 ? 1.5 : r >= 0.6 ? 0.5 : -0.5 }
    if (p.tipo === 'casa' && f.tipo !== 'departamento') pts += 1
    if (p.destacada) pts += 0.5
    let dist: number | null = null
    if (centro && p.lat && p.lng) { dist = km(centro, { lat: Number(p.lat), lng: Number(p.lng) }); pts += dist <= (f.radio_km ?? 4) ? 3 : dist <= (f.radio_km ?? 4) * 2 ? 1 : -2 }
    // A cuál de las zonas que pidió pertenece (para alternarlas).
    const grupo = porZona.findIndex(ks => ks.some(k => dir.includes(normal(k))))
    return { p, pts, tiene, dist, dir, grupo }
  }).filter(x => !excluir.has(x.p.codigo) && !zonasNo.some(z => x.dir.includes(z)))
  puntuadas.sort((a, b) => b.pts - a.pts || Number(b.p.precio) - Number(a.p.precio))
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
  // Foto para WhatsApp: la primera JPG/PNG de la ficha.
  const ids = elegidas.map(x => x.p.id)
  const fotos: Record<string, string> = {}
  if (ids.length) {
    const { data: im } = await db.from('propiedad_imagenes').select('propiedad_id, url, orden').in('propiedad_id', ids).order('orden')
    for (const x of (im ?? []) as { propiedad_id: string; url: string }[]) if (!fotos[x.propiedad_id] && /\.(jpe?g|png)(\?|$)/i.test(x.url)) fotos[x.propiedad_id] = x.url
  }
  return elegidas.map(({ p, tiene, dist }) => ({
    codigo: p.codigo, titulo: p.titulo, precio: Number(p.precio), foto: fotos[p.id] ?? null,
    recamaras: p.recamaras ?? null, banos: p.banos ?? null, m2: p.m2 ?? null, estacionamientos: p.estacionamientos ?? null,
    zona: ubicar(p.direccion, p.titulo) ?? p.zona ?? null, ubicacion: ubicar(p.direccion, p.titulo),
    extras: [tiene.length ? `Tiene: ${tiene.join(', ')}` : '', dist != null ? `a ${dist.toFixed(1)} km de ${f.parecida_a}` : '',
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

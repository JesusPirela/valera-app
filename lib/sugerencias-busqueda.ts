// Cuando una búsqueda no encuentra nada: qué cambiar para que sí haya.
// "Subir a $2.3M (4)", "Buscar en Zibatá, a 3 km (6)", "Con 2 recámaras (5)".
//
// Se afloja UNA cosa a la vez y se cuenta en el inventario que la app ya tiene:
// cada sugerencia dice cuántas saldrían de verdad.
import { normalizar } from './texto'
import { terminosBusqueda, type FiltrosFrase } from './busqueda-frase'

export type PropiedadBusqueda = {
  titulo: string | null; direccion: string | null; operacion: string | null; tipo: string | null
  precio: number | null; recamaras: number | null; banos: number | null; medios_banos: number | null
  m2: number | null; m2_terreno: number | null; estacionamientos: number | null
  amueblada?: boolean | null; lat?: number | null; lng?: number | null
}
/** Baños, estacionamientos y metros. Sin el dato no entra: decir que cumple sería inventarlo. */
export function cumpleMedidas(p: PropiedadBusqueda, f: Pick<FiltrosFrase, 'banos' | 'estac' | 'm2Min' | 'm2Max' | 'terrenoMin' | 'terrenoMax'>): boolean {
  const banos = (p.banos ?? 0) + (p.medios_banos ?? 0) * 0.5
  return (f.banos == null || banos >= f.banos) &&
    (f.estac == null || (p.estacionamientos ?? 0) >= f.estac) &&
    (f.m2Min == null || (p.m2 ?? 0) >= f.m2Min) &&
    (f.m2Max == null || (!!p.m2 && p.m2 <= f.m2Max)) &&
    (f.terrenoMin == null || (p.m2_terreno ?? 0) >= f.terrenoMin) &&
    (f.terrenoMax == null || (!!p.m2_terreno && p.m2_terreno <= f.terrenoMax))
}

export type Sugerencia = {
  texto: string
  n: number
  /** Lo que cambia en los filtros… */
  cambio?: Partial<FiltrosFrase>
  /** …o la clave de otro filtro de la pantalla que hay que quitar. */
  quitar?: string
}
type Contexto<P> = {
  esLugar: (q: string) => boolean
  porNombre: (p: P, q: string) => boolean
  porDescripcion: (p: P, q: string) => boolean
  /** Filtros de la pantalla que no son de la frase (nuevas, exclusivas, estado…). */
  otros: { clave: string; texto: string; pasa: (p: P) => boolean }[]
}

const num = (v: string) => parseFloat((v ?? '').replace(/[^0-9.]/g, '')) || 0
const dinero = (n: number) => (n >= 1e6 ? `$${+(n / 1e6).toFixed(2)}M` : `$${Math.round(n).toLocaleString('en-US')}`)
const med = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)]
const km = (a: number[], b: number[]) => Math.hypot((a[0] - b[0]) * 111, (a[1] - b[1]) * 111 * Math.cos(a[0] * Math.PI / 180))

const GENERICO = /^(?:calle|av|avenida|blvd|boulevard|circuito|carretera|camino|lateral|libramiento|prolongacion|anillo|privada|cerrada|andador|paseo|autopista|delegacion|municipio|region|santiago de|smart|libreria|club|zona|parque|mexico|queretaro|estado|el marques$|corregidora$|hercules$|la canada$|el pozo$|el salitre$|el nabo$|el carmen$|san isidro miranda$|cerro prieto$|laguna de|lago |lote|condominio)\b/

// Dirección y título ya normalizados: se comparan contra muchas zonas.
const textos = new WeakMap<object, string>()
function textoDe(p: PropiedadBusqueda): string {
  let t = textos.get(p)
  if (t == null) { t = normalizar(`${p.direccion ?? ''} | ${p.titulo ?? ''}`); textos.set(p, t) }
  return t
}

/** Las zonas y desarrollos con más propiedades, por su nombre en la dirección. */
function zonasPrincipales(props: PropiedadBusqueda[]): { clave: string; nombre: string }[] {
  const m = new Map<string, { n: number; nombre: string }>()
  for (const p of props) for (const parte of new Set((p.direccion ?? '').split(','))) {
    const nombre = parte.trim().replace(/^(?:fraccionamiento|fracc\.?|residencial|colonia|col\.?)\s+/i, '').replace(/\s+residencial$/i, '')
    const clave = normalizar(nombre)
    if (clave.length < 4 || /\d/.test(clave) || clave.split(' ').length > 4 || GENERICO.test(clave)) continue
    const x = m.get(clave) ?? { n: 0, nombre }
    x.n++; m.set(clave, x)
  }
  return [...m].filter(([, x]) => x.n >= 5).sort((a, b) => b[1].n - a[1].n)
    .map(([clave, x]) => ({ clave, nombre: x.nombre === x.nombre.toUpperCase() ? x.nombre.toLowerCase().replace(/(^|\s)\S/g, c => c.toUpperCase()) : x.nombre }))
}

export function sugerirBusqueda<P extends PropiedadBusqueda>(props: P[], f: FiltrosFrase, ctx: Contexto<P>): Sugerencia[] {
  const grupos = terminosBusqueda(f.busqueda)
  const lugares = grupos.filter(g => g.some(ctx.esLugar)), rasgos = grupos.filter(g => !g.some(ctx.esLugar))
  const enLugar = (p: P) => lugares.every(g => g.some(q => ctx.porNombre(p, q)))
  const min = num(f.precioMin), max = num(f.precioMax)

  type Regla = { pasa: (p: P) => boolean; aflojar: (c: P[]) => (Sugerencia | null)[] }
  const reglas: Regla[] = []
  const contar = (c: P[], pasa: (p: P) => boolean) => c.reduce((s, p) => s + (pasa(p) ? 1 : 0), 0)
  // Baja el mínimo poco a poco hasta que aparezca algo.
  const bajar = (c: P[], pasos: { cambio: Partial<FiltrosFrase>; texto: string; pasa: (p: P) => boolean }[]) => {
    for (const x of pasos) { const n = contar(c, x.pasa); if (n) return [{ texto: x.texto, n, cambio: x.cambio }] }
    return []
  }

  if (min || max) reglas.push({
    pasa: p => p.precio != null && (!min || p.precio >= min) && (!max || p.precio <= max),
    aflojar: c => {
      const paso = (max || min) >= 300_000 ? 50_000 : 500, sale: Sugerencia[] = []
      const arriba = max ? c.map(p => p.precio ?? 0).filter(x => x > max && x <= max * 1.5).sort((a, b) => a - b) : []
      if (arriba.length) {
        // Lo más cerca posible, pero que valga la pena: hasta 4 opciones sin pasar de 15% más.
        const hasta = Math.ceil(arriba.filter((x, i) => i === 0 || (i < 4 && x <= max * 1.15)).pop()! / paso) * paso
        sale.push({ texto: `Subir a ${dinero(hasta)}`, n: contar(c, p => p.precio != null && p.precio >= min && p.precio <= hasta), cambio: { precioMax: String(hasta) } })
      }
      const abajo = min ? c.map(p => p.precio ?? 0).filter(x => x > 1 && x < min && x >= min * 0.6).sort((a, b) => b - a) : []
      if (!arriba.length && abajo.length) {
        const desde = Math.floor(abajo[Math.min(3, abajo.length - 1)] / paso) * paso
        sale.push({ texto: `Bajar a desde ${dinero(desde)}`, n: contar(c, p => p.precio != null && p.precio >= desde && (!max || p.precio <= max)), cambio: { precioMin: String(desde) } })
      }
      return sale
    },
  })
  if (lugares.length) reglas.push({
    pasa: enLugar,
    aflojar: c => {
      const punto = (l: P[]) => { const g = l.filter(p => p.lat && p.lng); return g.length ? [med(g.map(p => p.lat!)), med(g.map(p => p.lng!))] : null }
      const aqui = punto(props.filter(enLugar))
      if (!aqui || !c.length) return []
      const dichos = lugares.flat()
      const otras = zonasPrincipales(props).filter(z => !dichos.some(d => z.clave.includes(d) || d.includes(z.clave)))
        .filter(z => c.some(p => textoDe(p).includes(z.clave)))
        .map(z => {
          const alla = punto(props.filter(p => textoDe(p).includes(z.clave)))
          return { ...z, d: alla ? km(aqui, alla) : 99, n: contar(c, p => ctx.porNombre(p, z.clave)) }
        }).filter(z => z.n && z.d <= 8).sort((a, b) => a.d - b.d)
      // Sin repetir: "Juriquilla" y "Cumbres de Juriquilla" son casi lo mismo.
      const sale: typeof otras = []
      for (const z of otras) if (sale.length < 2 && !sale.some(y => y.clave.includes(z.clave) || z.clave.includes(y.clave))) sale.push(z)
      return sale.map(z => ({ texto: `Buscar en ${z.nombre}${z.d >= 1 ? `, a ${Math.round(z.d)} km` : ', junto'}`, n: z.n, cambio: { busqueda: [z.clave, ...rasgos.map(g => g.join(' o '))].join(', ') } }))
    },
  })
  for (const g of rasgos) reglas.push({
    pasa: p => g.some(q => ctx.porNombre(p, q) || ctx.porDescripcion(p, q)),
    aflojar: c => [{ texto: `Sin pedir "${g.join(' o ')}"`, n: c.length, cambio: { busqueda: grupos.filter(x => x !== g).map(x => x.join(' o ')).join(', ') } }],
  })
  // Con presupuesto no se ofrece cambiar: cualquier renta "cabe" en 3 millones.
  if (f.operacion) reglas.push({ pasa: p => p.operacion === f.operacion, aflojar: c => min || max ? [] : [{ texto: f.operacion === 'renta' ? 'Ver en venta' : 'Ver en renta', n: c.length, cambio: { operacion: f.operacion === 'renta' ? 'venta' : 'renta' } }] })
  if (f.tipo) reglas.push({
    pasa: p => p.tipo === f.tipo,
    aflojar: c => (['casa', 'departamento', 'terreno', 'local'] as const).map(t => ({ texto: t === 'casa' ? 'Ver casas' : t === 'departamento' ? 'Ver departamentos' : t === 'terreno' ? 'Ver terrenos' : 'Ver locales', n: contar(c, p => p.tipo === t), cambio: { tipo: t } })).sort((a, b) => b.n - a.n).slice(0, 1),
  })
  if (f.recamaras != null) reglas.push({
    pasa: p => (p.recamaras ?? 0) >= f.recamaras!,
    aflojar: c => bajar(c, Array.from({ length: f.recamaras! }, (_, i) => f.recamaras! - 1 - i).map(k => ({ cambio: { recamaras: k || null }, texto: k ? `Con ${k} ${k === 1 ? 'recámara' : 'recámaras'} o más` : 'Sin mínimo de recámaras', pasa: (p: P) => (p.recamaras ?? 0) >= k }))),
  })
  if (f.banos != null) reglas.push({
    pasa: p => cumpleMedidas(p, { ...NADA, banos: f.banos }),
    aflojar: c => bajar(c, [f.banos! - 0.5, f.banos! - 1, f.banos! - 1.5, 0].filter((k, i, v) => k >= 0 && v.indexOf(k) === i).map(k => ({ cambio: { banos: k || null }, texto: k ? `Con ${k} ${k === 1 ? 'baño' : 'baños'} o más` : 'Sin mínimo de baños', pasa: (p: P) => cumpleMedidas(p, { ...NADA, banos: k || null }) }))),
  })
  if (f.estac != null) reglas.push({
    pasa: p => cumpleMedidas(p, { ...NADA, estac: f.estac }),
    aflojar: c => bajar(c, Array.from({ length: f.estac! }, (_, i) => f.estac! - 1 - i).map(k => ({ cambio: { estac: k || null }, texto: k ? `Con ${k} ${k === 1 ? 'estacionamiento' : 'estacionamientos'} o más` : 'Sin pedir estacionamiento', pasa: (p: P) => cumpleMedidas(p, { ...NADA, estac: k || null }) }))),
  })
  for (const [a, b, de] of [['m2Min', 'm2Max', 'de construcción'], ['terrenoMin', 'terrenoMax', 'de terreno']] as const) {
    if (f[a] == null && f[b] == null) continue
    const r10 = (n: number) => Math.round(n / 5) * 5
    const pasos = [0.85, 0.7].map(k => ({ [a]: f[a] == null ? null : r10(f[a]! * k), [b]: f[b] == null ? null : r10(f[b]! / k) }))
    reglas.push({
      pasa: p => cumpleMedidas(p, { ...NADA, [a]: f[a], [b]: f[b] }),
      aflojar: c => bajar(c, [
        ...pasos.map(x => ({ cambio: x as Partial<FiltrosFrase>, texto: `${x[a] ? `Desde ${x[a]}` : ''}${x[a] && x[b] ? ' hasta ' : x[b] ? 'Hasta ' : ''}${x[b] ?? ''} m² ${de}`, pasa: (p: P) => cumpleMedidas(p, { ...NADA, ...x }) })),
        { cambio: { [a]: null, [b]: null } as Partial<FiltrosFrase>, texto: `Sin importar los m² ${de}`, pasa: () => true },
      ]),
    })
  }
  if (f.amueblada != null) reglas.push({ pasa: p => p.amueblada === f.amueblada, aflojar: c => [{ texto: 'Sin importar si está amueblada', n: c.length, cambio: { amueblada: null } }] })
  for (const o of ctx.otros) reglas.push({ pasa: o.pasa, aflojar: c => [{ texto: o.texto, n: c.length, quitar: o.clave }] })

  // Qué reglas rompe cada propiedad: con una sola rota, es candidata de esa regla.
  const candidatas: P[][] = reglas.map(() => [])
  for (const p of props) {
    let rota = -1, van = 0
    for (let i = 0; i < reglas.length && van < 2; i++) if (!reglas[i].pasa(p)) { rota = i; van++ }
    if (van === 1) candidatas[rota].push(p)
  }
  const sale = reglas.flatMap((r, i) => r.aflojar(candidatas[i])).filter((x): x is Sugerencia => !!x && x.n > 0).slice(0, 5)
  if (sale.length || !lugares.length) return sale
  // Nada a un cambio de distancia: al menos, todo lo que hay en esa zona.
  const base = props.filter(p => enLugar(p) && ctx.otros.every(o => o.pasa(p)))
  const iguales = contar(base, p => (!f.operacion || p.operacion === f.operacion) && (!f.tipo || p.tipo === f.tipo))
  const n = iguales || base.length
  const que = !iguales ? 'todo' : `${f.tipo === 'departamento' ? 'los departamentos' : f.tipo === 'terreno' ? 'los terrenos' : f.tipo === 'local' ? 'los locales' : f.tipo ? 'las casas' : 'todo'}${f.operacion ? ` en ${f.operacion}` : ''}`
  return n ? [{ texto: `Ver ${que} de la zona`, n, cambio: {
    busqueda: lugares.map(g => g.join(' o ')).join(', '), ...(iguales ? {} : { operacion: null, tipo: null }), recamaras: null, precioMin: '', precioMax: '', amueblada: null,
    banos: null, estac: null, m2Min: null, m2Max: null, terrenoMin: null, terrenoMax: null,
  } }] : []
}
const NADA = { banos: null, estac: null, m2Min: null, m2Max: null, terrenoMin: null, terrenoMax: null }

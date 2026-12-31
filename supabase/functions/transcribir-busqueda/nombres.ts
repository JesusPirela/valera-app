// Nombres de colonias y desarrollos sacados del INVENTARIO, para que el
// micrófono los conozca sin mantener una lista a mano. Sirven dos veces:
//   1. pista(): los más comunes van a Whisper antes de transcribir.
//   2. acercar(): "Real Soldado" no existe en el inventario y suena a
//      "Real Solare" → se corrige. Lo que sí existe nunca se toca.
import { fon, normal } from '../bot-campania/zonas.ts'

export type Fila = { titulo: string | null; direccion: string | null; estado_mx: string | null }
export type Nombres = { lista: { nombre: string; clave: string; n: number }[]; todo: string }

const NO_ES_NOMBRE = /^(calle|av|avenida|blvd|boulevard|bulevar|circuito|cto|carretera|carr|camino|lateral|libramiento|prolongacion|anillo|privada|cerrada|andador|paseo|autopista|delegacion|municipio|region|santiago de|smart|libreria|club|zona de|parque|terrenos|seccion|manzana|lote|casa|departamento|terreno|local|mexico|queretaro|estado)\b/
const PREFIJO = /^(fraccionamiento|fracc\.?|residencial|resindencial|condominio|cond\.?|colonia|col\.?)\s+/i
const ARTICULO = /^(el|la|los|las) /
const limpio = (s: string) => normal(s).replace(/[^a-z0-9ñ ]+/g, ' ').replace(/\s+/g, ' ').trim()
const clave = (s: string) => fon(limpio(s).replace(ARTICULO, '')).replace(/ /g, '')

export function sacarNombres(filas: Fila[]): Nombres {
  const m = new Map<string, { formas: Map<string, number>; n: number }>()
  for (const f of filas) {
    if (f.estado_mx && f.estado_mx !== 'Querétaro') continue
    const deTitulo = (f.titulo ?? '').split(/,|\s[-|–]\s/)[0].match(/^(?:casas?|departamentos?|deptos?|terrenos?|venta|renta|preventa)\b.*?\ben\s+(?!venta|renta|preventa)(.+)$/i)?.[1] ?? ''
    const vistos = new Set<string>()
    for (const parte of [...(f.direccion ?? '').split(','), deTitulo]) {
      const nombre = parte.replace(/\(.*?\)/g, ' ').replace(/\s+/g, ' ').trim().replace(PREFIJO, '').replace(/\s+(\d+[a-z]?|residencial|residential)$/i, '').trim()
      const l = limpio(nombre)
      if (l.length < 5 || l.split(' ').length > 4 || /\d/.test(l) || NO_ES_NOMBRE.test(l) || /\bventa\b|\brenta\b/.test(l)) continue
      const k = clave(nombre)
      if (k.length < 4 || vistos.has(k)) continue
      vistos.add(k)
      const x = m.get(k) ?? { formas: new Map(), n: 0 }
      x.n++; x.formas.set(nombre, (x.formas.get(nombre) ?? 0) + 1)
      m.set(k, x)
    }
  }
  const lista = [...m].filter(([, x]) => x.n >= 2)
    .map(([k, x]) => ({ clave: k, n: x.n, nombre: [...x.formas].sort((a, b) => b[1] - a[1])[0][0] }))
    .sort((a, b) => b.n - a.n)
  return { lista, todo: ' ' + filas.map((f) => limpio(`${f.titulo ?? ''} ${f.direccion ?? ''}`)).join(' | ') + ' ' }
}

/** Whisper solo lee los últimos ~224 tokens de la pista: la frase de ejemplo va al final. */
export function pista(ns: Nombres | null, base: string, ejemplo: string): string {
  if (!ns?.lista.length) return `${base} ${ejemplo}`
  let t = ''
  const dichas = new Set<string>()
  for (const { nombre: x } of ns.lista) {
    // Sin repetir: "Lago Zakia" no enseña nada si ya van "Zakia" y "Cumbres del Lago".
    const pal = limpio(x).split(' ')
    if (pal.every((p) => dichas.has(p))) continue
    const nombre = x === x.toUpperCase() ? x.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase()) : x
    if (t.length + nombre.length > 560) break
    pal.forEach((p) => dichas.add(p))
    t += (t ? ', ' : '') + nombre
  }
  return `${t}. ${ejemplo}`
}

function distancia(a: string, b: string): number {
  let fila = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const otra = [i]
    for (let j = 1; j <= b.length; j++) otra[j] = Math.min(fila[j] + 1, otra[j - 1] + 1, fila[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    fila = otra
  }
  return fila[b.length]
}

// Palabras de la búsqueda: un nombre no empieza ni termina con ellas.
const COMUNES = new Set(('a al con de del el en es la las lo los o y e que para por un una unos unas su mi me se sin no si muy mas menos hasta desde entre como cerca '
  + 'busco buscando buscar quiero quisiera necesito ocupo dame muestrame ensename estoy ando hay hayan tengo tiene tienes tengan tenga cliente clienta '
  + 'casa casas departamento departamentos depa depas depto deptos terreno terrenos lote lotes local locales venta ventas renta rentas rentar comprar compra amueblado amueblada '
  + 'recamara recamaras cuarto cuartos bano banos medio metros cuadrados cajones estacionamiento estacionamientos alberca jardin roof garden terraza patio cocina planta baja '
  + 'privada vigilancia nueva nuevas nuevo nuevos opciones propiedad propiedades disponible disponibles zona colonia residencial fraccionamiento condominio '
  + 'uno dos tres cuatro cinco seis siete ocho nueve diez quince veinte treinta mil millon millones peso pesos precio presupuesto maximo minimo hola gracias favor').split(' '))

export function acercar(texto: string, ns: Nombres | null): string {
  if (!ns?.lista.length) return texto
  // Por tramos entre signos, para no juntar palabras de frases distintas.
  return texto.split(/([,.;:¿?¡!]+)/).map((tramo) => {
    const w = tramo.split(/\s+/).filter(Boolean)
    if (!w.length) return tramo
    const n = w.map(limpio)
    const existe = (i: number, j: number) => ns.todo.includes(` ${n.slice(i, j).join(' ')} `)
    const fijo = w.map(() => false)
    // Lo que ya es un nombre del inventario queda fijo, del más largo al más corto.
    const claves = new Set(ns.lista.map((x) => x.clave))
    for (let L = 4; L >= 1; L--) for (let i = 0; i + L <= w.length; i++) {
      if (COMUNES.has(n[i]) || COMUNES.has(n[i + L - 1]) || !existe(i, i + L)) continue
      if (claves.has(clave(n.slice(i, i + L).join(' ')))) for (let k = i; k < i + L; k++) fijo[k] = true
    }
    const cambios: { i: number; L: number; nombre: string; d: number }[] = []
    for (let L = 4; L >= 1; L--) for (let i = 0; i + L <= w.length; i++) {
      const g = n.slice(i, i + L)
      // "Cumbre del Lago": aunque una parte ya sea un nombre, el conjunto puede
      // ser otro casi idéntico ("Cumbres del Lago").
      const conFijo = fijo.slice(i, i + L).some(Boolean)
      if (g.some((x) => !x || /\d/.test(x))) continue
      if (COMUNES.has(g[0]) || COMUNES.has(g[L - 1]) || existe(i, i + L)) continue
      const k = clave(g.join(' '))
      if (k.length < 5) continue
      let mejor = null as null | { nombre: string; d: number; n: number }
      for (const c of ns.lista) {
        const pal = limpio(c.nombre).replace(ARTICULO, '').split(' ')
        if (Math.abs(pal.length - L) > 1 || Math.abs(c.clave.length - k.length) > 4) continue
        const d = distancia(k, c.clave) / Math.max(k.length, c.clave.length)
        // Con una palabra igual ("Real …") se acepta más diferencia en la otra.
        const comparte = L > 1 && pal.length === L && pal.some((p, x) => p.length >= 4 && p === g[x])
        if (d > (conFijo ? (comparte ? 0.12 : 0) : comparte ? 0.3 : L === 1 && pal.length === 1 ? 0.17 : 0.2)) continue
        if (!mejor || d < mejor.d || (d === mejor.d && c.n > mejor.n)) mejor = { nombre: c.nombre, d, n: c.n }
      }
      if (mejor) cambios.push({ i, L, nombre: mejor.nombre, d: mejor.d })
    }
    const usado = w.map(() => false)
    const poner = new Map<number, { L: number; nombre: string }>()
    for (const c of cambios.sort((a, b) => a.d - b.d || b.L - a.L)) {
      if (usado.slice(c.i, c.i + c.L).some(Boolean)) continue
      for (let k = c.i; k < c.i + c.L; k++) usado[k] = true
      // "en el Refujio" → "en el Refugio", sin repetir el artículo.
      const art = c.i > 0 && ARTICULO.test(n[c.i - 1] + ' ')
      poner.set(c.i, { L: c.L, nombre: art ? c.nombre.replace(/^(el|la|los|las) /i, '') : c.nombre })
    }
    if (!poner.size) return tramo
    const sale: string[] = []
    for (let i = 0; i < w.length;) { const p = poner.get(i); if (p) { sale.push(p.nombre); i += p.L } else sale.push(w[i++]) }
    return (/^\s/.test(tramo) ? ' ' : '') + sale.join(' ') + (/\s$/.test(tramo) ? ' ' : '')
  }).join('')
}

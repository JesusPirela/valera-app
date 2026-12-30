// Reglas de la "Colección en un toque", sin conexión a la base (se pueden probar solas).
import { primerNombre } from './mensajes-cliente'
import { normal, ubicar } from '../supabase/functions/bot-campania/zonas'

export type Sugerencia = {
  id: string; codigo: string | null; titulo: string | null; direccion: string | null
  precio: number; operacion: string; tipo: string | null
  recamaras: number | null; banos: number | null; m2: number | null
  imagen_url: string | null
  /** 1 = su zona y presupuesto · 2 = su zona, un poco arriba · 3 = otra zona */
  nivel: number
  estado_mx?: string | null
}

/** "mín. 3 recámaras" en las notas (así lo deja el bot de campañas) → 3. */
export function recamarasEnNotas(notas: string | null | undefined): number | null {
  const m = (notas ?? '').match(/(\d)\s*(?:o m[aá]s\s*)?(?:rec[aá]maras?|habitaciones|rec\b)/i)
  const n = m ? Number(m[1]) : 0
  return n >= 1 && n <= 8 ? n : null
}

export function mensajeColeccion(nombre: string | null): string {
  const n = primerNombre(nombre)
  return `Hola${n ? ' ' + n : ''}, te preparé estas opciones según lo que platicamos. Marca con ♥ las que te gusten y te las enseño.`
}

export type LoQueBusca = {
  operacion: 'venta' | 'renta'
  /** Lo más que dijo que puede pagar, sin margen. */
  tope: number | null
  /** Textos de su zona, como los busca la app en la dirección. */
  terminos: string[]
  recamaras: number | null
}

/**
 * Por qué le queda esta propiedad, en una frase para el cliente. Solo dice lo
 * que de verdad cumple; si no cumple nada claro, null (no se inventa).
 */
export function motivoPara(
  p: { titulo: string | null; direccion: string | null; precio: number | null; operacion?: string | null; recamaras?: number | null },
  b: LoQueBusca,
): string | null {
  const partes: string[] = []
  const en = (texto: string | null) => {
    const t = ' ' + normal(texto ?? '')
    return b.terminos.some(z => t.includes(z.startsWith(' ') ? ' ' + normal(z) : normal(z)))
  }
  if (en(p.direccion)) {
    const colonia = ubicar(p.direccion)?.replace(/\s*\(.*$/, '')
    partes.push(colonia ? `está en ${colonia}, por donde buscas` : 'está por donde buscas')
  } else if (en(p.titulo)) partes.push('está por donde buscas')
  const mismaOperacion = !p.operacion || p.operacion === b.operacion
  if (mismaOperacion && b.tope && p.precio && Number(p.precio) <= b.tope) partes.push('entra en tu presupuesto')
  const rec = Number(p.recamaras ?? 0)
  if (b.recamaras && rec >= b.recamaras) {
    partes.push(rec > b.recamaras ? `tiene ${rec} recámaras, más de las que pides`
      : rec === 1 ? 'tiene la recámara que pides' : `tiene las ${rec} recámaras que pides`)
  }
  if (!partes.length) return null
  const frase = partes.length === 1 ? partes[0] : `${partes.slice(0, -1).join(', ')}${partes.length === 2 && partes[0].includes(',') ? ',' : ''} y ${partes[partes.length - 1]}`
  return frase.charAt(0).toUpperCase() + frase.slice(1) + '.'
}

const esQro = (s: Sugerencia) => !s.estado_mx || /quer[eé]taro/i.test(s.estado_mx)

export function elegirParaColeccion(lista: Sugerencia[], o: { recamaras?: number | null; max?: number } = {}): Sugerencia[] {
  const max = o.max ?? 5
  // Para vivir: terrenos y locales solo si los elige el asesor.
  let c = lista.filter(s => s.tipo !== 'terreno' && s.tipo !== 'local' && s.tipo !== 'oficina' && s.tipo !== 'bodega')
  // De otra zona solo si en la suya no hay nada, y siempre en Querétaro.
  const enZona = c.filter(s => s.nivel <= 2)
  c = enZona.length ? enZona : c.filter(esQro)
  // Que no se mezclen estados en el mismo paquete.
  const qro = c.filter(esQro)
  if (qro.length) c = qro
  else if (c.length) c = c.filter(s => s.estado_mx === c[0].estado_mx)
  // La misma casa subida dos veces.
  const vistas = new Set<string>()
  c = c.filter(s => {
    const k = `${s.precio}|${s.m2}|${s.recamaras}|${s.banos}`
    if (vistas.has(k)) return false
    vistas.add(k); return true
  })
  const puntos = (s: Sugerencia) =>
    (s.nivel === 1 ? 4 : 0) +
    (s.imagen_url ? 3 : 0) +
    (o.recamaras ? ((s.recamaras ?? 0) >= o.recamaras ? 5 : -5) : 0) +
    (s.tipo === 'casa' ? 1 : 0)
  // De las que empatan se toman precios repartidos, no cinco casi iguales.
  const grupos = new Map<number, Sugerencia[]>()
  for (const s of c) grupos.set(puntos(s), [...(grupos.get(puntos(s)) ?? []), s])
  const out: Sugerencia[] = []
  for (const p of [...grupos.keys()].sort((a, b) => b - a)) {
    const g = grupos.get(p)!.sort((a, b) => Number(a.precio) - Number(b.precio))
    const faltan = max - out.length
    if (faltan <= 0) break
    if (g.length <= faltan) out.push(...g)
    else if (faltan === 1) out.push(g[Math.floor(g.length / 2)])
    else for (let i = 0; i < faltan; i++) out.push(g[Math.round(i * (g.length - 1) / (faltan - 1))])
  }
  return out.sort((a, b) => a.nivel - b.nivel || Number(a.precio) - Number(b.precio))
}

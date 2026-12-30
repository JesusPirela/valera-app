export type PuntoMapa = { id: string; lat: number; lng: number; precio: number | null; favorito: boolean }
export type PropsMapaColeccion = {
  puntos: PuntoMapa[]; elegidos: string[]; onElegir: (ids: string[]) => void; height?: number
}
export type GrupoMapa = { clave: string; lat: number; lng: number; ids: string[]; etiqueta: string; favorito: boolean }

/** "$2.98 M", "$14,500": corto, para que quepa en el pin. */
export function precioCorto(p: number | null): string {
  if (!p) return 'Consultar'
  if (p >= 1_000_000) return `$${Number((p / 1_000_000).toFixed(2))} M`
  return `$${Math.round(p).toLocaleString('en-US')}`
}

/** Junta las que caen en el mismo punto (casas del mismo desarrollo). */
export function agruparPuntos(puntos: PuntoMapa[]): GrupoMapa[] {
  const g = new Map<string, PuntoMapa[]>()
  for (const p of puntos) {
    const k = `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`
    g.set(k, [...(g.get(k) ?? []), p])
  }
  return [...g].map(([clave, ps]) => ({
    clave, lat: ps[0].lat, lng: ps[0].lng, ids: ps.map(p => p.id),
    etiqueta: ps.length > 1 ? `${ps.length} aquí` : precioCorto(ps[0].precio),
    favorito: ps.some(p => p.favorito),
  }))
}

/**
 * Quita las que están a más de ~150 km del resto: es una ubicación mal puesta y
 * alejaría tanto el mapa que no se distinguiría ninguna.
 */
export function puntosCercanos(puntos: PuntoMapa[]): PuntoMapa[] {
  if (puntos.length < 3) return puntos
  const medio = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]
  const lat = medio(puntos.map(p => p.lat)), lng = medio(puntos.map(p => p.lng))
  return puntos.filter(p => Math.hypot(p.lat - lat, p.lng - lng) < 1.4)
}

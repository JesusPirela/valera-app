// Colonia a partir del pin que trae la ficha importada.
//
// Hay portales (Pax & Co, paxcobienesraices.com) que en texto solo dicen
// "El Marqués, Querétaro" pero traen el pin exacto. Se le pregunta al mapa en
// qué colonia cae y se antepone: "Zákia, El Marqués, Querétaro".
//
// De paso sirve de control: si el pin cae en OTRO municipio del que dice la
// ficha, el pin está mal capturado en el portal (Pax puso una casa de Zibatá
// en Tolimán, a 60 km) y se descarta: mejor que lo ubique quien publica.
//
// Corre en la app y NO en la edge function importar-propiedad porque
// Nominatim y Photon contestan 403 a las IPs de Supabase (medido 8/dic/2026).
// Desde el navegador y el celular sí responden: la app ya busca direcciones así.
//
// Solo toca una dirección vaga (dos partes o menos). Si el mapa falla o tarda,
// la ficha queda exactamente como llegó.

type Geo = { municipio: string; estado: string; colonia: string }

function norm(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()
}

async function getJson(url: string, ms: number): Promise<any | null> {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), ms)
  try {
    const r = await fetch(url, { signal: ctrl.signal })
    return r.ok ? await r.json() : null
  } catch {
    return null
  } finally {
    clearTimeout(t)
  }
}

// Nominatim primero (trae municipio siempre); Photon de respaldo, que lee el
// mismo OpenStreetMap pero no siempre dice el municipio.
async function geoInverso(lat: number, lng: number): Promise<Geo | null> {
  const n = await getJson(
    `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=17&addressdetails=1&accept-language=es`,
    5000)
  const a = n?.address
  if (a) {
    return {
      municipio: String(a.county ?? a.city ?? a.town ?? a.municipality ?? ''),
      estado: String(a.state ?? ''),
      colonia: String(a.suburb ?? a.residential ?? a.neighbourhood ?? a.quarter ?? '').trim(),
    }
  }
  const p = (await getJson(`https://photon.komoot.io/reverse?lat=${lat}&lon=${lng}`, 5000))?.features?.[0]?.properties
  if (!p) return null
  return {
    municipio: String(p.county ?? ''),
    estado: String(p.state ?? ''),
    colonia: String(p.locality ?? p.district ?? '').trim(),
  }
}

/** Devuelve la ficha con la colonia antepuesta, o sin pin si el pin contradice al municipio. */
export async function completarDireccionConPin<T extends { direccion?: string; lat?: number | null; lng?: number | null }>(d: T): Promise<T> {
  if (!d || d.lat == null || d.lng == null) return d
  const direccion = String(d.direccion ?? '').trim()
  const partes = direccion.split(',').map(p => p.trim()).filter(Boolean)
  if (partes.length > 2) return d

  const g = await geoInverso(d.lat, d.lng)
  if (!g) return d

  // ¿El pin contradice el municipio escrito? Solo si la ficha nombra uno: la
  // primera parte de "Municipio, Estado", cuando no es el propio estado.
  const muniFicha = partes.length === 2 ? partes[0] : ''
  if (muniFicha && g.municipio && norm(muniFicha) !== norm(g.estado) &&
      !norm(g.municipio).includes(norm(muniFicha)) && !norm(muniFicha).includes(norm(g.municipio))) {
    return { ...d, lat: null, lng: null }
  }

  if (!g.colonia || norm(direccion).includes(norm(g.colonia))) return d
  const resto = partes.length ? partes.join(', ') : [g.municipio, g.estado].filter(Boolean).join(', ')
  return { ...d, direccion: resto ? `${g.colonia}, ${resto}` : g.colonia }
}

// Lo que no toca la base: leer, limpiar y redactar. Aparte para poder probarlo.

export type Red = 'facebook' | 'instagram'
export type Motivo = 'queja' | 'vender' | 'otro'

const NOMBRE_RED: Record<Red, string> = { facebook: 'Facebook', instagram: 'Instagram' }
const LARGO = { id: 200, pagina: 80, autor: 60, comentario: 1000, enAviso: 200, enlace: 2000 }

// Autor y comentario los escribe cualquiera en internet: se dejan en una línea
// de texto simple, sin caracteres de control, invisibles ni los que voltean el
// sentido del texto, y se recortan sin partir un emoji a la mitad.
export function limpiar(v: unknown, max: number): string | null {
  if (typeof v !== 'string' && typeof v !== 'number') return null
  const t = String(v)
    .replace(/\p{Cs}/gu, '')
    .replace(/[\p{Cc}\u2028\u2029]/gu, ' ')
    .replace(/[\u061C\u200B\u200E\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!t) return null
  const letras = Array.from(t)
  return letras.length <= max ? t : `${letras.slice(0, max - 1).join('').trimEnd()}…`
}

// Solo ligas de Facebook o Instagram. Cualquier otra cosa → null (sin botón).
const HOSTS = ['facebook.com', 'fb.com', 'fb.watch', 'instagram.com']
export function enlaceValido(v: unknown): string | null {
  const s = typeof v === 'string' ? v.trim() : ''
  if (!s || s.length > LARGO.enlace) return null
  try {
    const u = new URL(s)
    if (u.protocol === 'http:') u.protocol = 'https:'
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return null
    if (!HOSTS.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`))) return null
    // Redireccionador de Meta: puede llevar a cualquier sitio.
    if (/^lm?\./.test(u.hostname) || /^\/l\.php/i.test(u.pathname)) return null
    return u.href
  } catch { return null }
}

const palabra = (v: unknown) => String(v ?? '').toLowerCase().replace(/[^a-z]/g, '')

// JSON o formulario. Los ID de Meta no caben en un número de JavaScript: si
// llegan sin comillas se redondearían y dos comentarios parecerían el mismo.
export function leerCuerpo(raw: string): Record<string, unknown> | null {
  if (!raw.trim().startsWith('{')) return Object.fromEntries(new URLSearchParams(raw))
  try { return JSON.parse(raw.replace(/("comentario_id"\s*:\s*)(\d+)/, '$1"$2"')) } catch { return null }
}

export function preparar(b: Record<string, unknown>) {
  const redTxt = palabra(b.red)
  const red: Red | null = redTxt === 'facebook' || redTxt === 'instagram' ? redTxt : null
  const comentarioId = limpiar(b.comentario_id, LARGO.id)
  if (!red || !comentarioId) {
    return { error: `Faltan o no son válidos: ${[!comentarioId && 'comentario_id', !red && 'red (facebook | instagram)'].filter(Boolean).join(', ')}` }
  }
  const m = palabra(b.motivo)
  const motivo: Motivo = m === 'queja' || m === 'vender' ? m : 'otro'
  const pagina = limpiar(b.pagina, LARGO.pagina)
  const autor = limpiar(b.autor, LARGO.autor)
  const comentario = limpiar(b.comentario, LARGO.comentario)
  const enlace = enlaceValido(b.enlace)

  const titulo = motivo === 'vender' ? '🏠 Alguien quiere vender o rentar su casa'
    : motivo === 'queja' ? `⚠️ Queja en ${NOMBRE_RED[red]}`
    : `💬 Comentario en ${NOMBRE_RED[red]}`
  // El título de "vender" no dice la red, así que va en el texto.
  const origen = [motivo === 'vender' && NOMBRE_RED[red], pagina].filter(Boolean).join(' · ')
  const dicho = `${autor ?? 'Alguien'}: ${comentario ? `«${limpiar(comentario, LARGO.enAviso)}»` : '(comentario sin texto)'}`
  const mensaje = [origen, dicho].filter(Boolean).join(' · ')

  return { red, comentarioId, motivo, pagina, autor, comentario, enlace, titulo, mensaje }
}

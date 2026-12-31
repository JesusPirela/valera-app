// Límite de peticiones y validación básica para los servicios públicos.
// El conteo vive en la tabla limite_peticiones (función fn_limite_peticiones),
// porque cada llamada puede caer en una instancia distinta del servidor.

// deno-lint-ignore no-explicit-any
type DB = any

/** IP de quien llama (primera de x-forwarded-for). */
export function ipDe(req: Request): string {
  const xf = req.headers.get('x-forwarded-for') ?? req.headers.get('cf-connecting-ip') ?? req.headers.get('x-real-ip') ?? ''
  return xf.split(',')[0].trim() || 'desconocida'
}

/** true si todavía puede; false si ya pasó de `max` en `segundos`. Si la BD falla, deja pasar. */
export async function dentroDelLimite(db: DB, clave: string, max: number, segundos: number): Promise<boolean> {
  try {
    const { data, error } = await db.rpc('fn_limite_peticiones', { p_clave: clave, p_max: max, p_segundos: segundos })
    if (error) { console.error('[limite]', error.message); return true }
    return data !== false
  } catch (e) {
    console.error('[limite]', e)
    return true
  }
}

/** Texto recortado y limitado a `max` caracteres (sin caracteres de control). */
export function texto(v: unknown, max: number): string {
  // deno-lint-ignore no-control-regex
  return String(v ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, max)
}

/** Teléfono con 10 a 13 dígitos (acepta +, espacios, guiones y paréntesis). */
export function telefonoValido(t: string): boolean {
  if (!/^[\d\s+()-]{10,20}$/.test(t)) return false
  const d = t.replace(/\D/g, '')
  return d.length >= 10 && d.length <= 13
}

export function emailValido(e: string): boolean {
  return e.length <= 120 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e)
}

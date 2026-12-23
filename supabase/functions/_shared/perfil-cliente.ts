// Normalizadores del perfil de un cliente que manda Make (zonas, presupuesto,
// forma de pago…). Los usa notificar-lead-messenger.
//
// Son los mismos de aviso-chatbot (que conserva su copia para no tocar una
// función que ya está en producción). Si cambias uno, cambia el otro.


// Mismo algoritmo que lib/telefono.ts: 521 + 10 dígitos → 52 + 10.
export function normalizarTelefono(tel: string): string {
  let phone = tel.replace(/\D/g, '')
  if (phone.startsWith('5252')) phone = phone.slice(2)
  if (phone.startsWith('521') && phone.length === 13) phone = '52' + phone.slice(3)
  if (phone.length === 10) phone = '52' + phone
  return phone
}

export const sinAcentos = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()

export function texto(v: unknown): string | null {
  if (v == null) return null
  const s = String(v).trim()
  if (!s || /^(null|undefined|n\/a|na|no lo dijo|desconocido|-)$/i.test(s)) return null
  return s
}

export function lista(v: unknown): string[] {
  const crudo = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/,|;|\n|\s+y\s+/i) : []
  const out: string[] = []
  for (const x of crudo) {
    const t = texto(x)
    if (t && !out.some((o) => sinAcentos(o) === sinAcentos(t))) out.push(t)
  }
  return out
}

export const unir = (...ls: string[][]) => lista(ls.flat())

// "VR 6", "vr-006", "https://…/ficha/VR-006?t=…" → "VR-006"
export function codigosVR(v: unknown): string[] {
  const out: string[] = []
  for (const x of Array.isArray(v) ? v : [v]) {
    for (const m of String(x ?? '').matchAll(/\bVR[-\s]?(\d{1,6})\b/gi)) {
      const c = `VR-${m[1].padStart(3, '0')}`
      if (!out.includes(c)) out.push(c)
    }
  }
  return out
}

// 2500000 · "2,500,000" · "$2.5 millones" · "800 mil" · "2.5M" · "15k"
export function numero(v: unknown): number | null {
  if (v == null || v === '') return null
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? v : null
  const s = sinAcentos(String(v))
  const m = s.match(/(\d[\d,.]*)\s*(millones|millon|mdp|m\b|mil\b|k\b)?/)
  if (!m) return null
  let base = m[1]
  const mult = m[2]
  if (mult) base = base.replace(/,/g, '.')            // "2,5 millones"
  else base = base.replace(/[,.](?=\d{3}(\D|$))/g, '') // separadores de miles
  const n = parseFloat(base)
  if (!Number.isFinite(n) || n <= 0) return null
  if (mult && mult.startsWith('m') && mult !== 'mil') return Math.round(n * 1_000_000)
  if (mult === 'mil' || mult === 'k') return Math.round(n * 1_000)
  return Math.round(n)
}

// "2 a 3 millones", "entre 800 mil y 1.2 millones", "hasta 2 millones"
export function rango(s: string | null): { min: number | null; max: number | null } {
  if (!s) return { min: null, max: null }
  const t = sinAcentos(s)
  const partes = t.split(/\s+(?:a|y|-|hasta)\s+|-/).map((p) => p.trim()).filter(Boolean)
  if (partes.length >= 2) {
    // "2 a 3 millones": la unidad va solo al final
    const unidad = partes[partes.length - 1].match(/(millones|millon|mdp|mil)\b/)?.[1] ?? ''
    const a = numero(/[a-z]/.test(partes[0].replace(/^(entre|de)\s+/, '')) ? partes[0] : `${partes[0]} ${unidad}`)
    const b = numero(partes[partes.length - 1])
    if (a && b) return { min: Math.min(a, b), max: Math.max(a, b) }
  }
  const n = numero(t)
  if (/desde|minimo|mas de/.test(t)) return { min: n, max: null }
  return { min: null, max: n }
}

export function operacion(v: unknown): 'compra' | 'renta' | null {
  const t = texto(v)
  if (!t) return null
  const s = sinAcentos(t)
  if (/rent|arrend/.test(s)) return 'renta'
  if (/compr|venta|vend/.test(s)) return 'compra'
  return null
}

export function formaPago(v: unknown): 'contado' | 'infonavit' | 'fovissste' | 'bancario' | 'otro' | null {
  const t = texto(v)
  if (!t) return null
  const s = sinAcentos(t)
  if (/infonavit/.test(s)) return 'infonavit'
  if (/fovis/.test(s)) return 'fovissste'
  if (/contado|efectivo|recursos propios/.test(s)) return 'contado'
  if (/banc|hipotec/.test(s)) return 'bancario'
  return 'otro'
}

export function entero(v: unknown): number | null {
  const m = String(v ?? '').match(/\d+/)
  if (!m) return null
  const n = parseInt(m[0], 10)
  return n > 0 && n < 50 ? n : null
}

export function motivo(v: unknown): 'visita' | 'llamada' | 'asesor' | null {
  const s = sinAcentos(String(v ?? ''))
  if (/visit|ver la|conocer/.test(s)) return 'visita'
  if (/llam/.test(s)) return 'llamada'
  if (/asesor|persona|humano|agente/.test(s)) return 'asesor'
  return null
}


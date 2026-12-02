/**
 * Lee un precio escrito a mano: "3000000", "3,000,000", "$3,000,000.50",
 * "3.000.000". parseFloat se detiene en la primera coma: "3,000,000" daba 3.
 * Devuelve null si está vacío y NaN si no es un número.
 */
export function leerPrecio(texto: string | null | undefined): number | null {
  let s = String(texto ?? '').replace(/[\s$]|mxn|pesos/gi, '')
  if (!s) return null
  if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '')
  s = s.replace(/,/g, '')
  return /^\d+(\.\d+)?$/.test(s) ? parseFloat(s) : NaN
}

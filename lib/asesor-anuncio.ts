import { supabase } from './supabase'

const norm = (s: string) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim()

const ultimos10 = (s: string) => s.replace(/\D/g, '').slice(-10)

/**
 * Busca, entre los asesores dados de alta en la app, al que publica el
 * anuncio cuyo código se recibió (EasyBroker por la extensión, o pegado).
 *
 * Manda el TELÉFONO: si un número del anuncio coincide (últimos 10 dígitos)
 * con el de un asesor, es él. El nombre completo solo desempata o sirve
 * cuando no hay teléfono. Si quedan dos o más candidatos no se elige ninguno:
 * es mejor dejarlo vacío que poner al asesor equivocado.
 */
export async function asesorDelAnuncio(html: string): Promise<{ id: string; nombre: string } | null> {
  const { data } = await supabase.from('asesores').select('id, nombre, telefono')
  const asesores = (data ?? []) as { id: string; nombre: string | null; telefono: string | null }[]
  if (!asesores.length) return null

  const telefonos = new Set<string>()
  for (const m of html.matchAll(/\+?\d[\d\s().-]{8,18}\d/g)) {
    const t = ultimos10(m[0])
    if (t.length === 10) telefonos.add(t)
  }
  const texto = ' ' + norm(
    html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&'),
  ).replace(/[^A-Z0-9Ñ]+/g, ' ') + ' '

  const porTelefono = asesores.filter(a => {
    const t = ultimos10(a.telefono ?? '')
    return t.length === 10 && telefonos.has(t)
  })
  const porNombre = asesores.filter(a => {
    const n = norm(a.nombre ?? '').replace(/[^A-Z0-9Ñ]+/g, ' ').trim()
    // Nombre y apellido como mínimo: "ANA" sola sale en cualquier texto.
    return n.includes(' ') && n.length >= 6 && texto.includes(` ${n} `)
  })

  // "JOSE PEREZ" también aparece dentro de "JOSE PEREZ RUIZ": gana el completo.
  const n = (a: typeof asesores[number]) => norm(a.nombre ?? '').replace(/[^A-Z0-9Ñ]+/g, ' ').trim()
  const nombreMasLargo = porNombre.filter(a => !porNombre.some(b => b !== a && n(b) !== n(a) && n(b).includes(n(a))))
  porNombre.splice(0, porNombre.length, ...nombreMasLargo)

  let elegido: typeof asesores = []
  if (porTelefono.length === 1) elegido = porTelefono
  else if (porTelefono.length > 1) elegido = porTelefono.filter(a => porNombre.includes(a))
  else elegido = porNombre
  if (elegido.length !== 1) return null
  return { id: elegido[0].id, nombre: elegido[0].nombre ?? '' }
}

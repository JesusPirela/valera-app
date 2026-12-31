// El WhatsApp del asesor: a él le escriben los clientes desde sus links
// ("Quiero visitarla", "Contactar al asesor"). Sin él, esos botones no abren nada.
import { supabase } from './supabase'
import { getUsuarioActual } from './sesion'

/** Lo que escribió la persona → sus 10 dígitos, o null si no es un número de México. */
export function telefonoMx(texto: string | null | undefined): string | null {
  let d = String(texto ?? '').replace(/\D/g, '')
  if (d.length === 13 && d.startsWith('521')) d = d.slice(3)
  else if (d.length === 12 && d.startsWith('52')) d = d.slice(2)
  return d.length === 10 && !/^0|^(\d)\1+$/.test(d) ? d : null
}

/** false solo si se confirmó que falta: sin red no se detiene a nadie. */
export async function tengoTelefono(): Promise<boolean> {
  try {
    const { data: { user } } = await getUsuarioActual()
    if (!user) return true
    const { data, error } = await supabase.from('profiles').select('telefono').eq('id', user.id).maybeSingle()
    if (error || !data) return true
    return String(data.telefono ?? '').replace(/\D/g, '').length >= 10
  } catch { return true }
}

export async function guardarTelefono(diez: string): Promise<boolean> {
  try {
    const { data: { user } } = await getUsuarioActual()
    if (!user) return false
    const { data, error } = await supabase.from('profiles').update({ telefono: diez }).eq('id', user.id).select('id')
    return !error && !!data?.length
  } catch { return false }
}

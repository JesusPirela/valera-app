// Novedades de la app ("notas del parche"): ver supabase/migrations/20261211b_novedades_app.sql.
//
// NovedadesPopup enseña las que no has visto al entrar; Valera IA → 📰 Novedades
// enseña todas.
import { supabase } from './supabase'

export type Novedad = {
  id: number
  fecha: string
  titulo: string
  resumen: string | null
  puntos: string[]
}

/** Las que esta persona aún no ha visto (más nueva primero). */
export async function novedadesPendientes(): Promise<Novedad[]> {
  const { data, error } = await supabase.rpc('mis_novedades_pendientes')
  if (error) throw error
  return (data ?? []) as Novedad[]
}

/** Todas las publicadas que le tocan a su rol, más nueva primero. */
export async function todasLasNovedades(limite = 30): Promise<Novedad[]> {
  const { data, error } = await supabase.from('novedades_app')
    .select('id, fecha, titulo, resumen, puntos')
    .eq('publicada', true)
    .order('id', { ascending: false }).limit(limite)
  if (error) throw error
  return (data ?? []) as Novedad[]
}

/** "Entendido": ya vio hasta esta. */
export async function marcarNovedadesVistas(hastaId: number): Promise<void> {
  const { error } = await supabase.rpc('marcar_novedades_vistas', { p_hasta: hastaId })
  if (error) throw error
}

export function fechaNovedad(fecha: string): string {
  // "2026-12-11" es una fecha sin hora: se arma a mediodía para que la zona
  // horaria no la recorra al día anterior.
  const d = new Date(`${fecha}T12:00:00`)
  return isNaN(d.getTime()) ? fecha : d.toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' })
}

// Lo que comparten los flujos de Valeria que registran clientes (registrar a
// alguien desde el chat y agendarle cita a un cliente nuevo).
import { supabase } from './supabase'
import { registrarAccion } from './gamification'
import { parchearListasClientes } from './queryClient'
import { extraerTelefono } from './valeria-acciones'
import { esAliado } from './permisos'

/** Teléfono a 10 dígitos (quita el 52 / 521 de México). */
export function telDe(texto: string): string | null {
  const d = extraerTelefono(texto) ?? (texto.replace(/\D/g, '').length >= 10 ? texto.replace(/\D/g, '') : null)
  if (!d) return null
  const diez = d.length > 10 ? d.slice(-10) : d
  return diez.length === 10 ? diez : null
}

/** Un cliente PROPIO (no borrado) con ese teléfono, si ya existe. */
export async function clientePorTelefono(tel10: string) {
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null
  const { data } = await supabase.from('clientes').select('id, nombre, telefono')
    .eq('responsable_id', user.id).is('eliminado_at', null)
    .ilike('telefono', `%${tel10.slice(-4)}%`).limit(30)
  return ((data ?? []) as { id: string; nombre: string | null; telefono: string | null }[])
    .find(c => (c.telefono ?? '').replace(/\D/g, '').slice(-10) === tel10) ?? null
}

/**
 * Guarda un cliente nuevo igual que el formulario de "Nuevo cliente": nota en
 * su historial, aviso a los admins (salvo cuentas aliadas) y puntos.
 */
export async function insertarCliente(payload: Record<string, unknown>, userId: string, nota: string): Promise<string> {
  const fila = { fuente_lead: 'otro', estado: 'por_perfilar', ...payload, responsable_id: userId }
  const { data, error } = await supabase.from('clientes')
    .insert(fila)
    .select('id').single()
  if (error || !data) throw new Error(error?.message ?? 'no se pudo registrar al cliente')
  await supabase.from('interacciones').insert({ cliente_id: data.id, user_id: userId, tipo: 'nota', descripcion: nota })
  const { data: perfil } = await supabase.from('profiles').select('nombre, role').eq('id', userId).maybeSingle()
  if (!esAliado(perfil?.role)) {
    await supabase.rpc('notificar_admins_nuevo_cliente', {
      p_cliente_nombre: String(payload.nombre ?? '').trim(),
      p_cliente_id: data.id,
      p_prospectador_nombre: perfil?.nombre ?? 'Un prospectador',
    })
    registrarAccion(userId, 'agregar_cliente').catch(() => {})
  }
  const ahora = new Date().toISOString()
  parchearListasClientes(lista => [{ ...fila, id: data.id, created_at: ahora, updated_at: ahora }, ...lista])
  return data.id
}

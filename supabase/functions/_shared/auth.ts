// ¿Quién llama? Para las edge functions que NO deben quedar abiertas.
//
// Auditoría del 9/dic/2026: valera-ai respondía sin sesión (datos internos +
// IA pagada) y get-tabla-equipo entregaba la tabla de precios. La puerta de
// Supabase (verify_jwt) no basta: la llave pública de la web la cruza.
//
// Devuelve el usuario y su rol, o null. La llave de servicio (crones, otras
// funciones) cuenta como "servidor".

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

export type Llamante = { id: string | null; role: string; servidor: boolean }

export async function quienLlama(req: Request): Promise<Llamante | null> {
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '').trim()
  if (!token) return null
  const url = Deno.env.get('SUPABASE_URL')!
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  if (token === service) return { id: null, role: 'servidor', servidor: true }

  const db = createClient(url, service)
  const { data: { user }, error } = await db.auth.getUser(token)
  if (error || !user) return null
  const { data } = await db.from('profiles').select('role, activo').eq('id', user.id).maybeSingle()
  if (!data || data.activo === false) return null
  return { id: user.id, role: String(data.role ?? ''), servidor: false }
}

export function noAutorizado(cors: Record<string, string>, status = 401): Response {
  return new Response(JSON.stringify({ error: 'No autorizado' }), {
    status, headers: { ...cors, 'Content-Type': 'application/json' },
  })
}

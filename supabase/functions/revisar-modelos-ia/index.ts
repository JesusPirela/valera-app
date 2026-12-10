// Revisión semanal de la IA: ¿siguen vivos los modelos gratis?
//
// Los modelos gratuitos desaparecen sin avisar (octubre 2026: murieron los 3 de
// OpenRouter y 3 de 4 de Gemini; 10/dic: Groq ya no tenía llama-3.3-70b). El
// síntoma era "la IA no responde" y nos enterábamos por un asesor. Ahora cada
// lunes se prueba cada modelo de la fila (_shared/ia.ts) con una pregunta
// mínima y, si alguno falló, se avisa a los admins con cuál y por qué.
//
// Cron semanal (secreto x-sync-secret) o a mano por un admin. { "avisar": false }
// solo devuelve el resultado.

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { quienLlama } from '../_shared/auth.ts'
import { proveedores, llamarProveedor } from '../_shared/ia.ts'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-sync-secret',
  'Content-Type': 'application/json',
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  let ok = req.headers.get('x-sync-secret') === Deno.env.get('SYNC_SECRET')
  if (!ok) { const q = await quienLlama(req); ok = !!q && (q.servidor || q.role === 'admin') }
  if (!ok) return new Response(JSON.stringify({ error: 'No autorizado' }), { status: 401, headers: CORS })

  const body = await req.json().catch(() => ({}))
  const resultados: { proveedor: string; modelo: string; ok: boolean; ms: number; error?: string }[] = []
  for (const p of proveedores()) {
    const t0 = Date.now()
    const r = await llamarProveedor(p, [{ role: 'user', content: 'Responde solo: OK' }], { maxTokens: 20, timeoutMs: 25_000 })
    resultados.push({ proveedor: p.nombre, modelo: p.modelo, ok: r.ok, ms: Date.now() - t0, ...(r.ok ? {} : { error: r.err }) })
  }

  // Modelos que Groq ofrece hoy (para reemplazar los que mueran).
  let groqDisponibles: string[] = []
  const groq = Deno.env.get('GROQ_API_KEY')
  if (groq) {
    try {
      const r = await fetch('https://api.groq.com/openai/v1/models', { headers: { Authorization: `Bearer ${groq}` } })
      const j = await r.json()
      groqDisponibles = (j?.data ?? []).map((m: any) => m.id).sort()
    } catch { /* sin lista */ }
  }

  const fallidos = resultados.filter(r => !r.ok)
  if (fallidos.length && body?.avisar !== false) {
    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
    const { data: admins } = await db.from('profiles').select('id').eq('role', 'admin')
    const vivos = resultados.length - fallidos.length
    const lista = fallidos.map(f => `${f.proveedor}/${f.modelo}`).join(', ')
    if (admins?.length) {
      await db.from('notificaciones').insert(admins.map((a: any) => ({
        user_id: a.id, tipo: 'sistema', leida: false, push_enviado: false,
        titulo: vivos === 0 ? '🚨 La IA de Valera no tiene modelos funcionando' : `⚠️ ${fallidos.length} modelo(s) de IA dejaron de funcionar`,
        mensaje: `Siguen funcionando ${vivos} de ${resultados.length}. Fallaron: ${lista}. ` +
          (vivos === 0 ? 'Valera IA y las descripciones no van a responder hasta reemplazarlos.' : 'La IA sigue respondiendo con los demás, pero conviene reemplazarlos.'),
      })))
    }
  }

  return new Response(JSON.stringify({ resultados, groq_disponibles: groqDisponibles }), { headers: CORS })
})

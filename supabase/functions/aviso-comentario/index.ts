// aviso-comentario — Make avisa a los admin de un comentario en Facebook o
// Instagram: notificación en la app + push, con botón para abrirlo.
//
// POST (JSON o formulario), header x-make-secret (el mismo de las otras
// funciones de Make). Se despliega CON verify_jwt, igual que
// notificar-lead-messenger: Make manda además Authorization: Bearer <anon key>.
//
//   comentario_id  obligatorio; el mismo comentario no se avisa dos veces
//   red            obligatorio: "facebook" | "instagram"
//   motivo         "queja" | "vender" | "otro" (vacío o desconocido = "otro")
//   pagina, autor, comentario   opcionales
//   enlace         opcional: si falta o no es de Facebook/Instagram, el aviso
//                  sale igual, sin botón, y se responde sin_enlace: true
//
// Respuesta: { ok, duplicado, notificados, motivo, sin_enlace, error }
//   200 ok · 400 datos · 401 secreto · 500 no se guardó nada (Make puede reintentar)

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { leerCuerpo, preparar } from './comentario.ts'

function responder(status: number, r: { duplicado?: boolean; notificados?: number; motivo?: string; sin_enlace?: boolean; error?: string }) {
  return new Response(JSON.stringify({
    ok: status === 200, duplicado: r.duplicado ?? false, notificados: r.notificados ?? 0,
    motivo: r.motivo ?? null, sin_enlace: r.sin_enlace ?? null, error: r.error ?? null,
  }), { status, headers: { 'Content-Type': 'application/json' } })
}

serve(async (req) => {
  try {
    const secret = req.headers.get('x-make-secret')
    if (!secret || secret !== Deno.env.get('MAKE_WEBHOOK_SECRET')) return responder(401, { error: 'No autorizado' })
    if (req.method !== 'POST') return responder(400, { error: 'Usa POST' })

    const cuerpo = leerCuerpo(await req.text())
    if (!cuerpo) return responder(400, { error: 'El JSON no es válido (¿comillas o saltos de línea sin escapar en el comentario?)' })
    const d = preparar(cuerpo)
    if ('error' in d) return responder(400, { error: d.error })

    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
    const { data: notificados, error } = await db.rpc('registrar_aviso_comentario', {
      p_red: d.red, p_comentario_id: d.comentarioId, p_motivo: d.motivo, p_pagina: d.pagina, p_autor: d.autor,
      p_comentario: d.comentario, p_enlace: d.enlace, p_titulo: d.titulo, p_mensaje: d.mensaje,
    })
    if (error) throw new Error(error.message)

    const resultado = { motivo: d.motivo, sin_enlace: !d.enlace }
    if (notificados == null) return responder(200, { ...resultado, duplicado: true })

    // Que el push salga ya. Si falla, el cron de cada minuto lo manda.
    await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/procesar-pushes`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')}` },
      signal: AbortSignal.timeout(8000),
    }).then((r) => r.body?.cancel()).catch((e) => console.error('[aviso-comentario] procesar-pushes:', e))

    return responder(200, { ...resultado, notificados })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error('[aviso-comentario]', msg)
    return responder(500, { error: msg })
  }
})

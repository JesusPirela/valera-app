// Página pública de un reel compartido (/reel/<token>), sin cuenta.
//
// POST { token } → { titulo, descripcion, video, portada, contacto? } o
//                  { pausado: true } si el tope mensual de reels ya se alcanzó.
// La URL del video es temporal (2 h): el archivo nunca queda expuesto.
// El contacto solo va si quien compartió eligió "con mis datos" y su cuenta
// sigue activa (si ya no está en la empresa, el enlace queda sin contacto).
// Se despliega con --no-verify-jwt: la abre cualquiera con el enlace.

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Content-Type': 'application/json',
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  const responder = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: CORS })
  try {
    const { token } = await req.json().catch(() => ({}))
    if (typeof token !== 'string' || !/^[A-Za-z0-9]{6,20}$/.test(token)) return responder({ error: 'Enlace inválido' }, 400)

    const URL_SB = Deno.env.get('SUPABASE_URL')!
    const db = createClient(URL_SB, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
    const { data: c } = await db.from('vu_reels_compartidos')
      .select('token, user_id, con_contacto, vistas, reel:vu_reels(id, titulo, descripcion, archivo, portada, publicado, compartible)')
      .eq('token', token).maybeSingle()
    const reel: any = (c as any)?.reel
    if (!c || !reel || !reel.publicado || !reel.compartible) return responder({ error: 'Este video ya no está disponible.' }, 404)

    const portada = reel.portada ? db.storage.from('vu-reels-portadas').getPublicUrl(reel.portada).data.publicUrl : null

    // Contacto de quien compartió (solo si lo eligió y sigue activo).
    let contacto: { nombre: string; telefono: string | null; foto: string | null } | null = null
    if (c.con_contacto && c.user_id) {
      const { data: p } = await db.from('profiles').select('nombre, telefono, avatar_url, activo').eq('id', c.user_id).maybeSingle()
      if (p && p.activo !== false && p.nombre) contacto = { nombre: p.nombre, telefono: p.telefono ?? null, foto: p.avatar_url ?? null }
    }

    // Tope mensual: los clientes también gastan tráfico.
    const { data: cupo } = await db.rpc('reels_estado')
    if (cupo && (cupo as any).ver === false) {
      return responder({ pausado: true, titulo: reel.titulo, portada, contacto })
    }

    const { data: firmada, error } = await db.storage.from('vu-reels').createSignedUrl(reel.archivo, 7200)
    if (error || !firmada) throw new Error(error?.message ?? 'No se pudo preparar el video')

    // Conteo de vistas y, si el enlace es de un cliente del CRM, aviso al
    // asesor + nota en el historial (máx. uno cada 6 h; ver reel_registrar_vista).
    const { error: errVista } = await db.rpc('reel_registrar_vista', { p_token: token })
    if (errVista) {
      console.error('[reel-publico] vista', errVista.message)
      await db.from('vu_reels_compartidos').update({ vistas: (c.vistas ?? 0) + 1, ultima_vista: new Date().toISOString() })
        .eq('token', token)
    }

    return responder({ titulo: reel.titulo, descripcion: reel.descripcion, video: firmada.signedUrl, portada, contacto })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    console.error('[reel-publico]', msg)
    return responder({ error: 'No se pudo cargar el video. Intenta más tarde.' }, 500)
  }
})

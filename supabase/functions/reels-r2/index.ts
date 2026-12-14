// Reels de Valera University ↔ Cloudflare R2.
//
// Los videos viven en R2 (bucket privado): no cobra por reproducciones ni
// descargas, que es lo que se dispara con videos. Las llaves de R2 SOLO están
// aquí (secretos de Supabase); la app recibe URLs firmadas que caducan.
//
// Acciones (POST { accion, ... }):
//   subir      (admin)   { tipo, peso }           → { key, url }  URL para PUT directo a R2 (30 min)
//   registrar  (admin)   { key, titulo, descripcion } → confirma que el archivo existe en R2 y crea la ficha
//   urls       (equipo)  { ids: string[] }        → { [id]: { ver, descargar } } (6 h)
//   borrar     (admin)   { id }                   → borra archivo y ficha
//
// Secretos: R2_ACCOUNT_ID (o CF_ACCOUNT_ID), R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET.

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { AwsClient } from 'https://esm.sh/aws4fetch@1.0.20'
import { quienLlama, noAutorizado } from '../_shared/auth.ts'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Content-Type': 'application/json',
}
const PESO_MAX = 100 * 1024 * 1024   // 100 MB: un reel de 1-2 min en 720p pesa 10-30 MB
const EXT: Record<string, string> = { 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm', 'video/x-m4v': 'm4v' }

function r2() {
  const cuenta = Deno.env.get('R2_ACCOUNT_ID') ?? Deno.env.get('CF_ACCOUNT_ID')
  const id = Deno.env.get('R2_ACCESS_KEY_ID'), secreto = Deno.env.get('R2_SECRET_ACCESS_KEY'), bucket = Deno.env.get('R2_BUCKET')
  if (!cuenta || !id || !secreto || !bucket) throw new Error('Los reels todavía no están conectados a Cloudflare R2.')
  const aws = new AwsClient({ accessKeyId: id, secretAccessKey: secreto, service: 's3', region: 'auto' })
  const urlDe = (key: string) => new URL(`https://${cuenta}.r2.cloudflarestorage.com/${bucket}/${key.split('/').map(encodeURIComponent).join('/')}`)
  return { aws, urlDe }
}

async function firmar(metodo: string, url: URL, segundos: number): Promise<string> {
  const { aws } = r2()
  url.searchParams.set('X-Amz-Expires', String(segundos))
  const req = await aws.sign(new Request(url, { method: metodo }), { aws: { signQuery: true } })
  return req.url
}

const nombreArchivo = (titulo: string) =>
  (titulo.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 60) || 'reel') + '.mp4'

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  const responder = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: CORS })

  const q = await quienLlama(req)
  if (!q || q.servidor || !q.id) return noAutorizado(CORS)
  if (q.role === 'aliado_admin' || q.role === 'aliado_agente') return noAutorizado(CORS, 403)
  const esAdmin = q.role === 'admin'

  const URL_SB = Deno.env.get('SUPABASE_URL')!
  const svc = createClient(URL_SB, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  // Para leer fichas se usa la sesión de la persona: la base decide qué puede ver.
  const db = createClient(URL_SB, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization')! } },
    auth: { persistSession: false },
  })

  try {
    const body = await req.json()
    const accion = String(body.accion ?? '')

    if (accion === 'subir') {
      if (!esAdmin) return noAutorizado(CORS, 403)
      const tipo = String(body.tipo ?? '').toLowerCase()
      const peso = Number(body.peso ?? 0)
      if (!EXT[tipo]) return responder({ error: 'Solo se aceptan videos MP4, MOV o WEBM.' })
      if (peso > PESO_MAX) return responder({ error: `El video pesa ${(peso / 1048576).toFixed(0)} MB; el máximo es 100 MB. Expórtalo en 720p.` })
      const key = `reels/${crypto.randomUUID()}.${EXT[tipo]}`
      const url = await firmar('PUT', r2().urlDe(key), 1800)
      return responder({ key, url })
    }

    if (accion === 'registrar') {
      if (!esAdmin) return noAutorizado(CORS, 403)
      const key = String(body.key ?? '')
      const titulo = String(body.titulo ?? '').trim().slice(0, 120)
      const descripcion = String(body.descripcion ?? '').trim().slice(0, 600) || null
      if (!/^reels\/[0-9a-f-]{36}\.(mp4|mov|webm|m4v)$/.test(key)) return responder({ error: 'Archivo inválido.' })
      if (!titulo) return responder({ error: 'Ponle un título al reel.' })
      // Confirmar que el archivo sí llegó a R2 (y su peso real).
      const { aws, urlDe } = r2()
      const head = await aws.fetch(urlDe(key), { method: 'HEAD' })
      if (!head.ok) return responder({ error: 'El video no terminó de subir. Intenta otra vez.' })
      const peso = Number(head.headers.get('content-length') ?? 0)
      if (peso > PESO_MAX) {
        await aws.fetch(urlDe(key), { method: 'DELETE' })
        return responder({ error: 'El video pesa más de 100 MB.' })
      }
      const { data, error } = await svc.from('vu_reels')
        .insert({ titulo, descripcion, r2_key: key, peso_bytes: peso, created_by: q.id })
        .select('id').single()
      if (error) throw new Error(error.message)
      return responder({ id: data.id })
    }

    if (accion === 'urls') {
      const ids = (Array.isArray(body.ids) ? body.ids : []).map(String).filter((x: string) => /^[0-9a-f-]{36}$/.test(x)).slice(0, 30)
      if (!ids.length) return responder({ urls: {} })
      const { data, error } = await db.from('vu_reels').select('id, titulo, r2_key').in('id', ids)
      if (error) throw new Error(error.message)
      const { urlDe } = r2()
      const urls: Record<string, { ver: string; descargar: string }> = {}
      for (const r of (data ?? []) as any[]) {
        const ver = await firmar('GET', urlDe(r.r2_key), 21600)
        const d = urlDe(r.r2_key)
        d.searchParams.set('response-content-disposition', `attachment; filename="${nombreArchivo(r.titulo)}"`)
        urls[r.id] = { ver, descargar: await firmar('GET', d, 21600) }
      }
      return responder({ urls })
    }

    if (accion === 'borrar') {
      if (!esAdmin) return noAutorizado(CORS, 403)
      const id = String(body.id ?? '')
      const { data } = await svc.from('vu_reels').select('r2_key').eq('id', id).maybeSingle()
      if (!data) return responder({ error: 'Ese reel ya no existe.' })
      const { aws, urlDe } = r2()
      const del = await aws.fetch(urlDe(data.r2_key), { method: 'DELETE' })
      if (!del.ok && del.status !== 404) return responder({ error: `No se pudo borrar el archivo (${del.status}).` })
      const { error } = await svc.from('vu_reels').delete().eq('id', id)
      if (error) throw new Error(error.message)
      return responder({ ok: true })
    }

    return responder({ error: 'Acción desconocida.' }, 400)
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    console.error('[reels-r2]', msg)
    return responder({ error: msg })
  }
})

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { quienLlama, noAutorizado } from '../_shared/auth.ts'

// Nunca descargar de la red interna (localhost, IPs privadas, metadatos de la nube).
function hostPrivado(u: URL): boolean {
  const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal') || h === '::1' || h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80')) return true
  const m = h.match(/^(\d+)\.(\d+)\.\d+\.\d+$/)
  if (!m) return false
  const a = +m[1], b = +m[2]
  return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)
}

// Proxy de imágenes: descarga una imagen del lado del SERVIDOR y la devuelve con
// cabeceras CORS. Sirve para censurar/recortar fotos que vienen de portales
// externos (inmuebles24, EasyBroker CDN…), cuyo `fetch` desde el navegador se
// bloquea por CORS. Solo devuelve contenido de tipo imagen (evita usarlo como
// proxy abierto genérico).
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (!(await quienLlama(req))) return noAutorizado(CORS)
  try {
    const url = new URL(req.url).searchParams.get('url')
    if (!url || !/^https?:\/\//i.test(url) || hostPrivado(new URL(url))) {
      return new Response('URL inválida', { status: 400, headers: CORS })
    }
    // Sigue hasta 3 redirecciones a mano, revisando que ninguna lleve a la red interna.
    let actual = new URL(url)
    let r = await fetch(actual, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; ValeraApp/1.0)' }, redirect: 'manual' })
    for (let i = 0; i < 3 && r.status >= 300 && r.status < 400 && r.headers.get('location'); i++) {
      actual = new URL(r.headers.get('location')!, actual)
      if (!/^https?:$/.test(actual.protocol) || hostPrivado(actual)) return new Response('URL inválida', { status: 400, headers: CORS })
      r = await fetch(actual, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; ValeraApp/1.0)' }, redirect: 'manual' })
    }
    if (!r.ok) return new Response('No se pudo descargar', { status: 502, headers: CORS })
    const ct = r.headers.get('content-type') ?? ''
    if (!ct.startsWith('image/')) {
      return new Response('El recurso no es una imagen', { status: 415, headers: CORS })
    }
    const buf = await r.arrayBuffer()
    return new Response(buf, { headers: { ...CORS, 'Content-Type': ct, 'Cache-Control': 'public, max-age=3600' } })
  } catch (e) {
    console.error('[proxy-imagen]', e)
    return new Response('Error al descargar la imagen', { status: 500, headers: CORS })
  }
})

// transcribir-busqueda — el micrófono del buscador de Propiedades: recibe un
// audio corto y regresa el texto. Los filtros los saca la app con reglas
// (lib/busqueda-frase.ts), sin IA.
//
// POST con el audio como cuerpo (Content-Type: audio/…), con la sesión de la
// persona. Usa el mismo Whisper de Groq que las notas de voz de WhatsApp
// (~$0.04 USD por hora de audio). El audio no se guarda; el texto sí, 90 días
// (busquedas_voz), para corregir lo que no se entiende.
//
// Respuesta: { texto } ('' = no se oyó nada) o { error }.

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { quienLlama, noAutorizado } from '../_shared/auth.ts'
import { corregirZonas } from '../bot-campania/zonas.ts'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}
const MAX_BYTES = 2 * 1024 * 1024 // ~20 s caben de sobra
const TOPE_HORA = 60              // por persona

const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })

// Whisper "oye" estas frases cuando solo hay silencio o ruido.
const FANTASMA = /^(?:¡?gracias(?: por ver(?: el video)?)?[.!]*|subt[ií]tulos.*|.*amara\.org.*|suscr[ií]bete.*|m[uú]sica\.?|\W*)$/i
const PISTA = 'Busco casa en venta en Zibatá, 3 recámaras, hasta 3 millones. Juriquilla, Jurica, El Refugio, Zakia, Zarú, Milenio III, El Mirador, El Campanario, Altozano, Santaluz, Centro Sur, Capital Sur, Cimatario, El Marqués, Corregidora, El Pueblito, Sonterra, Ciudad Maderas, Loma Dorada, Cumbres del Lago, Punta Esmeralda, roof garden, depa, VR-1701.'

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  try {
    const quien = await quienLlama(req)
    if (!quien?.id) return noAutorizado(CORS)

    const tipo = (req.headers.get('content-type') ?? '').toLowerCase()
    if (!tipo.startsWith('audio/') && !tipo.startsWith('video/')) return json({ error: 'Falta el audio' }, 400)
    const audio = new Uint8Array(await req.arrayBuffer())
    if (audio.length < 500) return json({ texto: '' })
    if (audio.length > MAX_BYTES) return json({ error: 'El audio es muy largo' }, 413)

    const groq = Deno.env.get('GROQ_API_KEY')
    if (!groq) throw new Error('falta GROQ_API_KEY')
    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
    const { count } = await db.from('busquedas_voz').select('id', { count: 'exact', head: true })
      .eq('user_id', quien.id).gte('creado_en', new Date(Date.now() - 3600_000).toISOString())
    if ((count ?? 0) >= TOPE_HORA) return json({ error: 'Llevas muchas búsquedas por voz seguidas. Espera un rato o escríbela.' }, 429)

    const ext = /mp4|m4a|aac/.test(tipo) ? 'm4a' : tipo.includes('ogg') ? 'ogg' : tipo.includes('wav') ? 'wav' : tipo.includes('mpeg') ? 'mp3' : 'webm'
    const fd = new FormData()
    fd.append('file', new File([audio], `busqueda.${ext}`, { type: tipo.split(';')[0] }))
    fd.append('model', 'whisper-large-v3-turbo')
    fd.append('prompt', PISTA)
    fd.append('language', 'es')
    fd.append('temperature', '0')
    fd.append('response_format', 'verbose_json')
    const r = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST', headers: { Authorization: `Bearer ${groq}` }, body: fd, signal: AbortSignal.timeout(12000),
    })
    if (!r.ok) throw new Error(`groq ${r.status} ${(await r.text()).slice(0, 160)}`)
    const j = await r.json() as { text?: string; segments?: { text?: string; no_speech_prob?: number }[] }
    const voz = (j.segments ?? []).filter((s) => (s.no_speech_prob ?? 0) < 0.7)
    const crudo = (j.segments?.length ? voz.map((s) => s.text ?? '').join(' ') : j.text ?? '').replace(/\s+/g, ' ').trim()
    const texto = FANTASMA.test(crudo) ? '' : corregirZonas(crudo).slice(0, 300)

    if (texto) {
      const { error } = await db.from('busquedas_voz').insert({ user_id: quien.id, texto })
      if (error) console.warn('[transcribir-busqueda] no se guardó:', error.message)
    }
    return json({ texto })
  } catch (e) {
    console.error('[transcribir-busqueda]', e instanceof Error ? e.message : String(e))
    return json({ error: 'No se pudo escuchar. Intenta de nuevo o escríbelo.' }, 500)
  }
})

// whatsapp-entrada — a dónde Twilio manda los mensajes que llegan al
// WhatsApp del bot.
//
// Antes Twilio los mandaba directo a Make (el bot viejo). Ahora llegan aquí:
//   · Si el número es de un lead que está platicando con el bot de campañas
//     (bot_conversaciones real), contesta el bot nuevo (bot-campania).
//   · Si el lead ya se le asignó a un asesor, no contesta nadie: lo atiende
//     el asesor (lo ve en 💬 Chats).
//   · Todo lo demás se le reenvía a Make TAL CUAL, así el bot viejo sigue
//     funcionando exactamente igual que antes.
// Si algo truena aquí, también se reenvía a Make: nunca se pierde un mensaje.

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { firmaValida } from '../_shared/twilio.ts'

const MAKE = Deno.env.get('MAKE_TWILIO_ENTRADA_URL') ?? 'https://hook.us2.make.com/ysif15rbd5kp83xnh78fop75dsxfw7jk'
const URL_PUBLICA = 'https://ystxicgrryyzhrxinsbq.supabase.co/functions/v1/whatsapp-entrada'
const VACIO = '<?xml version="1.0" encoding="UTF-8"?><Response></Response>'
const tel10 = (t: string) => (t ?? '').replace(/\D/g, '').slice(-10)

async function aMake(raw: string, tipo: string): Promise<Response> {
  try {
    const r = await fetch(MAKE, { method: 'POST', headers: { 'Content-Type': tipo }, body: raw })
    const cuerpo = await r.text()
    return new Response(cuerpo, { status: r.status, headers: { 'Content-Type': r.headers.get('Content-Type') ?? 'text/plain' } })
  } catch (e) {
    console.error('[whatsapp-entrada] Make', e)
    return new Response(VACIO, { headers: { 'Content-Type': 'text/xml' } })
  }
}

async function mensajeReal(sid: string | undefined, de: string): Promise<boolean> {
  const acc = Deno.env.get('TWILIO_SID'), tok = Deno.env.get('TWILIO_TOKEN')
  if (!sid || !/^(SM|MM)[0-9a-f]{32}$/.test(sid) || !acc || !tok) return false
  try {
    const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${acc}/Messages/${sid}.json`, { headers: { Authorization: `Basic ${btoa(`${acc}:${tok}`)}` } })
    if (!r.ok) return false
    const m = await r.json()
    return m.direction === 'inbound' && tel10(m.from) === de
  } catch { return false }
}

serve(async (req) => {
  const raw = await req.text()
  const tipo = req.headers.get('Content-Type') ?? 'application/x-www-form-urlencoded'
  // Diagnóstico (solo con la llave del servidor): dice qué haría, sin hacerlo.
  const prueba = !!Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') && req.headers.get('X-Prueba') === Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  const decide = (paso: string, extra: Record<string, unknown> = {}) => new Response(JSON.stringify({ paso, ...extra }), { headers: { 'Content-Type': 'application/json' } })
  try {
    const params = Object.fromEntries(new URLSearchParams(raw))
    const de = tel10(params.From ?? '')
    // Solo mensajes de WhatsApp de un cliente.
    if (!de || !String(params.From ?? '').startsWith('whatsapp:')) return aMake(raw, tipo)

    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
    const { data: convs } = await db.from('bot_conversaciones')
      .select('id, telefono, estado, nombre, mensajes, bot_pausado, pausado_por, asignado_a, cliente_id').eq('simulacion', false)
      .ilike('telefono', `%${de.slice(-7)}%`).order('updated_at', { ascending: false }).limit(10)
    const conv = (convs ?? []).find(c => tel10(c.telefono) === de)
    if (!conv) return prueba ? decide('make: sin conversación', { de, convs }) : aMake(raw, tipo)

    // ¿De verdad viene de Twilio? Firma, o si no cuadra, se le pregunta a
    // Twilio por ese mensaje: tiene que existir, ser entrante y de ese número.
    const firmaOk = await firmaValida(URL_PUBLICA, params, req.headers.get('X-Twilio-Signature'))
    const realOk = firmaOk || await mensajeReal(params.MessageSid, de)
    if (prueba) return decide(realOk ? 'bot' : 'make: no verificado', { firmaOk, realOk, estado: conv.estado })
    if (!realOk) {
      console.warn('[whatsapp-entrada] no se pudo verificar', params.MessageSid)
      return aMake(raw, tipo)
    }

    // Texto del cliente; un botón de respuesta rápida llega como texto también.
    const texto = String(params.ButtonText || params.Body || '').trim()
      || (Number(params.NumMedia ?? 0) > 0 ? '(mandó una foto o audio)' : '')
    if (!texto) return new Response(VACIO, { headers: { 'Content-Type': 'text/xml' } })

    // Una persona tomó la plática, o ya está con su asesor: el bot no
    // contesta (ni Make). Se guarda el mensaje y se le avisa a esa persona.
    if (conv.bot_pausado || conv.estado === 'asignado') {
      await db.from('bot_conversaciones').update({
        mensajes: [...(conv.mensajes ?? []), { rol: 'cliente', texto, sid: params.MessageSid, at: new Date().toISOString() }], updated_at: new Date().toISOString(),
      }).eq('id', conv.id)
      const aQuien = conv.pausado_por ?? conv.asignado_a
      if (aQuien) {
        await db.from('notificaciones').insert({
          user_id: aQuien, tipo: 'lead_caliente', cliente_id: conv.cliente_id ?? null,
          titulo: `💬 ${conv.nombre ?? 'Tu lead'} te escribió`, mensaje: texto.slice(0, 180),
          accion_url: `/(prospectador)/platica-bot?conv=${conv.id}`, leida: false, push_enviado: false,
        })
      }
      return new Response(VACIO, { headers: { 'Content-Type': 'text/xml' } })
    }
    // Descartado o sin interés: tampoco contesta nadie.
    if (!['conversando', 'listo'].includes(conv.estado)) return new Response(VACIO, { headers: { 'Content-Type': 'text/xml' } })

    // Se le contesta a Twilio YA y el bot trabaja en segundo plano: si Twilio
    // espera más de ~15 s, da el mensaje por perdido y se lo manda a Make.
    const trabajo = fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/bot-campania`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')}`, 'Content-Type': 'application/json' },
      // Si respondió citando una foto, WhatsApp manda el id de ese mensaje.
      body: JSON.stringify({ conversacion_id: conv.id, mensaje: texto, respondio_a: params.OriginalRepliedMessageSid || null }),
    }).then(async r => { if (!r.ok) console.error('[whatsapp-entrada] bot', r.status, (await r.text()).slice(0, 300)) })
      .catch(e => console.error('[whatsapp-entrada] bot', e))
    // deno-lint-ignore no-explicit-any
    const rt = (globalThis as any).EdgeRuntime
    if (rt?.waitUntil) rt.waitUntil(trabajo); else await trabajo
    return new Response(VACIO, { headers: { 'Content-Type': 'text/xml' } })
  } catch (e) {
    console.error('[whatsapp-entrada]', e)
    return aMake(raw, tipo)
  }
})

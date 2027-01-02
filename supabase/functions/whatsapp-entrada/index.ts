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
//
// Número nuevo del bot (+1 906 680 5129, subcuenta "Valera Bot"): ahí no hay
// bot viejo. Si escribe alguien sin plática (p. ej. desde un anuncio con botón
// de WhatsApp), se crea su lead en la campaña de ese anuncio y lo atiende el
// bot nuevo.

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { firmaValida, lineaDe } from '../_shared/twilio.ts'

const GRAPH = 'https://graph.facebook.com/v19.0'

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

async function mensajeReal(sid: string | undefined, de: string, cuenta?: string): Promise<boolean> {
  const acc = Deno.env.get('TWILIO_SID'), tok = Deno.env.get('TWILIO_TOKEN')
  if (!sid || !/^(SM|MM)[0-9a-f]{32}$/.test(sid) || !acc || !tok) return false
  // Mensajes de la subcuenta: la cuenta principal los puede leer con sus credenciales.
  const donde = cuenta && /^AC[0-9a-f]{32}$/.test(cuenta) ? cuenta : acc
  try {
    const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${donde}/Messages/${sid}.json`, { headers: { Authorization: `Basic ${btoa(`${acc}:${tok}`)}` } })
    if (!r.ok) return false
    const m = await r.json()
    return m.direction === 'inbound' && tel10(m.from) === de
  } catch { return false }
}

// Nota de voz → texto (Whisper en Groq: ~$0.04 USD por HORA de audio, o sea
// casi gratis). El audio está en Twilio; se baja con las credenciales de la
// cuenta principal (sirven para la subcuenta). Si algo falla, el bot recibe
// "(audio que no se pudo escuchar)" y le pide que lo escriba.
async function transcribirAudio(params: Record<string, string>): Promise<string | null> {
  const n = Number(params.NumMedia ?? 0)
  let i = -1
  for (let k = 0; k < n; k++) if (String(params[`MediaContentType${k}`] ?? '').startsWith('audio/')) { i = k; break }
  if (i < 0) return null
  const url = params[`MediaUrl${i}`], tipo = String(params[`MediaContentType${i}`])
  const acc = Deno.env.get('TWILIO_SID'), tok = Deno.env.get('TWILIO_TOKEN'), groq = Deno.env.get('GROQ_API_KEY')
  if (!url || !groq) return '🎤 (audio que no se pudo escuchar)'
  try {
    const a = await fetch(url, { headers: acc && tok ? { Authorization: `Basic ${btoa(`${acc}:${tok}`)}` } : {}, signal: AbortSignal.timeout(6000) })
    if (!a.ok) throw new Error(`media ${a.status}`)
    const audio = await a.blob()
    if (audio.size > 20 * 1024 * 1024) throw new Error('audio muy grande')
    const ext = tipo.includes('ogg') ? 'ogg' : tipo.includes('mpeg') ? 'mp3' : tipo.includes('mp4') || tipo.includes('m4a') ? 'm4a' : tipo.includes('amr') ? 'amr' : 'ogg'
    const fd = new FormData()
    fd.append('file', new File([audio], `nota.${ext}`, { type: tipo }))
    fd.append('model', 'whisper-large-v3-turbo')
    // Nombres de aquí, para que los escriba bien (sin esto salía "Sibatá" en vez de Zibatá).
    fd.append('prompt', 'Casas en Querétaro: Zibatá, Juriquilla, Jurica, El Refugio, Zakia, Zarú, Milenio III, El Mirador, Santaluz, Centro Sur, Capital Sur, Cimatario, El Marqués, Corregidora, El Pueblito, Sonterra, Ciudad Maderas, Infonavit, Cofinavit, Fovissste.')
    fd.append('language', 'es')
    fd.append('response_format', 'json')
    const r = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', { method: 'POST', headers: { Authorization: `Bearer ${groq}` }, body: fd, signal: AbortSignal.timeout(8000) })
    if (!r.ok) throw new Error(`groq ${r.status} ${(await r.text()).slice(0, 120)}`)
    const txt = String((await r.json()).text ?? '').trim()
    return txt ? `🎤 ${txt}` : '🎤 (audio que no se pudo escuchar)'
  } catch (e) {
    console.warn('[whatsapp-entrada] audio', String((e as Error)?.message ?? e))
    return '🎤 (audio que no se pudo escuchar)'
  }
}

// Alguien le escribió al número nuevo sin tener plática: lead + plática con el bot.
// La campaña sale del anuncio (Twilio manda el id del anuncio en ReferralSourceId).
// deno-lint-ignore no-explicit-any
// ¿Su asesor ya lo contactó? (primer contacto, WhatsApp desde la app o una
// llamada / mensaje / visita registrada). Si nunca lo contactó, no se le
// regresa: el bot lo atiende como lead nuevo de la campaña.
// deno-lint-ignore no-explicit-any
async function fueContactado(db: any, clienteId: string | null): Promise<boolean> {
  if (!clienteId) return false
  const { data: c } = await db.from('clientes').select('primer_contacto_at, wa_count').eq('id', clienteId).maybeSingle()
  if (c?.primer_contacto_at || (c?.wa_count ?? 0) > 0) return true
  const { count } = await db.from('interacciones').select('id', { count: 'exact', head: true })
    .eq('cliente_id', clienteId).in('tipo', ['mensaje', 'llamada', 'visita'])
  return (count ?? 0) > 0
}

async function nuevoDesdeWhatsApp(db: any, params: Record<string, string>, de: string): Promise<{ conv: any; anuncio: string | null } | null> {
  // Carrera con el formulario de Facebook: si al mismo tiempo llegó su lead y se
  // abrió su plática (Sandra: 2 segundos de diferencia), se usa ESA.
  const { data: yaHay } = await db.from('bot_conversaciones')
    .select('id, telefono, estado, nombre, mensajes, bot_pausado, pausado_por, pausado_at, asignado_a, cliente_id, created_at').eq('simulacion', false)
    .ilike('telefono', `%${de.slice(-7)}%`).order('created_at', { ascending: false }).limit(10)
  // deno-lint-ignore no-explicit-any
  const existente = ((yaHay ?? []) as any[]).find(c => tel10(c.telefono) === de)
  if (existente) return { conv: existente, anuncio: null }
  const nombre = String(params.ProfileName ?? '').trim().slice(0, 80) || 'Cliente WhatsApp'
  let campMeta: { id: string; name: string } | null = null
  let adSet: string | null = null, adName: string | null = null
  const adId = String(params.ReferralSourceId ?? '').trim()
  const token = Deno.env.get('FB_LEADS_TOKEN')
  if (adId && /^\d+$/.test(adId) && token) {
    try {
      const r = await fetch(`${GRAPH}/${adId}?fields=name,adset{name},campaign{id,name}&access_token=${token}`)
      const j = await r.json()
      if (j?.campaign?.id) campMeta = { id: String(j.campaign.id), name: String(j.campaign.name ?? 'Campaña WhatsApp') }
      adSet = j?.adset?.name ?? null; adName = j?.name ?? null
    } catch (e) { console.warn('[whatsapp-entrada] anuncio', e) }
  }
  // ¿Ya lo conocemos? (copió el número en vez de tocar el anuncio). Si dejó sus
  // datos antes en un formulario, se usa ESE lead y su campaña; si es cliente
  // de un asesor, la plática queda ligada a él (el bot se lo regresa a él).
  const { data: clis } = await db.from('clientes').select('id, telefono, responsable_id, created_at')
    .is('eliminado_at', null).ilike('telefono', `%${de.slice(-7)}%`).order('created_at', { ascending: false }).limit(10)
  // deno-lint-ignore no-explicit-any
  const clienteTel = (clis ?? []).find((c: any) => tel10(c.telefono) === de) ?? null
  // Solo se liga a su asesor si de verdad lo atendió.
  const cliente = clienteTel && await fueContactado(db, clienteTel.id) ? clienteTel : null
  if (!campMeta) {
    const { data: previos } = await db.from('leads_campania').select('id, campania_id, telefono, cliente_id, campanias(nombre, asignado_a)')
      .ilike('telefono', `%${de.slice(-7)}%`).order('created_at', { ascending: false }).limit(10)
    // deno-lint-ignore no-explicit-any
    const previo = (previos ?? []).find((l: any) => tel10(l.telefono) === de && l.campania_id)
    if (previo) {
      // El cliente del formulario anterior también: si nadie lo contactó, va suelto.
      const cidPrevio = previo.cliente_id && await fueContactado(db, previo.cliente_id) ? previo.cliente_id : null
      const cid = cidPrevio ?? cliente?.id ?? null
      let resp: string | null = cid && cid === cliente?.id ? cliente?.responsable_id ?? null : null
      if (cid && !resp) {
        const { data: rc } = await db.from('clientes').select('responsable_id').eq('id', cid).maybeSingle()
        resp = rc?.responsable_id ?? null
      }
      const { data: conv } = await db.from('bot_conversaciones').upsert({
        lead_id: previo.id, campania_id: previo.campania_id, nombre, telefono: `+52${de}`, simulacion: false, estado: 'conversando', mensajes: [],
        cliente_id: cid, asignado_a: resp,
      }, { onConflict: 'lead_id' }).select('id, telefono, estado, nombre, mensajes, bot_pausado, pausado_por, pausado_at, asignado_a, cliente_id, created_at').single()
      if (conv) {
        const aQuien = resp ?? previo.campanias?.asignado_a ?? null
        if (aQuien) {
          await db.from('notificaciones').insert({
            user_id: aQuien, tipo: 'nuevo_cliente', cliente_id: cid, titulo: '💬 Tu lead escribió al WhatsApp del bot',
            mensaje: `${nombre} — ${previo.campanias?.nombre ?? 'campaña'}. El bot lo está atendiendo.`, accion_url: `/(prospectador)/platica-bot?conv=${conv.id}`, leida: false, push_enviado: false,
          })
        }
        return { conv, anuncio: null }
      }
    }
  }
  const metaId = campMeta?.id ?? 'whatsapp-directo'
  const { data: ex } = await db.from('campanias').select('id, nombre, asignado_a').eq('meta_id', metaId).maybeSingle()
  let camp = ex
  if (!camp) {
    const { data: nueva } = await db.from('campanias').insert({
      meta_id: metaId, nombre: campMeta?.name ?? 'WhatsApp directo (bot)', estado: 'ACTIVE', destino: 'WHATSAPP',
    }).select('id, nombre, asignado_a').single()
    camp = nueva
  }
  if (!camp) return null
  const telefono = `+52${de}`
  const metaLead = `wa-${de}`
  await db.from('leads_campania').upsert({
    meta_lead_id: metaLead, campania_id: camp.id, nombre, telefono, ad_set: adSet, ad: adName, extra: {},
    lead_created_at: new Date().toISOString(), estado: 'por_atender', whatsapp_enviado: true,
  }, { onConflict: 'meta_lead_id', ignoreDuplicates: true })
  const { data: lead } = await db.from('leads_campania').select('id, campania_id').eq('meta_lead_id', metaLead).maybeSingle()
  if (!lead) return null
  const { data: conv } = await db.from('bot_conversaciones').upsert({
    lead_id: lead.id, campania_id: lead.campania_id, nombre, telefono, simulacion: false, estado: 'conversando', mensajes: [],
    cliente_id: cliente?.id ?? null, asignado_a: cliente?.responsable_id ?? null,
  }, { onConflict: 'lead_id' }).select('id, telefono, estado, nombre, mensajes, bot_pausado, pausado_por, pausado_at, asignado_a, cliente_id, created_at').single()
  if (!conv) return null
  const avisar = cliente?.responsable_id ?? camp.asignado_a
  if (avisar) {
    await db.from('notificaciones').insert({
      user_id: avisar, tipo: 'nuevo_cliente', cliente_id: cliente?.id ?? null, titulo: cliente ? '💬 Tu cliente escribió al WhatsApp del bot' : '💬 Nuevo lead por WhatsApp',
      mensaje: `${nombre} le escribió al bot — ${camp.nombre}`, accion_url: `/(prospectador)/platica-bot?conv=${conv.id}`, leida: false, push_enviado: false,
    })
  }
  const anuncio = [params.ReferralHeadline, adName, campMeta?.name].map(x => String(x ?? '').trim()).find(Boolean) || null
  return { conv, anuncio }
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
      .select('id, telefono, estado, nombre, mensajes, bot_pausado, pausado_por, pausado_at, asignado_a, cliente_id, created_at').eq('simulacion', false)
      .ilike('telefono', `%${de.slice(-7)}%`).order('updated_at', { ascending: false }).limit(10)
    const lineaNueva = lineaDe(params.To) === 'nuevo' || (!!params.AccountSid && params.AccountSid !== Deno.env.get('TWILIO_SID'))
    // deno-lint-ignore no-explicit-any
    let conv: any = (convs ?? []).find(c => tel10(c.telefono) === de)
    if (!conv && !lineaNueva) return prueba ? decide('make: sin conversación', { de, convs }) : aMake(raw, tipo)

    // ¿De verdad viene de Twilio? Firma, o si no cuadra, se le pregunta a
    // Twilio por ese mensaje: tiene que existir, ser entrante y de ese número.
    const firmaOk = await firmaValida(URL_PUBLICA, params, req.headers.get('X-Twilio-Signature'))
    const realOk = firmaOk || await mensajeReal(params.MessageSid, de, params.AccountSid)
    if (prueba) return decide(realOk ? (conv ? 'bot' : 'bot: lead nuevo') : 'no verificado', { firmaOk, realOk, estado: conv?.estado, lineaNueva })
    if (!realOk) {
      console.warn('[whatsapp-entrada] no se pudo verificar', params.MessageSid)
      return lineaNueva ? new Response(VACIO, { headers: { 'Content-Type': 'text/xml' } }) : aMake(raw, tipo)
    }
    let anuncio: string | null = null
    if (!conv) {
      const n = await nuevoDesdeWhatsApp(db, params, de)
      if (!n) { console.error('[whatsapp-entrada] no se pudo crear el lead', de); return new Response(VACIO, { headers: { 'Content-Type': 'text/xml' } }) }
      conv = n.conv; anuncio = n.anuncio
    }

    // Texto del cliente; un botón de respuesta rápida llega como texto también.
    // Nota de voz: se pasa a texto para que el bot la entienda.
    const texto = String(params.ButtonText || params.Body || '').trim()
      || (await transcribirAudio(params))
      || (Number(params.NumMedia ?? 0) > 0 ? '(mandó una foto)' : '')
    if (!texto) return new Response(VACIO, { headers: { 'Content-Type': 'text/xml' } })

    // ¿El asesor ya lo tomó? Si desde que el bot lo atiende (o desde que se lo
    // devolvieron al bot) el asesor le escribió, le llamó o lo visitó, el bot
    // se calla: la plática queda pausada a nombre del asesor.
    if (!conv.bot_pausado && conv.cliente_id && conv.asignado_a) {
      const desde = [conv.created_at, conv.pausado_at].filter(Boolean).sort().pop()
      const { count } = await db.from('interacciones').select('id', { count: 'exact', head: true })
        .eq('cliente_id', conv.cliente_id).in('tipo', ['mensaje', 'llamada', 'visita']).gt('created_at', desde)
      if ((count ?? 0) > 0) {
        await db.from('bot_conversaciones').update({ bot_pausado: true, pausado_por: conv.asignado_a, pausado_at: new Date().toISOString() }).eq('id', conv.id)
        conv.bot_pausado = true; conv.pausado_por = conv.asignado_a
      }
    }

    // Una persona tomó la plática, o ya está con su asesor: el bot no
    // contesta (ni Make). Se guarda el mensaje y se le avisa a esa persona.
    if (conv.bot_pausado || conv.estado === 'asignado') {
      await db.from('bot_conversaciones').update({
        mensajes: [...(conv.mensajes ?? []), { rol: 'cliente', texto, sid: params.MessageSid, at: new Date().toISOString(), ...(params.OriginalRepliedMessageSid ? { resp: params.OriginalRepliedMessageSid } : {}) }], updated_at: new Date().toISOString(),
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

    // El mensaje se guarda YA (espera:true): si el bot falla, no se pierde y el
    // supervisor lo ve y reintenta. El bot lo reemplaza al guardar su respuesta.
    if (params.MessageSid) {
      await db.from('bot_conversaciones').update({
        mensajes: [...(conv.mensajes ?? []), { rol: 'cliente', texto, sid: params.MessageSid, espera: true, at: new Date().toISOString(), ...(params.OriginalRepliedMessageSid ? { resp: params.OriginalRepliedMessageSid } : {}) }], updated_at: new Date().toISOString(),
      }).eq('id', conv.id)
    }
    // Se le contesta a Twilio YA y el bot trabaja en segundo plano: si Twilio
    // espera más de ~15 s, da el mensaje por perdido y se lo manda a Make.
    const trabajo = fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/bot-campania`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')}`, 'Content-Type': 'application/json' },
      // Si respondió citando una foto, WhatsApp manda el id de ese mensaje.
      body: JSON.stringify({ conversacion_id: conv.id, mensaje: texto, sid: params.MessageSid || null, respondio_a: params.OriginalRepliedMessageSid || null, a: params.To || null, anuncio }),
    }).then(async r => { if (!r.ok) console.error('[whatsapp-entrada] bot', r.status, (await r.text()).slice(0, 300)) })
      .catch(e => console.error('[whatsapp-entrada] bot', e))
    // deno-lint-ignore no-explicit-any
    const rt = (globalThis as any).EdgeRuntime
    if (rt?.waitUntil) rt.waitUntil(trabajo); else await trabajo
    return new Response(VACIO, { headers: { 'Content-Type': 'text/xml' } })
  } catch (e) {
    console.error('[whatsapp-entrada]', e)
    // El número nuevo no tiene bot viejo: no se manda a Make.
    const p = Object.fromEntries(new URLSearchParams(raw))
    if (lineaDe(p.To) === 'nuevo' || (!!p.AccountSid && p.AccountSid !== Deno.env.get('TWILIO_SID'))) return new Response(VACIO, { headers: { 'Content-Type': 'text/xml' } })
    return aMake(raw, tipo)
  }
})

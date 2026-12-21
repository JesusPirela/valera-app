// Envío de WhatsApp por Twilio desde el número del bot (TWILIO_FROM).
//
// OJO con la regla de WhatsApp: un negocio solo puede escribir texto libre
// dentro de las 24 h después del último mensaje del cliente. Para escribir
// primero (o después de 24 h) hay que usar una PLANTILLA aprobada por Meta
// (ContentSid). Twilio acepta un texto libre fuera de la ventana, lo marca
// como enviado, y nunca llega.

// Plantilla aprobada para el primer contacto del bot con un lead de campaña:
// "Hola {{1}}, tenemos casas en {{2}} dentro de lo que buscabas. ¿Te las
// comparto por aquí?" + botones Sí, mándalas / Otra zona / Ahora no.
export const PLANTILLA_PRIMER_CONTACTO = 'HX2361df37274a4c989c28db826610375f'
export const textoPrimerContacto = (nombre: string, zona: string) =>
  `Hola ${nombre}, tenemos casas en ${zona} dentro de lo que buscabas. ¿Te las comparto por aquí?\n\n[Sí, mándalas] [Otra zona] [Ahora no]`

export function telWhatsApp(tel: string): string {
  // Mismo formato que ya funciona en sync-leads-facebook: +52 + 10 dígitos.
  return `whatsapp:+52${(tel ?? '').replace(/\D/g, '').slice(-10)}`
}

type Envio = { ok: boolean; sid?: string; error?: string }

export async function enviarWA(to: string, opts: { texto?: string; media?: string; plantilla?: string; variables?: Record<string, string> }): Promise<Envio> {
  const sid = Deno.env.get('TWILIO_SID'), tok = Deno.env.get('TWILIO_TOKEN'), from = Deno.env.get('TWILIO_FROM')
  if (!sid || !tok || !from) return { ok: false, error: 'faltan credenciales de Twilio' }
  const params: Record<string, string> = { From: `whatsapp:${from}`, To: telWhatsApp(to) }
  if (opts.plantilla) {
    params.ContentSid = opts.plantilla
    if (opts.variables) params.ContentVariables = JSON.stringify(opts.variables)
  } else {
    if (opts.texto) params.Body = opts.texto
    if (opts.media) params.MediaUrl = opts.media
  }
  try {
    const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: 'POST',
      headers: { Authorization: `Basic ${btoa(`${sid}:${tok}`)}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params).toString(),
    })
    const j = await r.json().catch(() => ({} as any))
    if (!r.ok) return { ok: false, error: `Twilio ${r.status} ${j?.code ?? ''}: ${j?.message ?? ''}`.slice(0, 300) }
    return { ok: true, sid: j?.sid }
  } catch (e) {
    return { ok: false, error: String((e as Error)?.message ?? e).slice(0, 300) }
  }
}

// Firma de Twilio (X-Twilio-Signature): HMAC-SHA1 de la URL + parámetros
// ordenados, con el auth token. Así nadie más puede hacerse pasar por Twilio.
export async function firmaValida(url: string, params: Record<string, string>, firma: string | null): Promise<boolean> {
  if (!firma) return false
  const datos = url + Object.keys(params).sort().map(k => k + params[k]).join('')
  // Hay dos secretos de Twilio guardados (TWILIO_TOKEN y TWILIO_AUTH_TOKEN);
  // Twilio firma con el auth token de la cuenta, sirve cualquiera que coincida.
  const toks = [...new Set([Deno.env.get('TWILIO_AUTH_TOKEN'), Deno.env.get('TWILIO_TOKEN')].filter(Boolean) as string[])]
  for (const tok of toks) {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(tok), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign'])
    const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(datos))
    if (btoa(String.fromCharCode(...new Uint8Array(sig))) === firma) return true
  }
  return false
}

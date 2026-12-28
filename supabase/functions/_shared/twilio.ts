// Envío de WhatsApp por Twilio desde los números del bot.
//
// OJO con la regla de WhatsApp: un negocio solo puede escribir texto libre
// dentro de las 24 h después del último mensaje del cliente. Para escribir
// primero (o después de 24 h) hay que usar una PLANTILLA aprobada por Meta
// (ContentSid). Twilio acepta un texto libre fuera de la ventana, lo marca
// como enviado, y nunca llega.
//
// Hay dos líneas:
//   · principal: el número viejo (+1 555 991 5197, cuenta principal de Twilio).
//   · nuevo: el +1 906 680 5129, en la subcuenta "Valera Bot" y en el
//     portafolio de Meta de Valera (se puede ligar a la página y a anuncios).
// Cada plática contesta por la línea por la que empezó (campo `desde` de los
// mensajes). Las pláticas nuevas salen por la línea activa (BOT_LINEA).

export type Linea = 'principal' | 'nuevo'
const NUEVO_FROM = Deno.env.get('TWILIO_BOT2_FROM') ?? '+19066805129'
const NUEVO_NOMBRE = 'Valera Bot'   // nombre de la subcuenta en Twilio
const num = (t?: string | null) => (t ?? '').replace(/^whatsapp:/, '').replace(/[^\d+]/g, '')

// La subcuenta se busca por nombre (una vez por arranque) con las credenciales
// de la cuenta principal; así su identificador no vive en el código.
let cuentaNueva: string | null = Deno.env.get('TWILIO_BOT2_ACCOUNT') ?? null
async function idCuentaNueva(): Promise<string> {
  if (cuentaNueva) return cuentaNueva
  const sid = Deno.env.get('TWILIO_SID'), tok = Deno.env.get('TWILIO_TOKEN')
  if (!sid || !tok) return ''
  const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts.json?FriendlyName=${encodeURIComponent(NUEVO_NOMBRE)}`, { headers: { Authorization: `Basic ${btoa(`${sid}:${tok}`)}` } })
  const j = await r.json().catch(() => ({}))
  // deno-lint-ignore no-explicit-any
  cuentaNueva = (j.accounts ?? []).find((a: any) => a.status === 'active' && a.sid !== sid)?.sid ?? null
  return cuentaNueva ?? ''
}

export function datosLinea(l: Linea): { from: string } {
  return { from: l === 'nuevo' ? NUEVO_FROM : num(Deno.env.get('TWILIO_FROM')) }
}
// ¿Por cuál número llegó/salió? ("whatsapp:+1...")
export function lineaDe(numero?: string | null): Linea | null {
  const n = num(numero).slice(-10)
  if (!n) return null
  if (n === NUEVO_FROM.slice(-10)) return 'nuevo'
  if (n === num(Deno.env.get('TWILIO_FROM')).slice(-10)) return 'principal'
  return null
}
// Línea para las pláticas que empiezan ahora (cuando Meta apruebe las
// plantillas del número nuevo se pone BOT_LINEA=nuevo).
// Meta aprobó las plantillas del número nuevo (28-dic-2026): es la línea por
// defecto. BOT_LINEA=principal regresa al 5197.
export const lineaActiva = (): Linea => (Deno.env.get('BOT_LINEA') === 'principal' ? 'principal' : 'nuevo')
// La última línea usada en una plática (los mensajes viejos no la traen: principal).
export function lineaDePlatica(mensajes?: { desde?: string }[] | null): Linea {
  for (const m of [...(mensajes ?? [])].reverse()) { const l = lineaDe(m.desde); if (l) return l }
  return 'principal'
}

// Plantilla del primer contacto con un lead de campaña.
//   principal (vieja): "Hola {{1}}, tenemos casas en {{2}} dentro de lo que
//     buscabas. ¿Te las comparto por aquí?"
//   nuevo: dice que nos escribimos por nuestro anuncio: {{1}} nombre, {{2}} zonas que busca.
// Ambas con botones Sí, mándalas / Otra zona / Ahora no.
export const PLANTILLA_PRIMER_CONTACTO = 'HX2361df37274a4c989c28db826610375f'
export function primerContacto(l: Linea, nombre: string, zona: string): { plantilla: string; variables: Record<string, string>; texto: string } {
  const nueva = Deno.env.get('BOT2_PLANTILLA_PRIMER') ?? 'HXd56e51c5972756664ca9f25f6ee63450'   // valera_campania_primer_contacto_v2
  if (l === 'nuevo' && nueva) {
    return {
      plantilla: nueva, variables: { '1': nombre, '2': zona },
      texto: `Hola ${nombre} 👋 Te escribimos de Valera Real Estate porque dejaste tus datos en nuestro anuncio. Tenemos opciones en ${zona} dentro de lo que buscas. ¿Te las comparto por aquí?\n\n[Sí, mándalas] [Otra zona] [Ahora no]`,
    }
  }
  return {
    plantilla: PLANTILLA_PRIMER_CONTACTO, variables: { '1': nombre, '2': zona },
    texto: `Hola ${nombre}, tenemos casas en ${zona} dentro de lo que buscabas. ¿Te las comparto por aquí?\n\n[Sí, mándalas] [Otra zona] [Ahora no]`,
  }
}
// Aviso al asesor de un lead que el bot le pasó.
//   principal: TWILIO_CONTENT_SID → {{1}} nombre, {{2}} teléfono, {{3}} resumen.
//   nuevo: BOT2_PLANTILLA_ASESOR → {{1}} campaña, {{2}} nombre, {{3}} teléfono, {{4}} resumen.
export function avisoAsesor(l: Linea, campania: string, nombre: string, tel: string, resumen: string): { plantilla: string; variables: Record<string, string> } | null {
  const nueva = Deno.env.get('BOT2_PLANTILLA_ASESOR') ?? 'HX16fbc98ea9107e66f95b24511c9d1eda'   // valera_campania_aviso_asesor
  if (l === 'nuevo' && nueva) return { plantilla: nueva, variables: { '1': campania, '2': nombre, '3': tel, '4': resumen } }
  const vieja = Deno.env.get('TWILIO_CONTENT_SID')
  return vieja ? { plantilla: vieja, variables: { '1': nombre, '2': tel, '3': resumen } } : null
}

export function telWhatsApp(tel: string): string {
  // Mismo formato que ya funciona en sync-leads-facebook: +52 + 10 dígitos.
  return `whatsapp:+52${(tel ?? '').replace(/\D/g, '').slice(-10)}`
}

type Envio = { ok: boolean; sid?: string; error?: string }

export async function enviarWA(to: string, opts: { texto?: string; media?: string; plantilla?: string; variables?: Record<string, string>; linea?: Linea }): Promise<Envio> {
  // La cuenta principal puede mandar a nombre de su subcuenta con sus mismas credenciales.
  const sid = Deno.env.get('TWILIO_SID'), tok = Deno.env.get('TWILIO_TOKEN')
  const { from } = datosLinea(opts.linea ?? 'principal')
  const cuenta = opts.linea === 'nuevo' ? await idCuentaNueva() : sid
  if (!sid || !tok || !from || !cuenta) return { ok: false, error: 'faltan credenciales de Twilio' }
  const params: Record<string, string> = { From: `whatsapp:${from}`, To: telWhatsApp(to) }
  if (opts.plantilla) {
    params.ContentSid = opts.plantilla
    if (opts.variables) params.ContentVariables = JSON.stringify(opts.variables)
  } else {
    if (opts.texto) params.Body = opts.texto
    if (opts.media) params.MediaUrl = opts.media
  }
  try {
    const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${cuenta}/Messages.json`, {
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

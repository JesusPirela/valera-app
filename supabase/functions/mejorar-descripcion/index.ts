import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { quienLlama, noAutorizado } from '../_shared/auth.ts'
import { quitarInventado } from './sin-inventar.ts'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Content-Type': 'application/json',
}

// OpenRouter va de respaldo (ver el orden más abajo).
// OpenRouter rota su catálogo de modelos ":free" seguido — si estos vuelven a
// fallar con "model unavailable for free"/"no endpoints found", hay que
// revisar https://openrouter.ai/api/v1/models y reemplazar por los vigentes
// (mismos usados en variantes-descripcion-lote/index.ts).
const MODELOS_OPENROUTER = [
  'google/gemma-4-31b-it:free',
  'google/gemma-4-26b-a4b-it:free',
  // 10/dic/2026: nemotron-3-super dejó de ser gratis; el 3.5 VL sí lo es.
  'nvidia/nemotron-3.5-super-vl:free',
]

// Groq como segundo respaldo: cuenta/cuota 100% independiente de OpenRouter.
// OJO: llama-3.3-70b-versatile / llama-3.1-8b-instant YA NO están disponibles
// (Groq los retiró) — confirmado contra /openai/v1/models con la key real.
// Los "gpt-oss" son modelos "reasoning": razonan antes de responder y ese
// razonamiento NO sale en choices[0].message.content (sale aparte en
// .message.reasoning), así que si no se limita con reasoning_effort:'low' se
// comen el max_tokens pensando y content queda vacío.
const MODELOS_GROQ = [
  'openai/gpt-oss-120b',
  'openai/gpt-oss-20b',
]

// Gemini como tercer respaldo (cuota gratis independiente, de Google). Se
// prueban varios nombres porque Google los descontinúa con frecuencia.
const MODELOS_GEMINI = [
  'gemini-3.5-flash-lite',
  'gemini-flash-lite-latest',
  'gemini-flash-latest',
  'gemini-3.6-flash',
  'gemini-2.5-flash',
]

async function llamarOpenRouter(apiKey: string, model: string, prompt: string): Promise<{ ok: boolean; texto?: string; status?: number; err?: string }> {
  const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': 'https://valera.app',
    },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.7,
      max_tokens: 1200,
    }),
  })
  const json = await response.json()
  if (!response.ok) return { ok: false, status: response.status, err: json?.error?.message ?? JSON.stringify(json) }
  const crudo: string = json.choices?.[0]?.message?.content ?? ''
  const texto = crudo.replace(/<think>[\s\S]*?<\/think>/g, '').trim()
  if (!texto) return { ok: false, err: 'Respuesta vacia' }
  return { ok: true, texto }
}

// Groq expone una API compatible con OpenAI (mismo formato que OpenRouter),
// así que el request es casi idéntico — solo cambian URL y key.
//
// Su free tier limita por TOKENS POR MINUTO (no por día): con prompts largos
// como este (reglas + datos), 2-3 generaciones seguidas ya lo agotan. A
// diferencia de OpenRouter/Gemini, Groq SÍ dice cuántos segundos faltan
// ("Please try again in 5.6s") — se parsea y se reintenta UNA vez tras
// esperar, en vez de darse por vencido de inmediato.
async function llamarGroq(apiKey: string, model: string, prompt: string): Promise<{ ok: boolean; texto?: string; status?: number; err?: string }> {
  for (let intento = 1; intento <= 2; intento++) {
    const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.7,
        max_tokens: 2000,
        reasoning_effort: 'low',
      }),
    })
    const json = await response.json()
    if (response.ok) {
      const crudo: string = json.choices?.[0]?.message?.content ?? ''
      const texto = crudo.replace(/<think>[\s\S]*?<\/think>/g, '').trim()
      return texto ? { ok: true, texto } : { ok: false, err: 'Respuesta vacia' }
    }
    const msg: string = json?.error?.message ?? JSON.stringify(json)
    const esperaMatch = msg.match(/try again in ([\d.]+)s/i)
    if (response.status === 429 && esperaMatch && intento === 1) {
      await new Promise(res => setTimeout(res, Math.ceil(parseFloat(esperaMatch[1]) * 1000) + 500))
      continue
    }
    return { ok: false, status: response.status, err: msg }
  }
  return { ok: false, err: 'No se pudo completar tras reintentar' }
}

async function llamarGemini(apiKey: string, model: string, prompt: string): Promise<{ ok: boolean; texto?: string; err?: string }> {
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0.7, maxOutputTokens: 3072 } }),
    },
  )
  const json = await response.json()
  if (!response.ok) return { ok: false, err: json?.error?.message ?? JSON.stringify(json) }
  const parts: any[] = json?.candidates?.[0]?.content?.parts ?? []
  const texto = parts.filter(p => p && !p.thought && typeof p.text === 'string').map(p => p.text).join('').trim()
  if (!texto) return { ok: false, err: 'Respuesta vacia de Gemini' }
  return { ok: true, texto }
}

// Esta función es la que arma la descripción que se GUARDA al crear o editar
// una propiedad. Antes el armazón era fijo, y se notaba: de 2,255 propiedades,
// 1,239 terminaban con la misma frase exacta y 1,344 traían el mismo bloque
// "💰 Precio:". Esa huella repetida es justo lo que un filtro antispam de
// Facebook agarra para decir que son la misma publicación.
//
// Ahora cada propiedad toma una plantilla al azar: cambia el rótulo del precio,
// los títulos de las secciones y el cierre.
//
// Los cierres invitan a agendar o a venir a conocer la propiedad. Lo que NO
// hacen es nombrar un canal fuera de Marketplace (WhatsApp, teléfono,
// enlaces): eso es lo que Facebook penaliza, no la invitación en sí.
const PLANTILLAS = [
  { precio: '💰 Precio: ', distribucion: '🏠 Distribución',       equipo: '🏢 Equipamiento',   amenidades: '🌟 Amenidades',     cierre: 'Agende una visita para conocer{LO} con detalle.' },
  { precio: '🏷️ ',         distribucion: '📐 Cómo está repartida', equipo: '🔧 Con qué cuenta', amenidades: '🎯 Extras',         cierre: 'Con gusto le mostramos {ESTE} {TIPO} cuando guste.' },
  { precio: '💵 Pide: ',   distribucion: '🗝️ Espacios',            equipo: '⚙️ Instalaciones',  amenidades: '🏖️ Para disfrutar', cierre: 'Programe su visita sin compromiso.' },
  { precio: '📊 En ',      distribucion: '🚪 Por dentro',          equipo: '🧰 Equipada con',   amenidades: '✨ Además',         cierre: 'Quedamos a sus órdenes para coordinar una visita.' },
  { precio: '💲 ',         distribucion: '🧭 Distribución',        equipo: '🔌 Servicios',      amenidades: '🌳 Amenidades',     cierre: 'Le invitamos a conocer{LO} personalmente.' },
  { precio: '🪙 Precio ',  distribucion: '🛋️ Áreas',               equipo: '🚰 Incluye',        amenidades: '🎈 Disfruta de',    cierre: 'Solicite su cita y con gusto le atendemos.' },
  { precio: '🧾 Valor: ',  distribucion: '📋 Lo que tiene',        equipo: '🛠️ Equipamiento',   amenidades: '🥂 Amenidades',     cierre: 'Estamos a sus órdenes para agendar un recorrido.' },
  { precio: '💰 ',         distribucion: '🏡 Interior',            equipo: '💡 Equipada',       amenidades: '🌞 Comunidad',      cierre: 'Agende su visita y conozca {ESTE} {TIPO} en persona.' },
  { precio: '🔖 Precio: ', distribucion: '📏 Espacios y medidas',  equipo: '🧱 Acabados',       amenidades: '🏊 Amenidades',     cierre: 'Con gusto coordinamos una cita a su conveniencia.' },
  { precio: '🤝 ',         distribucion: '🚶 Recorrido',           equipo: '📦 Lo que incluye', amenidades: '🎪 Zona común',     cierre: 'Le atendemos con gusto para programar su visita.' },
]

// ── Referencias de ubicación de la descripción original ──────────────────
// "a 5 minutos del estadio Corregidora, central de autobuses y blvd. Bernardo
// Quintana" → ["Estadio Corregidora", "Central de autobuses", "Blvd. Bernardo
// Quintana"]. También las líneas cortas de listas tipo "🏟️ Estadio Corregidora"
// que nombran un lugar conocido. Sin teléfonos ni nombres de inmobiliarias.
const sinAcentos = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
const LUGAR_CLAVE = /\b(estadio|plaza|centro comercial|galerias|antea|uptown|heb|h-e-b|walmart|soriana|costco|sams|chedraui|comercial mexicana|la comer|liverpool|hospital|clinica|imss|issste|star medica|universidad|uaq|unam|anahuac|tec de monterrey|tecnologico|colegio|escuela|aeropuerto|central de autobuses|terminal|parque industrial|autodromo|parque|bernardo quintana|constituyentes|5 de febrero|zaragoza|libramiento|carretera|paseo de la republica|prolongacion|boulevard|blvd|avenida|av\.|acueducto|cimatario|alameda|centro historico|juriquilla|zibata|zakia|refugio|el pueblito|corregidora|el marques|mirador|milenio|centro sur|capital sur)\b/
export function referenciasUbicacion(original: string): string[] {
  const out: string[] = []
  const meter = (crudo: string) => {
    let s = crudo.replace(/[\p{Extended_Pictographic}\u200d\ufe0f•·*_#>-]+/gu, ' ').replace(/\s+/g, ' ').trim()
      .replace(/^(frente|junto|cerca)\s+(a|al|de|del)\s+/i, '').replace(/^(de|del|a|al|la|el|los|las)\s+/i, '').replace(/[.:;!¡?¿)]+$/, '').trim()
    if (s.length < 4 || s.length > 70 || /\d{5,}|inmobiliaria|asesor|whats|tel[eé]fono|@|https?:/i.test(s)) return
    if (s.split(' ').length > 7) return
    if (!LUGAR_CLAVE.test(sinAcentos(s))) return
    s = s.charAt(0).toUpperCase() + s.slice(1)
    if (!out.some(o => sinAcentos(o) === sinAcentos(s))) out.push(s)
  }
  // "Blvd. Bernardo Quintana", "Av. Constituyentes": el punto de la abreviatura no corta la frase.
  const texto = original.replace(/\r/g, '').replace(/\b(blvd|av|prol|col|fracc|carr)\.\s*/gi, '$1 ')
  // 1) Frases "cerca de / a N minutos de / frente a / sobre Av. …".
  const re = /(?:cerca\s+(?:de|del|a|al)|a\s+(?:unos\s+|escasos\s+|solo\s+|s[oó]lo\s+)?\d+\s*(?:min(?:utos)?\.?|km|kil[oó]metros|cuadras|pasos)\s*(?:de|del|a|al)?|a\s+pasos\s+(?:de|del)|a\s+minutos\s+(?:de|del)|frente\s+(?:a|al)|junto\s+(?:a|al)|a\s+un\s+costado\s+(?:de|del)|sobre)\s+([^.;\n]{3,160})/gi
  for (const m of texto.matchAll(re)) for (const parte of m[1].split(/,|\s+y\s+|\s+e\s+|\s+o\s+/)) meter(parte)
  // 2) Líneas cortas de lista que nombran un lugar ("🏟️ Estadio Corregidora").
  for (const l of texto.split('\n')) if (l.trim().length <= 70 && /^[\s\p{Extended_Pictographic}\u200d\ufe0f•·*-]/u.test(l)) for (const parte of l.split(/,|\s+y\s+/)) meter(parte)
  return out.slice(0, 12)
}
// ¿El texto mejorado ya menciona esa referencia? (sus palabras importantes)
export function mencionada(ref: string, texto: string): boolean {
  const t = sinAcentos(texto)
  const palabras = sinAcentos(ref).replace(/[^a-z0-9ñ ]/g, ' ').split(/\s+/).filter(w => w.length > 3 && !['cerca', 'minutos', 'plaza', 'avenida', 'boulevard'].includes(w))
  return palabras.length ? palabras.every(w => t.includes(w)) : true
}

serve(async (req) => {
  // Gasta IA pagada: solo gente de la app. (auditoría 9/dic/2026)
  if (req.method !== 'OPTIONS') {
    const q = await quienLlama(req)
    if (!q) return noAutorizado(CORS)
  }
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })

  try {
    const {
      titulo, direccion, precio, descripcion,
      tipo, operacion, recamaras, banos, mediosBanos, m2, m2Terreno, estacionamientos, modelo,
    } = await req.json()

    const openrouterKey = Deno.env.get('OPENROUTER_API_KEY')
    const groqKey = Deno.env.get('GROQ_API_KEY')
    const geminiKey = Deno.env.get('GEMINI_API_KEY')
    if (!openrouterKey && !groqKey && !geminiKey) {
      throw new Error('No hay ninguna IA configurada (falta OPENROUTER_API_KEY, GROQ_API_KEY o GEMINI_API_KEY en Supabase Secrets).')
    }

    const emojiTipo = tipo === 'casa' ? '🏡' : tipo === 'departamento' ? '🏢' : tipo === 'local' ? '🏪' : tipo === 'terreno' ? '🌄' : '🏠'
    const tipoLabel = tipo === 'casa' ? 'Casa' : tipo === 'departamento' ? 'Departamento' : tipo === 'local' ? 'Local' : tipo === 'terreno' ? 'Terreno' : 'Propiedad'
    const opLabel = operacion === 'renta' ? 'en Renta' : 'en Venta'
    const precioFmt = precio ? `$${parseInt(precio).toLocaleString('es-MX')} MXN` : null

    const lineasDatos: string[] = []
    if (recamaras)        lineasDatos.push(`🛏️ ${recamaras} recámara${recamaras > 1 ? 's' : ''}`)
    if (banos)            lineasDatos.push(`🚿 ${banos} baño${banos > 1 ? 's completos' : ' completo'}${mediosBanos ? ` + ${mediosBanos} medio baño${mediosBanos > 1 ? 's' : ''}` : ''}`)
    if (estacionamientos) lineasDatos.push(`🚗 ${estacionamientos} estacionamiento${estacionamientos > 1 ? 's' : ''}`)

    // Al azar y no derivado de la propiedad: lo que se busca es repartir las
    // plantillas entre el inventario, no que una propiedad siempre reciba la
    // misma. Si el asesor vuelve a tocar "mejorar descripción", le toca otro
    // armazón, que es justo lo deseable.
    const t = PLANTILLAS[Math.floor(Math.random() * PLANTILLAS.length)]

    // Concordancia: casa y propiedad son femeninas; departamento, local y
    // terreno, masculinos. Sin esto salía "Ven a conocer esta departamento".
    const fem = tipo === 'casa' || !['departamento', 'local', 'terreno'].includes(tipo)
    const cierreResuelto = t.cierre
      .replace(/\{TIPO\}/g, tipoLabel.toLowerCase())
      .replace(/\{ESTE\}/g, fem ? 'esta' : 'este')
      .replace(/\{LO\}/g, fem ? 'la' : 'lo')

    const prompt = `Eres un experto copywriter inmobiliario en México. Genera una descripción profesional para esta propiedad.

DATOS (usa estos números exactos, no inventes):
- Tipo: ${tipoLabel} ${opLabel}
- Zona: ${direccion || 'No especificada'}
- Precio: ${precioFmt || 'Consultar'}
- M² de construcción: ${m2 ? `${m2} m²` : 'No especificado'}
- M² de terreno: ${m2Terreno ? `${m2Terreno} m²` : 'No especificado'}
- Recámaras: ${recamaras ?? 'No especificado'}
- Baños completos: ${banos ?? 'No especificado'}
- Medios baños: ${mediosBanos ?? 0}
- Estacionamientos: ${estacionamientos ?? 'No especificado'}
- Descripción original: ${descripcion || '(sin descripción)'}

⛔ REGLAS ESTRICTAS (OBLIGATORIAS — la descripción se rechaza si las incumples):
1. NUNCA incluyas nombres de inmobiliarias, agencias, marcas, asesores, brokers ni nombres de personas. Aunque aparezcan en la descripción original, elimínalos por completo.
2. NUNCA incluyas números de teléfono, WhatsApp, claves/códigos de propiedad (EB-XXXX, VR-XXXX, MLS, folios), correos, sitios web ni enlaces.
3. NUNCA hables de comisiones, "comparto comisión", porcentajes de comisión, honorarios ni acuerdos entre asesores. Omite por completo cualquier mención.
4. En el texto libre (las secciones de prosa: ✨, distribución, equipamiento, amenidades y 📍) NO escribas cifras numéricas: nada de precios, metros, cantidades de recámaras/baños ni años. Los únicos números permitidos en toda la respuesta son los de las líneas de datos estructurados (el precio, 📐 Construcción, 🛏️/🚿/🚗) que se generan abajo con los datos exactos. La prosa describe cualidades, no números.
5. La descripción debe ser exclusivamente sobre la propiedad: sus espacios, acabados, ambiente y entorno. Nada de información de contacto, condiciones comerciales ni terceros.
6. EMOJIS — regla crítica: cada emoji debe representar visualmente lo que dice su línea (🍳 cocina, 🛋️ sala, 🌳 jardín, 🚗 estacionamiento, 🏊 alberca, 🏋️ gimnasio, 🔒 seguridad, etc.). NUNCA uses el mismo emoji más de una vez en toda la descripción, salvo 🛏️ cuando hay varias recámaras distintas. Varía los emojis; no pongas ✨ o 🏠 repetidamente.
7. TRATO DE USTED en todo el texto. Nada de "descubre", "ven", "tu hogar": va "descubra", "venga", "su hogar". Es un anuncio formal, no un mensaje entre amigos.
8. Si abajo aparece la línea "🏷️ Modelo: …", CONSÉRVALA TAL CUAL y EXACTAMENTE en su lugar: justo DEBAJO de la línea del precio. No la muevas al final ni a otra sección, no la borres ni la modifiques.
9. NO INVENTES NADA. Cada espacio, acabado, instalación o amenidad que escribas tiene que estar dicho en la "Descripción original". Si la descripción original no menciona cocina, no escribas cocina. Si no menciona jardín, no escribas jardín. Si no menciona clóset, no escribas clóset. NO completes la lista con lo que suele traer una propiedad así, NO deduzcas "lo típico" y NO rellenes para que el anuncio se vea más largo: una descripción corta y verdadera está bien, una larga con cosas supuestas se rechaza y se borra.
10. UBICACIÓN — OBLIGATORIO: en la sección 📍 CONSERVA TODAS las referencias de ubicación que trae la descripción original: colonia, fraccionamiento, privada o coto, avenidas y vialidades, y CADA lugar cercano que nombre (estadio, plazas, centros comerciales, supermercados, hospitales, escuelas y universidades, parques industriales, aeropuerto, central de autobuses, etc.), con su nombre propio tal cual ("cerca del Estadio Corregidora", "a unos minutos de Plaza Antea", "sobre Bernardo Quintana"). No omitas ninguna: los clientes buscan casas por esos lugares. Como en la prosa no van números, "a 5 minutos de" se escribe "a unos minutos de". Lo que NO está en la descripción original no lo agregues: no afirmes que hay cerca algo que no dice.
11. En la sección ✨ describe el carácter y para quién es, con lo que ya se sabe. No le atribuyas espacios, acabados ni amenidades que no estén en la descripción original.

Responde ÚNICAMENTE con la descripción en este formato exacto:

${emojiTipo} ${tipoLabel} ${opLabel}${direccion ? ` en ${direccion}` : ''}

${t.precio}${precioFmt || 'Consultar precio'}${modelo && String(modelo).trim() ? `\n🏷️ Modelo: ${String(modelo).trim()}` : ''}
${lineasDatos.length ? '\n' + lineasDatos.join('\n') : ''}${m2 ? `\n📐 Construcción: ${m2} m²` : ''}${m2Terreno ? `\n🌐 Terreno: ${m2Terreno} m²` : ''}

✨ [2-3 oraciones atractivas: qué hace especial esta propiedad, para quién es ideal. Sin números, sin nombres de inmobiliarias/personas, sin comisiones]

${tipo !== 'terreno' ? `[INSTRUCCIÓN CRÍTICA: las TRES secciones de lista que siguen (espacios, equipamiento y amenidades) se escriben SOLO con lo que la descripción original menciona, y se omiten por completo si no menciona nada de eso. Omitir una sección significa no escribir ni su encabezado ni una sola línea debajo: se pasa directo a la siguiente. NUNCA inventes una línea para que una sección no quede vacía, y NUNCA escribas un encabezado sin líneas. Si la descripción original no describe la propiedad, lo correcto es pasar del ✨ directo al 📍.]

[SI la descripción original menciona espacios interiores, escribe exactamente:
${t.distribucion}

(una línea por espacio, cada una con un emoji que represente ESE espacio, y SOLO los espacios que la descripción original nombra)
(línea en blanco)]

[SI la descripción original menciona equipamiento o instalaciones, escribe exactamente:
${t.equipo}

(una línea por elemento, SOLO los que la descripción original nombra)
(línea en blanco)]

[SI la descripción original menciona amenidades, escribe exactamente:
${t.amenidades}

(una línea por amenidad, SOLO las que la descripción original nombra)
(línea en blanco)]
` : ''}📍 [2-4 oraciones sobre la ubicación: la zona que aparece en "Zona" y TODAS las referencias de ubicación de la descripción original (colonia/fraccionamiento, vialidades y cada lugar cercano con su nombre propio). Si NO nombra lugares, no los inventes. Sin números, sin nombres de inmobiliarias/personas, sin teléfonos]

📲 ${cierreResuelto}`

    // El modelo NO es la última palabra. Antes de devolver nada se comprueba
    // que cada línea de las listas hable de algo que el asesor escribió; lo
    // que no tiene respaldo se borra. Así, aunque un modelo desobedezca la
    // regla 9 (o lo cambien por otro mañana), la ficha no afirma nada que
    // nadie dijo.
    const entregar = (texto: string, modelo: string): Response => {
      const r = quitarInventado(texto, descripcion ?? '', [t.distribucion, t.equipo, t.amenidades])
      if (r.quitadas.length) {
        console.warn(`[mejorar-descripcion] ${modelo}: ${r.quitadas.length} linea(s) sin respaldo en la descripcion original -> ${r.quitadas.join(' | ')}`)
      }
      // Las referencias de ubicación de la original ("cerca del Estadio
      // Corregidora") NUNCA se pierden: el bot de WhatsApp busca casas por
      // ellas. Las que la IA omitió se agregan en una línea "📍 Cerca de: …".
      const faltan = referenciasUbicacion(descripcion ?? '').filter(ref => !mencionada(ref, r.texto))
      let final = r.texto
      if (faltan.length) {
        console.warn(`[mejorar-descripcion] ${modelo}: se reponen ${faltan.length} referencia(s) de ubicacion -> ${faltan.join(' | ')}`)
        const linea = `📍 Cerca de: ${faltan.join(', ')}.`
        const ls = final.split('\n')
        const i = ls.findIndex(l => /^\s*📲/u.test(l))
        if (i >= 0) ls.splice(i, 0, linea, '')
        else ls.push('', linea)
        final = ls.join('\n')
      }
      return new Response(JSON.stringify({ texto: final, modelo, quitadas: r.quitadas, ubicaciones_repuestas: faltan }), { headers: CORS })
    }

    const errores: string[] = []

    // 1) Groq primero. 16/dic/2026: los 3 modelos :free de OpenRouter fallaban
    //    ~30 veces al día (429 / respuesta vacía) y cada descripción perdía
    //    segundos probándolos antes de llegar aquí, que sí responde.
    if (groqKey) {
      for (const mdl of MODELOS_GROQ) {
        const r = await llamarGroq(groqKey, mdl, prompt)
        if (r.ok) return entregar(r.texto!, `groq/${mdl}`)
        errores.push(`groq/${mdl}: ${r.err}`)
        console.warn(`[mejorar-descripcion] groq ${mdl} fallo (${r.status}): ${r.err}`)
      }
    }

    // 2) Gemini (respaldo; se prueban varios nombres de modelo)
    if (geminiKey) {
      for (const mdl of MODELOS_GEMINI) {
        const g = await llamarGemini(geminiKey, mdl, prompt)
        if (g.ok) return entregar(g.texto!, `gemini/${mdl}`)
        errores.push(`gemini/${mdl}: ${g.err}`)
        console.warn(`[mejorar-descripcion] gemini ${mdl} fallo: ${g.err}`)
      }
    }

    // 3) OpenRouter (respaldo: sus modelos gratis andan saturados casi siempre)
    if (openrouterKey) {
      for (const mdl of MODELOS_OPENROUTER) {
        const r = await llamarOpenRouter(openrouterKey, mdl, prompt)
        if (r.ok) return entregar(r.texto!, mdl)
        errores.push(`openrouter/${mdl}: ${r.err}`)
        console.warn(`[mejorar-descripcion] openrouter ${mdl} fallo (${r.status}): ${r.err}`)
      }
    }

    // 4) Cloudflare Workers AI (cuota gratis diaria, cuenta independiente).
    const cfCuenta = Deno.env.get('CF_ACCOUNT_ID'), cfToken = Deno.env.get('CF_API_TOKEN')
    if (cfCuenta && cfToken) {
      const mdl = '@cf/meta/llama-3.3-70b-instruct-fp8-fast'
      try {
        const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${cfCuenta}/ai/v1/chat/completions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfToken}` },
          body: JSON.stringify({ model: mdl, messages: [{ role: 'user', content: prompt }], temperature: 0.7, max_tokens: 4096 }),
        })
        const j = await res.json().catch(() => null)
        const texto = j?.choices?.[0]?.message?.content
        if (res.ok && typeof texto === 'string' && texto.trim()) return entregar(texto.trim(), `cloudflare/${mdl}`)
        errores.push(`cloudflare/${mdl}: ${res.status} ${JSON.stringify(j?.errors ?? j?.error ?? '').slice(0, 160)}`)
      } catch (e) {
        errores.push(`cloudflare/${mdl}: ${e instanceof Error ? e.message : String(e)}`)
      }
    }

    throw new Error(`Todos los modelos de IA agotaron sus créditos o fallaron. Se reintenta mañana (las cuotas gratis se reinician cada día). Detalle: ${errores.join(' | ')}`)

  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error('[mejorar-descripcion]', msg)
    return new Response(JSON.stringify({ error: msg }), {
      status: 500,
      headers: CORS,
    })
  }
})

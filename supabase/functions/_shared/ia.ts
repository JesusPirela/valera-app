// Fila de proveedores de IA gratuitos (10/dic/2026), compartida por valera-ai
// y revisar-modelos-ia.
//
// Todos hablan el mismo formato (chat/completions compatible con OpenAI). Si
// uno falla o se satura, se pasa al siguiente. El orden importa por
// PRIVACIDAD: valera-ai manda datos internos, así que van primero los que no
// usan lo que reciben para entrenar (Groq, Cloudflare); Gemini y OpenRouter
// gratis, al final.
//
// Los modelos gratis desaparecen sin avisar (memoria reference_modelos_ia_caducan;
// el 10/dic Groq ya no tenía llama-3.3-70b-versatile). revisar-modelos-ia los
// prueba cada semana y avisa a los admins.

export type Proveedor = { nombre: string; url: string; key: string; modelo: string; vision: boolean }

export function proveedores(): Proveedor[] {
  const out: Proveedor[] = []
  const groq = Deno.env.get('GROQ_API_KEY')
  const cfCuenta = Deno.env.get('CF_ACCOUNT_ID'), cfToken = Deno.env.get('CF_API_TOKEN')
  const gemini = Deno.env.get('GEMINI_API_KEY')
  const openrouter = Deno.env.get('OPENROUTER_API_KEY')
  if (groq) {
    const url = 'https://api.groq.com/openai/v1/chat/completions'
    out.push({ nombre: 'groq', url, key: groq, modelo: 'openai/gpt-oss-120b', vision: false })
    out.push({ nombre: 'groq', url, key: groq, modelo: 'qwen/qwen3.8-27b', vision: false })
    out.push({ nombre: 'groq', url, key: groq, modelo: 'openai/gpt-oss-20b', vision: false })
  }
  if (cfCuenta && cfToken) {
    out.push({ nombre: 'cloudflare', url: `https://api.cloudflare.com/client/v4/accounts/${cfCuenta}/ai/v1/chat/completions`,
               key: cfToken, modelo: '@cf/meta/llama-3.3-70b-instruct-fp8-fast', vision: false })
  }
  if (gemini) {
    const url = 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions'
    out.push({ nombre: 'gemini', url, key: gemini, modelo: 'gemini-flash-latest', vision: true })
    out.push({ nombre: 'gemini', url, key: gemini, modelo: 'gemini-flash-lite-latest', vision: true })
  }
  if (openrouter) {
    const url = 'https://openrouter.ai/api/v1/chat/completions'
    // 10/dic: nemotron-3-super ya no es gratis; estos sí (revisar-modelos-ia).
    out.push({ nombre: 'openrouter', url, key: openrouter, modelo: 'nvidia/nemotron-3.5-super-vl:free', vision: true })
    out.push({ nombre: 'openrouter', url, key: openrouter, modelo: 'nvidia/nemotron-3-ultra-550b-a55b:free', vision: false })
    out.push({ nombre: 'openrouter', url, key: openrouter, modelo: 'google/gemma-4-31b-it:free', vision: true })
  }
  return out
}

// Groq valida el esquema de las herramientas al pie de la letra y algunos
// modelos mandan null en los parámetros opcionales ("expected string, but got
// null"). Para Groq, los opcionales aceptan null.
function toolsPara(p: Proveedor, tools: any[] | undefined): any[] | undefined {
  if (!tools?.length || p.nombre !== 'groq') return tools
  return tools.map(t => {
    const f = structuredClone(t.function)
    const req = new Set<string>(f.parameters?.required ?? [])
    for (const [k, v] of Object.entries<any>(f.parameters?.properties ?? {})) {
      if (req.has(k) || !v.type) continue
      v.type = Array.isArray(v.type) ? [...new Set([...v.type, 'null'])] : [v.type, 'null']
      if (Array.isArray(v.enum)) v.enum = [...v.enum, null]
    }
    return { type: 'function', function: f }
  })
}

export async function llamarProveedor(
  p: Proveedor, messages: unknown[], opts: { tools?: any[]; maxTokens?: number; timeoutMs?: number } = {},
): Promise<{ ok: boolean; msg?: any; err?: string; uso?: { entrada: number; salida: number } }> {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 45_000)
  try {
    const tools = toolsPara(p, opts.tools)
    const res = await fetch(p.url, {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${p.key}` },
      body: JSON.stringify({
        model: p.modelo, messages,
        ...(tools?.length ? { tools, tool_choice: 'auto' } : {}),
        temperature: 0.3, max_tokens: opts.maxTokens ?? 4096,
        // gpt-oss "razona" antes de contestar; sin tope se puede gastar todo
        // el max_tokens pensando y devolver el texto vacío.
        ...(p.modelo.includes('gpt-oss') ? { reasoning_effort: 'low' } : {}),
      }),
    })
    const txt = await res.text()
    let json: any = null
    try { json = JSON.parse(txt) } catch { /* no era JSON */ }
    if (!res.ok) return { ok: false, err: `${res.status} ${(json?.error?.message ?? json?.errors?.[0]?.message ?? txt).toString().slice(0, 220)}` }
    const msg = json?.choices?.[0]?.message ?? json?.result?.choices?.[0]?.message
    if (!msg) return { ok: false, err: 'respuesta sin mensaje' }
    // Tokens que gastó (para el medidor de consumo). Todos los proveedores
    // compatibles con OpenAI lo mandan en usage.
    const u = json?.usage ?? json?.result?.usage
    const uso = u ? { entrada: Number(u.prompt_tokens ?? u.input_tokens ?? 0), salida: Number(u.completion_tokens ?? u.output_tokens ?? 0) } : undefined
    return { ok: true, msg, uso }
  } catch (e) {
    return { ok: false, err: e instanceof Error ? e.message : String(e) }
  } finally {
    clearTimeout(t)
  }
}

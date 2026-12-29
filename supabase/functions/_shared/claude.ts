// Claude (Anthropic) para el bot de campañas. Solo se usa si existe el secreto
// ANTHROPIC_API_KEY; si no, el bot sigue con los modelos gratuitos de ia.ts.
//
// Modelo por defecto: claude-haiku-5-5 (≈ $0.10 / $0.50 USD por millón de
// tokens de entrada / salida). BOT_MODELO_CLAUDE lo cambia (p. ej.
// claude-sonnet-5-5). Para respuestas cortas de WhatsApp el "pensamiento" va al
// mínimo: Haiku sin pensamiento, Sonnet con esfuerzo bajo.
import Anthropic from 'https://esm.sh/@anthropic-ai/sdk@1.25.0'

export const claudeDisponible = () => !!Deno.env.get('ANTHROPIC_API_KEY')
export const modeloClaude = () => Deno.env.get('BOT_MODELO_CLAUDE') || 'claude-haiku-5-5'

// Precio en USD por millón de tokens (entrada, salida). Para el medidor.
export const PRECIOS_CLAUDE: Record<string, [number, number]> = {
  'claude-haiku-5-5': [0.10, 0.50],
  'claude-sonnet-5-5': [2, 10],
}

let cliente: Anthropic | null = null

export async function llamarClaude(modelo: string, system: string, user: string, maxTokens: number, timeoutMs: number)
  : Promise<{ ok: boolean; texto?: string; err?: string; uso?: { entrada: number; salida: number }; modelo?: string }> {
  const apiKey = Deno.env.get('ANTHROPIC_API_KEY')
  if (!apiKey) return { ok: false, err: 'sin ANTHROPIC_API_KEY' }
  cliente ??= new Anthropic({ apiKey })
  const sonnet = modelo.startsWith('claude-sonnet')
  // deno-lint-ignore no-explicit-any
  const req: any = {
    model: modelo,
    max_tokens: maxTokens,
    system,
    messages: [{ role: 'user', content: user }],
    output_config: { effort: 'low' },
    // Haiku 5.5: el pensamiento se puede apagar (con esfuerzo high o menos).
    ...(sonnet ? {} : { thinking: { type: 'disabled' } }),
  }
  try {
    // Sonnet 5.5: si rechaza la petición, la API la reintenta sola con el
    // modelo de respaldo que elija ("default"). Haiku no tiene ese respaldo:
    // si rechaza, el bot pasa a los modelos gratuitos.
    // deno-lint-ignore no-explicit-any
    const r: any = sonnet
      ? await (cliente.beta.messages.create as any)({ ...req, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }, { timeout: timeoutMs })
      : await (cliente.messages.create as any)(req, { timeout: timeoutMs })
    if (r.stop_reason === 'refusal') return { ok: false, err: `rechazó (${r.stop_details?.category ?? 'sin categoría'})` }
    // deno-lint-ignore no-explicit-any
    const texto = (r.content ?? []).filter((b: any) => b.type === 'text').map((b: any) => b.text).join('').trim()
    if (!texto) return { ok: false, err: `sin texto (${r.stop_reason})` }
    const u = r.usage ?? {}
    return {
      ok: true, texto, modelo: r.model ?? modelo,
      uso: { entrada: Number(u.input_tokens ?? 0) + Number(u.cache_read_input_tokens ?? 0) + Number(u.cache_creation_input_tokens ?? 0), salida: Number(u.output_tokens ?? 0) },
    }
  } catch (e) {
    return { ok: false, err: e instanceof Error ? e.message.slice(0, 220) : String(e) }
  }
}

// ── Agente con herramientas ────────────────────────────────────────────────
// Claude decide qué buscar en el inventario (y lo repite si hace falta) antes
// de contestar. `ejecutar` corre cada herramienta en el código (base de datos
// real) y regresa el resultado. Máximo `rondas` idas y vueltas.
export type Herramienta = { name: string; description: string; input_schema: Record<string, unknown> }
export async function agenteClaude(opts: {
  modelo: string; system: string; user: string; herramientas: Herramienta[]
  ejecutar: (nombre: string, input: Record<string, unknown>) => Promise<unknown>
  maxTokens?: number; timeoutMs?: number; rondas?: number
}): Promise<{ ok: boolean; texto?: string; err?: string; uso: { entrada: number; salida: number }; modelo?: string; llamadas: string[] }> {
  const apiKey = Deno.env.get('ANTHROPIC_API_KEY')
  const uso = { entrada: 0, salida: 0 }
  const llamadas: string[] = []
  if (!apiKey) return { ok: false, err: 'sin ANTHROPIC_API_KEY', uso, llamadas }
  cliente ??= new Anthropic({ apiKey })
  const sonnet = opts.modelo.startsWith('claude-sonnet')
  // deno-lint-ignore no-explicit-any
  const mensajes: any[] = [{ role: 'user', content: opts.user }]
  try {
    for (let i = 0; i < (opts.rondas ?? 4); i++) {
      // deno-lint-ignore no-explicit-any
      const req: any = {
        model: opts.modelo, max_tokens: opts.maxTokens ?? 1000, system: opts.system,
        messages: mensajes, tools: opts.herramientas, output_config: { effort: 'low' },
        ...(sonnet ? {} : { thinking: { type: 'disabled' } }),
      }
      // deno-lint-ignore no-explicit-any
      const r: any = sonnet
        ? await (cliente.beta.messages.create as any)({ ...req, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }, { timeout: opts.timeoutMs ?? 20000 })
        : await (cliente.messages.create as any)(req, { timeout: opts.timeoutMs ?? 20000 })
      const u = r.usage ?? {}
      uso.entrada += Number(u.input_tokens ?? 0) + Number(u.cache_read_input_tokens ?? 0) + Number(u.cache_creation_input_tokens ?? 0)
      uso.salida += Number(u.output_tokens ?? 0)
      if (r.stop_reason === 'refusal') return { ok: false, err: 'rechazó', uso, llamadas }
      // deno-lint-ignore no-explicit-any
      const usos = (r.content ?? []).filter((b: any) => b.type === 'tool_use')
      if (r.stop_reason === 'tool_use' && usos.length) {
        mensajes.push({ role: 'assistant', content: r.content })
        // deno-lint-ignore no-explicit-any
        const resultados = await Promise.all(usos.map(async (b: any) => {
          llamadas.push(`${b.name}(${JSON.stringify(b.input).slice(0, 160)})`)
          let out: unknown
          try { out = await opts.ejecutar(b.name, b.input ?? {}) } catch (e) { out = { error: e instanceof Error ? e.message : String(e) } }
          return { type: 'tool_result', tool_use_id: b.id, content: JSON.stringify(out).slice(0, 12000) }
        }))
        mensajes.push({ role: 'user', content: resultados })
        continue
      }
      // deno-lint-ignore no-explicit-any
      const texto = (r.content ?? []).filter((b: any) => b.type === 'text').map((b: any) => b.text).join('').trim()
      if (!texto) return { ok: false, err: `sin texto (${r.stop_reason})`, uso, llamadas }
      return { ok: true, texto, uso, modelo: r.model ?? opts.modelo, llamadas }
    }
    return { ok: false, err: 'demasiadas rondas de herramientas', uso, llamadas }
  } catch (e) {
    return { ok: false, err: e instanceof Error ? e.message.slice(0, 220) : String(e), uso, llamadas }
  }
}

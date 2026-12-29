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

// Siguiente asesor de una pool, con PESOS: en bot_pools.miembros cada asesor
// aparece tantas veces como su peso ([Martin, Martin, Rubén] = Martin recibe
// el doble). Le toca al que tenga menos leads recibidos (últimos 30 días)
// en proporción a su peso; si empatan, al que hace más que no recibe uno.
// deno-lint-ignore no-explicit-any
export async function siguienteDePool(db: any, poolId: string): Promise<string | null> {
  const { data: pool } = await db.from('bot_pools').select('miembros').eq('id', poolId).maybeSingle()
  const lista = ((pool?.miembros ?? []) as string[])
  if (!lista.length) return null
  const peso = new Map<string, number>()
  for (const m of lista) peso.set(m, (peso.get(m) ?? 0) + 1)
  const ids = [...peso.keys()]
  const desde = new Date(Date.now() - 30 * 86400_000).toISOString()
  const { data: asig } = await db.from('bot_conversaciones').select('asignado_a, asignado_at')
    .in('asignado_a', ids).gte('asignado_at', desde).limit(5000)
  const cuenta = new Map<string, number>(), ultimo = new Map<string, number>()
  for (const a of (asig ?? []) as { asignado_a: string; asignado_at: string }[]) {
    cuenta.set(a.asignado_a, (cuenta.get(a.asignado_a) ?? 0) + 1)
    ultimo.set(a.asignado_a, Math.max(ultimo.get(a.asignado_a) ?? 0, Date.parse(a.asignado_at)))
  }
  ids.sort((a, b) => ((cuenta.get(a) ?? 0) / peso.get(a)!) - ((cuenta.get(b) ?? 0) / peso.get(b)!) || (ultimo.get(a) ?? 0) - (ultimo.get(b) ?? 0))
  return ids[0]
}

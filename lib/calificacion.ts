// Nivel de interés SUGERIDO (alto / medio / bajo), con su porqué.
//
// Manda siempre el del asesor: esto solo se enseña donde nivel_interes está
// vacío, y él lo confirma con un toque. Es una regla fija, sin IA.
//
// Versión 2 (29/dic/2026). Pesos revisados con 3,132 clientes:
//   · Crédito: compró el 9% de los de contado, 4% de Infonavit, 1% sin dato.
//   · Presupuesto y zona ya NO suman: casi 9 de cada 10 los tienen.
//   · "Ha respondido" ya NO suma: solo 35 clientes lo tenían marcado.
//   · Lo reciente se mide con el último contacto real, no con updated_at (que
//     cambia con cualquier edición de la ficha).
// Eran solo 60 compras: son pistas, no una prueba. Por eso cada sugerencia se
// guarda (calificaciones_sugeridas) para poder comprobar si acierta. Si cambias
// los pesos, sube VERSION: así no se mezclan los resultados.

export const VERSION_CALIFICACION = 2

export type Nivel = 'alto' | 'medio' | 'bajo'
export type Sugerencia = { nivel: Nivel; puntos: number | null; porque: string[] }

export type DatosCalificacion = {
  estado: string | null
  presupuesto?: string | null
  zona_busqueda?: string | null
  tipo_credito?: string | null
  fecha_mudanza?: string | null
  created_at?: string | null
}

const ETAPA: Record<string, { puntos: number; texto?: string }> = {
  cita_por_agendar: { puntos: 2, texto: 'quiere agendar cita' },
  cita_a_futuro: { puntos: 1, texto: 'piensa visitar más adelante' },
  buscando_opciones: { puntos: 1, texto: 'ya está viendo opciones' },
  primer_contacto: { puntos: 0 },
  por_perfilar: { puntos: 0 },
}

const CREDITO: Record<string, string> = {
  contado: 'paga de contado', infonavit: 'crédito Infonavit',
  fovisste: 'crédito Fovissste', bancario: 'crédito bancario',
}

const lleno = (v: string | null | undefined) => !!v && v.trim().length > 0

/**
 * `ultimoContacto`: fecha de la última llamada, WhatsApp o visita registrada;
 * null si no hay ninguna; undefined si todavía no se sabe (no puntúa).
 */
export function interesSugerido(
  c: DatosCalificacion, ultimoContacto?: string | null, ahora = Date.now(),
): Sugerencia | null {
  const etapa = c.estado ?? ''
  if (etapa === 'cita_agendada') return { nivel: 'alto', puntos: null, porque: ['tiene cita agendada'] }
  if (etapa === 'seguimiento_cierre') return { nivel: 'alto', puntos: null, porque: ['está en seguimiento de cierre'] }
  if (etapa === 'no_contesta') return { nivel: 'bajo', puntos: null, porque: ['no contesta'] }
  const base = ETAPA[etapa]
  if (!base) return null // compró, descartado, etc.
  // Sin saber nada de lo que busca no hay de dónde sugerir.
  if (!lleno(c.presupuesto) && !lleno(c.zona_busqueda) && !lleno(c.tipo_credito)) return null

  let p = base.puntos
  const porque: string[] = []
  const cred = (c.tipo_credito ?? '').trim()
  if (CREDITO[cred]) { p += cred === 'contado' ? 3 : 2; porque.push(CREDITO[cred]) }
  if (base.texto) porque.push(base.texto)
  if (lleno(c.fecha_mudanza)) { p += 1; porque.push('ya dijo cuándo se muda') }

  if (ultimoContacto !== undefined) {
    const ref = ultimoContacto ?? c.created_at
    const dias = ref ? Math.floor((ahora - new Date(ref).getTime()) / 86_400_000) : null
    if (dias != null && ultimoContacto && dias <= 7) { p += 1; porque.push('contacto esta semana') }
    else if (dias != null && dias > 45) {
      p -= 2
      porque.push(ultimoContacto ? `${dias} días sin contacto` : 'sin contacto registrado')
    }
  }
  return { nivel: p >= 4 ? 'alto' : p >= 2 ? 'medio' : 'bajo', puntos: p, porque }
}

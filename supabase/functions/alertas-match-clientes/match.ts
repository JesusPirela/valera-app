// Cruce propiedad nueva × clientes activos. Lógica pura (sin red) para poder
// probarla en seco con datos reales antes de mandar un solo aviso.
//
// Usa el MISMO intérprete de presupuesto y zonas que la sección
// "Propiedades para este cliente" (lib/match-propiedades.ts) y el mismo
// criterio que su nivel 1 en la RPC sugerir_propiedades: la zona pedida
// aparece en título o dirección Y el precio cae dentro del rango.
// Ojo: propiedades.zona es el ESTADO, no la colonia; por eso se busca en el
// texto (ver memoria project_propiedades_sugeridas).

import { parsePresupuesto, parseZonas } from '../../../lib/match-propiedades.ts'

export type Prop = {
  id: string; codigo: string | null; titulo: string | null; direccion: string | null
  precio: number; operacion: string; exclusiva: boolean | null
}
export type Cliente = {
  id: string; nombre: string | null; responsable_id: string
  tipo_operacion: string | null; presupuesto: string | null; zona_busqueda: string | null
  estado?: string | null; proximo_contacto?: string | null; created_at?: string | null
}
/** Un cliente dormido al que le cayó una propiedad: aviso de reactivación. */
export type Reactivacion = { userId: string; cliente: Cliente; prop: Prop; dias: number | null; otras: number }
export type Perfil = { id: string; role: string | null; activo: boolean | null }
export type Alerta = { userId: string; prop: Prop; clientes: Cliente[] }

const norm = (s: unknown): string =>
  (s ?? '').toString().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')

const ROLES_FUERA = new Set(['aliado_admin', 'aliado_agente'])

export function calcularAlertas(
  props: Prop[],
  clientes: Cliente[],
  perfiles: Map<string, Perfil>,
  descartadas: Set<string>, // `${cliente_id}:${propiedad_id}`
): Alerta[] {
  // El presupuesto y las zonas de cada cliente se interpretan una sola vez.
  const fichas = clientes.flatMap(c => {
    const op = c.tipo_operacion === 'renta' ? 'renta' : c.tipo_operacion === 'venta' ? 'venta' : null
    if (!op) return []
    const rango = parsePresupuesto(c.presupuesto, op)
    const zonas = parseZonas(c.zona_busqueda)
    if (!rango || !zonas.length) return []
    return [{ c, op, rango, zonas }]
  })

  const out: Alerta[] = []
  for (const p of props) {
    if (!(p.precio > 0)) continue
    const texto = norm(`${p.titulo ?? ''} ${p.direccion ?? ''}`)
    const porAsesor = new Map<string, Cliente[]>()
    for (const f of fichas) {
      if (f.op !== p.operacion) continue
      if (p.precio < f.rango.min || p.precio > f.rango.max) continue
      if (!f.zonas.some(z => texto.includes(z))) continue
      if (descartadas.has(`${f.c.id}:${p.id}`)) continue
      const perfil = perfiles.get(f.c.responsable_id)
      if (!perfil || perfil.activo === false || ROLES_FUERA.has(perfil.role ?? '')) continue
      // Un "nuevo" no ve las exclusivas: avisarle sería mandarlo a una ficha
      // que no puede abrir.
      if (p.exclusiva && perfil.role === 'nuevo') continue
      const lista = porAsesor.get(f.c.responsable_id) ?? []
      lista.push(f.c)
      porAsesor.set(f.c.responsable_id, lista)
    }
    for (const [userId, cs] of porAsesor) out.push({ userId, prop: p, clientes: cs })
  }
  return out
}

export function textoAviso(a: Alerta): { titulo: string; mensaje: string } {
  const n = a.clientes.length
  const precio = a.prop.precio >= 1000000
    ? `$${(a.prop.precio / 1000000).toFixed(a.prop.precio % 1000000 === 0 ? 0 : 2).replace(/\.?0+$/, '')}M`
    : `$${Math.round(a.prop.precio / 1000)}k`
  const nombres = a.clientes.map(c => (c.nombre ?? 'Sin nombre').trim().split(/\s+/).slice(0, 2).join(' '))
  const para = nombres.length <= 3
    ? nombres.join(', ')
    : `${nombres.slice(0, 3).join(', ')} y ${nombres.length - 3} más`
  return {
    titulo: `🏡 ${a.prop.codigo ?? 'Nueva propiedad'} le queda a ${n === 1 ? 'tu cliente' : `${n} clientes tuyos`}`,
    mensaje: `${(a.prop.titulo ?? 'Propiedad nueva').trim()} · ${precio}. Zona y presupuesto coinciden con: ${para}.`,
  }
}

// ── Reactivación ──────────────────────────────────────────────────────────
// Un cliente está DORMIDO si nadie lo ha contactado en DIAS_DORMIDO días (o
// está en "no contesta") y no tiene un próximo contacto ya programado. A esos,
// una propiedad que les queda es el mejor pretexto para volver a escribirles,
// así que en vez del aviso normal de match se manda uno de reactivación.
export const DIAS_DORMIDO = 21

/**
 * Saca de las alertas los clientes dormidos y arma un aviso de reactivación
 * por cliente (con la primera propiedad que le quedó; las demás se cuentan).
 *
 * - `ultimoContacto`: última interacción de cada cliente (ISO), si tiene.
 * - `enEspera`: clientes que ya recibieron un aviso de reactivación hace poco.
 * - `cupo`: cuántos avisos de reactivación le quedan HOY a cada asesor. Pasado
 *   el cupo, el cliente se queda en el aviso normal de match: no se pierde.
 */
export function separarReactivaciones(
  alertas: Alerta[],
  ultimoContacto: Map<string, string>,
  enEspera: Set<string>,
  cupo: Map<string, number>,
  ahora = Date.now(),
): { reactivar: Reactivacion[]; resto: Alerta[] } {
  const limite = ahora - DIAS_DORMIDO * 864e5
  const dormido = (c: Cliente): number | null | false => {
    if (c.proximo_contacto && +new Date(c.proximo_contacto) > ahora) return false
    const ult = ultimoContacto.get(c.id) ?? null
    const ref = ult ?? c.created_at ?? null
    const dias = ref ? Math.floor((ahora - +new Date(ref)) / 864e5) : null
    if (c.estado === 'no_contesta') return ult && +new Date(ult) > limite ? null : dias
    if (!ref || +new Date(ref) > limite) return false
    return dias
  }
  const porCliente = new Map<string, Reactivacion>()
  const restante = new Map(cupo)
  for (const a of alertas) {
    for (const c of a.clientes) {
      const ya = porCliente.get(c.id)
      if (ya) { ya.otras++; continue }
      if (enEspera.has(c.id)) continue
      const d = dormido(c)
      if (d === false) continue
      const queda = restante.get(a.userId) ?? 0
      if (queda <= 0) continue
      restante.set(a.userId, queda - 1)
      porCliente.set(c.id, { userId: a.userId, cliente: c, prop: a.prop, dias: d, otras: 0 })
    }
  }
  const resto = alertas
    .map(a => ({ ...a, clientes: a.clientes.filter(c => !porCliente.has(c.id)) }))
    .filter(a => a.clientes.length > 0)
  return { reactivar: [...porCliente.values()], resto }
}

export function textoReactivar(r: Reactivacion): { titulo: string; mensaje: string } {
  const nombre = (r.cliente.nombre ?? 'tu cliente').trim().split(/\s+/).slice(0, 2).join(' ')
  const precio = r.prop.precio >= 1000000
    ? `$${(r.prop.precio / 1000000).toFixed(2).replace(/\.?0+$/, '')}M`
    : `$${Math.round(r.prop.precio / 1000)}k`
  const desde = r.cliente.estado === 'no_contesta' && (r.dias == null || r.dias < DIAS_DORMIDO)
    ? 'Está en "no contesta"'
    : r.dias != null ? `Lleva ${r.dias} días sin contacto` : 'Lleva semanas sin contacto'
  return {
    titulo: `🔥 Oportunidad para reactivar a ${nombre}`,
    mensaje: `${desde} y acaba de entrar ${r.prop.codigo ?? 'una propiedad'} · ${(r.prop.titulo ?? '').trim()} · ${precio}, ` +
      `en su zona y presupuesto${r.otras ? ` (y ${r.otras} más)` : ''}. Es el pretexto perfecto para escribirle hoy.`,
  }
}

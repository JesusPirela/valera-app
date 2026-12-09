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
}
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

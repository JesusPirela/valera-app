// "Colección en un toque": la app propone hasta 5 propiedades para un cliente y
// deja lista la colección. Es solo un punto de partida: en la pantalla de la
// colección el asesor quita, agrega y cambia el mensaje antes de mandarla.
//
// Son reglas fijas con los datos de su ficha (sin IA). No inventa: si en su zona
// hay 2, propone 2; solo sale de su zona cuando ahí no hay nada, y lo avisa.
import { supabase } from './supabase'
import { parsePresupuesto, parseZonas } from './match-propiedades'
import { elegirParaColeccion, mensajeColeccion, recamarasEnNotas, type LoQueBusca, type Sugerencia } from './coleccion-reglas'
// El mismo mapa de zonas del bot: entiende "zona_sur_(milenio,_mirador)".
import { resolverZona } from '../supabase/functions/bot-campania/zonas'

export type { Sugerencia }

/** Lo que dice la ficha → textos a buscar en el título y la dirección. */
export function terminosDeZona(zona: string | null | undefined): string[] {
  const t = (zona ?? '').replace(/_/g, ' ').trim()
  if (!t) return []
  const r = resolverZona(t)
  return r.reconocida ? r.principales : parseZonas(t)
}

/** sugerir_propiedades sin las de inventario interno (Lonas), que no se mandan. */
export async function pedirSugerencias(p: {
  clienteId: string; min: number; max: number; zonas: string[]; operacion: 'venta' | 'renta'; limite?: number
}): Promise<Sugerencia[]> {
  const { data, error } = await supabase.rpc('sugerir_propiedades', {
    p_cliente_id: p.clienteId, p_min: p.min, p_max: p.max, p_zonas: p.zonas,
    p_operacion: p.operacion, p_limite: p.limite ?? 36,
  })
  if (error) throw new Error(error.message)
  const lista = (data ?? []) as Sugerencia[]
  if (!lista.length) return []
  const { data: extra, error: e2 } = await supabase.from('propiedades')
    .select('id, estado_mx').in('id', lista.map(s => s.id)).eq('es_inventario', false)
  if (e2) throw new Error(e2.message)
  const estados = new Map((extra ?? []).map((e: any) => [e.id as string, (e.estado_mx ?? null) as string | null]))
  return lista.filter(s => estados.has(s.id)).map(s => ({ ...s, estado_mx: estados.get(s.id) ?? null }))
}

export type OpcionesCliente = {
  nombre: string; zona: string | null; recamaras: number | null
  /** Para decirle al cliente por qué le queda cada una. */
  busca: LoQueBusca
  opciones: Sugerencia[]
  /** Por qué no hay opciones, para decírselo al asesor. */
  falta: 'presupuesto' | null
}

/** Las opciones de un cliente según su ficha, sin las que ya le mandaste. */
export async function opcionesParaCliente(clienteId: string): Promise<OpcionesCliente> {
  const { data: cl, error } = await supabase.from('clientes')
    .select('nombre, presupuesto, zona_busqueda, tipo_operacion, notas').eq('id', clienteId).maybeSingle()
  if (error || !cl) throw new Error(error?.message ?? 'No se encontró al cliente.')
  const operacion = cl.tipo_operacion === 'renta' ? 'renta' : 'venta'
  const recamaras = recamarasEnNotas(cl.notas)
  const rango = parsePresupuesto(cl.presupuesto, operacion)
  // Con un solo número parsePresupuesto abre un margen (de 0.75 a 1.1): para
  // decir "entra en tu presupuesto" cuenta el número que dijo.
  const conMargen = !!rango && Math.abs(rango.max / rango.min - 1.1 / 0.75) < 0.001
  const tope = rango ? Math.round(conMargen ? rango.max / 1.1 : rango.max) : null
  const base = {
    nombre: cl.nombre as string, zona: (cl.zona_busqueda ?? null) as string | null, recamaras,
    busca: { operacion, tope, terminos: terminosDeZona(cl.zona_busqueda), recamaras } as LoQueBusca,
  }
  if (!rango) return { ...base, opciones: [], falta: 'presupuesto' }

  const pedir = (min: number) => pedirSugerencias({ clienteId, min, max: rango.max, zonas: terminosDeZona(cl.zona_busqueda), operacion, limite: 60 })
  const [lista, previas] = await Promise.all([
    pedir(rango.min),
    supabase.from('coleccion_items').select('propiedad_id, colecciones!inner(cliente_id)').eq('colecciones.cliente_id', clienteId),
  ])
  // La búsqueda trae las 60 más baratas: si se llenó, se pide también la mitad
  // alta de su presupuesto para no proponerle solo lo de abajo.
  if (lista.length >= 50) {
    const ya = new Set(lista.map(s => s.id))
    lista.push(...(await pedir((rango.min + rango.max) / 2)).filter(s => !ya.has(s.id)))
  }
  const mandadas = new Set((previas.data ?? []).map((i: any) => i.propiedad_id))
  return { ...base, opciones: lista.filter(s => !mandadas.has(s.id)), falta: null }
}

export type ResultadoColeccion = { id: string; otraZona: boolean } | { error: string }

/** Crea la colección con esas propiedades. Si algo falla, no deja una vacía. */
export async function crearColeccionCon(d: {
  clienteId: string; nombre: string; titulo: string; mensaje: string | null; propiedades: string[]
}): Promise<{ id: string } | { error: string }> {
  const { data, error } = await supabase.rpc('crear_coleccion', {
    p_titulo: d.titulo, p_cliente_id: d.clienteId, p_cliente_nombre: d.nombre, p_mensaje: d.mensaje,
  })
  // La función regresa { id, token }, no el id suelto.
  const id = (data as { id?: string } | null)?.id
  if (error || !id) return { error: error?.message ?? 'sin respuesta' }
  const { error: e2 } = await supabase.from('coleccion_items')
    .insert(d.propiedades.map((propiedad_id, orden) => ({ coleccion_id: id, propiedad_id, orden })))
  if (e2) {
    await supabase.rpc('eliminar_coleccion', { p_id: id })
    return { error: e2.message }
  }
  return { id }
}

export async function coleccionEnUnToque(clienteId: string): Promise<ResultadoColeccion> {
  try {
    const o = await opcionesParaCliente(clienteId)
    if (o.falta === 'presupuesto') return { error: 'A este cliente le falta el presupuesto en su ficha (o no se entiende). Ponlo y vuelve a intentar, o elige tú las propiedades.' }
    const elegidas = elegirParaColeccion(o.opciones, { recamaras: o.recamaras })
    if (!elegidas.length) return { error: 'No encontré propiedades nuevas para lo que busca. Puedes elegirlas tú o cambiar su zona o presupuesto.' }
    const otraZona = elegidas.every(e => e.nivel === 3)
    const r = await crearColeccionCon({
      clienteId, nombre: o.nombre, titulo: 'Propiedades seleccionadas para ti',
      mensaje: mensajeColeccion(o.nombre), propiedades: elegidas.map(e => e.id),
    })
    return 'error' in r ? { error: 'No se pudo crear la colección: ' + r.error } : { id: r.id, otraZona }
  } catch (e) {
    return { error: 'No se pudo armar la colección: ' + (e instanceof Error ? e.message : String(e)) }
  }
}

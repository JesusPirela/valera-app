// Avisa al asesor cuando se sube una propiedad que le queda a uno de sus
// clientes (zona pedida + presupuesto). Cron cada 10 min.
//
// - Cada propiedad se revisa UNA vez (tabla alertas_match_props), el día que
//   aparece en el catálogo, aunque se haya creado antes (inventario).
// - Solo de 8 a 21 h de México: fuera de esa hora no se procesa nada y lo
//   pendiente sale en la mañana. A nadie le sirve un push a las 3 am.
// - Si en una misma vuelta a un asesor le tocan varias propiedades, le llega
//   UN aviso con todas. Medido en seco (9/dic/2026, 10 días): 701 avisos
//   sueltos, con un asesor recibiendo 78 por las tandas de 40-50 propiedades
//   que se suben de golpe.
// - { "dry": true, "dias": 10 } calcula sin escribir nada (solo admin).

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import {
  calcularAlertas, DIAS_DORMIDO, separarReactivaciones, textoAviso, textoReactivar,
  type Alerta, type Cliente, type Perfil, type Prop,
} from './match.ts'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-sync-secret',
  'Content-Type': 'application/json',
}
const MAX_PROPS_POR_VUELTA = 80

async function todas<T>(q: (desde: number, hasta: number) => PromiseLike<{ data: T[] | null; error: any }>): Promise<T[]> {
  const out: T[] = []
  for (let i = 0; ; i += 1000) {
    const { data, error } = await q(i, i + 999)
    if (error) throw new Error(error.message)
    out.push(...(data ?? []))
    if (!data || data.length < 1000) return out
  }
}

/** Medianoche de hoy en la Ciudad de México, como ISO (UTC). */
function inicioDiaMX(): string {
  const inicioDia = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Mexico_City' }))
  inicioDia.setHours(0, 0, 0, 0)
  const offset = Date.now() - new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Mexico_City' })).getTime()
  return new Date(inicioDia.getTime() + offset).toISOString()
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  try {
    const url = Deno.env.get('SUPABASE_URL')!
    const db = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
    const body = await req.json().catch(() => ({}))

    // Autorización: cron (secreto) o admin (JWT).
    let ok = req.headers.get('x-sync-secret') === Deno.env.get('SYNC_SECRET')
    if (!ok) {
      const asUser = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
        global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
      })
      const { data: { user } } = await asUser.auth.getUser()
      if (user) {
        const { data } = await db.from('profiles').select('role').eq('id', user.id).maybeSingle()
        ok = data?.role === 'admin'
      }
    }
    if (!ok) return new Response(JSON.stringify({ error: 'No autorizado' }), { status: 401, headers: CORS })

    const dry = body?.dry === true
    if (!dry) {
      const hora = Number(new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Mexico_City', hour: 'numeric', hourCycle: 'h23',
      }).format(new Date()))
      if (hora < 8 || hora >= 21) return new Response(JSON.stringify({ ok: true, fuera_de_horario: true }), { headers: CORS })
    }

    // ── Propiedades por revisar ───────────────────────────────────────────
    let props: Prop[]
    if (dry) {
      const dias = Math.min(Math.max(Number(body?.dias) || 7, 1), 30)
      const { data, error } = await db.from('propiedades')
        .select('id, codigo, titulo, direccion, precio, operacion, exclusiva')
        .eq('estado', 'disponible').eq('es_inventario', false)
        .gte('created_at', new Date(Date.now() - dias * 864e5).toISOString())
      if (error) throw new Error(error.message)
      props = (data ?? []) as Prop[]
    } else {
      const { data, error } = await db.from('propiedades')
        .select('id, codigo, titulo, direccion, precio, operacion, exclusiva')
        .eq('estado', 'disponible').eq('es_inventario', false)
        .gte('created_at', new Date(Date.now() - 90 * 864e5).toISOString())
        .order('created_at', { ascending: true })
      if (error) throw new Error(error.message)
      const ids = (data ?? []).map(p => p.id)
      const hechas = new Set<string>()
      for (let i = 0; i < ids.length; i += 300) {
        const { data: h } = await db.from('alertas_match_props').select('propiedad_id').in('propiedad_id', ids.slice(i, i + 300))
        for (const r of h ?? []) hechas.add(r.propiedad_id)
      }
      props = ((data ?? []) as Prop[]).filter(p => !hechas.has(p.id)).slice(0, MAX_PROPS_POR_VUELTA)
    }
    props = props.map(p => ({ ...p, precio: Number(p.precio) }))
    if (!props.length) return new Response(JSON.stringify({ ok: true, propiedades: 0 }), { headers: CORS })

    // ── Clientes, perfiles y descartadas ──────────────────────────────────
    const clientes = await todas<Cliente>((a, b) => db.from('clientes')
      .select('id, nombre, responsable_id, tipo_operacion, presupuesto, zona_busqueda, estado, proximo_contacto, created_at')
      .is('eliminado_at', null).not('responsable_id', 'is', null)
      .not('estado', 'in', '(compro,compro_externo,descartado)')
      .not('presupuesto', 'is', null).not('zona_busqueda', 'is', null)
      .order('id').range(a, b))
    const perfiles = await todas<Perfil>((a, b) => db.from('profiles').select('id, role, activo').order('id').range(a, b))
    const desc = await todas<{ cliente_id: string; propiedad_id: string }>((a, b) => db.from('sugerencias_descartadas')
      .select('cliente_id, propiedad_id').in('propiedad_id', props.map(p => p.id)).order('cliente_id').range(a, b))

    const todasLasAlertas = calcularAlertas(
      props, clientes,
      new Map(perfiles.map(p => [p.id, p])),
      new Set(desc.map(d => `${d.cliente_id}:${d.propiedad_id}`)),
    )

    // ── Reactivación: los clientes DORMIDOS van aparte ────────────────────
    // Una propiedad que le queda a alguien que nadie ha contactado en 3
    // semanas es el pretexto para volver a escribirle: le llega al asesor un
    // aviso propio (popup en la app, con el mensaje listo). Máximo
    // TOPE_REACTIVAR al día por asesor y uno por cliente cada ESPERA_DIAS
    // días; lo que no cabe se queda en el aviso normal de abajo.
    const TOPE_REACTIVAR = 3
    const ESPERA_DIAS = 14
    const candidatos = [...new Set(todasLasAlertas.flatMap(a => a.clientes.map(c => c.id)))]
    const ultimoContacto = new Map<string, string>()
    const enEspera = new Set<string>()
    for (let i = 0; i < candidatos.length; i += 200) {
      const trozo = candidatos.slice(i, i + 200)
      // La más reciente de cada cliente (último año; más atrás cuenta igual
      // que "nunca": la fecha de alta decide).
      const ints = await todas<{ cliente_id: string; created_at: string }>((a, b) => db.from('interacciones')
        .select('cliente_id, created_at').in('cliente_id', trozo)
        .gte('created_at', new Date(Date.now() - 365 * 864e5).toISOString())
        .order('cliente_id').order('created_at', { ascending: false }).range(a, b))
      for (const r of ints) if (!ultimoContacto.has(r.cliente_id)) ultimoContacto.set(r.cliente_id, r.created_at)
      const { data: ya } = await db.from('notificaciones').select('cliente_id')
        .eq('tipo', 'reactivar_cliente').in('cliente_id', trozo)
        .gte('created_at', new Date(Date.now() - ESPERA_DIAS * 864e5).toISOString())
      for (const r of ya ?? []) if (r.cliente_id) enEspera.add(r.cliente_id)
    }
    const cupo = new Map<string, number>()
    const asesores = [...new Set(todasLasAlertas.map(a => a.userId))]
    for (const u of asesores) cupo.set(u, TOPE_REACTIVAR)
    if (!dry && asesores.length) {
      const { data: hoyR } = await db.from('notificaciones').select('user_id')
        .eq('tipo', 'reactivar_cliente').gte('created_at', inicioDiaMX()).in('user_id', asesores)
      for (const r of hoyR ?? []) cupo.set(r.user_id, (cupo.get(r.user_id) ?? TOPE_REACTIVAR) - 1)
    }
    const { reactivar, resto: alertas } = separarReactivaciones(todasLasAlertas, ultimoContacto, enEspera, cupo)
    const filasReactivar = reactivar.map(r => {
      const t = textoReactivar(r)
      return { user_id: r.userId, propiedad_id: r.prop.id, cliente_id: r.cliente.id,
               accion_url: `/(prospectador)/detalle-propiedad?id=${r.prop.id}`,
               titulo: t.titulo, mensaje: t.mensaje,
               tipo: 'reactivar_cliente', leida: false, push_enviado: false }
    })

    // ── Un aviso por asesor (agrupa si le tocan varias propiedades) ───────
    const porAsesor = new Map<string, Alerta[]>()
    for (const a of alertas) porAsesor.set(a.userId, [...(porAsesor.get(a.userId) ?? []), a])

    // Tope por persona: máximo TOPE_DIA avisos de este tipo al día. Lo de la
    // noche se junta y sale en la mañana como un solo aviso, pero un día de
    // muchas subidas no debe llenarle el celular a nadie. Pasado el tope, las
    // coincidencias siguen en "Propiedades para este cliente" de cada ficha.
    const TOPE_DIA = 6
    if (!dry && porAsesor.size) {
      const { data: hoy } = await db.from('notificaciones').select('user_id')
        .eq('tipo', 'match_cliente').gte('created_at', inicioDiaMX()).in('user_id', [...porAsesor.keys()])
      const cuenta = new Map<string, number>()
      for (const r of hoy ?? []) cuenta.set(r.user_id, (cuenta.get(r.user_id) ?? 0) + 1)
      for (const [u] of porAsesor) if ((cuenta.get(u) ?? 0) >= TOPE_DIA) porAsesor.delete(u)
    }
    const filas = [...porAsesor.entries()].map(([userId, as]) => {
      if (as.length === 1) {
        const t = textoAviso(as[0])
        // Con un solo cliente, el aviso lo lleva: la tarjeta ofrece
        // "Mandársela por WhatsApp" sin abrir nada. accion_url manda el toque
        // a la propiedad (si no, el cliente_id lo llevaría a la ficha del cliente).
        const unico = as[0].clientes.length === 1 ? as[0].clientes[0].id : null
        return { user_id: userId, propiedad_id: as[0].prop.id, cliente_id: unico,
                 accion_url: `/(prospectador)/detalle-propiedad?id=${as[0].prop.id}`,
                 titulo: t.titulo, mensaje: t.mensaje,
                 tipo: 'match_cliente', leida: false, push_enviado: false }
      }
      const codigos = as.map(a => a.prop.codigo ?? '').filter(Boolean)
      const clientesUnicos = new Set(as.flatMap(a => a.clientes.map(c => c.id))).size
      return {
        user_id: userId, propiedad_id: null, cliente_id: null, accion_url: '/(prospectador)/crm',
        titulo: `🏡 ${as.length} propiedades nuevas le quedan a tus clientes`,
        mensaje: `${codigos.slice(0, 5).join(', ')}${codigos.length > 5 ? ` y ${codigos.length - 5} más` : ''}. ` +
          `Coinciden en zona y presupuesto con ${clientesUnicos} ${clientesUnicos === 1 ? 'cliente' : 'clientes'}. ` +
          `Ábrelas desde "Propiedades para este cliente" en cada ficha.`,
        tipo: 'match_cliente', leida: false, push_enviado: false,
      }
    })

    if (dry) {
      return new Response(JSON.stringify({
        dry: true, propiedades: props.length, avisos: filas.length, cruces: todasLasAlertas.length,
        reactivaciones: filasReactivar.length, dias_dormido: DIAS_DORMIDO,
        ejemplo: filas.slice(0, 5).map(f => ({ titulo: f.titulo })),
        ejemplo_reactivar: filasReactivar.slice(0, 5).map(f => ({ titulo: f.titulo, mensaje: f.mensaje })),
      }), { headers: CORS })
    }

    const todasLasFilas = [...filasReactivar, ...filas]
    if (todasLasFilas.length) {
      const { error } = await db.from('notificaciones').insert(todasLasFilas)
      if (error) throw new Error('notificaciones: ' + error.message)
    }
    const conteo = new Map<string, { asesores: number; clientes: number }>()
    for (const a of todasLasAlertas) {
      const c = conteo.get(a.prop.id) ?? { asesores: 0, clientes: 0 }
      c.asesores += 1; c.clientes += a.clientes.length
      conteo.set(a.prop.id, c)
    }
    const { error: e2 } = await db.from('alertas_match_props').upsert(props.map(p => ({
      propiedad_id: p.id, asesores: conteo.get(p.id)?.asesores ?? 0, clientes: conteo.get(p.id)?.clientes ?? 0,
    })))
    if (e2) throw new Error('alertas_match_props: ' + e2.message)

    return new Response(JSON.stringify({ ok: true, propiedades: props.length, avisos: filas.length, reactivaciones: filasReactivar.length }), { headers: CORS })
  } catch (err) {
    return new Response(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }), { status: 500, headers: CORS })
  }
})

// Aviso del chatbot de WhatsApp (Make) al asesor: el cliente pidió una visita,
// una llamada o hablar con una persona.
//
// Make manda POST JSON con el header x-make-secret. Se crea (o, si ese
// teléfono ya tiene uno pendiente, se actualiza) un aviso en avisos_chatbot y
// la app le abre al asesor una ventana con la ficha del cliente. No se
// confirma ninguna cita: solo se avisa y se facilita el contacto.
//
// Cuerpo (todo opcional salvo telefono y motivo):
//   telefono            "5214421234567" (cualquier formato de México)
//   motivo              "visita" | "llamada" | "asesor"
//   nombre, prospectador_email (dueño del lead; si no viene, se busca)
//   dia_hora_pedida     texto libre: "el sábado a las 11"
//   resumen             2 o 3 frases
//   operacion           "compra" | "renta"
//   tipo_propiedad      "casa", "departamento"…
//   zonas_actuales, zonas_anteriores        lista o texto separado por comas
//   presupuesto_min, presupuesto_max        número o texto ("2.5 millones")
//   forma_pago          contado | infonavit | fovissste | bancario | otro
//   recamaras, para_cuando
//   propiedades_interes lista de códigos VR (o propiedad_interes: uno solo)
//   datos_faltantes     lista (se completa con lo que de verdad siga vacío)
//
// Las propiedades que el bot le MOSTRÓ no se mandan: las guarda
// buscar-propiedades en chatbot_propiedades_mostradas.
//
// Lo que no venga se completa con el CRM (clientes) y con el perfil que ya
// guardó chatbot-eventos. Si hay diferencia, gana lo que dijo en el chat.

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-make-secret',
}

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })

// ── Normalizadores ───────────────────────────────────────────────────────

// Mismo algoritmo que lib/telefono.ts: 521 + 10 dígitos → 52 + 10.
function normalizarTelefono(tel: string): string {
  let phone = tel.replace(/\D/g, '')
  if (phone.startsWith('5252')) phone = phone.slice(2)
  if (phone.startsWith('521') && phone.length === 13) phone = '52' + phone.slice(3)
  if (phone.length === 10) phone = '52' + phone
  return phone
}

const sinAcentos = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()

function texto(v: unknown): string | null {
  if (v == null) return null
  const s = String(v).trim()
  if (!s || /^(null|undefined|n\/a|na|no lo dijo|desconocido|-)$/i.test(s)) return null
  return s
}

function lista(v: unknown): string[] {
  const crudo = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/,|;|\n|\s+y\s+/i) : []
  const out: string[] = []
  for (const x of crudo) {
    const t = texto(x)
    if (t && !out.some((o) => sinAcentos(o) === sinAcentos(t))) out.push(t)
  }
  return out
}

const unir = (...ls: string[][]) => lista(ls.flat())

// "VR 6", "vr-006", "https://…/ficha/VR-006?t=…" → "VR-006"
function codigosVR(v: unknown): string[] {
  const out: string[] = []
  for (const x of Array.isArray(v) ? v : [v]) {
    for (const m of String(x ?? '').matchAll(/\bVR[-\s]?(\d{1,6})\b/gi)) {
      const c = `VR-${m[1].padStart(3, '0')}`
      if (!out.includes(c)) out.push(c)
    }
  }
  return out
}

// 2500000 · "2,500,000" · "$2.5 millones" · "800 mil" · "2.5M" · "15k"
function numero(v: unknown): number | null {
  if (v == null || v === '') return null
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? v : null
  const s = sinAcentos(String(v))
  const m = s.match(/(\d[\d,.]*)\s*(millones|millon|mdp|m\b|mil\b|k\b)?/)
  if (!m) return null
  let base = m[1]
  const mult = m[2]
  if (mult) base = base.replace(/,/g, '.')            // "2,5 millones"
  else base = base.replace(/[,.](?=\d{3}(\D|$))/g, '') // separadores de miles
  const n = parseFloat(base)
  if (!Number.isFinite(n) || n <= 0) return null
  if (mult && mult.startsWith('m') && mult !== 'mil') return Math.round(n * 1_000_000)
  if (mult === 'mil' || mult === 'k') return Math.round(n * 1_000)
  return Math.round(n)
}

// "2 a 3 millones", "entre 800 mil y 1.2 millones", "hasta 2 millones"
function rango(s: string | null): { min: number | null; max: number | null } {
  if (!s) return { min: null, max: null }
  const t = sinAcentos(s)
  const partes = t.split(/\s+(?:a|y|-|hasta)\s+|-/).map((p) => p.trim()).filter(Boolean)
  if (partes.length >= 2) {
    // "2 a 3 millones": la unidad va solo al final
    const unidad = partes[partes.length - 1].match(/(millones|millon|mdp|mil)\b/)?.[1] ?? ''
    const a = numero(/[a-z]/.test(partes[0].replace(/^(entre|de)\s+/, '')) ? partes[0] : `${partes[0]} ${unidad}`)
    const b = numero(partes[partes.length - 1])
    if (a && b) return { min: Math.min(a, b), max: Math.max(a, b) }
  }
  const n = numero(t)
  if (/desde|minimo|mas de/.test(t)) return { min: n, max: null }
  return { min: null, max: n }
}

function operacion(v: unknown): 'compra' | 'renta' | null {
  const t = texto(v)
  if (!t) return null
  const s = sinAcentos(t)
  if (/rent|arrend/.test(s)) return 'renta'
  if (/compr|venta|vend/.test(s)) return 'compra'
  return null
}

function formaPago(v: unknown): 'contado' | 'infonavit' | 'fovissste' | 'bancario' | 'otro' | null {
  const t = texto(v)
  if (!t) return null
  const s = sinAcentos(t)
  if (/infonavit/.test(s)) return 'infonavit'
  if (/fovis/.test(s)) return 'fovissste'
  if (/contado|efectivo|recursos propios/.test(s)) return 'contado'
  if (/banc|hipotec/.test(s)) return 'bancario'
  return 'otro'
}

function entero(v: unknown): number | null {
  const m = String(v ?? '').match(/\d+/)
  if (!m) return null
  const n = parseInt(m[0], 10)
  return n > 0 && n < 50 ? n : null
}

function motivo(v: unknown): 'visita' | 'llamada' | 'asesor' | null {
  const s = sinAcentos(String(v ?? ''))
  if (/visit|ver la|conocer/.test(s)) return 'visita'
  if (/llam/.test(s)) return 'llamada'
  if (/asesor|persona|humano|agente/.test(s)) return 'asesor'
  return null
}

// ── Handler ──────────────────────────────────────────────────────────────

type Aviso = {
  id?: string
  nombre: string | null
  asesor_id: string | null
  chatbot_lead_id: string | null
  cliente_id: string | null
  motivo: 'visita' | 'llamada' | 'asesor'
  dia_hora_pedida: string | null
  resumen: string | null
  operacion: 'compra' | 'renta' | null
  tipo_propiedad: string | null
  zonas_actuales: string[]
  zonas_anteriores: string[]
  presupuesto_min: number | null
  presupuesto_max: number | null
  forma_pago: string | null
  recamaras: number | null
  para_cuando: string | null
  propiedades_mostradas: string[]
  propiedades_interes: string[]
  datos_faltantes: string[]
}

const ETIQUETAS: [keyof Aviso, string][] = [
  ['nombre', 'Nombre'],
  ['operacion', 'Si compra o renta'],
  ['tipo_propiedad', 'Tipo de propiedad'],
  ['zonas_actuales', 'Zona'],
  ['presupuesto_max', 'Presupuesto'],
  ['forma_pago', 'Forma de pago'],
  ['recamaras', 'Recámaras'],
  ['para_cuando', 'Para cuándo'],
]

const vacio = (v: unknown) => v == null || v === '' || (Array.isArray(v) && v.length === 0)

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  try {
    const secret = req.headers.get('x-make-secret')
    if (!secret || secret !== Deno.env.get('MAKE_WEBHOOK_SECRET')) return json({ error: 'No autorizado' }, 401)

    const raw = await req.text()
    // deno-lint-ignore no-explicit-any
    let b: Record<string, any> = {}
    try { b = JSON.parse(raw) } catch { b = Object.fromEntries(new URLSearchParams(raw)) }

    const telefono = normalizarTelefono(String(b.telefono ?? ''))
    if (!/^52\d{10}$/.test(telefono)) return json({ error: 'telefono inválido', recibido: b.telefono ?? null }, 400)
    const mot = motivo(b.motivo)
    if (!mot) return json({ error: 'motivo inválido: usa "visita", "llamada" o "asesor"', recibido: b.motivo ?? null }, 400)

    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
    const diez = telefono.slice(2)

    // ── Lo que ya sabemos: aviso pendiente, lead del chatbot y cliente del CRM ──
    const [{ data: previo }, { data: lead }] = await Promise.all([
      db.from('avisos_chatbot').select('*').eq('telefono', telefono).eq('estado', 'pendiente').maybeSingle(),
      db.from('chatbot_leads').select('id, nombre, prospectador_id, perfil').eq('telefono', telefono).maybeSingle(),
    ])

    let asesorId: string | null = null
    const email = texto(b.prospectador_email)
    if (email) {
      const { data: id } = await db.rpc('get_profile_id_by_email', { p_email: email })
      if (id) asesorId = id as string
    }
    asesorId = asesorId ?? previo?.asesor_id ?? lead?.prospectador_id ?? null

    // Cliente del CRM: el teléfono se guarda en formatos distintos, así que se
    // filtra por los últimos dígitos y se compara normalizado. Se prefiere el
    // del asesor dueño y el más reciente.
    const { data: candidatos } = await db
      .from('clientes')
      .select('id, nombre, telefono, responsable_id, tipo_operacion, tipo_credito, presupuesto, zona_busqueda, fecha_mudanza, updated_at')
      .ilike('telefono', `%${diez.slice(-4)}%`)
      .is('eliminado_at', null)
      .order('updated_at', { ascending: false })
      .limit(50)
    const mismos = (candidatos ?? []).filter((c) => normalizarTelefono(String(c.telefono ?? '')) === telefono)
    const cliente = mismos.find((c) => asesorId && c.responsable_id === asesorId) ?? mismos[0] ?? null
    asesorId = asesorId ?? cliente?.responsable_id ?? null

    const { data: mostradas } = await db
      .from('chatbot_propiedades_mostradas')
      .select('codigo')
      .eq('telefono', telefono)
      .order('enviada_at', { ascending: true })

    // ── 1. Lo que dijo en el chat ahora (gana siempre) ──
    const pres = rango(texto(b.presupuesto))
    const zonasNuevas = lista(b.zonas_actuales ?? b.zona)
    const ahora: Partial<Aviso> = {
      nombre: texto(b.nombre),
      dia_hora_pedida: texto(b.dia_hora_pedida ?? b.dia_hora),
      resumen: texto(b.resumen),
      operacion: operacion(b.operacion),
      tipo_propiedad: texto(b.tipo_propiedad)?.toLowerCase() ?? null,
      presupuesto_min: numero(b.presupuesto_min) ?? pres.min,
      presupuesto_max: numero(b.presupuesto_max) ?? pres.max,
      forma_pago: formaPago(b.forma_pago),
      recamaras: entero(b.recamaras),
      para_cuando: texto(b.para_cuando),
    }

    // ── 2. Lo que ya había dicho antes en el chat (aviso pendiente y perfil) ──
    // deno-lint-ignore no-explicit-any
    const perfil: Record<string, any> = lead?.perfil ?? {}
    const presPerfil = rango(texto(perfil.presupuesto))
    const antes: Partial<Aviso> = {
      nombre: previo?.nombre ?? texto(lead?.nombre),
      dia_hora_pedida: previo?.dia_hora_pedida ?? null,
      resumen: previo?.resumen ?? null,
      operacion: previo?.operacion ?? operacion(perfil.tipo_operacion ?? perfil.operacion),
      tipo_propiedad: previo?.tipo_propiedad ?? texto(perfil.tipo_propiedad ?? perfil.tipo)?.toLowerCase() ?? null,
      presupuesto_min: previo?.presupuesto_min ?? presPerfil.min,
      presupuesto_max: previo?.presupuesto_max ?? presPerfil.max,
      forma_pago: previo?.forma_pago ?? formaPago(perfil.forma_pago ?? perfil.credito),
      recamaras: previo?.recamaras ?? entero(perfil.recamaras),
      para_cuando: previo?.para_cuando ?? texto(perfil.para_cuando),
    }

    // ── 3. Lo que hay en el CRM (solo rellena huecos) ──
    const presCrm = rango(texto(cliente?.presupuesto))
    const crm: Partial<Aviso> = {
      nombre: texto(cliente?.nombre),
      operacion: operacion(cliente?.tipo_operacion),
      presupuesto_min: presCrm.min,
      presupuesto_max: presCrm.max,
      forma_pago: formaPago(cliente?.tipo_credito),
      para_cuando: texto(cliente?.fecha_mudanza),
    }

    const elegir = <K extends keyof Aviso>(k: K) =>
      (!vacio(ahora[k]) ? ahora[k] : !vacio(antes[k]) ? antes[k] : (crm[k] ?? null)) as Aviso[K]

    // Si el presupuesto lo dio ahora, min y max van juntos (no se mezcla un
    // máximo nuevo con un mínimo viejo).
    const presAhora = ahora.presupuesto_min != null || ahora.presupuesto_max != null
    const presAntes = antes.presupuesto_min != null || antes.presupuesto_max != null
    const presFinal = presAhora
      ? { min: ahora.presupuesto_min ?? null, max: ahora.presupuesto_max ?? null }
      : presAntes
        ? { min: antes.presupuesto_min ?? null, max: antes.presupuesto_max ?? null }
        : { min: crm.presupuesto_min ?? null, max: crm.presupuesto_max ?? null }

    // Zonas: si ahora dijo otras, las que tenía pasan a "anteriores".
    const zonasPrevias: string[] = previo?.zonas_actuales?.length
      ? previo.zonas_actuales
      : lista(perfil.zona ?? perfil.zonas)
    const zonasCrm = lista(cliente?.zona_busqueda)
    const zonasActuales = zonasNuevas.length ? zonasNuevas : zonasPrevias.length ? zonasPrevias : zonasCrm
    const enActuales = (z: string) => zonasActuales.some((a) => sinAcentos(a) === sinAcentos(z))
    const zonasAnteriores = unir(
      lista(b.zonas_anteriores),
      previo?.zonas_anteriores ?? [],
      zonasNuevas.length ? zonasPrevias : [],
    ).filter((z) => !enActuales(z))

    const aviso: Aviso = {
      nombre: elegir('nombre'),
      asesor_id: asesorId,
      chatbot_lead_id: lead?.id ?? previo?.chatbot_lead_id ?? null,
      cliente_id: cliente?.id ?? previo?.cliente_id ?? null,
      motivo: mot,
      dia_hora_pedida: elegir('dia_hora_pedida'),
      resumen: elegir('resumen'),
      operacion: elegir('operacion'),
      tipo_propiedad: elegir('tipo_propiedad'),
      zonas_actuales: zonasActuales,
      zonas_anteriores: zonasAnteriores,
      presupuesto_min: presFinal.min,
      presupuesto_max: presFinal.max,
      forma_pago: elegir('forma_pago'),
      recamaras: elegir('recamaras'),
      para_cuando: elegir('para_cuando'),
      propiedades_mostradas: unir((mostradas ?? []).map((m) => m.codigo as string), previo?.propiedades_mostradas ?? []),
      propiedades_interes: unir(
        codigosVR(b.propiedades_interes), codigosVR(b.propiedad_interes), previo?.propiedades_interes ?? [],
      ),
      datos_faltantes: [],
    }

    // Lo que de verdad sigue vacío, más lo que el bot marcó que no tiene que
    // no sea uno de estos campos (p. ej. "si tiene mascotas").
    const faltan = ETIQUETAS.filter(([k]) => vacio(k === 'presupuesto_max' ? (aviso.presupuesto_max ?? aviso.presupuesto_min) : aviso[k])).map(([, e]) => e)
    const claves = ETIQUETAS.map(([, e]) => sinAcentos(e))
    const extra = lista(b.datos_faltantes).filter((d) => {
      const s = sinAcentos(d)
      return !claves.some((c) => s.includes(c) || c.includes(s)) && !/presupuesto|zona|recamar|pago|credito|nombre|tipo|cuando|compra|renta/.test(s)
    })
    aviso.datos_faltantes = unir(faltan, extra)

    // ── Guardar ──
    let id: string
    let nuevo = false
    if (previo) {
      const { error } = await db.from('avisos_chatbot')
        .update({ ...aviso, actualizado_en: new Date().toISOString() }).eq('id', previo.id)
      if (error) return json({ error: error.message }, 500)
      id = previo.id
    } else {
      const { data, error } = await db.from('avisos_chatbot').insert({ telefono, ...aviso }).select('id').single()
      if (error?.code === '23505') {
        // Llegaron dos al mismo tiempo: el otro ganó, se actualiza ese.
        const { data: otro } = await db.from('avisos_chatbot').select('id')
          .eq('telefono', telefono).eq('estado', 'pendiente').single()
        await db.from('avisos_chatbot').update({ ...aviso, actualizado_en: new Date().toISOString() }).eq('id', otro!.id)
        id = otro!.id
      } else if (error) {
        return json({ error: error.message }, 500)
      } else {
        id = data.id
        nuevo = true
      }
    }

    if (lead?.id) {
      await db.from('chatbot_leads').update({ estado: 'esperando_asesor' }).eq('id', lead.id).neq('estado', 'esperando_asesor')
    }

    // ── Push (solo al crear: si vuelve a pedir algo no se le insiste) ──
    let notificados = 0
    if (nuevo) {
      const destinatarios = asesorId
        ? [asesorId]
        : ((await db.from('profiles').select('id').eq('role', 'admin')).data ?? []).map((p) => p.id as string)
      const quien = aviso.nombre ?? 'Un cliente'
      const titulo = mot === 'visita' ? `🏠 ${quien} quiere una visita`
        : mot === 'llamada' ? `📞 ${quien} quiere que le llames`
        : `🙋 ${quien} quiere hablar con una persona`
      const mensaje = [
        aviso.dia_hora_pedida && `Pidió: ${aviso.dia_hora_pedida}`,
        aviso.zonas_actuales.length && `Zona: ${aviso.zonas_actuales.join(', ')}`,
        'Abre la app para llamarle o escribirle.',
      ].filter(Boolean).join(' · ')
      if (destinatarios.length) {
        const { error } = await db.from('notificaciones').insert(destinatarios.map((u) => ({
          user_id: u, tipo: 'aviso_chatbot', titulo, mensaje, leida: false, push_enviado: false,
          chatbot_lead_id: aviso.chatbot_lead_id, cliente_id: aviso.cliente_id,
        })))
        if (error) console.error('[aviso-chatbot] notificación:', error.message)
        else notificados = destinatarios.length
        // Que salga ya, sin esperar al cron de cada minuto.
        // Si tarda o falla, el cron lo manda en menos de un minuto.
        await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/procesar-pushes`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')}` },
          signal: AbortSignal.timeout(8000),
        }).catch((e) => console.error('[aviso-chatbot] procesar-pushes:', e))
      }
    }

    return json({ ok: true, aviso_id: id, nuevo, telefono, asesor_id: asesorId, notificados, datos_faltantes: aviso.datos_faltantes })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error('[aviso-chatbot]', msg)
    return json({ error: msg }, 500)
  }
})

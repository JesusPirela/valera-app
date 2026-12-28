// notificar-lead-messenger — el bot de Facebook Messenger (Make) le asignó un
// cliente a un asesor: se le avisa en la app (notificación + push).
//
// POST application/x-www-form-urlencoded, header x-make-secret (el mismo
// MAKE_WEBHOOK_SECRET de las otras funciones de Make). Se despliega CON
// verify_jwt, igual que notificar-asesor: Make manda además
// Authorization: Bearer <anon key>.
//
// Campos:
//   asesor     "Andrés Valera - https://wa.me/524428251381"   (obligatorio)
//   psid       ID del cliente en Messenger, texto               (obligatorio)
//   pagina_id  101101034872917 | 764086547288674                (obligatorio)
//   canal      "messenger" (si no llega) | "instagram". En Instagram, psid es el
//              ID de Instagram del cliente y pagina_id el de la cuenta.
//   mensaje    último mensaje del cliente
//   telefono   el WhatsApp que el cliente le dio al bot (10 dígitos o con 52).
//              Si es válido, el aviso trae botones de Llamar / WhatsApp y el
//              asesor le escribe primero. Si llega después (ya había aviso),
//              se le agrega al aviso pendiente.
//   historial  plática, del turno más reciente al más antiguo
//   Opcionales, con los mismos nombres que aviso-chatbot (si el bot los sabe):
//   nombre, resumen, operacion, tipo_propiedad, zonas_actuales, zonas_anteriores,
//   presupuesto_min, presupuesto_max, forma_pago, recamaras, para_cuando,
//   propiedades_interes, datos_faltantes
//
// Messenger no da teléfono: si el cliente no se lo dio al bot, él le escribe al
// asesor por WhatsApp con el link wa.me que le manda el bot. Por eso la función
// devuelve también un CÓDIGO corto
// (M-7KQ2) que Make pone en el texto ya escrito de ese link: el asesor lo ve en
// su WhatsApp y en la ventana de avisos de la app, y sabe quién es.
// Make debe llamar a esta función ANTES de mandarle el link al cliente.
//
// Máximo un aviso por psid + página cada 7 días (reservar_aviso_messenger).
//
// Respuesta siempre JSON: { ok, duplicado, notificacion, push, codigo, telefono, error }
//   telefono: el que se guardó (52 + 10 dígitos) o null si no vino o no es válido
//   200 ok           aviso creado (aunque el push falle: va en "push")
//   200 duplicado    ya se avisó de este cliente en los últimos 7 días (trae el
//                    mismo código, para que el link sea igual)
//   400              falta un campo o el asesor no trae teléfono
//   401              secreto incorrecto
//   404 / 409        asesor no encontrado / más de un asesor con ese teléfono
//   500              no se guardó nada: Make puede reintentar

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import {
  texto, lista, unir, codigosVR, numero, rango, operacion, formaPago, entero, sinAcentos, normalizarTelefono,
} from '../_shared/perfil-cliente.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-make-secret',
}

type Push = { enviado: boolean; motivo?: string; error?: string; reintento?: string } | null

function responder(status: number, r: { ok: boolean; duplicado?: boolean; notificacion?: string | null; push?: Push; codigo?: string | null; telefono?: string | null; error?: string | null }) {
  return new Response(JSON.stringify({
    ok: r.ok, duplicado: r.duplicado ?? false, notificacion: r.notificacion ?? null, push: r.push ?? null,
    codigo: r.codigo ?? null, telefono: r.telefono ?? null, error: r.error ?? null,
  }), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
}

const PAGINAS: Record<string, string> = {
  '101101034872917': 'Valera Real Estate',
  '764086547288674': 'Casas Querétaro Tu Mejor Opción',
}
// Cuentas de Instagram por su ID (si no está, la ventana dice solo "Instagram").
const CUENTAS_INSTAGRAM: Record<string, string> = {
  '17841443856928677': 'Valera Real Estate', // @valerarealestate
}

type Canal = 'messenger' | 'instagram'
const NOMBRE_CANAL: Record<Canal, string> = { messenger: 'Messenger', instagram: 'Instagram' }

// Cuando un teléfono está en varias filas de prospectadores, a quién le llega
// el aviso. Lo decidió Jesús el 22/dic/2026: Andrés tiene su número en su
// cuenta de supervisor y en la de asesor/gerente; el lead le llega a esta.
// Cualquier otro teléfono repetido NO se adivina: responde error.
const ELEGIDO_SI_REPETIDO: Record<string, string> = {
  '4428251381': 'andresasesor@mail.com',
  // Asesor de prueba: el mismo número está en 'Chucho' y en 'Chucho plus'.
  '7821954946': 'prospectadorplus@mail.com',
}


// Lo que falta saber para la ficha (mismas etiquetas que aviso-chatbot).
const ETIQUETAS: [string, string][] = [
  ['operacion', 'Si compra o renta'], ['tipo_propiedad', 'Tipo de propiedad'], ['zonas_actuales', 'Zona'],
  ['presupuesto', 'Presupuesto'], ['forma_pago', 'Forma de pago'], ['recamaras', 'Recámaras'], ['para_cuando', 'Para cuándo'],
]
const vacio = (v: unknown) => v == null || v === '' || (Array.isArray(v) && v.length === 0)
const LARGO_CUERPO = 120
const LARGO_HISTORIAL = 20000

const ultimos10 = (s: string) => s.replace(/\D/g, '').slice(-10)

// "Andrés Valera - https://wa.me/524428251381" → "4428251381"
function telefonoDelAsesor(texto: string): string | null {
  const wa = texto.match(/wa\.me\/\+?(\d[\d\s-]{8,})/i)?.[1]
  const crudo = wa ?? texto.match(/(\+?\d[\d\s-]{9,}\d)/)?.[1]
  const tel = crudo ? ultimos10(crudo) : ''
  return tel.length === 10 ? tel : null
}

function recortar(s: string, n: number): string {
  const t = s.replace(/\s+/g, ' ').trim()
  return t.length <= n ? t : `${t.slice(0, n - 1).trimEnd()}…`
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  // deno-lint-ignore no-explicit-any
  let db: any = null
  let reservaId: string | null = null

  try {
    const secret = req.headers.get('x-make-secret')
    if (!secret || secret !== Deno.env.get('MAKE_WEBHOOK_SECRET')) {
      return responder(401, { ok: false, error: 'No autorizado' })
    }

    // form-urlencoded (lo normal desde Make); JSON de respaldo.
    const raw = await req.text()
    let campos: Record<string, string> = Object.fromEntries(new URLSearchParams(raw))
    if (!campos.psid && raw.trim().startsWith('{')) {
      try { campos = JSON.parse(raw) } catch { /* se queda vacío → 400 abajo */ }
    }
    const asesor = String(campos.asesor ?? '').trim()
    const psid = String(campos.psid ?? '').trim()
    const paginaId = String(campos.pagina_id ?? '').trim()
    const mensaje = String(campos.mensaje ?? '').trim()
    const historial = String(campos.historial ?? '').trim().slice(0, LARGO_HISTORIAL)
    const telCliente = telefonoCliente(campos.telefono ?? campos.whatsapp)

    const faltan = [!asesor && 'asesor', !psid && 'psid', !paginaId && 'pagina_id'].filter(Boolean)
    if (faltan.length) return responder(400, { ok: false, error: `Faltan campos obligatorios: ${faltan.join(', ')}` })

    const canal: Canal = String(campos.canal ?? '').trim().toLowerCase() === 'instagram' ? 'instagram' : 'messenger'
    const TITULO = `Nuevo cliente de ${NOMBRE_CANAL[canal]}`
    const paginaNombre = (canal === 'instagram' ? CUENTAS_INSTAGRAM : PAGINAS)[paginaId] ?? null
    if (!paginaNombre) console.warn(`[notificar-lead-messenger] ${canal}: página o cuenta desconocida:`, paginaId)

    // ── El asesor: por los últimos 10 dígitos de su WhatsApp ──
    const tel = telefonoDelAsesor(asesor)
    if (!tel) {
      console.error('[notificar-lead-messenger] el campo asesor no trae un teléfono:', asesor)
      return responder(400, { ok: false, error: 'El campo asesor no trae un teléfono de 10 dígitos (wa.me/…)' })
    }

    db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)

    const { data: directorio, error: eDir } = await db.from('prospectadores').select('email, nombre, whatsapp')
    if (eDir) throw new Error(`No se pudo leer prospectadores: ${eDir.message}`)
    let coinciden = (directorio ?? []).filter((p: { whatsapp: string | null }) => ultimos10(String(p.whatsapp ?? '')) === tel)
    const elegido = ELEGIDO_SI_REPETIDO[tel]
    if (coinciden.length > 1 && elegido) {
      coinciden = coinciden.filter((p: { email: string }) => p.email.trim().toLowerCase() === elegido)
    }
    if (coinciden.length !== 1) {
      const detalle = coinciden.length === 0
        ? `No hay ningún asesor con el teléfono …${tel.slice(-4)} en prospectadores`
        : `Hay ${coinciden.length} asesores con el teléfono …${tel.slice(-4)} en prospectadores (${coinciden.map((p: { nombre: string }) => p.nombre).join(', ')})`
      console.error('[notificar-lead-messenger]', detalle, '| asesor:', asesor)
      return responder(coinciden.length === 0 ? 404 : 409, { ok: false, error: detalle })
    }
    const prospectador = coinciden[0] as { email: string; nombre: string }

    const { data: userId, error: eUser } = await db.rpc('get_user_id_by_email', { p_email: prospectador.email.trim().toLowerCase() })
    if (eUser) throw new Error(`No se pudo buscar el usuario del asesor: ${eUser.message}`)
    if (!userId) {
      const detalle = `${prospectador.nombre} está en prospectadores pero su correo no tiene usuario en la app`
      console.error('[notificar-lead-messenger]', detalle)
      return responder(404, { ok: false, error: detalle })
    }

    // ── Apartar el turno (atómico): uno por psid + página cada 7 días ──
    const { data: reserva, error: eRes } = await db.rpc('reservar_aviso_messenger', {
      p_psid: psid, p_pagina_id: paginaId, p_pagina_nombre: paginaNombre, p_asesor_id: userId,
      p_asesor_texto: asesor, p_mensaje: mensaje || null, p_historial: historial || null,
    })
    if (eRes) throw new Error(`No se pudo apartar el aviso: ${eRes.message}`)
    // Desde 20261222c devuelve una fila { id, codigo, duplicado }; antes, solo el id (o null).
    const fila = Array.isArray(reserva) ? reserva[0] : reserva
    const res = typeof fila === 'string'
      ? { id: fila, codigo: null, duplicado: false }
      : fila ? { id: fila.id as string, codigo: (fila.codigo as string | null) ?? null, duplicado: !!fila.duplicado }
      : { id: null, codigo: null, duplicado: true }
    if (res.duplicado || !res.id) {
      // El cliente dio su número después del primer aviso: se le agrega al pendiente.
      if (telCliente) await agregarTelefono(db, canal, paginaId, psid, telCliente)
      return responder(200, { ok: true, duplicado: true, codigo: res.codigo, telefono: telCliente })
    }
    reservaId = res.id as string
    const codigo = res.codigo

    // ── El aviso de la ventana (avisos_chatbot, canal messenger) ──
    // Si falla no se detiene: la notificación de abajo es lo que no puede faltar.
    await guardarVentana(db, {
      userId: userId as string, canal, psid, paginaId, paginaNombre, mensaje, historial, codigo, telefono: telCliente,
      messengerAvisoId: res.id as string, campos,
    })

    // ── Notificación en la app ──
    // tipo 'sistema': la app ya lo sabe mostrar y, al tocarlo, abre Avisos.
    // push_enviado = true porque el push sale aquí mismo (si falla, se regresa
    // a false para que procesar-pushes lo reintente).
    const pagina = paginaNombre ?? NOMBRE_CANAL[canal]
    const cuerpo = recortar(
      `${telCliente ? `WhatsApp ${telBonito(telCliente)} · ` : codigo ? `Código ${codigo} · ` : ''}${pagina}: ${mensaje || `te escribió por ${NOMBRE_CANAL[canal]}`}`,
      LARGO_CUERPO,
    )
    // tipo 'aviso_chatbot': va en "Requiere acción" (globo rojo) y la ventana
    // de avisos de la app lo muestra con su ficha.
    const { data: notif, error: eNotif } = await db.from('notificaciones').insert({
      user_id: userId, tipo: 'aviso_chatbot', titulo: TITULO, mensaje: cuerpo, leida: false, push_enviado: true,
    }).select('id').single()
    if (eNotif || !notif) {
      const detalle = `No se guardó la notificación: ${eNotif?.message ?? 'sin id'}`
      await db.from('messenger_avisos').update({ estado: 'fallido', error: detalle }).eq('id', reservaId)
      console.error('[notificar-lead-messenger]', detalle)
      // Tampoco se queda la ventana: si Make reintenta, se vuelve a crear todo.
      await db.from('avisos_chatbot').delete().eq('messenger_aviso_id', reservaId).eq('estado', 'pendiente')
      return responder(500, { ok: false, error: detalle })
    }

    // ── Push (solo a ese asesor) ──
    let push: Push
    const { data: perfil } = await db.from('profiles').select('push_token').eq('id', userId).maybeSingle()
    if (!perfil?.push_token) {
      push = { enviado: false, motivo: 'El asesor no tiene token de push (no ha abierto la app en el celular o no dio permiso)' }
    } else {
      try {
        const r = await fetch('https://exp.host/--/api/v2/push/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify([{
            to: perfil.push_token, title: TITULO, body: cuerpo, sound: 'default', priority: 'high',
            data: { tipo: 'aviso_chatbot', notificacion_id: notif.id },
          }]),
          signal: AbortSignal.timeout(10000),
        })
        const j = await r.json().catch(() => null)
        const ticket = j?.data?.[0]
        if (r.ok && ticket?.status === 'ok') {
          push = { enviado: true }
        } else {
          const err = ticket?.details?.error ?? ticket?.message ?? `HTTP ${r.status}`
          if (err === 'DeviceNotRegistered') {
            await db.from('profiles').update({ push_token: null }).eq('id', userId)
            push = { enviado: false, error: 'El token de push ya no es válido (app desinstalada); se borró' }
          } else {
            await db.from('notificaciones').update({ push_enviado: false }).eq('id', notif.id)
            push = { enviado: false, error: String(err), reintento: 'procesar-pushes lo reintenta en menos de un minuto' }
          }
        }
      } catch (e) {
        await db.from('notificaciones').update({ push_enviado: false }).eq('id', notif.id)
        push = { enviado: false, error: e instanceof Error ? e.message : String(e), reintento: 'procesar-pushes lo reintenta en menos de un minuto' }
      }
    }

    await db.from('messenger_avisos').update({
      estado: 'enviado', notificacion_id: notif.id, push_ok: push.enviado,
      push_detalle: push.enviado ? null : (push.error ?? push.motivo ?? null),
    }).eq('id', reservaId)

    return responder(200, { ok: true, notificacion: notif.id, push, codigo, telefono: telCliente })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error('[notificar-lead-messenger] error:', msg)
    // Si ya se había apartado el turno, se libera para que Make pueda reintentar.
    if (db && reservaId) {
      await db.from('messenger_avisos').update({ estado: 'fallido', error: msg }).eq('id', reservaId).then(() => {}, () => {})
    }
    return responder(500, { ok: false, error: msg })
  }
})

// Crea (o, si ese cliente ya tenía uno pendiente, actualiza) el aviso que se
// ve en la ventana de la app. Lo que el bot no sepa queda vacío ("No lo dijo").
async function guardarVentana(
  // deno-lint-ignore no-explicit-any
  db: any,
  d: {
    userId: string; canal: Canal; psid: string; paginaId: string; paginaNombre: string | null; mensaje: string
    historial: string; codigo: string | null; telefono: string | null; messengerAvisoId: string
    campos: Record<string, unknown>
  },
) {
  try {
    const b = d.campos
    const pres = rango(texto(b.presupuesto))
    const aviso: Record<string, unknown> = {
      canal: d.canal, telefono: d.telefono, psid: d.psid, pagina_id: d.paginaId, pagina_nombre: d.paginaNombre,
      codigo: d.codigo, mensaje: d.mensaje || null, historial: d.historial || null,
      messenger_aviso_id: d.messengerAvisoId, asesor_id: d.userId, motivo: 'asesor',
      nombre: texto(b.nombre), resumen: texto(b.resumen),
      dia_hora_pedida: texto(b.dia_hora_pedida),
      operacion: operacion(b.operacion), tipo_propiedad: texto(b.tipo_propiedad)?.toLowerCase() ?? null,
      zonas_actuales: lista(b.zonas_actuales ?? b.zona), zonas_anteriores: lista(b.zonas_anteriores),
      presupuesto_min: numero(b.presupuesto_min) ?? pres.min, presupuesto_max: numero(b.presupuesto_max) ?? pres.max,
      forma_pago: formaPago(b.forma_pago), recamaras: entero(b.recamaras), para_cuando: texto(b.para_cuando),
      propiedades_interes: unir(codigosVR(b.propiedades_interes), codigosVR(b.propiedad_interes)),
      propiedades_mostradas: [], actualizado_en: new Date().toISOString(),
    }
    const faltan = ETIQUETAS.filter(([k]) => vacio(k === 'presupuesto' ? (aviso.presupuesto_max ?? aviso.presupuesto_min) : aviso[k])).map(([, e]) => e)
    const claves = ETIQUETAS.map(([, e]) => sinAcentos(e))
    const extra = lista(b.datos_faltantes).filter((x) => {
      const t = sinAcentos(x)
      return !claves.some((c) => t.includes(c) || c.includes(t)) && !/presupuesto|zona|recamar|pago|credito|tipo|cuando|compra|renta/.test(t)
    })
    aviso.datos_faltantes = unir(faltan, extra)

    const { data: previo } = await db.from('avisos_chatbot').select('id')
      .eq('canal', d.canal).eq('pagina_id', d.paginaId).eq('psid', d.psid).eq('estado', 'pendiente').maybeSingle()
    const guardar = () => previo
      ? db.from('avisos_chatbot').update(aviso).eq('id', previo.id)
      : db.from('avisos_chatbot').insert(aviso)
    let { error } = await guardar()
    // Ese número ya tiene otro aviso pendiente (p. ej. del chatbot de WhatsApp):
    // se guarda sin teléfono en la columna; el número sigue en la notificación y el resumen.
    if (error?.code === '23505' && aviso.telefono) {
      console.warn('[notificar-lead-messenger] el teléfono ya tiene un aviso pendiente; se guarda sin él')
      aviso.resumen = [aviso.resumen, `WhatsApp que dio: +${aviso.telefono}`].filter(Boolean).join('\n')
      aviso.telefono = null
      ;({ error } = await guardar())
    }
    if (error) console.error('[notificar-lead-messenger] ventana:', error.message)
  } catch (e) {
    console.error('[notificar-lead-messenger] ventana:', e instanceof Error ? e.message : String(e))
  }
}

// El WhatsApp que el cliente le dio al bot: 52 + 10 dígitos, o null si no sirve.
function telefonoCliente(v: unknown): string | null {
  const t = normalizarTelefono(String(v ?? ''))
  return /^52[0-9]{10}$/.test(t) ? t : null
}

function telBonito(t: string): string {
  const d = t.slice(2)
  return `${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}`
}

// deno-lint-ignore no-explicit-any
async function agregarTelefono(db: any, canal: Canal, paginaId: string, psid: string, telefono: string) {
  const { error } = await db.from('avisos_chatbot').update({ telefono, actualizado_en: new Date().toISOString() })
    .eq('canal', canal).eq('pagina_id', paginaId).eq('psid', psid).eq('estado', 'pendiente').is('telefono', null)
  if (error) console.warn('[notificar-lead-messenger] no se agregó el teléfono:', error.message)
}

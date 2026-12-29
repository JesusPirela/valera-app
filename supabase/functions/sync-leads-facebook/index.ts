import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { siguienteDePool } from '../_shared/pool.ts'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Content-Type': 'application/json',
}
const GRAPH = 'https://graph.facebook.com/v19.0'
// Solo interesan los leads de este mes en adelante.
const DESDE = Date.parse('2026-08-01T00:00:00Z')

// Sincroniza campañas + leads de Meta (Lead Ads) hacia la app. Para leads nuevos
// de una campaña YA ASIGNADA a un asesor: crea el cliente en su CRM + notifica
// (push en la app y WhatsApp por Twilio). Cron cada 15 min; también manual (admin).
serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  try {
    const url = Deno.env.get('SUPABASE_URL')!
    const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    const db = createClient(url, service)

    // ── Autorización: cron (secreto) o admin (JWT) ─────────────────
    const authz = req.headers.get('Authorization') ?? ''
    let ok = req.headers.get('x-sync-secret') === Deno.env.get('SYNC_SECRET')
    if (!ok) {
      const asUser = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: authz } } })
      const { data: { user } } = await asUser.auth.getUser()
      if (user) { const { data } = await db.from('profiles').select('role').eq('id', user.id).maybeSingle(); ok = data?.role === 'admin' }
    }
    if (!ok) return new Response(JSON.stringify({ ok: false, error: 'No autorizado' }), { status: 401, headers: CORS })

    const TOKEN = Deno.env.get('FB_LEADS_TOKEN')!
    const ACC = Deno.env.get('FB_AD_ACCOUNT_ID')!

    // ── 1) Campañas → upsert ──────────────────────────────────────
    // `objective` es clave para el diagnóstico: una campaña de clic-a-WhatsApp
    // o de tráfico NO genera leads de formulario, así que "0 leads" ahí es lo
    // correcto y no una falla. Sin este dato parecía que el sync no servía.
    const campaigns = await gAll(`${GRAPH}/${ACC}/campaigns?fields=id,name,effective_status,objective&limit=100&access_token=${TOKEN}`)
    // Detectar campañas NUEVAS activas (para avisar a los admins una sola vez).
    const { data: existentes } = await db.from('campanias').select('meta_id')
    const yaExistian = new Set((existentes ?? []).map((c: any) => c.meta_id))
    if (campaigns.length) {
      await db.from('campanias').upsert(
        campaigns.map((c: any) => ({ meta_id: c.id, nombre: c.name, estado: c.effective_status, updated_at: new Date().toISOString() })),
        { onConflict: 'meta_id' },
      )
    }
    const nuevasActivas = campaigns.filter((c: any) => !yaExistian.has(c.id) && c.effective_status === 'ACTIVE')
    if (nuevasActivas.length) {
      const { data: admins } = await db.from('profiles').select('id').eq('role', 'admin')
      const notifs: any[] = []
      for (const na of nuevasActivas) for (const a of (admins ?? [])) {
        notifs.push({ user_id: a.id, tipo: 'sistema', titulo: '📢 Nueva campaña detectada', mensaje: na.name, accion_url: '/(admin)/leads-campanias' })
      }
      if (notifs.length) await db.from('notificaciones').insert(notifs)
    }
    // Mapa meta_id → {id, asignado_a}
    const { data: camps } = await db.from('campanias').select('id, meta_id, nombre, asignado_a, modo_bot, bot_pool_id')
    const porMeta = new Map((camps ?? []).map((c: any) => [c.meta_id, c]))

    // ── 2) Leads: solo de campañas ACTIVE o ya asignadas ──────────
    let nuevosTotal = 0, clientesCreados = 0
    // Desglose por campaña: cuántos leads vio en Facebook y cuántos eran
    // nuevos. Sin esto, "0 leads" no distingue entre "la campaña no ha
    // generado ninguno" y "Facebook nos los está negando", que es justo la
    // duda que surge cuando el asesor dice que sí le llegaron.
    const porCampania: { campania: string; estado: string; objetivo: string; destinos: string; anuncios: number; vistos: number; nuevos: number; revisada: boolean }[] = []
    for (const c of campaigns) {
      const camp = porMeta.get(c.id)
      if (!camp) continue
      const activa = c.effective_status === 'ACTIVE'
      if (!activa && !camp.asignado_a && !camp.modo_bot) {
        porCampania.push({ campania: c.name, estado: c.effective_status, objetivo: c.objective ?? '?', destinos: '-', anuncios: 0, vistos: 0, nuevos: 0, revisada: false })
        continue   // pausada y sin asignar → saltar
      }

      const { leads: rows, anuncios, destinos } = await leadsDeCampania(c.id, TOKEN)
      // Se guarda el destino para que la pantalla pueda explicar por qué una
      // campaña de WhatsApp no trae leads, en vez de aparentar estar rota.
      if (destinos.length) {
        await db.from('campanias').update({ destino: destinos.join(',') }).eq('id', camp.id)
      }
      porCampania.push({ campania: c.name, estado: c.effective_status, objetivo: c.objective ?? '?', destinos: destinos.join(',') || '-', anuncios, vistos: rows.length, nuevos: 0, revisada: true })
      if (!rows.length) continue

      // Insertar solo los nuevos (dedup por meta_lead_id).
      const { data: insertados } = await db.from('leads_campania')
        .upsert(rows.map((r: any) => ({ ...r, campania_id: camp.id })), { onConflict: 'meta_lead_id', ignoreDuplicates: true })
        .select('id, meta_lead_id, nombre, telefono, email, extra')
      const nuevos = insertados ?? []
      nuevosTotal += nuevos.length
      porCampania[porCampania.length - 1].nuevos = nuevos.length

      // Campaña con POOL: cada lead nuevo se reparte YA, por turno, a un asesor
      // de la pool. Le aparece en su CRM sin perfilar (por perfilar) y el bot
      // le escribe en ese momento; el asesor ve la plática y entra si hace
      // falta. Cuando el bot lo perfila o le agenda, se actualiza su ficha y
      // le llega el aviso por WhatsApp. Al dueño de la campaña ya no le llega
      // directo.
      if (camp.bot_pool_id && nuevos.length) {
        const convs: string[] = []
        for (const n of nuevos) {
          const asesor = await siguienteDePool(db, camp.bot_pool_id)
          if (!asesor) { console.warn('[sync-leads] pool sin asesores', camp.nombre); break }
          const ahora = new Date().toISOString()
          const nombre = (n.nombre || '').trim() || 'Lead Facebook'
          const { data: cli } = await db.from('clientes').insert({
            nombre, telefono: n.telefono || '', email: n.email || null,
            fuente_lead: 'campana_fb', estado: 'por_perfilar', responsable_id: asesor,
            // Aterriza en su CRM de LEADS (no en el normal): ahí lo ve con la
            // etiqueta "Recién añadido" mientras el bot le escribe.
            es_lead_campania: true, enviado_crm: false,
            zona_busqueda: respuesta(n.extra, 'zona'),
            presupuesto: respuesta(n.extra, 'presupuesto'),
          }).select('id').single()
          if (!cli) continue
          clientesCreados++
          await db.from('leads_campania').update({ cliente_id: cli.id, estado: 'en_crm', whatsapp_enviado: true }).eq('id', n.id)
          // asignado_at desde ya: así la pool lleva bien el turno.
          const { data: cv } = await db.from('bot_conversaciones').upsert({
            lead_id: n.id, campania_id: camp.id, nombre, telefono: n.telefono || '',
            cliente_id: cli.id, asignado_a: asesor, asignado_at: ahora, estado: 'pendiente',
          }, { onConflict: 'lead_id' }).select('id').single()
          // ¿Ya platica con el bot por otro lado? (escribió al WhatsApp desde el
          // anuncio y el formulario llegó después). Por teléfono, últimos 10
          // dígitos. Si sí: no se le vuelve a escribir (le llegaban 2 mensajes).
          const t10 = String(n.telefono || '').replace(/\D/g, '').slice(-10)
          let otra: any = null
          if (t10.length === 10) {
            const { data: otras } = await db.from('bot_conversaciones').select('id, telefono, mensajes, asignado_a, cliente_id')
              .eq('simulacion', false).ilike('telefono', `%${t10}`).neq('lead_id', n.id).limit(5)
            otra = ((otras ?? []) as any[]).find(o => String(o.telefono ?? '').replace(/\D/g, '').slice(-10) === t10 && (o.mensajes?.length ?? 0) > 0) ?? null
          }
          if (cv && otra) {
            // Una sola plática por persona: la que ya existe se queda con este
            // asesor y su ficha; la nueva (vacía) se borra.
            await db.from('bot_conversaciones').update({
              asignado_a: otra.asignado_a ?? asesor, asignado_at: ahora, cliente_id: otra.cliente_id ?? cli.id,
            }).eq('id', otra.id)
            await db.from('bot_conversaciones').delete().eq('id', cv.id)
          } else if (cv && n.telefono) convs.push(cv.id)
          await db.from('notificaciones').insert({
            user_id: asesor, tipo: 'nuevo_cliente', cliente_id: cli.id,
            titulo: '📥 Nuevo en tu CRM de Leads · el bot ya le escribe',
            mensaje: `${nombre} · ${n.telefono || ''} — ${camp.nombre}. Puedes ver cómo va la plática y entrar cuando quieras.`,
            accion_url: '/(prospectador)/leads-campania', leida: false, push_enviado: false,
          })
        }
        // Primer mensaje del bot (plantilla aprobada), de 5 en 5.
        const yo = `${url}/functions/v1/bot-campania`
        for (let i = 0; i < convs.length; i += 5) {
          await Promise.all(convs.slice(i, i + 5).map(id => fetch(yo, {
            method: 'POST', headers: { Authorization: `Bearer ${service}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ conversacion_id: id, inicio: true, real: true }),
          }).then(r => r.json()).then(j => { if (j?.error) console.warn('[sync-leads] bot', j.error) }).catch(e => console.warn('[sync-leads] bot', e))))
        }
        continue
      }

      // Campaña en MODO BOT: los leads no van a ningún asesor todavía. Se
      // quedan con el bot (bot_conversaciones) hasta que estén perfilados o
      // con cita; ahí se asignan (a mano o al asesor automático).
      if (camp.modo_bot && nuevos.length) {
        await db.from('bot_conversaciones').upsert(nuevos.map((n: any) => ({
          lead_id: n.id, campania_id: camp.id, nombre: (n.nombre || '').trim() || 'Lead Facebook', telefono: n.telefono || '',
        })), { onConflict: 'lead_id', ignoreDuplicates: true })
        await db.from('leads_campania').update({ estado: 'por_atender' }).in('id', nuevos.map((n: any) => n.id))
        continue
      }

      // Si la campaña está asignada, cada lead nuevo → cliente + notificación push.
      // (WhatsApp al prospectador queda pendiente; su número ya vive en profiles.telefono.)
      if (camp.asignado_a && nuevos.length) {
        for (const n of nuevos) {
          const { data: cli } = await db.from('clientes').insert({
            nombre: (n.nombre || '').trim() || 'Lead Facebook',
            telefono: n.telefono || '', email: n.email || null,
            fuente_lead: 'campana_fb', estado: 'por_perfilar', responsable_id: camp.asignado_a,
            es_lead_campania: true,
            zona_busqueda: respuesta(n.extra, 'zona'),
            presupuesto: respuesta(n.extra, 'presupuesto'),
          }).select('id').single()
          if (cli) {
            clientesCreados++
            await db.from('leads_campania').update({ cliente_id: cli.id }).eq('id', n.id)
            // La alarma se dispara AQUÍ, no se deja para el cron.
            //
            // Antes el camino era: este sync (cada 15 min) → generar_alarmas
            // (cada 5) → procesar-pushes (cada 1). En el peor caso, 21 minutos
            // entre que la persona deja sus datos en Facebook y al asesor le
            // suena el teléfono. Para un lead, 21 minutos es haberlo perdido.
            //
            // Insertando el aviso en el mismo momento se quitan 6 de esos
            // minutos, y el push sale en cuanto termine esta corrida.
            //
            // No se duplica con el cron: generar_alarmas no manda otro aviso a
            // la misma persona si ya hubo uno en los últimos 5 minutos.
            await db.from('notificaciones').insert([
              {
                user_id: camp.asignado_a, tipo: 'nuevo_cliente', cliente_id: cli.id,
                titulo: '📢 Nuevo lead de campaña',
                mensaje: `${n.nombre || 'Lead'} · ${n.telefono || ''} — ${camp.nombre}`,
                accion_url: `/(prospectador)/detalle-cliente?id=${cli.id}`,
              },
              {
                user_id: camp.asignado_a, tipo: 'alarma_lead', cliente_id: cli.id,
                titulo: '🔔 1 lead sin atender',
                mensaje: `${(n.nombre || 'Lead').trim()} acaba de llegar. Mándale WhatsApp o llámalo, o pospón el aviso.`,
                accion_url: '/leads-campania',
              },
            ])
          }
        }
      }
    }

    // ── 3) Relay de WhatsApp: leads ya convertidos a cliente y sin enviar ──
    // Cubre tanto los leads nuevos del sync como los del lote de asignación.
    let waEnviados = 0
    const { data: pend } = await db.from('leads_campania')
      .select('id, nombre, telefono, extra, campanias!inner(asignado_a)')
      .not('cliente_id', 'is', null).eq('whatsapp_enviado', false).limit(50)
    if (pend && pend.length) {
      const ids = [...new Set(pend.map((p: any) => p.campanias?.asignado_a).filter(Boolean))]
      const { data: profs } = ids.length ? await db.from('profiles').select('id, telefono').in('id', ids) : { data: [] }
      const telDe = new Map((profs ?? []).map((p: any) => [p.id, p.telefono]))
      for (const p of pend as any[]) {
        const asesor = p.campanias?.asignado_a
        const tel = asesor ? telDe.get(asesor) : null

        // Sin telefono del asesor NO se manda nada, y antes se marcaba como
        // enviado de todas formas. Asi es como 195 leads quedaron con la
        // bandera en true sin que nadie supiera si de verdad salio algo.
        if (!tel) {
          await db.from('leads_campania').update({
            whatsapp_enviado: true,
            whatsapp_error: asesor
              ? 'el asesor no tiene telefono registrado'
              : 'la campania no tiene asesor asignado',
          }).eq('id', p.id)
          continue
        }

        const r = await enviarWhatsApp(tel, p.nombre, p.telefono, respuestasStr(p.extra))
        await db.from('leads_campania').update({
          // Solo se da por enviado si Twilio lo acepto. Si fallo, se queda sin
          // marcar para que el siguiente ciclo lo reintente.
          whatsapp_enviado: r.ok,
          whatsapp_sid: r.sid ?? null,
          whatsapp_error: r.error ?? null,
          whatsapp_enviado_at: r.ok ? new Date().toISOString() : null,
        }).eq('id', p.id)
        if (r.ok) waEnviados++
      }
    }

    // Se empuja el push YA, sin esperar al cron del minuto.
    //
    // Es el último minuto de los 21 del peor caso, y el más fácil de quitar:
    // procesar-pushes ya sabe qué hacer, solo había que llamarlo. Si falla no
    // se pierde nada —el cron lo recoge igual al minuto siguiente—, por eso no
    // rompe la respuesta.
    let pushInmediato = 'no hacía falta'
    if (clientesCreados > 0) {
      try {
        const r = await fetch(`${url}/functions/v1/procesar-pushes`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${service}`, 'Content-Type': 'application/json' },
          body: '{}',
        })
        pushInmediato = r.ok ? 'enviado' : `falló (${r.status}), lo recoge el cron`
      } catch (e) {
        pushInmediato = `falló (${String((e as any)?.message ?? e)}), lo recoge el cron`
      }
    }

    // ── 4) Seguimiento del bot a leads que no contestaron (cada corrida) ──
    let seguimientos: unknown = null
    try {
      const r = await fetch(`${url}/functions/v1/bot-campania`, {
        method: 'POST', headers: { Authorization: `Bearer ${service}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ seguimientos: true }),
      })
      seguimientos = await r.json().catch(() => null)
    } catch (e) { seguimientos = { error: String((e as any)?.message ?? e) } }

    // ── 5) Supervisor del bot: revisa todas las pláticas (en el aire, muertas,
    // recordatorios, calidad) y corrige. Corre en segundo plano: puede tardar.
    const supervisor = fetch(`${url}/functions/v1/bot-campania`, {
      method: 'POST', headers: { Authorization: `Bearer ${service}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ supervisor: true }),
    }).then(async r => { if (!r.ok) console.error('[sync] supervisor', r.status, (await r.text()).slice(0, 300)) })
      .catch(e => console.error('[sync] supervisor', e))
    // deno-lint-ignore no-explicit-any
    const rt = (globalThis as any).EdgeRuntime
    if (rt?.waitUntil) rt.waitUntil(supervisor)

    return new Response(JSON.stringify({
      ok: true,
      seguimientos,
      push_inmediato: pushInmediato,
      nuevos: nuevosTotal,
      clientes: clientesCreados,
      whatsapp: waEnviados,
      errores_facebook: erroresFb,
      por_campania: porCampania.sort((a, b) => b.vistos - a.vistos),
    }), { headers: CORS })
  } catch (e) {
    return new Response(JSON.stringify({ ok: false, error: String((e as any)?.message ?? e) }), { status: 500, headers: CORS })
  }
})

// Trae los leads de una campaña (campaign → adsets → ads → leads), solo desde DESDE.
async function leadsDeCampania(campaignId: string, token: string): Promise<{ leads: any[]; anuncios: number; destinos: string[] }> {
  const out: any[] = []
  // Se cuentan los anuncios para distinguir "la campaña no tiene anuncios" de
  // "tiene anuncios pero ninguno ha dado leads". Son problemas distintos.
  let anuncios = 0
  // destination_type es lo que de verdad decide si habrá leads que traer.
  // El objetivo OUTCOME_LEADS abarca varios destinos: formulario instantáneo
  // (ON_AD), WhatsApp, Messenger, llamadas, sitio web... y solo el formulario
  // produce leads descargables. Con cualquier otro destino, cero leads es el
  // resultado CORRECTO, no una falla del sync.
  const destinos = new Set<string>()
  const adsets = await gAll(`${GRAPH}/${campaignId}/adsets?fields=id,name,destination_type&limit=100&access_token=${token}`)
  for (const as of adsets) {
    if (as.destination_type) destinos.add(as.destination_type)
    const ads = await gAll(`${GRAPH}/${as.id}/ads?fields=id,name&limit=100&access_token=${token}`)
    anuncios += ads.length
    for (const ad of ads) {
      const leads = await gAll(`${GRAPH}/${ad.id}/leads?fields=id,created_time,field_data&limit=100&access_token=${token}`)
      for (const l of leads) {
        if (Date.parse(l.created_time) < DESDE) continue
        const p = parseLead(l.field_data)
        out.push({
          meta_lead_id: l.id, nombre: p.nombre, telefono: p.telefono, email: p.email,
          ad_set: as.name, ad: ad.name, extra: p.extra, lead_created_at: l.created_time,
        })
      }
    }
  }
  return { leads: out, anuncios, destinos: [...destinos] }
}

/**
 * Busca una respuesta por PALABRA CLAVE, no por el texto exacto de la pregunta.
 *
 * Antes se leía la clave literal, por ejemplo
 * '¿cuál_es_tu_presupuesto_para_tu_nuevo_hogar?'. Cada anuncio redacta sus
 * preguntas a su manera —otra campaña preguntaba '...para_tu_casa?'— y con una
 * sola palabra distinta el dato se perdía EN SILENCIO: llegaba a `extra` pero
 * nunca pasaba al CRM. Así fue como Reyna Segura dijo su presupuesto y el campo
 * quedó vacío.
 *
 * Buscando por palabra clave, y sin acentos, cualquier redacción que mencione
 * "presupuesto" o "zona" entra.
 */
function respuesta(extra: Record<string, string> | null | undefined, ...claves: string[]): string | null {
  if (!extra) return null
  const limpiar = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  for (const [pregunta, valor] of Object.entries(extra)) {
    if (!valor) continue
    const p = limpiar(pregunta)
    if (claves.some(c => p.includes(c))) return valor
  }
  return null
}

function parseLead(fd: any[]): { nombre: string; telefono: string; email: string; extra: Record<string, string> } {
  const extra: Record<string, string> = {}
  let nombre = '', telefono = '', email = ''
  for (const f of fd || []) {
    const v = (f.values && f.values[0]) || ''
    const n = String(f.name || '')
    if (['full_name', 'nombre', 'name'].includes(n)) nombre = v
    else if (['phone', 'phone_number', 'telefono'].includes(n)) telefono = v
    else if (['email', 'correo'].includes(n)) email = v
    else extra[n] = v
  }
  return { nombre, telefono, email, extra }
}

/**
 * Errores que Facebook devolvió durante esta corrida.
 *
 * Antes gAll() escribía el error en consola y devolvía vacío. Una campaña a la
 * que Facebook niega los leads —falta de permiso sobre la página del
 * formulario es lo típico— quedaba en CERO y el sync reportaba éxito. Nadie se
 * enteraba hasta que el asesor decía "me llegaron 7 y la app dice 0".
 *
 * Ahora se juntan y salen en la respuesta, junto al desglose por campaña.
 */
const erroresFb: string[] = []

async function gAll(url: string): Promise<any[]> {
  const out: any[] = []
  let next: string | null = url
  while (next) {
    try {
      const r = await fetch(next)
      const j: any = await r.json()
      if (j.error) {
        // Sin el token: el mensaje de Facebook lleva la URL completa y ahí va
        // el access_token.
        const donde = next.replace(/access_token=[^&]*/, 'access_token=***')
        const msg = `${j.error.message}${j.error.error_user_msg ? ' — ' + j.error.error_user_msg : ''}`
        console.error('[fb]', msg, donde)
        erroresFb.push(msg)
        break
      }
      for (const it of (j.data || [])) out.push(it)
      next = j.paging?.next ?? null
    } catch (e) {
      const msg = `Sin respuesta de Facebook: ${String((e as any)?.message ?? e)}`
      console.error('[fb]', msg)
      erroresFb.push(msg)
      break
    }
  }
  return out
}

// Envía la notificación al asesor por WhatsApp usando la PLANTILLA aprobada
// (obligatoria para mensajes de negocio) desde el número de producción del bot.
async function enviarWhatsApp(
  to: string, nombre: string | null, numero: string | null, respuestas: string,
): Promise<{ ok: boolean; sid?: string; error?: string }> {
  const sid = Deno.env.get('TWILIO_SID'), tok = Deno.env.get('TWILIO_TOKEN'), from = Deno.env.get('TWILIO_FROM')
  const contentSid = Deno.env.get('TWILIO_CONTENT_SID')
  if (!sid || !tok || !from) return { ok: false, error: 'faltan credenciales de Twilio' }
  if (!to) return { ok: false, error: 'sin telefono destino' }
  try {
    const auth = btoa(`${sid}:${tok}`)
    const params: Record<string, string> = { From: `whatsapp:${from}`, To: `whatsapp:${normalizarTel(to)}` }
    if (contentSid) {
      params.ContentSid = contentSid
      params.ContentVariables = JSON.stringify({ '1': nombre || 'Sin nombre', '2': numero || 's/n', '3': respuestas || 'Sin datos' })
    } else {
      // OJO: sin plantilla aprobada, WhatsApp NO entrega mensajes que inicia
      // un negocio fuera de la ventana de 24 horas. Twilio lo acepta igual, el
      // mensaje sale como "enviado" y nunca llega. Este camino es solo un
      // respaldo; si TWILIO_CONTENT_SID falta, hay que arreglarlo, no confiar
      // en esto.
      params.Body = `Tienes un nuevo cliente en tu CRM de campaña\nNombre: ${nombre || 'Sin nombre'}\nNúmero: ${numero || 's/n'}\nRespuestas: ${respuestas}`
    }
    const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: 'POST', headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params).toString(),
    })
    const j = await r.json().catch(() => ({} as any))
    if (!r.ok) {
      // El mensaje de Twilio dice exactamente que paso: plantilla no aprobada,
      // numero sin WhatsApp, saldo agotado. Guardarlo ahorra adivinar.
      return { ok: false, error: `Twilio ${r.status} ${j?.code ?? ''}: ${j?.message ?? ''}`.slice(0, 300) }
    }
    // Twilio ACEPTO el mensaje. Que WhatsApp lo ENTREGUE es otra cosa, y por
    // eso se guarda el sid: con el se consulta el estado real despues.
    return { ok: true, sid: j?.sid }
  } catch (e) {
    return { ok: false, error: String((e as Error)?.message ?? e).slice(0, 300) }
  }
}

// Normaliza un teléfono mexicano a formato internacional (+52…) para WhatsApp.
function normalizarTel(tel: string): string {
  let p = String(tel ?? '').replace(/\D/g, '')
  if (p.startsWith('5252')) p = p.slice(2)
  if (p.startsWith('521') && p.length === 13) p = '52' + p.slice(3)
  if (p.length === 10) p = '52' + p
  return '+' + p
}

// Limpia los nombres de campo del formulario de Facebook (¿que_zona? → que zona).
function limpiar(s: string): string { return String(s ?? '').replace(/[¿?]/g, '').replace(/_/g, ' ').trim() }

// Junta las preguntas/respuestas del formulario en una sola línea para la plantilla.
function respuestasStr(extra: Record<string, string> | null): string {
  const ps = Object.entries(extra || {})
  if (!ps.length) return 'Sin datos adicionales'
  return ps.map(([k, v]) => `${limpiar(k)}: ${limpiar(String(v))}`).join(' · ')
}

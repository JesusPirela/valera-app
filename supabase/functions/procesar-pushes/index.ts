import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { quienLlama, noAutorizado } from '../_shared/auth.ts'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

// Edge Function llamada por pg_cron cada minuto.
// Consulta todas las notificaciones con push_enviado=FALSE (últimas 24h),
// envía los push a Expo en batches de 100 y marca las filas como enviadas.
// Incluye data con tipo e IDs para que la app pueda hacer deep linking al tocar.

interface Notificacion {
  id: string
  user_id: string
  titulo: string
  mensaje: string
  tipo: string
  propiedad_id: string | null
  cliente_id: string | null
  chatbot_lead_id: string | null
  accion_url: string | null
}

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send'
const BATCH_SIZE = 100

// Los avisos que no admiten espera. El resto puede llegar cuando el celular
// despierte; estos no, porque su razón de ser es insistir.
// 'alarma_prueba' es el aviso que uno se manda a si mismo desde el perfil.
// Va en la misma lista a proposito: la prueba solo sirve si recorre el camino
// completo, el mismo que un lead de verdad.
const TIPOS_ALARMA = new Set(['alarma_lead', 'alarma_retro', 'alarma_prueba'])

type MensajePush = {
  to: string
  title: string
  body: string
  sound: string
  data?: Record<string, unknown>
  priority: 'default' | 'high'
  channelId?: string
  categoryId?: string
  /** iOS. Con guion: 'timeSensitive' lo rechaza el API de Expo. */
  interruptionLevel?: 'active' | 'critical' | 'passive' | 'time-sensitive'
}

// Tienen que coincidir EXACTO con lib/notificaciones-locales.ts. Si el nombre
// del canal no existe en el celular, Android manda el push al canal por defecto
// y se pierden el sonido largo y el cartel, sin dar ningún error.
const CANAL_ALARMAS = 'alarmas_v1'
const CATEGORIA_ALARMA = 'alarma'
const SONIDO_ALARMA = 'alarma_valera.wav'

// Canal de respaldo para quien todavia no tiene la 1.0.7.
//
// El cartel que sale encima de la pantalla lo decide la IMPORTANCIA del canal,
// no el push. Sin canal, Android mete el aviso en uno generico de importancia
// media ("Miscellaneous") que solo llega a la bandeja. Pero la app ya crea
// desde hace tiempo 'recordatorios' en importancia alta, y ese si hace cartel:
// comprobado en un aparato real, pantalla desbloqueada y fuera de la app.
//
// Se usa solo para alarmas. El sonido sera el del canal (corto), no los 20 s,
// porque el wav vive en el binario de la 1.0.7.
//
// El riesgo conocido: 'recordatorios' lo crea programarRecordatorios() al
// montar el layout de prospectador, asi que falta en un aparato que nunca haya
// entrado ahi, y un canal inexistente hace que Android tire el aviso en
// silencio. Hoy no muerde: la alarma solo cubre leads de campana, que son de
// prospector_plus y gerentes, y todos viven en ese layout.
const CANAL_RESPALDO = 'recordatorios'

// Interruptor de la pantalla de alarma. Ponerlo en false y desplegar la apaga
// en todos los celulares al instante. Ver dónde se usa, más abajo.
const PANTALLA_ALARMA = true

// El wav y la categoría viven dentro del binario; la 1.0.7 es la primera que
// los trae. Pedírselos a una app vieja no es inofensivo: en iOS, un sonido que
// no está en el paquete deja la notificación MUDA, que es justo lo contrario de
// lo que busca una alarma. Así que a quien siga en una versión anterior se le
// manda el aviso normal.
const VERSION_CON_SONIDO = [1, 0, 7]

function traeElSonido(version: string | null, plataforma: string | null): boolean {
  if (!version) return false
  // 'web' aquí significa que lo último que escribió fue un navegador, así que
  // no sabemos qué versión tiene el celular dueño del token. Ante la duda, el
  // aviso normal: equivocarse al alza deja la notificación muda en iOS.
  if (plataforma !== 'android' && plataforma !== 'ios') return false
  const v = version.split('.').map(n => Number(n) || 0)
  for (let i = 0; i < 3; i++) {
    const a = v[i] ?? 0, b = VERSION_CON_SONIDO[i]
    if (a !== b) return a > b
  }
  return true
}

async function enviarBatch(
  supabase: ReturnType<typeof createClient>,
  mensajes: MensajePush[]
) {
  if (!mensajes.length) return
  try {
    const resp = await fetch(EXPO_PUSH_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(mensajes),
    })
    const json = await resp.json().catch(() => null)
    if (!resp.ok) {
      console.error('[Push] Expo error HTTP', resp.status, json)
      return
    }
    const tickets = (json?.data ?? []) as { status: string; details?: { error?: string } }[]
    const tokensInvalidos: string[] = []
    tickets.forEach((ticket, i) => {
      if (ticket.status === 'error' && ticket.details?.error === 'DeviceNotRegistered') {
        tokensInvalidos.push(mensajes[i].to)
      }
    })
    if (tokensInvalidos.length > 0) {
      await supabase.from('profiles').update({ push_token: null }).in('push_token', tokensInvalidos)
    }
  } catch (e) {
    console.error('[Push] Error enviando batch:', e)
  }
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  // Solo el cron/otras funciones (llave de servicio) o un usuario con sesión.
  if (!(await quienLlama(req))) return noAutorizado(CORS)
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, serviceKey)

  // Notificaciones pendientes de las últimas 24 horas
  const { data: notificaciones, error } = await supabase
    .from('notificaciones')
    .select('id, user_id, titulo, mensaje, tipo, propiedad_id, cliente_id, chatbot_lead_id, accion_url')
    .eq('push_enviado', false)
    .gte('created_at', new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString())
    .order('created_at', { ascending: true })
    .limit(500)

  if (error) {
    console.error('[Push] Error consultando notificaciones:', error)
    return new Response(JSON.stringify({ ok: false, error: String(error) }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  const pendientes = (notificaciones ?? []) as Notificacion[]

  if (!pendientes.length) {
    return new Response(JSON.stringify({ ok: true, enviadas: 0 }), {
      headers: { 'Content-Type': 'application/json' },
    })
  }

  // Marcar como enviadas ANTES de despachar para evitar doble envío si
  // la función falla a mitad del lote.
  const ids = pendientes.map(n => n.id)
  await supabase.from('notificaciones').update({ push_enviado: true }).in('id', ids)

  // Obtener push_tokens de todos los usuarios involucrados
  const userIds = [...new Set(pendientes.map(n => n.user_id))]
  const { data: profiles } = await supabase
    .from('profiles')
    .select('id, push_token, app_version, app_platform, push_token_alarmas, alarmas_so_version')
    .in('id', userIds)
    .not('push_token', 'is', null)

  // Datos de los leads que menciona alguna alarma, para el recuadro del cuadro.
  // Una sola consulta para todos, no una por aviso.
  const idsLead = [...new Set(
    pendientes.filter(n => TIPOS_ALARMA.has(n.tipo) && n.cliente_id).map(n => n.cliente_id as string),
  )]
  const leads = new Map<string, { nombre: string | null; zona_busqueda: string | null; presupuesto: string | null }>()
  if (idsLead.length) {
    const { data: cls } = await supabase
      .from('clientes').select('id, nombre, zona_busqueda, presupuesto').in('id', idsLead)
    for (const c of cls ?? []) {
      leads.set(c.id as string, {
        nombre: c.nombre as string | null,
        zona_busqueda: c.zona_busqueda as string | null,
        presupuesto: c.presupuesto as string | null,
      })
    }
  }

  // El telefono de la APP DE ALARMAS, que es otro destino.
  //
  // Es un programa distinto, con su propia instalacion y su propio token.
  // Apple entrega por token, no por persona: el aviso que va al token de
  // Valera llega a Valera, y en iPhone esa es justo la app que no puede hacer
  // sonar nada con la pantalla bloqueada. Si alguien trae las dos instaladas,
  // la alarma se manda a las dos y gana la que pueda.
  const tokenAlarmas = new Map<string, string>()
  const tokenMap = new Map<string, string>()
  const sonidoOk = new Map<string, boolean>()
  for (const p of profiles ?? []) {
    if (p.push_token_alarmas) tokenAlarmas.set(p.id, p.push_token_alarmas as string)
    if (p.push_token) {
      tokenMap.set(p.id, p.push_token as string)
      sonidoOk.set(p.id, traeElSonido(p.app_version as string | null, p.app_platform as string | null))
    }
  }

  // Construir mensajes incluyendo data para deep linking al tocar la notificación
  const mensajes = pendientes
    .map(n => {
      const token = tokenMap.get(n.user_id)
      if (!token) return null
      const data: Record<string, unknown> = { tipo: n.tipo, notificacion_id: n.id }
      if (n.propiedad_id) data.propiedad_id = n.propiedad_id
      if (n.cliente_id) data.cliente_id = n.cliente_id
      if (n.chatbot_lead_id) data.chatbot_lead_id = n.chatbot_lead_id
      if (n.accion_url) data.accion_url = n.accion_url
      const esAlarma = TIPOS_ALARMA.has(n.tipo)
      // Interruptor de emergencia de la pantalla que sale encima de otras apps.
      //
      // El código nativo abre esa pantalla SOLO si ve esta bandera, nunca por
      // el tipo del aviso. Si resultara molesta o fallara en algún celular,
      // basta con poner PANTALLA_ALARMA en false aquí y desplegar: deja de
      // salir en todos los aparatos de inmediato. Sin esto, cualquier problema
      // costaría otra build y otra revisión de Google, con días de por medio,
      // porque lo nativo no se arregla por OTA.
      if (esAlarma && PANTALLA_ALARMA) {
        data.pantalla_alarma = '1'
        // Lo que va en el recuadro lila del cuadro: el nombre del lead con su
        // zona y presupuesto. Es la información por la que la persona decide
        // si contesta ya; sin ella el cuadro solo diría "tienes un lead" y
        // habría que entrar a la app para saber cuál.
        const lead = n.cliente_id ? leads.get(n.cliente_id) : null
        // Con varios pendientes no hay un cliente al que apuntar, así que se
        // usa el título, que ya dice cuántos son.
        data.lead_nombre = lead?.nombre ?? n.titulo.replace(/^[^\p{L}\d]+/u, '')
        const detalle = [lead?.zona_busqueda, lead?.presupuesto].filter(Boolean).join(' · ')
        if (detalle) data.lead_detalle = detalle
      }
      // La alarma completa —20 s de pitidos y botones— solo si esa persona ya
      // tiene el binario que los trae. Si no, el canal de respaldo: cartel y
      // sonido corto, que es casi todo lo que importa y funciona hoy.
      const alarmaCompleta = esAlarma && sonidoOk.get(n.user_id) === true
      return {
        to: token,
        title: n.titulo,
        body: n.mensaje,
        // En Android el sonido lo pone el canal y este campo solo sirve para
        // encenderlo; en iOS, que no tiene canales, es el que elige el archivo.
        sound: alarmaCompleta ? SONIDO_ALARMA : 'default',
        data,
        // Sin priority 'high', Android guarda el push mientras el celular está
        // en reposo y lo suelta cuando algo lo despierta —abrir la app, por
        // ejemplo—. Por eso el aviso "solo salía al entrar".
        priority: 'high' as const,
        // Lo único que iOS ofrece parecido al cuadro de Android, que allá es
        // imposible: un aviso de "tiempo sensible" atraviesa Concentración y No
        // Molestar, enciende la pantalla al instante y suena aunque el teléfono
        // esté silenciado por Focus.
        //
        // Solo para alarmas. Ponerlo en todos los avisos sería abusar: iOS
        // aprende de eso y acaba degradando los que sí importan.
        //
        // La grafía es 'time-sensitive' con guion. Comprobado contra el API de
        // Expo: 'timeSensitive' lo rechaza con error de validación.
        //
        // En Android este campo se ignora.
        ...(esAlarma ? { interruptionLevel: 'time-sensitive' as const } : {}),
        // El canal manda sobre el cartel y el sonido. Los avisos que no son
        // alarma se quedan sin canal, en el genérico de importancia media, para
        // no volverlos igual de ruidosos.
        // La categoría es la que dibuja los botones Atender / Posponer 1 h.
        ...(alarmaCompleta
              ? { channelId: CANAL_ALARMAS, categoryId: CATEGORIA_ALARMA }
              : esAlarma ? { channelId: CANAL_RESPALDO } : {}),
      }
    })
    .filter((m): m is NonNullable<typeof m> => m !== null)

  // ── El segundo envío: el que despierta a la app ──────────────────────────
  //
  // Por qué hacen falta dos y no uno.
  //
  // Cuando el envío lleva título y cuerpo, Android muestra la notificación POR
  // SU CUENTA y nunca llama al código de la app. Es el comportamiento normal de
  // FCM con la app en segundo plano, y da igual qué servicio tengas registrado.
  // Por eso el cuadro salía al probarlo desde la app y jamás con un aviso real:
  // nuestro código no llegaba a ejecutarse.
  //
  // Un envío SOLO CON DATOS no lo puede mostrar el sistema —no hay texto que
  // mostrar—, así que Android se lo entrega a la app. Ahí es donde se dibuja el
  // cuadro. Medido en un teléfono real: con título y cuerpo no sale nunca; solo
  // con datos, sale.
  //
  // Se mandan los dos: el normal deja la notificación en la bandeja, y este
  // despierta a la app. El segundo no muestra nada por su cuenta, así que no
  // hay aviso duplicado.
  const despertadores = pendientes
    .filter(n => TIPOS_ALARMA.has(n.tipo) && PANTALLA_ALARMA && tokenMap.has(n.user_id))
    .map(n => {
      const lead = n.cliente_id ? leads.get(n.cliente_id) : null
      const detalle = [lead?.zona_busqueda, lead?.presupuesto].filter(Boolean).join(' · ')
      return {
        to: tokenMap.get(n.user_id)!,
        // Sin title ni body A PROPÓSITO: son justo los que harían que el
        // sistema se lo quede.
        priority: 'high' as const,
        data: {
          pantalla_alarma: '1',
          lead_nombre: lead?.nombre ?? n.titulo.replace(/^[^\p{L}\d]+/u, ''),
          ...(detalle ? { lead_detalle: detalle } : {}),
        },
      }
    })

  // Lo mismo, pero a la app de alarmas de quien la tenga.
  //
  // Lleva title y body a diferencia del despertador: aqui SI queremos que el
  // sistema lo muestre, porque es el unico aviso que esa app recibe y en
  // iPhone es lo que la despierta para poner a sonar la alarma.
  const paraAppAlarmas = pendientes
    .filter(n => TIPOS_ALARMA.has(n.tipo) && tokenAlarmas.has(n.user_id))
    .map(n => {
      const lead = n.cliente_id ? leads.get(n.cliente_id) : null
      const detalle = [lead?.zona_busqueda, lead?.presupuesto].filter(Boolean).join(' · ')
      return {
        to: tokenAlarmas.get(n.user_id)!,
        title: n.titulo,
        body: n.mensaje,
        sound: 'default',
        priority: 'high' as const,
        interruptionLevel: 'time-sensitive' as const,
        // mutable-content, para que la extension de la app de alarmas pueda
        // correr y programar la alarma antes de que se muestre el aviso.
        mutableContent: true,
        data: {
          alarma: '1',
          notificacion_id: n.id,
          lead_nombre: lead?.nombre ?? n.titulo.replace(/^[^\p{L}\d]+/u, ''),
          ...(detalle ? { lead_detalle: detalle } : {}),
          ...(n.cliente_id ? { cliente_id: n.cliente_id } : {}),
        },
      }
    })

  for (let i = 0; i < mensajes.length; i += BATCH_SIZE) {
    await enviarBatch(supabase, mensajes.slice(i, i + BATCH_SIZE))
  }

  for (let i = 0; i < paraAppAlarmas.length; i += BATCH_SIZE) {
    await enviarBatch(supabase, paraAppAlarmas.slice(i, i + BATCH_SIZE) as any)
  }

  // Después de los normales, para que la notificación ya esté puesta cuando
  // aparezca el cuadro y no al revés.
  for (let i = 0; i < despertadores.length; i += BATCH_SIZE) {
    await enviarBatch(supabase, despertadores.slice(i, i + BATCH_SIZE) as any)
  }

  console.log(`[Push] Enviadas: ${mensajes.length} / ${pendientes.length} pendientes · despertadores: ${despertadores.length} · app de alarmas: ${paraAppAlarmas.length}`)

  return new Response(
    JSON.stringify({
      ok: true,
      pendientes: pendientes.length,
      enviadas: mensajes.length,
      despertadores: despertadores.length,
      app_alarmas: paraAppAlarmas.length,
    }),
    { headers: { 'Content-Type': 'application/json' } }
  )
})

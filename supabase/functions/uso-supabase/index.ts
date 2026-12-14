// Consumo de Supabase (tráfico de archivos) por día + reporte del mes.
//
//   { accion: 'dia', fecha?: 'YYYY-MM-DD' }  → mide ese día de México (default: ayer)
//   { accion: 'reporte', mes?: 'YYYY-MM' }   → avisa a los admins el total del mes (default: el pasado)
//
// Cron (x-sync-secret) o a mano un admin. Lee los registros de tráfico con la
// API de administración (secreto MGMT_PAT): Supabase los guarda 7 días y
// solo deja pedir 24 h por consulta, por eso se mide cada noche.

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { quienLlama } from '../_shared/auth.ts'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-sync-secret',
  'Content-Type': 'application/json',
}
const REF = 'ystxicgrryyzhrxinsbq'
const INCLUIDO_GB = 250          // tráfico incluido en el plan Pro (sin y con caché, cada uno)
const ALERTA_GB = 150            // aviso a media cuenta si el mes ya va en esto

const PATH = "log_attributes['request.path']"
const ST = "log_attributes['response.status_code']"
const BASE = `source = 'edge_logs' and log_attributes['request.method'] = 'GET' and startsWith(${PATH}, '/storage/v1/object/')`

async function logs(sql: string, ini: Date, fin: Date): Promise<any[]> {
  const pat = Deno.env.get('MGMT_PAT')
  if (!pat) throw new Error('Falta el secreto MGMT_PAT')
  const u = new URL(`https://api.supabase.com/v1/projects/${REF}/analytics/endpoints/logs`)
  u.searchParams.set('sql', sql)
  u.searchParams.set('iso_timestamp_start', ini.toISOString())
  u.searchParams.set('iso_timestamp_end', fin.toISOString())
  const r = await fetch(u, { headers: { Authorization: `Bearer ${pat}` } })
  const j = await r.json().catch(() => ({}))
  if (!r.ok || j.error) throw new Error(`Registros: ${r.status} ${JSON.stringify(j.error ?? j).slice(0, 200)}`)
  return j.result ?? []
}

const gb = (b: number) => (b / 1024 ** 3)
const fmt = (b: number) => (gb(b) >= 1 ? `${gb(b).toFixed(1)} GB` : `${(b / 1024 ** 2).toFixed(0)} MB`)
const NOMBRE: Record<string, string> = { 'vu-reels': 'reels', propiedades: 'fotos de propiedades', 'videos-marketing': 'videos de marketing', 'propiedades-videos': 'videos de propiedades', avatares: 'fotos de perfil' }

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  const responder = (b: unknown) => new Response(JSON.stringify(b), { headers: CORS })
  let ok = req.headers.get('x-sync-secret') === Deno.env.get('SYNC_SECRET')
  if (!ok) { const q = await quienLlama(req); ok = !!q && (q.servidor || q.role === 'admin') }
  if (!ok) return new Response(JSON.stringify({ error: 'No autorizado' }), { status: 401, headers: CORS })

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  try {
    const body = await req.json().catch(() => ({}))

    if ((body.accion ?? 'dia') === 'dia') {
      // Día de México = de 06:00 UTC a 06:00 UTC del siguiente (24 h exactas).
      const ayer = new Date(Date.now() - 86400e3).toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' })
      const fecha = /^\d{4}-\d{2}-\d{2}$/.test(body.fecha ?? '') ? body.fecha : ayer
      const ini = new Date(`${fecha}T06:00:00Z`), fin = new Date(ini.getTime() + 86400e3)

      const [completas, rangos, totales] = await Promise.all([
        logs(`select splitByChar('/', ${PATH})[6] as bucket,
                     arrayStringConcat(arraySlice(splitByChar('/', ${PATH}), 7), '/') as nombre, count() as n
              from logs where ${BASE} and ${ST} = '200'
                and splitByChar('/', ${PATH})[5] in ('public', 'sign', 'authenticated')
              group by bucket, nombre limit 50000`, ini, fin),
        logs(`select splitByChar('/', ${PATH})[6] as bucket,
                     sum(toInt64OrZero(splitByChar('/', splitByChar('-', log_attributes['response.headers.content_range'])[2])[1])
                       - toInt64OrZero(splitByChar('-', splitByChar(' ', log_attributes['response.headers.content_range'])[2])[1]) + 1) as bytes
              from logs where ${BASE} and ${ST} = '206' and log_attributes['response.headers.content_range'] != ''
              group by bucket`, ini, fin),
        logs(`select count() as n, countIf(log_attributes['response.headers.cf_cache_status'] = 'HIT') as cache
              from logs where ${BASE}`, ini, fin),
      ])
      const dec = (x: string) => { try { return decodeURIComponent(x) } catch { return x } }
      const { data, error } = await db.rpc('registrar_uso_supabase', {
        p_fecha: fecha,
        p_completas: completas.map((c: any) => ({ bucket: c.bucket, nombre: dec(c.nombre), n: Number(c.n) })),
        p_rangos: rangos.filter((r: any) => r.bucket).map((r: any) => ({ bucket: r.bucket, bytes: Number(r.bytes) })),
        p_peticiones: Number(totales[0]?.n ?? 0), p_desde_cache: Number(totales[0]?.cache ?? 0),
      })
      if (error) throw new Error(error.message)

      // Aviso a media cuenta: solo el día que el mes cruza el umbral.
      const { data: mes } = await db.rpc('reporte_uso_supabase', { p_mes: fecha })
      const total = Number((mes as any)?.bytes_archivos ?? 0)
      const hoy = Number((data as any)?.bytes ?? 0)
      if (gb(total) >= ALERTA_GB && gb(total - hoy) < ALERTA_GB) {
        await avisarAdmins(db, `⚠️ Tráfico de archivos alto este mes: ${fmt(total)}`,
          `Ya van ${fmt(total)} de tráfico de archivos en el mes (el plan incluye unos ${INCLUIDO_GB} GB). Lo que más gasta: ${top(mes as any)}.`)
      }
      // Reels: avisar el día que cruzan el tope de descargas o el tope total
      // (los límites viven en reels_estado; aquí solo se avisa).
      const { data: cupo } = await db.rpc('reels_estado')
      const reelsMes = Number((mes as any)?.por_bucket?.['vu-reels'] ?? 0)
      const reelsHoy = Number((data as any)?.por_bucket?.['vu-reels'] ?? 0)
      for (const [limGb, titulo, txt] of [
        [Number((cupo as any)?.total_gb ?? 50), '⏸️ Los reels se pausaron este mes', 'Nadie del equipo los puede ver hasta el día 1 (los admins sí).'],
        [Number((cupo as any)?.descargas_gb ?? 40), '⬇️ Se apagaron las descargas de reels', 'Se pueden seguir viendo; las descargas vuelven el día 1.'],
      ] as [number, string, string][]) {
        if (gb(reelsMes) >= limGb && gb(reelsMes - reelsHoy) < limGb) {
          await avisarAdmins(db, titulo, `Los reels llevan ${fmt(reelsMes)} de tráfico este mes (tope ${limGb} GB). ${txt}`)
          break
        }
      }
      return responder({ dia: data, mes })
    }

    if (body.accion === 'reporte') {
      const mesPasado = new Date(Date.now() - 20 * 86400e3)
      const ref = /^\d{4}-\d{2}$/.test(body.mes ?? '') ? `${body.mes}-01` : mesPasado.toISOString().slice(0, 10)
      const { data: r, error } = await db.rpc('reporte_uso_supabase', { p_mes: ref })
      if (error) throw new Error(error.message)
      const m: any = r
      const nombreMes = new Date(`${m.mes}-15T12:00:00Z`).toLocaleDateString('es-MX', { month: 'long', year: 'numeric', timeZone: 'UTC' })
      const pct = Math.round((gb(Number(m.bytes_archivos)) / INCLUIDO_GB) * 100)
      await avisarAdmins(db, `📊 Consumo de Supabase en ${nombreMes}: ${fmt(Number(m.bytes_archivos))}`,
        `Tráfico de archivos: ${fmt(Number(m.bytes_archivos))} (${pct}% de los ~${INCLUIDO_GB} GB del plan) en ${m.dias_medidos} días medidos. ` +
        `Por tipo: ${top(m)}. Almacenamiento: ${fmt(Number(m.storage_bytes ?? 0))}. Base de datos: ${fmt(Number(m.db_bytes ?? 0))}.`)
      return responder({ reporte: m })
    }

    return responder({ error: 'Acción desconocida' })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    console.error('[uso-supabase]', msg)
    return responder({ error: msg })
  }
})

function top(m: any): string {
  const pares = Object.entries(m?.por_bucket ?? {}).map(([b, v]) => [b, Number(v)] as [string, number]).sort((a, b) => b[1] - a[1])
  return pares.slice(0, 4).map(([b, v]) => `${NOMBRE[b] ?? b} ${fmt(v)}`).join(', ') || 'sin datos'
}

async function avisarAdmins(db: any, titulo: string, mensaje: string) {
  const { data: admins } = await db.from('profiles').select('id').eq('role', 'admin')
  if (!admins?.length) return
  await db.from('notificaciones').insert(admins.map((a: any) => ({
    user_id: a.id, tipo: 'sistema', leida: false, push_enviado: false, titulo, mensaje,
  })))
}

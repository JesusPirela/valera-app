// Valeria y la bitácora de "Mi día", sin IA (0 tokens), igual que
// lib/valeria-acciones.ts:
//
//   · "Anota en mi bitácora que Carlos quiere ver casas el sábado"
//       → guarda la nota en la bitácora de hoy.
//   · "¿Qué hice hoy?", "resumen de ayer", "¿cómo me fue el martes?"
//       → resume ese día con los datos de bitacora_dia.
//   · "¿Por dónde empiezo hoy?", "¿qué hago hoy?"
//       → los pendientes más urgentes, con botones para atenderlos.
//
// Si el texto no es uno de estos pedidos, regresa null y sigue el camino de
// siempre (acciones locales y luego la IA).
import { supabase } from './supabase'
import { hoyMX, ayerMX, limitesDiaMX } from './fecha-mx'
import { resumenBitacora, nombreDia, type FilaBitacora } from '../components/Bitacora'
import type { RespuestaLocal } from './valeria-acciones'
import { avisarBitacora } from './valeria-bus'

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')

const RE_BITACORA = /\b(bitacora|diario|mi dia)\b/
const RE_ANOTAR = /\b(anot\w*|apunt\w*|agreg\w*|guard\w*|escrib\w*|pon(me|le|lo)?|registr\w*)\b/
const RE_RESUMEN = /\b(que hice|que he hecho|que llevo|resum\w*|como me fue|como voy|como va mi dia|mi dia de|como estuvo mi dia|cuanto llevo|mi bitacora)\b/
const RE_PLAN = /\b(por ?donde (empiezo|comienzo|arranco|le empiezo|inicio)|que (hago|me toca|tengo que hacer|debo hacer|sigue) (hoy|ahorita|ahora)|(plan|pendientes) (de|del|para) (hoy|dia|mi dia)|mis pendientes|que pendientes tengo|a quien (le )?(llamo|escribo|contacto) (hoy|primero|ahorita))\b/

const DIAS_SEMANA = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado']

function sumarDia(fecha: string, delta: number): string {
  const d = new Date(fecha + 'T12:00:00Z')
  d.setUTCDate(d.getUTCDate() + delta)
  return d.toISOString().slice(0, 10)
}

/** "hoy", "ayer", "antier", "el martes", "el 15" → 'YYYY-MM-DD' (nunca en el futuro). */
function diaDe(t: string): string {
  const hoy = hoyMX()
  if (/\b(antier|anteayer|antes de ayer)\b/.test(t)) return sumarDia(hoy, -2)
  if (/\bayer\b/.test(t)) return ayerMX()
  const ds = DIAS_SEMANA.findIndex(d => new RegExp(`\\b${d}\\b`).test(t))
  if (ds >= 0) {
    const dowHoy = new Date(hoy + 'T12:00:00Z').getUTCDay()
    const atras = (dowHoy - ds + 7) % 7
    return sumarDia(hoy, -atras)
  }
  const m = t.match(/\b(?:el|dia)\s+(\d{1,2})\b/)
  if (m) {
    const n = Number(m[1])
    if (n >= 1 && n <= 31) {
      let f = hoy.slice(0, 8) + String(n).padStart(2, '0')
      if (f > hoy) { const d = new Date(hoy.slice(0, 8) + '01T12:00:00Z'); d.setUTCMonth(d.getUTCMonth() - 1); f = d.toISOString().slice(0, 8) + String(n).padStart(2, '0') }
      return f
    }
  }
  return hoy
}

/** El texto de la nota: lo que va después de "que", de ":" o de "bitácora". */
function textoNota(original: string): string {
  let s = original.trim()
  const dosPuntos = s.indexOf(':')
  if (dosPuntos >= 0 && dosPuntos < 60) s = s.slice(dosPuntos + 1)
  else {
    const n = norm(s)
    const que = n.search(/\bque\b/)
    const bit = n.search(/\b(bitacora|diario|mi dia)\b/)
    if (que >= 0 && (bit < 0 || que > bit - 25)) s = s.slice(que + 3)
    else if (bit >= 0) s = s.slice(bit).replace(/^\S+(\s+dia)?/i, '')
  }
  s = s.replace(/^[\s,.:;-]+/, '').trim()
  return s ? s[0].toUpperCase() + s.slice(1) : ''
}

export type PedidoBitacora = 'anotar' | 'resumen' | 'plan'

export function detectarBitacora(texto: string): PedidoBitacora | null {
  const t = norm(texto).replace(/[¿?¡!]/g, ' ')
  if (RE_PLAN.test(t)) return 'plan'
  if (RE_ANOTAR.test(t) && RE_BITACORA.test(t)) return 'anotar'
  if (/^\s*(oye |valeria |porfa )*(anota|apunta)(me|le)? que\b/.test(t)) return 'anotar'
  if (RE_RESUMEN.test(t) && !/\b(cliente|clientes|propiedad|propiedades|vr|ranking|mision\w*|nivel|xp|monedas|curso\w*|equipo)\b/.test(t)) return 'resumen'
  return null
}

const rutaBitacora = (dia: string) => `/(prospectador)/mi-dia?tab=bitacora&dia=${dia}`

export async function resolverBitacora(texto: string): Promise<RespuestaLocal | null> {
  const pedido = detectarBitacora(texto)
  if (!pedido) return null
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null

  // ── Anotar ──
  if (pedido === 'anotar') {
    const nota = textoNota(texto)
    if (nota.length < 3) {
      return { texto: '¿Qué quieres que anote? Dímelo así: "anota en mi bitácora que Carlos quiere ver casas el sábado".' }
    }
    const { error } = await supabase.from('bitacora').insert({ user_id: user.id, tipo: 'nota', texto: nota.slice(0, 1000) })
    if (error) return { texto: 'No pude guardar la nota en tu bitácora. Intenta de nuevo en un momento.' }
    avisarBitacora()
    return {
      texto: `📝 Listo, lo anoté en tu bitácora de hoy:\n\n“${nota}”`,
      acciones: [{ k: 'ruta', etiqueta: '📓 Ver mi bitácora', ruta: rutaBitacora(hoyMX()) }],
    }
  }

  // ── Resumen de un día ──
  if (pedido === 'resumen') {
    const dia = diaDe(norm(texto))
    const { data, error } = await supabase.rpc('bitacora_dia', { p_user_id: user.id, p_dia: dia })
    if (error) return { texto: 'No pude leer tu bitácora ahorita. Intenta de nuevo en un momento.' }
    const filas = (data ?? []) as FilaBitacora[]
    const cuando = nombreDia(dia)
    const cuandoTxt = cuando === 'Hoy' ? 'hoy' : cuando === 'Ayer' ? 'ayer' : `el ${cuando}`
    if (!filas.length) {
      return {
        texto: dia === hoyMX()
          ? 'Hoy todavía no tienes nada en tu bitácora. ¿Quieres que te diga por dónde empezar?'
          : `${cuando[0].toUpperCase() + cuando.slice(1)} no hubo actividad registrada.`,
        acciones: dia === hoyMX() ? [{ k: 'pedir', etiqueta: '✨ ¿Por dónde empiezo?', texto: '¿por dónde empiezo hoy?' }] : undefined,
      }
    }
    const nums = resumenBitacora(filas).filter(r => r.v > 0).map(r => `${r.icono} ${r.v} ${r.k.toLowerCase()}`)
    const contactados = [...new Set(filas
      .filter(f => ['whatsapp', 'llamada', 'visita', 'seguimiento'].includes(f.tipo))
      .map(f => f.titulo.replace(/^(WhatsApp a|Llamó a|Visita con|Seguimiento a)\s+/, '')))]
    const etapas = filas.filter(f => f.tipo === 'etapa' && f.detalle)
      .map(f => `${f.titulo.replace(/ cambió de etapa$/, '')}: ${f.detalle}`)
    const citas = filas.filter(f => f.tipo === 'cita_agendada').map(f => f.titulo.replace(/^Se agendó cita con /, '') + (f.detalle ? ` (${f.detalle.toLowerCase()})` : ''))
    const notas = filas.filter(f => f.tipo === 'nota' && f.detalle).map(f => `“${f.detalle}”`)
    const lineas = [
      `📓 Esto hiciste ${cuandoTxt}:`,
      nums.length ? nums.join(' · ') : null,
      contactados.length ? `\n💬 Hablaste con: ${contactados.slice(0, 8).join(', ')}${contactados.length > 8 ? ` y ${contactados.length - 8} más` : ''}.` : null,
      etapas.length ? `\n🔄 Avanzaron:\n${etapas.slice(0, 5).map(e => `• ${e}`).join('\n')}` : null,
      citas.length ? `\n📅 Citas agendadas: ${citas.join(', ')}.` : null,
      notas.length ? `\n📝 Tus notas:\n${notas.slice(0, 3).map(n => `• ${n}`).join('\n')}` : null,
    ].filter(Boolean)
    const acciones: RespuestaLocal['acciones'] = [{ k: 'ruta', etiqueta: '📓 Ver la bitácora completa', ruta: rutaBitacora(dia) }]
    if (dia === hoyMX()) acciones.push({ k: 'pedir', etiqueta: '✨ ¿Qué me falta hoy?', texto: '¿por dónde empiezo hoy?' })
    return { texto: lineas.join('\n'), acciones }
  }

  // ── Por dónde empezar: lo más urgente de los pendientes ──
  const { inicio, fin } = limitesDiaMX(hoyMX())
  const hace14 = new Date(Date.now() - 14 * 86_400_000).toISOString()
  const EXCL = '("compro","compro_externo","descartado")'
  const [leads, recs, venc, hoy] = await Promise.all([
    supabase.from('clientes').select('id, nombre, created_at, wa_count, call_count')
      .eq('responsable_id', user.id).is('eliminado_at', null)
      .in('estado', ['por_perfilar', 'primer_contacto']).is('primer_contacto_at', null)
      .gte('created_at', hace14).order('created_at', { ascending: true }).limit(10),
    supabase.from('recordatorios').select('id, titulo, fecha_hora, cliente_id, clientes(nombre)')
      .eq('user_id', user.id).eq('completado', false)
      .gte('fecha_hora', inicio).lt('fecha_hora', fin).order('fecha_hora', { ascending: true }).limit(10),
    supabase.from('clientes').select('id, nombre, proximo_contacto')
      .eq('responsable_id', user.id).is('eliminado_at', null).not('estado', 'in', EXCL)
      .lt('proximo_contacto', inicio).order('proximo_contacto', { ascending: true }).limit(10),
    supabase.from('clientes').select('id, nombre, proximo_contacto')
      .eq('responsable_id', user.id).is('eliminado_at', null).not('estado', 'in', EXCL)
      .gte('proximo_contacto', inicio).lt('proximo_contacto', fin).order('proximo_contacto', { ascending: true }).limit(10),
  ])
  const hora = (iso: string) => new Date(iso).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Mexico_City' })
  type Paso = { id: string | null; nombre: string; por: string }
  const pasos: Paso[] = []
  const vistos = new Set<string>()
  const meter = (p: Paso) => { if (p.id) { if (vistos.has(p.id)) return; vistos.add(p.id) } pasos.push(p) }
  for (const l of (leads.data ?? []) as any[]) {
    if ((l.wa_count ?? 0) > 0 || (l.call_count ?? 0) > 0) continue
    meter({ id: l.id, nombre: l.nombre ?? 'Lead', por: '🔥 lead nuevo que nadie ha contactado' })
  }
  for (const r of (recs.data ?? []) as any[]) meter({ id: r.cliente_id, nombre: r.clientes?.nombre ?? r.titulo, por: `📅 hoy a las ${hora(r.fecha_hora)}: ${r.titulo}` })
  for (const v of (venc.data ?? []) as any[]) meter({ id: v.id, nombre: v.nombre ?? 'Cliente', por: '⏰ su seguimiento ya se venció' })
  for (const h of (hoy.data ?? []) as any[]) meter({ id: h.id, nombre: h.nombre ?? 'Cliente', por: `📞 le toca hoy a las ${hora(h.proximo_contacto)}` })

  if (!pasos.length) {
    return {
      texto: '¡No tienes pendientes urgentes hoy! 🎉 Buen momento para publicar propiedades o escribirle a un cliente que tengas tiempo sin contactar.',
      acciones: [
        { k: 'ruta', etiqueta: '📤 Publicar', ruta: '/(prospectador)/propiedades' },
        { k: 'ruta', etiqueta: '👥 Ver mis clientes', ruta: '/(prospectador)/crm' },
      ],
    }
  }
  const top = pasos.slice(0, 3)
  return {
    texto: [
      `☀️ Empieza por aquí${pasos.length > 3 ? ` (son ${pasos.length} pendientes; estos son los 3 más urgentes)` : ''}:`,
      ...top.map((p, i) => `\n${i + 1}. ${p.nombre}: ${p.por}`),
      '\nToca un nombre para mandarle mensaje. Lo que hagas se apunta solo en tu bitácora.',
    ].join(''),
    acciones: [
      ...top.filter(p => p.id).map(p => ({ k: 'pedir' as const, etiqueta: `💬 ${p.nombre}`, texto: `__cliente:${p.id}:seguimiento` })),
      { k: 'ruta' as const, etiqueta: '☀️ Ver todos en Mi día', ruta: '/(prospectador)/mi-dia?tab=pendientes' },
    ],
  }
}

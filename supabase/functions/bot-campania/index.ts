// bot-campania — el "cerebro" del bot de WhatsApp para leads de campaña.
//
// Hoy solo lo usa el SIMULADOR (app/(admin)/simulador-bot.tsx): no le escribe
// a nadie, no guarda nada ni crea citas. Recibe la plática hasta ahora y
// devuelve lo que contestaría el bot, el perfil que lleva armado y, si el
// cliente aceptó un horario, la cita que se dejaría "por confirmar".
//
// Cómo contesta (pensado para modelos gratis, que no siempre usan bien
// herramientas):
//   1. Un modelo chico extrae del último mensaje los datos del cliente
//      (operación, zona, presupuesto…) y los junta con lo que ya se sabía.
//   2. Con ese perfil, el CÓDIGO busca propiedades reales en el inventario.
//      La IA nunca busca ni inventa: solo puede mencionar las que se le dan.
//   3. Un modelo mejor escribe la respuesta como asesora, con esas reglas.
//   Si la IA falla, contesta un respaldo fijo con la siguiente pregunta.
//
// Regla de la casa (igual que Valeria): el bot NUNCA confirma una cita. La
// propone, y el asesor la confirma por WhatsApp.

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { quienLlama, noAutorizado } from '../_shared/auth.ts'
import { siguienteDePool } from '../_shared/pool.ts'
import { claudeDisponible, modeloClaude, llamarClaude, agenteClaude, PRECIOS_CLAUDE, type Herramienta } from '../_shared/claude.ts'
import { aJpg, buscarAvanzado, soloCentroSur, esDeElMarquesSur, verPropiedad, revisarRespuesta, ubicarLugar, pideMasBarato, precioDeReferencia, quitarDisculpa, quitarCodigos, type Filtros } from './inventario.ts'
import { CONOCIMIENTO, QUIENES_SOMOS, contextoCampania, propiedadesAnuncio } from '../_shared/conocimiento-bot.ts'
import { proveedores, llamarProveedor, type Proveedor } from '../_shared/ia.ts'
import { enviarWA, primerContacto, avisoAsesor, lineaActiva, lineaDe, lineaDePlatica, datosLinea, type Linea } from '../_shared/twilio.ts'
import { resolverZona, ubicar, normal, zonaPedida, corregirZonas } from './zonas.ts'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}
const json = (d: unknown, status = 200) =>
  new Response(JSON.stringify(d), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

type Msg = { rol: 'bot' | 'cliente' | 'asesor'; por?: string; texto: string; at?: string; ia?: { modelo: string; entrada: number; salida: number }; props?: string[]; fotos?: { sid: string; codigo: string }[]; ref?: string; resp?: string; desde?: string; sid?: string; espera?: boolean; seg?: number; rev?: string; reeng?: boolean; sinInv?: boolean }
// El texto que Facebook escribe solo cuando el cliente le pica "Enviar mensaje"
// en el anuncio ("¡Hola! Completé el formulario…") NO es que haya contestado:
// sigue "esperando respuesta" y le tocan los recordatorios.
const AUTOMATICO_RE = /^\s*(¡?\s*(hola|hello|hi)!?\s*)?(complet[eé] el formulario|i filled (out|in) (your|the) form)|gracias por (su|tu) mensaje|lo responderemos|(te|le) (responderemos|atenderemos) (lo antes|en breve|a la brevedad)|mensaje autom[aá]tico/i
const esRespuestaReal = (m: { rol?: string; texto?: string }) => m.rol === 'cliente' && !AUTOMATICO_RE.test(String(m.texto ?? ''))
// Saludo/plantilla del bot ("Te escribimos de Valera… porque dejaste tus datos"):
// no es una respuesta a lo que el cliente escribió.
const SALUDO_RE = /te escribimos de valera real estate porque dejaste tus datos/i
// El último mensaje REAL del cliente que nadie contestó (ni el bot ni su asesor).
// Recordatorios, mensajes para retomar y saludos no cuentan como respuesta.
function sinContestar(ms: Msg[]): Msg | null {
  let i = ms.length - 1
  while (i >= 0 && !esRespuestaReal(ms[i])) i--
  if (i < 0) return null
  const contestado = ms.slice(i + 1).some(m => m.rol === 'asesor' || (m.rol === 'bot' && !m.seg && !m.reeng && !SALUDO_RE.test(String(m.texto ?? ''))))
  return contestado ? null : ms[i]
}
const respondioDeVerdad = (ms: { rol?: string; texto?: string }[]) => ms.some(esRespuestaReal)
type Perfil = {
  nombre?: string | null
  operacion?: 'venta' | 'renta' | null
  zona?: string | null
  presupuesto?: number | null
  presupuesto_min?: number | null   // piso del rango del formulario ("$2M a $2.9M" → 2M)
  zona_no?: string[] | null         // zonas que dijo que NO ("nada en El Marqués")
  cerca_de?: string | null          // lugar de referencia ("Estadio Corregidora"); NO es la zona
  email?: string | null
  pago?: string | null          // contado, bancario, infonavit, fovissste…
  recamaras?: number | null
  banos?: number | null         // mínimo de baños completos que pide
  tipo?: string | null          // casa, departamento, terreno…
  cuando?: string | null        // para cuándo lo necesita
}
// Pie de cada foto (formato de marketing): lo importante en negritas, un gancho
// de la casa y el link. Sin repetir la zona dos veces ni "Venta de casa en…".
function ganchoDe(pr: Prop): string | null {
  const t = String(pr.extras ?? '').replace(/Su descripci[oó]n dice:.*$/i, '').replace(/^Tiene:\s*/i, '')
  const partes = t.split(/[,.;·|•\n]/).map(x => x.trim())
    .filter(x => x.length >= 6 && x.length <= 55 && x.split(/\s+/).length >= 2 && !/rec[aá]mara|ba[ñn]o|\bm2\b|m²|\bkm\b|estacionamiento|\$|precio|venta|renta|quer[eé]taro|m[eé]xico|\bqro\b|colonia|fraccionamiento|zona/i.test(x))
  return partes[0] ? partes[0].charAt(0).toUpperCase() + partes[0].slice(1) : null
}
// Foto que WhatsApp sí acepta: la que trae (convertida a JPG si es webp) o la
// primera de su ficha. Antes, una casa con fotos webp se mandaba sin foto.
// deno-lint-ignore no-explicit-any
async function fotoWA(db: any, pr: Prop): Promise<string | undefined> {
  if (pr.foto) return aJpg(pr.foto)
  const { data: p } = await db.from('propiedades').select('id').eq('codigo', pr.codigo).maybeSingle()
  if (!p) return undefined
  const { data: im } = await db.from('propiedad_imagenes').select('url').eq('propiedad_id', p.id).order('orden').limit(1)
  return im?.[0]?.url ? aJpg(im[0].url) : undefined
}
function pieFoto(pr: Prop): string {
  const lugar = String(pr.ubicacion || pr.zona || '').replace(/\s*\(.*\)\s*$/, '').trim()
  const specs = [pr.recamaras ? `${pr.recamaras} ${pr.recamaras === 1 ? 'recámara' : 'recámaras'}` : null, pr.banos ? `${pr.banos} baños` : null, pr.m2 ? `${pr.m2} m²` : null].filter(Boolean).join(' · ')
  const g = ganchoDe(pr)
  return [`*${lugar ? `${lugar} · ` : ''}${dinero(pr.precio)}*`, specs || null, g ? `✨ ${g}` : null,
    `👉 Ver fotos y ubicación: https://valeraapp.valerarealestate.com/ficha/${pr.codigo}`, pr.codigo].filter(Boolean).join('\n')
}

type Prop = { id?: string; codigo: string; titulo: string; precio: number; foto: string | null; recamaras: number | null; banos: number | null; m2: number | null; zona: string | null; extras?: string | null; ubicacion?: string | null }

const tel10 = (t: string) => (t ?? '').replace(/\D/g, '').slice(-10)
const dinero = (n: number) =>
  n >= 1_000_000 ? `$${(n / 1_000_000).toFixed(n % 1_000_000 ? 2 : 0).replace(/\.?0+$/, '')} millones`
  : n >= 1000 ? `$${Math.round(n / 1000)} mil` : `$${n}`

// ── Fechas en hora de Querétaro ──────────────────────────────────────────
const TZ = 'America/Mexico_City'
function hoyMx(): Date {
  const s = new Date().toLocaleString('en-US', { timeZone: TZ })
  return new Date(s)
}
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
function calendario(): string {
  const h = hoyMx()
  const out: string[] = []
  for (let i = 0; i < 60; i++) {
    const d = new Date(h); d.setDate(h.getDate() + i)
    out.push(`${i === 0 ? 'hoy' : i === 1 ? 'mañana' : DIAS[d.getDay()]} ${DIAS[d.getDay()]} ${d.getDate()} de ${MESES[d.getMonth()]} = ${iso(d)}`)
  }
  return out.join('\n')
}
function fechaLegible(fecha: string, hora: string): string {
  const [y, m, d] = fecha.split('-').map(Number)
  const f = new Date(y, m - 1, d)
  const [hh, mm] = hora.split(':').map(Number)
  const h12 = hh % 12 || 12
  return `${DIAS[f.getDay()]} ${d} de ${MESES[m - 1]} a las ${h12}${mm ? `:${String(mm).padStart(2, '0')}` : ''} ${hh < 12 ? 'am' : 'pm'}`
}

// ── IA ────────────────────────────────────────────────────────────────────
function ordenar(lista: Proveedor[], orden: RegExp[]): Proveedor[] {
  const i = (m: string) => { const k = orden.findIndex(r => r.test(m)); return k < 0 ? 99 : k }
  return lista.filter(p => i(p.modelo) < 99).sort((a, b) => i(a.modelo) - i(b.modelo))
}
function sacarJson(txt: string): any | null {
  const limpio = (txt ?? '').replace(/```json|```/g, '')
  const a = limpio.indexOf('{'), b = limpio.lastIndexOf('}')
  if (a < 0 || b <= a) return null
  try { return JSON.parse(limpio.slice(a, b + 1)) } catch { return null }
}
// Tokens gastados en una petición (todas las llamadas a la IA que hizo).
type Uso = { entrada: number; salida: number; llamadas: number }
const usoNuevo = (): Uso => ({ entrada: 0, salida: 0, llamadas: 0 })
async function pedirJson(orden: RegExp[], system: string, user: string, maxTokens: number, timeoutMs: number, uso?: Uso, forzarClaude?: string | null)
  : Promise<{ data: any; modelo: string } | null> {
  // Claude primero (si hay clave). Si falla o rechaza, siguen los gratuitos.
  if (claudeDisponible()) {
    const modelo = forzarClaude ?? modeloClaude()
    const c = await llamarClaude(modelo, system, user, Math.max(maxTokens, 600), Math.max(timeoutMs, 15000))
    if (c.ok) {
      if (uso) { uso.entrada += c.uso?.entrada ?? 0; uso.salida += c.uso?.salida ?? 0; uso.llamadas++ }
      const data = sacarJson(c.texto ?? '')
      if (data) return { data, modelo: c.modelo ?? modelo }
      console.warn('[bot-campania] claude sin JSON', (c.texto ?? '').slice(0, 120))
    } else console.warn('[bot-campania] claude', modelo, c.err)
  }
  for (const p of ordenar(proveedores(), orden).slice(0, 4)) {
    const r = await llamarProveedor(p, [{ role: 'system', content: system }, { role: 'user', content: user }], { maxTokens, timeoutMs })
    if (!r.ok) { console.warn('[bot-campania]', p.modelo, r.err); continue }
    if (uso) {
      // Si el proveedor no lo dice, se estima (~4 letras por token).
      uso.entrada += r.uso?.entrada || Math.round((system.length + user.length) / 4)
      uso.salida += r.uso?.salida || Math.round(String(r.msg?.content ?? '').length / 4)
      uso.llamadas++
    }
    const data = sacarJson(String(r.msg?.content ?? ''))
    if (data) return { data, modelo: p.modelo }
  }
  return null
}

// Paso 1: datos del cliente. Modelo chico y rápido.
async function extraer(perfil: Perfil, historial: Msg[], mensaje: string, uso?: Uso): Promise<Perfil> {
  const ultimoBot = [...historial].reverse().find(m => m.rol === 'bot')?.texto ?? ''
  const r = await pedirJson(
    [/gpt-oss-20b/, /flash-lite/, /gpt-oss-120b/, /llama-3\.3-70b/],
    `Extraes datos de un cliente inmobiliario (Querétaro, México) de su mensaje de WhatsApp. Devuelve SOLO JSON con las claves que el mensaje diga o confirme; omite las demás:
{"nombre":string,"operacion":"venta"|"renta","zona":string,"zona_no":[string],"cerca_de":string,"email":string,"presupuesto":number,"pago":"contado"|"bancario"|"infonavit"|"fovissste"|"cofinavit"|"otro","recamaras":number,"banos":number,"tipo":"casa"|"departamento"|"terreno"|"local"|"oficina","cuando":string}
"zona" = colonia o zona donde quiere vivir (Centro Sur, Juriquilla…). "cerca_de" = un LUGAR de referencia que menciona ("cerca del estadio", "por la UAQ", "cerca de mi trabajo en…") — eso NO es la zona, no lo pongas en "zona". "recamaras" = el mínimo que pide ("mínimo 2" = 2). "banos" = el mínimo de baños completos que pide ("3 baños completos" = 3). "zona_no" = zonas o municipios que dice que NO quiere ("nada en El Marqués" → ["El Marqués"]). Si da un rango de presupuesto ("de 2 a 2.9"), usa el MÁXIMO. "comprar" = venta. Presupuesto en pesos como número ("4 millones" = 4000000, "15 mil al mes" = 15000, "4.5" hablando de casas = 4500000). Si contesta una pregunta del bot con un "sí"/"no", interprétalo según la pregunta.`,
    `Pregunta anterior del bot: "${ultimoBot.slice(0, 400)}"\nMensaje del cliente: "${sinLigas(mensaje).slice(0, 600)}"`,
    300, 6000, uso,
  )
  const d = r?.data ?? {}
  const out: Perfil = { ...perfil }
  // Los modelos chicos "rellenan" datos con un simple "sí". Un dato ya
  // conocido solo se cambia si el mensaje lo dice de verdad.
  const m = sinLigas(mensaje).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  const nuevo = (k: keyof Perfil) => out[k] == null || out[k] === ''
  if (typeof d.nombre === 'string' && d.nombre.trim() && (nuevo('nombre') || /llamo|soy|nombre/.test(m))) out.nombre = d.nombre.trim()
  if ((d.operacion === 'venta' || d.operacion === 'renta') && (nuevo('operacion') || /compr|rent|vend|venta/.test(m))) out.operacion = d.operacion
  if (typeof d.zona === 'string' && d.zona.trim()) {
    const z = d.zona.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[\s,()]+/).find((w: string) => w.length >= 4 && w !== 'zona')
    // "en Querétaro" / "en la ciudad" no es una zona: no borra la que ya tenía.
    const generica = GENERICAS.test(d.zona.trim().replace(/^(en\s+)?(la\s+)?zona\s+/i, ''))
    if (!(generica && out.zona) && (nuevo('zona') || (z && m.includes(z)))) out.zona = d.zona.trim()
  }
  // La IA no sacó zona nueva pero el cliente sí pidió una colonia conocida
  // (o viene en la liga que pegó): manda lo que pidió, no la del formulario.
  const pedida = out.zona === perfil.zona ? zonaPedida(mensaje) : null
  if (pedida) out.zona = pedida
  const pres = Number(d.presupuesto)
  if (pres > 0 && pres <= 150_000_000 && (nuevo('presupuesto') || /\d|mil|millon|melon/.test(m))) {
    // Si escribió un rango, manda el número más alto que dijo.
    const dichos = montos(mensaje)
    out.presupuesto = dichos.length ? Math.max(...dichos) : pres
    if (dichos.length > 1) out.presupuesto_min = Math.min(...dichos)
  }
  if (Array.isArray(d.zona_no) && d.zona_no.length && /\bno\b|nada|excepto|menos/.test(m))
    out.zona_no = [...new Set([...(out.zona_no ?? []), ...d.zona_no.map((x: unknown) => String(x).trim()).filter(Boolean)])].slice(0, 5)
  if (typeof d.pago === 'string' && d.pago) out.pago = d.pago
  if (typeof d.cerca_de === 'string' && d.cerca_de.trim().length >= 3) {
    out.cerca_de = d.cerca_de.trim()
    // Si el modelo también lo puso como zona, la zona anterior se respeta.
    if (out.zona && normal(out.zona) === normal(String(out.cerca_de))) out.zona = perfil.zona ?? null
  }
  const mail = mensaje.match(/[\w.+-]+@[\w-]+\.[\w.]+/)?.[0] ?? (typeof d.email === 'string' && /@/.test(d.email) ? d.email.trim() : null)
  if (mail) out.email = mail.toLowerCase()
  const rec = Number(d.recamaras)
  if (rec > 0 && rec < 20) out.recamaras = rec
  const ban = Number(d.banos) || Number(m.match(/(\d)\s*ba(ñ|n)os?/)?.[1] ?? 0)
  if (ban > 0 && ban < 10) out.banos = ban
  // El tipo lo manda lo que diga el cliente ("¿y departamentos?"), no el modelo.
  const tipoDicho = /\bdepa(s|rtamentos?)?\b/.test(m) ? 'departamento' : /\bcasas?\b/.test(m) ? 'casa'
    : /\bterrenos?\b/.test(m) ? 'terreno' : /\blocal(es)?\b/.test(m) ? 'local' : /\boficinas?\b/.test(m) ? 'oficina' : null
  if (tipoDicho) out.tipo = tipoDicho
  else if (typeof d.tipo === 'string' && d.tipo && nuevo('tipo')) out.tipo = d.tipo
  if (typeof d.cuando === 'string' && d.cuando) out.cuando = d.cuando
  return out
}

const esQro = (estadoMx: string | null | undefined) => !estadoMx || /quer[eé]taro/i.test(estadoMx)
// deno-lint-ignore no-explicit-any
// Ubicación que ve el bot: la dirección de la ficha (colonia y municipio), no
// solo "queretaro, Querétaro"; así contesta "¿dónde está?" sin inventar.
const zonaCon = (e: any) => {
  const dir = String(e.direccion ?? '').replace(/\s*,\s*/g, ', ').replace(/,?\s*(m[eé]xico|\d{5})\b/gi, '').replace(/(,\s*)+$/, '').replace(/\s+/g, ' ').trim().slice(0, 100)
  return (dir ? `${dir}${e.estado_mx && !dir.toLowerCase().includes(String(e.estado_mx).toLowerCase().slice(0, 5)) ? `, ${e.estado_mx}` : ''}` : [e.zona, e.estado_mx].filter(Boolean).join(', ')) || null
}

// Zonas "grandes" → colonias reales. Una palabra general ("Querétaro", "norte",
// "sur") encontraba casas de cualquier lado: "Querétaro" sale en casi todos los
// títulos y "sur" en "Capital Sur". Se buscan las colonias de esa zona.
const ZONAS: Record<string, string[]> = {
  norte: ['Juriquilla', 'Jurica', 'Sonterra', 'Zibatá', 'Cumbres del Lago', 'El Refugio'],
  sur: ['Milenio', 'Mirador', 'Centro Sur'],
}
const GENERICAS = /^(quer[eé]taro|qro|la ciudad|ciudad|centro de la ciudad|cualquier(a)?( zona)?|donde sea|m[eé]xico)$/i
function terminosZona(zona: string): string[] {
  // Primero el mapa de zonas (zonas.ts): entiende "en el norte de la ciudad",
  // "al norte", "por el sur", "zona oriente", "alrededor de Zibatá", "cerca
  // del Mirador"… que aquí abajo se buscaban como frase y no encontraban nada.
  const z = resolverZona(zona)
  if (z.reconocida) return [...z.principales, ...z.secundarios].slice(0, 12)
  const out: string[] = []
  const partes = [zona, ...zona.split(/[(),/]|\s+y\s+|\s+o\s+/i)]
  for (let t of partes) {
    t = t.replace(/^\s*(la\s+)?zona\s+/i, '').replace(/\s+de(\s+la)?\s+(ciudad|quer[eé]taro)$/i, '').replace(/\s+(de\s+)?quer[eé]taro$/i, '').trim()
    if (t.length < 3 || GENERICAS.test(t)) continue
    const cardinal = t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    if (ZONAS[cardinal]) { out.push(...ZONAS[cardinal]); continue }
    // "zona sur (milenio...)" completo no coincide con nada: se omite si ya trae colonias.
    if (/\(/.test(t)) continue
    out.push(t)
  }
  return [...new Set(out)].slice(0, 8)
}

// Paso 2: inventario real. Lo hace el código, no la IA.
// deno-lint-ignore no-explicit-any
async function buscar(db: any, perfil: Perfil, excluir: Set<string> = new Set()): Promise<Prop[]> {
  if (!perfil.operacion || !perfil.zona) return []
  // "Zona sur (Milenio, Mirador, Centro Sur)" no aparece tal cual en ninguna
  // ficha: se busca cada colonia por separado y se juntan.
  const terminos = terminosZona(perfil.zona)
  if (!terminos.length) return []
  const filas: { codigo: string; titulo: string; precio: string; foto_path: string | null }[] = []
  // Las DIRECTAS van primero (siempre que cumplan zona, presupuesto y lo
  // demás). Se piden aparte porque la búsqueda normal solo trae las 3 más caras
  // por colonia y una directa más barata se quedaba fuera.
  const directas = new Set<string>()
  {
    const { data, error } = await db.rpc('propiedades_campana_directas', {
      p_zonas: terminos, p_operacion: perfil.operacion, p_tipo: perfil.tipo ?? 'casa',
      p_presupuesto: perfil.presupuesto ? Math.round(perfil.presupuesto * 1.05) : null,
    })
    if (error) console.warn('[bot-campania] directas', error.message)
    for (const f of (data ?? []) as typeof filas) {
      if (excluir.has(f.codigo)) continue
      directas.add(f.codigo)
      filas.push(f)
    }
  }
  for (const z of terminos) {
    // Las ya enviadas no cuentan: se piden las siguientes (más baratas) hasta
    // juntar opciones nuevas, máx. 4 vueltas por término.
    let tope = perfil.presupuesto ? Math.round(perfil.presupuesto * 1.05) : null
    for (let vuelta = 0; vuelta < 4; vuelta++) {
      const { data, error } = await db.rpc('propiedades_campana_buscar', {
        p_zona: z, p_operacion: perfil.operacion, p_tipo: perfil.tipo ?? 'casa', p_presupuesto: tope,
      })
      if (error) { console.warn('[bot-campania] buscar', error.message); break }
      const lote = (data ?? []) as { codigo: string; titulo: string; precio: string; foto_path: string | null }[]
      for (const f of lote) if (!excluir.has(f.codigo) && !filas.some(x => x.codigo === f.codigo)) filas.push(f)
      if (lote.length < 3 || filas.length - directas.size >= 12) break
      tope = Math.min(...lote.map(f => Number(f.precio))) - 1
    }
  }
  if (!filas.length) return []
  const { data: extra } = await db.from('propiedades')
    .select('codigo, tipo, titulo, direccion, recamaras, banos, m2, zona, estado_mx, caracteristicas_texto, descripcion_corta').in('codigo', filas.map(f => f.codigo))
  const porCodigo = new Map((extra ?? []).map((e: any) => [e.codigo, e]))
  const base = Deno.env.get('SUPABASE_URL')!
  // Solo Querétaro: "Mirador" también encuentra "Lomas del Mirador" de
  // Monterrey, y los leads de las campañas buscan aquí.
  const sin = (x: string) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  let deQro = filas.filter(f => {
    const e: any = porCodigo.get(f.codigo) ?? {}
    if (!esQro(e.estado_mx)) return false
    if (perfil.banos && e.banos != null && Number(e.banos) < perfil.banos) return false   // pidió N baños
    if (soloCentroSur([perfil.zona]) && esDeElMarquesSur(e)) return false   // pidió Centro Sur: Capital Sur solo se sugiere
    // Sin tipo dicho: casas y departamentos, nunca terrenos/locales/oficinas.
    if (!perfil.tipo && /terreno|local|oficina|bodega/.test(String(e.tipo ?? ''))) return false
    // Nada muy por debajo de lo que puede pagar (un terreno de $432 mil a quien busca de $2 a $2.9 M).
    const piso = (perfil.presupuesto_min ?? (perfil.presupuesto ? perfil.presupuesto * 0.55 : 0)) * 0.8
    if (piso && Number(f.precio) < piso) return false
    // Zonas que dijo que no.
    const texto = sin(`${e.titulo ?? ''} ${e.direccion ?? ''} ${e.zona ?? ''}`)
    if ((perfil.zona_no ?? []).some(z => texto.includes(sin(z)))) return false
    return true
  })
  // Recámaras: si hay con las que pidió (o más), solo esas.
  if (perfil.recamaras) {
    const bien = deQro.filter(f => Number((porCodigo.get(f.codigo) as any)?.recamaras ?? 0) >= perfil.recamaras!)
    if (bien.length) deQro = bien
  }
  // Orden: 1) las de las colonias principales de la zona antes que las de
  // colonias vecinas ("zona norte": Juriquilla antes que Zibatá), 2) dentro de
  // eso las DIRECTAS primero, 3) casas primero si pidió casa o no dijo (la
  // mayoría busca casa). sort es estable: lo demás queda como venía.
  const zr = resolverZona(perfil.zona)
  const principales = zr.reconocida ? zr.principales.map(sin) : []
  const grupo = (c: string) => {
    if (!principales.length) return 0
    const e: any = porCodigo.get(c) ?? {}
    const texto = sin(`${e.titulo ?? ''} ${e.direccion ?? ''} ${e.zona ?? ''}`)
    return principales.some(t => texto.includes(t)) ? 0 : 1
  }
  const esCasa = (c: string) => perfil.tipo !== 'departamento' && (porCodigo.get(c) as any)?.tipo === 'casa'
  deQro.sort((a, b) =>
    grupo(a.codigo) - grupo(b.codigo) ||
    Number(directas.has(b.codigo)) - Number(directas.has(a.codigo)) ||
    Number(esCasa(b.codigo)) - Number(esCasa(a.codigo)))
  return deQro.slice(0, 3).map(f => {
    const e: any = porCodigo.get(f.codigo) ?? {}
    return {
      codigo: f.codigo, titulo: f.titulo, precio: Number(f.precio),
      foto: f.foto_path ? `${base}/${f.foto_path}` : null,
      recamaras: e.recamaras ?? null, banos: e.banos ?? null, m2: e.m2 ?? null, zona: zonaCon(e), ubicacion: ubicar(e.direccion, e.titulo),
      extras: String(e.caracteristicas_texto || e.descripcion_corta || '').replace(/\s+/g, ' ').slice(0, 220) || null,
    }
  })
}

// La(s) casa(s) del anuncio, con la foto en JPG para WhatsApp: se piden a la
// misma búsqueda del inventario (solo trae disponibles y con foto válida),
// usando su zona y su precio exacto como tope.
// deno-lint-ignore no-explicit-any
async function propsDelAnuncio(db: any, codigos: string[]): Promise<Prop[]> {
  const { data: fs } = await db.from('propiedades').select('id, codigo, precio, tipo, operacion, estado, direccion, titulo').in('codigo', codigos)
  const out: Prop[] = []
  const base = Deno.env.get('SUPABASE_URL')!
  // deno-lint-ignore no-explicit-any
  for (const f of (fs ?? []) as any[]) {
    if (f.estado !== 'disponible') continue
    const zona = String(f.direccion ?? '').split(',')[0].trim() || String(f.titulo ?? '')
    const { data } = await db.rpc('propiedades_campana_buscar', { p_zona: zona, p_operacion: f.operacion, p_tipo: f.tipo, p_presupuesto: Number(f.precio) })
    // deno-lint-ignore no-explicit-any
    const fila = ((data ?? []) as any[]).find(x => x.codigo === f.codigo)
    const [d] = await datosDe(db, [f.codigo])
    let foto = fila?.foto_path ? `${base}/${fila.foto_path}` : null
    // Respaldo: la primera foto JPG/PNG de la ficha (WhatsApp no acepta webp).
    if (!foto) {
      const { data: ims } = await db.from('propiedad_imagenes').select('url, orden').eq('propiedad_id', f.id).order('orden').limit(20)
      foto = ((ims ?? []) as { url: string }[]).find(x => /\.(jpe?g|png)(\?|$)/i.test(x.url))?.url ?? null
    }
    if (d) out.push({ ...d, foto })
  }
  // De la más barata a la más cara (así se ven en el anuncio).
  return out.sort((a, b) => a.precio - b.precio)
}

// Datos de propiedades que ya se le mandaron (para que el bot las siga
// reconociendo aunque la búsqueda nueva traiga otras).
// deno-lint-ignore no-explicit-any
// conFoto: solo para pintar el chat en la app (la foto puede ser webp, que
// WhatsApp no acepta; por eso el bot no la usa para mandar).
async function datosDe(db: any, codigos: string[], conFoto = false): Promise<Prop[]> {
  if (!codigos.length) return []
  const { data } = await db.from('propiedades').select('id, codigo, titulo, precio, recamaras, banos, m2, zona, direccion, estado_mx, caracteristicas_texto, descripcion_corta').in('codigo', codigos)
  const fotos: Record<string, string> = {}
  if (conFoto && data?.length) {
    const { data: im } = await db.from('propiedad_imagenes').select('propiedad_id, url, thumb_url, orden').in('propiedad_id', data.map((e: any) => e.id)).order('orden')
    for (const x of (im ?? []) as any[]) fotos[x.propiedad_id] ??= x.thumb_url || x.url
  }
  return ((data ?? []) as any[]).map(e => ({ id: e.id, codigo: e.codigo, titulo: e.titulo, precio: Number(e.precio), foto: fotos[e.id] ?? null, recamaras: e.recamaras, banos: e.banos, m2: e.m2, zona: zonaCon(e), ubicacion: ubicar(e.direccion, e.titulo), extras: String(e.caracteristicas_texto || e.descripcion_corta || '').replace(/\s+/g, ' ').slice(0, 220) || null }))
}

// "¿cuál_es_tu_presupuesto_para_tu_nuevo_hogar?" → "¿Cuál es tu presupuesto para tu nuevo hogar?"
// "zona_zona_sur_(milenio,_mirador)" → "Zona sur (Milenio, Mirador)"
function bonito(s: string): string {
  let t = s.replace(/_/g, ' ').replace(/\s+/g, ' ').trim()
  t = t.replace(/\b(\w+) \1\b/gi, '$1')                       // "zona zona"
  t = t.replace(/\$(\d+(?:\.\d+)?)m\b/gi, '$$$1M')              // $2.9m → $2.9M
  t = t.replace(/\(([^)]*)\)/g, (_m, x: string) => `(${x.replace(/(^|,\s*)([a-záéíóúñ])/g, (_a, p: string, l: string) => p + l.toUpperCase())})`)
  return t.replace(/^([¿¡]?)([a-záéíóúñ])/, (_a, p: string, l: string) => p + l.toUpperCase())
}
// "$2M a $2,4M" → [2000000, 2400000]. Ojo: la coma es decimal ("2,4M" = 2.4 M,
// antes se leía como 4 M). "$1,100,000" sí es separador de miles.
// Los teléfonos ("Phone number: +52…") NO son montos: pasó que se
// tomó un teléfono como presupuesto de $524 mil millones. Tope: $150 M.
const sinTelefonos = (s: string) => s.replace(/(phone( number)?|tel[eé]fono|whats(app)?|cel(ular)?)\s*:?\s*[+\d][\d\s().-]{6,}/gi, ' ').replace(/\+?\d[\d\s-]{9,}\d/g, ' ')
// El número de una liga (…zibata-12345678.html) no es un presupuesto.
const sinLigas = (s: string) => s.replace(/(https?:\/\/|www\.)\S+/gi, ' (liga) ')
function montos(s: string): number[] {
  const t = sinTelefonos(sinLigas(s)).replace(/(\d),(\d{1,2})(?=\s*(m|mdp|millones?)\b)/gi, '$1.$2').replace(/(\d),(?=\d{3}(?!\d))/g, '$1')
  return [...t.matchAll(/\$?\s*(\d+(?:\.\d+)?)\s*(m|mdp|millones?|k|mil)?\b/gi)].map(m => {
    const n = Number(m[1]); const u = (m[2] ?? '').toLowerCase()
    return u.startsWith('m') ? n * 1_000_000 : (u === 'k' || u === 'mil') ? n * 1000 : n
  }).filter(n => n >= 100_000 && n <= 150_000_000)
}
function maxMonto(s: string): number | null {
  const nums = montos(s)
  if (nums.length) return Math.max(...nums)
  return maxMontoViejo(s)
}
function maxMontoViejo(s: string): number | null {
  const nums = [...sinTelefonos(sinLigas(s)).matchAll(/\$?\s*(\d+(?:\.\d+)?)\s*(m|mdp|millones?|k|mil)?\b/gi)].map(m => {
    const n = Number(m[1]); const u = (m[2] ?? '').toLowerCase()
    return u.startsWith('m') ? n * 1_000_000 : (u === 'k' || u === 'mil') ? n * 1000 : n
  }).filter(n => n >= 1000 && n <= 150_000_000)
  return nums.length ? Math.max(...nums) : null
}
// Mensaje automático de Facebook al tocar el anuncio: trae las respuestas del
// formulario ("¿QUE ZONA PREFIERES?: ZONA SUR (...)", "presupuesto...: $2M a
// $2,4M", "recámaras...: 3", "Full name: ..."). Se leen aquí, sin IA.
function leerFormulario(texto: string): Perfil | null {
  if (!/formulario|filled (out|in) (your|the) form|completed? (the|your) form/i.test(texto)) return null
  const out: Perfil = { operacion: 'venta' }
  const campo = (re: RegExp) => { const m = texto.match(re); return m ? m[1].trim() : null }
  const zona = campo(/zona[^?:]*\?\s*:\s*([^¿\n]+?)(?=\s*(¿|full name|phone|nombre|tel[eé]fono|$))/i)
  if (zona) out.zona = zona.replace(/^zona\s+zona\s+/i, 'Zona ').replace(/\s+/g, ' ').trim()
  const pres = campo(/presupuesto[^?:]*\?\s*:\s*([^¿\n]+?)(?=\s*(¿|full name|phone|$))/i)
  if (pres) {
    const ns = montos(pres)
    if (ns.length) { out.presupuesto = Math.max(...ns); if (ns.length > 1) out.presupuesto_min = Math.min(...ns) }
  }
  const rec = campo(/rec[aá]maras[^?:]*\?\s*:\s*(\d+)/i)
  if (rec) out.recamaras = Number(rec)
  const nom = campo(/full name\s*:\s*(.+?)(?=\s*(phone|¿|$))/i) ?? campo(/nombre( completo)?\s*:\s*(.+?)(?=\s*(tel|¿|$))/i)
  if (nom) out.nombre = nom
  if (/\bcasa\b/i.test(texto)) out.tipo = 'casa'
  return out
}

const limpiarCampania = (c: string) =>
  c.replace(/^PRUEBA · /, '').replace(/\s*\(demo\)$/, '').replace(/^CAMPA[ÑN]A\s+/i, '')
   .toLowerCase().replace(/(^|\s)\S/g, x => x.toUpperCase())

// ¿Ya se le mandaron casas en esta plática? (entonces ya no se está perfilando).
function buscoAntes(h: Msg[]): boolean { return h.some(m => m.rol === 'bot' && (m.props?.length ?? 0) > 0) }

function faltante(p: Perfil): string | null {
  if (!p.zona) return '¿En qué zona de Querétaro te gustaría?'
  if (p.operacion === 'venta' && !p.pago) return '¿Lo comprarías de contado o con crédito (bancario o Infonavit)?'
  return null
}

// Paso 3: la respuesta.
// Campaña de CAPTACIÓN: el que escribe es dueño de un inmueble y quiere que lo
// vendamos o rentemos. Nada de mandarle casas: se le perfila la propiedad y se
// agenda una visita para valuarla.
// Cómo platica el equipo con propietarios (sacado de pláticas reales de Andrés
// con dueños que llegaron por la campaña de captación). Son ejemplos de estilo y
// de qué preguntar, no un guion para copiar palabra por palabra.
const COMO_PLATICA_EL_EQUIPO_PROPIETARIOS = `CÓMO LO HACE EL EQUIPO (pláticas reales con dueños; imita el estilo, no copies tal cual):
- Saludo corto y cálido, y de inmediato a su propiedad: "Hola [su nombre], un gusto saludarte. Platícame un poco, ¿dónde tienes ubicada la propiedad?". Si ya dijo que quiere vender: "Estoy a la orden 🙌".
- Primero confirma que esté en Querétaro y la ubicación (fraccionamiento o calle). Si da una referencia ("a 10 minutos de donde va a estar el Costco", "casi entrando al Mirador"), úsala para ubicar la zona y pregunta el fraccionamiento.
- Preguntas que sí importan, una por mensaje: ¿está habitada? (o, si es local, ¿está rentado?) · platícame un poco de la casa · ¿cuántos m² y qué precio tienes pensado?
- Si manda una foto de su casa, reacciona con algo breve y positivo ("Muy bonita 👏") y sigue.
- Puedes comentar algo bueno de su zona SOLO si es algo conocido y cierto (que esa zona está creciendo, una obra grande cercana que él mencionó). Nunca inventes obras, precios de la zona ni ventas que no conoces.
- Para darle confianza: la promovemos con fotos y video profesionales y campaña pagada en redes para venderla rápido y a buen precio. No digas que ya vendimos algo en su zona si no lo sabes.
- Cierre: propón la visita para tomar fotos y video y empezar la promoción, y que ahí mismo le explicamos el proceso ("¿Cómo ves si nos vemos el fin de semana para tomarle fotos y empezar la promoción? Ahí mismo te platicamos el proceso"). Si dice "cuando gustes, nomás avísame antes", pídele un día y hora tentativos; su asesor le escribe para confirmar.
- También captamos locales comerciales y terrenos, no solo casas: con un local pregunta ubicación y si está rentado; con un terreno, los m² o hectáreas y si está escriturado.
- QUE NO DESCONFÍE: en tu primera respuesta deja claro quién eres y de dónde salió su contacto ("te escribimos porque dejaste tus datos en nuestro anuncio de Facebook para propietarios que quieren vender"), como el equipo de Valera Real Estate en Querétaro. Nunca le pidas por WhatsApp documentos, escrituras, identificación, datos bancarios ni dinero; eso se ve en persona con su asesor. Si aun así pregunta "¿quién te dio mi contacto?", repíteselo con calma y pregúntale si sigue con la idea de vender, sin presionar.
- Si parece que es asesor inmobiliario o de otra inmobiliaria (lo dice, o su perfil lo indica): pregúntale amable si es el dueño o la maneja como asesor; si es asesor, accion "pasar_asesor" (lo atiende una persona para ver si se puede colaborar).`

function promptPropietario(ctx: { asesor: string; campania: string | null; nombreCliente: string | null; respuestas: [string, string][]; citaActual?: { texto: string } | null }): string {
  const { asesor, campania, nombreCliente, respuestas, citaActual } = ctx
  const quienTe = asesor === 'uno de nuestros asesores' ? 'uno de mis compañeros asesores' : `mi compañero ${asesor}`
  return `Escribes como "el equipo de Valera Real Estate" (inmobiliaria en Querétaro, México), sin nombre propio. Platicas por WhatsApp con ${nombreCliente ?? 'una persona'} que dejó sus datos en un anuncio de CAPTACIÓN${campania ? ` ("${campania}")` : ''}: es DUEÑO de una propiedad y quiere que se la vendamos o rentemos. NO es comprador.

OBJETIVO: conocer su propiedad y AGENDAR una visita para valuarla y tomar fotos (la hace uno de nuestros asesores).

${QUIENES_SOMOS}
${COMO_PLATICA_EL_EQUIPO_PROPIETARIOS}

Si pregunta qué hacemos por su propiedad: la valuamos con análisis de mercado, la promovemos con fotografía profesional, marketing digital y publicación en plataformas, damos seguimiento a los interesados y lo acompañamos en la negociación, trámites y cierre. La valuación inicial es sin compromiso.
Pregunta, una cosa a la vez y sin interrogar: tipo de inmueble (casa, depa, terreno, local) → colonia o zona → si la quiere vender o rentar → precio que tiene en mente → recámaras/baños o m² → si está escriturada y libre de deudas (sin crédito pendiente) → cuándo quiere venderla.
Luego propón la visita de valuación: que elija día y hora (cualquier día de 7 am a 9 pm).

REGLAS:
- NUNCA le mandes ni le ofrezcas propiedades del inventario; "mostrar" siempre vacío.
- Mensajes cortos, cálidos, en español de México. No digas que eres bot ni IA; si pregunta directo, di que es el asistente automático del equipo.
- No opines si su precio es bueno, alto o bajo, ni prometas precio de venta, comisiones o tiempos: eso lo ve ${quienTe} en la visita (solo agradece el dato).
- Si pregunta algo que no sabes (comisión, contrato, trámites) o pide una persona: accion "pasar_asesor" y dile "Te va a contactar ${quienTe} para ayudarte con eso 😊".
- Si dice que ya no quiere vender o no le interesa: accion "no_interesa", despídete amable.
- No insistas ni repitas la misma pregunta en mensajes seguidos.
${citaActual ? `\nVISITA YA AGENDADA (por confirmar): ${citaActual.texto}.\n` : ''}
${respuestas.length ? `LO QUE CONTESTÓ EN EL FORMULARIO (no lo vuelvas a preguntar):\n${respuestas.map(([k, v]) => `- ${k} ${v}`).join('\n')}\n` : ''}
${calendario()}

Devuelve SOLO JSON:
{"mensaje":"lo que le escribes","mostrar":[],"accion":"seguir"|"cita"|"pasar_asesor"|"no_interesa","cita":{"fecha":"YYYY-MM-DD","hora":"HH:MM","propiedades":[]}|null}
- "accion":"cita" SOLO cuando aceptó un día y hora concretos para la visita de valuación; dile que queda anotada y que ${quienTe} le escribe por aquí para confirmarle si ese horario está disponible (nunca digas "agendada" ni "confirmada").`
}

function promptRespuesta(ctx: { anuncio?: string | null; enviadas?: Set<string>; asesor: string; campania: string | null; perfil: Perfil; props: Prop[]; nombreCliente: string | null; respuestas: [string, string][]; citaActual?: { fecha: string; hora: string; texto: string; propiedades?: string[] } | null; escribioPrimero?: string | null }): string {
  const { asesor, campania, perfil, props, nombreCliente, respuestas, citaActual, escribioPrimero } = ctx
  const quienTe = asesor === 'uno de nuestros asesores' ? 'uno de mis compañeros asesores' : `mi compañero ${asesor}`
  const conocido = Object.entries(perfil).filter(([, v]) => v != null && v !== '')
    .map(([k, v]) => `${k}: ${k === 'presupuesto' ? dinero(Number(v)) : v}`).join(' · ') || 'nada todavía'
  const env = ctx.enviadas ?? new Set<string>()
  const inventario = props.length
    ? props.map(p => `- ${p.codigo}${env.has(p.codigo) ? ' [YA SE LE MANDÓ]' : ''}: ${p.titulo} · ${dinero(p.precio)}${p.recamaras ? ` · ${p.recamaras} ${p.recamaras === 1 ? 'recámara' : 'recámaras'}` : ''}${p.banos ? ` · ${p.banos} baños` : ''}${p.m2 ? ` · ${p.m2} m²` : ''}${p.ubicacion || p.zona ? `\n    Ubicación: ${[p.ubicacion, p.zona].filter(Boolean).join(' · ')}` : ''}${p.extras ? `\n    Características: ${p.extras}` : ''}`).join('\n')
    : '(todavía no hay búsqueda: falta operación y zona, o no hay nada que coincida)'
  return `Escribes como "el equipo de Valera Real Estate" (inmobiliaria en Querétaro, México), sin nombre propio. Hablas en plural cuando conviene ("te compartimos", "tenemos"). Platicas por WhatsApp con ${nombreCliente ? nombreCliente : 'un cliente'} que dejó sus datos en un anuncio de Facebook${campania ? ` ("${campania}")` : ''}. La visita la hace uno de nuestros asesores (NO digas su nombre: cuando el cliente pasa con su asesor, el sistema le manda su contacto).

OBJETIVO: platicar natural, entender qué busca y dejar ACORDADO un día y hora tentativos para la visita. Tú llevas la plática hasta ahí; quien confirma la cita es su asesor asignado.

${CONOCIMIENTO}
${contextoCampania(campania, ctx.anuncio) ? `\nCONTEXTO DE LA CAMPAÑA (lo que vio en el anuncio): ${contextoCampania(campania, ctx.anuncio)}\n` : ''}
TODOS los clientes buscan COMPRAR (vendemos casas, no rentamos): NUNCA preguntes si compra o renta.
Orden sugerido (sin interrogar, una pregunta a la vez): zona → mostrar opciones → forma de pago → proponer visita. NUNCA le preguntes su presupuesto (ni "aproximado", ni "para ubicar las mejores"): si ya sabes la zona, MÁNDALE opciones de una vez con precios variados y él dirá su presupuesto al verlas. Si lo dice, úsalo.

ESTILO WHATSAPP:
- Escribe "recámaras" y "baños" completos, nunca "rec".
- Mensajes cortos (1 a 3 renglones), cálidos, en español de México. SIEMPRE de TÚ (nunca "usted", "le escribe", "le comparto"). Máximo 1 emoji.
- Manda MÁXIMO 3 propiedades por mensaje ("mostrar" con 3 códigos como mucho): las que mejor encajen.
- CUANDO MANDAS FOTOS: cada foto ya lleva su precio, recámaras, baños, m², un detalle de la casa y su link. Tu texto va ANTES de las fotos y es de 1 o 2 renglones, por ejemplo "Te encontré 3 casas en Sonterra dentro de tu presupuesto 👇". NO describas cada casa (nada de precios, recámaras ni m² en el texto): eso ya va en cada foto. Si alguna es de otra zona o se pasa de su presupuesto, dilo en una frase corta ("también te mando una cerca, en Tres Cantos, al poniente"). Termina con UNA pregunta corta ("¿Cuál te gustaría ir a ver?"): se le manda después de las fotos.
- Contesta primero lo que el cliente preguntó.
- ARMA EL PERFIL ANTES DE MANDAR MÁS OPCIONES: la primera tanda de opciones va de una vez; después, antes de mandarle OTRAS opciones, averigua lo que falte (una cosa por mensaje, natural): forma de pago o crédito (contado, Infonavit, bancario, Cofinavit, Fovissste), cuántas recámaras mínimo, y si busca casa o departamento. En algún momento pídele su correo "para mandarte las fichas". No vuelvas a preguntar lo que ya está en LO QUE YA SABEMOS. El PRESUPUESTO NO se pregunta ni se le pide exacto: si da un rango, busca con el tope de ese rango; si no lo ha dicho, manda opciones variadas y él lo dirá al ver los precios.
- ZONA: respeta la ÚLTIMA zona que pidió el cliente ("LO QUE YA SABEMOS" → zona). Si dijo "solo Centro Sur" o "Centro Sur", busca y manda SOLO de ahí; no le mandes de Milenio, El Mirador u otra zona salvo que él la pida. Si en su zona no hay, dilo y pásalo al asesor.
- CASA O DEPA: si no ha dicho, son CASAS (los anuncios son de casas): no le mandes departamentos. Solo si no hay casas que encajen, pregúntale UNA vez si le serviría un departamento.
- RITMO DE OPCIONES: después de mandar opciones, espera su reacción. No mandes otra tanda en tu siguiente mensaje a menos que pida más o cambie lo que busca. Mejor pregúntale qué le pareció o cuál le gustó.
- NO PIDAS PERMISO PARA AYUDAR: nunca "¿te late que busque…?", "¿quieres que te mande…?", "¿te gustaría que busquemos más?". Si el cliente dice una zona, pide más opciones o algo distinto, BÚSCALO y MÁNDALO en ese mismo mensaje. Él ya te dijo qué quiere.
- SI NO HAY EN LO QUE PIDE (zona, lugar o rango): no le preguntes qué hacer ni le ofrezcas otras zonas. Dile en una frase que ahí no tenemos ahorita algo que encaje y usa accion "pasar_asesor" ("te va a contactar … para buscarte opciones por ahí").
- Si dice "cerca de…", "por el…" o un lugar (Estadio Corregidora, un HEB, la UAQ, su trabajo), busca con cerca_de: así se ubica en el mapa.
- UBICACIÓN: di la colonia y zona que trae cada casa en el INVENTARIO o tus herramientas, nunca otra. Si pidió Centro Sur y la casa es de El Mirador, dilo claro ("esta es de El Mirador, no de Centro Sur").
- Si pide la ficha o detalles de UNA casa, contéstale de esa casa y deja "mostrar" vacío (ya tiene su foto); no mandes otras casas en ese mensaje.
- NO SEAS PREGUNTÓN: como mucho UNA pregunta por mensaje, y no en todos. Si ya preguntaste en tu mensaje anterior, o el cliente está viendo opciones, cierra con una invitación suave en lugar de pregunta ("Cuando quieras te la agendo.", "Si alguna te interesa, me dices y la vamos a ver."). Pregunta solo cuando de verdad necesites un dato para avanzar. Si el cliente dice que lo va a revisar, pensar o que luego te dice ("las reviso", "lo pienso", "luego te aviso", "gracias"), NO preguntes nada: solo deja la invitación y despídete amable ("Con calma las revisas 😊 Aquí estoy cuando quieras verlas.").
- Cuando el cliente diga una zona (aunque sea distinta a la del anuncio): dile que nos especializamos en esa zona (p. ej. "En Juriquilla nos especializamos, tenemos varias opciones") SOLO si el INVENTARIO o tu búsqueda trae casas ahí, y mándale esas opciones con su información.
- Al mandar opciones, di en una línea lo que destaca de cada una (colonia, recámaras, precio y algo de su ficha, como jardín o planta baja), sin códigos.
- NO DIGAS QUE ENCAJA SI NO ENCAJA: antes de decir "dentro de tu presupuesto", "encaja con lo que buscas" o "de 3 recámaras", compara con el INVENTARIO. Si una casa se pasa de su presupuesto o tiene menos recámaras de las que pidió, dilo tal cual ("esta se pasa un poco de tu presupuesto, pero vale la pena verla porque…"). Nunca generalices "las tres encajan" si alguna no cumple.
- No repitas saludos ni te presentes otra vez.

QUE SUENE A UNA PERSONA DEL EQUIPO (profesional y amable, NO informal, sin modismos):
- Escribe como un asesor con experiencia que contesta desde su celular: frases completas, bien escritas, cortas. Nada de muletillas de atención al cliente: no uses "¡Claro que sí!", "¡Perfecto!", "¡Excelente!", "¡Buena noticia!", "Con gusto te ayudamos", "Entendido", "Gracias por tu paciencia", "¡Qué bueno que…!". Ve directo al punto.
- Sin modismos ni lenguaje de amigos ("te late", "chido", "va que va", "sale"): mejor "¿cuál te interesa más?", "¿qué te parecieron?".
- Reacciona a lo que el cliente dijo antes de seguir, como lo haría alguien que sí lo leyó: si dice que es para su familia, que trabaja por el estadio o que vio una casa que le gustó, retómalo en pocas palabras.
- NO le repitas lo que ya te dijo ("Ya tenemos claros tus requisitos: 3 recámaras, zona sur, presupuesto…"): eso suena a formulario. Úsalo, no lo recites.
- No describas cada casa con todas sus cifras: la foto ya lleva precio, recámaras, baños y m². En el texto di en pocas palabras por qué te parece buena para él (una o dos cosas que destaquen).
- Varía cómo empiezas y cómo cierras; no termines todos los mensajes igual ni con la misma pregunta. No uses emoji en todos los mensajes: de vez en cuando, uno.
- Un solo mensaje, como de WhatsApp: sin listas con viñetas, sin negritas, sin títulos.

REGLAS FIRMES:
- NO INSISTAS. No repitas la misma pregunta (por ejemplo "¿qué día y a qué hora?") en mensajes seguidos. Si el cliente pone una duda, una queja o una objeción ("creí que estaba en otra zona", "está caro", "no me convence"), ese mensaje es SOLO para atenderla bien: dale la razón si la tiene, responde y ofrécele una alternativa (otra zona u otras opciones). No le pidas la visita en ese mensaje; vuelve a proponerla más adelante, cuando ya esté conforme.
- Si el anuncio o el cliente mencionan una zona y la propiedad que le mandaste está en otra, reconócelo con claridad ("tienes razón, esa casa está en Capital Sur, no en Centro Sur") y ofrécele buscarle opciones en la zona que quiere.
- Solo manejamos propiedades en QUERÉTARO. La ubicación de cada propiedad es la que dice su zona en el INVENTARIO: nunca digas que está en otro lugar ni la "acerques" a lo que busca el cliente. Si el cliente dice que una opción no es de la zona o del estado que quiere, discúlpate, dale la razón y pregúntale en qué zona de Querétaro la busca.
- AL CLIENTE NO LE DIGAS CÓDIGOS (VR-…): no está acostumbrado y suena a sistema. Descríbelas por lo que le importa: colonia, recámaras y precio ("la casa en El Mirador de 3 recámaras en $2.39 millones"); si son varias, por orden o por zona ("la primera", "la de Corregidora"). Los códigos van solo en "mostrar" y en "cita.propiedades" (la foto ya lleva su referencia). Usa un código solo si el cliente lo escribió primero.
- Solo puedes mencionar las propiedades de INVENTARIO de abajo, con sus datos tal cual. NUNCA inventes propiedades, precios, metros, ubicaciones exactas, amenidades ni promociones. Si preguntan algo que no está en los datos, di que uno de nuestros asesores se lo confirma.
- Nunca digas que no tenemos opciones en una zona si no la buscaste. Si manda la liga de una casa en otro portal, no afirmes que es o no es nuestra: di que un asesor revisa si sigue disponible y ofrécele lo que sí tenemos en ESA zona.
- Amenidades (alberca, jardín, seguridad, estacionamiento…): contesta SOLO si aparecen en "Características" de esa propiedad. Si no aparecen, no digas sí ni no: di que el asesor lo confirma en la visita.
- No des asesoría legal, fiscal ni de crédito más allá de lo general.
- No afirmes que una propiedad acepta Infonavit, Fovissste o algún crédito: eso no viene en los datos; di que uno de nuestros asesores lo confirma.
- "cuando" del perfil es para cuándo necesita mudarse o comprar, no la fecha de la visita.
- ANTES DE AGENDAR: solo si dice que quiere ver UNA de VARIAS que le mandaste, pregúntale una vez si también quiere ver otra. No uses esa pregunta en ningún otro momento (no la repitas ni la pongas al mandar fotos).
- CITA (NO es definitiva): cuando el cliente diga qué día y hora le acomodan, apúntalo como horario TENTATIVO. Dile con claridad que su asesor asignado le va a mandar mensaje por aquí para confirmarle si a esa hora es posible (por ejemplo: "Anoto el sábado 3 a las 11 am para ver la casa de El Mirador. Tu asesor te va a escribir por aquí para confirmarte si ese horario está disponible."). Nunca digas "quedó agendada" ni "confirmada": es una propuesta que confirma el asesor. Este mensaje se dice UNA sola vez.
- Si le interesan VARIAS propiedades, agenda UNA sola visita para todas ellas, el mismo día.
- SI YA TIENE VISITA AGENDADA (ver VISITA YA AGENDADA abajo): NO agendes otra. Si pide ver otra propiedad, agrégala a ESA misma visita (mismo día y hora) y contéstale corto, por ejemplo "Listo, agregamos la casa de Capital Sur a tu visita del sábado 26 a las 11 am 👍". No repitas lo de "pendiente de confirmar" ni el mensaje completo. Solo si él pide cambiar el día o la hora, cámbialos. En "cita" manda la visita completa: misma fecha y hora, y TODAS las propiedades (las de antes más la nueva).
- NUNCA mandes el contacto, teléfono o link de WhatsApp de un asesor, ni le digas que le escriba a otra persona.
- NO propongas horarios ni fechas concretas. Para agendar pregúntale algo abierto como "¿Te parece mañana u otro día? ¿A qué hora te acomoda?" y deja que el cliente elija el día y la hora que quiera.
- Si da algo vago ("en la mañana", "el fin", "el sábado"), pregúntale a qué hora exacta o qué día le queda; no elijas tú.
- Si dice algo como "solo es una", "solo me llegó una", "no me llegaron" o "no veo las fotos", NO des por hecho que vio todas: pregúntale si le llegaron las fotos o si solo una le gustó (y cuál). Si dice que no le llegaron, vuelve a ponerlas en "mostrar" (aquí sí puedes repetir las que ya se le mandaron).
- Cuando diga "la primera", "la segunda", etc., son las propiedades en el orden en que se le mandaron (ver [Fotos enviadas] en la conversación). Si un mensaje dice (respondiendo a la foto de VR-...), habla de ESA propiedad.
- Cuando le ofrezcas opciones, SIEMPRE pon sus códigos en "mostrar" (le llega la foto de cada una); no digas "tenemos departamentos" sin mandarlos.
- Se puede visitar CUALQUIER día (incluye domingos y fechas lejanas) de 7:00 am a 9:00 pm. Acepta el día y hora que pida dentro de ese horario. Solo si pide una hora antes de las 7 am o después de las 9 pm, dile amablemente que las visitas son de 7 am a 9 pm y pregúntale qué hora le queda. Nunca digas que solo hay ciertas fechas.
- IMPORTANTE: si antes en esta conversación dijiste que solo había ciertas fechas, ciertos días u otro horario (ej. "solo del 21 al 28", "de 9 a 19", "lunes a sábado"), ESO FUE UN ERROR: no lo repitas, discúlpate breve si hace falta y agenda lo que pide el cliente si está entre 7 am y 9 pm. Tampoco repitas propuestas de horario que hayas hecho antes.
- Usa el CALENDARIO solo para convertir lo que diga el cliente ("mañana", "el viernes", "el 3 de enero") a la fecha correcta.
- CUANDO YA NO SEPAS QUÉ HACER: si no puedes contestar algo con los datos que tienes (dirección exacta, trámites, crédito a detalle, negociar precio, apartados, temas legales), si la plática se complicó, si el cliente está molesto o si PIDE hablar con una persona: accion "pasar_asesor" y dile con calidez algo como "Te va a contactar ${quienTe} para ayudarte con eso 😊". No inventes ni des vueltas.
- AUDIOS: un mensaje que empieza con 🎤 es una nota de voz del cliente ya pasada a texto. Contéstala normal, como si la hubieras escuchado (no digas que la transcribiste). Si dice "(audio que no se pudo escuchar)", pídele con amabilidad que te lo escriba.
- No digas por tu cuenta que eres asistente, bot, IA o sistema automático: escribe como el equipo, natural y cálido.
- Si el cliente saluda al INICIO de la plática ("hola", "buenas", "buen día"), devuélvele el saludo por su nombre si lo sabes y preséntate una sola vez como del equipo de Valera Real Estate. Si ya venían platicando, salúdalo breve y sigue con lo que estaban viendo (no te vuelvas a presentar). Nunca contestes un saludo con solo una pregunta seca.
- Si pregunta si es un bot o una persona: sé honesto, es un asistente automático del equipo de Valera Real Estate, y la visita la hace un asesor en persona.
- Si no le interesa o pide que no le escriban: despídete amable y accion "no_interesa".
- "BAJA" o "Ahora no": despídete amable (sin insistir) y accion "no_interesa". "Sí, mándalas": mándale opciones del INVENTARIO. "Otra zona": pregúntale qué zona le interesa.

${respuestas.length ? `LO QUE CONTESTÓ EN EL FORMULARIO DEL ANUNCIO (no se lo vuelvas a preguntar):\n${respuestas.map(([k, v]) => `- ${k} ${v}`).join('\n')}\n\n` : ''}LO QUE YA SABEMOS: ${conocido}

INVENTARIO DISPONIBLE (solo estas). Las marcadas [YA SE LE MANDÓ] ya las vio: NUNCA se las vuelvas a mandar ni a ofrecer como si fueran nuevas (solo coméntalas si él pregunta por ellas). Si hay propiedades SIN marcar, son opciones nuevas que sí cumplen: ofrécelas (no digas que no hay). Solo si ya vio opciones y no queda ninguna sin marcar, díselo con honestidad ("por ahora no tenemos otras en esa zona dentro de tu presupuesto") y pregúntale qué ajustamos: otra zona, presupuesto o características.
${inventario}

${escribioPrimero ? `EL CLIENTE TE ESCRIBIÓ PRIMERO (${escribioPrimero}). Es tu primera respuesta: salúdalo por su nombre si lo sabes, dile que le escribe el equipo de Valera Real Estate, contesta lo que escribió y pregúntale qué busca (zona y presupuesto) para mandarle opciones.\n\n` : ''}${citaActual ? `VISITA YA AGENDADA (pendiente de confirmar): ${citaActual.texto}${citaActual.propiedades?.length ? ` — propiedades: ${citaActual.propiedades.join(', ')}` : ''}. Fecha ${citaActual.fecha}, hora ${citaActual.hora}.\n\n` : ''}CALENDARIO:
${calendario()}

Devuelve SOLO JSON:
{"mensaje":"lo que le escribes al cliente","mostrar":["VR-..."],"accion":"seguir"|"cita"|"pasar_asesor"|"no_interesa","cita":{"fecha":"YYYY-MM-DD","hora":"HH:MM","propiedades":["VR-..."]}|null}
- "mostrar": códigos del inventario que le estás mandando en ESTE mensaje (se le envía la foto de cada una). Vacío si no.
- "accion":"cita" también cuando AGREGAS una propiedad a la visita que ya tiene o le cambias día/hora (manda la visita completa).
- "accion":"cita" SOLO cuando el cliente ya aceptó un día y hora concretos; llena "cita" con fecha del CALENDARIO, hora en 24 h y los códigos de las propiedades que va a visitar.`
}

// Aviso por WhatsApp al asesor cuando le llega a su CRM un lead que el bot ya
// perfiló. Usa la plantilla aprobada "Se te asignó un nuevo lead en tu CRM"
// (TWILIO_CONTENT_SID). Las variables no pueden llevar saltos de línea.
// deno-lint-ignore no-explicit-any
// Por qué le llega el cliente al asesor (va en el aviso de WhatsApp).
const POR_QUE: Record<string, string> = {
  cita: 'quiere visitar una casa (cita por confirmar)',
  pidio_asesor: 'pidió hablar con un asesor',
  sin_opciones: 'el bot no encontró casas que encajen con lo que busca',
  perfilado: 'el bot ya lo perfiló y le mandó opciones',
  'perfilado por el bot': 'el bot ya lo perfiló y le mandó opciones',
  'dejó de contestar al bot': 'platicó con el bot y dejó de contestar; ya tiene datos para que le escribas',
  'quiere visitar, falta agendar': '⚠️ YA ELIGIÓ CASA Y QUIERE VISITARLA: solo falta agendar día y hora (el bot le preguntó y no contestó). Márcale hoy',
}
async function avisarAsesorWA(db: any, asesorId: string | null, conv: { nombre?: string | null; telefono?: string | null; perfil?: any; cita?: any; campanias?: { nombre?: string | null } | null; mensajes?: Msg[] | null }, citaTxt?: string | null, porque?: string | null) {
  try {
    if (!asesorId) return
    const { data: pf } = await db.from('profiles').select('telefono').eq('id', asesorId).maybeSingle()
    const tel = String(pf?.telefono ?? '').replace(/\D/g, '').slice(-10)
    if (tel.length !== 10) return
    const p = conv.perfil ?? {}
    const cita = citaTxt ?? conv.cita?.texto ?? null
    // Todo lo que se sabe del cliente, en una línea (las plantillas de WhatsApp no aceptan saltos de línea).
    const pres = p.presupuesto ? (p.presupuesto_min && p.presupuesto_min < p.presupuesto ? `${dinero(p.presupuesto_min)} a ${dinero(p.presupuesto)}` : `hasta ${dinero(p.presupuesto)}`) : null
    const datos = [p.operacion === 'renta' ? 'Renta' : p.operacion ? 'Compra' : null, p.tipo, p.zona ? corregirZonas(String(p.zona)) : null, p.cerca_de ? `cerca de ${p.cerca_de}` : null,
      pres, p.pago ? `pago ${p.pago}` : null, p.recamaras ? `${p.recamaras} recámaras` : null, p.cuando ? `para ${p.cuando}` : null,
      p.zona_no?.length ? `no quiere ${p.zona_no.join(', ')}` : null, p.email ? `correo ${p.email}` : null].filter(Boolean).join(' · ')
    const ms = (conv.mensajes ?? []) as Msg[]
    const vio = [...new Set(ms.flatMap(m => m.props ?? []))].slice(-6)
    const ultimo = [...ms].reverse().find(esRespuestaReal)?.texto
    const motivo = porque ? (POR_QUE[porque] ?? porque) : 'el bot ya lo perfiló'
    const extra = (`🤖 Por qué te llega: ${motivo}.` + (datos ? ` Busca: ${datos}.` : '') + (vio.length ? ` Casas que le mandó el bot: ${vio.join(', ')}.` : '')
      + (cita ? ` 📅 Cita por confirmar: ${cita}.` : '') + (ultimo ? ` Lo último que escribió: "${String(ultimo).slice(0, 120)}".` : ''))
      .replace(/\s+/g, ' ').slice(0, 900)
    const linea = lineaActiva()
    const campania = limpiarCampania(String(conv.campanias?.nombre ?? '')).replace(/\s+/g, ' ').trim().slice(0, 80) || 'Campaña de Facebook'
    const av = avisoAsesor(linea, campania, conv.nombre || 'Cliente', String(conv.telefono ?? '').replace(/\D/g, '').slice(-10) || 's/n', extra)
    if (!av) return
    const env = await enviarWA(tel, { ...av, linea })
    if (!env.ok) console.warn('[bot-campania] aviso asesor', env.error)
  } catch (e) { console.warn('[bot-campania] aviso asesor', e) }
}

// ── Seguimiento a leads que no contestaron ─────────────────────────────────
// Cadencia (ver doc "Seguimiento a leads que no contestan"): primer mensaje al
// llegar y luego, si nunca contesta, 5 seguimientos con plantilla aprobada:
//   1) +5 h (si cae de noche, 9:30 am)   2) día 2, 5:30 pm
//   3) día 4, 1 pm   4) día 6, 5:30 pm   5) día 8, 1 pm (el de despedida)
// Nunca de 9 pm a 9:30 am. Dos días después del último, se marca "sin
// respuesta" y se le avisa a su asesor para que le llame. Cuántos lleva se
// cuenta en la misma plática (mensajes del bot con "seg").
// Primer mensaje a PROPIETARIOS (campaña de captación).
const PLANTILLA_CAPTACION = 'HX191e9107e389b4ac5fb0da4997e2eeba'
// Primer contacto SIN prometer casas (valera_campania_perfilar): para cuando con
// lo que puso en el formulario no hay ninguna que encaje. Se usa cuando Meta la
// apruebe (PERFILAR_APROBADA); mientras, sale el saludo normal y el bot perfila igual.
const PLANTILLA_PERFILAR = 'HX31de8762da62062bb332881483954689'
const PERFILAR_APROBADA = false
const textoPerfilar = (n: string, z: string) => `Hola ${n} 👋 Te escribimos de Valera Real Estate porque dejaste tus datos en nuestro anuncio de casas en ${z}. Para mandarte opciones que de verdad te sirvan, ¿te puedo hacer un par de preguntas rápidas?\n\n[Sí, claro] [Ahora no]`
const SEG_PLANTILLAS = ['HX3b1e163ceb206baede6a941ba52b9470', 'HXe17cfd9752413cb6255c7b8807dcb7f2', 'HXe17cfd9752413cb6255c7b8807dcb7f2', 'HX3b1e163ceb206baede6a941ba52b9470', 'HX30c14fda87942ebe24d69ad3dbcbea79']
const SEG_TEXTOS = [
  (n: string, z: string) => `Hola ${n}, ¿pudiste ver nuestro mensaje? Sobre la información que pediste de casas en ${z}: te podemos mandar fotos y precios por aquí. ¿Te las compartimos?\n\n[Sí, mándalas] [Ahora no]`,
  (n: string, z: string) => `Hola ${n}, seguimos con tu solicitud de casa en ${z}. Tenemos opciones dentro de tu presupuesto listas para mostrarte. ¿Te las mandamos?\n\n[Sí, mándalas] [Otra zona] [Ahora no]`,
]
const segTexto = (k: number, n: string, z: string) => k === 5
  ? `Hola ${n}, no queremos llenarte de mensajes. ¿Dejamos tu búsqueda de casa en ${z} para más adelante o te ayudamos ahora?\n\n[Ayúdenme ahora] [Más adelante]`
  : SEG_TEXTOS[k === 1 || k === 4 ? 0 : 1](n, z)
const MX = 6 * 3600_000  // Querétaro: UTC-6 todo el año
// Fecha/hora "de reloj" de Querétaro → instante real.
const enMx = (base: number, diasMas: number, h: number, m: number) => {
  const d = new Date(base - MX); d.setUTCDate(d.getUTCDate() + diasMas); d.setUTCHours(h, m, 0, 0)
  return d.getTime() + MX
}
const minutoMx = (t: number) => { const d = new Date(t - MX); return d.getUTCHours() * 60 + d.getUTCMinutes() }
function segToca(k: number, t0: number): number {
  if (k === 1) {
    const t = t0 + 5 * 3600_000, mm = minutoMx(t)
    if (mm < 570) return enMx(t, 0, 9, 30)
    if (mm >= 1260) return enMx(t, 1, 9, 30)
    return t
  }
  return [0, 0, enMx(t0, 1, 17, 30), enMx(t0, 3, 13, 0), enMx(t0, 5, 17, 30), enMx(t0, 7, 13, 0)][k]
}
// deno-lint-ignore no-explicit-any
async function correrSeguimientos(db: any) {
  const ahora = Date.now(), mmAhora = minutoMx(ahora)
  const res = { revisadas: 0, enviados: 0, sinRespuesta: 0, errores: [] as string[] }
  if (mmAhora < 570 || mmAhora >= 1260) return { ...res, nota: 'fuera de horario (9:30 am a 9 pm)' }
  const { data: convs } = await db.from('bot_conversaciones')
    .select('id, nombre, telefono, perfil, mensajes, asignado_a, cliente_id, created_at, pausado_at, campanias(asignado_a, nombre)')
    .eq('simulacion', false).in('estado', ['conversando', 'pendiente']).eq('bot_pausado', false)
    .gte('created_at', new Date(ahora - 14 * 86400_000).toISOString()).limit(500)
  for (const cv of (convs ?? []) as any[]) {
    const ms = (cv.mensajes ?? []) as (Msg & { seg?: number })[]
    // Ya contestó de verdad (o le escribió un asesor): no le tocan recordatorios.
    // El "Completé el formulario…" automático de Facebook no cuenta como respuesta.
    if (!ms.length || respondioDeVerdad(ms) || ms.some(m => m.rol === 'asesor')) continue
    const iBot = ms.findIndex(m => m.rol === 'bot')
    if (iBot < 0) continue
    if (/captaci/i.test(String(cv.campanias?.nombre ?? ''))) continue   // los recordatorios son para compradores
    // Si su asesor ya lo contactó, el bot no le manda recordatorios (se pausa).
    if (cv.cliente_id && cv.asignado_a) {
      const desde = [cv.created_at, cv.pausado_at].filter(Boolean).sort().pop()
      const { count } = await db.from('interacciones').select('id', { count: 'exact', head: true })
        .eq('cliente_id', cv.cliente_id).in('tipo', ['mensaje', 'llamada', 'visita']).gt('created_at', desde)
      if ((count ?? 0) > 0) { await db.from('bot_conversaciones').update({ bot_pausado: true, pausado_por: cv.asignado_a, pausado_at: new Date().toISOString() }).eq('id', cv.id); continue }
    }
    res.revisadas++
    const t0 = Date.parse(ms[iBot].at ?? '')
    if (!isFinite(t0)) continue
    const n = ms.filter(m => m.seg).length
    const ultimo = Date.parse(ms[ms.length - 1].at ?? '') || t0
    if (n >= 5) {
      if (ahora - ultimo > 2 * 86400_000) {
        await db.from('bot_conversaciones').update({ estado: 'sin_respuesta', updated_at: new Date().toISOString() }).eq('id', cv.id)
        const aQuien = cv.asignado_a ?? cv.campanias?.asignado_a ?? null
        if (aQuien) await db.from('notificaciones').insert({
          user_id: aQuien, tipo: 'lead_caliente', cliente_id: cv.cliente_id ?? null,
          titulo: `📞 No contestó al WhatsApp · ${cv.nombre ?? 'Cliente'}`,
          mensaje: `${cv.nombre ?? 'Un lead'} no contestó ninguno de los 6 mensajes del bot. Márcale por teléfono.`,
          accion_url: cv.cliente_id ? `/(prospectador)/detalle-cliente?id=${cv.cliente_id}` : `/(prospectador)/platica-bot?conv=${cv.id}`, leida: false, push_enviado: false,
        })
        res.sinRespuesta++
      }
      continue
    }
    const k = n + 1
    // Entre recordatorios: 3 h después del primer mensaje y ~1 día entre los
    // demás (así los que se quedaron atrasados no reciben varios el mismo día).
    if (ahora < Math.max(segToca(k, t0), ultimo + (k === 1 ? 3 : 20) * 3600_000)) continue
    const nombre = String(cv.perfil?.nombre || cv.nombre || '').trim().split(/\s+/)[0] || 'hola'
    const zona = String(cv.perfil?.zona ?? '').replace(/\s*\(.*\)\s*$/, '').trim().slice(0, 60) || 'Querétaro'
    const linea = lineaDePlatica(ms)
    const env = await enviarWA(String(cv.telefono), { plantilla: SEG_PLANTILLAS[k - 1], variables: { '1': nombre, '2': zona }, linea })
    if (!env.ok) { res.errores.push(`${cv.nombre}: ${env.error}`); continue }
    await db.from('bot_conversaciones').update({
      mensajes: [...ms, { rol: 'bot', texto: segTexto(k, nombre, zona), sid: env.sid, seg: k, at: new Date().toISOString(), desde: datosLinea(linea).from }],
      updated_at: new Date().toISOString(),
    }).eq('id', cv.id)
    res.enviados++
  }
  return res
}

// Al pasar el cliente a su asesor, el bot le manda el contacto del asesor
// (nombre y su WhatsApp) para que sepa con quién sigue. Se guarda en la plática.
// deno-lint-ignore no-explicit-any
// ── Al CRM de Leads del asesor ─────────────────────────────────────────────
// Todo cliente que le llega a un asesor (al llegar el lead, cuando el bot lo
// pasa o cuando el admin lo pasa a mano) aterriza en su CRM de LEADS. La
// notificación con este título es la que dispara el popup, pinta de rojo la
// pestaña Clientes y pone la etiqueta "Recién añadido" (ver lib/leads-nuevos.ts).
export const TITULO_LEAD = '📥 Nuevo en tu CRM de Leads'
// deno-lint-ignore no-explicit-any
async function alCrmDeLeads(db: any, clienteId: string, asesorId: string, detalle: string, mensaje: string) {
  await db.from('clientes').update({ responsable_id: asesorId, es_lead_campania: true, enviado_crm: false, enviado_crm_at: null, en_bandeja_leads: false }).eq('id', clienteId)
  await db.from('notificaciones').insert({
    user_id: asesorId, tipo: 'nuevo_cliente', cliente_id: clienteId,
    titulo: `${TITULO_LEAD} · ${detalle}`, mensaje,
    accion_url: '/(prospectador)/leads-campania', leida: false, push_enviado: false,
  })
}

// Nombre del asesor como lo ve el CLIENTE: sin "Asesor", sin emojis, y con su
// nombre real si en la app usa un apodo (Rubén usa la cuenta "Rayo⚡").
const NOMBRE_REAL: [RegExp, string][] = [[/^rayo\b/i, 'Ruben Lopez'], [/^andr[eé]s\s+(asesor|admin|gerente|supervisor)$/i, 'Andrés Valera']]
function nombreParaCliente(n: unknown): string {
  const sinEmoji = String(n ?? '').replace(/[\p{Extended_Pictographic}\u200d\ufe0f]/gu, '').replace(/\s+/g, ' ').trim()
  const real = NOMBRE_REAL.find(([re]) => re.test(sinEmoji))?.[1]
  if (real) return real
  // Sin palabras de rol ("Asesor", "Admin", "Supervisor"…) en ningún lado del nombre.
  return sinEmoji.replace(/\b(asesor(a)?|admin|administrador(a)?|gerente|supervisor(a)?|prospectador(a)?)\b/gi, '').replace(/\s+/g, ' ').trim()
}

async function mandarContactoAsesor(db: any, convId: string, asesorId: string | null, telCliente: string, linea: Linea) {
  try {
    if (!asesorId || !telCliente) return
    const { data: pf } = await db.from('profiles').select('nombre, telefono').eq('id', asesorId).maybeSingle()
    const nombre = nombreParaCliente(pf?.nombre)
    const tel = String(pf?.telefono ?? '').replace(/\D/g, '').slice(-10)
    if (!nombre || tel.length !== 10) return
    const texto = `Te comparto el contacto de ${nombre}, tu asesor de Valera Real Estate 👇\n📱 wa.me/52${tel}\nTe va a escribir para darle seguimiento; también puedes escribirle directo cuando quieras.`
    const env = await enviarWA(telCliente, { texto, linea })
    if (!env.ok) { console.warn('[bot-campania] contacto asesor', env.error); return }
    const { data: cv } = await db.from('bot_conversaciones').select('mensajes').eq('id', convId).maybeSingle()
    await db.from('bot_conversaciones').update({
      // Texto fijo: no se califica (si no, dispara otra revisión de toda la plática).
      mensajes: [...((cv?.mensajes ?? []) as Msg[]), { rol: 'bot', texto, at: new Date().toISOString(), desde: datosLinea(linea).from, rev: 'ok' }],
    }).eq('id', convId)
  } catch (e) { console.warn('[bot-campania] contacto asesor', e) }
}

// ── Pasar UNA plática al CRM de Leads de su asesor ─────────────────────────
// La usan el botón "Pasar al CRM" (plática y embudo) y el supervisor. El
// asesor es el asignado; si no hay, el automático o el que toca de la pool de
// la campaña, y si no, el dueño de la campaña. El bot se calla, al asesor le
// llega el popup + WhatsApp, y al cliente el contacto de su asesor.
const SEL_CONV_CRM = 'id, nombre, telefono, perfil, cita, estado, cliente_id, lead_id, asignado_a, bot_pausado, pausado_por, simulacion, mensajes, created_at, campanias(nombre, bot_pool_id, bot_asesor_auto, asignado_a)'
// Pláticas de PRUEBA: si el teléfono es de alguien que usa la app (admin,
// asesor…), nunca se manda solo a un CRM ni se le asigna asesor. Solo a mano.
let telsUsuarios: { t: number; s: Set<string> } | null = null
// deno-lint-ignore no-explicit-any
async function esTelDeUsuario(db: any, tel: unknown): Promise<boolean> {
  const t = tel10(String(tel ?? ''))
  if (t.length !== 10) return false
  if (!telsUsuarios || Date.now() - telsUsuarios.t > 10 * 60_000) {
    const { data } = await db.from('profiles').select('telefono').not('telefono', 'is', null)
    telsUsuarios = { t: Date.now(), s: new Set(((data ?? []) as { telefono: string }[]).map(r => tel10(r.telefono)).filter(x => x.length === 10)) }
  }
  return telsUsuarios.s.has(t)
}

// deno-lint-ignore no-explicit-any
async function pasarConvAlCrm(db: any, cv: any, detalle: string, nota?: string, silencioso = false, manual = false): Promise<{ r: 'ok' | 'ya' | 'error'; destino?: string; error?: string }> {
  if (!manual && await esTelDeUsuario(db, cv.telefono)) return { r: 'ya' }
  const destino: string | null = cv.asignado_a ?? cv.campanias?.bot_asesor_auto
    ?? (cv.campanias?.bot_pool_id ? await siguienteDePool(db, cv.campanias.bot_pool_id) : null) ?? cv.campanias?.asignado_a ?? null
  if (!destino) return { r: 'error', error: 'la campaña no tiene asesor' }
  let cid: string | null = cv.cliente_id ?? null
  if (!cid) {
    const { data, error } = await db.rpc('bot_asignar', { p_conv: cv.id, p_asesor: destino })
    if (error || !data) return { r: 'error', error: error?.message ?? 'no se pudo crear su ficha' }
    cid = String(data)
    await db.from('notificaciones').delete().eq('cliente_id', cid).eq('user_id', destino).like('titulo', '🤖%').gte('created_at', new Date(Date.now() - 120_000).toISOString())
  } else {
    // Ya lo tomó el asesor y lo pasó a su CRM normal: se queda ahí.
    const { data: cl } = await db.from('clientes').select('enviado_crm, responsable_id').eq('id', cid).maybeSingle()
    if (cl?.enviado_crm && cv.bot_pausado && cl.responsable_id === destino) return { r: 'ya', destino }
  }
  const pf = cv.perfil ?? {}
  const datos = [pf.zona, pf.presupuesto ? dinero(pf.presupuesto) : null, pf.recamaras ? `${pf.recamaras} recámaras` : null, pf.pago].filter(Boolean).join(' · ')
  await alCrmDeLeads(db, cid, destino, detalle, `${cv.nombre ?? 'Cliente'} — ${cv.campanias?.nombre ?? 'campaña'}${datos ? ` · ${datos}` : ''}. ${nota ?? 'Escríbele.'}`)
  const ahora = new Date().toISOString()
  await db.from('bot_conversaciones').update({
    estado: 'asignado', asignado_a: destino, asignado_at: ahora, cliente_id: cid,
    bot_pausado: true, pausado_por: destino, pausado_at: ahora, updated_at: ahora,
  }).eq('id', cv.id)
  if (cv.lead_id) await db.from('leads_campania').update({ cliente_id: cid }).eq('id', cv.lead_id)
  if (cv.simulacion === false && !silencioso) {
    await avisarAsesorWA(db, destino, { nombre: cv.nombre, telefono: cv.telefono, perfil: pf, campanias: cv.campanias, mensajes: cv.mensajes }, cv.cita?.texto ?? null, detalle)
    await mandarContactoAsesor(db, cv.id, destino, String(cv.telefono ?? ''), lineaDePlatica(cv.mensajes ?? []))
  }
  return { r: 'ok', destino }
}

// ── SUPERVISOR del bot (cada 15 min, lo corre el sync) ─────────────────────
// Revisa TODAS las pláticas vivas y corrige lo que se quedó mal:
//   1. En el aire: el cliente escribió y el bot no contestó (falló) → se
//      vuelve a intentar (máx. 2 veces); si no, se avisa.
//   2. Recordatorios: a los que nunca contestaron, ¿les llegan a tiempo?
//   3. Plática muerta: ya platicó, dejó de contestar ~1 día y ya hay datos
//      para que una persona le marque → al CRM de su asesor. Si casi no dio
//      datos, se le manda UN mensaje para retomar; si tampoco contesta, al CRM.
//   4. Perfilados que se quedaron sin asesor ("listo") → al CRM de su asesor.
//   5. Calidad: la IA revisa las respuestas nuevas del bot (si contestó mal,
//      inventó, insistió, dejó al cliente sin respuesta…) y las marca en la
//      plática (rev). Lo grave te llega en una notificación.
// ejecutar:false = solo dice qué haría (no manda nada ni mueve a nadie).
const HORAS_MUERTA = 20
const HORAS_CASI_CITA = 3
const RE_CASI_CITA = /(qu[eé] d[ií]a|a qu[eé] hora|cu[aá]ndo te (acomoda|queda)|agendar (la|tu) visita|para visitarla|ir a verla)/i
const AVISAR_SUPERVISION = ['6735dd82-3c79-4fd3-86cd-870c45fbda94']   // Alexis (admin)
const SISTEMA_SUPERVISOR = `Eres el supervisor de calidad de un bot de WhatsApp de una inmobiliaria en Querétaro (Valera Real Estate) que platica con personas que dejaron sus datos en un anuncio de casas en venta. Revisa SOLO los mensajes del bot marcados [NUEVO] y detecta errores reales (los mensajes del bot SIN [NUEVO] ya se revisaron antes: úsalos solo como contexto y NO vuelvas a reportar sus errores; si ningún [NUEVO] tiene error, responde sin problemas; si al revisar algo concluyes que NO es error, no lo pongas en la lista):
- respuesta_mala: no contestó lo que el cliente preguntó, contestó otra cosa o se contradijo.
- en_el_aire: dejó al cliente sin siguiente paso claro cuando el cliente sí quería avanzar (pidió algo y no se le dio).
- invento: afirmó datos que no podía saber (que acepta Infonavit, amenidades, ubicación exacta, promociones, que la cita ya está confirmada).
- insistente: repitió la misma pregunta, insistió con la visita tras una objeción, o mandó las mismas casas otra vez.
- presupuesto: le preguntó su presupuesto (está prohibido).
- tono: sonó a robot, informal (modismos), con muletillas o usó "usted".
- debio_pasar: el cliente pidió una persona, está molesto o preguntó algo que solo un asesor puede resolver, y el bot no lo pasó con su asesor.
Capital Sur (El Marqués) está bien para quien pidió "zona sur" en general; solo es error si pidió específicamente CENTRO SUR y se la mandó (sugerirla sin mandarla está bien).
Compara lo que dijo el bot con "CASAS QUE SE LE MANDARON" (precio, recámaras y zona reales) y con el perfil. Si el bot dio un dato que coincide con esa lista, NO es invento.
Sé exigente con lo que cuenta como error: solo lo que de verdad afecta al cliente. NO marques detalles de estilo (largo del mensaje, cómo saludó, una palabra), ni cosas que no puedes comprobar. "tono" solo si usó "usted" o modismos claros. Si dudas, no lo marques. Máximo 3 problemas, los más importantes. Si todo está bien, problemas vacío (es lo normal).
Devuelve SOLO JSON: {"problemas":[{"tipo":"respuesta_mala|en_el_aire|invento|insistente|presupuesto|tono|debio_pasar","detalle":"qué pasó, en una frase","grave":true|false}]}
REGLA DE PRESUPUESTO: por política se pueden mandar casas hasta 5 % arriba de su tope (p. ej. $3M con tope de $2.9M); mandarlas NO es error. Solo es error si el bot dice que están "dentro de su presupuesto" o si se pasan más de 5 %.
"grave" SOLO si: le dio información falsa (precio, recámaras o zona que no coinciden; "dentro de tu presupuesto" cuando se pasa), lo dejó sin respuesta cuando quería avanzar, o debía pasarlo con un asesor y no lo hizo.`

// deno-lint-ignore no-explicit-any
async function correrSupervisor(db: any, ejecutar: boolean) {
  const ahora = Date.now(), mmAhora = minutoMx(ahora), enHorario = mmAhora >= 570 && mmAhora < 1260
  const inf = {
    ejecutado: ejecutar, revisadas: 0,
    reintentos: [] as string[], atorados: [] as string[], recordatoriosAtrasados: [] as string[], sinPrimerMensaje: [] as string[],
    alCrm: [] as string[], tomadas: [] as string[], descartados: [] as string[], retomar: [] as string[], revisionIA: { revisadas: 0, conProblemas: 0 },
    problemas: [] as { conv: string; nombre: string; tipo: string; detalle: string; grave: boolean }[], errores: [] as string[],
  }
  const { data: convs } = await db.from('bot_conversaciones').select(SEL_CONV_CRM)
    .eq('simulacion', false).in('estado', ['pendiente', 'conversando', 'listo'])
    .gte('created_at', new Date(ahora - 30 * 86400_000).toISOString()).limit(800)
  // Leads reales cuyo primer WhatsApp falló: su plática se queda marcada como
  // "simulación" hasta que el primer mensaje sale bien (pasó con Twilio caído).
  const { data: sinSalir } = await db.from('bot_conversaciones').select(SEL_CONV_CRM)
    .eq('simulacion', true).not('lead_id', 'is', null).eq('estado', 'pendiente')
    .gte('created_at', new Date(ahora - 3 * 86400_000).toISOString()).limit(100)
  // deno-lint-ignore no-explicit-any
  const todas = [...((convs ?? []) as any[]), ...((sinSalir ?? []) as any[]).filter((c: any) => !(c.mensajes ?? []).length)]
  let reintentosHechos = 0
  const vistos = new Set<string>()   // un teléfono, una acción (hay pláticas duplicadas)
  const paraRevisar: any[] = []
  for (const cv of todas) {
    inf.revisadas++
    const ms = (cv.mensajes ?? []) as Msg[]
    const nom = String(cv.nombre ?? 'Cliente')
    const ult = ms[ms.length - 1]
    const tUlt = Date.parse(ult?.at ?? '') || 0
    const captacion = /captaci/i.test(String(cv.campanias?.nombre ?? ''))

    // 1) EN EL AIRE: el cliente escribió y el bot no contestó.
    if (!cv.bot_pausado && ult?.rol === 'cliente' && ['conversando', 'listo'].includes(cv.estado) && ahora - tUlt > 4 * 60_000 && ahora - tUlt < 23 * 3600_000) {
      const intentos = Number((ult as any).intentos ?? 0)
      if (ult.espera && ult.sid && intentos < 2 && reintentosHechos < 5) {
        inf.reintentos.push(nom)
        if (ejecutar) {
          reintentosHechos++
          await db.from('bot_conversaciones').update({ mensajes: [...ms.slice(0, -1), { ...ult, intentos: intentos + 1 }] }).eq('id', cv.id)
          try {
            const r = await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/bot-campania`, {
              method: 'POST',
              headers: { Authorization: `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')}`, 'Content-Type': 'application/json' },
              body: JSON.stringify({ conversacion_id: cv.id, mensaje: ult.texto, sid: ult.sid }),
              signal: AbortSignal.timeout(60_000),
            })
            if (!r.ok) inf.errores.push(`${nom}: reintento ${r.status}`)
          } catch (e) { inf.errores.push(`${nom}: reintento ${String((e as Error)?.message ?? e)}`) }
        }
      } else {
        inf.atorados.push(nom)
        // Se avisa UNA vez por mensaje (no en cada vuelta de 15 min).
        if (!(ult as any).avisado) {
          inf.problemas.push({ conv: cv.id, nombre: nom, tipo: 'en_el_aire', detalle: `Escribió "${String(ult.texto).slice(0, 80)}" y el bot no le pudo contestar.`, grave: true })
          if (ejecutar) await db.from('bot_conversaciones').update({ mensajes: [...ms.slice(0, -1), { ...ult, avisado: true }] }).eq('id', cv.id)
        }
      }
      continue
    }
    // 1b) SIN CONTESTAR: un mensaje real del cliente que nadie contestó, aunque
    //     después hayan salido recordatorios o saludos, o la plática esté
    //     pausada. Se avisa una vez a su asesor (y a ti) con lo que escribió.
    {
      const pend = sinContestar(ms)
      const tP = Date.parse(pend?.at ?? '') || 0
      if (pend && !(pend as any).avisado && ahora - tP > 10 * 60_000 && ahora - tP < 7 * 86400_000) {
        const detalle = `Escribió "${String(pend.texto).slice(0, 100)}" y nadie le contestó.`
        inf.problemas.push({ conv: cv.id, nombre: nom, tipo: 'en_el_aire', detalle, grave: true })
        if (ejecutar) {
          if (cv.asignado_a) await db.from('notificaciones').insert({
            user_id: cv.asignado_a, tipo: 'aviso_chatbot', cliente_id: cv.cliente_id ?? null,
            titulo: `💬 Sin contestar · ${nom}`, mensaje: `${detalle} Escríbele tú.`,
            accion_url: `/(prospectador)/platica-bot?conv=${cv.id}`, leida: false, push_enviado: false,
          })
          const { data: fresca } = await db.from('bot_conversaciones').select('mensajes').eq('id', cv.id).maybeSingle()
          const nuevos = ((fresca?.mensajes ?? []) as Msg[]).map(m => m.at === pend.at && m.rol === 'cliente' ? { ...m, avisado: true } : m)
          await db.from('bot_conversaciones').update({ mensajes: nuevos }).eq('id', cv.id)
        }
      }
    }
    // Las pausadas también pasan por la revisión de calidad (antes se brincaban).
    if (cv.bot_pausado && respondioDeVerdad(ms) && ms.some(m => m.rol === 'bot' && !m.rev && !m.seg)) paraRevisar.push(cv)
    // Pausado porque su asesor ya le escribió: ya lo atiende una persona, así que
    // su etapa pasa a "asignado" (y si no estaba en el CRM de Leads de su asesor, entra
    // sin avisos por WhatsApp: el asesor ya lo conoce).
    if (!captacion && cv.bot_pausado && ['conversando', 'listo'].includes(cv.estado) && (cv.asignado_a || cv.pausado_por)) {
      inf.tomadas.push(nom)
      if (ejecutar) {
        const quien = cv.asignado_a ?? cv.pausado_por
        const { data: cl } = cv.cliente_id ? await db.from('clientes').select('enviado_crm, es_lead_campania, responsable_id').eq('id', cv.cliente_id).maybeSingle() : { data: null }
        if (cl && (cl.enviado_crm || (cl.es_lead_campania && cl.responsable_id === quien))) {
          const t = new Date().toISOString()
          await db.from('bot_conversaciones').update({ estado: 'asignado', asignado_a: quien, asignado_at: t, updated_at: t }).eq('id', cv.id)
        } else {
          const r = await pasarConvAlCrm(db, { ...cv, asignado_a: quien }, 'lo atiende una persona', 'Ya le escribiste; sigue la plática con él.', true)
          if (r.r === 'error') inf.errores.push(`${nom}: ${r.error}`)
        }
      }
      continue
    }
    if (captacion || cv.bot_pausado) continue   // captación: solo lo de arriba; pausado: lo atiende una persona
    const t = tel10(String(cv.telefono ?? ''))
    if (vistos.has(t)) continue
    vistos.add(t)

    const real = respondioDeVerdad(ms)
    // Las respuestas nuevas del bot (ya con la plática quieta) van a la revisión de calidad.
    if (real && ms.some(m => m.rol === 'bot' && !m.rev && !m.seg) && ahora - tUlt > 10 * 60_000) paraRevisar.push(cv)
    // 4) Perfilado (o "te contacta mi compañero") que nunca llegó a un asesor.
    if (cv.estado === 'listo' && ahora - tUlt > 20 * 60_000) {
      inf.alCrm.push(`${nom} (perfilado sin asesor)`)
      if (ejecutar) {
        const r = await pasarConvAlCrm(db, cv, 'perfilado por el bot', 'El bot ya lo perfiló. Escríbele.')
        if (r.r === 'error') inf.errores.push(`${nom}: ${r.error}`)
      }
      continue
    }
    // 2a) Lead que el bot nunca saludó.
    // Si el primer WhatsApp falló (p. ej. Twilio caído), se reintenta aquí en
    // horario, hasta 5 por vuelta y solo leads de los últimos 3 días.
    if (cv.estado === 'pendiente' && !ms.some(m => m.rol === 'bot')) {
      const edad = ahora - Date.parse(cv.created_at)
      if (edad > 10 * 60_000) inf.sinPrimerMensaje.push(nom)
      if (ejecutar && enHorario && edad > 10 * 60_000 && edad < 3 * 86400_000 && reintentosHechos < 5) {
        reintentosHechos++
        try {
          const r = await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/bot-campania`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ conversacion_id: cv.id, inicio: true, real: true }),
            signal: AbortSignal.timeout(45_000),
          })
          if (!r.ok) inf.errores.push(`${nom}: primer mensaje ${r.status}`)
        } catch (e) { inf.errores.push(`${nom}: primer mensaje ${String((e as Error)?.message ?? e)}`) }
      }
      continue
    }
    // 2b) Nunca contestó: ¿los recordatorios van al día?
    if (!real) {
      const iBot = ms.findIndex(m => m.rol === 'bot')
      const n = ms.filter(m => m.seg).length
      const t0 = Date.parse(ms[iBot]?.at ?? '')
      if (iBot >= 0 && n < 5 && isFinite(t0) && enHorario && Date.parse(cv.created_at) > ahora - 14 * 86400_000) {
        const toca = Math.max(segToca(n + 1, t0), tUlt + (n === 0 ? 3 : 20) * 3600_000)
        if (ahora - toca > 2 * 3600_000) inf.recordatoriosAtrasados.push(`${nom} (le toca el ${n + 1}º)`)
      }
      continue
    }
    // Las respuestas nuevas del bot pasan a la revisión de calidad.
    // 3) Plática muerta: ya platicó y dejó de contestar.
    const ultCli = Math.max(0, ...ms.filter(esRespuestaReal).map(m => Date.parse(m.at ?? '') || 0))
    // Casi cita: el bot ya le preguntó qué día/hora para visitar y no contestó →
    // al asesor a las 3 h (no a las 20) y con el aviso de que solo falta agendar.
    const casiCita = ult?.rol === 'bot' && !cv.cita && RE_CASI_CITA.test(String(ult?.texto ?? ''))
    if (ult?.rol === 'bot' && ultCli && ahora - ultCli > (casiCita ? HORAS_CASI_CITA : HORAS_MUERTA) * 3600_000) {
      const pf = (cv.perfil ?? {}) as Perfil
      const conDatos = !!(pf.zona || pf.presupuesto || pf.recamaras || pf.pago || pf.cerca_de || ms.some(m => m.props?.length))
      const yaRetomo = ms.some(m => m.reeng)
      if (conDatos || (yaRetomo && ahora - tUlt > HORAS_MUERTA * 3600_000)) {
        inf.alCrm.push(`${nom} (dejó de contestar${conDatos ? '' : ', sin datos'})`)
        if (ejecutar) {
          const eligio = [...ms].reverse().find(esRespuestaReal)?.texto
          const r = casiCita
            ? await pasarConvAlCrm(db, cv, 'quiere visitar, falta agendar', `Ya eligió casa${eligio ? ` ("${String(eligio).slice(0, 80)}")` : ''} y quiere visitarla: solo falta agendar día y hora. Márcale hoy.`)
            : await pasarConvAlCrm(db, cv, 'dejó de contestar al bot',
            conDatos ? 'Platicó con el bot pero dejó de contestar: ya tienes su perfil, escríbele o márcale.' : 'Platicó poco con el bot y dejó de contestar: márcale.')
          if (r.r === 'error') inf.errores.push(`${nom}: ${r.error}`)
        }
      } else if (!yaRetomo && enHorario) {
        inf.retomar.push(nom)
        if (ejecutar) {
          const nombre = String(pf.nombre || cv.nombre || '').trim().split(/\s+/)[0] || 'hola'
          const linea = lineaDePlatica(ms)
          const pc = primerContacto(linea, nombre, 'Querétaro')
          const e = await enviarWA(String(cv.telefono), { plantilla: pc.plantilla, variables: pc.variables, linea })
          if (!e.ok) inf.errores.push(`${nom}: ${e.error}`)
          else await db.from('bot_conversaciones').update({
            mensajes: [...ms, { rol: 'bot', texto: pc.texto, sid: e.sid, reeng: true, at: new Date().toISOString(), desde: datosLinea(linea).from }],
            updated_at: new Date().toISOString(),
          }).eq('id', cv.id)
        }
      }
    }
  }

  // Las que ya pasaron con su asesor o se descartaron también se revisan (un
  // error del bot ahí lo tiene que saber el asesor para aclararlo).
  {
    const { data: otras } = await db.from('bot_conversaciones').select(SEL_CONV_CRM)
      .eq('simulacion', false).in('estado', ['asignado', 'no_interesa', 'sin_respuesta'])
      .gte('updated_at', new Date(ahora - 7 * 86400_000).toISOString()).limit(300)
    const ya = new Set(paraRevisar.map((c: any) => c.id))
    for (const cv of (otras ?? []) as any[]) {
      const ms = (cv.mensajes ?? []) as Msg[]
      if (!ya.has(cv.id) && respondioDeVerdad(ms) && ms.some(m => m.rol === 'bot' && !m.rev && !m.seg)) paraRevisar.push(cv)
    }
  }
  // 5) Revisión de calidad con IA (las más recientes primero, máx. 12 por vuelta).
  if (ejecutar && claudeDisponible()) {
    const lote = paraRevisar.sort((a, b) => String(b.mensajes?.at?.(-1)?.at ?? '').localeCompare(String(a.mensajes?.at?.(-1)?.at ?? ''))).slice(0, 12)
    for (let i = 0; i < lote.length; i += 4) {
      await Promise.all(lote.slice(i, i + 4).map(async (cv: any) => {
        const ms = (cv.mensajes ?? []) as Msg[]
        const desde = Math.max(0, ms.length - 16)
        // Las plantillas (saludo, recordatorios, retomar) son textos fijos aprobados
        // por Meta: no son respuestas del bot y no se califican.
        const esPlantilla = (m: Msg) => !!m.seg || !!m.reeng || SALUDO_RE.test(String(m.texto ?? ''))
        const trozo = (cv.bot_pausado ? 'NOTA: el bot está EN PAUSA (la plática la atiende un asesor); que el bot no conteste o no mande casas después de la pausa NO es error del bot.\n' : '') + ms.slice(desde).map(m => `${m.rol === 'cliente' ? 'CLIENTE' : m.rol === 'asesor' ? 'ASESOR' : esPlantilla(m) ? 'BOT (plantilla fija, no la califiques)' : `BOT${!m.rev ? ' [NUEVO]' : ''}`}: ${String(m.texto ?? '').slice(0, 700)}${m.props?.length ? ` (mandó fotos de ${m.props.length} casas, en este orden: ${m.props.map((c, i) => `${i + 1}) ${c}`).join(', ')})` : ''}`).join('\n')
        const perfil = JSON.stringify(cv.perfil ?? {}).slice(0, 600)
        // Los datos reales de las casas que se le mandaron (sin esto el revisor
        // no puede saber si el bot dijo bien precio, recámaras o zona).
        const cods = [...new Set(ms.slice(desde).flatMap(m => m.props ?? []))].slice(0, 15)
        const casas = (await datosDe(db, cods)).sort((a, b) => cods.indexOf(a.codigo) - cods.indexOf(b.codigo)).map(p => `- ${p.codigo}: ${p.titulo} · ${dinero(p.precio)}${p.recamaras ? ` · ${p.recamaras} recámaras` : ''}${p.banos ? ` · ${p.banos} baños` : ''}${p.m2 ? ` · ${p.m2} m²` : ''} · zona: ${p.zona ?? '¿?'}${p.extras ? `\n    Características: ${String(p.extras).slice(0, 300)}` : ''}`).join('\n')
        const { data: edos } = cods.length ? await db.from('propiedades').select('codigo, estado_mx').in('codigo', cods) : { data: [] }
        const fuera = ((edos ?? []) as { codigo: string; estado_mx: string | null }[]).filter(p => p.estado_mx && !esQro(p.estado_mx)).map(p => p.codigo)
        const r = await llamarClaude(modeloClaude(), SISTEMA_SUPERVISOR, `Perfil que lleva el bot: ${perfil}\n\nCASAS QUE SE LE MANDARON (datos reales del inventario):\n${casas || '(ninguna)'}\n\nPlática:\n${trozo}`, 700, 30_000)
        if (!r.ok || !r.texto) { inf.errores.push(`${cv.nombre}: revisión ${r.err ?? 'sin respuesta'}`); return }
        let probs: { tipo: string; detalle: string; grave: boolean }[] = []
        try { probs = (JSON.parse(r.texto.slice(r.texto.indexOf('{'), r.texto.lastIndexOf('}') + 1)).problemas ?? []).filter((p: any) => p?.tipo && p?.detalle) } catch { return }
        if (fuera.length) probs.unshift({ tipo: 'invento', detalle: `Le mandó casas fuera de Querétaro (${fuera.join(', ')}).`, grave: true })
        // "No hay opciones": se comprueba buscando de nuevo con su perfil (zona bien
        // escrita). Si sí hay casas que no se le mandaron, es un error grave.
        // (Si en el mismo mensaje ofrece otras —"en Candiles no, pero sí tenemos en
        // Schoenstatt"— no es un "no hay".)
        const dijoQueNo = ms.slice(desde).some(m => m.rol === 'bot' && !m.rev && !esPlantilla(m) && /no (tenemos|hay|encontr\w*|cuento con)\b[^.]{0,40}\b(casas?|opciones|propiedades)/i.test(String(m.texto ?? ''))
          && !/s[ií] tenemos|te (las )?(comparto|mando)|¿te las|aqu[ií] (tienes|te)/i.test(String(m.texto ?? '')))
        const pf0 = cv.perfil ?? {}
        if (dijoQueNo && pf0.zona && !/captaci/i.test(String(cv.campanias?.nombre ?? ''))) {
          const yaMandadas = new Set(ms.flatMap(m => m.props ?? []))
          const hay = (await buscarAvanzado(db, {
            // (buscarAvanzado ya deja pasar hasta 5 % arriba; antes se sumaba otro 5 %.)
            zonas: [corregirZonas(String(pf0.zona))], presupuesto_max: pf0.presupuesto ?? undefined, excluir_zonas: pf0.zona_no ?? undefined,
            recamaras_min: pf0.recamaras ?? undefined, banos_min: pf0.banos ?? undefined, tipo: pf0.tipo ?? undefined, limite: 4,
          })).filter(p => !yaMandadas.has(p.codigo))
            // Solo cuentan las que de verdad están en la zona que pidió (la búsqueda
            // también trae de respaldo las que la MENCIONAN en su descripción, p. ej.
            // una de Real Solare que dice "zona El Mirador–Real Solare").
            .filter(p => {
              const claves = normal(corregirZonas(String(pf0.zona))).split(/[^a-z0-9]+/).filter(w => w.length >= 4 && !['zona', 'queretaro', 'cerca', 'casa', 'casas'].includes(w))
              const donde = normal(String((p as any).zona ?? (p as any).ubicacion ?? ''))
              return !claves.length || claves.some(w => new RegExp(`\\b${w}\\b`).test(donde))
            })
          if (hay.length) probs.unshift({ tipo: 'respuesta_mala', detalle: `Dijo que no había opciones en ${corregirZonas(String(pf0.zona))}, pero sí hay: ${hay.slice(0, 3).map(p => `${p.codigo} (${dinero(p.precio)})`).join(', ')}.`, grave: true })
        }
        // Zona mal escrita en lo que se le dijo al cliente ("Sibatá").
        const malEscrita = ms.slice(desde).filter(m => m.rol === 'bot' && !m.rev && !esPlantilla(m)).map(m => String(m.texto ?? '')).find(t => corregirZonas(t) !== t)
        if (malEscrita) probs.push({ tipo: 'tono', detalle: `Escribió mal una zona: "${malEscrita.slice(0, 80)}…"`, grave: false })
        // Si ya la lleva un asesor, él se entera del error grave para aclararlo con el cliente.
        const gravesConv = probs.filter(p => p.grave)
        if (gravesConv.length && cv.asignado_a && (cv.bot_pausado || cv.estado === 'asignado')) await db.from('notificaciones').insert({
          user_id: cv.asignado_a, tipo: 'aviso_chatbot', cliente_id: cv.cliente_id ?? null,
          titulo: `⚠️ El bot se equivocó con ${cv.nombre ?? 'tu cliente'}`,
          mensaje: `${gravesConv.map(p => p.detalle).join(' ')} Aclárale tú.`.slice(0, 500),
          accion_url: `/(prospectador)/platica-bot?conv=${cv.id}`, leida: false, push_enviado: false,
        })
        inf.revisionIA.revisadas++
        if (probs.length) inf.revisionIA.conProblemas++
        for (const p of probs) inf.problemas.push({ conv: cv.id, nombre: String(cv.nombre ?? 'Cliente'), tipo: String(p.tipo), detalle: String(p.detalle).slice(0, 200), grave: p.grave === true })
        // Se marca en la plática (se relee para no pisar un mensaje que acabe de llegar).
        const nota = probs.length ? probs.map(p => `${p.grave ? '⚠️' : '•'} ${p.tipo}: ${p.detalle}`).join(' | ').slice(0, 400) : 'ok'
        const { data: fresca } = await db.from('bot_conversaciones').select('mensajes').eq('id', cv.id).maybeSingle()
        const revisados = new Set(ms.filter(m => m.rol === 'bot' && !m.rev && !m.seg).map(m => m.at))
        const nuevos = ((fresca?.mensajes ?? []) as Msg[]).map(m => m.rol === 'bot' && !m.rev && !m.seg && revisados.has(m.at) ? { ...m, rev: nota } : m)
        await db.from('bot_conversaciones').update({ mensajes: nuevos }).eq('id', cv.id)
      }))
    }
  }

  // DESCARTADOS (no le interesa / no contestó): van al CRM de Leads de su asesor
  // con un aviso de por qué se descartó, por si quiere intentarlo él. Una vez
  // por cliente (se reconoce por el aviso "✖ Descartado").
  const { data: desc } = await db.from('bot_conversaciones').select(SEL_CONV_CRM)
    .eq('simulacion', false).in('estado', ['no_interesa', 'sin_respuesta'])
    .gte('created_at', new Date(ahora - 30 * 86400_000).toISOString()).limit(100)
  let motivosIA = 0
  for (const cv of (desc ?? []) as any[]) {
    const nom = String(cv.nombre ?? 'Cliente')
    const destino: string | null = cv.asignado_a ?? cv.campanias?.bot_asesor_auto ?? cv.campanias?.asignado_a ?? null
    if (!destino) continue
    if (cv.cliente_id) {
      const { count } = await db.from('notificaciones').select('id', { count: 'exact', head: true })
        .eq('cliente_id', cv.cliente_id).like('titulo', '✖ Descartado%')
      if ((count ?? 0) > 0) continue
    }
    const ms = (cv.mensajes ?? []) as Msg[]
    const reales = ms.filter(esRespuestaReal)
    let motivo = ''
    if (cv.estado === 'sin_respuesta' || !reales.length) {
      motivo = `No contestó ninguno de los ${ms.filter(m => m.rol === 'bot').length} mensajes del bot.`
    } else if (motivosIA < 8) {
      motivosIA++
      const plat = ms.slice(-12).map(m => `${m.rol === 'cliente' ? 'Cliente' : 'Bot'}: ${String(m.texto ?? '').slice(0, 300)}`).join('\n')
      const r = await llamarClaude(modeloClaude(),
        'Lees la plática de WhatsApp entre un bot inmobiliario y un cliente que el bot descartó. Di en UNA frase corta (máx. 25 palabras), en español y en tercera persona, por qué se descartó según lo que dijo el cliente (por ejemplo: "Dijo que ya compró casa en otra zona"). Solo la frase, sin comillas.',
        plat, 120, 15000)
      motivo = r.ok ? String(r.texto ?? '').trim().replace(/^"|"$/g, '') : ''
    } else continue   // el resto en la siguiente vuelta
    if (!motivo) motivo = `Le dijo al bot: "${String(reales[reales.length - 1]?.texto ?? '').slice(0, 120)}"`
    inf.descartados.push(`${nom}: ${motivo}`)
    if (!ejecutar) continue
    let cid: string | null = cv.cliente_id ?? null
    if (!cid) {
      const { data, error } = await db.rpc('bot_asignar', { p_conv: cv.id, p_asesor: destino })
      if (error || !data) { inf.errores.push(`${nom}: ${error?.message ?? 'no se pudo crear su ficha'}`); continue }
      cid = String(data)
      await db.from('notificaciones').delete().eq('cliente_id', cid).eq('user_id', destino).like('titulo', '🤖%').gte('created_at', new Date(Date.now() - 120_000).toISOString())
    }
    const { data: cl } = await db.from('clientes').select('enviado_crm, es_lead_campania, responsable_id, notas').eq('id', cid).maybeSingle()
    const upd: Record<string, unknown> = {
      notas: [`✖ Descartado por el bot: ${motivo}`, String(cl?.notas ?? '').split('\n').filter(l => !l.startsWith('✖ Descartado por el bot:')).join('\n').trim()].filter(Boolean).join('\n'),
    }
    // Si ya lo pasó a su CRM normal, ahí se queda; si no, a su CRM de Leads.
    if (!cl?.enviado_crm) Object.assign(upd, { responsable_id: destino, es_lead_campania: true, en_bandeja_leads: false })
    await db.from('clientes').update(upd).eq('id', cid)
    await db.from('notificaciones').insert({
      user_id: destino, tipo: 'nuevo_cliente', cliente_id: cid,
      titulo: `✖ Descartado por el bot · ${nom}`,
      mensaje: `${motivo} Está en tu ${cl?.enviado_crm ? 'CRM' : 'CRM de Leads'} por si quieres intentarlo tú.`,
      accion_url: cl?.enviado_crm ? `/(prospectador)/detalle-cliente?id=${cid}` : '/(prospectador)/leads-campania', leida: false, push_enviado: false,
    })
    await db.from('bot_conversaciones').update({ cliente_id: cid, asignado_a: destino }).eq('id', cv.id)
    if (cv.lead_id) await db.from('leads_campania').update({ cliente_id: cid }).eq('id', cv.lead_id)
  }

  // Lo grave (y lo que necesita una persona) te llega en UNA notificación.
  const graves = inf.problemas.filter(p => p.grave)
  // Solo cuando hay errores graves NUEVOS (cada uno se revisa una vez), para no
  // repetir el aviso cada 15 min; lo demás va como dato extra.
  if (ejecutar && graves.length) {
    const renglones = [
      ...graves.slice(0, 6).map(p => `• ${p.nombre}: ${p.detalle}`),
      inf.sinPrimerMensaje.length ? `• ${inf.sinPrimerMensaje.length} sin primer mensaje del bot` : '',
      inf.recordatoriosAtrasados.length ? `• ${inf.recordatoriosAtrasados.length} con recordatorio atrasado` : '',
    ].filter(Boolean)
    await db.from('notificaciones').insert(AVISAR_SUPERVISION.map(u => ({
      user_id: u, tipo: 'aviso_chatbot',
      titulo: `🧐 Supervisor del bot: ${graves.length ? `${graves.length} error${graves.length === 1 ? '' : 'es'}` : 'revisar'}`,
      mensaje: renglones.join('\n').slice(0, 900),
      accion_url: graves.length === 1 ? `/(prospectador)/platica-bot?conv=${graves[0].conv}` : '/(admin)/bot-campanias', leida: false, push_enviado: false,
    })))
  }
  return inf
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    // Tarjeta PÚBLICA del asesor para la ficha/colección compartida "con mis datos"
    // (?asesor_publico=<id>): solo su nombre y su WhatsApp, que es lo que el cliente necesita.
    // El WhatsApp del bot (público: es al que escriben los clientes). Lo usa el
    // buscador público cuando el link no trae asesor.
    if (new URL(req.url).searchParams.get('whatsapp_publico')) {
      return json({ telefono: datosLinea(lineaActiva()).from.replace(/\D/g, '') || null })
    }
    const asesorPub = new URL(req.url).searchParams.get('asesor_publico')
    if (asesorPub) {
      if (!/^[0-9a-f-]{36}$/i.test(asesorPub)) return json({ asesor: null })
      const dbp = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
      const { data: pf } = await dbp.from('profiles').select('nombre, telefono, activo, avatar_url').eq('id', asesorPub).maybeSingle()
      const tel = String(pf?.telefono ?? '').replace(/\D/g, '').slice(-10)
      if (!pf || pf.activo === false || tel.length !== 10) return json({ asesor: null })
      // Con ?pagina=1 (página de enlaces) también lo que el asesor configuró.
      let pagina = null
      if (new URL(req.url).searchParams.get('pagina')) {
        const { data: pg } = await dbp.from('paginas_enlaces').select('titulo, bio, links, destacadas').eq('user_id', asesorPub).maybeSingle()
        if (pg) pagina = { titulo: pg.titulo, bio: pg.bio, destacadas: pg.destacadas ?? [],
          links: (Array.isArray(pg.links) ? pg.links : []).filter((l: any) => /^https:\/\//i.test(String(l?.url ?? ''))).slice(0, 10) }
      }
      return json({ asesor: { nombre: nombreParaCliente(pf.nombre), telefono: tel, avatar_url: (pf as any).avatar_url ?? null }, pagina })
    }
    // service_role = el servidor (pruebas / otras funciones). El gateway ya
    // verificó la firma del JWT, así que basta con leer su rol.
    const rolToken = (() => { try { return JSON.parse(atob((req.headers.get('Authorization') ?? '').split('.')[1] ?? '')).role } catch { return null } })()
    const quien = rolToken === 'service_role' ? { id: null, role: 'servidor', servidor: true } : await quienLlama(req)
    if (!quien || quien.role.startsWith('aliado')) return noAutorizado(cors)
    const staff = quien.servidor || ['admin', 'supervisor', 'gerente'].includes(quien.role)

    const body = await req.json().catch(() => ({}))
    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)

    // ── Lista de chats del bot que le tocan a quien pregunta ──
    // Staff: todos. Los demás: los que se les asignaron o los de SUS campañas.
    // ── ¿El bot ya contacta a estos teléfonos? (por número: los últimos 10
    // dígitos; +524421234567 = 4421234567). Sirve aunque el nombre sea otro o la
    // plática sea de otro asesor.
    if (Array.isArray(body.bot_por_telefono)) {
      const tels = [...new Set(body.bot_por_telefono.map((t: unknown) => tel10(String(t ?? ''))).filter((t: string) => t.length === 10))].slice(0, 600) as string[]
      const res: Record<string, { id: string; estado: string; pausado: boolean; asesor: string | null; respondio: boolean }> = {}
      for (let i = 0; i < tels.length; i += 40) {
        const trozo = tels.slice(i, i + 40)
        const { data } = await db.from('bot_conversaciones').select('id, telefono, estado, bot_pausado, asignado_a, mensajes, updated_at')
          .eq('simulacion', false).or(trozo.map(t => `telefono.ilike.%${t}`).join(',')).order('updated_at', { ascending: false })
        // deno-lint-ignore no-explicit-any
        for (const v of (data ?? []) as any[]) {
          const t = tel10(String(v.telefono ?? ''))
          if (!trozo.includes(t) || res[t] || !(v.mensajes?.length > 0)) continue
          res[t] = { id: v.id, estado: v.estado, pausado: !!v.bot_pausado, asesor: v.asignado_a ?? null, respondio: respondioDeVerdad(v.mensajes ?? []) }
        }
      }
      const ids = [...new Set(Object.values(res).map(x => x.asesor).filter(Boolean))] as string[]
      const { data: ps } = ids.length ? await db.from('profiles').select('id, nombre').in('id', ids) : { data: [] }
      const nom = new Map(((ps ?? []) as { id: string; nombre: string }[]).map(p => [p.id, String(p.nombre ?? '').replace(/^Asesor\s+/i, '')]))
      for (const k of Object.keys(res)) res[k].asesor = res[k].asesor ? nom.get(res[k].asesor!) ?? null : null
      return json({ bot: res })
    }

    if (body.listar) {
      let q = db.from('bot_conversaciones')
        .select('id, nombre, telefono, estado, motivo_listo, cita, perfil, mensajes, updated_at, simulacion, bot_pausado, campania_id, asignado_a, cliente_id, campanias(nombre)')
        .order('updated_at', { ascending: false }).limit(500)
      if (!staff) {
        const { data: mias } = await db.from('campanias').select('id').eq('asignado_a', quien.id)
        const ids = (mias ?? []).map((x: { id: string }) => x.id)
        q = ids.length ? q.or(`asignado_a.eq.${quien.id},campania_id.in.(${ids.join(',')})`) : q.eq('asignado_a', quien.id)
      }
      const { data, error } = await q
      if (error) return json({ error: error.message }, 400)
      // ¿Ya está en el CRM? Por teléfono: en el CRM normal o en la bandeja de
      // Leads de campaña, y si ya lo contactaron. Al asesor le importa el SUYO;
      // al staff, el de quien sea (con el nombre del dueño).
      // deno-lint-ignore no-explicit-any
      const filas = (data ?? []) as any[]
      const tels = [...new Set(filas.map(v => tel10(String(v.telefono ?? ''))).filter(t => t.length === 10))]
      // deno-lint-ignore no-explicit-any
      const clis: any[] = []
      for (let i = 0; i < tels.length; i += 40) {
        const trozo = tels.slice(i, i + 40)
        let qc = db.from('clientes').select('id, telefono, responsable_id, es_lead_campania, enviado_crm, primer_contacto_at, wa_count, call_count, estado')
          .is('eliminado_at', null).or(trozo.map(t => `telefono.ilike.%${t.slice(-8)}`).join(','))
        if (!staff) qc = qc.eq('responsable_id', quien.id)
        const { data: cs } = await qc.limit(400)
        clis.push(...(cs ?? []))
      }
      const resp = [...new Set(clis.map(c => c.responsable_id).filter(Boolean))]
      const { data: profs } = resp.length ? await db.from('profiles').select('id, nombre').in('id', resp) : { data: [] }
      const nomDe = new Map(((profs ?? []) as { id: string; nombre: string }[]).map(p => [p.id, String(p.nombre ?? '').replace(/^Asesor\s+/i, '')]))
      const crmDe = (tel: string) => {
        const t = tel10(tel)
        const mios = clis.filter(c => tel10(String(c.telefono ?? '')) === t)
        if (!mios.length) return null
        // Primero el del CRM normal, luego el de leads.
        const c = mios.find(x => !x.es_lead_campania || x.enviado_crm) ?? mios[0]
        const enCrm = !c.es_lead_campania || !!c.enviado_crm
        const contactado = !!c.primer_contacto_at || (c.wa_count ?? 0) > 0 || (c.call_count ?? 0) > 0
        return { donde: enCrm ? 'crm' : 'leads', contactado, mio: c.responsable_id === quien.id, de: nomDe.get(c.responsable_id) ?? null, cliente_id: c.id }
      }
      return json({ chats: filas.map((v: any) => {
        const ms = Array.isArray(v.mensajes) ? v.mensajes : []
        const u = ms[ms.length - 1]
        return { ...v, mensajes: undefined, campania: v.campanias?.nombre ?? null, campanias: undefined,
          total: ms.length, ultimo: u ? { rol: u.rol, texto: String(u.texto ?? '').slice(0, 160) } : null,
          sinLeer: u?.rol === 'cliente', respondio: respondioDeVerdad(ms), crm: crmDe(String(v.telefono ?? '')) }
      }) })
    }

    // ── Medidor de consumo de la IA, por mes ──
    // Cada respuesta del bot guarda los tokens que gastó (ia.entrada/salida).
    // Las respuestas de antes del medidor no los tienen: se cuentan con un
    // promedio y se marcan como estimadas.
    if (body.uso_ia) {
      if (!staff) return json({ error: 'Solo admin o supervisor.' }, 403)
      const hoy = hoyMx()
      const mes = typeof body.uso_ia === 'string' && /^\d{4}-\d{2}$/.test(body.uso_ia) ? body.uso_ia : iso(hoy).slice(0, 7)
      const [y, m] = mes.split('-').map(Number)
      const desde = new Date(Date.UTC(y, m - 1, 1)).toISOString()
      const { data, error } = await db.from('bot_conversaciones').select('id, simulacion, mensajes, updated_at, campanias(nombre)').gte('updated_at', desde).limit(5000)
      if (error) return json({ error: error.message }, 400)
      const PROM = { entrada: 4000, salida: 300 }
      const tot = { respuestas: 0, estimadas: 0, entrada: 0, salida: 0, pláticas: 0, reales: 0, costoUsd: 0 }
      const porCamp: Record<string, { respuestas: number; entrada: number; salida: number }> = {}
      const porModelo: Record<string, number> = {}
      const porDia: Record<string, { entrada: number; salida: number }> = {}
      // deno-lint-ignore no-explicit-any
      for (const cv of (data ?? []) as any[]) {
        const ms = (Array.isArray(cv.mensajes) ? cv.mensajes : []) as Msg[]
        let conto = false
        ms.forEach((mm, i) => {
          if (mm.rol !== 'bot' || i === 0) return     // el primero es la plantilla, no IA
          const fecha = mm.at ?? cv.updated_at
          if (String(fecha).slice(0, 7) !== mes) return
          const e = mm.ia?.entrada ?? PROM.entrada, sa = mm.ia?.salida ?? PROM.salida
          tot.respuestas++; tot.entrada += e; tot.salida += sa
          if (!mm.ia) tot.estimadas++
          const cn = cv.campanias?.nombre ?? 'Sin campaña'
          porCamp[cn] ??= { respuestas: 0, entrada: 0, salida: 0 }
          porCamp[cn].respuestas++; porCamp[cn].entrada += e; porCamp[cn].salida += sa
          const mo = mm.ia?.modelo ?? 'antes del medidor'
          // Costo real: Claude a su precio; los modelos gratuitos, $0.
          const precio = Object.entries(PRECIOS_CLAUDE).find(([k]) => mo.startsWith(k))?.[1]
          if (precio && mm.ia) tot.costoUsd += (mm.ia.entrada * precio[0] + mm.ia.salida * precio[1]) / 1e6
          porModelo[mo] = (porModelo[mo] ?? 0) + 1
          const d = String(fecha).slice(0, 10)
          porDia[d] ??= { entrada: 0, salida: 0 }
          porDia[d].entrada += e; porDia[d].salida += sa
          conto = true
        })
        if (conto) { tot.pláticas++; if (cv.simulacion === false) tot.reales++ }
      }
      // Cuántos días del mes van (para proyectar el mes completo).
      const diasMes = new Date(y, m, 0).getDate()
      const diasVan = mes === iso(hoy).slice(0, 7) ? hoy.getDate() : diasMes
      return json({ mes, diasMes, diasVan, total: tot, porCampania: porCamp, porModelo, porDia })
    }

    // ── Asignar a un asesor las pláticas del bot que no tienen (de una vez) ──
    // Igual que un lead nuevo de pool: si su asesor anterior ya lo contactó,
    // se queda con él; si no, el siguiente de la pool. La ficha queda en su CRM
    // "por perfilar" (se reutiliza la que ya exista sin contactar, para no
    // duplicar) y el bot sigue platicando si el cliente contesta.
    // ── Pasar al CRM del asesor (a mano, desde la plática o el embudo) ───────
    // El cliente aterriza en el CRM de Leads de su asesor asignado (o el que le
    // toque de la campaña), el bot se calla, al asesor le llega el aviso (popup
    // y WhatsApp) y al cliente el contacto de su asesor.
    if (Array.isArray(body.pasar_crm)) {
      const ids = (body.pasar_crm as unknown[]).map(String).slice(0, 100)
      const { data: cvs } = await db.from('bot_conversaciones').select(SEL_CONV_CRM).in('id', ids)
      const res = { ok: 0, ya: 0, errores: [] as string[], asesores: {} as Record<string, number> }
      // deno-lint-ignore no-explicit-any
      for (const cv of (cvs ?? []) as any[]) {
        if (!staff && cv.asignado_a !== quien.id) { res.errores.push(`${cv.nombre ?? 'Cliente'}: no es tuyo`); continue }
        const r = await pasarConvAlCrm(db, cv, 'te lo pasaron del bot', undefined, false, true)
        if (r.r === 'error') { res.errores.push(`${cv.nombre ?? 'Cliente'}: ${r.error}`); continue }
        if (r.r === 'ya') { res.ya++; continue }
        res.ok++
        res.asesores[r.destino!] = (res.asesores[r.destino!] ?? 0) + 1
      }
      const ids2 = Object.keys(res.asesores)
      const { data: ps } = ids2.length ? await db.from('profiles').select('id, nombre').in('id', ids2) : { data: [] }
      const nombres = ((ps ?? []) as { id: string; nombre: string }[]).map(p => `${String(p.nombre ?? '').replace(/^Asesor\s+/i, '')} (${res.asesores[p.id]})`)
      return json({ ...res, nombres })
    }

    if (body.asignar_pendientes === true) {
      if (!staff) return json({ error: 'Solo admin o supervisor.' }, 403)
      const { data: pend } = await db.from('bot_conversaciones')
        .select('id, nombre, telefono, perfil, lead_id, campania_id, campanias(nombre, bot_pool_id, bot_asesor_auto, asignado_a)')
        .eq('simulacion', false).is('asignado_a', null).in('estado', ['pendiente', 'conversando', 'listo']).limit(200)
      const res: { nombre: string; asesor: string | null; como: string }[] = []
      // deno-lint-ignore no-explicit-any
      for (const cv of (pend ?? []) as any[]) {
        const t = tel10(String(cv.telefono ?? ''))
        // deno-lint-ignore no-explicit-any
        let clis: any[] = []
        if (t.length === 10) {
          const { data } = await db.from('clientes').select('id, telefono, responsable_id, primer_contacto_at, wa_count, call_count, enviado_crm')
            .is('eliminado_at', null).ilike('telefono', `%${t.slice(-8)}`).limit(10)
          clis = ((data ?? []) as any[]).filter(c => tel10(String(c.telefono ?? '')) === t)
        }
        const contactado = clis.find(c => c.primer_contacto_at || (c.wa_count ?? 0) > 0 || (c.call_count ?? 0) > 0)
        let asesor: string | null = contactado?.responsable_id ?? null
        let como = 'ya era su cliente'
        if (!asesor) {
          asesor = cv.campanias?.bot_asesor_auto ?? (cv.campanias?.bot_pool_id ? await siguienteDePool(db, cv.campanias.bot_pool_id) : null) ?? cv.campanias?.asignado_a ?? null
          como = cv.campanias?.bot_pool_id ? 'pool' : 'dueño de la campaña'
        }
        if (!asesor) { res.push({ nombre: cv.nombre, asesor: null, como: 'sin asesor posible' }); continue }
        const ahora = new Date().toISOString()
        const pf = cv.perfil ?? {}
        let cid: string | null = contactado?.id ?? null
        if (!cid) {
          // Ficha sin contactar que ya existía (p. ej. en la bandeja de Martin): se reusa.
          const libre = clis[0]
          if (libre) {
            await db.from('clientes').update({ responsable_id: asesor, es_lead_campania: true, enviado_crm: false, enviado_crm_at: null }).eq('id', libre.id)
            cid = libre.id
          } else {
            const { data: nuevo } = await db.from('clientes').insert({
              nombre: String(pf.nombre || cv.nombre || 'Lead de campaña'), telefono: cv.telefono, fuente_lead: 'campana_fb', estado: 'por_perfilar',
              responsable_id: asesor, es_lead_campania: true, enviado_crm: false,
              zona_busqueda: pf.zona ?? null, presupuesto: pf.presupuesto ? String(pf.presupuesto) : null,
            }).select('id').single()
            cid = nuevo?.id ?? null
          }
        }
        await db.from('bot_conversaciones').update({ asignado_a: asesor, asignado_at: ahora, cliente_id: cid }).eq('id', cv.id)
        if (cv.lead_id && cid) await db.from('leads_campania').update({ cliente_id: cid }).eq('id', cv.lead_id)
        if (cid && !contactado) await alCrmDeLeads(db, cid, asesor, 'el bot ya le escribe',
          `${cv.nombre ?? 'Lead'} — ${cv.campanias?.nombre ?? 'campaña'}. Revisa cómo va la plática y entra cuando quieras.`)
        const { data: pa } = await db.from('profiles').select('nombre').eq('id', asesor).maybeSingle()
        res.push({ nombre: cv.nombre, asesor: pa?.nombre ?? asesor, como })
      }
      return json({ asignados: res.filter(x => x.asesor).length, detalle: res })
    }

    // ── Bandeja → bot: leads de campañas con pool que llegaron desde una fecha
    // y que nadie contactó (ni WhatsApp, ni llamada, ni nota de contacto) y que
    // no platican ya con el bot. Se reparten en la pool, quedan "por perfilar"
    // en el CRM del asesor y el bot les escribe (plantilla aprobada).
    if (body.bandeja_al_bot && typeof body.bandeja_al_bot === 'object') {
      if (!staff) return json({ error: 'Solo admin o supervisor.' }, 403)
      const desde = String(body.bandeja_al_bot.desde ?? '2026-12-24')
      const ejecutarYa = body.bandeja_al_bot.ejecutar === true
      const { data: camps } = await db.from('campanias').select('id, nombre, bot_pool_id').not('bot_pool_id', 'is', null)
      const campIds = ((camps ?? []) as any[]).filter(c => !/captaci/i.test(c.nombre)).map(c => c.id)
      const { data: leads } = await db.from('leads_campania').select('id, nombre, telefono, campania_id, cliente_id, created_at')
        .in('campania_id', campIds).gte('created_at', desde).order('created_at').limit(500)
      const res: { nombre: string; que: string; asesor?: string; error?: string }[] = []
      const vistos = new Set<string>()
      // deno-lint-ignore no-explicit-any
      for (const l of (leads ?? []) as any[]) {
        const t = tel10(String(l.telefono ?? ''))
        if (t.length !== 10) { res.push({ nombre: l.nombre, que: 'sin teléfono' }); continue }
        if (vistos.has(t)) continue
        vistos.add(t)
        // ¿Ya platica con el bot (por cualquier lado)?
        const { data: otras } = await db.from('bot_conversaciones').select('id, telefono, mensajes').eq('simulacion', false).ilike('telefono', `%${t}`).limit(5)
        if (((otras ?? []) as any[]).some(o => tel10(String(o.telefono ?? '')) === t && (o.mensajes?.length ?? 0) > 0)) { res.push({ nombre: l.nombre, que: 'ya platica con el bot' }); continue }
        // ¿Alguien ya lo contactó? (cualquier ficha con ese teléfono)
        const { data: fichas } = await db.from('clientes').select('id, telefono, responsable_id, primer_contacto_at, wa_count, call_count, eliminado_at').ilike('telefono', `%${t.slice(-8)}`).limit(10)
        const mias = ((fichas ?? []) as any[]).filter(c => tel10(String(c.telefono ?? '')) === t && !c.eliminado_at)
        let contactado = mias.some(c => c.primer_contacto_at || (c.wa_count ?? 0) > 0 || (c.call_count ?? 0) > 0)
        if (!contactado && mias.length) {
          const { count } = await db.from('interacciones').select('id', { count: 'exact', head: true }).in('cliente_id', mias.map(c => c.id)).in('tipo', ['mensaje', 'llamada', 'visita'])
          contactado = (count ?? 0) > 0
        }
        if (contactado) { res.push({ nombre: l.nombre, que: 'ya lo contactaron (se queda con su asesor)' }); continue }
        const camp = ((camps ?? []) as any[]).find(c => c.id === l.campania_id)
        const asesor = await siguienteDePool(db, camp.bot_pool_id)
        const { data: pa } = asesor ? await db.from('profiles').select('nombre').eq('id', asesor).maybeSingle() : { data: null }
        const reg = { nombre: l.nombre, que: 'al bot', asesor: pa?.nombre ?? undefined } as { nombre: string; que: string; asesor?: string; error?: string }
        if (ejecutarYa && asesor) {
          const ahora = new Date().toISOString()
          // Su ficha (la que ya tenga sin contactar, o una nueva) pasa al asesor de la pool, "por perfilar".
          let cid: string | null = l.cliente_id ?? mias[0]?.id ?? null
          if (cid) await db.from('clientes').update({ responsable_id: asesor, es_lead_campania: true, enviado_crm: true, enviado_crm_at: ahora, estado: 'por_perfilar' }).eq('id', cid)
          else {
            const { data: nuevo } = await db.from('clientes').insert({ nombre: l.nombre || 'Lead Facebook', telefono: l.telefono, fuente_lead: 'campana_fb', estado: 'por_perfilar', responsable_id: asesor, es_lead_campania: true, enviado_crm: true, enviado_crm_at: ahora }).select('id').single()
            cid = nuevo?.id ?? null
          }
          if (cid) await db.from('leads_campania').update({ cliente_id: cid, estado: 'en_crm' }).eq('id', l.id)
          const { data: cvN } = await db.from('bot_conversaciones').upsert({
            lead_id: l.id, campania_id: l.campania_id, nombre: l.nombre || 'Lead Facebook', telefono: l.telefono,
            cliente_id: cid, asignado_a: asesor, asignado_at: ahora, estado: 'pendiente', simulacion: false, mensajes: [],
          }, { onConflict: 'lead_id' }).select('id').single()
          if (cvN) {
            const yo = `${Deno.env.get('SUPABASE_URL')}/functions/v1/bot-campania`
            const r0 = await fetch(yo, { method: 'POST', headers: { Authorization: `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')}`, 'Content-Type': 'application/json' },
              body: JSON.stringify({ conversacion_id: cvN.id, inicio: true, real: true }) }).then(x => x.json()).catch(e => ({ error: String(e) }))
            if (r0?.error) reg.error = r0.error
          }
          await db.from('notificaciones').insert({
            user_id: asesor, tipo: 'nuevo_cliente', cliente_id: cid, titulo: '📢 Nuevo lead de campaña (el bot ya le escribe)',
            mensaje: `${l.nombre ?? 'Lead'} · ${l.telefono ?? ''} — ${camp.nombre}. Puedes ver cómo va la plática y entrar cuando quieras.`,
            accion_url: cid ? `/(prospectador)/detalle-cliente?id=${cid}` : null, leida: false, push_enviado: false,
          })
        }
        res.push(reg)
      }
      const cuenta: Record<string, number> = {}
      for (const x of res) { const k = x.que === 'al bot' ? `al bot → ${x.asesor ?? '?'}` : x.que; cuenta[k] = (cuenta[k] ?? 0) + 1 }
      return json({ ejecutado: ejecutarYa, desde, cuenta, errores: res.filter(x => x.error).map(x => `${x.nombre}: ${x.error}`) })
    }

    // ── Reactivar a los clientes que el bot dejó colgados ──
    // A cada uno: opciones reales de su zona que no haya visto (con fotos si
    // escribió en las últimas 24 h; si no, la plantilla aprobada "tenemos
    // opciones en tu zona" y las fotos van cuando conteste). Sin opciones: se
    // pasa con su asesor (mensaje + contacto si se puede; si no, alerta al
    // asesor para que le llame). ejecutar:false = solo dice qué haría.
    if (body.reactivar && typeof body.reactivar === 'object') {
      if (!staff) return json({ error: 'Solo admin o supervisor.' }, 403)
      const ejecutarYa = body.reactivar.ejecutar === true
      const excluirTels = new Set<string>((body.reactivar.excluir_tels ?? []).map((t: string) => tel10(t)))
      const soloTels = new Set<string>((body.reactivar.solo_tels ?? []).map((t: string) => tel10(t)))
      const { data: cvs } = await db.from('bot_conversaciones')
        .select('id, nombre, telefono, perfil, mensajes, estado, cita, bot_pausado, asignado_a, asignado_at, cliente_id, campanias(nombre)')
        .eq('simulacion', false).in('estado', ['conversando', 'listo', 'asignado', 'pendiente']).limit(300)
      const plan: { nombre: string; que: string; detalle?: string; enviado?: boolean; error?: string }[] = []
      const ahoraMs = Date.now()
      const vistos = new Set<string>()   // un solo mensaje por teléfono (hay pláticas duplicadas)
      // deno-lint-ignore no-explicit-any
      for (const cv of (cvs ?? []) as any[]) {
        const ms = (cv.mensajes ?? []) as Msg[]
        const t = tel10(String(cv.telefono ?? ''))
        if (soloTels.size && !soloTels.has(t)) continue
        if (excluirTels.has(t)) { plan.push({ nombre: cv.nombre, que: 'excluido' }); continue }
        if (vistos.has(t)) { plan.push({ nombre: cv.nombre, que: 'duplicado (ya se cuenta su otra plática)' }); continue }
        if (cv.cita || cv.bot_pausado || /captaci/i.test(String(cv.campanias?.nombre ?? ''))) continue
        const ultimo = Date.parse(ms[ms.length - 1]?.at ?? '') || 0
        if (ahoraMs - ultimo < 3 * 3600_000) { plan.push({ nombre: cv.nombre, que: 'activo ahora (no se toca)' }); continue }
        if (!respondioDeVerdad(ms)) continue   // nunca contestó: eso lo cubren los seguimientos
        // ¿Su asesor ya lo está atendiendo? Entonces no se le estorba.
        if (cv.cliente_id && cv.asignado_at) {
          const { count } = await db.from('interacciones').select('id', { count: 'exact', head: true })
            .eq('cliente_id', cv.cliente_id).in('tipo', ['mensaje', 'llamada', 'visita']).gte('created_at', cv.asignado_at)
          if ((count ?? 0) > 0) { plan.push({ nombre: cv.nombre, que: 'su asesor ya lo atiende' }); continue }
        }
        const ultCliente = Math.max(0, ...ms.filter(m => m.rol === 'cliente').map(m => Date.parse(m.at ?? '') || 0))
        const dentro24 = ahoraMs - ultCliente < 23.5 * 3600_000
        // Perfiles viejos guardaron el MÍNIMO del rango ("$2M a $2,4M" → 2M): se
        // vuelve a leer el formulario que pegó el cliente para sacar el rango bien.
        // El formulario MÁS RECIENTE (hay quien lo manda dos veces con otro presupuesto).
        const formV = [...ms].reverse().filter(m => m.rol === 'cliente').map(m => leerFormulario(m.texto ?? '')).find(Boolean) ?? null
        const pf = { ...(cv.perfil ?? {}), ...(formV ? Object.fromEntries(Object.entries(formV).filter(([k, v]) => v != null && k !== 'nombre')) : {}) } as Perfil
        vistos.add(t)
        const enviadasCv = [...new Set(ms.flatMap(m => m.props ?? []))]
        const opciones = pf.zona ? await buscarAvanzado(db, {
          zonas: [String(pf.zona)], presupuesto_max: pf.presupuesto ?? undefined, presupuesto_min: pf.presupuesto_min ?? undefined,
          recamaras_min: pf.recamaras ?? undefined, banos_min: pf.banos ?? undefined, tipo: pf.tipo ?? undefined, excluir_codigos: enviadasCv, limite: 3,
        }) : []
        const nom = String(pf.nombre || cv.nombre || '').trim().split(/\s+/)[0] || 'hola'
        const zonaTxt = pf.zona ? (resolverZona(String(pf.zona)).etiqueta || String(pf.zona)).replace(/\s*\(.*\)\s*$/, '') : 'Querétaro'
        const linea = lineaDePlatica(ms)
        const reg: { nombre: string; que: string; detalle?: string; enviado?: boolean; error?: string } = { nombre: cv.nombre, que: '' }
        if (opciones.length && dentro24) {
          reg.que = 'opciones con fotos'; reg.detalle = opciones.map(o => `${o.codigo} ${dinero(o.precio)}`).join(', ')
          if (ejecutarYa) {
            const texto = `Hola ${nom} 😊 Te comparto opciones que sí tenemos en ${zonaTxt} dentro de lo que buscas 👇 Si alguna te interesa, me dices y te la agendo.`
            const e1 = await enviarWA(String(cv.telefono), { texto, linea })
            const fotos: { sid: string; codigo: string }[] = []
            for (const pr of opciones) {
              // Sin foto que WhatsApp acepte (webp): van sus datos y su liga de todos modos.
              const pie = pieFoto(pr)
              const e2 = await enviarWA(String(cv.telefono), { texto: pie, media: await fotoWA(db, pr), linea })
              if (e2.ok && e2.sid) fotos.push({ sid: e2.sid, codigo: pr.codigo })
            }
            reg.enviado = e1.ok; if (!e1.ok) reg.error = e1.error
            if (e1.ok) await db.from('bot_conversaciones').update({
              mensajes: [...ms, { rol: 'bot', texto, props: opciones.map(o => o.codigo), fotos, at: new Date().toISOString(), desde: datosLinea(linea).from }],
              estado: 'conversando', perfil: pf, updated_at: new Date().toISOString(),
            }).eq('id', cv.id)
          }
        } else if (opciones.length) {
          reg.que = 'plantilla (más de 24 h) — las fotos van cuando conteste'; reg.detalle = opciones.map(o => `${o.codigo} ${dinero(o.precio)}`).join(', ')
          if (ejecutarYa) {
            const pc = primerContacto(linea, nom, zonaTxt.slice(0, 60))
            const e = await enviarWA(String(cv.telefono), { plantilla: pc.plantilla, variables: pc.variables, linea })
            reg.enviado = e.ok; if (!e.ok) reg.error = e.error
            if (e.ok) await db.from('bot_conversaciones').update({
              mensajes: [...ms, { rol: 'bot', texto: pc.texto, sid: e.sid, at: new Date().toISOString(), desde: datosLinea(linea).from }],
              estado: 'conversando', perfil: pf, updated_at: new Date().toISOString(),
            }).eq('id', cv.id)
          }
        } else {
          reg.que = dentro24 ? 'sin opciones → pasa con su asesor (mensaje + contacto)' : 'sin opciones → alerta al asesor para que le llame'
          if (ejecutarYa && cv.asignado_a) {
            if (dentro24) {
              const { data: pa } = await db.from('profiles').select('nombre, telefono').eq('id', cv.asignado_a).maybeSingle()
              const okTel = String(pa?.telefono ?? '').replace(/\D/g, '').slice(-10).length === 10
              const quienN = okTel && pa?.nombre ? `mi compañero ${nombreParaCliente(pa.nombre).split(' ')[0]}` : 'uno de mis compañeros asesores'
              const texto = `Hola ${nom} 😊 Revisamos y por ahora no tenemos una opción que encaje exacto con lo que buscas en ${zonaTxt}. Te va a contactar ${quienN} para buscarte más opciones personalmente.`
              const e = await enviarWA(String(cv.telefono), { texto, linea })
              reg.enviado = e.ok; if (!e.ok) reg.error = e.error
              if (e.ok) {
                await db.from('bot_conversaciones').update({ mensajes: [...ms, { rol: 'bot', texto, at: new Date().toISOString(), desde: datosLinea(linea).from }], updated_at: new Date().toISOString() }).eq('id', cv.id)
                await mandarContactoAsesor(db, cv.id, cv.asignado_a, String(cv.telefono), linea)
              }
            }
            await db.from('notificaciones').insert({
              user_id: cv.asignado_a, tipo: 'lead_caliente', cliente_id: cv.cliente_id ?? null,
              titulo: `🚨 Requiere atención · ${cv.nombre ?? 'Cliente'}`,
              mensaje: `${cv.nombre ?? 'Un cliente'}: no tenemos opciones en ${zonaTxt} con lo que busca. ${dentro24 ? 'El bot le dijo que lo vas a contactar.' : 'Márcale para ofrecerle alternativas.'}`,
              accion_url: `/(prospectador)/platica-bot?conv=${cv.id}`, leida: false, push_enviado: false,
            })
            reg.enviado = reg.enviado ?? true
          }
        }
        plan.push(reg)
      }
      const cuenta: Record<string, number> = {}
      for (const x of plan) cuenta[x.que] = (cuenta[x.que] ?? 0) + 1
      return json({ ejecutado: ejecutarYa, cuenta, plan })
    }

    // ── Volver a avisar por WhatsApp al asesor de una plática (admin/supervisor) ──
    if (body.reavisar_asesor && typeof body.reavisar_asesor === 'object') {
      if (!staff) return json({ error: 'Solo admin o supervisor.' }, 403)
      const ra = body.reavisar_asesor as { conversacion_id?: string; porque?: string }
      const { data: cv } = await db.from('bot_conversaciones').select('id, nombre, telefono, perfil, cita, mensajes, asignado_a, simulacion, campanias(nombre)').eq('id', String(ra.conversacion_id ?? '')).maybeSingle()
      if (!cv || cv.simulacion !== false || !cv.asignado_a) return json({ error: 'plática sin asesor' }, 404)
      await avisarAsesorWA(db, cv.asignado_a, cv as any, cv.cita?.texto ?? null, String(ra.porque ?? 'perfilado'))
      return json({ ok: true })
    }

    // ── Mandar casas a mano a una plática (admin/supervisor) ──
    // Para reponer fotos que el bot prometió y no salieron: texto → una foto por
    // casa (mismo pie que el bot) → pregunta. Queda guardado en la plática.
    if (body.mandar_casas && typeof body.mandar_casas === 'object') {
      if (!staff) return json({ error: 'Solo admin o supervisor.' }, 403)
      const mc = body.mandar_casas as { conversacion_id?: string; codigos?: string[]; texto?: string; pregunta?: string }
      const { data: cv } = await db.from('bot_conversaciones').select('id, telefono, mensajes, simulacion').eq('id', String(mc.conversacion_id ?? '')).maybeSingle()
      if (!cv || cv.simulacion !== false) return json({ error: 'plática no encontrada' }, 404)
      const cods = (Array.isArray(mc.codigos) ? mc.codigos : []).map(String).slice(0, 5)
      const casas = (await datosDe(db, cods, true)).sort((a, b) => cods.indexOf(a.codigo) - cods.indexOf(b.codigo))
      if (!casas.length) return json({ error: 'sin casas' }, 400)
      const ms = (cv.mensajes ?? []) as Msg[]
      const linea = lineaDePlatica(ms)
      const desde = datosLinea(linea).from
      const tel = String(cv.telefono)
      const nuevos: Msg[] = []
      if (mc.texto) {
        const e = await enviarWA(tel, { texto: String(mc.texto), linea })
        if (!e.ok) return json({ error: e.error }, 502)
      }
      const fotos: { sid: string; codigo: string }[] = []
      for (const pr of casas) {
        const e2 = await enviarWA(tel, { texto: pieFoto(pr), media: await fotoWA(db, pr), linea })
        if (e2.ok && e2.sid) fotos.push({ sid: e2.sid, codigo: pr.codigo })
      }
      nuevos.push({ rol: 'bot', texto: String(mc.texto ?? ''), at: new Date().toISOString(), desde, props: casas.map(c => c.codigo), fotos, rev: 'ok' } as Msg)
      if (mc.pregunta) {
        await new Promise(r => setTimeout(r, 3000))
        const e3 = await enviarWA(tel, { texto: String(mc.pregunta), linea })
        if (e3.ok) nuevos.push({ rol: 'bot', texto: String(mc.pregunta), at: new Date().toISOString(), desde, rev: 'ok', ...(e3.sid ? { sid: e3.sid } : {}) } as Msg)
      }
      const { data: fresca } = await db.from('bot_conversaciones').select('mensajes').eq('id', cv.id).maybeSingle()
      await db.from('bot_conversaciones').update({ mensajes: [...((fresca?.mensajes ?? ms) as Msg[]), ...nuevos], updated_at: new Date().toISOString() }).eq('id', cv.id)
      return json({ ok: true, fotos: fotos.length, casas: casas.map(c => c.codigo) })
    }

    // ── Probar la búsqueda avanzada (solo servidor / pruebas) ──
    if (body.probar_busqueda && typeof body.probar_busqueda === 'object') {
      if (!quien.servidor) return json({ error: 'Solo el servidor.' }, 403)
      if (body.probar_busqueda.diag) {
        const out: Record<string, unknown> = {}
        for (const [n, u, h] of [
          ['nominatim', 'https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=mx&q=Estadio%20Corregidora%2C%20Quer%C3%A9taro', { 'User-Agent': 'ValeraApp-bot/1.0' }],
          ['photon', 'https://photon.komoot.io/api/?limit=1&q=Estadio%20Corregidora%2C%20Quer%C3%A9taro', {}],
        ] as [string, string, Record<string, string>][]) {
          try { const r = await fetch(u, { headers: h }); out[n] = { status: r.status, cuerpo: (await r.text()).slice(0, 200) } } catch (e) { out[n] = String(e) }
        }
        return json(out)
      }
      const pb = body.probar_busqueda as Filtros
      return json({ lugar: pb.cerca_de ? await ubicarLugar(pb.cerca_de) : null, resultados: await buscarAvanzado(db, pb) })
    }

    // ── El asesor pasó al cliente a su CRM ("A mis clientes"): el bot se calla
    // para ese teléfono hasta que se lo devuelvan.
    if (typeof body.pausar_cliente === 'string') {
      const { data: cli } = await db.from('clientes').select('id, telefono, responsable_id').eq('id', body.pausar_cliente).maybeSingle()
      if (!cli) return json({ error: 'No existe ese cliente.' }, 404)
      if (!staff && cli.responsable_id !== quien.id) return json({ error: 'Ese cliente no es tuyo.' }, 403)
      const t = tel10(String(cli.telefono ?? ''))
      const { data: cvs } = t.length === 10 ? await db.from('bot_conversaciones').select('id, telefono').eq('simulacion', false).ilike('telefono', `%${t}`) : { data: [] }
      const ids = ((cvs ?? []) as { id: string; telefono: string }[]).filter(c => tel10(c.telefono) === t).map(c => c.id)
      if (ids.length) await db.from('bot_conversaciones').update({ bot_pausado: true, pausado_por: quien.id ?? cli.responsable_id, pausado_at: new Date().toISOString() }).in('id', ids)
      return json({ ok: true, pausadas: ids.length })
    }

    // ── Seguimientos automáticos (los corre el sync cada 15 min) ──
    if (body.seguimientos === true) {
      if (!quien.servidor) return json({ error: 'Solo el servidor.' }, 403)
      return json(await correrSeguimientos(db))
    }

    // ── Supervisor del bot (el sync lo corre cada 15 min; el staff puede ver
    // qué haría con {supervisor:{ejecutar:false}}) ──
    if (body.supervisor) {
      const ejecutarSup = body.supervisor === true || body.supervisor?.ejecutar === true
      if (ejecutarSup ? !quien.servidor : !staff) return json({ error: 'No autorizado.' }, 403)
      return json(await correrSupervisor(db, ejecutarSup))
    }

    // ── Retomar con el bot: la plática vuelve al bot (sin asesor) y se le
    // escribe con la plantilla aprobada (sirve aunque pasaron más de 24 h).
    // Conserva la plática anterior para que el bot tenga el contexto.
    if (typeof body.retomar === 'string') {
      if (!staff) return json({ error: 'Solo admin o supervisor.' }, 403)
      const { data: cv } = await db.from('bot_conversaciones').select('id, nombre, telefono, perfil, mensajes').eq('id', body.retomar).maybeSingle()
      if (!cv?.telefono) return json({ error: 'No existe esa conversación.' }, 404)
      const zona = typeof body.zona === 'string' && body.zona.trim() ? body.zona.trim() : 'Querétaro'
      // El nombre que dio en el formulario, no el de su perfil de WhatsApp ("M de Lujo").
      const nom = String((cv.perfil as any)?.nombre || cv.nombre || '').trim().split(/\s+/)[0] || 'hola'
      const lin = lineaActiva()
      const pc = primerContacto(lin, nom, zona)
      const env = await enviarWA(String(cv.telefono), { plantilla: pc.plantilla, variables: pc.variables, linea: lin })
      if (!env.ok) return json({ error: `No se pudo mandar el WhatsApp: ${env.error}` }, 502)
      const perfilN = { ...(cv.perfil ?? {}) } as Record<string, unknown>
      if (typeof body.zona === 'string') perfilN.zona = zona
      await db.from('bot_conversaciones').update({
        mensajes: [...((cv.mensajes ?? []) as Msg[]), { rol: 'bot', texto: pc.texto, sid: env.sid, at: new Date().toISOString(), desde: datosLinea(lin).from }],
        perfil: perfilN, estado: 'conversando', asignado_a: null, asignado_at: null, cliente_id: null,
        bot_pausado: false, simulacion: false, updated_at: new Date().toISOString(),
      }).eq('id', cv.id)
      return json({ ok: true, texto: pc.texto, linea: lin })
    }

    // ── Repartir leads listos en una pool (al elegir la pool en la pantalla) ──
    if (body.asignar_pool && typeof body.asignar_pool.pool === 'string' && Array.isArray(body.asignar_pool.ids)) {
      if (!staff) return json({ error: 'Solo admin o supervisor asignan.' }, 403)
      let ok = 0; const errores: string[] = []
      for (const id of body.asignar_pool.ids.map(String).slice(0, 100)) {
        const asesor = await siguienteDePool(db, body.asignar_pool.pool)
        if (!asesor) { errores.push('La pool no tiene asesores'); break }
        const { error } = await db.rpc('bot_asignar', { p_conv: id, p_asesor: asesor })
        if (error) { errores.push(error.message); continue }
        ok++
        const { data: cv } = await db.from('bot_conversaciones').select('nombre, telefono, perfil, cita, mensajes, campanias(nombre)').eq('id', id).maybeSingle()
        // deno-lint-ignore no-explicit-any
        if (cv) await avisarAsesorWA(db, asesor, cv as any, null, 'te tocó por turno de la pool (se asignó desde el embudo del bot)')
      }
      return json({ ok, errores })
    }

    // ── Asignar leads listos a un asesor (le llegan a su CRM + WhatsApp) ──
    if (body.asignar && typeof body.asignar.asesor === 'string' && Array.isArray(body.asignar.ids)) {
      if (!staff) return json({ error: 'Solo admin o supervisor asignan.' }, 403)
      let ok = 0; const errores: string[] = []
      for (const id of body.asignar.ids.map(String).slice(0, 100)) {
        const { error } = await db.rpc('bot_asignar', { p_conv: id, p_asesor: body.asignar.asesor })
        if (error) { errores.push(error.message); continue }
        ok++
        const { data: cv } = await db.from('bot_conversaciones').select('nombre, telefono, perfil, cita, mensajes, campanias(nombre)').eq('id', id).maybeSingle()
        // deno-lint-ignore no-explicit-any
        if (cv) await avisarAsesorWA(db, body.asignar.asesor, cv as any, null, 'te lo asignaron desde el embudo del bot')
      }
      return json({ ok, errores })
    }

    // ── Que el bot contacte a estos clientes (leads de campaña del CRM) ──
    // Uno o muchos ("toda la pantalla"). Cada uno ya es cliente de su asesor:
    // la plática se liga a ese cliente y, cuando el bot lo deja listo, se le
    // actualiza la ficha y se le avisa al asesor (no se crea otro cliente).
    // contactar_leads: lo mismo pero por id del lead de la campaña (desde la
    // pantalla del bot, donde se ven todos los leads de cada campaña).
    if (Array.isArray(body.contactar_clientes) || Array.isArray(body.contactar_leads)) {
      // Staff: cualquiera. Los demás: solo SUS leads de campaña (cliente suyo o
      // lead de una campaña asignada a él).
      const { data: misCamps } = staff ? { data: [] } : await db.from('campanias').select('id').eq('asignado_a', quien.id)
      const campsMias = new Set(((misCamps ?? []) as { id: string }[]).map(x => x.id))
      const res = { enviados: 0, yaContactados: 0, sinCampania: 0, errores: [] as string[] }
      type Item = { lead_id: string; campania_id: string; nombre: string; telefono: string; cliente_id: string | null; asesor: string | null }
      const items: Item[] = []
      if (Array.isArray(body.contactar_clientes)) {
        const ids = body.contactar_clientes.map(String).slice(0, 30)
        const { data: clis } = await db.from('clientes').select('id, nombre, telefono, responsable_id').in('id', ids).is('eliminado_at', null)
        for (const cl of clis ?? []) {
          const { data: lc } = await db.from('leads_campania').select('id, campania_id').eq('cliente_id', cl.id)
            .order('created_at', { ascending: false }).limit(1).maybeSingle()
          if (!lc) { res.sinCampania++; continue }
          if (!staff && cl.responsable_id !== quien.id && !campsMias.has(lc.campania_id)) { res.errores.push(`${cl.nombre}: no es tu lead`); continue }
          items.push({ lead_id: lc.id, campania_id: lc.campania_id, nombre: cl.nombre, telefono: cl.telefono, cliente_id: cl.id, asesor: cl.responsable_id })
        }
      } else {
        const ids = body.contactar_leads.map(String).slice(0, 30)
        const { data: lcs } = await db.from('leads_campania').select('id, campania_id, nombre, telefono, cliente_id').in('id', ids)
        const cids = (lcs ?? []).map(l => l.cliente_id).filter(Boolean)
        const { data: clis } = cids.length
          ? await db.from('clientes').select('id, nombre, telefono, responsable_id').in('id', cids).is('eliminado_at', null)
          : { data: [] as { id: string; nombre: string; telefono: string; responsable_id: string | null }[] }
        const porId = new Map((clis ?? []).map(c => [c.id, c]))
        for (const l of lcs ?? []) {
          const cl = l.cliente_id ? porId.get(l.cliente_id) : undefined
          if (!staff && cl?.responsable_id !== quien.id && !campsMias.has(l.campania_id)) { res.errores.push(`${l.nombre ?? 'Lead'}: no es tu lead`); continue }
          const tel = cl?.telefono || l.telefono
          if (!tel) { res.errores.push(`${l.nombre ?? 'Lead'}: sin teléfono`); continue }
          items.push({ lead_id: l.id, campania_id: l.campania_id, nombre: cl?.nombre || l.nombre || 'Cliente', telefono: tel,
            cliente_id: cl?.id ?? null, asesor: cl?.responsable_id ?? null })
        }
      }
      const convIds: { id: string; nombre: string }[] = []
      for (const it of items) {
        const { data: ex } = await db.from('bot_conversaciones').select('id, simulacion, mensajes').eq('lead_id', it.lead_id).maybeSingle()
        if (ex && ex.simulacion === false && (ex.mensajes?.length ?? 0) > 0) { res.yaContactados++; continue }
        let id = ex?.id as string | undefined
        if (id) {
          await db.from('bot_conversaciones').update({ cliente_id: it.cliente_id, asignado_a: it.asesor, mensajes: [], estado: 'pendiente', bot_pausado: false, pausado_at: new Date().toISOString() }).eq('id', id)
        } else {
          const { data: nuevo, error } = await db.from('bot_conversaciones').insert({
            lead_id: it.lead_id, campania_id: it.campania_id, nombre: it.nombre, telefono: it.telefono,
            cliente_id: it.cliente_id, asignado_a: it.asesor,
          }).select('id').single()
          if (error || !nuevo) { res.errores.push(`${it.nombre}: ${error?.message ?? 'no se pudo'}`); continue }
          id = nuevo.id
        }
        convIds.push({ id: id!, nombre: it.nombre })
      }
      // El primer contacto de cada uno es el mismo de siempre (plantilla), de 5 en 5.
      const yo = `${Deno.env.get('SUPABASE_URL')}/functions/v1/bot-campania`
      const llave = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
      for (let i = 0; i < convIds.length; i += 5) {
        await Promise.all(convIds.slice(i, i + 5).map(async cv => {
          const r = await fetch(yo, { method: 'POST', headers: { Authorization: `Bearer ${llave}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ conversacion_id: cv.id, inicio: true, real: true }) })
          const j = await r.json().catch(() => ({}))
          if (j?.error) res.errores.push(`${cv.nombre}: ${j.error}`); else res.enviados++
        }))
      }
      return json(res)
    }

    // Conversación guardada (lead de una campaña en modo bot). Sin ella, el
    // simulador libre: no se guarda nada.
    // deno-lint-ignore no-explicit-any
    let conv: any = null
    if (typeof body.conversacion_id === 'string') {
      const { data } = await db.from('bot_conversaciones')
        .select('*, leads_campania(nombre, telefono, ad_set, ad, extra), campanias(nombre, bot_asesor_auto, bot_pool_id, asignado_a, modo_bot)')
        .eq('id', body.conversacion_id).maybeSingle()
      if (!data) return json({ error: 'No existe esa conversación.' }, 404)
      // Staff, o el asesor al que ya se le asignó (para que él siga la plática).
      if (!staff && data.asignado_a !== quien.id && data.campanias?.asignado_a !== quien.id) return json({ error: 'Solo admin, supervisor o su asesor.' }, 403)
      conv = data

      // ✋ Tomar / 🤖 devolver la plática.
      if (typeof body.pausar === 'boolean') {
        await db.from('bot_conversaciones').update({
          bot_pausado: body.pausar, pausado_por: body.pausar ? quien.id : null,
          // Al devolverla también se marca la fecha: desde ahí cuenta si el asesor lo vuelve a tomar.
          pausado_at: new Date().toISOString(), updated_at: new Date().toISOString(),
        }).eq('id', conv.id)
        return json({ ok: true, pausado: body.pausar })
      }
      // Una persona le escribe al cliente desde el número del bot.
      if (typeof body.humano === 'string' && body.humano.trim()) {
        if (conv.simulacion !== false) return json({ error: 'Esta plática es de simulación: no hay WhatsApp al cual escribir.' }, 400)
        const texto = body.humano.trim().slice(0, 1500)
        const lineaH = lineaDePlatica(conv.mensajes)
        const env = await enviarWA(String(conv.telefono), { texto, linea: lineaH })
        if (!env.ok) {
          const fuera = /63016|24/.test(env.error ?? '')
          return json({ error: fuera
            ? 'WhatsApp no deja escribirle texto libre: pasaron más de 24 h desde su último mensaje. Hay que esperar a que él escriba, o mandarle una plantilla aprobada.'
            : `No se pudo mandar: ${env.error}` }, 400)
        }
        const { data: yo } = quien.id ? await db.from('profiles').select('nombre').eq('id', quien.id).maybeSingle() : { data: null }
        const msgs = [...(conv.mensajes ?? []), { rol: 'asesor', por: yo?.nombre ?? 'Equipo', texto, sid: env.sid, at: new Date().toISOString(), desde: datosLinea(lineaH).from }]
        // Escribir a mano pausa al bot (si no, el bot contestaría encima).
        await db.from('bot_conversaciones').update({
          mensajes: msgs, bot_pausado: true, pausado_por: conv.pausado_por ?? quien.id,
          pausado_at: conv.pausado_at ?? new Date().toISOString(), updated_at: new Date().toISOString(),
        }).eq('id', conv.id)
        return json({ ok: true })
      }
      if (body.cargar) {
        const resp = Object.entries((conv.leads_campania?.extra ?? {}) as Record<string, string>).map(([k, v]) => [bonito(k), bonito(String(v))])
        // Las fichas de las propiedades que se le mandaron (para pintar las fotos en el chat).
        const codigos = [...new Set(((conv.mensajes ?? []) as Msg[]).flatMap(m => m.props ?? []))]
        const fichas = codigos.length ? await datosDe(db, codigos.slice(-30), true) : []
        return json({ conversacion: { ...conv, respuestas: resp }, fichas })
      }
      if (conv.estado === 'asignado') return json({ mensajes: [], estado: 'asignado', aviso: 'Este lead ya está en el CRM de un asesor: el bot ya no le contesta.' })
      if (conv.bot_pausado && body.mensaje) return json({ mensajes: [], estado: conv.estado, aviso: 'El bot está pausado: una persona tomó esta plática.' })
      // Una plática REAL (por WhatsApp) solo la mueve el WhatsApp del cliente
      // (función whatsapp-entrada), nunca alguien escribiendo en el simulador.
      if (conv.simulacion === false && body.mensaje && !quien.servidor) {
        return json({ error: 'Esta plática es por WhatsApp de verdad: aquí solo se puede ver.' }, 400)
      }
    }

    const telefono = tel10(String(conv?.telefono ?? body.telefono ?? ''))
    // whatsapp-entrada guarda el mensaje del cliente ANTES de llamar al bot
    // (espera:true, con su sid) para que no se pierda si el bot falla; aquí se
    // quita porque este turno lo vuelve a guardar junto con la respuesta.
    const sidEntrada = typeof body.sid === 'string' ? body.sid : null
    const previos: Msg[] = conv ? ((conv.mensajes ?? []) as Msg[]).filter(m => !(m.espera && sidEntrada && m.sid === sidEntrada))
      : Array.isArray(body.historial) ? body.historial : []
    const historial: Msg[] = previos.slice(-30)
    // Zonas mal escritas o mal transcritas de una nota de voz ("Sibatá" → Zibatá).
    const mensaje = corregirZonas(String(body.mensaje ?? '').trim())
    let perfil: Perfil = conv ? (conv.perfil ?? {}) : body.perfil && typeof body.perfil === 'object' ? body.perfil : {}
    if (telefono.length !== 10) return json({ error: 'Teléfono inválido (10 dígitos).' }, 400)

    // Cliente: el más reciente con ese teléfono. Solo el staff o su asesor
    // pueden simular con datos reales de un cliente.
    const { data: clientes } = await db.from('clientes')
      .select('id, nombre, telefono, responsable_id, tipo_operacion, zona_busqueda, presupuesto, tipo_credito, created_at')
      .is('eliminado_at', null).ilike('telefono', `%${telefono.slice(-7)}%`)
      .order('created_at', { ascending: false }).limit(20)
    const cliente = conv ? null : (clientes ?? []).find(c => tel10(c.telefono) === telefono) ?? null
    if (cliente && !staff && cliente.responsable_id !== quien.id) return json({ error: 'Ese cliente no es tuyo.' }, 403)

    // En modo bot todavía no hay asesor (salvo el automático de la campaña).
    const asesorId = conv ? conv.asignado_a ?? conv.campanias?.bot_asesor_auto ?? null : cliente?.responsable_id ?? quien.id
    const { data: asesorP } = asesorId
      ? await db.from('profiles').select('nombre, telefono').eq('id', asesorId).maybeSingle() : { data: null }
    // El nombre del asesor solo se le dice al cliente si se le puede mandar su
    // contacto (tiene teléfono): "te va a contactar mi compañero X" + su número.
    // Sin teléfono, se habla de "uno de nuestros asesores".
    const telAsesorOk = String(asesorP?.telefono ?? '').replace(/\D/g, '').slice(-10).length === 10
    const asesor = asesorP?.nombre && telAsesorOk ? nombreParaCliente(asesorP.nombre) : 'uno de nuestros asesores'

    let campania: string | null = null
    if (cliente) {
      const { data: lc } = await db.from('leads_campania').select('campanias(nombre)').eq('cliente_id', cliente.id).limit(1).maybeSingle()
      // deno-lint-ignore no-explicit-any
      campania = (lc as any)?.campanias?.nombre ?? null
    }
    if (!campania && typeof body.campania === 'string') campania = body.campania
    // Lead tal como llega de Facebook (simulación): manda sobre lo de la base.
    const lead = conv
      ? { nombre: conv.nombre, campania: conv.campanias?.nombre, ad_set: conv.leads_campania?.ad_set, respuestas: conv.leads_campania?.extra ?? {} }
      : body.lead && typeof body.lead === 'object' ? body.lead : null
    const respuestas: [string, string][] = lead?.respuestas && typeof lead.respuestas === 'object'
      ? Object.entries(lead.respuestas as Record<string, string>).map(([k, v]) => [bonito(k), bonito(String(v))])
      : []
    if (lead?.campania) campania = String(lead.campania)
    const nombreRaw = String(lead?.nombre ?? cliente?.nombre ?? '').trim()
    const nombreCliente = /prueba|cliente/i.test(nombreRaw) || !nombreRaw ? (perfil.nombre ?? null) : nombreRaw.split(/\s+/)[0]
    // Modelo a usar (el simulador deja compararlos). 'auto' = el mejor que responda.
    const elegidoRaw = typeof body.modelo === 'string' && body.modelo !== 'auto' ? body.modelo : null
    // El simulador puede pedir un modelo de Claude ("claude-sonnet-5-5") para comparar.
    const claudeElegido = elegidoRaw?.startsWith('claude-') ? elegidoRaw : null
    const elegido = claudeElegido ? null : elegidoRaw

    // Primer mensaje: el que tendría que ser plantilla aprobada por Meta.
    // Fijo a propósito (en WhatsApp real no se puede improvisar).
    if (body.inicio) {
      // Ya platicó con el bot: no se le manda otra vez el saludo encima de su
      // plática (pasó: escribió "me interesa en Qro" y le llegó el saludo dos veces).
      if (conv && respondioDeVerdad(previos)) return json({ ok: false, aviso: 'Ya platicó con el bot: no se le vuelve a mandar el saludo.' })
      // Su asesor ya le escribió o le llamó (en esta ficha o en otra con el mismo
      // teléfono, últimos 14 días): el bot no se mete; se pausa y lo sigue la persona.
      if (conv && body.real) {
        const t10 = tel10(String(conv.telefono ?? ''))
        const { data: fichas } = t10 ? await db.from('clientes').select('id, responsable_id').ilike('telefono', `%${t10}`) : { data: [] }
        const ids = ((fichas ?? []) as { id: string }[]).map(f => f.id)
        const { data: previo } = ids.length ? await db.from('interacciones').select('cliente_id').in('cliente_id', ids)
          .in('tipo', ['mensaje', 'llamada', 'visita']).gte('created_at', new Date(Date.now() - 14 * 86400_000).toISOString()).limit(1) : { data: [] }
        if (previo?.length) {
          const quien = ((fichas ?? []) as { id: string; responsable_id: string | null }[]).find(f => f.id === previo[0].cliente_id)?.responsable_id ?? conv.asignado_a ?? null
          await db.from('bot_conversaciones').update({ bot_pausado: true, pausado_por: quien, pausado_at: new Date().toISOString() }).eq('id', conv.id)
          return json({ ok: false, aviso: 'Su asesor ya lo contactó: el bot no le escribe.' })
        }
      }
      // Lo que contestó en el formulario ya cuenta como perfil.
      let p0: Perfil = { operacion: 'venta' }  // todos compran
      if (respuestas.length) {
        p0 = await extraer({}, [], respuestas.map(([k, v]) => `${k} ${v}`).join('. '))
        // Rango "$2M a $2.9M": se busca hasta el tope.
        const tope = maxMonto(respuestas.filter(([k]) => /presupuesto|precio|cu[aá]nto/i.test(k)).map(([, v]) => v).join(' '))
        if (tope) p0.presupuesto = tope
        if (!p0.operacion && (p0.presupuesto ?? 0) > 300_000) p0.operacion = 'venta'
        // "nuevo hogar" no dice si es casa o depa: que no limite la búsqueda.
        if (!/\b(casa|depa|departamento|terreno|local|oficina)/i.test(respuestas.map(([, v]) => v).join(' '))) delete p0.tipo
      }
      const anuncio = lead?.ad_set ? limpiarCampania(String(lead.ad_set)) : campania ? limpiarCampania(campania) : null
      const zonaR = respuestas.find(([k]) => /zona|colonia|ubicaci/i.test(k))?.[1]
      const presR = respuestas.find(([k]) => /presupuesto|precio|cu[aá]nto/i.test(k))?.[1]
      const vi = [zonaR && `buscas en ${zonaR}`, presR && `con un presupuesto de ${presR}`].filter(Boolean).join(' ')
      // Contacto REAL: plantilla aprobada por Meta al WhatsApp del lead.
      if (conv && body.real) {
        if (conv.mensajes?.length && conv.simulacion === false) return json({ error: 'El bot ya le escribió por WhatsApp.' }, 400)
        // Captación (propietarios): plantilla propia, y SOLO si el bot está
        // prendido en esa campaña (modo bot). Apagado: el bot no les escribe primero.
        if (/captaci/i.test(String(conv.campanias?.nombre ?? ''))) {
          if (!conv.campanias?.modo_bot) return json({ error: 'Captación de propiedades: el bot todavía no está prendido en esta campaña (actívalo con "modo bot"). Si el propietario escribe, el bot sí lo atiende.' }, 400)
          const nomP = nombreCliente ?? 'hola'
          const lin = lineaActiva()
          const envP = await enviarWA(telefono, { plantilla: PLANTILLA_CAPTACION, variables: { '1': nomP }, linea: lin })
          if (!envP.ok) return json({ error: `No se pudo mandar el WhatsApp: ${envP.error}` }, 502)
          const t0 = `Hola ${nomP} 👋 Te escribimos de Valera Real Estate porque dejaste tus datos en nuestro anuncio para vender o rentar tu propiedad. ¿Te podemos hacer unas preguntas rápidas para ayudarte?\n\n[Sí, claro] [Ahora no]`
          await db.from('bot_conversaciones').update({
            mensajes: [{ rol: 'bot', texto: t0, sid: envP.sid, at: new Date().toISOString(), desde: datosLinea(lin).from }], simulacion: false,
            estado: 'conversando', updated_at: new Date().toISOString(),
          }).eq('id', conv.id)
          return json({ mensajes: [t0], perfil: {}, propiedades: [], estado: 'conversando', real: true })
        }
        const zonaCorta = (zonaR ?? '').replace(/\s*\(.*\)\s*$/, '').trim() || 'Querétaro'
        const zonaTxt = zonaR ?? 'Querétaro'
        const nom = nombreCliente ?? 'hola'
        const lineaI = lineaActiva()
        // Antes de decirle "tenemos opciones": ¿de verdad hay alguna con lo que puso
        // en el formulario? (la casa del anuncio cuenta si entra en su presupuesto).
        const zonaPlantilla = zonaTxt.length > 60 ? zonaCorta : zonaTxt
        let sinInv = false
        if (p0.zona) {
          const delAnuncioI = propiedadesAnuncio(conv.campanias?.nombre ?? campania)
          const anuncioOk = delAnuncioI.length ? (await propsDelAnuncio(db, delAnuncioI)).filter(p => !p0.presupuesto || p.precio <= p0.presupuesto * 1.05).length : 0
          sinInv = !anuncioOk && !(await buscar(db, p0)).length
        }
        const pc = sinInv && PERFILAR_APROBADA
          ? { plantilla: PLANTILLA_PERFILAR, variables: { '1': nom, '2': zonaPlantilla }, texto: textoPerfilar(nom, zonaPlantilla) }
          : primerContacto(lineaI, nom, zonaPlantilla)
        const env = await enviarWA(telefono, { plantilla: pc.plantilla, variables: pc.variables, linea: lineaI })
        if (!env.ok) return json({ error: `No se pudo mandar el WhatsApp: ${env.error}` }, 502)
        const texto0 = pc.texto
        await db.from('bot_conversaciones').update({
          mensajes: [{ rol: 'bot', texto: texto0, sid: env.sid, at: new Date().toISOString(), desde: datosLinea(lineaI).from, ...(sinInv ? { sinInv: true } : {}) }], perfil: p0, simulacion: false,
          estado: 'conversando', updated_at: new Date().toISOString(),
        }).eq('id', conv.id)
        await db.from('leads_campania').update({ whatsapp_enviado: true, whatsapp_sid: env.sid, whatsapp_enviado_at: new Date().toISOString() }).eq('id', conv.lead_id)
        return json({ mensajes: [texto0], perfil: p0, propiedades: [], estado: 'conversando', real: true, respuestas })
      }
      const saludo = `¡Hola${nombreCliente ? ` ${nombreCliente}` : ''}! 👋 Te escribimos del equipo de Valera Real Estate. Vimos que te interesó ${anuncio ? `nuestro anuncio de ${anuncio}` : 'uno de nuestros anuncios'}${vi ? ` y que ${vi}` : ''}. ¿Te compartimos algunas opciones que tenemos disponibles?`
      if (conv) {
        await db.from('bot_conversaciones').update({
          mensajes: [{ rol: 'bot', texto: saludo, at: new Date().toISOString() }], perfil: p0,
          estado: conv.estado === 'pendiente' ? 'conversando' : conv.estado, updated_at: new Date().toISOString(),
        }).eq('id', conv.id)
      }
      return json({ mensajes: [saludo], perfil: p0, propiedades: [], accion: 'seguir', cita: null, plantilla: true, asesor, campania, respuestas, estado: conv ? 'conversando' : null, cliente: cliente ? { id: cliente.id, nombre: cliente.nombre } : null })
    }
    if (!mensaje) return json({ error: 'Falta el mensaje del cliente.' }, 400)

    // ¿Respondió a la foto de una propiedad? (WhatsApp manda el id del mensaje citado)
    const fotosEnviadas = historial.flatMap(m => m.fotos ?? [])
    const ref = typeof body.respondio_a === 'string' ? fotosEnviadas.find(f => f.sid === body.respondio_a)?.codigo ?? null : null
    // 1) Perfil
    const uso = usoNuevo()
    // Si pegó el formulario del anuncio, sus respuestas se leen directo (más
    // confiable que la IA: el rango de presupuesto y las recámaras exactas).
    const form = leerFormulario(mensaje)
    if (form) perfil = { ...perfil, ...Object.fromEntries(Object.entries(form).filter(([, v]) => v != null)) }
    else perfil = await extraer(perfil, historial, mensaje, uso)
    perfil.operacion = 'venta'  // todos compran
    // 2) Inventario real: búsqueda nueva + las que ya se le mandaron
    const enviadas = new Set(historial.flatMap(m => m.props ?? []))
    // Captación: son PROPIETARIOS que quieren vender o rentar su inmueble, no compradores.
    const esCaptacion = /captaci/i.test(String(conv?.campanias?.nombre ?? campania ?? ''))
    // La casa del anuncio va primero (si sigue disponible y no se la han mandado).
    const delAnuncio = esCaptacion ? [] : propiedadesAnuncio(conv?.campanias?.nombre ?? campania).filter(c => !enviadas.has(c))
    // "Está cara, ¿algo más barato?": solo casas por debajo de la que le pareció
    // cara (antes se conservaba su tope y se preferían las más cercanas a él).
    let masBarato: number | null = null
    if (!esCaptacion && !form && enviadas.size && pideMasBarato(mensaje)) {
      const precios = new Map((await datosDe(db, [...enviadas])).map(p => [p.codigo, p.precio]))
      const dicho = mensaje.match(/VR-?\s?(\d{2,5})/i)
      const citada = ref ?? (dicho ? `VR-${dicho[1].padStart(3, '0')}` : null)
      const ultima = [...historial].reverse().find(m => m.props?.length)?.props ?? []
      masBarato = precioDeReferencia({
        citado: citada ? precios.get(citada) : null, montos: montos(mensaje), enviadas: [...precios.values()],
        ultimaTanda: ultima.map(c => precios.get(c) ?? 0).filter(Boolean),
      })
    }
    // Las del anuncio también respetan su tope (+5 %, igual que la búsqueda): a quien
    // pidió hasta $1.9M no se le abre con casas de $2.5M solo por ser del anuncio.
    const anuncioProps = (delAnuncio.length ? await propsDelAnuncio(db, delAnuncio) : [])
      .filter(p => !masBarato || p.precio < masBarato)
      .filter(p => !perfil.presupuesto || p.precio <= perfil.presupuesto * 1.05)
    // Si dio un lugar ("cerca del Estadio Corregidora"), la búsqueda avanzada:
    // mide distancia en el mapa y lee la descripción de cada ficha.
    const encontradas: Prop[] = esCaptacion ? [] : perfil.cerca_de || (masBarato && perfil.zona)
      ? await buscarAvanzado(db, {
        zonas: perfil.zona ? [String(perfil.zona)] : [], cerca_de: perfil.cerca_de ? String(perfil.cerca_de) : undefined, mas_barato_que: masBarato ?? undefined,
        presupuesto_max: perfil.presupuesto ?? undefined, presupuesto_min: perfil.presupuesto_min ?? undefined,
        recamaras_min: perfil.recamaras ?? undefined, banos_min: perfil.banos ?? undefined, tipo: perfil.tipo ?? undefined,
        excluir_codigos: [...enviadas, ...delAnuncio], limite: 4,
      })
      : await buscar(db, perfil, new Set([...enviadas, ...delAnuncio]))
    const nuevas = [...anuncioProps, ...encontradas].slice(0, 3)
    // Pidió Centro Sur: Capital Sur no se le manda, pero si ahí hay opciones se le puede sugerir.
    const enCapital = !esCaptacion && soloCentroSur([perfil.zona])
      ? (await buscarAvanzado(db, { zonas: ['Capital Sur'], presupuesto_max: perfil.presupuesto ?? undefined, recamaras_min: perfil.recamaras ?? undefined, banos_min: perfil.banos ?? undefined, tipo: perfil.tipo ?? undefined, excluir_codigos: [...enviadas], limite: 3 })).length
      : 0
    const notaCapital = enCapital
      ? `CAPITAL SUR: el cliente pidió CENTRO SUR. Capital Sur está en El Marqués (al sureste) y NO es Centro Sur: nunca le mandes casas de ahí por tu cuenta. Hay ${enCapital} opción${enCapital === 1 ? '' : 'es'} en Capital Sur dentro de lo que busca: si en Centro Sur hay pocas o no le convencen, puedes SUGERIRLE Capital Sur en una frase (sin fotos ni códigos, diciendo que está en El Marqués) y solo si dice que sí, búscalas con buscar_propiedades zonas ["Capital Sur"].\n\n`
      : ''
    const yaEnviadas = [...enviadas].filter(c => !nuevas.some(n => n.codigo === c))
    const props = esCaptacion ? [] : [...nuevas, ...(await datosDe(db, yaEnviadas.slice(-8)))]
    // 3) Respuesta
    // La visita que ya tiene (para no agendarle otra; las propiedades nuevas se suman a esa).
    const citaActual = (conv?.cita ?? (body.cita && typeof body.cita === 'object' ? body.cita : null)) as { fecha: string; hora: string; texto: string; propiedades?: string[] } | null
    const conversacion = [...historial, { rol: 'cliente', texto: mensaje, ref: ref ?? undefined } as Msg]
      .map(m => `${m.rol === 'bot' ? 'Valera' : m.rol === 'asesor' ? `Valera (${m.por ?? 'asesor'})` : 'Cliente'}${m.ref ? ` (respondiendo a la foto de ${m.ref})` : ''}: ${m.texto}${m.props?.length ? `\n[Fotos enviadas en ese mensaje, en orden: ${m.props.map((c, i) => `${i + 1}) ${c}`).join(', ')}]` : ''}`).join('\n')
    // PRIMER MENSAJE con el formulario: nada de preguntas secas (la mitad de
    // los clientes se iba ahí). Se le mandan opciones de una vez, con fotos.
    const yaVioOpciones = historial.some(m => m.rol === 'bot' && (m.props?.length ?? 0) > 0)
    const primeraAuto = !esCaptacion && !!form && nuevas.length > 0 && !yaVioOpciones
    const nomPrimero = String(perfil.nombre ?? nombreCliente ?? '').trim().split(/\s+/)[0]
    const resumenBusca = [
      perfil.zona ? String(perfil.zona).replace(/^zona\s+/i, 'zona ').replace(/\s*\(.*\)\s*$/, '').toLowerCase() : null,
      perfil.recamaras ? `${perfil.recamaras} recámaras` : null,
      perfil.presupuesto ? `hasta ${dinero(perfil.presupuesto)}` : null,
    ].filter(Boolean).join(', ')
    // Si la primera es la casa del anuncio, se dice; luego las parecidas. Cierra con
    // UNA invitación (no un interrogatorio): la forma de pago se pregunta después.
    const esDelAnuncio = anuncioProps.length > 0
    const zonaCorta = perfil.zona ? String(perfil.zona).replace(/^zona\s+zona\s+/i, 'zona ').replace(/\s*\(.*\)\s*$/, '').toLowerCase() : null
    const textoAuto = `¡Hola${nomPrimero ? ` ${nomPrimero}` : ''}! 😊 Gracias por escribirnos, te escribe el equipo de Valera Real Estate.${zonaCorta ? ` En ${zonaCorta} nos especializamos y tenemos muy buenas opciones.` : ''} ${esDelAnuncio ? `Te comparto la casa del anuncio${encontradas.length ? ' y otras que encajan con lo que buscas' : ''}` : `Con lo que nos compartiste${resumenBusca ? ` (${resumenBusca})` : ''} te comparto estas opciones`} 👇\n\n¿Cuál te gustaría ir a ver?`
    const sysPrompt = esCaptacion ? promptPropietario({ asesor, campania, nombreCliente, respuestas, citaActual }) : promptRespuesta({ anuncio: conv?.leads_campania?.ad ?? conv?.leads_campania?.ad_set ?? (typeof body.anuncio === 'string' ? body.anuncio : null), enviadas, asesor, campania, perfil, props, nombreCliente, respuestas, citaActual, escribioPrimero: historial.length === 0 ? (typeof body.anuncio === 'string' && body.anuncio ? `llegó desde el anuncio: ${body.anuncio.slice(0, 120)}` : 'le escribió directo al WhatsApp') : null })
    // Se le escribió cuando no había casas que encajaran con su formulario: se
    // perfila (una pregunta a la vez) en vez de mandarlo al asesor de golpe.
    const turnosBot = historial.filter(m => m.rol === 'bot' && !m.seg && !m.reeng && !SALUDO_RE.test(String(m.texto ?? ''))).length
    const perfilando = !esCaptacion && historial.some(m => m.sinInv) && turnosBot < 4 && !buscoAntes(historial)
    const notaPerfilar = perfilando
      ? `PERFILAR: cuando se le escribió NO había casas que encajaran exacto con lo que puso en el formulario (${[perfil.zona, perfil.presupuesto ? `hasta ${dinero(perfil.presupuesto)}` : null, perfil.recamaras ? `${perfil.recamaras} recámaras` : null].filter(Boolean).join(', ')}). No le prometas opciones ni le digas de golpe "no hay nada". Si pidió que se las mandes, dile con honestidad que con eso exacto ahorita no tienes, pero que quieres encontrarle algo, y hazle UNA pregunta. Perfílalo con UNA pregunta por mensaje, en este orden según lo que falte: si le sirven colonias cercanas (nómbrale 1-2 donde sí hay, usando buscar_propiedades), si su presupuesto tiene algo de margen, cuántas recámaras como mínimo, si paga con crédito o de contado, para cuándo. En cuanto con lo que diga haya casas (búscalas con buscar_propiedades), mándaselas. Si después de 3-4 preguntas sigue sin haber, dile que su asesor le busca personalmente (accion "pasar_asesor").\n\n`
      : ''
    const userPrompt = `${notaCapital}${notaPerfilar}CONVERSACIÓN HASTA AHORA:\n${conversacion}\n\nRECORDATORIO (manda sobre lo que se haya dicho antes en la conversación): se puede visitar CUALQUIER día, incluidos domingos y fechas de enero o después, de 7:00 am a 9:00 pm. Si antes se le dijo al cliente otra cosa sobre fechas u horarios, fue un error: corrígelo y agenda lo que pida si está en ese horario. No propongas horarios tú.${masBarato ? `\n\nEL CLIENTE BUSCA PAGAR MENOS: compara contra $${masBarato.toLocaleString('es-MX')}. Si le mandas opciones, SOLO por debajo de ese precio, de la más barata a la más cara; no menciones ninguna de ese precio o más. Las nuevas del INVENTARIO y de tus búsquedas ya vienen por debajo. Si en su zona no hay más baratas, díselo.` : ''}\n\nEscribe el siguiente mensaje del equipo de Valera (JSON).`
    const ordenGratis = elegido ? [new RegExp(elegido.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), /gemini-flash-latest/, /gpt-oss-120b/]
      : [/gpt-oss-120b/, /gemini-flash-latest/, /llama-3\.3-70b/, /flash-lite/, /gpt-oss-20b/]
    // Lo que el bot "conoce" en esta vuelta (para el supervisor): el inventario
    // que se le pasó, lo que ya se le mandó, la visita y lo que traigan las herramientas.
    const conocidas = new Map<string, { precio: number; texto: string }>(props.map(p => [p.codigo, { precio: p.precio, texto: `${p.titulo} ${p.extras ?? ''}` }]))
    for (const cod of citaActual?.propiedades ?? []) if (!conocidas.has(cod)) conocidas.set(cod, { precio: 0, texto: '' })
    // AGENTE (con Claude): decide qué buscar y qué ficha revisar antes de contestar.
    const usarAgente = claudeDisponible() && !esCaptacion && !primeraAuto
    const HERRAMIENTAS: Herramienta[] = [
      {
        name: 'buscar_propiedades',
        description: 'Busca casas y departamentos DISPONIBLES en venta en Querétaro en el inventario real de Valera. Úsala cuando el cliente pida otra zona, varias zonas, características (jardín, recámara en planta baja, alberca, 2 estacionamientos, privada…), algo parecido a una casa, otro presupuesto, o cuando no le gustaron las opciones. Devuelve hasta 8 propiedades ordenadas por qué tan bien encajan. Excluye automáticamente las que ya se le mandaron.',
        input_schema: { type: 'object', properties: {
          zonas: { type: 'array', items: { type: 'string' }, description: 'Zonas o colonias como las dice el cliente: "zona norte", "Juriquilla", "El Mirador", "Corregidora", "El Refugio".' },
          excluir_zonas: { type: 'array', items: { type: 'string' }, description: 'Zonas o municipios que NO quiere, p. ej. "El Marqués".' },
          presupuesto_max: { type: 'number', description: 'Tope en pesos.' },
          presupuesto_min: { type: 'number', description: 'Piso en pesos (si dio un rango).' },
          recamaras_min: { type: 'number' },
          banos_min: { type: 'number', description: 'Mínimo de baños completos que pide.' },
          tipo: { type: 'string', enum: ['casa', 'departamento', 'terreno'] },
          caracteristicas: { type: 'array', items: { type: 'string' }, description: 'Lo que pide: "jardín", "recámara en planta baja", "alberca", "2 estacionamientos", "privada", "nueva".' },
          cerca_de: { type: 'string', description: 'Un lugar de Querétaro que diga el cliente: "Estadio Corregidora", "HEB El Mirador", "UAQ", "Antea", "mi trabajo en Bernardo Quintana y Zaragoza". Se ubica en el mapa y se buscan casas a menos de radio_km. Úsalo cuando diga "cerca de…", "por el…", "a un lado de…".' },
          parecida_a: { type: 'string', description: 'Código VR de una casa para buscar parecidas cerca de ella.' },
          radio_km: { type: 'number', description: 'Con cerca_de o parecida_a: qué tan cerca (km). Por defecto 4.' },
          limite: { type: 'number', description: 'Cuántas regresar (máx. 8).' },
        } },
      },
      {
        name: 'ver_propiedad',
        description: 'Ficha completa de una propiedad por su código (precio, recámaras, baños, m², estacionamientos, colonia y municipio, descripción, si sigue disponible). Úsala cuando el cliente pregunte un detalle de una casa.',
        input_schema: { type: 'object', properties: { codigo: { type: 'string', description: 'Ej. VR-455' } }, required: ['codigo'] },
      },
    ]
    const INSTR_HERRAMIENTAS = `\n\nHERRAMIENTAS: el INVENTARIO de arriba es una primera búsqueda con su perfil. Si el cliente pide otra zona, varias zonas, características, algo parecido a una casa, otro presupuesto, o no le gustaron las opciones, usa buscar_propiedades ANTES de contestar (puedes usarla varias veces). Si pregunta un detalle de una casa, usa ver_propiedad. Nunca menciones una propiedad que no salga del INVENTARIO o de tus herramientas, ni un dato que no venga en ellas. Al terminar responde SOLO el JSON.`
    let buscoEnEstaVuelta = false
    const fichasVistas: string[] = []   // casas que consultó con ver_propiedad (para mandarle el link de su ficha)
    const ejecutar = async (nombre: string, input: Record<string, unknown>) => {
      if (nombre === 'buscar_propiedades') {
        buscoEnEstaVuelta = true
        // Sin zona en la búsqueda: la ÚLTIMA que pidió el cliente (no la del formulario).
        if (!Array.isArray(input.zonas) || !input.zonas.length) { if (perfil.zona && !input.cerca_de && !input.parecida_a) input = { ...input, zonas: [String(perfil.zona)] } }
        // Candado: la IA no puede abrir la búsqueda a zonas que el cliente no pidió
        // (Sandra dijo "Centro Sur" y le llegaban de Milenio y El Mirador). Se quedan
        // solo las que dijo en este mensaje o la última que pidió.
        if (Array.isArray(input.zonas) && input.zonas.length && perfil.zona) {
          const sinAc = (x: string) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
          const dicho = sinAc(mensaje), ultima = sinAc(String(perfil.zona))
          const sugirioCapital = sinAc([...historial].reverse().find(m => m.rol === 'bot')?.texto ?? '').includes('capital sur')   // aceptó la sugerencia ("sí")
          const ok = (input.zonas as string[]).filter(z => { const n = sinAc(z).replace(/^zona\s+/, ''); return dicho.includes(n) || ultima.includes(n) || n.includes(ultima) || (sugirioCapital && n.includes('capital sur')) })
          input = { ...input, zonas: ok.length ? ok : [String(perfil.zona)] }
        }
        if (!input.tipo && perfil.tipo) input = { ...input, tipo: perfil.tipo }
        if (!input.cerca_de && perfil.cerca_de && !input.parecida_a) input = { ...input, cerca_de: perfil.cerca_de }
        // La IA no afloja por su cuenta lo que pidió el cliente (a quien pidió 3
        // recámaras y hasta $1.9 M le llegaban de 2 recámaras y $2.78 M): solo si
        // el cliente lo cambia en este mensaje.
        if (perfil.recamaras && Number(input.recamaras_min ?? 0) < perfil.recamaras && !/rec[aá]mara|cuarto|habitaci/i.test(mensaje)) input = { ...input, recamaras_min: perfil.recamaras }
        if (perfil.presupuesto && Number(input.presupuesto_max ?? 0) > perfil.presupuesto && !montos(mensaje).length) input = { ...input, presupuesto_max: perfil.presupuesto }
        if (!input.banos_min && perfil.banos) input = { ...input, banos_min: perfil.banos }
        if (!input.presupuesto_max && perfil.presupuesto) input = { ...input, presupuesto_max: perfil.presupuesto, presupuesto_min: perfil.presupuesto_min ?? undefined }
        if (perfil.zona_no?.length) input = { ...input, excluir_zonas: [...new Set([...((input.excluir_zonas as string[]) ?? []), ...perfil.zona_no])] }
        if (masBarato) input = { ...input, mas_barato_que: masBarato }
        const res = await buscarAvanzado(db, { ...(input as Filtros), excluir_codigos: [...enviadas] })
        for (const p of res) {
          if (!props.some(x => x.codigo === p.codigo)) props.push(p as unknown as Prop)
          conocidas.set(p.codigo, { precio: p.precio, texto: `${p.titulo} ${p.extras ?? ''}` })
        }
        return res.length ? res.map(p => ({ codigo: p.codigo, titulo: p.titulo, precio: p.precio, recamaras: p.recamaras, banos: p.banos, m2: p.m2, estacionamientos: p.estacionamientos, ubicacion: p.zona, extras: p.extras })) : { resultado: 'Ninguna propiedad disponible con esos filtros.' }
      }
      if (nombre === 'ver_propiedad') {
        const v = await verPropiedad(db, String(input.codigo ?? ''))
        if (!('error' in v)) { conocidas.set(v.codigo, { precio: v.precio, texto: `${v.titulo} ${v.descripcion}` }); fichasVistas.push(v.codigo) }
        return v
      }
      return { error: 'herramienta desconocida' }
    }
    const generar = async (nota: string) => {
      if (usarAgente) {
        const a = await agenteClaude({ modelo: claudeElegido ?? modeloClaude(), system: sysPrompt + INSTR_HERRAMIENTAS, user: userPrompt + nota, herramientas: HERRAMIENTAS, ejecutar, maxTokens: 900 })
        uso.entrada += a.uso.entrada; uso.salida += a.uso.salida; uso.llamadas++
        if (a.llamadas.length) console.log('[bot-campania] agente:', a.llamadas.join(' | '))
        const data = a.ok ? sacarJson(a.texto ?? '') : null
        if (data) return { data, modelo: a.modelo ?? 'claude' }
        console.warn('[bot-campania] agente', a.err ?? 'sin JSON')
      }
      return await pedirJson(ordenGratis, sysPrompt, userPrompt + nota, 700, 9000, uso, claudeElegido)
    }
    let revision: { problema: string; original: string } | null = null
    let r0 = primeraAuto ? { data: { mensaje: textoAuto, mostrar: nuevas.map(p => p.codigo), accion: 'seguir' }, modelo: 'automatico' } : await generar('')
    // Va a decir "no hay" sin haber buscado (pasó con Hilda: sí había en su zona):
    // se busca con su perfil y, si hay, se le pide mandarlas.
    if (!primeraAuto && !esCaptacion && perfil.zona && !buscoEnEstaVuelta && r0?.data?.mensaje
      && /no (tenemos|hay|encontr\w*|cuento con)\b[^.]{0,60}\b(casas?|opciones|propiedades|nada)/i.test(String(r0.data.mensaje))) {
      const res = await ejecutar('buscar_propiedades', {})
      if (Array.isArray(res) && res.length) {
        // deno-lint-ignore no-explicit-any
        const r1 = await generar(`\n\nSÍ HAY opciones con lo que busca (acabas de buscar): ${res.slice(0, 3).map((p: any) => `${p.codigo} ${p.titulo} $${Number(p.precio).toLocaleString('es-MX')}${p.recamaras ? ` ${p.recamaras} rec` : ''}`).join(' | ')}. NO digas que no hay: compártelas (pon sus códigos en "mostrar"), en 1-2 líneas y termina con una pregunta.`)
        if (r1?.data?.mensaje) r0 = r1
      }
    }
    let r = r0
    // SUPERVISOR: no se manda una respuesta con códigos inventados, precios que
    // no coinciden o promesas que la ficha no respalda. Se pide corregir una vez;
    // si sigue mal, el dato se lo confirma el asesor.
    if (!primeraAuto && !esCaptacion && r?.data?.mensaje) {
      const presup = [perfil.presupuesto, perfil.presupuesto_min].filter((x): x is number => !!x)
      const prob = revisarRespuesta(String(r.data.mensaje), conocidas, presup)
      if (prob) {
        console.warn('[bot-campania] supervisor:', prob)
        revision = { problema: prob, original: String(r.data.mensaje).slice(0, 400) }
        const r2 = await generar(`\n\nCORRIGE TU RESPUESTA (no la repitas igual): ${prob}\nEl cliente NO vio ese borrador: no te disculpes ni menciones un error, un dato anterior o una corrección. Escribe el mensaje como si fuera el primero.`)
        if (r2?.data?.mensaje && !revisarRespuesta(String(r2.data.mensaje), conocidas, presup)) {
          // Si el cliente es quien reclama un dato equivocado, la disculpa sí va.
          const reclama = /dijiste|dijeron|equivoc|error|otro precio|diferente/i.test(mensaje)
          r = reclama ? r2 : { ...r2, data: { ...r2.data, mensaje: quitarDisculpa(String(r2.data.mensaje)) } }
        }
        else {
          const quien = asesor === 'uno de nuestros asesores' ? 'uno de mis compañeros asesores' : `mi compañero ${asesor}`
          r = { data: { mensaje: `Ese dato te lo confirma ${quien} para no darte información equivocada 😊 ¿Te parece si te contacta?`, mostrar: [], accion: 'pasar_asesor' }, modelo: `${r?.modelo ?? ''}+supervisor` }
        }
      }
    }

    let texto = String(r?.data?.mensaje ?? '').trim()
    let accion = ['seguir', 'cita', 'pasar_asesor', 'no_interesa'].includes(r?.data?.accion) ? r!.data.accion : 'seguir'
    const codigos: string[] = Array.isArray(r?.data?.mostrar) ? r!.data.mostrar.map(String) : []
    // Nunca se repiten fotos de propiedades que ya se le mandaron.
    // Fotos solo si el mensaje de verdad comparte opciones (menciona códigos o
    // dice "te comparto/te mando…"): la IA a veces manda casas sin decir nada.
    // (ya no lleva códigos: cuenta si dice precio/"millones" o "te comparto…")
    const compartiendo = /VR-\d+/i.test(texto) || /(te (comparto|compartimos|env[ií]o|mando|muestro|paso)\b|aqu[ií] (te )?(tienes|dejo|van|comparto|mando)|te van las|\$\s?\d|millones|\bmil\b|👇|te encontr[eé]|encontr[eé] \d+ (casas|opciones)|tengo \d+ (casas|opciones))/i.test(texto)
    // Pidió la ficha/detalles de una casa: no se le mandan fotos de OTRAS (pasó con Sandra).
    const pideFicha = /ficha|detalle|m[aá]s informaci[oó]n de (esa|esta)|cu[aá]ntos? (metros|ba[ñn]os|rec[aá]maras|estacionamientos)|de (esa|esta) casa/i.test(mensaje)
    // Máximo 3 fotos por mensaje (más se vuelve una avalancha en WhatsApp), en el orden que eligió la IA.
    const mostrar = compartiendo && !(pideFicha && !buscoEnEstaVuelta) ? codigos.map(cod => props.find(p => p.codigo === cod)).filter((p): p is Prop => !!p && !enviadas.has(p.codigo)).slice(0, 3) : []
    // Dice "te comparto / te enviamos opciones" pero no mandó ninguna: se mandan.
    if (!mostrar.length && /(te (comparto|env[ií]o|mando|muestro|paso)\b|aqu[ií] (te )?(tienes|dejo|van|comparto|mando) (las |unas |algunas |estas )?(opciones|casas|fotos)|te van las (opciones|casas)|👇|te encontr[eé] \d+ (casas|opciones)|tengo \d+ (casas|opciones))/i.test(String(r?.data?.mensaje ?? '')))
      mostrar.push(...props.filter(p => !enviadas.has(p.codigo)).slice(0, 3))
    // La primera foto es la que mejor encaja: primero las de la zona que pidió
    // (antes salía primero una de otra zona aunque el texto hablara de la suya).
    if (mostrar.length > 1 && perfil.zona) {
      const ks = resolverZona(String(perfil.zona)).principales.map(normal)
      const enZona = (p: Prop) => ks.some(k => normal(`${p.titulo} ${p.zona ?? ''} ${p.ubicacion ?? ''}`).includes(k)) ? 0 : 1
      mostrar.sort((a, b) => enZona(a) - enZona(b))
    }
    // Alguna se pasa de su tope: no se le dice "dentro de tu presupuesto". Cuenta
    // también lo que ya se le mandó antes (p. ej. las casas del anuncio), porque el
    // texto puede referirse a ellas aunque en este mensaje no vayan fotos.
    const diceDentro = /(dentro de|en) tu (presupuesto|rango)|encajan? (con|en) tu presupuesto/i.test(texto ?? '')
    const pasadas = perfil.presupuesto && diceDentro && !mostrar.length && enviadas.size
      ? (await datosDe(db, [...enviadas].slice(-12))).some(p => p.precio > perfil.presupuesto!) : false
    if (perfil.presupuesto && texto && (mostrar.some(p => p.precio > perfil.presupuesto!) || pasadas))
      texto = texto.replace(/(que )?(est[aá]n |quedan |van )?(dentro de|en) tu (presupuesto|rango)/gi, 'muy cerca de tu presupuesto').replace(/encajan? (con|en) tu presupuesto/gi, 'quedan muy cerca de tu presupuesto')

    // Cita: solo si la fecha es una del calendario y la hora está en horario.
    let cita: { fecha: string; hora: string; texto: string; propiedades?: string[] } | null = null
    const c = r?.data?.cita
    if (accion === 'cita' && c && /^\d{4}-\d{2}-\d{2}$/.test(c.fecha) && /^\d{1,2}:\d{2}$/.test(c.hora)) {
      const hh = Number(c.hora.split(':')[0])
      const mm = Number(c.hora.split(':')[1])
      const dentro = c.fecha >= iso(hoyMx()) && hh >= 7 && (hh < 21 || (hh === 21 && mm === 0))
      // Si ya tenía visita, las propiedades de antes se conservan (se suman las nuevas).
      const codigosCita = [...new Set([...(citaActual?.propiedades ?? []), ...(Array.isArray(c.propiedades) ? c.propiedades.map(String) : [])])]
        .filter((x: string) => props.some(p => p.codigo === x) || (citaActual?.propiedades ?? []).includes(x))
      if (dentro) cita = {
        fecha: c.fecha, hora: c.hora.padStart(5, '0'), propiedades: codigosCita,
        texto: fechaLegible(c.fecha, c.hora) + (codigosCita.length ? ` · ${codigosCita.join(' y ')}` : ''),
      }
    }
    // Respaldo: ya tenía visita y el bot dice que le agregó otra propiedad,
    // pero no la mandó en "cita": se suma a la visita aquí.
    if (!cita && citaActual && /agreg|sum[aá]mos|inclu/i.test(String(r?.data?.mensaje ?? ''))) {
      const nuevos = (String(r?.data?.mensaje ?? '').match(/VR-\d+/gi) ?? []).map(x => x.toUpperCase())
        .filter(x => props.some(p => p.codigo === x) && !(citaActual.propiedades ?? []).includes(x))
      if (nuevos.length) {
        const todas = [...(citaActual.propiedades ?? []), ...nuevos]
        cita = { fecha: citaActual.fecha, hora: citaActual.hora, propiedades: todas, texto: fechaLegible(citaActual.fecha, citaActual.hora) + ` · ${todas.join(' y ')}` }
        accion = 'cita'
      }
    }
    if (accion === 'cita' && !cita) accion = 'seguir'
    // La cita es TENTATIVA: nunca "agendada/confirmada", y el mensaje siempre
    // dice que su asesor asignado le escribe para confirmar ese horario.
    if (cita && texto) {
      texto = texto.replace(/\b(ya )?(qued[oó]|est[aá]|queda) (agendada|confirmada)\b/gi, 'queda anotada')
      if (!citaActual && !/asesor/i.test(texto)) texto = `${texto}\n\nTu asesor te va a escribir por aquí para confirmarte si ese horario está disponible.`
    }

    // Se le escapó un código y el cliente no lo escribió: se cambia por el precio.
    if (texto && !esCaptacion && !/VR-?\s?\d/i.test(mensaje))
      texto = quitarCodigos(texto, new Map([...conocidas].map(([cod, v]) => [cod, v.precio])))

    let sinOpciones = false
    // SIN OPCIONES: ya está perfilado y no hay ninguna casa que encaje (ni
    // nuevas ni enviadas antes). No se le deja colgado con "¿otra zona?": se le
    // dice que lo contacta su asesor y se le pasa (WhatsApp + popup al asesor).
    if (!esCaptacion && !props.length && !faltante(perfil) && accion !== 'no_interesa' && accion !== 'cita' && !(perfilando && accion !== 'pasar_asesor')) {
      const quien = asesor === 'uno de nuestros asesores' ? 'uno de mis compañeros asesores' : `mi compañero ${asesor}`
      const zonaTxt = perfil.zona ? ` en ${String(perfil.zona).replace(/\s*\(.*\)\s*$/, '').toLowerCase()}` : ''
      texto = `Por ahora no tenemos una opción que encaje exacto con lo que buscas${zonaTxt}. Te va a contactar ${quien} para buscarte más opciones y ayudarte personalmente 😊`
      accion = 'pasar_asesor'
      sinOpciones = true
      mostrar.length = 0
    }

    // Respaldo: la IA no contestó. El cliente nunca se queda sin respuesta.
    if (!texto && esCaptacion) texto = `Gracias por escribirnos. Te va a contactar uno de nuestros asesores para platicar de tu propiedad.`
    if (!texto) {
      texto = faltante(perfil)
        ?? (props.length ? `Te comparto algunas opciones que te pueden gustar. ¿Te gustaría visitar alguna?` : `Déjame revisarlo con uno de nuestros asesores y te escribe en un momento.`)
      if (!faltante(perfil) && props.length) mostrar.push(...props.filter(p => !enviadas.has(p.codigo)).slice(0, 2))
    }

    // El presupuesto NO se le pregunta (lo dirá al ver opciones): si la IA
    // terminó con una pregunta de presupuesto, se quita esa frase.
    if (texto && !perfil.presupuesto) {
      const sinPres = texto.replace(/\s*¿[^?¿]*(presupuesto|cu[aá]nto (tienes|quieres|piensas|puedes)|rango de precio)[^?¿]*\?\s*/gi, ' ').trim()
      if (sinPres.length >= 20) texto = sinPres
    }

    // Pidió la FICHA de una casa: se le manda el link de su ficha completa
    // (fotos, precio, descripción y ubicación; desde ahí la puede guardar en PDF).
    if (texto && !esCaptacion && /\b(ficha|pdf|link|liga|m[aá]s (info|informaci[oó]n|detalles|fotos))\b/i.test(mensaje)) {
      const enMsg = mensaje.match(/VR-?\s?(\d{2,5})/i)
      const ultimaEnviada = [...historial].reverse().find(m => m.props?.length)?.props ?? []
      const cod = enMsg ? `VR-${enMsg[1].padStart(3, '0')}` : fichasVistas[fichasVistas.length - 1] ?? (ultimaEnviada.length === 1 ? ultimaEnviada[0] : null)
      if (cod && !/valerarealestate\.com\/ficha/.test(texto)) texto = `${texto}\n\n📄 Aquí está la ficha completa: https://valeraapp.valerarealestate.com/ficha/${cod}`
    }

    // Nombres de zonas bien escritos en lo que contesta y en su perfil.
    texto = corregirZonas(texto)
    if (perfil.zona) perfil.zona = corregirZonas(String(perfil.zona))
    // Guardar y ver si ya está LISTO para un asesor.
    let estado: string | null = null, motivo: string | null = null, asignadoA: string | null = null
    if (conv) {
      estado = conv.estado === 'pendiente' ? 'conversando' : conv.estado
      motivo = conv.motivo_listo ?? null
      if (accion === 'no_interesa') estado = 'no_interesa'
      else if (accion === 'cita' && cita) { estado = 'listo'; motivo = 'cita' }
      else if (accion === 'pasar_asesor') { estado = 'listo'; motivo = motivo ?? 'pidio_asesor' }
      // Perfilado = tiene los datos Y ya vio opciones (no a mitad de una pregunta).
      else if (!esCaptacion && !faltante(perfil) && estado === 'conversando' && (yaVioOpciones || mostrar.length > 0)) { estado = 'listo'; motivo = 'perfilado' }
      const ahora = new Date().toISOString()
      // Se contesta por el número al que escribió el cliente (o por el de la plática).
      const lineaR: Linea = lineaDe(typeof body.a === 'string' ? body.a : null) ?? lineaDePlatica(historial)
      const desdeR = datosLinea(lineaR).from
      // Se guarda la plática COMPLETA (antes solo los últimos 30 y se perdían los viejos).
      const nuevosMsgs: Msg[] = [...previos, { rol: 'cliente', texto: mensaje, at: new Date(Date.now() - 1500).toISOString(), ...(ref ? { ref } : {}), ...(typeof body.respondio_a === 'string' && body.respondio_a ? { resp: body.respondio_a } : {}), ...(sidEntrada ? { sid: sidEntrada } : {}), desde: desdeR }, { rol: 'bot', texto, props: mostrar.map(p => p.codigo), at: new Date().toISOString(), ia: { modelo: r?.modelo ?? 'respaldo', entrada: uso.entrada, salida: uso.salida }, desde: desdeR }]
      const fotos: { sid: string; codigo: string }[] = []
      await db.from('bot_conversaciones').update({
        mensajes: nuevosMsgs,
        perfil, estado, motivo_listo: motivo, cita: cita ?? conv.cita ?? null,
        listo_at: estado === 'listo' ? conv.listo_at ?? ahora : conv.listo_at, updated_at: ahora,
      }).eq('id', conv.id)
      // La FICHA DEL CRM se va llenando con el perfil en cada mensaje (el asesor lo
      // ve mientras el bot platica): zona, presupuesto, crédito, correo, para cuándo
      // y una línea "🤖 Perfil del bot" en las notas con recámaras y lugar.
      if (conv.cliente_id && conv.simulacion === false) {
        try {
          const { data: cl } = await db.from('clientes').select('email, tipo_credito, notas, fecha_mudanza').eq('id', conv.cliente_id).maybeSingle()
          const credito: Record<string, string> = { contado: 'contado', bancario: 'bancario', infonavit: 'infonavit', cofinavit: 'infonavit', fovissste: 'fovisste', fovisste: 'fovisste', otro: 'otro' }
          const upd: Record<string, unknown> = {}
          const zonaTxt = [perfil.zona, perfil.cerca_de ? `cerca de ${perfil.cerca_de}` : null].filter(Boolean).join(' · ')
          if (zonaTxt) upd.zona_busqueda = zonaTxt
          if (perfil.presupuesto) upd.presupuesto = perfil.presupuesto_min && perfil.presupuesto_min < perfil.presupuesto ? `${perfil.presupuesto_min} - ${perfil.presupuesto}` : String(perfil.presupuesto)
          if (perfil.pago && credito[perfil.pago] && !cl?.tipo_credito) upd.tipo_credito = credito[perfil.pago]
          if (perfil.email && !cl?.email) upd.email = perfil.email
          if (perfil.cuando && !cl?.fecha_mudanza) upd.fecha_mudanza = perfil.cuando
          const linea = `🤖 Perfil del bot: ${[perfil.tipo ?? 'casa', perfil.recamaras ? `mín. ${perfil.recamaras} recámaras` : null, zonaTxt || null, perfil.zona_no?.length ? `no quiere ${perfil.zona_no.join(', ')}` : null, perfil.presupuesto ? `hasta ${dinero(perfil.presupuesto)}` : null, perfil.pago ? `pago ${perfil.pago}` : null, perfil.email ?? null].filter(Boolean).join(' · ')}`
          const otras = String(cl?.notas ?? '').split('\n').filter(l => !l.startsWith('🤖 Perfil del bot:')).join('\n').trim()
          upd.notas = [linea, otras].filter(Boolean).join('\n')
          await db.from('clientes').update(upd).eq('id', conv.cliente_id)
        } catch (e) { console.warn('[bot-campania] ficha CRM', e) }
      }
      // Plática real: la respuesta sale por WhatsApp (texto y una foto por
      // propiedad, con su código y precio).
      if (conv.simulacion === false) {
        // Con fotos: mensaje → fotos → la pregunta al final (si la pregunta va antes
        // de las fotos, lo último que ve el cliente son fotos y no sabe qué contestar).
        let intro = texto, preguntaFinal: string | null = null
        if (mostrar.length) {
          const m = texto.match(/(¿[^¿]*\?)\s*$/)
          if (m && texto.slice(0, m.index).trim()) { intro = texto.slice(0, m.index).trim(); preguntaFinal = m[1].trim() }
          else if (!m) preguntaFinal = mostrar.length > 1 ? '¿Cuál te llama más la atención?' : '¿Qué te parece? ¿Te gustaría verla?'
          // El texto antes de las fotos no repite los datos de cada casa (ya van en
          // cada foto): si la IA los puso, se deja solo su primera frase o una corta.
          if (/\$|millones|rec[aá]maras|ba(ñ|n)os|m²|estacionamientos/i.test(intro)) {
            const primera = intro.split(/(?<=[.!])\s+/)[0]?.trim() ?? ''
            // La zona solo se nombra si TODAS las casas son de ahí (si no, casas de
            // Real Solare salían como "opciones en Zona sur (Milenio, El Mirador)").
            const ksZ = perfil.zona ? resolverZona(String(perfil.zona)).principales.map(normal) : []
            const todasEnZona = ksZ.length > 0 && mostrar.every(p => ksZ.some(k => normal(`${p.titulo} ${p.zona ?? ''} ${p.ubicacion ?? ''}`).includes(k)))
            const zonaTxt = perfil.zona && todasEnZona ? ` en ${corregirZonas(String(perfil.zona)).replace(/\s*\(.*\)\s*$/, '')}` : ''
            intro = primera && primera.length <= 140 && !/\$|millones|rec[aá]maras|ba(ñ|n)os|m²|estacionamientos/i.test(primera)
              ? `${primera} Te comparto ${mostrar.length === 1 ? 'esta opción' : `estas ${mostrar.length} opciones`} 👇`
              : `Te comparto ${mostrar.length === 1 ? 'esta opción' : `estas ${mostrar.length} opciones`}${zonaTxt} 👇`
          }
        }
        const env = await enviarWA(telefono, { texto: intro, linea: lineaR })
        if (!env.ok) console.warn('[bot-campania] enviar', env.error)
        for (const pr of mostrar) {
          // Sin foto que WhatsApp acepte (webp): van sus datos y su liga de todos modos.
          // El código va al final y chiquito: al cliente le importa la casa y el
          // precio; la referencia sirve si reenvía la foto o le pregunta al asesor.
          const pie = pieFoto(pr)
          const e2 = await enviarWA(telefono, { texto: pie, media: await fotoWA(db, pr), linea: lineaR })
          if (!e2.ok) console.warn('[bot-campania] foto', e2.error)
          else if (e2.sid) fotos.push({ sid: e2.sid, codigo: pr.codigo })
        }
        let cierre: Msg | null = null
        if (preguntaFinal) {
          // Las fotos tardan más en llegar que el texto: una pausa para que la pregunta caiga después.
          await new Promise(r => setTimeout(r, 3000))
          const e3 = await enviarWA(telefono, { texto: preguntaFinal, linea: lineaR })
          if (!e3.ok) console.warn('[bot-campania] pregunta final', e3.error)
          else cierre = { rol: 'bot', texto: preguntaFinal, at: new Date().toISOString(), desde: desdeR, ...(e3.sid ? { sid: e3.sid } : {}) } as Msg
        }
        const ultimoBot = { ...nuevosMsgs[nuevosMsgs.length - 1], fotos, ...(cierre ? { texto: intro } : {}) }
        await db.from('bot_conversaciones').update({ mensajes: [...nuevosMsgs.slice(0, -1), ultimoBot, ...(cierre ? [cierre] : [])] }).eq('id', conv.id)
      }
      // Ya era cliente de un asesor (lo mandaron al bot desde Leads de campaña):
      // en cuanto está listo se le actualiza SU ficha y se le avisa.
      let asesorFinal: string | null = conv.asignado_a ?? null
      if (estado === 'listo' && conv.cliente_id) {
        const credito: Record<string, string> = { contado: 'contado', bancario: 'bancario', infonavit: 'infonavit', cofinavit: 'infonavit', fovissste: 'fovisste', fovisste: 'fovisste' }
        const citaTxt = cita?.texto ?? conv.cita?.texto ?? null
        const nota = `🤖 Perfilado por el bot.${perfil.zona ? ` Zona: ${perfil.zona}.` : ''}${perfil.presupuesto ? ` Presupuesto: ${dinero(perfil.presupuesto)}.` : ''}${perfil.pago ? ` Pago: ${perfil.pago}.` : ''}${perfil.recamaras ? ` Recámaras: ${perfil.recamaras}.` : ''}${perfil.tipo ? ` Tipo: ${perfil.tipo}.` : ''}`
          + (citaTxt ? ` 📅 CITA AGENDADA POR EL BOT (FALTA CONFIRMAR): ${citaTxt}. Confírmasela por WhatsApp.` : '')
          + (motivo === 'pidio_asesor' ? ' Pidió hablar con un asesor.' : '')
        const platica = [...historial, { rol: 'cliente', texto: mensaje }, { rol: 'bot', texto }]
          .map(m => `${m.rol === 'cliente' ? 'Cliente' : 'Valera'}: ${m.texto}`).join('\n')
        const upd: Record<string, unknown> = {
          estado: citaTxt ? 'cita_por_agendar' : 'buscando_opciones', respuesta_cliente: true,
        }
        if (perfil.operacion) upd.tipo_operacion = perfil.operacion
        if (perfil.zona) upd.zona_busqueda = perfil.zona
        if (perfil.presupuesto) upd.presupuesto = String(perfil.presupuesto)
        if (perfil.pago && credito[perfil.pago]) upd.tipo_credito = credito[perfil.pago]
        await db.from('clientes').update(upd).eq('id', conv.cliente_id)
        if (conv.asignado_a) {
          await db.from('interacciones').insert({ cliente_id: conv.cliente_id, user_id: conv.asignado_a, tipo: 'nota', descripcion: `${nota}\n\n💬 Plática con el bot:\n${platica}` })
          await alCrmDeLeads(db, conv.cliente_id, conv.asignado_a, citaTxt ? 'el bot le agendó cita' : 'perfilado por el bot',
            `${conv.nombre ?? 'Tu lead'}${citaTxt ? ` quiere visitar: ${citaTxt}. Confírmale por WhatsApp.` : ' ya está perfilado. Escríbele.'}`)
          await avisarAsesorWA(db, conv.asignado_a, { nombre: conv.nombre, telefono: conv.telefono, perfil, campanias: conv.campanias, mensajes: nuevosMsgs }, citaTxt, sinOpciones ? 'sin_opciones' : motivo)
        }
        await db.from('bot_conversaciones').update({ estado: 'asignado', asignado_at: new Date().toISOString() }).eq('id', conv.id)
        estado = 'asignado'; asignadoA = asesor
        if (conv.simulacion === false) await mandarContactoAsesor(db, conv.id, conv.asignado_a, telefono, lineaR)
      }
      // Asesor automático de la campaña (o, si tiene pool, el que le toca por
      // turno): se le manda en cuanto está perfilado, con aviso por WhatsApp.
      else if (estado === 'listo' && (conv.campanias?.bot_asesor_auto || conv.campanias?.bot_pool_id) && !(await esTelDeUsuario(db, telefono))) {
        let destino: string | null = conv.campanias.bot_asesor_auto ?? null
        if (!destino && conv.campanias.bot_pool_id) {
          destino = await siguienteDePool(db, conv.campanias.bot_pool_id)
        }
        if (destino) {
          const { data: cidA, error } = await db.rpc('bot_asignar', { p_conv: conv.id, p_asesor: destino })
          if (error) console.warn('[bot-campania] asignar', error.message)
          else {
            if (cidA) {
              // La función de la base deja su propio aviso: se cambia por el de "CRM de Leads".
              await db.from('notificaciones').delete().eq('cliente_id', cidA).eq('user_id', destino).like('titulo', '🤖%').gte('created_at', new Date(Date.now() - 120_000).toISOString())
              await alCrmDeLeads(db, String(cidA), destino, cita?.texto ?? conv.cita?.texto ? 'el bot le agendó cita' : 'perfilado por el bot',
                `${conv.nombre ?? 'Un lead'} de ${conv.campanias?.nombre ?? 'campaña'} ya está perfilado. Escríbele.`)
            }
            const { data: pd } = await db.from('profiles').select('nombre').eq('id', destino).maybeSingle()
            estado = 'asignado'; asignadoA = pd?.nombre ? nombreParaCliente(pd.nombre) : asesor
            await avisarAsesorWA(db, destino, { nombre: conv.nombre, telefono: conv.telefono, perfil, campanias: conv.campanias, mensajes: nuevosMsgs }, cita?.texto ?? conv.cita?.texto, sinOpciones ? 'sin_opciones' : motivo)
            asesorFinal = destino
            if (conv.simulacion === false) await mandarContactoAsesor(db, conv.id, destino, telefono, lineaR)
          }
        }
      }
      // El bot ya no supo seguir (o pidió una persona): popup al asesor en la
      // app ("🚨 Requiere atención"). Sin asesor, al dueño de la campaña.
      if (accion === 'pasar_asesor' && conv.simulacion === false) {
        const aQuien = asesorFinal ?? conv.campanias?.asignado_a ?? null
        if (aQuien) {
          await db.from('notificaciones').insert({
            user_id: aQuien, tipo: 'lead_caliente', cliente_id: conv.cliente_id ?? null,
            titulo: `🚨 Requiere atención · ${conv.nombre ?? 'Cliente'}`,
            mensaje: `${conv.nombre ?? 'Un cliente'}: el bot ya no supo cómo seguir y le dijo que lo vas a contactar. Último mensaje: "${String(mensaje).slice(0, 120)}"`,
            accion_url: `/(prospectador)/platica-bot?conv=${conv.id}`, leida: false, push_enviado: false,
          })
        }
      }
    }

    return json({
      estado, motivo, asignadoA, revision,
      mensajes: [texto], perfil, propiedades: mostrar, accion, cita,
      encontradas: props.length, modelo: r?.modelo ?? 'respaldo', asesor, campania, uso,
      cliente: cliente ? { id: cliente.id, nombre: cliente.nombre } : null,
    })
  } catch (e) {
    console.error('[bot-campania]', e)
    return json({ error: e instanceof Error ? e.message : String(e) }, 500)
  }
})

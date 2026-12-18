// Proceso de fondo de "Enviar a Valera".
//
// · Consulta Valera (Supabase) con la sesión de la app. La sesión la copia
//   valera.js desde la pestaña de Valera: aquí NUNCA se refresca, porque
//   Supabase rota el refresh_token en cada uso y refrescar desde dos lados
//   cerraría la sesión de la app. Si caducó, se pide abrir Valera.
// · Captura varias fichas seguidas (envío masivo): abre cada una en una
//   pestaña de fondo, espera a que easybroker.js mande su código y la cierra.
// · Guarda los anuncios en una cola que valera.js entrega a "Nueva propiedad".

const SUPA = 'https://ystxicgrryyzhrxinsbq.supabase.co'
const ANON = 'sb_publishable_vWpgej-J549DakTpiXRZYA_ceu_y9rl'
const APP = 'https://valeraapp.valerarealestate.com'
const RUTA_FICHA = /\/(?:listings|agent\/(?:mls_)?properties)\/([^/?#]+)/
const MAX_COLA = 20
const ESPERA_FICHA_MIN = 3

class SinSesion extends Error {}

async function token() {
  const { valeraSesion: s } = await chrome.storage.local.get('valeraSesion')
  if (!s?.token || !s.expira || s.expira * 1000 < Date.now() + 30_000) throw new SinSesion('sin sesión')
  return s.token
}

async function rest(ruta, opciones = {}) {
  const r = await fetch(`${SUPA}/rest/v1/${ruta}`, {
    ...opciones,
    headers: {
      apikey: ANON,
      Authorization: `Bearer ${await token()}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
      ...(opciones.headers ?? {}),
    },
  })
  if (r.status === 401) throw new SinSesion('sesión vencida')
  if (!r.ok) throw new Error(`Valera respondió ${r.status}: ${(await r.text()).slice(0, 200)}`)
  return r.json()
}

// Propiedades de Valera que vienen de estas fichas: por el link guardado
// (url_origen, en cualquiera de sus formas /listings/ o /agent/…) o por el ID
// de EasyBroker de las que Valera mismo publicó allá.
async function buscar(slugs, ebIds) {
  slugs = [...new Set(slugs)].filter(s => /^[a-z0-9-]{4,200}$/i.test(s))
  ebIds = [...new Set(ebIds)].filter(s => /^EB-[A-Z0-9]{3,12}$/i.test(s))
  const filas = []
  for (let i = 0; i < Math.max(slugs.length, 1); i += 25) {
    const parte = slugs.slice(i, i + 25)
    const condiciones = parte.map(s => `url_origen.ilike.*${s}*`)
    if (i === 0 && ebIds.length) condiciones.push(`easybroker_id.in.(${ebIds.join(',')})`)
    if (!condiciones.length) break
    const sel = 'id,codigo,titulo,precio,estado,operacion,url_origen,easybroker_id'
    filas.push(...await rest(`propiedades?select=${sel}&or=(${encodeURIComponent(condiciones.join(','))})`))
  }
  const porSlug = {}, porEbId = {}
  for (const f of filas) {
    // El ilike es un "contiene": aquí se exige el slug EXACTO, para que
    // "casa-en-venta" no se confunda con "casa-en-venta-2".
    const s = String(f.url_origen ?? '').match(RUTA_FICHA)?.[1]
    if (s && slugs.includes(s) && (!porSlug[s] || f.estado === 'disponible')) porSlug[s] = f
    if (f.easybroker_id) porEbId[f.easybroker_id] = f
  }
  return { porSlug, porEbId }
}

// Propiedades de Valera que vienen de inmuebles de TuHabi, por su número de
// inmueble (NID) dentro del link guardado: tuficha.mx/inmueble/<NID>,
// tuficha.mx/…?inmueble_id=<NID> o brokers.tuhabi.mx/propiedad/<NID>.
const NID_EN_LINK = /(?:tuficha\.mx\/.*?inmueble[_/]|inmueble_id=|tuhabi\.mx\/propiedad\/)(\d+)(?!\d)/i
async function buscarHabi(nids) {
  nids = [...new Set(nids.map(String))].filter(n => /^\d{3,12}$/.test(n))
  const filas = []
  for (let i = 0; i < nids.length; i += 25) {
    const condiciones = nids.slice(i, i + 25).map(n => `url_origen.ilike.*${n}*`)
    const sel = 'id,codigo,titulo,precio,estado,operacion,url_origen'
    filas.push(...await rest(`propiedades?select=${sel}&or=(${encodeURIComponent(condiciones.join(','))})`))
  }
  const porNid = {}
  for (const f of filas) {
    // El ilike es un "contiene": aquí se exige que sea ESE inmueble.
    const n = String(f.url_origen ?? '').match(NID_EN_LINK)?.[1]
    if (n && nids.includes(n) && (!porNid[n] || f.estado === 'disponible')) porNid[n] = f
  }
  return { porNid }
}

// Solo se dejan cambiar precio y estado; el permiso lo decide la base (RLS).
async function actualizar(id, cambios) {
  const permitido = {}
  if (typeof cambios?.precio === 'number' && cambios.precio > 0) permitido.precio = cambios.precio
  if (['disponible', 'vendida', 'rentada'].includes(cambios?.estado)) permitido.estado = cambios.estado
  if (!id || !Object.keys(permitido).length) throw new Error('Nada que cambiar')
  const filas = await rest(`propiedades?id=eq.${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(permitido) })
  if (!filas.length) throw new Error('Tu cuenta no tiene permiso para cambiar esta propiedad')
  return { propiedad: filas[0] }
}

// ── Cola de anuncios para "Nueva propiedad" ─────────────────────────────────
async function aCola(item, alFrente = false) {
  const { valeraCola: cola = [] } = await chrome.storage.local.get('valeraCola')
  const sinRepetir = cola.filter(d => d.url !== item.url)
  alFrente ? sinRepetir.unshift(item) : sinRepetir.push(item)
  await chrome.storage.local.set({ valeraCola: sinRepetir })
}

// Un anuncio llega con el código de la página (EasyBroker) o solo con su link
// (porLink: TuHabi), y puede decir de qué inmobiliaria es.
const itemDeCola = m => ({
  html: m.html, url: m.url, ts: Date.now(),
  ...(m.porLink ? { porLink: true } : {}),
  ...(m.inmobiliaria ? { inmobiliaria: String(m.inmobiliaria) } : {}),
})

// La app se abre JUSTO A LA DERECHA de la pestaña desde la que se envió, no al
// final de todas. Si esa pestaña ya no existe, se abre como siempre.
async function abrirApp(origenId) {
  const url = `${APP}/nueva-propiedad`
  const origen = origenId != null ? await chrome.tabs.get(origenId).catch(() => null) : null
  if (!origen) return chrome.tabs.create({ url, active: true })
  return chrome.tabs.create({ url, active: true, windowId: origen.windowId, index: origen.index + 1, openerTabId: origen.id })
}

// ── Captura masiva ──────────────────────────────────────────────────────────
const estado = async () => (await chrome.storage.local.get('valeraCaptura')).valeraCaptura ?? null
const guardarEstado = c => chrome.storage.local.set({ valeraCaptura: c })

async function encolar(urls, origenId) {
  const actual = await estado()
  if (actual && !actual.terminado) throw new Error('Ya hay un envío en curso')
  urls = [...new Set(urls)].slice(0, MAX_COLA)
  if (!urls.length) throw new Error('No hay fichas marcadas')
  await guardarEstado({ pendientes: urls, total: urls.length, hechas: 0, fallidas: 0, tabId: null, abrioApp: false, terminado: false, origenId: origenId ?? null })
  await siguiente()
  return { total: urls.length }
}

async function siguiente() {
  const c = await estado()
  if (!c || c.terminado) return
  const url = c.pendientes.shift()
  if (!url) {
    await guardarEstado({ ...c, tabId: null, terminado: true })
    chrome.alarms.clear('valera-captura')
    return
  }
  const tab = await chrome.tabs.create({ url, active: false })
  await guardarEstado({ ...c, tabId: tab.id })
  // Si la ficha no contesta (reto anti-bots, página caída…) se salta.
  chrome.alarms.create('valera-captura', { delayInMinutes: ESPERA_FICHA_MIN })
}

async function terminarFicha(tabId, item) {
  const c = await estado()
  if (!c || c.tabId !== tabId) return
  chrome.alarms.clear('valera-captura')
  if (item) await aCola(item)
  const nuevo = { ...c, tabId: null, hechas: c.hechas + (item ? 1 : 0), fallidas: c.fallidas + (item ? 0 : 1) }
  if (item && !c.abrioApp) { nuevo.abrioApp = true; abrirApp(c.origenId) }
  await guardarEstado(nuevo)
  chrome.tabs.remove(tabId).catch(() => {})
  await siguiente()
}

chrome.alarms.onAlarm.addListener(async a => {
  if (a.name !== 'valera-captura') return
  const c = await estado()
  if (c?.tabId != null) await terminarFicha(c.tabId, null)
})

chrome.tabs.onRemoved.addListener(async tabId => {
  const c = await estado()
  if (c?.tabId === tabId) await terminarFicha(tabId, null)
})

// ── Mensajes de easybroker.js ───────────────────────────────────────────────
async function manejar(m, sender) {
  switch (m?.tipo) {
    case 'buscar': return buscar(m.slugs ?? [], m.ebIds ?? [])
    case 'actualizar': return actualizar(m.id, m.cambios)
    case 'buscarHabi': return buscarHabi(m.nids ?? [])
    case 'enviarUna':
      await aCola(itemDeCola(m), true)
      await abrirApp(sender.tab?.id)
      return { ok: true }
    case 'encolar': return encolar(m.urls ?? [], sender.tab?.id)
    // Anuncios que se importan por su link (TuHabi): no hay que abrir fichas,
    // van directo a la cola.
    case 'encolarAnuncios': {
      const anuncios = (m.anuncios ?? []).filter(a => /^https:\/\//.test(a?.url ?? '')).slice(0, 30)
      if (!anuncios.length) throw new Error('No hay inmuebles marcados')
      for (const a of anuncios) await aCola(itemDeCola(a))
      await abrirApp(sender.tab?.id)
      return { total: anuncios.length }
    }
    case 'soyCaptura': {
      const c = await estado()
      return { captura: !!c && !c.terminado && c.tabId === sender.tab?.id }
    }
    case 'capturado':
      await terminarFicha(sender.tab?.id, m.html ? { html: m.html, url: m.url, ts: Date.now() } : null)
      return { ok: true }
    case 'cancelarEnvio': {
      const c = await estado()
      if (c?.tabId != null) chrome.tabs.remove(c.tabId).catch(() => {})
      if (c) await guardarEstado({ ...c, pendientes: [], tabId: null, terminado: true })
      return { ok: true }
    }
  }
  return { error: 'mensaje desconocido' }
}

chrome.runtime.onMessage.addListener((m, sender, responder) => {
  manejar(m, sender).then(responder, e => responder({ error: String(e?.message ?? e), sinSesion: e instanceof SinSesion }))
  return true
})

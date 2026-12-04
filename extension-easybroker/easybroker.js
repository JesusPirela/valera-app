// "Enviar a Valera" dentro de EasyBroker.
//
// En una FICHA:
//   · botón "Enviar a Valera" (importa esa propiedad);
//   · recuadro que dice si ya está en Valera, si el precio cambió (con botón
//     para actualizarlo) y si EasyBroker ya no la tiene disponible (con botón
//     para marcarla vendida/rentada).
// En un LISTADO: casilla en cada tarjeta, etiqueta "VR-…" en las que ya están
// en Valera, y botón para mandar las marcadas de una vez (se capturan una por
// una en pestañas de fondo y llegan a Valera como cola).

const APP = 'https://valeraapp.valerarealestate.com'
const RUTA_FICHA = /\/(?:listings|agent\/(?:mls_)?properties)\/([^/?#]+)/
const MAX_FOTOS = 20
const dormir = ms => new Promise(r => setTimeout(r, ms))
const pedir = (tipo, datos = {}) => chrome.runtime.sendMessage({ tipo, ...datos }).catch(e => ({ error: String(e?.message ?? e) }))
const pesos = n => '$' + Math.round(n).toLocaleString('es-MX')
// Los slugs de fichas son "casa-en-venta-…" o "eb-xj7241"; así no se toman
// por fichas los enlaces del menú como /agent/properties/new.
const slugDe = href => {
  try {
    const s = new URL(href, location.href).pathname.match(RUTA_FICHA)?.[1] ?? null
    return s && s.length >= 8 && /^[a-z0-9]+(?:-[a-z0-9]+)+$/i.test(s) ? s : null
  } catch { return null }
}
const repintarTarjetas = () => document.querySelectorAll('[data-valera-slug]').forEach(c => pintarTarjeta(c, c.dataset.valeraSlug))
const esPaginaDeFicha = () => RUTA_FICHA.test(location.pathname)
const esFicha = () => esPaginaDeFicha() && !!document.querySelector('[data-property-media-target="galleryImage"], img[src*="property_images/"]')

// ── Fotos ───────────────────────────────────────────────────────────────────
// La ficha solo trae 10 fotos; las demás las carga EasyBroker al tocar una
// foto de la galería (esa y las 5 siguientes). Se hace lo mismo, hasta la 20.
async function cargarFotos(alAvanzar) {
  const fotos = () => [...document.querySelectorAll('img[data-property-media-target="galleryImage"]')].slice(0, MAX_FOTOS)
  const lista = i => fotos()[i]?.hasAttribute('src')
  const total = fotos().length
  let abrioGaleria = false
  for (let i = 0; i < total; i++) {
    if (lista(i)) continue
    const disparador = document.querySelector(`[data-toggle-gallery="${i}"]`)
    if (!disparador) break
    disparador.click()
    abrioGaleria = true
    for (let t = 0; t < 30 && !lista(i); t++) await dormir(200)
    if (!lista(i)) break
    alAvanzar?.(`Cargando fotos… ${fotos().filter(f => f.hasAttribute('src')).length}/${total}`)
  }
  if (abrioGaleria) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
}

// ── Precio y disponibilidad ─────────────────────────────────────────────────
// EasyBroker pinta el precio DESPUÉS de cargar la página (aria-busy="true"
// mientras tanto, con "Consulte precio" de relleno): hay que esperarlo.
async function esperarPrecio() {
  for (let t = 0; t < 40; t++) {
    const slot = document.querySelector('[data-listing-price]')
    if (!slot || slot.getAttribute('aria-busy') !== 'true') return
    await dormir(200)
  }
}

function monto(texto) {
  const m = String(texto).match(/\$\s*([\d,]+(?:\.\d+)?)/)
  return { precio: m ? parseFloat(m[1].replace(/,/g, '')) : null, usd: /USD|US\$|d[oó]lar/i.test(texto) }
}

// Una ficha puede tener precio de venta y de renta a la vez.
function leerPrecios() {
  const bloques = [...document.querySelectorAll('[data-listing-price] .price, .listing__price .price')]
  const out = bloques.map(b => {
    const op = b.querySelector('.operation-type')?.textContent ?? ''
    return {
      operacion: /renta/i.test(op) ? 'renta' : /venta/i.test(op) ? 'venta' : null,
      ...monto(b.querySelector('.digits')?.textContent ?? b.textContent),
    }
  })
  if (out.some(p => p.precio)) return out
  // Otro diseño (panel de agente): el primer elemento de "precio" con un $.
  for (const e of document.querySelectorAll('[class*="price" i]')) {
    const m = monto(e.textContent)
    if (m.precio && e.textContent.length < 80) return [{ operacion: null, ...m }]
  }
  return []
}

function precioPara(operacion) {
  const ps = leerPrecios().filter(p => p.precio && !p.usd)
  return (ps.find(p => p.operacion === operacion) ?? ps.find(p => !p.operacion) ?? null)?.precio ?? null
}

// Solo se mira en encabezados, precio y avisos: la descripción puede decir
// "recién remodelada, nunca rentada" y no por eso está fuera del mercado.
function pareceNoDisponible() {
  const zonas = [...document.querySelectorAll('h1, h2, [data-listing-price], [class*="status" i], [class*="badge" i], [class*="alert" i], [role="alert"]')]
    .filter(e => !e.closest('#valera-panel, #valera-barra'))
  const t = zonas.map(e => e.textContent).join(' ') + ' ' + document.title
  if (/ya\s+no\s+est[aá]\s+disponible|no\s+disponible|\bvendid[ao]\b|\brentad[ao]\b|suspendid[ao]|pausad[ao]|dad[ao]\s+de\s+baja/i.test(t)) return true
  if (esPaginaDeFicha() && !esFicha() &&
      /no\s+est[aá]\s+disponible|ya\s+no\s+existe|no\s+encontramos|p[aá]gina\s+no\s+encontrada/i.test(document.body.innerText)) return true
  return false
}

// ── Elementos en pantalla ───────────────────────────────────────────────────
const ESTILO_BOTON = 'border:0;border-radius:18px;padding:7px 12px;font:700 13px system-ui,sans-serif;cursor:pointer;'

function boton(texto, fondo, alClic) {
  const b = document.createElement('button')
  b.textContent = texto
  b.style.cssText = ESTILO_BOTON + `background:${fondo};color:#fff;margin:6px 6px 0 0`
  b.onclick = async e => {
    e.preventDefault(); e.stopPropagation()
    b.disabled = true
    try { await alClic(b) } finally { b.disabled = false }
  }
  return b
}

function panel() {
  let p = document.getElementById('valera-panel')
  if (!p) {
    p = document.createElement('div')
    p.id = 'valera-panel'
    p.style.cssText = 'position:fixed;right:20px;bottom:76px;z-index:2147483647;max-width:330px;padding:12px 14px;' +
      'border-radius:14px;background:#0f2b30;color:#e8f3f4;font:500 13px/1.4 system-ui,sans-serif;box-shadow:0 6px 20px rgba(0,0,0,.35)'
    document.body.appendChild(p)
  }
  return p
}

function linea(p, html, color = '#e8f3f4') {
  const d = document.createElement('div')
  d.style.cssText = `color:${color};margin-top:6px`
  d.innerHTML = html
  p.appendChild(d)
  return d
}

function mensajePanel(texto, color) {
  const p = panel()
  p.replaceChildren()
  linea(p, texto, color).style.marginTop = '0'
}

// ── Ficha ───────────────────────────────────────────────────────────────────
async function revisarFicha() {
  const slug = slugDe(location.href)
  if (!slug) return
  mensajePanel('Buscando en Valera…', '#9cc3c8')
  const ebId = document.body.innerText.match(/ID:\s*(EB-[A-Z0-9]+)/i)?.[1]?.toUpperCase()
  const r = await pedir('buscar', { slugs: [slug], ebIds: ebId ? [ebId] : [] })
  if (r?.sinSesion) return mensajePanel('Abre Valera en otra pestaña (con tu sesión iniciada) para saber si ya la tienes.', '#f5c26b')
  if (r?.error) return mensajePanel('No se pudo revisar en Valera.', '#f5a3a3')
  const prop = r.porSlug?.[slug] ?? (ebId ? r.porEbId?.[ebId] : null)
  if (!prop) return mensajePanel('Todavía no está en Valera.', '#9cc3c8')
  await pintarPanel(prop)
}

async function pintarPanel(prop) {
  const p = panel()
  p.replaceChildren()
  const enc = linea(p, `<b>✓ Ya está en Valera · ${prop.codigo ?? ''}</b>`, '#7ee2a8')
  enc.style.marginTop = '0'
  const estadoTxt = prop.estado === 'disponible' ? '' : ` · <b>${prop.estado}</b> en Valera`
  linea(p, `${prop.titulo ?? ''}${estadoTxt}`, '#9cc3c8')
  const acciones = document.createElement('div')
  acciones.appendChild(boton('Abrir en Valera', '#1a6470', () => window.open(`${APP}/editar-propiedad?id=${prop.id}`, '_blank')))
  p.appendChild(acciones)

  // 2) Precio distinto
  await esperarPrecio()
  const precioEB = precioPara(prop.operacion)
  if (precioEB && prop.precio && Math.round(precioEB) !== Math.round(Number(prop.precio))) {
    const bajo = precioEB < Number(prop.precio)
    linea(p, `<b>${bajo ? '↓ Bajó' : '↑ Subió'} de precio</b> en EasyBroker: ${pesos(Number(prop.precio))} → <b>${pesos(precioEB)}</b>`, '#f5c26b')
    const fila = document.createElement('div')
    fila.appendChild(boton(`Actualizar a ${pesos(precioEB)}`, '#b7791f', async b => {
      b.textContent = 'Actualizando…'
      const res = await pedir('actualizar', { id: prop.id, cambios: { precio: precioEB } })
      if (res?.error) { b.textContent = res.sinSesion ? 'Abre Valera y reintenta' : 'No se pudo'; alert(`Valera: ${res.error}`); return }
      await pintarPanel(res.propiedad)
    }))
    p.appendChild(fila)
  }

  // 3) Ya no disponible en EasyBroker pero sí en Valera
  if (prop.estado === 'disponible' && pareceNoDisponible()) {
    linea(p, '<b>⚠ EasyBroker ya no la muestra disponible</b>, pero en Valera sigue activa.', '#f5a3a3')
    const fila = document.createElement('div')
    const marcar = estado => async b => {
      b.textContent = 'Guardando…'
      const res = await pedir('actualizar', { id: prop.id, cambios: { estado } })
      if (res?.error) { b.textContent = 'No se pudo'; alert(`Valera: ${res.error}`); return }
      await pintarPanel(res.propiedad)
    }
    if (prop.operacion !== 'renta') fila.appendChild(boton('Marcar vendida', '#a83a3a', marcar('vendida')))
    if (prop.operacion !== 'venta') fila.appendChild(boton('Marcar rentada', '#a83a3a', marcar('rentada')))
    p.appendChild(fila)
  }
}

function ponerBotonFicha() {
  if (document.getElementById('valera-enviar')) return
  const b = document.createElement('button')
  b.id = 'valera-enviar'
  b.textContent = 'Enviar a Valera'
  b.style.cssText = 'position:fixed;right:20px;bottom:20px;z-index:2147483647;padding:12px 18px;' +
    'border:0;border-radius:24px;background:#1a6470;color:#fff;font:700 15px system-ui,sans-serif;' +
    'box-shadow:0 4px 14px rgba(0,0,0,.3);cursor:pointer'
  b.onclick = async () => {
    b.disabled = true
    b.textContent = 'Cargando fotos…'
    try {
      await cargarFotos(t => { b.textContent = t })
      await esperarPrecio()
      b.textContent = 'Enviando…'
      const r = await pedir('enviarUna', { html: document.documentElement.outerHTML, url: location.href })
      b.textContent = r?.error ? 'No se pudo enviar' : 'Enviado ✓'
    } catch {
      b.textContent = 'No se pudo enviar'
    }
    setTimeout(() => { b.disabled = false; b.textContent = 'Enviar a Valera' }, 4000)
  }
  document.body.appendChild(b)
}

// Pestaña abierta por un envío masivo: cargar fotos, mandar el código y listo
// (el proceso de fondo la cierra).
async function capturarSiToca() {
  const { captura } = await pedir('soyCaptura')
  if (!captura) return false
  for (let t = 0; t < 75 && !esFicha(); t++) await dormir(200)
  if (!esFicha()) { await pedir('capturado', {}); return true }
  await cargarFotos()
  await esperarPrecio()
  await pedir('capturado', { html: document.documentElement.outerHTML, url: location.href.split(/[?#]/)[0] })
  return true
}

// ── Listados ────────────────────────────────────────────────────────────────
const marcadas = new Map()   // slug → url de la ficha
const yaEnValera = {}        // slug → propiedad (o null si no está)

function tarjetaDe(a, slug) {
  let el = a
  for (let i = 0; i < 6 && el.parentElement; i++) {
    const padre = el.parentElement
    const otras = [...padre.querySelectorAll('a[href]')].some(x => { const s = slugDe(x.href); return s && s !== slug })
    if (otras) break
    el = padre
    if (el.querySelector('img') && el.getBoundingClientRect().height > 120) break
  }
  return el
}

function pintarTarjeta(card, slug) {
  let marca = card.querySelector(':scope > .valera-marca')
  if (!marca) {
    if (getComputedStyle(card).position === 'static') card.style.position = 'relative'
    marca = document.createElement('div')
    marca.className = 'valera-marca'
    marca.style.cssText = 'position:absolute;top:8px;left:8px;z-index:20;padding:5px 9px;border-radius:14px;' +
      'font:700 12px system-ui,sans-serif;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.3);user-select:none'
    marca.addEventListener('click', e => {
      e.preventDefault(); e.stopPropagation()
      const prop = yaEnValera[slug]
      if (prop) { window.open(`${APP}/editar-propiedad?id=${prop.id}`, '_blank'); return }
      if (marcadas.has(slug)) marcadas.delete(slug)
      else marcadas.set(slug, card.dataset.valeraUrl)
      pintarTarjeta(card, slug)
      pintarBarra()
    }, true)
    card.appendChild(marca)
  }
  const prop = yaEnValera[slug]
  if (prop) {
    marca.textContent = `✓ ${prop.codigo ?? 'En Valera'}`
    marca.title = 'Ya está en Valera (clic para abrirla)'
    marca.style.background = '#1f7a4d'; marca.style.color = '#fff'
  } else {
    const si = marcadas.has(slug)
    marca.textContent = si ? '☑ Enviar a Valera' : '☐ Valera'
    marca.title = 'Marcar para enviar a Valera'
    marca.style.background = si ? '#1a6470' : 'rgba(255,255,255,.92)'
    marca.style.color = si ? '#fff' : '#1a6470'
  }
}

let barraEstado = null
function pintarBarra() {
  let b = document.getElementById('valera-barra')
  const enCurso = barraEstado && !barraEstado.terminado
  if (!marcadas.size && !barraEstado) { b?.remove(); return }
  if (!b) {
    b = document.createElement('div')
    b.id = 'valera-barra'
    b.style.cssText = 'position:fixed;right:20px;bottom:20px;z-index:2147483647;display:flex;gap:8px;align-items:center;' +
      'padding:10px 12px;border-radius:24px;background:#0f2b30;color:#e8f3f4;font:600 13px system-ui,sans-serif;box-shadow:0 4px 14px rgba(0,0,0,.35)'
    document.body.appendChild(b)
  }
  b.replaceChildren()
  const txt = document.createElement('span')
  if (enCurso) {
    txt.textContent = `Enviando a Valera… ${barraEstado.hechas + barraEstado.fallidas}/${barraEstado.total}`
    b.append(txt, boton('Cancelar', '#a83a3a', () => pedir('cancelarEnvio')))
  } else if (barraEstado?.terminado && !marcadas.size) {
    txt.textContent = `✓ ${barraEstado.hechas} enviadas a Valera` + (barraEstado.fallidas ? ` · ${barraEstado.fallidas} no se pudieron` : '')
    b.append(txt, boton('Cerrar', '#1a6470', async () => { barraEstado = null; await chrome.storage.local.remove('valeraCaptura'); pintarBarra() }))
  } else {
    txt.textContent = `${marcadas.size} marcada${marcadas.size === 1 ? '' : 's'}`
    b.append(txt,
      boton(`Enviar ${marcadas.size} a Valera`, '#1a6470', async () => {
        const r = await pedir('encolar', { urls: [...marcadas.values()] })
        if (r?.error) { alert(`Valera: ${r.error}`); return }
        marcadas.clear()
        repintarTarjetas()
        pintarBarra()
      }),
      boton('Quitar', '#4a5a5d', () => { marcadas.clear(); repintarTarjetas(); pintarBarra() }))
    if (marcadas.size > 20) txt.textContent += ' (se mandan las primeras 20)'
  }
}

chrome.storage.onChanged.addListener(cambios => {
  if (!cambios.valeraCaptura) return
  barraEstado = cambios.valeraCaptura.newValue ?? null
  if (!esPaginaDeFicha()) pintarBarra()
})

async function marcarTarjetas() {
  const nuevas = []
  for (const a of document.querySelectorAll('a[href]')) {
    if (a.closest('#valera-panel, #valera-barra, .valera-marca')) continue
    const slug = slugDe(a.href)
    if (!slug || document.querySelector(`[data-valera-slug="${CSS.escape(slug)}"]`)) continue
    const card = tarjetaDe(a, slug)
    card.dataset.valeraSlug = slug
    card.dataset.valeraUrl = a.href.split(/[?#]/)[0]
    pintarTarjeta(card, slug)
    if (!(slug in yaEnValera)) nuevas.push(slug)
  }
  if (!nuevas.length) return
  nuevas.forEach(s => { yaEnValera[s] = null })
  const r = await pedir('buscar', { slugs: nuevas })
  if (r?.error) return
  for (const s of nuevas) {
    if (!r.porSlug?.[s]) continue
    yaEnValera[s] = r.porSlug[s]
    marcadas.delete(s)
    const card = document.querySelector(`[data-valera-slug="${CSS.escape(s)}"]`)
    if (card) pintarTarjeta(card, s)
  }
  pintarBarra()
}

// ── Arranque ────────────────────────────────────────────────────────────────
let ultimaUrl = null
let modoCaptura = false

async function alCambiar() {
  if (modoCaptura) return
  // EasyBroker navega sin recargar (Turbo): si cambió la dirección, se
  // vuelve a revisar como página nueva.
  if (location.href !== ultimaUrl) {
    ultimaUrl = location.href
    document.getElementById('valera-panel')?.remove()
    document.getElementById('valera-enviar')?.remove()
    if (esPaginaDeFicha()) {
      for (let t = 0; t < 25 && !esFicha() && !pareceNoDisponible(); t++) await dormir(200)
      if (esFicha()) ponerBotonFicha()
      revisarFicha()
      return
    }
  }
  if (esPaginaDeFicha()) { if (esFicha()) ponerBotonFicha(); return }
  marcarTarjetas()
}

;(async () => {
  barraEstado = (await chrome.storage.local.get('valeraCaptura')).valeraCaptura ?? null
  modoCaptura = esPaginaDeFicha() && await capturarSiToca()
  if (modoCaptura) return
  alCambiar()
  let t = null
  new MutationObserver(() => { clearTimeout(t); t = setTimeout(alCambiar, 400) })
    .observe(document.documentElement, { childList: true, subtree: true })
})()

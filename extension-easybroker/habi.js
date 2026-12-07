// "Enviar a Valera" dentro del portal de brokers de TuHabi (brokers.tuhabi.mx).
//
// Hace lo mismo que en EasyBroker, con una diferencia: aquí no se copia la
// página. Cada inmueble de TuHabi tiene su ficha pública en
// tuficha.mx/inmueble/<NID>, que Valera ya sabe importar con fotos y datos,
// así que a Valera solo se le manda ese link. Por eso el envío de varios es
// inmediato (no se abren pestañas).
//
// El NID y el precio de cada tarjeta y de la ficha los deja escritos
// habi-main.js en atributos data-valera-nid / data-valera-precio.
//
// En una FICHA (/propiedad/<NID>): botón "Enviar a Valera" y recuadro con
// "ya está en Valera", cambio de precio y "TuHabi ya no la tiene disponible".
// En el INVENTARIO (y favoritos, etc.): etiqueta en cada tarjeta y botón para
// mandar las marcadas.

const APP = 'https://valeraapp.valerarealestate.com'
const RUTA_FICHA = /^\/propiedad\/(\d+)/
const MAX_ENVIO = 30
const INMOBILIARIA = 'TuHabi'
const dormir = ms => new Promise(r => setTimeout(r, ms))
const pedir = (tipo, datos = {}) => chrome.runtime.sendMessage({ tipo, ...datos }).catch(e => ({ error: String(e?.message ?? e) }))
const pesos = n => '$' + Math.round(n).toLocaleString('es-MX')
const linkPublico = nid => `https://tuficha.mx/inmueble/${nid}`
const nidDeLaRuta = () => location.pathname.match(RUTA_FICHA)?.[1] ?? null
const anuncio = nid => ({ url: linkPublico(nid), porLink: true, inmobiliaria: INMOBILIARIA })

// ── Elementos en pantalla (mismo aspecto que en EasyBroker) ─────────────────
const ESTILO_BOTON = 'border:0;border-radius:18px;padding:7px 12px;font:700 13px system-ui,sans-serif;cursor:pointer;'

function boton(texto, fondo, alClic) {
  const b = document.createElement('button')
  b.type = 'button'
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
const ficha = () => document.querySelector('[data-testid="property-detail"]')
// "No encontramos este inmueble · pudo darse de baja" (u otro aviso del portal
// en lugar de la ficha).
const avisoEnLugarDeFicha = () => document.querySelector('[data-testid="detail-state"]')?.textContent ?? ''

function precioHabi() {
  const n = Number(ficha()?.dataset.valeraPrecio)
  if (n > 0) return n
  // Si habi-main.js no alcanzó a leerlo: el precio tal como se ve.
  const m = (document.querySelector('[data-testid="price-card"] .price__value')?.textContent ?? '').match(/\$\s*([\d,]+)/)
  return m ? Number(m[1].replace(/,/g, '')) : null
}

// Solo las etiquetas de estado de la ficha, no la descripción.
function pareceNoDisponible() {
  if (/no\s+encontramos\s+este\s+inmueble|darse\s+de\s+baja/i.test(avisoEnLugarDeFicha())) return true
  const etiquetas = document.querySelector('[data-testid="status-strip"]')?.textContent ?? ''
  return /\bvendid[ao]\b|\binactiv[ao]\b/i.test(etiquetas)
}

async function revisarFicha(nid) {
  mensajePanel('Buscando en Valera…', '#9cc3c8')
  const r = await pedir('buscarHabi', { nids: [nid] })
  if (r?.sinSesion) return mensajePanel('Abre Valera en otra pestaña (con tu sesión iniciada) para saber si ya la tienes.', '#f5c26b')
  if (r?.error) return mensajePanel('No se pudo revisar en Valera.', '#f5a3a3')
  const prop = r.porNid?.[nid]
  if (!prop) return mensajePanel('Todavía no está en Valera.', '#9cc3c8')
  pintarPanel(prop)
}

function pintarPanel(prop) {
  const p = panel()
  p.replaceChildren()
  linea(p, `<b>✓ Ya está en Valera · ${prop.codigo ?? ''}</b>`, '#7ee2a8').style.marginTop = '0'
  const estadoTxt = prop.estado === 'disponible' ? '' : ` · <b>${prop.estado}</b> en Valera`
  linea(p, `${prop.titulo ?? ''}${estadoTxt}`, '#9cc3c8')
  const acciones = document.createElement('div')
  acciones.appendChild(boton('Abrir en Valera', '#1a6470', () => window.open(`${APP}/editar-propiedad?id=${prop.id}`, '_blank')))
  p.appendChild(acciones)

  // Precio distinto (TuHabi solo vende).
  const precio = precioHabi()
  if (precio && prop.precio && prop.operacion !== 'renta' && Math.round(precio) !== Math.round(Number(prop.precio))) {
    const bajo = precio < Number(prop.precio)
    linea(p, `<b>${bajo ? '↓ Bajó' : '↑ Subió'} de precio</b> en TuHabi: ${pesos(Number(prop.precio))} → <b>${pesos(precio)}</b>`, '#f5c26b')
    const fila = document.createElement('div')
    fila.appendChild(boton(`Actualizar a ${pesos(precio)}`, '#b7791f', async b => {
      b.textContent = 'Actualizando…'
      const res = await pedir('actualizar', { id: prop.id, cambios: { precio } })
      if (res?.error) { b.textContent = res.sinSesion ? 'Abre Valera y reintenta' : 'No se pudo'; alert(`Valera: ${res.error}`); return }
      pintarPanel(res.propiedad)
    }))
    p.appendChild(fila)
  }

  // Ya no disponible en TuHabi pero sí en Valera.
  if (prop.estado === 'disponible' && pareceNoDisponible()) {
    linea(p, '<b>⚠ TuHabi ya no la muestra disponible</b>, pero en Valera sigue activa.', '#f5a3a3')
    const fila = document.createElement('div')
    fila.appendChild(boton('Marcar vendida', '#a83a3a', async b => {
      b.textContent = 'Guardando…'
      const res = await pedir('actualizar', { id: prop.id, cambios: { estado: 'vendida' } })
      if (res?.error) { b.textContent = 'No se pudo'; alert(`Valera: ${res.error}`); return }
      pintarPanel(res.propiedad)
    }))
    p.appendChild(fila)
  }
}

function ponerBotonFicha(nid) {
  if (document.getElementById('valera-enviar')) return
  const b = document.createElement('button')
  b.id = 'valera-enviar'
  b.type = 'button'
  b.textContent = 'Enviar a Valera'
  b.style.cssText = 'position:fixed;right:20px;bottom:20px;z-index:2147483647;padding:12px 18px;' +
    'border:0;border-radius:24px;background:#1a6470;color:#fff;font:700 15px system-ui,sans-serif;' +
    'box-shadow:0 4px 14px rgba(0,0,0,.3);cursor:pointer'
  b.onclick = async () => {
    b.disabled = true
    b.textContent = 'Enviando…'
    const r = await pedir('enviarUna', anuncio(nid))
    b.textContent = r?.error ? 'No se pudo enviar' : 'Enviado ✓'
    setTimeout(() => { b.disabled = false; b.textContent = 'Enviar a Valera' }, 4000)
  }
  document.body.appendChild(b)
}

// ── Inventario ──────────────────────────────────────────────────────────────
const marcadas = new Set()   // NIDs
const yaEnValera = {}        // NID → propiedad (o null si no está)

function pintarTarjeta(card) {
  const nid = card.dataset.valeraNid
  let marca = card.querySelector(':scope > .valera-marca')
  if (!marca) {
    if (getComputedStyle(card).position === 'static') card.style.position = 'relative'
    marca = document.createElement('div')
    marca.className = 'valera-marca'
    marca.style.cssText = 'position:absolute;top:8px;left:8px;z-index:20;padding:5px 9px;border-radius:14px;' +
      'font:700 12px system-ui,sans-serif;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.3);user-select:none'
    // El clic en la tarjeta abre la ficha: la etiqueta no debe dejarlo pasar.
    const parar = e => { e.preventDefault(); e.stopPropagation() }
    marca.addEventListener('mousedown', parar, true)
    marca.addEventListener('click', e => {
      parar(e)
      const n = card.dataset.valeraNid   // el de ahora: la tarjeta pudo cambiar de inmueble
      const prop = yaEnValera[n]
      if (prop) { window.open(`${APP}/editar-propiedad?id=${prop.id}`, '_blank'); return }
      marcadas.has(n) ? marcadas.delete(n) : marcadas.add(n)
      pintarTarjeta(card)
      pintarBarra()
    }, true)
    card.appendChild(marca)
  }
  const prop = yaEnValera[nid]
  if (prop) {
    marca.textContent = `✓ ${prop.codigo ?? 'En Valera'}`
    marca.title = 'Ya está en Valera (clic para abrirla)'
    marca.style.background = '#1f7a4d'; marca.style.color = '#fff'
  } else {
    const si = marcadas.has(nid)
    marca.textContent = si ? '☑ Enviar a Valera' : '☐ Valera'
    marca.title = 'Marcar para enviar a Valera'
    marca.style.background = si ? '#1a6470' : 'rgba(255,255,255,.92)'
    marca.style.color = si ? '#fff' : '#1a6470'
  }
  marca.dataset.nid = nid
}

let ultimoEnvio = null   // { total } del último envío, para el letrero
function pintarBarra() {
  let b = document.getElementById('valera-barra')
  if (!marcadas.size && !ultimoEnvio) { b?.remove(); return }
  if (!b) {
    b = document.createElement('div')
    b.id = 'valera-barra'
    b.style.cssText = 'position:fixed;right:20px;bottom:20px;z-index:2147483647;display:flex;gap:8px;align-items:center;' +
      'padding:10px 12px;border-radius:24px;background:#0f2b30;color:#e8f3f4;font:600 13px system-ui,sans-serif;box-shadow:0 4px 14px rgba(0,0,0,.35)'
    document.body.appendChild(b)
  }
  b.replaceChildren()
  const txt = document.createElement('span')
  if (!marcadas.size) {
    txt.textContent = `✓ ${ultimoEnvio.total} enviada${ultimoEnvio.total === 1 ? '' : 's'} a Valera`
    b.append(txt, boton('Cerrar', '#1a6470', () => { ultimoEnvio = null; pintarBarra() }))
    return
  }
  txt.textContent = `${marcadas.size} marcada${marcadas.size === 1 ? '' : 's'}`
  if (marcadas.size > MAX_ENVIO) txt.textContent += ` (se mandan las primeras ${MAX_ENVIO})`
  b.append(txt,
    boton(`Enviar ${Math.min(marcadas.size, MAX_ENVIO)} a Valera`, '#1a6470', async () => {
      const nids = [...marcadas].slice(0, MAX_ENVIO)
      const r = await pedir('encolarAnuncios', { anuncios: nids.map(anuncio) })
      if (r?.error) { alert(`Valera: ${r.error}`); return }
      nids.forEach(n => marcadas.delete(n))
      ultimoEnvio = { total: nids.length }
      repintarTarjetas()
      pintarBarra()
    }),
    boton('Quitar', '#4a5a5d', () => { marcadas.clear(); repintarTarjetas(); pintarBarra() }))
}

const repintarTarjetas = () => document.querySelectorAll('[data-valera-nid]').forEach(c => { if (!c.matches('[data-testid="property-detail"]')) pintarTarjeta(c) })

async function marcarTarjetas() {
  const nuevas = []
  for (const card of document.querySelectorAll('[data-valera-nid]')) {
    if (card.matches('[data-testid="property-detail"]')) continue
    const nid = card.dataset.valeraNid
    const marca = card.querySelector(':scope > .valera-marca')
    if (!marca || marca.dataset.nid !== nid) pintarTarjeta(card)
    if (!(nid in yaEnValera)) nuevas.push(nid)
  }
  if (!nuevas.length) return
  nuevas.forEach(n => { yaEnValera[n] = null })
  const r = await pedir('buscarHabi', { nids: nuevas })
  if (r?.error) return
  for (const n of nuevas) {
    if (!r.porNid?.[n]) continue
    yaEnValera[n] = r.porNid[n]
    marcadas.delete(n)
  }
  repintarTarjetas()
  pintarBarra()
}

// ── Arranque ────────────────────────────────────────────────────────────────
// El portal es una sola página (React): se cambia de pantalla sin recargar.
let ultimaUrl = null

async function alCambiar() {
  const nid = nidDeLaRuta()
  if (location.href !== ultimaUrl) {
    ultimaUrl = location.href
    document.getElementById('valera-panel')?.remove()
    document.getElementById('valera-enviar')?.remove()
    if (nid) {
      // Espera a que cargue la ficha (o el aviso de que ya no existe).
      for (let t = 0; t < 50 && !ficha()?.dataset.valeraNid && !avisoEnLugarDeFicha(); t++) await dormir(200)
      if (nidDeLaRuta() !== nid) return
      if (ficha()) ponerBotonFicha(nid)
      revisarFicha(nid)
      return
    }
  }
  if (nid) { if (ficha()) ponerBotonFicha(nid); return }
  marcarTarjetas()
}

alCambiar()
let espera = null
new MutationObserver(() => { clearTimeout(espera); espera = setTimeout(alCambiar, 400) })
  .observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-valera-nid'] })

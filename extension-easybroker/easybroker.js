// Botón "Enviar a Valera" en las fichas de EasyBroker.
const APP = 'https://valeraapp.valerarealestate.com/nueva-propiedad'

function esFicha() {
  return /\/(listings|agent\/(mls_)?properties)\/[^/]+/.test(location.pathname) &&
    /property_images\//.test(document.documentElement.innerHTML)
}

// La ficha solo trae 10 fotos; las demás las carga EasyBroker al tocar una
// foto de la galería (esa y las 5 siguientes). Se hace lo mismo, hasta la 20.
const MAX_FOTOS = 20
const dormir = ms => new Promise(r => setTimeout(r, ms))

async function cargarFotos(b) {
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
    b.textContent = `Cargando fotos… ${fotos().filter(f => f.hasAttribute('src')).length}/${total}`
  }
  if (abrioGaleria) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
}

function ponerBoton() {
  if (document.getElementById('valera-enviar') || !esFicha()) return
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
      await cargarFotos(b)
      b.textContent = 'Enviando…'
      await chrome.storage.local.set({
        valeraImport: { html: document.documentElement.outerHTML, url: location.href, ts: Date.now() },
      })
      window.open(APP, '_blank')
      b.textContent = 'Enviado ✓'
    } catch (e) {
      b.textContent = 'No se pudo enviar'
    }
    setTimeout(() => { b.disabled = false; b.textContent = 'Enviar a Valera' }, 4000)
  }
  document.body.appendChild(b)
}

ponerBoton()
new MutationObserver(ponerBoton).observe(document.documentElement, { childList: true, subtree: true })

// Puente con Valera App (corre en valeraapp.valerarealestate.com).
//
// 1) Copia la sesión de la app para que la extensión pueda consultar Valera
//    desde EasyBroker (¿ya la tengo?, ¿cambió el precio?). Solo el token de
//    acceso: la app es la única que lo renueva (ver background.js).
// 2) Entrega a "Nueva propiedad" los anuncios en cola, de uno en uno, cuando
//    la pantalla avisa que está lista. Caducan a las 12 horas.

const LLAVE_SESION = 'sb-ystxicgrryyzhrxinsbq-auth-token'
const VIGENCIA_MS = 12 * 60 * 60 * 1000

function sincronizarSesion() {
  try {
    const s = JSON.parse(localStorage.getItem(LLAVE_SESION) || 'null')
    const ses = s?.currentSession ?? s
    if (ses?.access_token && ses?.expires_at) {
      chrome.storage.local.set({ valeraSesion: { token: ses.access_token, expira: ses.expires_at } })
    } else {
      chrome.storage.local.remove('valeraSesion')
    }
  } catch { /* sin acceso al almacenamiento */ }
}
sincronizarSesion()
setInterval(sincronizarSesion, 30_000)
addEventListener('storage', e => { if (e.key === LLAVE_SESION) sincronizarSesion() })

// ── Cola ────────────────────────────────────────────────────────────────────
let esperando = false

async function leerCola() {
  const { valeraCola: cola = [], valeraImport: viejo } = await chrome.storage.local.get(['valeraCola', 'valeraImport'])
  // Lo que haya dejado la versión anterior de la extensión.
  if (viejo) { cola.unshift(viejo); await chrome.storage.local.remove('valeraImport') }
  return cola.filter(d => Date.now() - d.ts < VIGENCIA_MS)
}

async function entregar() {
  // Solo la pestaña que se está viendo: si hay dos de Valera abiertas, el
  // anuncio no debe irse a la de atrás.
  if (!esperando || document.visibilityState !== 'visible') return
  const cola = await leerCola()
  const d = cola.shift()
  if (!d) return
  esperando = false
  await chrome.storage.local.set({ valeraCola: cola })
  window.postMessage({
    tipo: 'valera-importar-anuncio', html: d.html, url: d.url,
    porLink: !!d.porLink, inmobiliaria: d.inmobiliaria, pendientes: cola.length,
  }, location.origin)
}

// Solo informa cuántos quedan (para el letrero de la pantalla). NO dice "hay
// anuncio": la pantalla contesta a eso pidiendo uno, y se vaciaría la cola
// entera de golpe cada vez que cambia.
async function avisarPendientes() {
  const cola = await leerCola()
  window.postMessage({ tipo: 'valera-cola', pendientes: cola.length }, location.origin)
  return cola.length
}

window.addEventListener('message', e => {
  if (e.source !== window || e.data?.tipo !== 'valera-lista-para-importar') return
  esperando = true
  entregar()
})
document.addEventListener('visibilitychange', entregar)

// Llegan anuncios nuevos mientras la pantalla ya está abierta (envío masivo).
chrome.storage.onChanged.addListener(cambios => {
  if (!cambios.valeraCola) return
  avisarPendientes()
  entregar()
})

// Por si la pantalla avisó antes de que cargara este script.
avisarPendientes().then(n => { if (n) window.postMessage({ tipo: 'valera-hay-anuncio' }, location.origin) })

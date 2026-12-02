// Entrega el anuncio guardado a la pantalla "Nueva propiedad" cuando avisa que
// ya está lista. Se usa una sola vez y caduca a los 10 minutos.
const VIGENCIA_MS = 10 * 60 * 1000

window.addEventListener('message', async (e) => {
  if (e.source !== window || e.data?.tipo !== 'valera-lista-para-importar') return
  const { valeraImport: d } = await chrome.storage.local.get('valeraImport')
  if (!d) return
  await chrome.storage.local.remove('valeraImport')
  if (Date.now() - d.ts > VIGENCIA_MS) return
  window.postMessage({ tipo: 'valera-importar-anuncio', html: d.html, url: d.url }, location.origin)
})

// Por si la pantalla avisó antes de que cargara este script.
chrome.storage.local.get('valeraImport').then(({ valeraImport }) => {
  if (valeraImport) window.postMessage({ tipo: 'valera-hay-anuncio' }, location.origin)
})

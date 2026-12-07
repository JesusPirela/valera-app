// Corre DENTRO de la página del portal de brokers de TuHabi (mundo "MAIN").
//
// Las tarjetas del inventario no llevan un enlace con el número de inmueble
// (NID): al darles clic, el portal abre la ficha por código. Ese dato solo
// vive en React, y la parte normal de la extensión (habi.js) no puede leer
// React. Este script sí: busca el NID y el precio de cada tarjeta y de la
// ficha abierta y los deja escritos en la página como atributos
// data-valera-*, que habi.js lee. No manda nada a ningún lado ni toca nada más.

(() => {
  const fibra = el => {
    const k = Object.keys(el).find(k => k.startsWith('__reactFiber$'))
    return k ? el[k] : null
  }

  // Sube por los componentes de React desde un elemento hasta encontrar uno
  // cuyas props cumplan la prueba.
  function buscarProps(el, prueba, max = 30) {
    for (let f = fibra(el), i = 0; f && i < max; f = f.return, i++) {
      const r = prueba(f.memoizedProps)
      if (r) return r
    }
    return null
  }

  const conNid = o => (o && typeof o === 'object' && o.property_id != null && /^\d+$/.test(String(o.property_id)) ? o : null)
  const precioDe = o => {
    const n = Number(o?.sale_price ?? o?.price)
    return Number.isFinite(n) && n > 0 ? String(Math.round(n)) : ''
  }

  function marcarFicha() {
    const det = document.querySelector('[data-testid="property-detail"]')
    if (!det) return
    for (const el of [det, ...det.querySelectorAll('[data-testid], button')]) {
      const p = buscarProps(el, pr => conNid(pr?.propertyDetail) ?? conNid(pr?.property) ?? conNid(pr?.state), 12)
      if (!p) continue
      poner(det, p)
      return
    }
  }

  function marcarTarjetas() {
    // Se repasan todas cada vez: al paginar o filtrar, React puede reusar una
    // tarjeta para otro inmueble.
    for (const precio of document.querySelectorAll('.price-label')) {
      const p = buscarProps(precio, pr => conNid(pr?.property))
      if (!p) continue
      // La tarjeta es el ancestro más alto que no contiene otra tarjeta.
      let card = precio
      while (card.parentElement && card.parentElement !== document.body &&
             card.parentElement.querySelectorAll('.price-label').length === 1) card = card.parentElement
      poner(card, p)
    }
  }

  // Solo se escribe si cambió: escribir dispara el MutationObserver de abajo.
  function poner(el, p) {
    const nid = String(p.property_id), precio = precioDe(p)
    if (el.dataset.valeraNid !== nid) el.dataset.valeraNid = nid
    if (el.dataset.valeraPrecio !== precio) el.dataset.valeraPrecio = precio
  }

  let t = null
  const pasar = () => { try { marcarFicha(); marcarTarjetas() } catch { /* el portal cambió */ } }
  new MutationObserver(() => { clearTimeout(t); t = setTimeout(pasar, 250) })
    .observe(document.documentElement, { childList: true, subtree: true })
  pasar()
})()

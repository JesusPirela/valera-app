// Corre DENTRO de la página del portal de brokers de TuHabi (mundo "MAIN").
//
// Las tarjetas del inventario no llevan un enlace con el número de inmueble
// (NID): al darles clic, el portal abre la ficha por código. Ese dato solo
// vive en React, y la parte normal de la extensión (habi.js) no puede leer
// React. Este script sí: recorre los componentes de la página, encuentra los
// que muestran un inmueble y deja su NID y precio escritos en el elemento
// como atributos data-valera-*, que habi.js lee. No manda nada a ningún lado.
//
// No depende de clases ni del diseño de la tarjeta: cualquier componente que
// reciba un inmueble (props.property o las props del inmueble mismo) cuenta,
// así que sirve igual en la vista de lista, de cuadrícula, favoritos, etc.

(() => {
  const esNid = v => v != null && /^\d{3,12}$/.test(String(v))
  const conNid = o => (o && typeof o === 'object' && esNid(o.property_id) ? o : null)
  // Un componente de tarjeta: recibe el inmueble como "property" o "item", o
  // recibe sus campos sueltos (property_id + precio).
  const inmuebleDe = p => {
    if (!p || typeof p !== 'object') return null
    const a = conNid(p.property) ?? conNid(p.item) ?? conNid(p.data)
    if (a) return a
    if (esNid(p.property_id) && (p.sale_price != null || p.price != null || p.title != null || p.name_set != null)) return p
    return null
  }
  const precioDe = o => {
    const n = Number(o?.sale_price ?? o?.price)
    return Number.isFinite(n) && n > 0 ? String(Math.round(n)) : ''
  }

  function raiz() {
    for (const el of [document.getElementById('root'), ...document.querySelectorAll('body > div')]) {
      if (!el) continue
      const k = Object.keys(el).find(k => k.startsWith('__reactContainer$'))
      if (k) return el[k]
      const r = el._reactRootContainer?._internalRoot?.current
      if (r) return r
    }
    return null
  }

  // Primer elemento de la página que dibuja un componente.
  function elementoDe(f) {
    for (let n = f.child, i = 0; n && i < 40; i++) {
      if (n.stateNode instanceof Element) return n.stateNode
      n = n.child
    }
    return null
  }

  function poner(el, p) {
    const nid = String(p.property_id), precio = precioDe(p)
    if (el.dataset.valeraNid !== nid) el.dataset.valeraNid = nid
    if (el.dataset.valeraPrecio !== precio) el.dataset.valeraPrecio = precio
  }

  function pasar() {
    const r = raiz()
    if (!r) return
    const enFicha = /^\/propiedad\/\d+/.test(location.pathname)
    const det = document.querySelector('[data-testid="property-detail"]')
    const pila = [r.child]
    let vistos = 0
    while (pila.length && vistos < 60000) {
      const f = pila.pop()
      if (!f) continue
      vistos++
      if (f.sibling) pila.push(f.sibling)
      const p = f.memoizedProps

      // Ficha abierta: el componente que recibe el detalle completo.
      if (det && enFicha) {
        const d = conNid(p?.propertyDetail)
        if (d) poner(det, d)
      }

      const inm = !enFicha && typeof f.type !== 'string' ? inmuebleDe(p) : null
      if (inm) {
        const el = elementoDe(f)
        // Lo bastante grande para ser una tarjeta (no un pin del mapa ni un
        // botón de favorito que también recibe el inmueble).
        if (el && el.getBoundingClientRect().height >= 80 && !el.closest('[data-valera-nid]:not([data-valera-nid=""])') ) {
          poner(el, inm)
          continue   // lo de adentro es la misma tarjeta
        }
        if (el?.dataset.valeraNid) { poner(el, inm); continue }
      }
      if (f.child) pila.push(f.child)
    }
  }

  let t = null
  const correr = () => { try { pasar() } catch (e) { console.debug('Valera: no se pudo leer el portal', e) } }
  new MutationObserver(() => { clearTimeout(t); t = setTimeout(correr, 300) })
    .observe(document.documentElement, { childList: true, subtree: true })
  correr()
})()

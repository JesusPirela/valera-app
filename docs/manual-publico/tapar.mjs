// El tapado de datos para las capturas que van para afuera.
//
// Corre DENTRO de la pagina (page.evaluate). Tres cosas:
//   1. Nombres reales -> nombres de ejemplo, con sus iniciales del avatar.
//   2. Telefonos y correos -> uno de ejemplo.
//   3. Se esconde lo que es puro asunto nuestro: cifras del embudo, el saldo
//      del pipeline, el aviso de duplicados, "Marcar como publicada".
export function tapar({ nombres, tels }) {
  const ALIAS = [
    'María Fernanda Ruiz', 'Carlos Herrera', 'Ana Lucía Moreno', 'Jorge Salinas',
    'Renata Villaseñor', 'Daniel Ortega', 'Lucía Beltrán', 'Octavio Mendiola',
    'Sofía Campos', 'Ricardo Nava', 'Valeria Lugo', 'Andrés Pineda',
    'Gabriela Soto', 'Ignacio Bárcena', 'Mariana Esquivel', 'Emilio Cárdenas',
  ]   // ninguno coincide con un registro real: se comprobo contra la base
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const iniciales = n => n.split(/\s+/).slice(0, 2).map(x => x[0]).join('').toUpperCase()

  // ── 1. Esconder lo que no es asunto de quien lee ────────────────────────
  // [texto que delata, cuanto texto puede tener como mucho el bloque que se
  // esconde]. El tope es el seguro: sin el, subir buscando al padre acaba
  // escondiendo la app entera, porque el texto de un hijo tambien esta en la
  // raiz del documento.
  const ESCONDER = [
    ['👁 Viendo como', 400],
    ['Marcar como publicada', 60],
    ['SEGUIMIENTOS VENCIDOS', 160],
    ['presupuesto activo', 160],
    ['clientes con número repetido', 220],
    ['Primer contacto (', 320],
    // Niveles, monedas y el pipeline: economia interna, no va para afuera.
    ['XP totales', 220],
    ['c/u', 24],
    ['Presupuesto activo en pipeline', 120],
    // El saludo de los cursos dice el nombre del rol —"¡Hola, Prospectador!"—
    // y la linea de abajo habla de puntos. Van los dos fuera. No sirve
    // cambiarlo por texto: el nombre va en su propio nodo, aparte del saludo.
    ['Sigue aprendiendo y ganando puntos', 140],
    ['pts', 18],
    // 'Misiones / Retos y recompensas' promete algo que la guia de fuera no
    // explica, porque va con los puntos. Fuera tambien.
    ['Retos y recompensas', 90],
    // El mosaico de 'misiones pendientes' en Mi dia: misma economia interna.
    ['misiones', 40],
  ]
  for (const [aguja, tope] of ESCONDER) {
    const hallados = [...document.querySelectorAll('div, span, a')]
      .filter(el => (el.textContent || '').includes(aguja))
      .sort((a, b) => a.textContent.length - b.textContent.length)
    for (const hallado of hallados) {
      // Se sube hacia el bloque que envuelve al texto, pero se para en seco
      // si el padre ya es medio documento: en una pantalla corta —Zonas,
      // Colecciones— el tope por texto se queda corto, el bucle llegaba a la
      // raiz y la captura salia EN BLANCO.
      const enorme = n => {
        const c = n.getBoundingClientRect()
        return c.width * c.height > innerWidth * innerHeight * 0.45
      }
      let el = hallado
      for (let i = 0; i < 4; i++) {
        const padre = el.parentElement
        if (!padre || (padre.textContent || '').length > tope || enorme(padre)) break
        el = padre
      }
      if (!enorme(el) && (el.textContent || '').length <= tope) el.style.display = 'none'
    }
  }

  // ---- 1c. Los contadores de las pestañas del CRM -------------------------
  // Son los totales de la casa. Se cambian por un numero chico, y solo los que
  // viven dentro de una pestaña cuyo texto es 'Todos', 'Venta', 'Renta' o
  // 'Captacion': bajar cualquier numero a lo bruto rompe los metros y los
  // precios de las fichas.
  const PESTANAS = ['Todos', 'Venta', 'Renta', 'Captación']
  for (const el of document.querySelectorAll('div, span, a')) {
    // Las pestañas llevan emoji ('🏠 Venta'): se compara solo con las letras.
    const limpio = (el.textContent || '').replace(/[^\p{L}]/gu, '')
    if (!PESTANAS.includes(limpio)) continue
    const caja = el.parentElement
    if (!caja || (caja.textContent || '').length > 60) continue
    const w = document.createTreeWalker(caja, NodeFilter.SHOW_TEXT)
    while (w.nextNode()) {
      const n = w.currentNode
      if (/^\s*\d{2,}\s*$/.test(n.nodeValue || '')) {
        n.nodeValue = String((parseInt(n.nodeValue, 10) % 23) + 4)
      }
    }
  }

  // ── 1b. Palabras de casa ──────────────────────────────────
  // La app saluda por el nombre del rol. Ese nombre es vocabulario interno y
  // no significa nada para quien lee el manual de fuera.
  const REEMPLAZOS = [
    [/¡Hola,\s*Prospectador[^!]*!/g, '¡Hola!'],
    [/¡Hola,\s*Prospectador\s*Plus[^!]*!/g, '¡Hola!'],
  ]

  // ── 2. Nombres ───────────────────────────────────────────────────────────
  const texto = document.body.innerText
  // Solo nombres completos (con apellido). Un nombre suelto de una palabra se
  // cambia unicamente si el texto ES exactamente ese nombre: "Cliente" como
  // nombre de un registro llego a convertir la pestaña "Clientes" del menu en
  // "Carlos Herreras".
  const completos = nombres.filter(n => n.trim().includes(' ') && texto.includes(n))
                           .sort((a, b) => b.length - a.length)
  const sueltos = new Set(nombres.filter(n => !n.trim().includes(' ')))
  const mapa = new Map()
  completos.forEach((n, i) => mapa.set(n, ALIAS[i % ALIAS.length]))
  const reNombres = completos.length
    ? new RegExp('(?<![\\p{L}])(' + completos.map(esc).join('|') + ')(?![\\p{L}])', 'gu')
    : null

  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  const nodos = []
  while (walker.nextNode()) nodos.push(walker.currentNode)

  for (const nodo of nodos) {
    const original = nodo.nodeValue
    if (!original || !original.trim()) continue
    let t = original
    let aliasUsado = null
    for (const [re, por] of REEMPLAZOS) t = t.replace(re, por)

    if (reNombres) {
      t = t.replace(reNombres, n => { aliasUsado = mapa.get(n) ?? n; return aliasUsado })
    }
    if (sueltos.has(t.trim())) {
      aliasUsado = ALIAS[t.trim().length % ALIAS.length]
      t = t.replace(t.trim(), aliasUsado)
    }

    // Telefonos: cualquier tira con 10 digitos o mas, lleve +52, espacios,
    // guiones o parentesis. El dato guardado y el que se pinta no son el
    // mismo texto, por eso no basta con buscar el de la base.
    t = t.replace(/(\+?\d[\d\s\-().]{8,}\d)/g, m =>
      (m.replace(/\D/g, '').length >= 10 ? (m.trim().startsWith('+') ? '+52 442 000 0000' : '442 000 0000') : m))
    t = t.replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, 'cliente@ejemplo.com')

    // El globo rojo de avisos lleva nuestro pendiente real (miles sin leer).
    // Se reconoce por el fondo rojo del globo y NADA mas: la primera version
    // cambiaba cualquier numero de tres cifras y convirtio "168 m2 de
    // construccion" en 18.
    if (/^\s*\d{3,}\s*$/.test(t)) {
      const fondo = nodo.parentElement ? getComputedStyle(nodo.parentElement).backgroundColor : ''
      const rgb = fondo.match(/\d+/g)
      const esGlobo = rgb && +rgb[0] > 170 && +rgb[1] < 100 && +rgb[2] < 100
      if (esGlobo) t = String((parseInt(t, 10) % 17) + 3)
    }

    if (t !== original) nodo.nodeValue = t

    // Las iniciales del circulito, para que cuadren con el nombre nuevo.
    if (aliasUsado) {
      let caja = nodo.parentElement
      for (let i = 0; i < 4 && caja?.parentElement; i++) caja = caja.parentElement
      if (caja) {
        const w2 = document.createTreeWalker(caja, NodeFilter.SHOW_TEXT)
        while (w2.nextNode()) {
          const n2 = w2.currentNode
          if (/^[A-ZÁÉÍÓÚÑ]{2}$/.test((n2.nodeValue || '').trim())) {
            n2.nodeValue = iniciales(aliasUsado)
            break
          }
        }
      }
    }
  }
}

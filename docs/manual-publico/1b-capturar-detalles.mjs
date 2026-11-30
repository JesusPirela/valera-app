// Las capturas que no salen bien con el recorrido normal de `1-capturar.mjs`
// y hubo que sacar aparte:
//
//   * Zonas abre colapsado por estado. Para el documento sirve expandido: lo
//     que se ve entonces son las colonias con cuantas propiedades tiene cada
//     una, que es la pantalla que vale la pena ensenar.
//   * Nuevo cliente, con el formulario YA abierto. La pantalla de eleccion
//     sola es un recuadro casi vacio y en el PDF parece un error.
//   * El CRM, para que pase por la regla que tapa los contadores de las
//     pestanas (son los totales de la casa).
//   * El calendario y Mi dia a ancho de telefono. El calendario solo abre con
//     la vista completa, y a ancho de celular el menu de administracion se
//     esconde solo. OJO: a ese ancho el catalogo y el CRM SI dejan ver el
//     menu de administracion; por eso no se capturan asi.
import { chromium } from 'file:///f:/github/valera-app/node_modules/playwright/index.mjs'
import { mkdirSync, readFileSync, writeFileSync } from 'fs'

const BASE = 'C:/Users/Alexi/AppData/Local/Temp/claude/5d17ed607373049b/824c801a-fb04-4042-971e-86120d9ba9b9/scratchpad'
const DIR = BASE + '/caps-pub'
mkdirSync(DIR, { recursive: true })

const CORREO = process.env.VALERA_CORREO, CLAVE = process.env.VALERA_CLAVE
if (!CORREO || !CLAVE) { console.error('Falta VALERA_CORREO / VALERA_CLAVE'); process.exit(1) }

const FUENTE = readFileSync(BASE + '/tapar.mjs', 'utf8').replace('export function tapar', 'function tapar')
const mascara = JSON.parse(readFileSync(BASE + '/mascara.json', 'utf8'))

// Si alguna de estas palabras aparece, la captura dejo ver el menu de admin.
// Solo palabras que NO existen fuera de ese menu: 'Marketplace' y 'Equipo'
// tambien aparecen como etiqueta de origen en las tarjetas de cliente y daban
// falso positivo.
const ADMIN = ['Monitoreo', 'Bitácora de actividad', 'Constructoras', 'Tabla precios',
  'Publicar propiedad', 'Errores y salud', 'Duplicados']

async function entrar(p) {
  await p.goto('http://localhost:8081', { waitUntil: 'domcontentloaded' })
  await p.waitForTimeout(9000)
  const inp = p.locator('input')
  if (await inp.count() < 2) { console.error('no cargo la pantalla de login'); process.exit(1) }
  await inp.nth(0).click(); await p.keyboard.type(CORREO, { delay: 12 })
  await inp.nth(1).click(); await p.keyboard.type(CLAVE, { delay: 12 })
  await p.locator('text=Entrar').first().click()
  // La sesion tarda en quedar guardada: recargar antes de tiempo la pierde y
  // todas las capturas salen con la pantalla de login.
  await p.waitForTimeout(15000)
  const dentro = !(await p.evaluate(() => document.body.innerText)).includes('Accede a tu cuenta')
  if (!dentro) { console.error('el login no entro'); process.exit(1) }
}

async function tapar(p) {
  await p.evaluate(({ fuente, datos }) => {
    // eslint-disable-next-line no-new-func
    new Function(fuente + String.fromCharCode(10) + 'return tapar')()(datos)
  }, { fuente: FUENTE, datos: mascara })
  await p.waitForTimeout(400)
}

async function guardar(p, nombre, { admin = false } = {}) {
  await p.screenshot({ path: `${DIR}/${nombre}.png` })
  const t = await p.evaluate(() => document.body.innerText)
  writeFileSync(`${DIR}/${nombre}.txt`, t, 'utf8')
  const fuga = admin ? [] : ADMIN.filter(x => t.includes(x))
  const estado = t.includes('Accede a tu cuenta') ? 'ES-LOGIN'
    : fuga.length ? 'ADMIN!  '
      : t.trim().length < 60 ? 'VACIA   ' : 'OK      '
  console.log(estado, nombre, fuga.length ? '| ' + fuga.join(', ') : '')
}

const b = await chromium.launch()

// ─── 1. Escritorio, viendo la app como un asesor ────────────────────────────
{
  const ctx = await b.newContext({ viewport: { width: 1280, height: 1180 }, deviceScaleFactor: 2 })
  const p = await ctx.newPage()
  await entrar(p)
  await p.evaluate(() => localStorage.setItem('@valera_vista_como', 'asesor'))
  await p.reload({ waitUntil: 'domcontentloaded' }); await p.waitForTimeout(10000)

  // Zonas, expandiendo el primer estado para que se vean las colonias.
  await p.goto('http://localhost:8081/zonas', { waitUntil: 'domcontentloaded' })
  await p.waitForTimeout(6000)
  const qro = p.locator('text=Querétaro').first()
  if (await qro.count()) { await qro.click().catch(() => {}); await p.waitForTimeout(3500) }
  await tapar(p); await guardar(p, 'pub-zonas')

  // El CRM: aqui es donde la regla tapa los contadores de las pestanas.
  await p.goto('http://localhost:8081/crm', { waitUntil: 'domcontentloaded' })
  await p.waitForTimeout(6000)
  await tapar(p); await guardar(p, 'pub-crm')

  // Nuevo cliente CON el formulario abierto.
  await p.goto('http://localhost:8081/cliente-form', { waitUntil: 'domcontentloaded' })
  await p.waitForTimeout(4500)
  const venta = p.locator('text=Venta').first()
  if (await venta.count()) { await venta.click().catch(() => {}); await p.waitForTimeout(3000) }
  await tapar(p); await guardar(p, 'pub-cliente-nuevo')
  await ctx.close()
}

// ─── 2. Ancho de telefono ───────────────────────────────────────────────────
{
  const ctx = await b.newContext({
    viewport: { width: 430, height: 900 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true,
  })
  const p = await ctx.newPage()
  await entrar(p)
  // Sin 'vista_como': /calendario solo abre con la vista completa. A este
  // ancho el menu de administracion se queda escondido, y `guardar` lo
  // comprueba de todos modos.
  for (const [nombre, ruta, espera] of [['mov-calendario', '/calendario', 7000],
    ['mov-mi-dia', '/mi-dia', 5500]]) {
    await p.goto('http://localhost:8081' + ruta, { waitUntil: 'domcontentloaded' })
    await p.waitForTimeout(espera)
    // Nada de 'Cerrar' a secas: encaja con 'Cerrar sesion'.
    for (const txt of ['Saltar introducción', 'Entendido']) {
      const btn = p.locator(`text=${txt}`).first()
      if (await btn.count() && await btn.isVisible().catch(() => false)) {
        await btn.click().catch(() => {}); await p.waitForTimeout(1200); break
      }
    }
    await tapar(p); await guardar(p, nombre)
  }
  await ctx.close()
}

await b.close()
console.log('listo')

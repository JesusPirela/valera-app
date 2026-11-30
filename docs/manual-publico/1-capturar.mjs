// Capturas para la version de FUERA del manual y para el brochure.
//
// Dos diferencias con las del manual interno:
//   1. Se recorre la app como la ve un asesor, no un admin: asi en el menu no
//      sale nada de administracion y no hay que recortar nada despues.
//   2. Antes de cada foto se tapan los datos personales. La lista de nombres y
//      telefonos reales se saca de la base y vive FUERA del repositorio.
import { chromium } from 'file:///f:/github/valera-app/node_modules/playwright/index.mjs'
import { mkdirSync, readFileSync, writeFileSync } from 'fs'

const BASE = 'C:/Users/Alexi/AppData/Local/Temp/claude/5d17ed607373049b/824c801a-fb04-4042-971e-86120d9ba9b9/scratchpad'
const DIR = BASE + '/caps-pub'
mkdirSync(DIR, { recursive: true })

const CORREO = process.env.VALERA_CORREO, CLAVE = process.env.VALERA_CLAVE
if (!CORREO || !CLAVE) { console.error('Falta VALERA_CORREO / VALERA_CLAVE'); process.exit(1) }

const mascara = JSON.parse(readFileSync(BASE + '/mascara.json', 'utf8'))

const PROP = '4395ff44-2913-4706-9f45-3b807b90fa3a'
const CLI  = '5e035d80-8b38-4e4a-b71a-ade3a7dfbaaa'

const RUTAS = [
  ['pub-catalogo',      '/propiedades', 5000],
  ['pub-ficha',         `/detalle-propiedad?id=${PROP}`, 5000],
  ['pub-mapa',          '/mapa', 6000],
  ['pub-crm',           '/crm', 5000],
  ['pub-cliente',       `/detalle-cliente?id=${CLI}`, 5000],
  ['pub-cliente-nuevo', '/cliente-form', 3500],
  ['pub-colecciones',   '/colecciones', 4000],
  ['pub-citas',         '/asesor-citas', 5000],
  ['pub-mi-dia',        '/mi-dia', 4500],
  ['pub-chats',         '/chats', 4000],
  ['pub-university',    '/university', 4000],

  ['pub-perfil',        '/perfil', 4000],
  ['pub-zonas',         '/zonas', 4500],
]

// ─── El tapado ──────────────────────────────────────────────
// Vive en tapar.mjs y se inyecta como texto: page.evaluate no puede usar un
// import del script de fuera.
const FUENTE_TAPAR = readFileSync(BASE + '/tapar.mjs', 'utf8')
  .replace('export function tapar', 'function tapar')

async function taparDatos(p, m) {
  await p.evaluate(({ fuente, datos }) => {
    // eslint-disable-next-line no-new-func
    new Function(fuente + String.fromCharCode(10) + 'return tapar')()(datos)
  }, { fuente: FUENTE_TAPAR, datos: m })
}

const b = await chromium.launch()
const ctx = await b.newContext({ viewport: { width: 1280, height: 1180 }, deviceScaleFactor: 2 })
const p = await ctx.newPage()
p.on('pageerror', e => console.log('PAGEERROR', e.message))

await p.goto('http://localhost:8081', { waitUntil: 'domcontentloaded' })
await p.waitForTimeout(9000)
const inp = p.locator('input')
if (await inp.count() >= 2) {
  await inp.nth(0).click(); await p.keyboard.type(CORREO, { delay: 12 })
  await inp.nth(1).click(); await p.keyboard.type(CLAVE, { delay: 12 })
  await p.locator('text=Entrar').first().click()
  await p.waitForTimeout(15000)
}

// Recorrer la app como un asesor: el menu de administracion ni aparece.
await p.evaluate(() => localStorage.setItem('@valera_vista_como', 'asesor'))
await p.reload({ waitUntil: 'domcontentloaded' })
await p.waitForTimeout(8000)

for (const [nombre, ruta, espera] of RUTAS) {
  try {
    await p.goto('http://localhost:8081' + ruta, { waitUntil: 'domcontentloaded' })
    await p.waitForTimeout(espera)
    // Cerrar el modal de bienvenida si alguno se abrio encima.
    // Nada de 'Cerrar' a secas: el selector de texto busca por coincidencia
    // parcial y en /perfil encaja con 'Cerrar sesion'. La captura cerraba la
    // sesion sola y esa pantalla y las siguientes salian como login.
    for (const txt of ['Saltar introducción', 'Entendido']) {
      const btn = p.locator(`text=${txt}`).first()
      if (await btn.count() && await btn.isVisible().catch(() => false)) {
        await btn.click().catch(() => {}); await p.waitForTimeout(1200); break
      }
    }
    await taparDatos(p, mascara)
    await p.waitForTimeout(400)
    await p.screenshot({ path: `${DIR}/${nombre}.png` })
    const txt = await p.locator('body').innerText()
    writeFileSync(`${DIR}/${nombre}.txt`, txt, 'utf8')
    const sucio = await p.evaluate(() => {
      const t = document.body.innerText
      return ['Viendo como', 'XP totales', 'Valera Coins', 'Marcar como publicada',
              'SEGUIMIENTOS VENCIDOS', 'presupuesto activo', 'número repetido']
        .filter(x => t.includes(x))
    })
    const vacia = await p.evaluate(() => document.body.innerText.trim().length < 60)
    console.log(vacia ? 'VACIA' : (sucio.length ? 'SUCIA' : 'OK   '), nombre, sucio.join(', '))
  } catch (e) {
    console.log('FALLO', nombre, e.message.slice(0, 120))
  }
}

await b.close()
console.log('listo')

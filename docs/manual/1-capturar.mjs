// Capturas para el manual. Entra una vez y recorre pantallas.
import { chromium } from 'file:///f:/github/valera-app/node_modules/playwright/index.mjs'
import { mkdirSync } from 'fs'

const DIR = 'C:/Users/Alexi/AppData/Local/Temp/claude/5d17ed607373049b/824c801a-fb04-4042-971e-86120d9ba9b9/scratchpad/caps'
mkdirSync(DIR, { recursive: true })

const PROP = '4395ff44-2913-4706-9f45-3b807b90fa3a'
const CLI  = '5e035d80-8b38-4e4a-b71a-ade3a7dfbaaa'
const BLO  = '9d0baa74-506f-4d9a-9f26-7d91d384cc35'
const PRO  = '09853d27-09e2-4d00-93eb-230e8fd312ad'

// nombre, ruta, espera extra
const ADMIN = [
  ['admin-propiedades',    '/propiedades', 4000],
  ['admin-detalle-prop',   `/detalle-propiedad?id=${PROP}`, 4000],
  ['admin-nueva-prop',     '/nueva-propiedad', 2000],
  ['admin-editar-prop',    `/editar-propiedad?id=${PROP}`, 4000],
  ['admin-inventario',     '/inventario', 3000],
  ['admin-duplicados',     '/duplicados', 5000],
  ['admin-crm',            '/crm', 4000],
  ['admin-detalle-cliente',`/detalle-cliente?id=${CLI}`, 4000],
  ['admin-dashboard',      '/dashboard', 5000],
  ['admin-cockpit',        '/cockpit', 5000],
  ['admin-estadisticas',   '/estadisticas', 5000],
  ['admin-prospectadores', '/prospectadores', 3000],
  ['admin-colaboradores',  '/colaboradores', 3000],
  ['admin-asesores-ext',   '/asesores-externos', 3000],
  ['admin-inmobiliarias',  '/inmobiliarias', 3000],
  ['admin-constructoras',  '/constructoras', 3000],
  ['admin-bloques',        '/bloques', 3000],
  ['admin-bloque-detalle', `/bloque-detalle?id=${BLO}`, 4000],
  ['admin-coordinacion',   '/coordinacion-citas', 4000],
  ['admin-accountability', '/accountability-citas', 5000],
  ['admin-citas-venta',    '/citas-venta', 4000],
  ['admin-cierres',        '/cierres', 4000],
  ['admin-calendario',     '/calendario', 4000],
  ['admin-leads-pool',     '/leads-pool', 3000],
  ['admin-leads-campanias','/leads-campanias', 3000],
  ['admin-campaign-leads', '/campaign-leads', 3000],
  ['admin-donaciones',     '/donaciones', 3000],
  ['admin-misiones',       '/misiones', 3000],
  ['admin-tienda-items',   '/tienda-items', 3000],
  ['admin-tienda-compras', '/tienda-compras', 3000],
  ['admin-cofres',         '/gestion-cofres', 3000],
  ['admin-university',     '/university', 3000],
  ['admin-anuncios',       '/anuncios', 3000],
  ['admin-notificaciones', '/notificaciones', 3000],
  ['admin-monitoreo',      '/monitoreo', 5000],
  ['admin-reportes',       '/reportes', 3000],
  ['admin-tareas',         '/tareas', 3000],
  ['admin-proyectos',      '/proyectos', 3000],
  ['admin-uno-a-uno',      '/uno-a-uno', 3000],
  ['admin-solicitudes-web','/solicitudes-web', 3000],
  ['admin-usuarios-aliados','/usuarios-aliados', 3000],
  ['admin-videos',         '/videos-marketing', 3000],
  ['admin-conexion',       '/conexion-usuarios', 4000],
  ['admin-agenda',         '/agenda', 4000],
]

const COMO = [
  ['prospectador', [
    ['pros-propiedades', '/propiedades', 4000],
    ['pros-mi-dia',      '/mi-dia', 4000],
    ['pros-crm',         '/crm', 4000],
    ['pros-misiones',    '/misiones', 4000],
    ['pros-university',  '/university', 3000],
    ['pros-tienda',      '/tienda', 3000],
    ['pros-ranking',     '/ranking', 3000],
    ['pros-perfil',      '/perfil', 4000],
    ['pros-notificaciones', '/notificaciones', 3000],
    ['pros-colecciones', '/colecciones', 3000],
  ]],
  ['asesor', [
    ['asesor-panel',  '/asesor', 4000],
    ['asesor-citas',  '/asesor-citas', 4000],
    ['asesor-calendario', '/calendario', 4000],
  ]],
  ['supervisor', [
    ['super-supervision', '/supervision', 4000],
  ]],
]

// La cuenta con la que se recorre la app. NO se escribe aquí: se pasa por
// variables de entorno, porque este archivo vive en el repositorio.
//   VALERA_CORREO=... VALERA_CLAVE=... node docs/manual/1-capturar.mjs
const CORREO = process.env.VALERA_CORREO
const CLAVE  = process.env.VALERA_CLAVE
if (!CORREO || !CLAVE) {
  console.error('Falta VALERA_CORREO y/o VALERA_CLAVE en el entorno.')
  process.exit(1)
}

const b = await chromium.launch()
const ctx = await b.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1.5 })
const p = await ctx.newPage()
p.on('pageerror', () => {})

await p.goto('http://localhost:8081', { waitUntil: 'domcontentloaded' })
await p.waitForTimeout(7000)
const inp = p.locator('input')
if (await inp.count() >= 2) {
  await inp.nth(0).click(); await p.keyboard.type(CORREO, { delay: 12 })
  await inp.nth(1).click(); await p.keyboard.type(CLAVE, { delay: 12 })
  await p.locator('text=Entrar').first().click()
  await p.waitForTimeout(11000)
}
console.log('sesion:', (await p.locator('body').innerText()).slice(0, 60).replace(/\n/g, ' / '))

async function tirar(lista, prefijo = '') {
  for (const [nombre, ruta, espera] of lista) {
    try {
      await p.goto('http://localhost:8081' + ruta, { waitUntil: 'domcontentloaded' })
      await p.waitForTimeout(espera + 2500)
      const t = (await p.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 70)
      await p.screenshot({ path: `${DIR}/${prefijo}${nombre}.png` })
      console.log(`ok  ${prefijo}${nombre}  «${t}»`)
    } catch (e) {
      console.log(`FAIL ${prefijo}${nombre}: ${String(e).slice(0, 90)}`)
    }
  }
}

await tirar(ADMIN)

for (const [rol, lista] of COMO) {
  await p.evaluate(r => localStorage.setItem('@valera_vista_como', r), rol)
  await p.goto('http://localhost:8081/propiedades', { waitUntil: 'domcontentloaded' })
  await p.waitForTimeout(6000)
  await tirar(lista)
}
await p.evaluate(() => localStorage.removeItem('@valera_vista_como'))

await b.close()
console.log('LISTO')

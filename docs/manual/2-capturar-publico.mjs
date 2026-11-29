import { chromium } from 'file:///f:/github/valera-app/node_modules/playwright/index.mjs'
const DIR = 'C:/Users/Alexi/AppData/Local/Temp/claude/5d17ed607373049b/824c801a-fb04-4042-971e-86120d9ba9b9/scratchpad/caps'
const rutas = [
  ['publico-ficha',     '/ficha/VR-2786'],
  ['publico-coleccion', '/coleccion/6ad07c197f644e56'],
  ['publico-ruta',      '/ruta/c79f4e920ebc4acfe1cd956c1832071680d9ceeab1e66858'],
  ['publico-login',     '/login'],
]
const b = await chromium.launch()
for (const [nombre, ruta] of rutas) {
  const ctx = await b.newContext({ viewport: { width: 1180, height: 900 }, deviceScaleFactor: 1.5 })
  const p = await ctx.newPage(); p.on('pageerror', () => {})
  try {
    await p.goto('http://localhost:8081' + ruta, { waitUntil: 'domcontentloaded' })
    await p.waitForTimeout(11000)
    const t = (await p.locator('body').innerText().catch(() => '')).replace(/\s+/g,' ').slice(0,80)
    await p.screenshot({ path: `${DIR}/${nombre}.png` })
    console.log(`ok ${nombre} «${t}»`)
  } catch (e) { console.log('FAIL', nombre, String(e).slice(0,80)) }
  await ctx.close()
}
await b.close()

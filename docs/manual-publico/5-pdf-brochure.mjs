import { chromium } from 'file:///f:/github/valera-app/node_modules/playwright/index.mjs'
const SRC = 'file:///C:/Users/Alexi/AppData/Local/Temp/claude/5d17ed607373049b/824c801a-fb04-4042-971e-86120d9ba9b9/scratchpad/brochure.html'
const b = await chromium.launch()
const p = await (await b.newContext()).newPage()
await p.goto(SRC, { waitUntil: 'networkidle' })
await p.waitForTimeout(2500)
console.log('imagenes sin cargar:', await p.evaluate(() => [...document.images].filter(i => !i.complete || i.naturalWidth === 0).length), 'de', await p.evaluate(() => document.images.length))
await p.pdf({ path: process.argv[2], format: 'A4', printBackground: true, margin: { top: 0, bottom: 0, left: 0, right: 0 } })
await b.close()
console.log('PDF:', process.argv[2])

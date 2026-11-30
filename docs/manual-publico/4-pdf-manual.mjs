import { chromium } from 'file:///f:/github/valera-app/node_modules/playwright/index.mjs'
const SRC = 'file:///C:/Users/Alexi/AppData/Local/Temp/claude/5d17ed607373049b/824c801a-fb04-4042-971e-86120d9ba9b9/scratchpad/manual-publico.html'
const OUT = process.argv[2]
const b = await chromium.launch()
const p = await (await b.newContext()).newPage()
await p.goto(SRC, { waitUntil: 'networkidle' })
await p.waitForTimeout(2500)
const faltan = await p.evaluate(() => [...document.images].filter(i => !i.complete || i.naturalWidth === 0).length)
console.log('imagenes sin cargar:', faltan, 'de', await p.evaluate(() => document.images.length))
await p.pdf({
  path: OUT, format: 'A4', printBackground: true,
  displayHeaderFooter: true,
  headerTemplate: '<div></div>',
  footerTemplate: `<div style="width:100%;font-size:7.5pt;color:#8aa0aa;padding:0 15mm;display:flex;justify-content:space-between;font-family:Segoe UI,Arial,sans-serif">
    <span>Valera App · Guía de uso</span><span class="pageNumber"></span></div>`,
  margin: { top: '17mm', bottom: '20mm', left: '15mm', right: '15mm' },
})
await b.close()
console.log('PDF:', OUT)

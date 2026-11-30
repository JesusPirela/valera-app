import { chromium } from 'file:///f:/github/valera-app/node_modules/playwright/index.mjs'
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'fs'
const SRC = 'C:/Users/Alexi/AppData/Local/Temp/claude/5d17ed607373049b/824c801a-fb04-4042-971e-86120d9ba9b9/scratchpad/caps-pub'
const OUT = 'C:/Users/Alexi/AppData/Local/Temp/claude/5d17ed607373049b/824c801a-fb04-4042-971e-86120d9ba9b9/scratchpad/caps-pub-jpg'
mkdirSync(OUT, { recursive: true })
const b = await chromium.launch()
const p = await (await b.newContext()).newPage()
let n = 0, bytes = 0
for (const f of readdirSync(SRC).filter(x => x.endsWith('.png'))) {
  const b64 = readFileSync(`${SRC}/${f}`).toString('base64')
  const jpg = await p.evaluate(async ([data, ancho]) => {
    const img = new Image()
    await new Promise(r => { img.onload = r; img.src = 'data:image/png;base64,' + data })
    const esc = Math.min(1, ancho / img.width)
    const c = document.createElement('canvas')
    c.width = Math.round(img.width * esc); c.height = Math.round(img.height * esc)
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height)
    g.drawImage(img, 0, 0, c.width, c.height)
    return c.toDataURL('image/jpeg', 0.74).split(',')[1]
  }, [b64, 1150])
  const buf = Buffer.from(jpg, 'base64')
  writeFileSync(`${OUT}/${f.replace('.png', '.jpg')}`, buf)
  n++; bytes += buf.length
}
await b.close()
console.log(`${n} imagenes, ${(bytes / 1048576).toFixed(1)} MB`)

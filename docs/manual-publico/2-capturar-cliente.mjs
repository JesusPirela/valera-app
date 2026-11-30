// Las pantallas que ve el CLIENTE: sin sesion, con los datos tapados igual.
import { chromium } from 'file:///f:/github/valera-app/node_modules/playwright/index.mjs'
import { readFileSync, writeFileSync } from 'fs'
const BASE='C:/Users/Alexi/AppData/Local/Temp/claude/5d17ed607373049b/824c801a-fb04-4042-971e-86120d9ba9b9/scratchpad'
const DIR=BASE+'/caps-pub'
const FUENTE = readFileSync(BASE+'/tapar.mjs','utf8').replace('export function tapar','function tapar')
const m = JSON.parse(readFileSync(BASE+'/mascara.json','utf8'))
const RUTAS = [
  ['pub-ficha-cliente', '/ficha/VR-2785', 6000],
  ['pub-coleccion-cliente', '/coleccion/6ad07c197f644e56', 6000],
  ['pub-ruta-cliente', '/ruta/c79f4e920ebc4acfe1cd956c1832071680d9ceeab1e66858', 6000],
  ['pub-login', '/login', 4000],
]
const b = await chromium.launch()
const p = await (await b.newContext({viewport:{width:1280,height:1180},deviceScaleFactor:2})).newPage()
for (const [nombre, ruta, espera] of RUTAS) {
  try {
    await p.goto('http://localhost:8081'+ruta, {waitUntil:'domcontentloaded'})
    await p.waitForTimeout(espera)
    await p.evaluate(({fuente,datos})=>{ new Function(fuente + String.fromCharCode(10) + 'return tapar')()(datos) }, {fuente:FUENTE,datos:m})
    await p.waitForTimeout(400)
    await p.screenshot({path:`${DIR}/${nombre}.png`})
    const t = await p.evaluate(()=>document.body.innerText)
    writeFileSync(`${DIR}/${nombre}.txt`, t, 'utf8')
    console.log(t.trim().length < 60 ? 'VACIA' : 'OK   ', nombre, '|', t.replace(/\n+/g,' · ').slice(0,90))
  } catch(e){ console.log('FALLO', nombre, e.message.slice(0,100)) }
}
await b.close()

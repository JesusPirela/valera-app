// Las imagenes del brochure se recortan de verdad, no solo con CSS: el PDF
// incrusta el archivo entero aunque en pantalla se vea un trozo, y pesaba 3.5 MB.
import { chromium } from 'file:///f:/github/valera-app/node_modules/playwright/index.mjs'
import { readFileSync, writeFileSync, mkdirSync } from 'fs'
const BASE='C:/Users/Alexi/AppData/Local/Temp/claude/5d17ed607373049b/824c801a-fb04-4042-971e-86120d9ba9b9/scratchpad'
const SRC=BASE+'/caps-pub', OUT=BASE+'/caps-bro-jpg'
mkdirSync(OUT,{recursive:true})
// nombre, proporcion ancho/alto del hueco, ancho final en px
const LISTA=[
  ['pub-catalogo', 72/52, 820], ['pub-ficha-cliente', 72/52, 820], ['pub-crm', 72/52, 820],
  ['pub-mi-dia', 57/62, 560], ['pub-coleccion-cliente', 57/62, 560], ['pub-cliente', 57/62, 560],
]
const b=await chromium.launch(); const p=await (await b.newContext()).newPage()
let total=0
for (const [n, prop, ancho] of LISTA) {
  const b64=readFileSync(`${SRC}/${n}.png`).toString('base64')
  const jpg=await p.evaluate(async ([data,prop,ancho])=>{
    const img=new Image()
    await new Promise(r=>{img.onload=r; img.src='data:image/png;base64,'+data})
    const altoRec=Math.min(img.height, Math.round(img.width/prop))   // recorte desde arriba
    const c=document.createElement('canvas')
    c.width=ancho; c.height=Math.round(ancho/prop)
    const g=c.getContext('2d'); g.fillStyle='#fff'; g.fillRect(0,0,c.width,c.height)
    g.drawImage(img, 0, 0, img.width, altoRec, 0, 0, c.width, c.height)
    return c.toDataURL('image/jpeg', 0.78).split(',')[1]
  }, [b64, prop, ancho])
  const buf=Buffer.from(jpg,'base64'); writeFileSync(`${OUT}/${n}.jpg`, buf); total+=buf.length
}
await b.close()
console.log(`${LISTA.length} imagenes, ${(total/1024).toFixed(0)} KB`)

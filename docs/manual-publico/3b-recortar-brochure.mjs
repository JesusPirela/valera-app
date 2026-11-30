// Recortes de verdad (no con CSS) para el brochure largo: el PDF incrusta el
// archivo entero aunque en pantalla se vea un trozo.
import { chromium } from 'file:///f:/github/valera-app/node_modules/playwright/index.mjs'
import { readFileSync, writeFileSync, mkdirSync } from 'fs'
const BASE='C:/Users/Alexi/AppData/Local/Temp/claude/5d17ed607373049b/824c801a-fb04-4042-971e-86120d9ba9b9/scratchpad'
const SRC=BASE+'/caps-pub', OUT=BASE+'/caps-bro-jpg'
mkdirSync(OUT,{recursive:true})
const BANDA=[174/116,1150], ALTO=[57/62,560], FONO=[430/700,470]
const LISTA=[
  ['pub-catalogo',...BANDA], ['pub-ficha',...BANDA], ['pub-ficha-cliente',...BANDA],
  ['pub-crm',...BANDA], ['pub-cliente',...BANDA], ['pub-chats',...BANDA],
  ['pub-university',...BANDA],
  ['pub-coleccion-cliente',...ALTO], ['pub-cliente-nuevo',...ALTO],
  ['pub-perfil',...ALTO], ['pub-zonas',...ALTO],
  ['mov-calendario',...FONO], ['mov-mi-dia',...FONO],
]
const b=await chromium.launch(); const p=await (await b.newContext()).newPage()
let total=0
for (const [n, prop, ancho] of LISTA) {
  const b64=readFileSync(`${SRC}/${n}.png`).toString('base64')
  const jpg=await p.evaluate(async ([data,prop,ancho])=>{
    const img=new Image()
    await new Promise(r=>{img.onload=r; img.src='data:image/png;base64,'+data})
    const altoRec=Math.min(img.height, Math.round(img.width/prop))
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

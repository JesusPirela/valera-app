// Revision del brochure: que ninguna hoja se desborde, que todas las imagenes
// carguen y que ningun texto se quede por debajo del contraste minimo.
import { chromium } from 'file:///f:/github/valera-app/node_modules/playwright/index.mjs'
const SRC='file:///C:/Users/Alexi/AppData/Local/Temp/claude/5d17ed607373049b/824c801a-fb04-4042-971e-86120d9ba9b9/scratchpad/brochure.html'
const b=await chromium.launch()
const p=await (await b.newContext()).newPage()
await p.emulateMedia({media:'print'})
await p.goto(SRC,{waitUntil:'networkidle'}); await p.waitForTimeout(2500)

const img=await p.evaluate(()=>[...document.images].filter(i=>!i.complete||i.naturalWidth===0).map(i=>i.getAttribute('src')))
console.log('imagenes: total', await p.evaluate(()=>document.images.length), '| sin cargar:', img.length?img.join(', '):'ninguna')

const hojas=await p.evaluate(()=>[...document.querySelectorAll('.hoja')].map((h,i)=>{
  const ultimo=[...h.children].filter(c=>getComputedStyle(c).position!=='absolute').pop()
  const limite=h.getBoundingClientRect().bottom - parseFloat(getComputedStyle(h).paddingBottom)
  const fin=ultimo?ultimo.getBoundingClientRect().bottom:0
  return {n:i+1, sobra:+(limite-fin).toFixed(1), desborde:h.scrollHeight-h.clientHeight}
}))
for(const h of hojas) console.log(h.desborde>1||h.sobra<-1?'DESBORDA':'ok      ', 'hoja',h.n,'| margen abajo', h.sobra+'px', '| scroll extra', h.desborde)

const malos=await p.evaluate(()=>{
  const lum=c=>{const [r,g,b]=c.map(v=>{v/=255;return v<=.03928?v/12.92:Math.pow((v+.055)/1.055,2.4)});return .2126*r+.7152*g+.0722*b}
  const rgb=s=>(s.match(/\d+/g)||[]).slice(0,3).map(Number)
  const fondo=el=>{let n=el
    while(n){const c=getComputedStyle(n).backgroundColor; const v=rgb(c)
      if(c!=='rgba(0, 0, 0, 0)' && v.length===3 && !/, 0\)$/.test(c)) return v
      n=n.parentElement}
    return [255,255,255]}
  const out=[]
  for(const el of document.querySelectorAll('*')){
    const t=[...el.childNodes].filter(n=>n.nodeType===3&&n.nodeValue.trim()).map(n=>n.nodeValue.trim()).join(' ')
    if(!t) continue
    const s=getComputedStyle(el)
    const f=rgb(s.color), g=fondo(el)
    if(f.length<3) continue
    const L1=lum(f), L2=lum(g)
    const r=(Math.max(L1,L2)+.05)/(Math.min(L1,L2)+.05)
    const px=parseFloat(s.fontSize), grande = px>=24 || (px>=18.66 && +s.fontWeight>=700)
    const min = grande?3:4.5
    if(r<min) out.push({t:t.slice(0,45), color:s.color, px:+px.toFixed(1), r:+r.toFixed(2), min})
  }
  return out
})
console.log('--- contraste por debajo del minimo:', malos.length)
for(const m of malos) console.log('  ', m.r+':1 (min '+m.min+')', m.px+'px', m.color, '|', m.t)
// El folio va en un ::after y el barrido de arriba no lo ve.
const folios=await p.evaluate(()=>{
  const lum=c=>{const [r,g,b]=c.map(v=>{v/=255;return v<=.03928?v/12.92:Math.pow((v+.055)/1.055,2.4)});return .2126*r+.7152*g+.0722*b}
  const rgb=s=>(s.match(/\d+/g)||[]).slice(0,3).map(Number)
  return [...document.querySelectorAll('.hoja')].map((h,i)=>{
    const s=getComputedStyle(h,'::after')
    const bg=getComputedStyle(h).backgroundColor
    const f=rgb(s.color), g=(bg==='rgba(0, 0, 0, 0)'||/, 0\)$/.test(bg))?[255,255,255]:rgb(bg)
    const L1=lum(f), L2=lum(g)
    return {n:i+1, r:+(((Math.max(L1,L2)+.05)/(Math.min(L1,L2)+.05))).toFixed(2), txt:h.dataset.folio||''}
  }).filter(x=>x.txt)
})
console.log('--- folio (8pt, minimo 4.5):')
for(const f of folios) console.log('  ', f.r<4.5?'BAJO':'ok  ', 'hoja',f.n, f.r+':1')
await b.close()

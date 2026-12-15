// Flyer del ranking mensual: una imagen (1080×1350, formato vertical de
// WhatsApp/Instagram) con cuántos clientes metió y cuántas citas se le
// agendaron a cada prospectador en el mes. Los datos salen de la RPC
// ranking_flyer_mensual (solo admin).
//
// En web se dibuja con html2canvas y se descarga como PNG. En el teléfono
// html2canvas no existe: se genera un PDF de una página con expo-print y se
// abre el menú de compartir (mismo camino que la hoja de ruta).
import { Platform } from 'react-native'

export type FilaFlyer = { id: string; nombre: string | null; avatar_url: string | null; clientes: number; citas: number }

const ANCHO = 1080
const ALTO = 1350
const MAX_TABLA = 9   // filas después del podio; más no caben legibles

const NAVY = '#0d1b2a'
const NAVY_2 = '#13283a'
const ORO = '#c9a84c'
const ORO_CLARO = '#e8cf86'
const TEAL = '#1a6470'

const esc = (s: string) => s.replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!))

function iniciales(n: string | null): string {
  const p = (n ?? '').trim().split(/\s+/).filter(Boolean)
  return ((p[0]?.[0] ?? '') + (p[1]?.[0] ?? '')).toUpperCase() || '?'
}

// "Jesús Alberto Pirela Gómez" → "Jesús Pirela": en el flyer el nombre
// completo no cabe y con nombre + apellido se reconoce a todos.
function nombreCorto(n: string | null): string {
  const p = (n ?? 'Sin nombre').trim().split(/\s+/)
  if (p.length <= 2) return p.join(' ')
  return p.length >= 4 ? `${p[0]} ${p[2]}` : `${p[0]} ${p[1]}`
}

function avatar(f: FilaFlyer, size: number): string {
  const ini = `<div class="ini" style="width:${size}px;height:${size}px;font-size:${Math.round(size * 0.36)}px">${esc(iniciales(f.nombre))}</div>`
  if (!f.avatar_url) return ini
  return `<div class="av" style="width:${size}px;height:${size}px">${ini}<img data-av src="${esc(f.avatar_url)}" crossorigin="anonymous" style="width:${size}px;height:${size}px" /></div>`
}

export function construirHtmlFlyer(filas: FilaFlyer[], tituloMes: string): string {
  const podio = filas.slice(0, 3)
  const resto = filas.slice(3, 3 + MAX_TABLA)
  const faltan = Math.max(0, filas.length - 3 - MAX_TABLA)
  const totCli = filas.reduce((a, f) => a + f.clientes, 0)
  const totCit = filas.reduce((a, f) => a + f.citas, 0)

  // Podio en orden 2 – 1 – 3, el primero al centro y más alto.
  const MEDALLAS = ['🥇', '🥈', '🥉']
  const ordenPodio = [1, 0, 2].filter(i => podio[i])
  const podioHtml = ordenPodio.map(i => {
    const f = podio[i]
    const primero = i === 0
    return `<div class="pod ${primero ? 'pod1' : ''}">
      <div class="medalla">${MEDALLAS[i]}</div>
      ${avatar(f, primero ? 132 : 104)}
      <div class="pod-nom">${esc(nombreCorto(f.nombre))}</div>
      <div class="pod-nums">
        <div><span class="n">${f.citas}</span><span class="l">citas</span></div>
        <div><span class="n">${f.clientes}</span><span class="l">clientes</span></div>
      </div>
    </div>`
  }).join('')

  const filasHtml = resto.map((f, k) => `<div class="fila">
      <div class="pos">${k + 4}</div>
      ${avatar(f, 40)}
      <div class="fnom">${esc(nombreCorto(f.nombre))}</div>
      <div class="fnum">${f.citas}</div>
      <div class="fnum">${f.clientes}</div>
    </div>`).join('')

  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { background: ${NAVY}; }
  .flyer { width: ${ANCHO}px; height: ${ALTO}px; position: relative; overflow: hidden;
           background: radial-gradient(ellipse at 50% 0%, #1d3a52 0%, ${NAVY} 62%);
           font-family: 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; color: #fff;
           padding: 56px 64px 0; }
  .marca { text-align: center; font-size: 20px; letter-spacing: 7px; font-weight: 700; color: ${ORO}; }
  .titulo { text-align: center; white-space: nowrap; font-size: 60px; font-weight: 900; margin-top: 10px; line-height: 1.05; }
  .titulo span { color: ${ORO_CLARO}; }
  .sub { text-align: center; font-size: 24px; color: #9ab0bc; margin-top: 10px; }

  .podio { display: flex; justify-content: center; align-items: flex-end; gap: 26px; margin-top: 30px; }
  .pod { width: 270px; background: ${NAVY_2}; border: 2px solid #24445c; border-radius: 26px;
         padding: 22px 14px 20px; display: flex; flex-direction: column; align-items: center; }
  .pod1 { width: 300px; border-color: ${ORO}; padding-top: 28px; padding-bottom: 26px;
          background: linear-gradient(180deg, #2a3b2f 0%, ${NAVY_2} 55%); }
  .medalla { font-size: 46px; line-height: 1; margin-bottom: 12px; }
  .av { position: relative; border-radius: 50%; overflow: hidden; flex-shrink: 0; }
  .av img { position: absolute; left: 0; top: 0; object-fit: cover; border-radius: 50%; }
  .ini { border-radius: 50%; background: ${TEAL}; color: #fff; font-weight: 800; flex-shrink: 0;
         display: flex; align-items: center; justify-content: center; }
  .pod1 .av, .pod1 > .ini { box-shadow: 0 0 0 5px ${ORO}; }
  .pod-nom { font-size: 27px; font-weight: 800; margin-top: 16px; text-align: center; line-height: 1.15; }
  .pod-nums { display: flex; gap: 22px; margin-top: 14px; }
  .pod-nums div { display: flex; flex-direction: column; align-items: center; }
  .n { font-size: 44px; font-weight: 900; color: ${ORO_CLARO}; line-height: 1; }
  .pod1 .n { font-size: 54px; }
  .l { font-size: 17px; color: #9ab0bc; text-transform: uppercase; letter-spacing: 2px; margin-top: 6px; }

  .tabla { margin-top: 26px; }
  .thead, .fila { display: flex; align-items: center; gap: 18px; padding: 0 26px; }
  .thead { font-size: 16px; letter-spacing: 2.5px; color: ${ORO}; font-weight: 800; text-transform: uppercase; margin-bottom: 8px; }
  .thead .h-nom { flex: 1; padding-left: 110px; }
  .fila { height: 50px; background: rgba(255,255,255,0.045); border-radius: 14px; margin-bottom: 6px; }
  .pos { width: 46px; font-size: 24px; font-weight: 800; color: #7a9aaa; text-align: center; }
  .fnom { flex: 1; font-size: 24px; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .fnum, .h-num { width: 120px; text-align: center; }
  .fnum { font-size: 28px; font-weight: 900; }
  .mas { text-align: center; color: #7a9aaa; font-size: 19px; margin-top: 6px; }

  .pie { position: absolute; left: 0; right: 0; bottom: 0; height: 104px; background: ${ORO};
         color: ${NAVY}; display: flex; align-items: center; justify-content: space-between; padding: 0 64px; }
  .pie-tot { font-size: 27px; font-weight: 800; }
  .pie-tot b { font-size: 34px; font-weight: 900; }
  .pie-marca { font-size: 20px; font-weight: 800; letter-spacing: 3px; text-align: right; }
</style></head><body><div class="flyer">
  <div class="marca">VALERA REAL ESTATE</div>
  <div class="titulo">Ranking de <span>${esc(tituloMes.replace(/ de /, ' '))}</span></div>
  <div class="sub">Citas agendadas y clientes registrados por prospectador</div>
  ${podio.length ? `<div class="podio">${podioHtml}</div>` : '<div class="sub" style="margin-top:80px">Todavía no hay movimiento este mes.</div>'}
  ${resto.length ? `<div class="tabla">
    <div class="thead"><div class="h-nom">Prospectador</div><div class="h-num">Citas</div><div class="h-num">Clientes</div></div>
    ${filasHtml}
    ${faltan ? `<div class="mas">+ ${faltan} prospectador${faltan === 1 ? '' : 'es'} más con movimiento</div>` : ''}
  </div>` : ''}
  <div class="pie">
    <div class="pie-tot">Equipo: <b>${totCit}</b> citas · <b>${totCli}</b> clientes</div>
    <div class="pie-marca">¡VAMOS POR MÁS!</div>
  </div>
</div></body></html>`
}

/** Genera el flyer y lo entrega: PNG descargado en web, PDF compartido en el teléfono. */
export async function generarFlyerRanking(filas: FilaFlyer[], tituloMes: string, nombreArchivo: string): Promise<void> {
  const html = construirHtmlFlyer(filas, tituloMes)

  if (Platform.OS === 'web') {
    const { default: html2canvas } = await import('html2canvas')
    const cont = document.createElement('div')
    cont.style.cssText = `position:absolute;left:-20000px;top:0;width:${ANCHO}px;height:${ALTO}px;z-index:-1`
    cont.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>'))
    const estilo = document.createElement('style')
    estilo.textContent = html.slice(html.indexOf('<style>') + 7, html.indexOf('</style>'))
    cont.appendChild(estilo)
    document.body.appendChild(cont)
    try {
      // Una foto que no carga (o sin permiso de CORS) se quita y queda el
      // círculo con iniciales que está debajo, en vez de un ícono roto.
      await Promise.all(Array.from(cont.querySelectorAll('img[data-av]')).map(el => {
        const img = el as HTMLImageElement
        return new Promise<void>(r => {
          const fin = (ok: boolean) => { if (!ok) img.remove(); r() }
          if (img.complete) return fin(img.naturalWidth > 0)
          img.onload = () => fin(true)
          img.onerror = () => fin(false)
          setTimeout(() => fin(img.complete && img.naturalWidth > 0), 6000)
        })
      }))
      const flyer = cont.querySelector('.flyer') as HTMLElement
      const canvas = await html2canvas(flyer, { scale: 1, width: ANCHO, height: ALTO, backgroundColor: NAVY, useCORS: true, logging: false })
      const a = document.createElement('a')
      a.href = canvas.toDataURL('image/png')
      a.download = nombreArchivo + '.png'
      document.body.appendChild(a)
      a.click()
      a.remove()
    } finally {
      document.body.removeChild(cont)
    }
    return
  }

  const Print = await import('expo-print')
  const Share = await import('expo-sharing')
  const { uri } = await Print.printToFileAsync({ html, width: ANCHO, height: ALTO })
  if (await Share.isAvailableAsync()) {
    await Share.shareAsync(uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle: nombreArchivo })
  }
}

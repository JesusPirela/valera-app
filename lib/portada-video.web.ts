// Portada de un video en el navegador: un cuadro al ~1 s, en JPG de 540 px de
// ancho (~40-80 KB). Se usa para la vista previa de WhatsApp de los reels.
export async function portadaDeVideo(fuente: Blob | string): Promise<Blob | null> {
  const url = typeof fuente === 'string' ? fuente : URL.createObjectURL(fuente)
  try {
    const v = document.createElement('video')
    v.muted = true; v.playsInline = true; v.preload = 'auto'; v.crossOrigin = 'anonymous'; v.src = url
    await new Promise<void>((ok, mal) => { v.onloadeddata = () => ok(); v.onerror = () => mal(new Error('video')); setTimeout(() => mal(new Error('tiempo')), 15000) })
    const t = Math.min(1, (v.duration || 2) * 0.25)
    await new Promise<void>((ok) => { v.onseeked = () => ok(); v.currentTime = t; setTimeout(ok, 4000) })
    const ancho = 540, alto = Math.round((v.videoHeight / Math.max(1, v.videoWidth)) * ancho) || 960
    const c = document.createElement('canvas'); c.width = ancho; c.height = alto
    c.getContext('2d')!.drawImage(v, 0, 0, ancho, alto)
    return await new Promise<Blob | null>((ok) => c.toBlob(b => ok(b), 'image/jpeg', 0.8))
  } catch {
    return null
  } finally {
    if (typeof fuente !== 'string') URL.revokeObjectURL(url)
  }
}

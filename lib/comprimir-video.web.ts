// Compresor de video en el NAVEGADOR (solo web), antes de subir.
//
// Usa el codificador del propio navegador (WebCodecs, con la tarjeta de video)
// vía Mediabunny: rápido, gratis y sin servidor. Baja a 720p (lado corto) en
// H.264 a 2.5 Mbps + AAC 128 kbps: en el celular se ve igual y un video de
// celular pesa de 5 a 8 veces menos. Si el navegador no puede (Safari < 17,
// Firefox viejo) o el resultado no es más ligero, devuelve null y se sube el
// original. Chrome/Edge: sí.

import {
  Input, Output, Conversion, ALL_FORMATS, BlobSource, BufferTarget, Mp4OutputFormat, canEncodeVideo,
} from 'mediabunny'

export type VideoComprimido = { blob: Blob; uri: string; peso: number; antes: number }

export const COMPRIMIR_DESDE_MB = 15     // más chicos no vale la pena
const LADO_CORTO = 720
const BITRATE_VIDEO = 2_500_000
const BITRATE_AUDIO = 128_000

const par = (n: number) => Math.max(2, Math.round(n / 2) * 2)

export async function comprimirVideo(archivo: Blob, onProgreso?: (p: number) => void): Promise<VideoComprimido | null> {
  if (archivo.size < COMPRIMIR_DESDE_MB * 1048576) return null
  if (typeof (globalThis as any).VideoEncoder === 'undefined') return null
  try {
    if (!(await canEncodeVideo('avc', { width: 1280, height: 720, bitrate: BITRATE_VIDEO }))) return null
    const input = new Input({ source: new BlobSource(archivo), formats: ALL_FORMATS })
    const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() })
    const conversion = await Conversion.init({
      input, output,
      video: (track) => {
        const w = track.displayWidth, h = track.displayHeight
        const corto = Math.min(w, h)
        const k = corto > LADO_CORTO ? LADO_CORTO / corto : 1
        return {
          codec: 'avc', bitrate: BITRATE_VIDEO, keyFrameInterval: 2, forceTranscode: true,
          width: par(w * k), height: par(h * k), fit: 'contain',
        }
      },
      audio: { codec: 'aac', bitrate: BITRATE_AUDIO },
      showWarnings: false,
    })
    if (!conversion.isValid) return null
    conversion.onProgress = (p) => onProgreso?.(Math.min(1, Math.max(0, p)))
    await conversion.execute()
    const buffer = (output.target as BufferTarget).buffer
    if (!buffer || buffer.byteLength === 0 || buffer.byteLength >= archivo.size * 0.9) return null
    const blob = new Blob([buffer], { type: 'video/mp4' })
    return { blob, uri: URL.createObjectURL(blob), peso: blob.size, antes: archivo.size }
  } catch (e) {
    console.warn('[comprimir-video]', e)
    return null
  }
}

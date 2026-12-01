import { Platform } from 'react-native'

const MIME_POR_EXT: Record<string, string> = {
  png: 'image/png', webp: 'image/webp', heic: 'image/heic', gif: 'image/gif',
}

// En el celular un Blob se sube a Storage con 0 bytes: ahí va el ArrayBuffer.
export async function leerArchivo(uri: string): Promise<{ cuerpo: Blob | ArrayBuffer; mimeType: string }> {
  const response = await fetch(uri)
  let cuerpo: Blob | ArrayBuffer
  let bytes: number
  let mimeType: string
  if (Platform.OS === 'web') {
    const blob = await response.blob()
    cuerpo = blob
    bytes = blob.size
    mimeType = blob.type || 'image/jpeg'
  } else {
    const buffer = await response.arrayBuffer()
    cuerpo = buffer
    bytes = buffer.byteLength
    const ext = uri.split('?')[0].split('.').pop()?.toLowerCase() ?? ''
    mimeType = MIME_POR_EXT[ext] ?? 'image/jpeg'
  }
  if (bytes === 0) throw new Error('Uno de los archivos llegó vacío. Vuelve a elegirlo.')
  return { cuerpo, mimeType }
}

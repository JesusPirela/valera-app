// En el celular no se comprime (haría falta un módulo nativo y una build nueva
// de tiendas). La versión que sí comprime está en comprimir-video.web.ts.

export type VideoComprimido = { blob: Blob; uri: string; peso: number; antes: number }

export const COMPRIMIR_DESDE_MB = 15

export async function comprimirVideo(_archivo: Blob, _onProgreso?: (p: number) => void): Promise<VideoComprimido | null> {
  return null
}

// Límite de peso para los videos de PROPIEDADES.
//
// Decisión del dueño (14/dic/2026): cada vez que alguien abre un video se
// descarga completo y eso gasta el tráfico mensual de Supabase (uno de 245 MB
// gastó 2.5 GB en una semana). 60 MB alcanza para un recorrido de 2-3 min en
// 720p. El bucket propiedades-videos también lo rechaza en el servidor; esto
// solo avisa ANTES de subir para no esperar la subida en balde.

import { Alert, Platform } from 'react-native'

export const VIDEO_PROPIEDAD_MAX_MB = 60

/** true si el video se puede usar; si pesa de más, avisa y devuelve false. */
export function videoDentroDelLimite(bytes?: number | null, maxMb = VIDEO_PROPIEDAD_MAX_MB): boolean {
  if (!bytes || bytes <= maxMb * 1024 * 1024) return true
  const mb = Math.round(bytes / 1048576)
  const msg = `El video pesa ${mb} MB y el máximo es ${maxMb} MB.\n\n` +
    'Expórtalo en 720p (en CapCut: Exportar → Resolución 720p) y vuelve a elegirlo. En el celular se ve igual y pesa mucho menos.'
  if (Platform.OS === 'web') window.alert(msg)
  else Alert.alert('Video muy pesado', msg)
  return false
}

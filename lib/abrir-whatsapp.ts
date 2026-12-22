// Abre el WhatsApp del cliente (app del celular o WhatsApp Web).
import { Alert, Linking, Platform } from 'react-native'

export function abrirWhatsApp(tel: string | null | undefined) {
  const d = String(tel ?? '').replace(/\D/g, '')
  if (d.length < 10) {
    const m = 'Este cliente no tiene un teléfono válido.'
    return Platform.OS === 'web' ? window.alert(m) : Alert.alert('Sin número', m)
  }
  Linking.openURL(`https://wa.me/${d.length === 10 ? `52${d}` : d}`)
}

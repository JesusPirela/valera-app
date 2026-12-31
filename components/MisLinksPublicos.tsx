// Los links públicos del asesor para compartir (bio de Instagram/TikTok, estados):
// su página de enlaces y el buscador con sus datos.
import { useState } from 'react'
import { View, Text, TouchableOpacity, StyleSheet, Platform } from 'react-native'
import * as Clipboard from 'expo-clipboard'
import { router } from 'expo-router'
import { useColors } from '../lib/ThemeContext'

const BASE = 'https://valeraapp.valerarealestate.com'

export default function MisLinksPublicos({ userId }: { userId: string }) {
  const c = useColors()
  const [copiado, setCopiado] = useState<string | null>(null)
  if (!userId) return null
  const links = [
    { k: 'enlaces', t: '🔗 Mi página de enlaces', d: 'Para la bio de Instagram o TikTok', u: `${BASE}/a/${userId}` },
    { k: 'buscador', t: '🔎 Mi buscador de casas', d: 'Todas las casas, con tu WhatsApp', u: `${BASE}/buscar?a=${userId}` },
  ]
  async function copiar(k: string, u: string) {
    if (Platform.OS === 'web') { try { await navigator.clipboard.writeText(u) } catch { /* ignorar */ } }
    else await Clipboard.setStringAsync(u)
    setCopiado(k)
    setTimeout(() => setCopiado(null), 2000)
  }
  return (
    <View style={[s.caja, { backgroundColor: c.card, borderColor: c.border }]}>
      <Text style={[s.titulo, { color: c.text }]}>Mis links para compartir</Text>
      {links.map(l => (
        <TouchableOpacity key={l.k} style={[s.fila, { borderColor: c.border }]} onPress={() => copiar(l.k, l.u)} activeOpacity={0.8}>
          <View style={{ flex: 1 }}>
            <Text style={[s.nombre, { color: c.text }]}>{l.t}</Text>
            <Text style={[s.desc, { color: c.textMute }]}>{l.d}</Text>
          </View>
          <Text style={[s.copiar, copiado === l.k && { color: '#2e7d32' }]}>{copiado === l.k ? '✓ Copiado' : 'Copiar'}</Text>
        </TouchableOpacity>
      ))}
      <TouchableOpacity style={[s.editar, { borderColor: c.border }]} onPress={() => router.push('/(prospectador)/mi-pagina')} activeOpacity={0.8}>
        <Text style={[s.nombre, { color: c.text }]}>✏️ Editar mi página de enlaces</Text>
      </TouchableOpacity>
    </View>
  )
}

const s = StyleSheet.create({
  caja: { borderWidth: 1, borderRadius: 14, padding: 14, marginTop: 14 },
  titulo: { fontWeight: '800', fontSize: 15, marginBottom: 6 },
  fila: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth },
  nombre: { fontWeight: '700', fontSize: 14 },
  desc: { fontSize: 12, marginTop: 1 },
  copiar: { color: '#42A5F5', fontWeight: '800' },
  editar: { marginTop: 6, borderWidth: 1, borderRadius: 10, paddingVertical: 10, alignItems: 'center' },
})

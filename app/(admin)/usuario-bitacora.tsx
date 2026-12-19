import { useState } from 'react'
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, RefreshControl } from 'react-native'
import { useLocalSearchParams, router } from 'expo-router'
import { useColors } from '../../lib/ThemeContext'
import Bitacora from '../../components/Bitacora'

// La bitácora de un prospectador, vista por un admin: lo mismo que él ve en
// "Mi día", día por día, sin poder escribir notas.
const TEAL = '#1a6470'

export default function UsuarioBitacora() {
  const c = useColors()
  const { id, nombre } = useLocalSearchParams<{ id: string; nombre: string }>()
  const [recarga, setRecarga] = useState(0)

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <View style={s.header}>
        <TouchableOpacity onPress={() => router.canGoBack() ? router.back() : router.replace('/(admin)/prospectadores')}>
          <Text style={{ color: '#fff', fontSize: 20 }}>←</Text>
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={s.headerTitle} numberOfLines={1}>📓 {nombre ?? 'Usuario'}</Text>
          <Text style={s.headerSub}>Bitácora: lo que hizo cada día, por hora</Text>
        </View>
      </View>
      <ScrollView
        contentContainerStyle={{ paddingBottom: 40, maxWidth: 760, width: '100%', alignSelf: 'center' }}
        refreshControl={<RefreshControl refreshing={false} onRefresh={() => setRecarga(n => n + 1)} tintColor={TEAL} />}
      >
        {id ? <Bitacora userId={id} grupo="(admin)" recarga={recarga} titulo="📓 Bitácora" /> : null}
      </ScrollView>
    </View>
  )
}

const s = StyleSheet.create({
  header: {
    backgroundColor: TEAL, paddingTop: 50, paddingBottom: 14, paddingHorizontal: 16,
    flexDirection: 'row', alignItems: 'center', gap: 12,
  },
  headerTitle: { color: '#fff', fontSize: 17, fontWeight: '800' },
  headerSub: { color: 'rgba(255,255,255,0.75)', fontSize: 12 },
})

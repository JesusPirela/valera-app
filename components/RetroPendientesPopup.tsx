// Popup para ASESORES: "tienes varias citas para dar retroalimentación".
// Lista las citas pendientes del asesor; al tocar una abre el wizard de 3
// preguntas y, al guardar, la quita de la lista.
//
// Está montado con `enabled` en (prospectador)/_layout.tsx y en
// (admin)/_layout.tsx. (El comentario que decía "dormido, no está montado en
// ningún layout" quedó viejo: sí lo está.)
//
// "Más tarde" era un setState y el popup volvía a salir al recargar; ahora
// pospone de verdad, con fecha guardada.
import { useEffect, useState } from 'react'
import { Modal, View, Text, TouchableOpacity, StyleSheet, FlatList } from 'react-native'
import { router } from 'expo-router'
import { supabase } from '../lib/supabase'
import { useColors } from '../lib/ThemeContext'
import RetroCitaWizard, { CitaRetro } from './RetroCitaWizard'
import BotonesPosponer from './BotonesPosponer'
import { popupPospuesto, reactivarPopup } from '../lib/posponer'

type Pendiente = { id: string; cliente_nombre: string | null; interesado_en: string | null; dia_cita: string | null }

export default function RetroPendientesPopup({ enabled = false }: { enabled?: boolean }) {
  const c = useColors()
  const [pendientes, setPendientes] = useState<Pendiente[]>([])
  const [abierto, setAbierto] = useState(false)
  const [wizard, setWizard] = useState<CitaRetro | null>(null)

  async function cargar() {
    const { data } = await supabase.rpc('get_mis_citas_pendientes_retro')
    const lista = (data ?? []) as Pendiente[]
    setPendientes(lista)
    // La lista se carga igual (la usa el wizard), pero el modal solo se abre
    // si no está pospuesto.
    if (lista.length > 0 && !(await popupPospuesto('retro-pendientes'))) setAbierto(true)
  }

  useEffect(() => { if (enabled) cargar() }, [enabled])

  if (!enabled || pendientes.length === 0) return null

  return (
    <>
      <Modal visible={abierto && !wizard} transparent animationType="fade" onRequestClose={() => setAbierto(false)}>
        <View style={s.overlay}>
          <View style={[s.card, { backgroundColor: c.card }]}>
            <Text style={s.emoji}>📝</Text>
            <Text style={[s.titulo, { color: c.text }]}>Tienes {pendientes.length} cita{pendientes.length !== 1 ? 's' : ''} por retroalimentar</Text>
            <Text style={[s.sub, { color: c.textMute }]}>Cuéntanos cómo te fue en cada una. Toca una para empezar.</Text>
            <FlatList
              style={{ maxHeight: 300, marginTop: 12 }}
              data={pendientes}
              keyExtractor={p => p.id}
              renderItem={({ item }) => (
                <TouchableOpacity style={[s.item, { borderColor: c.border }]} onPress={() => setWizard(item)}>
                  <View style={{ flex: 1 }}>
                    <Text style={[s.itemNombre, { color: c.text }]} numberOfLines={1}>{item.cliente_nombre || 'Cliente'}</Text>
                    {item.interesado_en ? <Text style={[s.itemSub, { color: c.textMute }]} numberOfLines={1}>🏠 {item.interesado_en}</Text> : null}
                  </View>
                  <Text style={s.itemFlecha}>›</Text>
                </TouchableOpacity>
              )}
            />
            <TouchableOpacity
              style={s.verTodas}
              onPress={() => {
                // Va a atenderlas: el silencio deja de aplicar.
                reactivarPopup('retro-pendientes')
                setAbierto(false)
                router.push('/(prospectador)/mis-retros')
              }}
            >
              <Text style={s.verTodasTxt}>📋 Ver todas mis citas</Text>
            </TouchableOpacity>
            <BotonesPosponer popup="retro-pendientes" onPospuesto={() => setAbierto(false)} />
          </View>
        </View>
      </Modal>

      {wizard && (
        <RetroCitaWizard
          cita={wizard}
          onClose={() => setWizard(null)}
          onSaved={() => { setWizard(null); cargar() }}
        />
      )}
    </>
  )
}

const s = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', padding: 20 },
  card: { borderRadius: 20, padding: 22, maxWidth: 440, width: '100%', alignSelf: 'center' },
  emoji: { fontSize: 34, textAlign: 'center' },
  titulo: { fontSize: 18, fontWeight: '800', textAlign: 'center', marginTop: 6 },
  sub: { fontSize: 13, textAlign: 'center', lineHeight: 19, marginTop: 4 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 12, padding: 12, marginBottom: 8 },
  itemNombre: { fontSize: 15, fontWeight: '700' },
  itemSub: { fontSize: 12, marginTop: 1 },
  itemFlecha: { fontSize: 22, color: '#1a6470', fontWeight: '800' },
  verTodas: { backgroundColor: '#1a6470', borderRadius: 12, paddingVertical: 12, alignItems: 'center', marginTop: 12 },
  verTodasTxt: { color: '#fff', fontSize: 14.5, fontWeight: '800' },
  despues: { paddingVertical: 12, alignItems: 'center', marginTop: 2 },
  despuesTxt: { fontSize: 14, fontWeight: '600' },
})

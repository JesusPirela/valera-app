// Escribir un texto largo con espacio de verdad.
//
// La descripción de una propiedad se editaba en un recuadro de 100 px de alto:
// con una descripción de catorce renglones —que es lo normal desde que la IA
// las arma— se veían tres a la vez y había que ir a tientas. Este cuadro ocupa
// casi toda la pantalla y se abre desde el botón de ampliar.
//
// Escribe DIRECTO sobre el estado de quien lo abre, así que no hay que
// guardar: lo que se escribe aquí ya está en el formulario al cerrar. Eso
// también evita el caso feo de cerrarlo y perder lo escrito.
import { Modal, View, Text, TextInput, TouchableOpacity, StyleSheet, Platform, KeyboardAvoidingView } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useColors } from '../lib/ThemeContext'

export default function EditorTextoGrande({
  visible, titulo, valor, onCambiar, onCerrar, maxLength, placeholder,
}: {
  visible: boolean
  titulo: string
  valor: string
  onCambiar: (v: string) => void
  onCerrar: () => void
  maxLength?: number
  placeholder?: string
}) {
  const c = useColors()
  const renglones = valor ? valor.split('\n').length : 0

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onCerrar}>
      <KeyboardAvoidingView
        style={s.fondo}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={[s.tarjeta, { backgroundColor: c.card, borderColor: c.border }]}>
          <View style={[s.barra, { borderBottomColor: c.border }]}>
            <Text style={[s.titulo, { color: c.text }]} numberOfLines={1}>{titulo}</Text>
            <Text style={[s.cuenta, { color: c.textMute }]}>
              {valor.length}{maxLength ? ` / ${maxLength}` : ''} · {renglones} {renglones === 1 ? 'renglón' : 'renglones'}
            </Text>
            <TouchableOpacity style={s.listo} onPress={onCerrar} accessibilityLabel="Terminar de editar">
              <Ionicons name="checkmark" size={17} color="#fff" />
              <Text style={s.listoTxt}>Listo</Text>
            </TouchableOpacity>
          </View>

          <TextInput
            style={[s.campo, { color: c.text, backgroundColor: c.input }]}
            value={valor}
            onChangeText={onCambiar}
            placeholder={placeholder}
            placeholderTextColor={c.placeholder}
            maxLength={maxLength}
            multiline
            textAlignVertical="top"
            autoFocus
          />

          <Text style={[s.pie, { color: c.textMute, borderTopColor: c.border }]}>
            Lo que escribas aquí ya queda en el formulario. Al cerrar no se pierde
            nada, pero acuérdate de guardar la propiedad.
          </Text>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  )
}

const s = StyleSheet.create({
  fondo: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', padding: 12, justifyContent: 'center' },
  tarjeta: {
    flex: 1, width: '100%', maxWidth: 900, alignSelf: 'center',
    borderRadius: 16, borderWidth: 1, overflow: 'hidden',
  },
  barra: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    paddingHorizontal: 14, paddingVertical: 11, borderBottomWidth: 1,
  },
  titulo: { fontSize: 15.5, fontWeight: '800', flexShrink: 1 },
  cuenta: { fontSize: 11.5, flex: 1, textAlign: 'right' },
  listo: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    backgroundColor: '#1a6470', borderRadius: 10,
    paddingHorizontal: 13, paddingVertical: 8,
  },
  // Blanco sobre #1a6470: 6.1:1.
  listoTxt: { color: '#fff', fontSize: 14, fontWeight: '800' },
  campo: { flex: 1, padding: 16, fontSize: 15, lineHeight: 22 },
  pie: { fontSize: 11.5, paddingHorizontal: 14, paddingVertical: 9, borderTopWidth: 1, lineHeight: 16 },
})

// Comentarios del cliente sobre una casa de la colección ("me gusta la cocina",
// "está muy cara"). Al enviarlo le llega aviso al asesor.
import { useState } from 'react'
import { View, Text, TextInput, TouchableOpacity, StyleSheet, ActivityIndicator } from 'react-native'

export type Comentario = { texto: string; created_at: string }

export default function ComentariosCasa({ comentarios, onEnviar, color = '#1a6470' }: {
  comentarios: Comentario[]
  onEnviar: (texto: string) => Promise<boolean>
  color?: string
}) {
  const [abierto, setAbierto] = useState(false)
  const [texto, setTexto] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState(false)

  async function enviar() {
    const t = texto.trim()
    if (!t || enviando) return
    setEnviando(true); setError(false)
    const ok = await onEnviar(t)
    setEnviando(false)
    if (ok) { setTexto(''); setAbierto(false) } else setError(true)
  }

  return (
    <View style={s.caja} onStartShouldSetResponder={() => true}>
      {comentarios.map((c, i) => (
        <View key={i} style={s.burbuja}>
          <Text style={s.burbujaTxt}>💬 {c.texto}</Text>
        </View>
      ))}
      {abierto ? (
        <View>
          <TextInput
            style={s.input} value={texto} onChangeText={setTexto} maxLength={500} multiline autoFocus
            placeholder="Escribe qué te pareció (ej. me gusta el jardín, la quisiera ver el sábado)"
            placeholderTextColor="#999"
          />
          {error ? <Text style={s.error}>No se pudo enviar. Intenta de nuevo.</Text> : null}
          <View style={s.fila}>
            <TouchableOpacity onPress={() => { setAbierto(false); setTexto('') }} style={s.cancelar}>
              <Text style={{ color: '#777' }}>Cancelar</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={enviar} disabled={!texto.trim() || enviando} style={[s.enviar, { backgroundColor: texto.trim() ? color : '#ccc' }]}>
              {enviando ? <ActivityIndicator color="#fff" size="small" /> : <Text style={s.enviarTxt}>Enviar a mi asesor</Text>}
            </TouchableOpacity>
          </View>
        </View>
      ) : (
        <TouchableOpacity onPress={(e: any) => { e?.stopPropagation?.(); setAbierto(true) }} style={s.abrir} accessibilityRole="button">
          <Text style={[s.abrirTxt, { color }]}>💬 {comentarios.length ? 'Agregar otro comentario' : 'Comentar esta casa'}</Text>
        </TouchableOpacity>
      )}
    </View>
  )
}

const s = StyleSheet.create({
  caja: { marginTop: 10 },
  burbuja: { backgroundColor: '#eef6f7', borderRadius: 10, paddingHorizontal: 10, paddingVertical: 7, marginBottom: 6 },
  burbujaTxt: { color: '#234', fontSize: 13 },
  abrir: { paddingVertical: 6 },
  abrirTxt: { fontWeight: '700', fontSize: 13 },
  input: { borderWidth: 1, borderColor: '#cfd8db', borderRadius: 10, padding: 10, minHeight: 60, color: '#222', fontSize: 14, textAlignVertical: 'top' },
  error: { color: '#c62828', fontSize: 12, marginTop: 4 },
  fila: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: 10, marginTop: 8 },
  cancelar: { padding: 8 },
  enviar: { borderRadius: 10, paddingHorizontal: 14, minHeight: 38, alignItems: 'center', justifyContent: 'center' },
  enviarTxt: { color: '#fff', fontWeight: '800' },
})

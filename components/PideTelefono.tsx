// Antes de compartir algo con sus datos, el asesor sin teléfono lo pone aquí y
// sigue con lo que estaba haciendo. Solo sale a quien no lo tiene.
//
//   const tel = usePideTelefono()
//   onPress={() => tel.antesDe(crear)}
//   {tel.pidiendo ? tel.tarjeta : …}   ← dentro de un Modal que ya está abierto
//   {tel.enModal}                      ← en una pantalla normal
// (Un Modal encima de otro falla en iPhone: por eso hay dos formas.)
import { useRef, useState } from 'react'
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native'
import { useColors } from '../lib/ThemeContext'
import { guardarTelefono, telefonoMx, tengoTelefono } from '../lib/mi-telefono'

type Colores = { txt: string; sub: string; borde: string; fondo: string }

export function usePideTelefono(colores?: Colores) {
  const c = useColors()
  const k = colores ?? { txt: c.text, sub: c.textSub, borde: c.border, fondo: c.bg }
  const [pidiendo, setPidiendo] = useState(false)
  const accion = useRef<(() => void) | null>(null)
  const revisando = useRef(false)
  const tiene = useRef(false)

  // Adelanta la consulta: así `antesDe` corre en el mismo toque. Hace falta para
  // copiar, porque Safari no deja copiar después de esperar a la red.
  async function revisar() { tiene.current = false; tiene.current = await tengoTelefono() }

  /** `alGuardar`: qué hacer después de poner el número, si no es lo mismo. */
  async function antesDe(hacer: () => void, alGuardar = hacer) {
    if (tiene.current) { hacer(); return }
    if (revisando.current) return
    revisando.current = true
    try {
      if (await tengoTelefono()) { hacer(); return }
      accion.current = alGuardar
      setPidiendo(true)
    } finally { revisando.current = false }
  }
  function cancelar() { accion.current = null; setPidiendo(false) }
  function listo() {
    const hacer = accion.current
    tiene.current = true
    cancelar()
    hacer?.()
  }

  const tarjeta = pidiendo ? <Tarjeta k={k} onListo={listo} onCancelar={cancelar} /> : null
  const enModal = (
    <Modal visible={pidiendo} transparent animationType="fade" onRequestClose={cancelar}>
      <KeyboardAvoidingView style={st.velo} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={[st.caja, { backgroundColor: c.card }]}>{tarjeta}</View>
      </KeyboardAvoidingView>
    </Modal>
  )
  return { antesDe, revisar, pidiendo, cancelar, tarjeta, enModal }
}

function Tarjeta({ k, onListo, onCancelar }: { k: Colores; onListo: () => void; onCancelar: () => void }) {
  const [numero, setNumero] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [guardando, setGuardando] = useState(false)

  async function guardar() {
    if (guardando) return
    const diez = telefonoMx(numero)
    if (!diez) { setError('Escribe los 10 dígitos de tu WhatsApp.'); return }
    setGuardando(true); setError(null)
    if (await guardarTelefono(diez)) { onListo(); return }
    setGuardando(false)
    setError('No se pudo guardar. Revisa tu internet e intenta de nuevo.')
  }

  return (
    <View style={{ gap: 10 }}>
      <Text style={[st.titulo, { color: k.txt }]}>¿A qué WhatsApp te escriben tus clientes?</Text>
      <Text style={[st.sub, { color: k.sub }]}>Tu cliente lo usa cuando toca “Quiero visitarla”. Se guarda en tu perfil y no te lo volvemos a pedir.</Text>
      <TextInput
        style={[st.input, { color: k.txt, borderColor: error ? '#d64545' : k.borde, backgroundColor: k.fondo }]}
        value={numero} onChangeText={t => { setNumero(t); setError(null) }}
        placeholder="10 dígitos" placeholderTextColor={k.sub} accessibilityLabel="Tu WhatsApp, 10 dígitos"
        keyboardType="phone-pad" autoComplete="tel" maxLength={20} autoFocus onSubmitEditing={guardar}
      />
      {error ? <Text style={st.error} accessibilityLiveRegion="polite">{error}</Text> : null}
      <TouchableOpacity style={[st.btn, guardando && { opacity: 0.6 }]} onPress={guardar} disabled={guardando} accessibilityRole="button">
        {guardando ? <ActivityIndicator color="#fff" /> : <Text style={st.btnTxt}>Guardar y seguir</Text>}
      </TouchableOpacity>
      <TouchableOpacity style={st.cancelar} onPress={onCancelar} disabled={guardando} accessibilityRole="button">
        <Text style={{ color: k.sub, fontWeight: '700' }}>Ahora no</Text>
      </TouchableOpacity>
    </View>
  )
}

const st = StyleSheet.create({
  velo: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center', padding: 20 },
  caja: { width: '100%', maxWidth: 380, borderRadius: 16, padding: 16 },
  titulo: { fontSize: 16, fontWeight: '900' },
  sub: { fontSize: 13, lineHeight: 18 },
  input: { borderWidth: 1.5, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 11, fontSize: 17 },
  error: { color: '#d64545', fontSize: 12.5, fontWeight: '700' },
  btn: { backgroundColor: '#1a6470', borderRadius: 12, minHeight: 46, alignItems: 'center', justifyContent: 'center' },
  btnTxt: { color: '#fff', fontSize: 15, fontWeight: '800' },
  cancelar: { alignItems: 'center', paddingVertical: 8 },
})

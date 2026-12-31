// Copiar el link de una ficha, en dos versiones:
//  · Link solo: la ficha tal cual.
//  · Con mis datos: la ficha + una barra abajo con el nombre del asesor y los
//    botones "Quiero visitarla" y WhatsApp, que le escriben a ESE asesor (?a=<id>).
// Funciona igual en web y en el celular (un Modal, no Alert: en web Alert no
// muestra botones).
import { useEffect, useState } from 'react'
import { Modal, View, Text, TouchableOpacity, StyleSheet, Platform, Share, KeyboardAvoidingView } from 'react-native'
import * as Clipboard from 'expo-clipboard'
import { getUsuarioActual } from '../lib/sesion'
import { usePideTelefono } from './PideTelefono'

const BASE = 'https://valeraapp.valerarealestate.com'

export default function MenuCopiarFicha({ codigo, onClose, darkMode = false }: { codigo: string | null; onClose: () => void; darkMode?: boolean }) {
  const [copiado, setCopiado] = useState<'puro' | 'datos' | null>(null)
  const [miId, setMiId] = useState<string | null>(null)

  const [guardado, setGuardado] = useState(false)

  useEffect(() => {
    if (!codigo) { setCopiado(null); setGuardado(false); return }
    tel.revisar()
    getUsuarioActual().then(({ data }) => setMiId(data?.user?.id ?? null)).catch(() => {})
  }, [codigo])

  async function copiar(tipo: 'puro' | 'datos') {
    if (!codigo) return
    const url = tipo === 'datos' && miId ? `${BASE}/ficha/${codigo}?a=${miId}` : `${BASE}/ficha/${codigo}`
    try { await Clipboard.setStringAsync(url) } catch { /* se intenta compartir igual */ }
    setCopiado(tipo)
    if (Platform.OS !== 'web') Share.share({ message: url }).catch(() => {})
    setTimeout(onClose, 1100)
  }

  const bg = darkMode ? '#16232b' : '#fff'
  const txt = darkMode ? '#e5edf1' : '#1e293b'
  const sub = darkMode ? '#9fb3bd' : '#64748b'
  const borde = darkMode ? '#2b3d47' : '#e2e8f0'
  // Sin teléfono, la ficha "con mis datos" saldría sin nombre ni botones.
  const tel = usePideTelefono({ txt, sub, borde, fondo: darkMode ? '#0f1a20' : '#f8fafc' })
  function cerrar() { tel.cancelar(); onClose() }

  return (
    <Modal visible={!!codigo} transparent animationType="fade" onRequestClose={cerrar}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <TouchableOpacity style={st.fondo} activeOpacity={1} onPress={cerrar}>
        <TouchableOpacity activeOpacity={1} style={[st.caja, { backgroundColor: bg }]}>
          {tel.pidiendo ? tel.tarjeta : <>
          <Text style={[st.titulo, { color: txt }]}>Copiar ficha {codigo}</Text>
          <TouchableOpacity style={[st.op, { borderColor: borde }]} onPress={() => copiar('puro')} accessibilityRole="button">
            <Text style={[st.opTit, { color: txt }]}>{copiado === 'puro' ? '✓ Copiado' : '🔗 Link solo'}</Text>
            <Text style={[st.opSub, { color: sub }]}>La ficha tal cual, sin datos de nadie.</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[st.op, st.opMain, { borderColor: '#1a6470' }]} onPress={() => tel.antesDe(() => copiar('datos'), Platform.OS === 'web' ? () => setGuardado(true) : undefined)} disabled={!miId} accessibilityRole="button">
            <Text style={[st.opTit, { color: txt }]}>{copiado === 'datos' ? '✓ Copiado' : guardado ? '✓ Número guardado. Toca para copiar' : '👤 Con mis datos'}</Text>
            <Text style={[st.opSub, { color: sub }]}>Abajo sale tu nombre y los botones “Quiero visitarla” y WhatsApp, que te escriben a ti.</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={cerrar} style={st.cancelar} accessibilityRole="button">
            <Text style={{ color: sub, fontWeight: '700' }}>Cancelar</Text>
          </TouchableOpacity>
          </>}
        </TouchableOpacity>
      </TouchableOpacity>
      </KeyboardAvoidingView>
    </Modal>
  )
}

const st = StyleSheet.create({
  fondo: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center', padding: 20 },
  caja: { width: '100%', maxWidth: 380, borderRadius: 16, padding: 16, gap: 10 },
  titulo: { fontSize: 16, fontWeight: '900', marginBottom: 2 },
  op: { borderWidth: 1.5, borderRadius: 12, padding: 12, gap: 3 },
  opMain: { backgroundColor: 'rgba(26,100,112,0.08)' },
  opTit: { fontSize: 15, fontWeight: '800' },
  opSub: { fontSize: 12.5, lineHeight: 17 },
  cancelar: { alignItems: 'center', paddingVertical: 8 },
})

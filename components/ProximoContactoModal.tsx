// "¿Cuándo lo vuelves a contactar?"
//
// El 76% de los clientes activos no tenía próximo contacto (9/dic/2026): sin
// fecha, el cliente se cae de todas las listas y nadie lo vuelve a ver. Esta
// ventana sale al terminar algo con un cliente (en "Mi día" y al cambiarle el
// estado en el CRM) y lo resuelve en un toque.
//
// "Ahora no" existe a propósito: obligar a mentir con una fecha inventada es
// peor que dejarla vacía. Pero es el botón chico, no el grande.

import { useState } from 'react'
import { Modal, View, Text, TouchableOpacity, StyleSheet, ActivityIndicator } from 'react-native'
import SelectorFechaHora from './SelectorFechaHora'
import { useColors } from '../lib/ThemeContext'

const TEAL = '#1a6470'

/** Fecha a las 10:00 (hora del teléfono) dentro de `dias` días. */
function enDias(dias: number): Date {
  const d = new Date()
  d.setDate(d.getDate() + dias)
  d.setHours(10, 0, 0, 0)
  return d
}

export default function ProximoContactoModal({ visible, clienteNombre, onElegir, onCerrar }: {
  visible: boolean
  clienteNombre?: string | null
  onElegir: (fecha: Date) => Promise<void> | void
  onCerrar: () => void
}) {
  const c = useColors()
  const [otra, setOtra] = useState(false)
  const [fecha, setFecha] = useState<Date | null>(null)
  const [guardando, setGuardando] = useState(false)

  async function elegir(d: Date) {
    setGuardando(true)
    try { await onElegir(d) } finally {
      setGuardando(false); setOtra(false); setFecha(null)
    }
  }

  const opciones: { label: string; dias: number }[] = [
    { label: 'Mañana', dias: 1 },
    { label: 'En 3 días', dias: 3 },
    { label: 'En 1 semana', dias: 7 },
    { label: 'En 2 semanas', dias: 14 },
  ]

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCerrar}>
      <View style={s.overlay}>
        <View style={[s.caja, { backgroundColor: c.card }]}>
          <Text style={[s.titulo, { color: c.text }]}>📅 ¿Cuándo lo vuelves a contactar?</Text>
          {clienteNombre ? <Text style={[s.sub, { color: c.textSub }]} numberOfLines={1}>{clienteNombre}</Text> : null}

          {!otra ? (
            <View style={s.grid}>
              {opciones.map(o => (
                <TouchableOpacity key={o.dias} style={s.opcion} disabled={guardando} onPress={() => elegir(enDias(o.dias))}>
                  <Text style={s.opcionTxt}>{o.label}</Text>
                </TouchableOpacity>
              ))}
              <TouchableOpacity style={[s.opcion, s.opcionOtra]} disabled={guardando} onPress={() => setOtra(true)}>
                <Text style={[s.opcionTxt, { color: TEAL }]}>Otra fecha…</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View style={{ marginTop: 6 }}>
              <SelectorFechaHora label="Fecha y hora" value={fecha} onChange={setFecha} />
              <TouchableOpacity
                style={[s.guardar, (!fecha || guardando) && { opacity: 0.5 }]}
                disabled={!fecha || guardando}
                onPress={() => fecha && elegir(fecha)}
              >
                <Text style={s.guardarTxt}>Guardar fecha</Text>
              </TouchableOpacity>
            </View>
          )}

          {guardando
            ? <ActivityIndicator color={TEAL} style={{ marginTop: 12 }} />
            : (
              <TouchableOpacity onPress={() => { setOtra(false); onCerrar() }} style={s.ahoraNo}>
                <Text style={[s.ahoraNoTxt, { color: c.textMute }]}>Ahora no</Text>
              </TouchableOpacity>
            )}
        </View>
      </View>
    </Modal>
  )
}

const s = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', alignItems: 'center', padding: 20 },
  caja: { borderRadius: 18, padding: 20, width: '100%', maxWidth: 400 },
  titulo: { fontSize: 16, fontWeight: '900' },
  sub: { fontSize: 13, marginTop: 3, marginBottom: 6 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  opcion: { flexGrow: 1, flexBasis: '45%', backgroundColor: TEAL, borderRadius: 11, paddingVertical: 12, alignItems: 'center' },
  opcionOtra: { backgroundColor: 'transparent', borderWidth: 1.5, borderColor: TEAL },
  opcionTxt: { color: '#fff', fontWeight: '800', fontSize: 14 },
  guardar: { backgroundColor: TEAL, borderRadius: 11, paddingVertical: 12, alignItems: 'center', marginTop: 10 },
  guardarTxt: { color: '#fff', fontWeight: '800', fontSize: 14 },
  ahoraNo: { alignSelf: 'center', marginTop: 12, padding: 6 },
  ahoraNoTxt: { fontSize: 13, fontWeight: '700' },
})

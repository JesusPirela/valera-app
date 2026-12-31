// "Quiero visitarla": el cliente escoge día y hora tentativos antes de mandar el
// WhatsApp. Se usa en la ficha pública y en las colecciones.
import { useMemo, useState } from 'react'
import { Modal, View, Text, TouchableOpacity, ScrollView, StyleSheet, Pressable } from 'react-native'

export type VisitaElegida = { dia: string; hora: string }

const HORAS = ['9:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00', '17:00', '18:00', '19:00']
const DIAS_ES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
const DIAS_EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MESES_ES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
const MESES_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function proximosDias(en: boolean) {
  const out: { corto: string; largo: string }[] = []
  const hoy = new Date()
  for (let i = 0; i < 8; i++) {
    const d = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() + i)
    const nom = en ? DIAS_EN[d.getDay()] : DIAS_ES[d.getDay()]
    const fecha = en ? `${MESES_EN[d.getMonth()]} ${d.getDate()}` : `${d.getDate()} de ${MESES_ES[d.getMonth()]}`
    const corto = i === 0 ? (en ? 'Today' : 'Hoy') : i === 1 ? (en ? 'Tomorrow' : 'Mañana') : `${nom.slice(0, 3)} ${d.getDate()}`
    out.push({ corto, largo: `${nom} ${fecha}` })
  }
  return out
}

export default function ElegirVisita({ visible, onCerrar, onEnviar, en = false, color = '#00897B' }: {
  visible: boolean
  onCerrar: () => void
  onEnviar: (v: VisitaElegida) => void
  en?: boolean
  color?: string
}) {
  const dias = useMemo(() => proximosDias(en), [en, visible])
  const [dia, setDia] = useState<number | null>(null)
  const [hora, setHora] = useState<string | null>(null)
  const ahora = new Date()
  const horaPasada = (h: string) => dia === 0 && parseInt(h, 10) <= ahora.getHours()
  const listo = dia != null && hora != null && !horaPasada(hora)

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCerrar}>
      <Pressable style={s.fondo} onPress={onCerrar}>
        <Pressable style={s.caja} onPress={() => {}}>
          <Text style={s.titulo}>{en ? 'When would you like to visit?' : '¿Cuándo te gustaría visitarla?'}</Text>
          <Text style={s.sub}>{en ? 'Tentative — your agent will confirm.' : 'Es tentativo: tu asesor te lo confirma.'}</Text>
          <Text style={s.etq}>{en ? 'Day' : 'Día'}</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.fila}>
            {dias.map((d, i) => (
              <TouchableOpacity key={i} style={[s.chip, dia === i && { backgroundColor: color, borderColor: color }]} onPress={() => setDia(i)}>
                <Text style={[s.chipTxt, dia === i && s.chipTxtOn]}>{d.corto}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
          <Text style={s.etq}>{en ? 'Time' : 'Hora'}</Text>
          <View style={s.grid}>
            {HORAS.map(h => {
              const off = horaPasada(h)
              return (
                <TouchableOpacity key={h} disabled={off} style={[s.chip, off && s.chipOff, hora === h && !off && { backgroundColor: color, borderColor: color }]} onPress={() => setHora(h)}>
                  <Text style={[s.chipTxt, hora === h && !off && s.chipTxtOn, off && { color: '#bbb' }]}>{h}</Text>
                </TouchableOpacity>
              )
            })}
          </View>
          <TouchableOpacity
            style={[s.boton, { backgroundColor: listo ? color : '#ccc' }]}
            disabled={!listo}
            onPress={() => { if (listo) { onEnviar({ dia: dias[dia!].largo, hora: hora! }); setDia(null); setHora(null) } }}
          >
            <Text style={s.botonTxt}>{en ? 'Send on WhatsApp' : 'Enviar por WhatsApp'}</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={onCerrar} style={{ alignSelf: 'center', padding: 8 }}>
            <Text style={{ color: '#777' }}>{en ? 'Cancel' : 'Cancelar'}</Text>
          </TouchableOpacity>
        </Pressable>
      </Pressable>
    </Modal>
  )
}

const s = StyleSheet.create({
  fondo: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', alignItems: 'center', padding: 16 },
  caja: { backgroundColor: '#fff', borderRadius: 16, padding: 18, width: '100%', maxWidth: 440 },
  titulo: { fontSize: 18, fontWeight: '800', color: '#222' },
  sub: { fontSize: 13, color: '#777', marginTop: 2, marginBottom: 8 },
  etq: { fontSize: 13, fontWeight: '700', color: '#444', marginTop: 10, marginBottom: 6 },
  fila: { gap: 8, paddingRight: 8 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { borderWidth: 1, borderColor: '#ddd', borderRadius: 18, paddingHorizontal: 14, paddingVertical: 8 },
  chipOff: { backgroundColor: '#f4f4f4' },
  chipTxt: { color: '#333', fontWeight: '600' },
  chipTxtOn: { color: '#fff' },
  boton: { marginTop: 16, borderRadius: 12, minHeight: 46, alignItems: 'center', justifyContent: 'center' },
  botonTxt: { color: '#fff', fontWeight: '800', fontSize: 15 },
})

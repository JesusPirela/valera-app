// Los dos botones de posponer que llevan los popups que salen solos.
//
// Van juntos en un componente porque los tres popups los necesitan iguales:
// si cada uno los escribiera por su cuenta, acabarían con tiempos distintos y
// con textos distintos para la misma cosa.
//
// Apilados y a todo lo ancho, no uno al lado del otro: "No molestar por un
// día" no cabe en media columna en un celular y se partía en dos renglones.
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useColors } from '../lib/ThemeContext'
import {
  posponerPopup, MINUTOS_MAS_TARDE, MINUTOS_UN_DIA, type ClavePopup,
} from '../lib/posponer'

// Las horas van en la etiqueta a propósito. El panel de la alarma ya enseñó
// que si se promete "más tarde" sin decir cuánto, la siguiente vez la persona
// no sabe en qué creer.
const HORAS_MAS_TARDE = Math.round(MINUTOS_MAS_TARDE / 60)

export default function BotonesPosponer({
  popup,
  onPospuesto,
  color,
  sufijo,
}: {
  /** Qué popup se está posponiendo. */
  popup: ClavePopup
  /** Se llama después de guardar, para que el popup se cierre. */
  onPospuesto: () => void
  /** Color del texto. Por omisión, el del tema. */
  color?: string
  /**
   * Para silenciar UNA cosa en vez del popup entero (los avisos mandan el id
   * del aviso). Sin esto, "no molestar por un día" taparía también los avisos
   * que todavía no existen.
   */
  sufijo?: string
}) {
  const c = useColors()
  const txt = color ?? c.text

  async function posponer(minutos: number) {
    await posponerPopup(popup, minutos, sufijo)
    onPospuesto()
  }

  return (
    <View style={s.zona}>
      <TouchableOpacity
        style={[s.btn, { borderColor: txt + '55' }]}
        onPress={() => posponer(MINUTOS_MAS_TARDE)}
        activeOpacity={0.7}
        accessibilityRole="button"
        accessibilityLabel={`Recordármelo más tarde, en ${HORAS_MAS_TARDE} horas`}
      >
        <Ionicons name="time-outline" size={16} color={txt} />
        <Text style={[s.btnTxt, { color: txt }]}>
          Recordármelo más tarde ({HORAS_MAS_TARDE} h)
        </Text>
      </TouchableOpacity>

      <TouchableOpacity
        style={[s.btn, { borderColor: txt + '55' }]}
        onPress={() => posponer(MINUTOS_UN_DIA)}
        activeOpacity={0.7}
        accessibilityRole="button"
        accessibilityLabel="No molestar por un día"
      >
        <Ionicons name="notifications-off-outline" size={16} color={txt} />
        <Text style={[s.btnTxt, { color: txt }]}>No molestar por un día</Text>
      </TouchableOpacity>
    </View>
  )
}

const s = StyleSheet.create({
  zona: { alignSelf: 'stretch', gap: 8, marginTop: 10 },
  btn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7,
    borderWidth: 1, borderRadius: 12, paddingVertical: 11, paddingHorizontal: 12,
  },
  btnTxt: { fontSize: 13.5, fontWeight: '700' },
})

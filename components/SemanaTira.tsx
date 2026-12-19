import { useEffect, useMemo, useState } from 'react'
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { supabase } from '../lib/supabase'
import { hoyMX } from '../lib/fecha-mx'

// Tira de la semana (lunes a domingo) para elegir el día de la bitácora.
// Cada día con actividad lleva un puntito; los días futuros no se pueden tocar.
// Va sobre el encabezado teal de Mi día (texto blanco) o sobre fondo claro.

const LETRAS = ['L', 'M', 'M', 'J', 'V', 'S', 'D']

function sumarDia(fecha: string, delta: number): string {
  const d = new Date(fecha + 'T12:00:00Z')
  d.setUTCDate(d.getUTCDate() + delta)
  return d.toISOString().slice(0, 10)
}
function lunesDe(fecha: string): string {
  const dow = (new Date(fecha + 'T12:00:00Z').getUTCDay() + 6) % 7 // 0 = lunes
  return sumarDia(fecha, -dow)
}

type Props = {
  userId: string
  dia: string
  onDia: (d: string) => void
  recarga?: number
  /** 'oscuro' = sobre el encabezado de color; 'claro' = sobre una tarjeta. */
  tono?: 'oscuro' | 'claro'
  colorClaro?: { text: string; textMute: string; border: string }
}

export default function SemanaTira({ userId, dia, onDia, recarga = 0, tono = 'oscuro', colorClaro }: Props) {
  const hoy = hoyMX()
  const lunes = lunesDe(dia)
  const dias = useMemo(() => Array.from({ length: 7 }, (_, i) => sumarDia(lunes, i)), [lunes])
  const [totales, setTotales] = useState<Record<string, number>>({})

  useEffect(() => {
    if (!userId) return
    let vivo = true
    supabase.rpc('bitacora_semana', { p_user_id: userId, p_desde: dias[0], p_hasta: dias[6] < hoy ? dias[6] : hoy })
      .then(({ data }) => {
        if (!vivo || !data) return
        const m: Record<string, number> = {}
        for (const r of data as { dia: string; total: number }[]) m[r.dia] = r.total
        setTotales(m)
      })
    return () => { vivo = false }
  }, [userId, lunes, recarga])

  const osc = tono === 'oscuro'
  const txt = osc ? '#fff' : colorClaro?.text ?? '#1a1a2e'
  const mute = osc ? 'rgba(255,255,255,0.6)' : colorClaro?.textMute ?? '#94a3b8'
  const selBg = osc ? '#fff' : '#1a6470'
  const selTxt = osc ? '#1a6470' : '#fff'
  const esEstaSemana = lunes === lunesDe(hoy)

  return (
    <View style={st.fila}>
      <TouchableOpacity onPress={() => onDia(sumarDia(lunes, -7))} hitSlop={8} style={st.flecha}>
        <Ionicons name="chevron-back" size={18} color={txt} />
      </TouchableOpacity>
      <View style={st.dias}>
        {dias.map((d, i) => {
          const futuro = d > hoy
          const sel = d === dia
          const n = totales[d] ?? 0
          return (
            <TouchableOpacity key={d} disabled={futuro} onPress={() => onDia(d)} activeOpacity={0.75}
              style={[st.dia, sel && { backgroundColor: selBg }, futuro && { opacity: 0.35 },
                      !sel && d === hoy && { borderWidth: 1.5, borderColor: osc ? 'rgba(255,255,255,0.7)' : '#1a6470' }]}>
              <Text style={[st.letra, { color: sel ? selTxt : mute }]}>{LETRAS[i]}</Text>
              <Text style={[st.num, { color: sel ? selTxt : txt }]}>{Number(d.slice(8))}</Text>
              <View style={[st.punto, { backgroundColor: n ? (sel ? selTxt : osc ? '#4ade80' : '#1a6470') : 'transparent' }]} />
            </TouchableOpacity>
          )
        })}
      </View>
      <TouchableOpacity onPress={() => !esEstaSemana && onDia(sumarDia(lunes, 7) > hoy ? hoy : sumarDia(lunes, 7))}
        disabled={esEstaSemana} hitSlop={8} style={[st.flecha, esEstaSemana && { opacity: 0.3 }]}>
        <Ionicons name="chevron-forward" size={18} color={txt} />
      </TouchableOpacity>
    </View>
  )
}

const st = StyleSheet.create({
  fila: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  flecha: { padding: 4 },
  dias: { flex: 1, flexDirection: 'row', justifyContent: 'space-between', gap: 4 },
  dia: { flex: 1, alignItems: 'center', paddingVertical: 6, borderRadius: 12, maxWidth: 52 },
  letra: { fontSize: 10.5, fontWeight: '800' },
  num: { fontSize: 15, fontWeight: '900', marginTop: 1 },
  punto: { width: 5, height: 5, borderRadius: 3, marginTop: 3 },
})

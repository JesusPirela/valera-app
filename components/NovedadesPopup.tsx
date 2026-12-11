// Popup de novedades de la app: sale al entrar SOLO si hay alguna que esta
// persona no ha visto. Al tocar "Entendido" queda vista y ya no vuelve a
// salir; después se pueden releer en Valera IA → 📰 Novedades.
//
// Espera unos segundos antes de preguntar para no encimarse con los otros
// popups que salen al abrir (leads de campaña, anuncios, ascenso).
import { useEffect, useState } from 'react'
import { Modal, View, Text, TouchableOpacity, StyleSheet, ScrollView } from 'react-native'
import { useColors } from '../lib/ThemeContext'
import { Novedad, novedadesPendientes, marcarNovedadesVistas, fechaNovedad } from '../lib/novedades'

const ESPERA_MS = 4000

/** Una novedad: título, fecha y sus puntos. La usan el popup y el panel de Valera IA. */
// El chat de Valera IA siempre es oscuro, sin importar el tema de la app.
const OSCURO = { card: '#13283a', border: '#1e3a4a', text: '#e8f0f4', textSub: '#9ab0bc', textMute: '#7a9aaa' }

export function TarjetaNovedad({ n, nueva, oscuro }: { n: Novedad; nueva?: boolean; oscuro?: boolean }) {
  const tema = useColors()
  const c = oscuro ? OSCURO : tema
  return (
    <View style={[s.tarjeta, { backgroundColor: c.card, borderColor: c.border }]}>
      <View style={s.tarjetaHead}>
        <Text style={[s.titulo, { color: c.text }]}>{n.titulo}</Text>
        {nueva ? <Text style={s.nueva}>NUEVO</Text> : null}
      </View>
      <Text style={[s.fecha, { color: c.textMute }]}>{fechaNovedad(n.fecha)}</Text>
      {n.resumen ? <Text style={[s.resumen, { color: c.textSub }]}>{n.resumen}</Text> : null}
      {n.puntos.map((p, i) => (
        <View key={i} style={s.punto}>
          <Text style={[s.vineta, { color: oscuro ? '#c9a84c' : '#1a6470' }]}>•</Text>
          <Text style={[s.puntoTxt, { color: c.text }]}>{p}</Text>
        </View>
      ))}
    </View>
  )
}

export default function NovedadesPopup() {
  const c = useColors()
  const [lista, setLista] = useState<Novedad[]>([])
  const [guardando, setGuardando] = useState(false)

  useEffect(() => {
    let vivo = true
    const t = setTimeout(() => {
      novedadesPendientes()
        .then(n => { if (vivo) setLista(n) })
        .catch(() => { /* sin red o migración pendiente: no se enseña nada */ })
    }, ESPERA_MS)
    return () => { vivo = false; clearTimeout(t) }
  }, [])

  async function entendido() {
    if (!lista.length) return
    setGuardando(true)
    const hasta = Math.max(...lista.map(n => n.id))
    try { await marcarNovedadesVistas(hasta) } catch { /* si falla, saldrá otra vez la próxima: mejor eso que perderla */ }
    setGuardando(false)
    setLista([])
  }

  if (!lista.length) return null
  return (
    <Modal visible transparent animationType="fade" onRequestClose={entendido}>
      <View style={s.fondo}>
        <View style={[s.caja, { backgroundColor: c.bg }]}>
          <View style={s.cabecera}>
            <Text style={s.cabeceraIcono}>📰</Text>
            <Text style={s.cabeceraTxt}>Novedades de la app</Text>
          </View>
          <ScrollView style={{ maxHeight: 420 }} contentContainerStyle={{ padding: 14, gap: 12 }}>
            {lista.map(n => <TarjetaNovedad key={n.id} n={n} />)}
          </ScrollView>
          <Text style={[s.pie, { color: c.textMute }]}>Las vuelves a ver cuando quieras en Valera IA → 📰 Novedades.</Text>
          <TouchableOpacity style={[s.boton, guardando && { opacity: 0.6 }]} onPress={entendido} disabled={guardando}>
            <Text style={s.botonTxt}>Entendido</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  )
}

const s = StyleSheet.create({
  fondo: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'center', alignItems: 'center', padding: 18 },
  caja: { width: '100%', maxWidth: 460, borderRadius: 18, overflow: 'hidden' },
  cabecera: { backgroundColor: '#1a6470', flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 14 },
  cabeceraIcono: { fontSize: 22 },
  cabeceraTxt: { color: '#fff', fontSize: 17, fontWeight: '800' },
  tarjeta: { borderWidth: 1, borderRadius: 14, padding: 14, gap: 6 },
  tarjetaHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  titulo: { fontSize: 16, fontWeight: '800', flexShrink: 1 },
  nueva: { backgroundColor: '#e11d48', color: '#fff', fontSize: 10, fontWeight: '800', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6, overflow: 'hidden' },
  fecha: { fontSize: 12 },
  resumen: { fontSize: 14, marginTop: 2 },
  punto: { flexDirection: 'row', gap: 8, alignItems: 'flex-start' },
  vineta: { fontSize: 16, lineHeight: 20, fontWeight: '800' },
  puntoTxt: { fontSize: 14, lineHeight: 20, flex: 1 },
  pie: { fontSize: 12, textAlign: 'center', paddingHorizontal: 16, paddingBottom: 6 },
  boton: { backgroundColor: '#1a6470', margin: 14, marginTop: 6, borderRadius: 12, paddingVertical: 13, alignItems: 'center' },
  botonTxt: { color: '#fff', fontSize: 15, fontWeight: '800' },
})

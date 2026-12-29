// 📊 Medidor de consumo de la IA del bot de campañas.
// Cuántos tokens gastó el bot en el mes y cuánto costaría eso con una IA de
// paga. Hoy el bot usa IAs gratuitas, así que lo real es $0: esto sirve para
// saber cuánto costaría cambiar a una de paga (más lista y sin límites).
// Pensado primero para celular: todo en una columna, sin tablas anchas.
import { useEffect, useState } from 'react'
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator, Modal } from 'react-native'
import { supabase } from '../lib/supabase'
import { useColors } from '../lib/ThemeContext'

const TEAL = '#1a6470'
// Precio por millón de tokens (USD), entrada / salida.
const PRECIOS = [
  { nombre: 'Claude Haiku 5.5', nota: 'Económica, buena para platicar', entrada: 0.10, salida: 0.50 },
  { nombre: 'Claude Sonnet 5.5', nota: 'La recomendada para el bot', entrada: 2, salida: 10 },
  { nombre: 'Claude Opus 5.5', nota: 'La más lista (de más)', entrada: 4, salida: 20 },
]
const TIPO_CAMBIO = 18.5   // pesos por dólar, aproximado
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']

type Uso = {
  mes: string; diasMes: number; diasVan: number
  total: { respuestas: number; estimadas: number; entrada: number; salida: number; pláticas: number; reales: number; costoUsd?: number }
  porCampania: Record<string, { respuestas: number; entrada: number; salida: number }>
  porModelo: Record<string, number>
  porDia: Record<string, { entrada: number; salida: number }>
}

const miles = (n: number) => Math.round(n).toLocaleString('es-MX')
const corto = (n: number) => n >= 1e6 ? `${(n / 1e6).toFixed(1)} M` : n >= 1e3 ? `${Math.round(n / 1e3)} mil` : String(Math.round(n))
const usd = (n: number) => n < 0.01 && n > 0 ? '< $0.01' : `$${n.toFixed(2)}`
const mxn = (n: number) => `$${(n * TIPO_CAMBIO).toLocaleString('es-MX', { maximumFractionDigits: n * TIPO_CAMBIO < 10 ? 2 : 0 })}`
const costo = (p: typeof PRECIOS[number], e: number, s: number) => (e * p.entrada + s * p.salida) / 1e6

function mesActual() {
  const d = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Mexico_City' }))
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}
function moverMes(mes: string, n: number) {
  const [y, m] = mes.split('-').map(Number)
  const d = new Date(y, m - 1 + n, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

// Tarjetita para la lista de campañas: abre el medidor completo.
export function TarjetaConsumoIA() {
  const c = useColors()
  const [abierto, setAbierto] = useState(false)
  const [uso, setUso] = useState<Uso | null>(null)
  useEffect(() => {
    supabase.functions.invoke('bot-campania', { body: { uso_ia: mesActual() } }).then(({ data }) => { if (data?.total) setUso(data) })
  }, [abierto])
  const tok = uso ? uso.total.entrada + uso.total.salida : 0
  const proy = uso && uso.diasVan ? uso.diasMes / uso.diasVan : 1
  const sonnet = uso ? costo(PRECIOS[1], uso.total.entrada * proy, uso.total.salida * proy) : 0
  return (
    <>
      <TouchableOpacity activeOpacity={0.85} onPress={() => setAbierto(true)} style={[s.tarjeta, { backgroundColor: c.card, borderColor: c.border }]}>
        <View style={[s.icono, { backgroundColor: TEAL + '22' }]}><Text style={{ fontSize: 20 }}>📊</Text></View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[s.tit, { color: c.text }]}>Consumo de IA este mes</Text>
          <Text style={[s.sub, { color: c.textMute }]} numberOfLines={2}>
            {uso ? `${corto(tok)} tokens · ${uso.total.respuestas} respuestas · gastado este mes ${uso.total.costoUsd ? `${mxn(uso.total.costoUsd)} MXN` : '$0 (gratis)'} · con Sonnet ≈ ${mxn(sonnet)} MXN al mes` : 'Calculando…'}
          </Text>
        </View>
        <Text style={{ color: c.textMute, fontSize: 18 }}>›</Text>
      </TouchableOpacity>
      <MedidorConsumoIA visible={abierto} onClose={() => setAbierto(false)} />
    </>
  )
}

export function MedidorConsumoIA({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const c = useColors()
  const [mes, setMes] = useState(mesActual())
  const [uso, setUso] = useState<Uso | null>(null)
  const [cargando, setCargando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [diaSel, setDiaSel] = useState<string | null>(null)

  useEffect(() => {
    if (!visible) return
    setCargando(true); setError(null); setDiaSel(null)
    supabase.functions.invoke('bot-campania', { body: { uso_ia: mes } }).then(({ data, error: e }) => {
      if (e || data?.error) setError(data?.error ?? e?.message ?? 'No se pudo calcular')
      else setUso(data as Uso)
      setCargando(false)
    })
  }, [visible, mes])

  const [y, m] = mes.split('-').map(Number)
  const esActual = mes === mesActual()
  const t = uso?.total
  const tok = t ? t.entrada + t.salida : 0
  const factor = uso && esActual && uso.diasVan ? uso.diasMes / uso.diasVan : 1
  const dias = uso ? Array.from({ length: uso.diasMes }, (_, i) => {
    const k = `${mes}-${String(i + 1).padStart(2, '0')}`
    const d = uso.porDia[k]
    return { k, n: i + 1, v: d ? d.entrada + d.salida : 0 }
  }) : []
  const max = Math.max(1, ...dias.map(d => d.v))
  const sel = dias.find(d => d.k === diaSel)
  const camps = uso ? Object.entries(uso.porCampania).sort((a, b) => (b[1].entrada + b[1].salida) - (a[1].entrada + a[1].salida)) : []

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={s.fondo}>
        <View style={[s.hoja, { backgroundColor: c.bg }]}>
          <View style={s.agarre} />
          <View style={[s.fila, { paddingHorizontal: 18, paddingBottom: 8 }]}>
            <Text style={[s.titulo, { color: c.text, flex: 1 }]}>📊 Consumo de IA</Text>
            <TouchableOpacity onPress={onClose} style={[s.cerrar, { backgroundColor: c.card }]}><Text style={{ color: c.text, fontSize: 16 }}>✕</Text></TouchableOpacity>
          </View>

          {/* Mes */}
          <View style={[s.mes, { backgroundColor: c.card, borderColor: c.border }]}>
            <TouchableOpacity style={s.flecha} onPress={() => setMes(moverMes(mes, -1))}><Text style={{ color: c.text, fontSize: 18 }}>‹</Text></TouchableOpacity>
            <Text style={{ color: c.text, fontWeight: '800', flex: 1, textAlign: 'center', textTransform: 'capitalize' }}>{MESES[m - 1]} {y}</Text>
            <TouchableOpacity style={[s.flecha, esActual && { opacity: 0.3 }]} disabled={esActual} onPress={() => setMes(moverMes(mes, 1))}><Text style={{ color: c.text, fontSize: 18 }}>›</Text></TouchableOpacity>
          </View>

          {cargando ? <ActivityIndicator color={TEAL} style={{ marginVertical: 40 }} /> : error ? (
            <Text style={[s.sub, { color: c.textMute, textAlign: 'center', margin: 30 }]}>⚠️ {error}</Text>
          ) : !!t && (
            <ScrollView contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 40 }}>
              {/* Lo principal */}
              <View style={[s.hero, { backgroundColor: TEAL }]}>
                <Text style={s.heroEt}>Tokens gastados {esActual ? 'en lo que va del mes' : 'en el mes'}</Text>
                <Text style={s.heroNum}>{miles(tok)}</Text>
                <Text style={s.heroSub}>{miles(t.entrada)} de entrada (lo que lee) · {miles(t.salida)} de salida (lo que escribe)</Text>
                <View style={[s.fila, { gap: 8, marginTop: 10, flexWrap: 'wrap' }]}>
                  <View style={s.heroChip}><Text style={s.heroChipTxt}>💬 {t.respuestas} respuestas</Text></View>
                  <View style={s.heroChip}><Text style={s.heroChipTxt}>👥 {t.pláticas} pláticas ({t.reales} reales)</Text></View>
                  {t.respuestas > 0 && <View style={s.heroChip}><Text style={s.heroChipTxt}>≈ {miles(tok / t.respuestas)} por respuesta</Text></View>}
                </View>
              </View>
              {esActual && t.respuestas > 0 && (
                <Text style={[s.sub, { color: c.textMute }]}>
                  Van {uso!.diasVan} de {uso!.diasMes} días. A este ritmo el mes cerraría en ≈ {miles(tok * factor)} tokens.
                </Text>
              )}

              {/* Cuánto costaría */}
              <Text style={[s.seccion, { color: c.text }]}>Si fuera una IA de paga</Text>
              <View style={[s.opcion, { backgroundColor: c.card, borderColor: '#16a34a66' }]}>
                <View style={{ flex: 1 }}>
                  <Text style={[s.tit, { color: c.text }]}>La actual (gratis)</Text>
                  <Text style={[s.sub, { color: c.textMute }]}>IAs gratuitas con límite diario</Text>
                </View>
                <Text style={[s.precio, { color: '#16a34a' }]}>$0</Text>
              </View>
              {PRECIOS.map(p => {
                const ahora = costo(p, t.entrada, t.salida)
                const mesCompleto = ahora * factor
                return (
                  <View key={p.nombre} style={[s.opcion, { backgroundColor: c.card, borderColor: c.border }]}>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={[s.tit, { color: c.text }]}>{p.nombre}</Text>
                      <Text style={[s.sub, { color: c.textMute }]}>{p.nota}</Text>
                      {esActual && <Text style={[s.sub, { color: c.textMute, marginTop: 2 }]}>Mes completo ≈ {mxn(mesCompleto)} MXN</Text>}
                    </View>
                    <View style={{ alignItems: 'flex-end' }}>
                      <Text style={[s.precio, { color: c.text }]}>{mxn(ahora)}</Text>
                      <Text style={[s.sub, { color: c.textMute }]}>{usd(ahora)} USD</Text>
                    </View>
                  </View>
                )
              })}
              <Text style={[s.mini, { color: c.textMute }]}>
                Precios por millón de tokens: Haiku $0.10 / $0.50 · Sonnet $2 / $10 · Opus $4 / $20 USD (entrada / salida). Dólar a ${TIPO_CAMBIO} pesos aprox. No incluye lo que cobra WhatsApp/Twilio por mensaje.
              </Text>

              {/* Por día */}
              {t.respuestas > 0 && (
                <>
                  <Text style={[s.seccion, { color: c.text }]}>Por día</Text>
                  <View style={[s.caja, { backgroundColor: c.card, borderColor: c.border }]}>
                    <Text style={[s.sub, { color: c.textMute, minHeight: 18 }]}>
                      {sel ? `${sel.n} de ${MESES[m - 1]}: ${miles(sel.v)} tokens` : 'Toca un día para ver su consumo'}
                    </Text>
                    <View style={s.barras}>
                      {dias.map(d => (
                        <TouchableOpacity key={d.k} style={s.barraHit} onPress={() => setDiaSel(d.k === diaSel ? null : d.k)}>
                          <View style={[s.barra, { height: d.v ? Math.max(4, (d.v / max) * 90) : 2, backgroundColor: d.v ? (d.k === diaSel ? '#0f3d44' : TEAL) : c.border }]} />
                        </TouchableOpacity>
                      ))}
                    </View>
                    <View style={[s.fila, { justifyContent: 'space-between' }]}>
                      <Text style={[s.mini, { color: c.textMute }]}>1</Text>
                      <Text style={[s.mini, { color: c.textMute }]}>15</Text>
                      <Text style={[s.mini, { color: c.textMute }]}>{uso!.diasMes}</Text>
                    </View>
                  </View>
                </>
              )}

              {/* Por campaña */}
              {camps.length > 0 && (
                <>
                  <Text style={[s.seccion, { color: c.text }]}>Por campaña</Text>
                  {camps.map(([n, v]) => {
                    const tk = v.entrada + v.salida
                    return (
                      <View key={n} style={[s.opcion, { backgroundColor: c.card, borderColor: c.border }]}>
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <Text style={[s.tit, { color: c.text }]} numberOfLines={1}>{n}</Text>
                          <Text style={[s.sub, { color: c.textMute }]}>{v.respuestas} respuestas · {corto(tk)} tokens</Text>
                          <View style={[s.mini2, { backgroundColor: c.bg }]}><View style={{ width: `${Math.max(3, (tk / Math.max(1, tok)) * 100)}%`, backgroundColor: TEAL, height: '100%', borderRadius: 3 }} /></View>
                        </View>
                        <View style={{ alignItems: 'flex-end' }}>
                          <Text style={[s.tit, { color: c.text }]}>{mxn(costo(PRECIOS[1], v.entrada, v.salida))}</Text>
                          <Text style={[s.mini, { color: c.textMute }]}>con Sonnet</Text>
                        </View>
                      </View>
                    )
                  })}
                </>
              )}

              {t.estimadas > 0 && (
                <Text style={[s.mini, { color: c.textMute }]}>
                  * {t.estimadas} respuesta{t.estimadas === 1 ? '' : 's'} de antes de poner el medidor se contaron con un promedio (4,000 de entrada y 300 de salida).
                </Text>
              )}
              {t.respuestas === 0 && <Text style={[s.sub, { color: c.textMute, textAlign: 'center' }]}>El bot no contestó mensajes en este mes.</Text>}
            </ScrollView>
          )}
        </View>
      </View>
    </Modal>
  )
}

const s = StyleSheet.create({
  tarjeta: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderRadius: 26, padding: 14, width: '100%' },
  icono: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  tit: { fontSize: 14, fontWeight: '800' },
  sub: { fontSize: 12, lineHeight: 17 },
  mini: { fontSize: 11, lineHeight: 15 },
  fila: { flexDirection: 'row', alignItems: 'center' },
  fondo: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end', alignItems: 'center' },
  hoja: { width: '100%', maxWidth: 620, maxHeight: '92%', borderTopLeftRadius: 30, borderTopRightRadius: 30, paddingTop: 8 },
  agarre: { width: 44, height: 5, borderRadius: 3, backgroundColor: '#8886', alignSelf: 'center', marginBottom: 10 },
  titulo: { fontSize: 19, fontWeight: '900' },
  cerrar: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  mes: { flexDirection: 'row', alignItems: 'center', marginHorizontal: 16, borderWidth: 1, borderRadius: 999, padding: 4 },
  flecha: { width: 40, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  hero: { borderRadius: 28, padding: 20 },
  heroEt: { color: 'rgba(255,255,255,0.85)', fontSize: 12, fontWeight: '700' },
  heroNum: { color: '#fff', fontSize: 38, fontWeight: '900', marginVertical: 2 },
  heroSub: { color: 'rgba(255,255,255,0.85)', fontSize: 12, lineHeight: 17 },
  heroChip: { backgroundColor: 'rgba(255,255,255,0.18)', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
  heroChipTxt: { color: '#fff', fontSize: 11, fontWeight: '800' },
  seccion: { fontSize: 15, fontWeight: '900', marginTop: 4 },
  opcion: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderRadius: 22, padding: 14 },
  precio: { fontSize: 18, fontWeight: '900' },
  caja: { borderWidth: 1, borderRadius: 22, padding: 14, gap: 8 },
  barras: { flexDirection: 'row', alignItems: 'flex-end', height: 96, gap: 1 },
  barraHit: { flex: 1, height: '100%', justifyContent: 'flex-end' },
  barra: { borderTopLeftRadius: 3, borderTopRightRadius: 3, width: '80%', alignSelf: 'center' },
  mini2: { height: 6, borderRadius: 3, overflow: 'hidden', marginTop: 6 },
})

// 💬 Chats del bot — la lista de pláticas del bot, como la de WhatsApp.
// Cada quien ve las suyas (las de sus campañas y las de sus leads); admin,
// supervisor y gerente ven todas. Tocar una abre la plática (en vivo), desde
// donde se puede abrir el WhatsApp del cliente o tomar la plática.
import { useCallback, useMemo, useState } from 'react'
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator, TextInput, RefreshControl, useWindowDimensions } from 'react-native'
import { router, useFocusEffect } from 'expo-router'
import { supabase } from '../../lib/supabase'
import { abrirWhatsApp } from '../../lib/abrir-whatsapp'
import { ETAPA_BOT, etapaBot } from '../../lib/etapa-bot'

type Chat = {
  id: string; nombre: string | null; telefono: string | null; estado: string; motivo_listo: string | null
  cita: { texto?: string } | null; updated_at: string; simulacion: boolean; bot_pausado: boolean
  campania: string | null; total: number; ultimo: { rol: string; texto: string } | null; sinLeer: boolean; respondio?: boolean
  // ¿Ya está en el CRM? (por teléfono): normal o bandeja de leads, y si ya lo contactaron.
  crm: { donde: 'crm' | 'leads'; contactado: boolean; mio: boolean; de: string | null; cliente_id: string } | null
}
const etiquetaCrm = (c: NonNullable<Chat['crm']>) => {
  const de = c.mio ? '' : c.de ? ` de ${c.de.split(' ')[0]}` : ''
  if (c.donde === 'crm') return { txt: `📋 En ${c.mio ? 'tu ' : ''}CRM${de}`, color: '#22c55e' }
  return c.contactado
    ? { txt: `📣 Leads${de} · contactado`, color: '#38bdf8' }
    : { txt: `📣 Leads${de} · sin contactar`, color: '#f5a623' }
}
const WA = { fondo: '#111b21', barra: '#202c33', input: '#202c33', texto: '#e9edef', gris: '#8696a0', verde: '#00a884', linea: '#222d34' }
const ESTADO: Record<string, { txt: string; color: string }> = {
  pendiente: { txt: 'Sin contactar', color: '#8696a0' },
  conversando: { txt: 'Platicando', color: '#53bdeb' },
  listo: { txt: 'Listo', color: '#00a884' },
  asignado: { txt: 'En CRM', color: '#a78bfa' },
  no_interesa: { txt: 'No le interesa', color: '#f15c6d' },
  sin_respuesta: { txt: 'No contestó', color: '#f5a623' },
}
const FILTROS = [
  { k: 'todos', txt: 'Todos' }, { k: 'sinleer', txt: 'Sin leer' }, { k: 'cita', txt: '📅 Con cita' },
  { k: 'listo', txt: '✅ Listos' }, { k: 'persona', txt: '✋ Atiende persona' },
] as const
const COLORES = ['#1a6470', '#7c3aed', '#b45309', '#0284c7', '#be185d', '#15803d']

const cuando = (iso: string) => {
  const d = new Date(iso), hoy = new Date()
  if (d.toDateString() === hoy.toDateString()) return d.toLocaleTimeString('es-MX', { hour: 'numeric', minute: '2-digit' })
  const ayer = new Date(); ayer.setDate(hoy.getDate() - 1)
  if (d.toDateString() === ayer.toDateString()) return 'Ayer'
  return d.toLocaleDateString('es-MX', { day: 'numeric', month: 'short' })
}

export default function ChatsBot() {
  const [chats, setChats] = useState<Chat[]>([])
  const [cargando, setCargando] = useState(true)
  const [refrescando, setRefrescando] = useState(false)
  const [buscar, setBuscar] = useState('')
  const [filtro, setFiltro] = useState<typeof FILTROS[number]['k']>('todos')
  const [verSim, setVerSim] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const angosto = useWindowDimensions().width < 520

  const cargar = useCallback(async () => {
    const { data, error: e } = await supabase.functions.invoke('bot-campania', { body: { listar: true } })
    if (e || data?.error) setError(data?.error ?? e?.message ?? 'No se pudo cargar')
    else { setError(null); setChats((data?.chats ?? []) as Chat[]) }
    setCargando(false); setRefrescando(false)
  }, [])
  useFocusEffect(useCallback(() => {
    cargar()
    const t = setInterval(cargar, 15000)   // que se vea moverse, como WhatsApp
    return () => clearInterval(t)
  }, [cargar]))

  const q = buscar.trim().toLowerCase()
  const lista = useMemo(() => chats.filter(x => {
    if (!verSim && x.simulacion) return false
    if (q && !(x.nombre ?? '').toLowerCase().includes(q) && !(x.telefono ?? '').includes(q) && !(x.campania ?? '').toLowerCase().includes(q)) return false
    if (filtro === 'sinleer') return x.sinLeer
    if (filtro === 'cita') return !!x.cita?.texto
    if (filtro === 'listo') return x.estado === 'listo' || x.estado === 'asignado'
    if (filtro === 'persona') return x.bot_pausado
    return true
  }), [chats, q, filtro, verSim])
  const sinLeer = chats.filter(x => x.sinLeer && !x.simulacion).length

  return (
    <View style={s.page}>
      <View style={s.header}>
        <TouchableOpacity style={s.icono} onPress={() => router.canGoBack() ? router.back() : router.replace('/(prospectador)/crm')}>
          <Text style={{ color: WA.texto, fontSize: 20 }}>←</Text>
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={s.titulo}>Chats del bot</Text>
          <Text style={s.sub} numberOfLines={1}>{sinLeer ? `${sinLeer} sin leer · ` : ''}{angosto ? 'Tus pláticas por WhatsApp' : 'Pláticas por WhatsApp de tus campañas'}</Text>
        </View>
        <TouchableOpacity style={[s.pill, verSim && { backgroundColor: WA.verde }]} onPress={() => setVerSim(v => !v)}>
          <Text style={[s.pillTxt, verSim && { color: '#fff' }]}>{angosto ? '🧪' : '🧪 Simulaciones'}</Text>
        </TouchableOpacity>
      </View>

      <View style={{ backgroundColor: WA.fondo, paddingHorizontal: 12, paddingTop: 10, gap: 10 }}>
        <View style={s.buscador}>
          <Text style={{ color: WA.gris }}>🔍</Text>
          <TextInput value={buscar} onChangeText={setBuscar} placeholder="Buscar nombre, teléfono o campaña" placeholderTextColor={WA.gris}
            style={{ flex: 1, color: WA.texto, paddingVertical: 10, fontSize: 14, outlineStyle: 'none' } as any} />
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingBottom: 8 }}>
          {FILTROS.map(f => (
            <TouchableOpacity key={f.k} onPress={() => setFiltro(f.k)} style={[s.filtro, filtro === f.k && { backgroundColor: '#0a332c' }]}>
              <Text style={{ color: filtro === f.k ? '#25d366' : WA.gris, fontWeight: '700', fontSize: 13 }}>{f.txt}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>

      {cargando ? <ActivityIndicator color={WA.verde} style={{ marginTop: 40 }} /> : (
        <ScrollView style={{ flex: 1, backgroundColor: WA.fondo }}
          refreshControl={<RefreshControl refreshing={refrescando} onRefresh={() => { setRefrescando(true); cargar() }} tintColor={WA.verde} />}>
          {!!error && <Text style={s.vacio}>⚠️ {error}</Text>}
          {!error && !lista.length && (
            <Text style={s.vacio}>{chats.length ? 'Ningún chat con ese filtro.' : 'Todavía no tienes pláticas con el bot. Cuando el bot les escriba a los leads de tus campañas, aparecen aquí.'}</Text>
          )}
          {lista.map(x => {
            const e = ESTADO[x.estado] ?? { txt: x.estado, color: WA.gris }
            const ini = (x.nombre ?? '?').trim().split(/\s+/).slice(0, 2).map(w => w[0]?.toUpperCase() ?? '').join('')
            const color = COLORES[(x.nombre ?? '').length % COLORES.length]
            const yo = x.ultimo && x.ultimo.rol !== 'cliente'
            return (
              <TouchableOpacity key={x.id} style={s.fila} activeOpacity={0.7} onPress={() => router.push(`/(prospectador)/platica-bot?conv=${x.id}`)}>
                <View style={[s.avatar, { backgroundColor: color }]}><Text style={{ color: '#fff', fontWeight: '800', fontSize: 16 }}>{ini || '?'}</Text></View>
                <View style={s.cuerpo}>
                  <View style={s.linea1}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1, minWidth: 0 }}>
                      <Text style={[s.nombre, { flexShrink: 1 }]} numberOfLines={1}>{x.nombre ?? x.telefono ?? 'Lead'}</Text>
                      {(() => { const et = ETAPA_BOT[etapaBot(x.estado, x.respondio ?? x.ultimo?.rol === 'cliente')]; return (
                        <View style={[s.chip, { borderColor: et.color + '88', backgroundColor: et.color + '22', paddingVertical: 1 }]}>
                          <Text style={[s.chipTxt, { color: et.color === '#64748b' ? WA.gris : et.color }]} numberOfLines={1}>{et.icono} {et.txt}</Text>
                        </View>
                      ) })()}
                      {x.crm ? (() => { const t = etiquetaCrm(x.crm!); return (
                        <TouchableOpacity onPress={() => router.push(`/(prospectador)/detalle-cliente?id=${x.crm!.cliente_id}` as any)} hitSlop={6}
                          style={[s.chip, { borderColor: t.color + '88', backgroundColor: t.color + '1a', paddingVertical: 1 }]}>
                          <Text style={[s.chipTxt, { color: t.color }]} numberOfLines={1}>{t.txt}</Text>
                        </TouchableOpacity>
                      ) })() : (
                        <View style={[s.chip, { borderColor: WA.gris + '55', paddingVertical: 1 }]}><Text style={[s.chipTxt, { color: WA.gris }]}>No está en tu CRM</Text></View>
                      )}
                    </View>
                    <Text style={[s.hora, x.sinLeer && { color: '#25d366' }]}>{cuando(x.updated_at)}</Text>
                  </View>
                  <View style={s.linea1}>
                    <Text style={s.ultimo} numberOfLines={1}>
                      {yo && <Text style={{ color: '#53bdeb' }}>✓✓ </Text>}
                      {x.ultimo?.rol === 'bot' ? '🤖 ' : x.ultimo?.rol === 'asesor' ? '🧑 ' : ''}{x.ultimo?.texto ?? 'Sin mensajes todavía'}
                    </Text>
                    {x.sinLeer && <View style={s.punto} />}
                  </View>
                  <View style={[s.linea1, { justifyContent: 'flex-start', gap: 6, flexWrap: 'wrap' }]}>
                    <View style={[s.chip, { borderColor: e.color + '66' }]}><Text style={[s.chipTxt, { color: e.color }]}>{e.txt}</Text></View>
                    {!!x.cita?.texto && <View style={[s.chip, { borderColor: '#ffd27966' }]}><Text style={[s.chipTxt, { color: '#ffd279' }]}>📅 {x.cita.texto}</Text></View>}
                    {x.bot_pausado && <View style={[s.chip, { borderColor: '#a78bfa66' }]}><Text style={[s.chipTxt, { color: '#a78bfa' }]}>✋ Persona</Text></View>}
                    {x.simulacion && <View style={[s.chip, { borderColor: '#f5a62366' }]}><Text style={[s.chipTxt, { color: '#f5a623' }]}>🧪 Simulación</Text></View>}
                    {!!x.campania && <Text style={[s.hora, { flexShrink: 1 }]} numberOfLines={1}>{x.campania}</Text>}
                  </View>
                </View>
                <TouchableOpacity style={s.wa} onPress={() => abrirWhatsApp(x.telefono)}>
                  <Text style={{ fontSize: 16 }}>📲</Text>
                </TouchableOpacity>
              </TouchableOpacity>
            )
          })}
          <View style={{ height: 40 }} />
        </ScrollView>
      )}
    </View>
  )
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: WA.fondo },
  header: { backgroundColor: WA.barra, paddingTop: 46, paddingBottom: 12, paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', gap: 8 },
  icono: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  titulo: { color: WA.texto, fontSize: 19, fontWeight: '800' },
  sub: { color: WA.gris, fontSize: 12 },
  pill: { backgroundColor: '#2a3942', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7 },
  pillTxt: { color: WA.texto, fontWeight: '700', fontSize: 12 },
  buscador: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: WA.input, borderRadius: 999, paddingHorizontal: 16 },
  filtro: { backgroundColor: WA.barra, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 7 },
  vacio: { color: WA.gris, textAlign: 'center', marginTop: 40, paddingHorizontal: 30, lineHeight: 20 },
  fila: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 10 },
  avatar: { width: 50, height: 50, borderRadius: 25, alignItems: 'center', justifyContent: 'center' },
  cuerpo: { flex: 1, minWidth: 0, gap: 3, borderBottomWidth: 1, borderBottomColor: WA.linea, paddingBottom: 10 },
  linea1: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  nombre: { color: WA.texto, fontSize: 16, fontWeight: '600', flex: 1 },
  hora: { color: WA.gris, fontSize: 12 },
  ultimo: { color: WA.gris, fontSize: 14, flex: 1 },
  punto: { width: 12, height: 12, borderRadius: 6, backgroundColor: '#25d366' },
  chip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  chipTxt: { fontSize: 11, fontWeight: '700' },
  wa: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#2a3942', alignItems: 'center', justifyContent: 'center' },
})

// Simulador del bot de campañas: platicas como si fueras el cliente y ves
// qué le contestaría el bot (función bot-campania). No le escribe a nadie,
// no guarda nada y no crea citas: solo muestra lo que PASARÍA.
import { useRef, useState } from 'react'
import {
  View, Text, StyleSheet, ScrollView, TextInput, TouchableOpacity, ActivityIndicator,
  Image, KeyboardAvoidingView, Platform,
} from 'react-native'
import { router } from 'expo-router'
import { supabase } from '../../lib/supabase'
import { useColors } from '../../lib/ThemeContext'

const TEAL = '#1a6470'

type Prop = { codigo: string; titulo: string; precio: number; foto: string | null; recamaras: number | null; banos: number | null; m2: number | null }
type Burbuja = { rol: 'bot' | 'cliente'; texto: string; props?: Prop[]; nota?: string }

// Así llega un lead de Facebook (mismo formato que leads_campania.extra).
const LEAD_EJEMPLO = {
  nombre: 'Jesus Pirela',
  telefono: '+524428679083',
  campania: 'CAMPAÑA ANDRE CAPITAL SUR',
  ad_set: 'CAPITAL SUR',
  ad: 'CAPITAL SUR 2.995M ST',
  respuestas: {
    '¿que_zona_prefieres?': 'zona_zona_sur_(milenio,_mirador,_centro_sur)',
    '¿cuál_es_tu_presupuesto_para_tu_nuevo_hogar?': '$2m_a_$2.9m',
  } as Record<string, string>,
}

const MODELOS = [
  { k: 'auto', txt: 'Auto' },
  { k: 'gemini-flash-latest', txt: 'Gemini Flash' },
  { k: 'openai/gpt-oss-120b', txt: 'GPT-OSS 120B' },
  { k: 'llama-3.3-70b', txt: 'Llama 70B' },
]

const dinero = (n: number) => `$${Math.round(n).toLocaleString('es-MX')}`

export default function SimuladorBot() {
  const c = useColors()
  const [chat, setChat] = useState<Burbuja[]>([])
  const [perfil, setPerfil] = useState<Record<string, unknown>>({})
  const [texto, setTexto] = useState('')
  const [cargando, setCargando] = useState(false)
  const [modelo, setModelo] = useState('auto')
  const [info, setInfo] = useState<{ asesor?: string; campania?: string; respuestas?: [string, string][] }>({})
  const [cita, setCita] = useState<string | null>(null)
  const [estado, setEstado] = useState<string | null>(null)
  const scroll = useRef<ScrollView>(null)

  async function llamar(body: Record<string, unknown>) {
    const { data, error } = await supabase.functions.invoke('bot-campania', {
      body: { telefono: '4428679083', lead: LEAD_EJEMPLO, modelo, ...body },
    })
    if (error || data?.error) throw new Error(data?.error ?? error?.message ?? 'Error')
    return data
  }

  async function iniciar() {
    setCargando(true); setChat([]); setCita(null); setEstado(null)
    try {
      const d = await llamar({ inicio: true })
      setPerfil(d.perfil ?? {})
      setInfo({ asesor: d.asesor, campania: d.campania, respuestas: d.respuestas })
      setChat([{ rol: 'bot', texto: d.mensajes[0], nota: 'Plantilla fija (primer mensaje: Meta la tiene que aprobar)' }])
    } catch (e) {
      setChat([{ rol: 'bot', texto: `⚠️ ${e instanceof Error ? e.message : e}` }])
    } finally { setCargando(false) }
  }

  async function enviar() {
    const msg = texto.trim()
    if (!msg || cargando || !chat.length) return
    setTexto('')
    const antes = chat
    setChat([...antes, { rol: 'cliente', texto: msg }])
    setCargando(true)
    setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 50)
    try {
      const d = await llamar({
        mensaje: msg, perfil,
        historial: antes.filter(b => !b.texto.startsWith('⚠️'))
          .map(b => ({ rol: b.rol, texto: b.texto, props: b.props?.map(p => p.codigo) })),
      })
      setPerfil(d.perfil ?? {})
      const nota = [d.modelo, d.encontradas != null ? `${d.encontradas} propiedades encontradas` : null].filter(Boolean).join(' · ')
      setChat(prev => [...prev, { rol: 'bot', texto: d.mensajes[0], props: d.propiedades, nota }])
      if (d.cita) setCita(d.cita.texto)
      if (d.accion === 'pasar_asesor') setEstado(`Se le pasaría a ${d.asesor} (el bot se calla)`)
      else if (d.accion === 'no_interesa') setEstado('Se marcaría como "no le interesa"')
    } catch (e) {
      setChat(prev => [...prev, { rol: 'bot', texto: `⚠️ ${e instanceof Error ? e.message : e}` }])
    } finally {
      setCargando(false)
      setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 80)
    }
  }

  const perfilTxt = Object.entries(perfil).filter(([, v]) => v != null && v !== '')
    .map(([k, v]) => `${k}: ${k === 'presupuesto' ? dinero(Number(v)) : v}`).join(' · ')

  return (
    <KeyboardAvoidingView style={[s.page, { backgroundColor: c.bg }]} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={s.header}>
        <TouchableOpacity onPress={() => router.canGoBack() ? router.back() : router.replace('/(admin)/leads-campanias')}>
          <Text style={{ color: '#fff', fontSize: 20 }}>←</Text>
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={s.headerTitle}>🤖 Simulador del bot</Text>
          <Text style={s.headerSub}>Tú eres el cliente · no se envía nada por WhatsApp</Text>
        </View>
        <TouchableOpacity style={s.btnHead} onPress={iniciar} disabled={cargando}>
          <Text style={s.btnHeadTxt}>{chat.length ? '↺ Reiniciar' : '▶ Empezar'}</Text>
        </TouchableOpacity>
      </View>

      {/* El lead tal como llega de Facebook */}
      <View style={[s.lead, { backgroundColor: c.card, borderColor: c.border }]}>
        <Text style={[s.leadTit, { color: c.text }]}>📥 Lead: {LEAD_EJEMPLO.nombre} · 442 867 9083</Text>
        <Text style={[s.leadTxt, { color: c.textMute }]}>{LEAD_EJEMPLO.campania} · {LEAD_EJEMPLO.ad}</Text>
        {(info.respuestas ?? []).map(([k, v]) => (
          <Text key={k} style={[s.leadTxt, { color: c.textMute }]}>• {k} <Text style={{ color: c.text }}>{v}</Text></Text>
        ))}
        {!!info.asesor && <Text style={[s.leadTxt, { color: c.textMute }]}>Asesor: {info.asesor}</Text>}
        <View style={s.modelos}>
          {MODELOS.map(m => (
            <TouchableOpacity key={m.k} onPress={() => setModelo(m.k)}
              style={[s.modelo, { borderColor: modelo === m.k ? TEAL : c.border, backgroundColor: modelo === m.k ? TEAL : 'transparent' }]}>
              <Text style={{ fontSize: 11, fontWeight: '700', color: modelo === m.k ? '#fff' : c.textMute }}>{m.txt}</Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>

      <ScrollView ref={scroll} style={{ flex: 1 }} contentContainerStyle={{ padding: 12, gap: 8 }}>
        {!chat.length && !cargando && (
          <Text style={[s.vacio, { color: c.textMute }]}>Toca "▶ Empezar" para que el bot le escriba primero a Jesus, como pasaría al llegar el lead.</Text>
        )}
        {chat.map((b, i) => (
          <View key={i} style={{ alignItems: b.rol === 'cliente' ? 'flex-end' : 'flex-start' }}>
            <View style={[s.burbuja, b.rol === 'cliente' ? s.cliente : { backgroundColor: c.card, borderColor: c.border, borderWidth: 1 }]}>
              <Text style={{ color: b.rol === 'cliente' ? '#0b2b1a' : c.text, fontSize: 14 }}>{b.texto}</Text>
            </View>
            {b.props?.map(p => (
              <View key={p.codigo} style={[s.prop, { backgroundColor: c.card, borderColor: c.border }]}>
                {!!p.foto && <Image source={{ uri: p.foto }} style={s.propFoto} />}
                <Text style={[s.propTit, { color: c.text }]} numberOfLines={2}>{p.codigo} · {p.titulo}</Text>
                <Text style={{ color: c.textMute, fontSize: 12 }}>
                  {dinero(p.precio)}{p.recamaras ? ` · ${p.recamaras} rec` : ''}{p.banos ? ` · ${p.banos} baños` : ''}{p.m2 ? ` · ${p.m2} m²` : ''}
                </Text>
              </View>
            ))}
            {!!b.nota && <Text style={[s.nota, { color: c.textMute }]}>{b.nota}</Text>}
          </View>
        ))}
        {cargando && <ActivityIndicator color={TEAL} style={{ alignSelf: 'flex-start', marginLeft: 8 }} />}
      </ScrollView>

      {(!!perfilTxt || !!cita || !!estado) && (
        <View style={[s.panel, { backgroundColor: c.card, borderColor: c.border }]}>
          {!!perfilTxt && <Text style={[s.panelTxt, { color: c.textMute }]}>🧾 Perfil: <Text style={{ color: c.text }}>{perfilTxt}</Text></Text>}
          {!!cita && <Text style={[s.panelTxt, { color: '#b45309' }]}>📅 Cita POR CONFIRMAR: {cita} · se le avisaría a {info.asesor}</Text>}
          {!!estado && <Text style={[s.panelTxt, { color: '#7c3aed' }]}>➡️ {estado}</Text>}
        </View>
      )}

      <View style={[s.barra, { backgroundColor: c.card, borderColor: c.border }]}>
        <TextInput
          style={[s.input, { color: c.text, borderColor: c.border }]}
          value={texto} onChangeText={setTexto}
          placeholder={chat.length ? 'Escribe como si fueras Jesus…' : 'Primero toca ▶ Empezar'}
          placeholderTextColor={c.textMute}
          editable={!!chat.length}
          onSubmitEditing={enviar} blurOnSubmit={false} returnKeyType="send"
        />
        <TouchableOpacity style={[s.enviar, { opacity: texto.trim() && !cargando ? 1 : 0.5 }]} onPress={enviar} disabled={!texto.trim() || cargando}>
          <Text style={{ color: '#fff', fontWeight: '800' }}>➤</Text>
        </TouchableOpacity>
      </View>
    </KeyboardAvoidingView>
  )
}

const s = StyleSheet.create({
  page: { flex: 1 },
  header: { backgroundColor: TEAL, paddingTop: 50, paddingBottom: 14, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 },
  headerTitle: { color: '#fff', fontSize: 17, fontWeight: '800' },
  headerSub: { color: 'rgba(255,255,255,0.75)', fontSize: 12 },
  btnHead: { backgroundColor: 'rgba(255,255,255,0.18)', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 },
  btnHeadTxt: { color: '#fff', fontWeight: '800', fontSize: 13 },
  lead: { margin: 12, marginBottom: 0, padding: 10, borderRadius: 12, borderWidth: 1, gap: 2 },
  leadTit: { fontWeight: '800', fontSize: 13 },
  leadTxt: { fontSize: 12 },
  modelos: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 },
  modelo: { borderWidth: 1, borderRadius: 14, paddingHorizontal: 10, paddingVertical: 4 },
  vacio: { textAlign: 'center', marginTop: 30, paddingHorizontal: 20 },
  burbuja: { maxWidth: '85%', borderRadius: 14, paddingHorizontal: 12, paddingVertical: 8 },
  cliente: { backgroundColor: '#d9fdd3' },
  prop: { width: 230, borderRadius: 12, borderWidth: 1, padding: 8, marginTop: 6, gap: 2 },
  propFoto: { width: '100%', height: 120, borderRadius: 8, marginBottom: 4, backgroundColor: '#0002' },
  propTit: { fontSize: 13, fontWeight: '700' },
  nota: { fontSize: 10, marginTop: 2, marginHorizontal: 4 },
  panel: { marginHorizontal: 12, padding: 8, borderRadius: 10, borderWidth: 1, gap: 2 },
  panelTxt: { fontSize: 12 },
  barra: { flexDirection: 'row', gap: 8, padding: 10, borderTopWidth: 1, alignItems: 'center' },
  input: { flex: 1, borderWidth: 1, borderRadius: 20, paddingHorizontal: 14, paddingVertical: Platform.OS === 'web' ? 10 : 8, fontSize: 14 },
  enviar: { backgroundColor: '#188741', width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
})

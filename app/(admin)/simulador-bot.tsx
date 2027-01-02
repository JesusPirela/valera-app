// Plática del bot, pintada como un chat de WhatsApp.
//  · Sin ?conv=: simulador libre (tú eres el cliente; no se manda ni guarda nada).
//  · Con ?conv=: la plática de un lead. Si es real (por WhatsApp) se ve en vivo,
//    se puede abrir el WhatsApp del cliente, tomar la plática y escribirle.
import { useEffect, useRef, useState } from 'react'
import {
  View, Text, StyleSheet, ScrollView, TextInput, TouchableOpacity, ActivityIndicator,
  Image, KeyboardAvoidingView, Platform, useWindowDimensions, Alert,
} from 'react-native'
import { abrirWhatsApp } from '../../lib/abrir-whatsapp'
import { router, useLocalSearchParams } from 'expo-router'
import { supabase } from '../../lib/supabase'
import { useColors } from '../../lib/ThemeContext'

const TEAL = '#1a6470'

type Prop = { id?: string; codigo: string; titulo: string; precio: number; foto: string | null; recamaras: number | null; banos: number | null; m2: number | null }
// resp: el mensaje al que el cliente respondió en WhatsApp (una foto de casa o un texto).
type Burbuja = { rol: 'bot' | 'cliente' | 'asesor'; texto: string; props?: Prop[]; nota?: string; por?: string; at?: string; resp?: { prop?: Prop; texto?: string } }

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
  // Claude: solo funciona con el secreto ANTHROPIC_API_KEY (si no, usa los gratuitos).
  { k: 'claude-haiku-5-5', txt: 'Claude Haiku 5.5' },
  { k: 'claude-sonnet-5-5', txt: 'Claude Sonnet 5.5' },
]

const dinero = (n: number) => `$${Math.round(n).toLocaleString('es-MX')}`

export default function SimuladorBot() {
  const c = useColors()
  const [chat, setChat] = useState<Burbuja[]>([])
  // Tocar una casa del chat abre su ficha en la app.
  const abrirFicha = async (p: Prop) => {
    let id = p.id
    if (!id) {
      const { data } = await supabase.from('propiedades').select('id').eq('codigo', p.codigo).maybeSingle()
      id = data?.id
    }
    if (id) router.push({ pathname: '/(prospectador)/detalle-propiedad', params: { id } })
    else Alert.alert('No encontré la ficha', `${p.codigo} ya no está en el inventario.`)
  }
  const [perfil, setPerfil] = useState<Record<string, unknown>>({})
  const [texto, setTexto] = useState('')
  const [cargando, setCargando] = useState(false)
  const [modelo, setModelo] = useState('auto')
  const [info, setInfo] = useState<{ asesor?: string; campania?: string; respuestas?: [string, string][] }>({})
  const [cita, setCita] = useState<string | null>(null)
  const [estado, setEstado] = useState<string | null>(null)
  const scroll = useRef<ScrollView>(null)
  // Como en WhatsApp: solo baja sola si ya estabas hasta abajo. Si estás
  // leyendo más arriba, se queda donde estás y sale el botón ↓ con los nuevos.
  const abajoRef = useRef(true)
  const cuantosRef = useRef(0)
  const [nuevos, setNuevos] = useState(0)
  const [lejos, setLejos] = useState(false)
  const bajar = (animado = true) => { setNuevos(0); setTimeout(() => scroll.current?.scrollToEnd({ animated: animado }), 60) }
  // Con ?conv= es un lead real de una campaña en modo bot: la plática se
  // guarda. Sin él, es el lead de ejemplo y no se guarda nada.
  const { conv } = useLocalSearchParams<{ conv?: string }>()
  const [lead, setLead] = useState({ nombre: LEAD_EJEMPLO.nombre, telefono: LEAD_EJEMPLO.telefono, campania: LEAD_EJEMPLO.campania, ad: LEAD_EJEMPLO.ad })

  const [real, setReal] = useState(false)
  const [pausado, setPausado] = useState(false)
  const [enCrm, setEnCrm] = useState(false)
  const [mio, setMio] = useState('')
  const realRef = useRef(false)
  useEffect(() => {
    if (!conv) return
    let vivo = true
    const leer = (primera: boolean) => {
    if (!primera && !realRef.current) return   // solo las reales se refrescan
    if (primera) setCargando(true)
    supabase.functions.invoke('bot-campania', { body: { conversacion_id: conv, cargar: true } }).then(({ data }) => {
      const v = data?.conversacion
      const fichas: Record<string, Prop> = Object.fromEntries(((data?.fichas ?? []) as Prop[]).map(f => [f.codigo, f]))
      if (v && vivo) {
        setReal(v.simulacion === false); realRef.current = v.simulacion === false
        setPausado(!!v.bot_pausado)
        setLead({ nombre: v.nombre ?? 'Lead', telefono: v.telefono ?? '', campania: v.campanias?.nombre ?? '', ad: v.leads_campania?.ad ?? '' })
        setInfo({ respuestas: v.respuestas })
        setPerfil(v.perfil ?? {})
        const n = (v.mensajes ?? []).length
        const llegaron = n - cuantosRef.current
        // Sin mensajes nuevos no se vuelve a pintar el chat (así no brinca).
        if (primera || llegaron !== 0) {
          cuantosRef.current = n
          const ficha = (cod: string): Prop => fichas[cod] ?? { codigo: cod, titulo: '', precio: 0, foto: null, recamaras: null, banos: null, m2: null }
          // Cada mensaje de WhatsApp tiene su sid: así se sabe a cuál respondió el cliente.
          const porSid: Record<string, { prop?: Prop; texto?: string }> = {}
          for (const m of (v.mensajes ?? []) as any[]) {
            if (m.sid && m.texto) porSid[m.sid] = { texto: String(m.texto) }
            for (const f of (m.fotos ?? []) as { sid?: string; codigo: string }[]) if (f.sid) porSid[f.sid] = { prop: ficha(f.codigo) }
          }
          setChat((v.mensajes ?? []).map((m: any) => ({
            rol: m.rol, texto: m.texto, por: m.por, at: m.at,
            props: (m.props ?? []).map(ficha),
            resp: m.rol !== 'cliente' ? undefined : m.ref ? { prop: ficha(m.ref) } : m.resp ? porSid[m.resp] : undefined,
          })))
          if (primera) bajar(false)
          else if (llegaron > 0) { if (abajoRef.current) bajar(); else setNuevos(x => x + llegaron) }
        }
        if (v.cita?.texto) setCita(v.cita.texto)
        setEnCrm(v.estado === 'asignado')
        if (v.estado === 'asignado') setEstado('Ya está en el CRM de un asesor: el bot ya no contesta')
        else if (v.estado === 'listo') setEstado('✅ Listo para asignar a un asesor')
        else if (v.estado === 'no_interesa') setEstado('No le interesa')
      }
      if (primera) setCargando(false)
    })
    }
    leer(true)
    // Plática real por WhatsApp: se ve en vivo.
    const t = setInterval(() => leer(false), 5000)
    return () => { vivo = false; clearInterval(t) }
  }, [conv])

  async function llamar(body: Record<string, unknown>) {
    const { data, error } = await supabase.functions.invoke('bot-campania', {
      body: conv ? { conversacion_id: conv, modelo, ...body } : { telefono: '4428679083', lead: LEAD_EJEMPLO, modelo, ...body },
    })
    if (error || data?.error) throw new Error(data?.error ?? error?.message ?? 'Error')
    return data
  }

  // Pasarlo YA al CRM de Leads de su asesor asignado: el bot se calla, al
  // asesor le llega el aviso (popup + WhatsApp) y al cliente su contacto.
  async function pasarAlCrm() {
    if (!conv) return
    const msg = 'Se va al CRM de Leads de su asesor asignado, el bot deja de contestarle y al asesor le llega el aviso. ¿Lo pasamos?'
    const ok = Platform.OS === 'web' ? window.confirm(msg) : await new Promise<boolean>(r => Alert.alert('Pasar al CRM del asesor', msg, [{ text: 'Cancelar', style: 'cancel', onPress: () => r(false) }, { text: 'Pasar', onPress: () => r(true) }]))
    if (!ok) return
    setCargando(true)
    const { data, error } = await supabase.functions.invoke('bot-campania', { body: { pasar_crm: [conv] } })
    setCargando(false)
    const err = data?.error ?? error?.message ?? data?.errores?.[0]
    if (err) return setEstado(`⚠️ ${err}`)
    if (data?.ya) return setEstado('Ya estaba en el CRM de su asesor.')
    setEnCrm(true); setPausado(true)
    setEstado(`✅ Pasó al CRM de Leads de ${String(data?.nombres?.[0] ?? 'su asesor').replace(/\s*\(\d+\)$/, '')}. Le avisamos en la app y por WhatsApp.`)
  }

  async function pausar(v: boolean) {
    if (!conv) return
    setCargando(true)
    const { data, error } = await supabase.functions.invoke('bot-campania', { body: { conversacion_id: conv, pausar: v } })
    setCargando(false)
    if (error || data?.error) return setEstado(`⚠️ ${data?.error ?? error?.message}`)
    setPausado(v)
    setEstado(v ? '✋ Tomaste la plática: el bot ya no le contesta. Escríbele abajo.' : '🤖 El bot retomó la plática.')
  }
  async function mandarMio() {
    const msg = mio.trim()
    if (!msg || !conv || cargando) return
    setCargando(true)
    const { data, error } = await supabase.functions.invoke('bot-campania', { body: { conversacion_id: conv, humano: msg } })
    setCargando(false)
    if (error || data?.error) return setEstado(`⚠️ ${data?.error ?? error?.message}`)
    setMio(''); setPausado(true)
    setChat(prev => [...prev, { rol: 'asesor', texto: msg, por: 'Tú', at: new Date().toISOString() }])
    cuantosRef.current += 1
    setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 80)
  }

  async function iniciar() {
    setCargando(true); setChat([]); setCita(null); setEstado(null)
    try {
      const d = await llamar({ inicio: true })
      setPerfil(d.perfil ?? {})
      setInfo({ asesor: d.asesor, campania: d.campania, respuestas: d.respuestas })
      setChat([{ rol: 'bot', texto: d.mensajes[0], nota: 'Primer mensaje (plantilla aprobada)', at: new Date().toISOString() }])
    } catch (e) {
      setChat([{ rol: 'bot', texto: `⚠️ ${e instanceof Error ? e.message : e}` }])
    } finally { setCargando(false) }
  }

  async function enviar() {
    const msg = texto.trim()
    if (!msg || cargando || !chat.length) return
    setTexto('')
    const antes = chat
    setChat([...antes, { rol: 'cliente', texto: msg, at: new Date().toISOString() }])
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
      if (d.aviso) { setEstado(d.aviso); setChat(antes); return }
      setChat(prev => [...prev, { rol: 'bot', texto: d.mensajes[0], props: d.propiedades, nota, at: new Date().toISOString() }])
      if (d.cita) setCita(d.cita.texto)
      if (d.estado === 'asignado') setEstado(`✅ Listo y enviado al CRM de ${d.asignadoA}`)
      else if (d.estado === 'listo') setEstado(`✅ Listo (${d.motivo === 'cita' ? 'con cita propuesta' : d.motivo === 'pidio_asesor' ? 'pidió asesor' : 'perfilado'}): ya aparece en "Listos" para asignarlo`)
      else if (d.accion === 'pasar_asesor') setEstado(`Se le pasaría a ${d.asesor} (el bot se calla)`)
      else if (d.accion === 'no_interesa') setEstado('Se marcaría como "no le interesa"')
    } catch (e) {
      setChat(prev => [...prev, { rol: 'bot', texto: `⚠️ ${e instanceof Error ? e.message : e}` }])
    } finally {
      setCargando(false)
      setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 80)
    }
  }

  const [verInfo, setVerInfo] = useState(false)
  const angosto = useWindowDimensions().width < 520
  const perfilTxt = Object.entries(perfil).filter(([, v]) => v != null && v !== '')
    .map(([k, v]) => `${k}: ${k === 'presupuesto' ? dinero(Number(v)) : v}`).join(' · ')
  const hora = (iso?: string) => iso ? new Date(iso).toLocaleTimeString('es-MX', { hour: 'numeric', minute: '2-digit' }) : ''
  const dia = (iso?: string) => {
    if (!iso) return null
    const d = new Date(iso), hoy = new Date()
    const ayer = new Date(); ayer.setDate(hoy.getDate() - 1)
    if (d.toDateString() === hoy.toDateString()) return 'Hoy'
    if (d.toDateString() === ayer.toDateString()) return 'Ayer'
    return d.toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' })
  }
  const ini = (lead.nombre || '?').trim().split(/\s+/).slice(0, 2).map(x => x[0]?.toUpperCase() ?? '').join('')

  return (
    <KeyboardAvoidingView style={[s.page]} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      {/* Encabezado como el de un chat de WhatsApp */}
      <View style={s.header}>
        <TouchableOpacity onPress={() => router.canGoBack() ? router.back() : router.replace('/(admin)/leads-campanias')} style={s.icono}>
          <Text style={{ color: WA.texto, fontSize: 20 }}>←</Text>
        </TouchableOpacity>
        <View style={s.avatar}><Text style={{ color: '#fff', fontWeight: '800' }}>{ini || '?'}</Text></View>
        <TouchableOpacity style={{ flex: 1, minWidth: 0 }} onPress={() => setVerInfo(v => !v)}>
          <Text style={s.headerTitle} numberOfLines={1}>{lead.nombre}</Text>
          <Text style={s.headerSub} numberOfLines={1}>
            {real ? `${lead.telefono} · WhatsApp en vivo${pausado ? ' · la atiende una persona' : ' · 🤖 bot activo'}` : conv ? `${lead.telefono} · simulación` : 'Simulador · tú eres el cliente'}
          </Text>
        </TouchableOpacity>
        {(!conv || (!chat.length && !real)) && (
          <TouchableOpacity style={s.pill} onPress={iniciar} disabled={cargando}>
            <Text style={s.pillTxt}>{chat.length ? (angosto ? '↺' : '↺ Reiniciar') : conv ? '🤖 Contactar' : '▶ Empezar'}</Text>
          </TouchableOpacity>
        )}
        {!!conv && real && !enCrm && (
          <TouchableOpacity style={[s.pill, { backgroundColor: '#7c3aed' }]} onPress={pasarAlCrm} disabled={cargando}>
            <Text style={[s.pillTxt, { color: '#fff' }]}>{angosto ? '📥' : '📥 Pasar al CRM del asesor'}</Text>
          </TouchableOpacity>
        )}
        {!!conv && (
          <TouchableOpacity style={[s.pill, { backgroundColor: WA.verde }]} onPress={() => abrirWhatsApp(lead.telefono)}>
            <Text style={[s.pillTxt, { color: '#fff' }]}>{angosto ? '📲' : '📲 Abrir WhatsApp'}</Text>
          </TouchableOpacity>
        )}
        <TouchableOpacity style={s.icono} onPress={() => setVerInfo(v => !v)}>
          <Text style={{ color: WA.texto, fontSize: 18 }}>{verInfo ? '✕' : 'ⓘ'}</Text>
        </TouchableOpacity>
      </View>

      {/* Datos del lead (se abren con ⓘ o tocando el nombre) */}
      {verInfo && (
        <View style={s.info}>
          <Text style={s.infoTit}>{lead.campania}{lead.ad ? ` · ${lead.ad}` : ''}</Text>
          {(info.respuestas ?? []).map(([k, v]) => (
            <Text key={k} style={s.infoTxt}>• {k} <Text style={{ color: WA.texto }}>{v}</Text></Text>
          ))}
          {!!perfilTxt && <Text style={s.infoTxt}>🧾 Perfil: <Text style={{ color: WA.texto }}>{perfilTxt}</Text></Text>}
          {!!info.asesor && <Text style={s.infoTxt}>Asesor: {info.asesor}</Text>}
          {!real && (
            <View style={s.modelos}>
              <Text style={s.infoTxt}>IA:</Text>
              {MODELOS.map(m => (
                <TouchableOpacity key={m.k} onPress={() => setModelo(m.k)}
                  style={[s.modelo, modelo === m.k && { backgroundColor: WA.verde, borderColor: WA.verde }]}>
                  <Text style={{ fontSize: 11, fontWeight: '700', color: modelo === m.k ? '#fff' : WA.gris }}>{m.txt}</Text>
                </TouchableOpacity>
              ))}
            </View>
          )}
        </View>
      )}

      <ScrollView ref={scroll} style={s.fondo} contentContainerStyle={{ paddingHorizontal: 14, paddingVertical: 12, gap: 3 }}
        scrollEventThrottle={100}
        onScroll={e => {
          const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent
          const ab = contentSize.height - (contentOffset.y + layoutMeasurement.height) < 120
          abajoRef.current = ab
          if (lejos === ab) setLejos(!ab)
          if (ab && nuevos) setNuevos(0)
        }}>
        <View style={s.aviso}>
          <Text style={s.avisoTxt}>{real
            ? '🔒 Esta plática pasa por WhatsApp con el cliente. Lo que escribas aquí le llega a su celular.'
            : '🧪 Simulación: nada de esto se manda por WhatsApp.'}</Text>
        </View>
        {!chat.length && !cargando && (
          <View style={s.aviso}><Text style={s.avisoTxt}>{conv ? 'Toca "🤖 Contactar" para que el bot le escriba primero.' : 'Toca "▶ Empezar" para que el bot le escriba primero a Jesus.'}</Text></View>
        )}
        {chat.map((b, i) => {
          const nuestro = b.rol !== 'cliente'
          const previo = chat[i - 1]
          const d = dia(b.at), dPrev = dia(previo?.at)
          const primeroDelGrupo = !previo || (previo.rol !== 'cliente') !== nuestro || (!!d && d !== dPrev)
          return (
            <View key={i}>
              {!!d && d !== dPrev && <View style={s.dia}><Text style={s.diaTxt}>{d}</Text></View>}
              <View style={{ alignItems: nuestro ? 'flex-end' : 'flex-start', marginTop: primeroDelGrupo ? 8 : 0 }}>
                <View style={[s.burbuja, nuestro ? s.nuestra : s.suya,
                  primeroDelGrupo && (nuestro ? { borderTopRightRadius: 4 } : { borderTopLeftRadius: 4 })]}>
                  {b.rol === 'asesor' && <Text style={s.autor}>{b.por ?? 'Equipo'}</Text>}
                  {b.rol === 'bot' && primeroDelGrupo && <Text style={[s.autor, { color: '#53bdeb' }]}>🤖 Bot Valera</Text>}
                  {/* Como en WhatsApp: el mensaje al que está respondiendo */}
                  {!!b.resp && (b.resp.prop || b.resp.texto) && (
                    <TouchableOpacity activeOpacity={b.resp.prop ? 0.7 : 1} onPress={() => b.resp?.prop && abrirFicha(b.resp.prop)} style={s.cita}>
                      {b.resp.prop?.foto ? <Image source={{ uri: b.resp.prop.foto }} style={s.citaFoto} /> : null}
                      <View style={{ flexShrink: 1 }}>
                        <Text style={s.citaAutor}>↩ Respondiendo a</Text>
                        <Text style={s.citaTxt} numberOfLines={2}>{b.resp.prop ? `${b.resp.prop.codigo}${b.resp.prop.titulo ? ` · ${b.resp.prop.titulo}` : ''}${b.resp.prop.precio ? ` · ${dinero(b.resp.prop.precio)}` : ''}` : b.resp.texto}</Text>
                      </View>
                    </TouchableOpacity>
                  )}
                  <Text style={s.texto}>{b.texto}</Text>
                  <View style={s.meta}>
                    <Text style={s.hora}>{hora(b.at)}</Text>
                    {nuestro && <Text style={[s.hora, { color: '#53bdeb' }]}>✓✓</Text>}
                  </View>
                </View>
                {/* Cada propiedad le llega como foto con su pie */}
                {b.props?.map(p => (
                  <TouchableOpacity key={p.codigo} activeOpacity={0.8} onPress={() => abrirFicha(p)} style={[s.burbuja, s.nuestra, { padding: 4, width: 260, maxWidth: '86%', marginTop: 3 }]}>
                    {p.foto ? <Image source={{ uri: p.foto }} style={s.foto} /> : <View style={[s.foto, { alignItems: 'center', justifyContent: 'center' }]}><Text style={{ fontSize: 30 }}>🏠</Text></View>}
                    <View style={{ paddingHorizontal: 6, paddingTop: 4 }}>
                      <Text style={[s.texto, { fontWeight: '700' }]} numberOfLines={2}>{p.codigo}{p.titulo ? ` · ${p.titulo}` : ''}</Text>
                      {p.precio > 0 && (
                        <Text style={[s.texto, { fontSize: 13 }]}>💰 {dinero(p.precio)}{p.recamaras ? ` · ${p.recamaras} recámaras` : ''}{p.banos ? ` · ${p.banos} baños` : ''}{p.m2 ? ` · ${p.m2} m²` : ''}</Text>
                      )}
                      <Text style={{ color: '#53bdeb', fontSize: 13 }} numberOfLines={1}>🔗 valeraapp.valerarealestate.com/ficha/{p.codigo}</Text>
                      <View style={s.meta}><Text style={s.hora}>{hora(b.at)}</Text><Text style={[s.hora, { color: '#53bdeb' }]}>✓✓</Text></View>
                    </View>
                  </TouchableOpacity>
                ))}
                {!!b.nota && <Text style={s.nota}>{b.nota}</Text>}
              </View>
            </View>
          )
        })}
        {cargando && (
          <View style={[s.burbuja, s.nuestra, { alignSelf: 'flex-end', marginTop: 8, flexDirection: 'row', gap: 6, alignItems: 'center' }]}>
            <ActivityIndicator color={WA.texto} size="small" /><Text style={[s.hora, { fontSize: 12 }]}>escribiendo…</Text>
          </View>
        )}
        {!!cita && <View style={[s.aviso, { marginTop: 10 }]}><Text style={[s.avisoTxt, { color: '#ffd279' }]}>📅 Cita por confirmar: {cita}</Text></View>}
        {!!estado && <View style={[s.aviso, { marginTop: 6 }]}><Text style={[s.avisoTxt, { color: '#ffd279' }]}>{estado}</Text></View>}
      </ScrollView>

      {/* Botón ↓ (como WhatsApp) cuando estás leyendo arriba */}
      <View style={{ position: 'relative' }}>
        {(nuevos > 0 || lejos) && (
          <TouchableOpacity style={s.bajar} onPress={() => bajar()}>
            <Text style={{ color: WA.texto, fontSize: 18, fontWeight: '900' }}>↓</Text>
            {nuevos > 0 && <View style={s.bajarBadge}><Text style={{ color: '#fff', fontSize: 11, fontWeight: '900' }}>{nuevos}</Text></View>}
          </TouchableOpacity>
        )}
      </View>
      {/* Barra de abajo, como la de WhatsApp */}
      <View style={s.barra}>
        {real ? (
          pausado ? (
            <View style={{ gap: 8 }}>
              <View style={s.filaInput}>
                <TextInput style={s.input} value={mio} onChangeText={setMio} multiline
                  placeholder="Escribe un mensaje" placeholderTextColor={WA.gris} />
                <TouchableOpacity style={[s.enviar, { opacity: mio.trim() && !cargando ? 1 : 0.5 }]} onPress={mandarMio} disabled={!mio.trim() || cargando}>
                  <Text style={{ color: '#fff', fontWeight: '900', fontSize: 16 }}>➤</Text>
                </TouchableOpacity>
              </View>
              <TouchableOpacity onPress={() => pausar(false)} disabled={cargando} style={[s.pill, { alignSelf: 'center' }]}>
                <Text style={s.pillTxt}>🤖 Devolver la plática al bot</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View style={s.filaInput}>
              <TouchableOpacity style={[s.tomar]} onPress={() => pausar(true)} disabled={cargando}>
                <Text style={{ color: '#fff', fontWeight: '800' }}>✋ Tomar la plática y escribirle yo</Text>
              </TouchableOpacity>
            </View>
          )
        ) : (
          <View style={s.filaInput}>
            <TextInput style={s.input} value={texto} onChangeText={setTexto}
              placeholder={chat.length ? `Escribe como si fueras ${lead.nombre.split(' ')[0]}` : 'Primero el bot le escribe'}
              placeholderTextColor={WA.gris} editable={!!chat.length}
              onSubmitEditing={enviar} blurOnSubmit={false} returnKeyType="send" />
            <TouchableOpacity style={[s.enviar, { opacity: texto.trim() && !cargando ? 1 : 0.5 }]} onPress={enviar} disabled={!texto.trim() || cargando}>
              <Text style={{ color: '#fff', fontWeight: '900', fontSize: 16 }}>➤</Text>
            </TouchableOpacity>
          </View>
        )}
      </View>
    </KeyboardAvoidingView>
  )
}

// Colores de WhatsApp (modo oscuro), para que se sienta que la plática pasa ahí.
const WA = { fondo: '#0b141a', barra: '#202c33', input: '#2a3942', nuestra: '#005c4b', suya: '#202c33', texto: '#e9edef', gris: '#8696a0', verde: '#00a884' }

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: WA.fondo },
  header: { backgroundColor: WA.barra, paddingTop: 46, paddingBottom: 10, paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', gap: 10 },
  icono: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  avatar: { width: 42, height: 42, borderRadius: 21, backgroundColor: TEAL, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { color: WA.texto, fontSize: 16, fontWeight: '700' },
  headerSub: { color: WA.gris, fontSize: 12, marginTop: 1 },
  pill: { backgroundColor: WA.input, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 },
  pillTxt: { color: WA.texto, fontWeight: '700', fontSize: 12 },
  info: { backgroundColor: '#111b21', paddingHorizontal: 16, paddingVertical: 12, gap: 3, borderBottomLeftRadius: 22, borderBottomRightRadius: 22 },
  infoTit: { color: WA.texto, fontWeight: '700', fontSize: 13 },
  infoTxt: { color: WA.gris, fontSize: 12 },
  modelos: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6, alignItems: 'center' },
  modelo: { borderWidth: 1, borderColor: '#3b4a54', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  fondo: { flex: 1, backgroundColor: WA.fondo },
  aviso: { alignSelf: 'center', backgroundColor: '#182229', borderRadius: 12, paddingHorizontal: 14, paddingVertical: 7, maxWidth: 520, marginVertical: 4 },
  avisoTxt: { color: '#ffd279', fontSize: 12, textAlign: 'center' },
  dia: { alignSelf: 'center', backgroundColor: '#182229', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 5, marginTop: 10, marginBottom: 2 },
  diaTxt: { color: WA.gris, fontSize: 12, textTransform: 'capitalize' },
  burbuja: { maxWidth: '86%', borderRadius: 14, paddingHorizontal: 10, paddingTop: 6, paddingBottom: 4, shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 1, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
  nuestra: { backgroundColor: WA.nuestra },
  suya: { backgroundColor: WA.suya },
  autor: { color: '#f5a623', fontSize: 12.5, fontWeight: '700', marginBottom: 2 },
  cita: { flexDirection: 'row', gap: 8, alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.22)', borderLeftWidth: 4, borderLeftColor: '#06cf9c', borderRadius: 6, padding: 6, marginBottom: 5, minWidth: 220 },
  citaFoto: { width: 44, height: 44, borderRadius: 4 },
  citaAutor: { color: '#06cf9c', fontSize: 12, fontWeight: '700' },
  citaTxt: { color: '#d1d7db', fontSize: 12.5 },
  texto: { color: WA.texto, fontSize: 14.5, lineHeight: 20 },
  meta: { flexDirection: 'row', alignSelf: 'flex-end', gap: 4, marginTop: 2 },
  hora: { color: 'rgba(233,237,239,0.6)', fontSize: 11 },
  foto: { width: '100%', height: 160, borderRadius: 10, backgroundColor: '#ffffff10' },
  nota: { color: WA.gris, fontSize: 10, marginTop: 2, marginHorizontal: 6 },
  barra: { backgroundColor: WA.barra, paddingHorizontal: 10, paddingVertical: 10 },
  bajar: { position: 'absolute', right: 14, bottom: 12, width: 44, height: 44, borderRadius: 22, backgroundColor: WA.barra, alignItems: 'center', justifyContent: 'center', shadowColor: '#000', shadowOpacity: 0.4, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 5, zIndex: 10 },
  bajarBadge: { position: 'absolute', top: -6, right: -4, minWidth: 20, height: 20, borderRadius: 10, backgroundColor: '#25d366', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 5 },
  filaInput: { flexDirection: 'row', gap: 8, alignItems: 'flex-end' },
  input: { flex: 1, backgroundColor: WA.input, color: WA.texto, borderRadius: 24, paddingHorizontal: 18, paddingVertical: Platform.OS === 'web' ? 12 : 9, fontSize: 15, maxHeight: 120, outlineStyle: 'none' } as any,
  enviar: { backgroundColor: WA.verde, width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center' },
  tomar: { flex: 1, backgroundColor: WA.verde, borderRadius: 999, paddingVertical: 13, alignItems: 'center' },
})

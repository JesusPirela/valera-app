import { useState, useRef, useCallback, useEffect, useMemo } from 'react'
import { AvatarValeria, NombreValeria } from './AvatarValeria'
import {
  View, Text, TouchableOpacity, Modal, StyleSheet,
  TextInput, ScrollView, KeyboardAvoidingView, Platform,
  ActivityIndicator, SafeAreaView, Image, Alert, Linking,
  Animated, PanResponder, Dimensions,
} from 'react-native'
import AsyncStorage from '@react-native-async-storage/async-storage'
import * as ImagePicker from 'expo-image-picker'
import * as ImageManipulator from 'expo-image-manipulator'
import { supabase } from '../lib/supabase'
import { abrirChatWhatsApp } from '../lib/whatsapp'
import { router } from 'expo-router'
import { resolverBitacora } from '../lib/valeria-bitacora'
import { escucharPedidosValeria } from '../lib/valeria-bus'
import { resolverLocal, resolverClienteElegido, esAgendar, esRegistrarYCita, esHazloTu, extraerNombre, detectarTipo, type AccionValeria } from '../lib/valeria-acciones'
import { leerPerfil, esPerfil } from '../lib/valeria-perfil'
import { resolverComando, comandoElegido, type ResultadoComando } from '../lib/valeria-comandos'
import { preguntaPendiente, seguirConfirmar, pideConfirmar } from '../lib/valeria-confirmar'
import { empezarRegistro, seguirRegistro, guardarRegistro, type BorradorRegistro, type PasoRegistro } from '../lib/valeria-registro'
import { empezarCita, empezarCitaCon, empezarReagenda, seguirCita, guardarCitaNueva, crearClienteNuevo, fechaDe, fechaLegible, type BorradorCita, type Paso } from '../lib/valeria-cita'
import { mensajeCoordinacion, enlaceWhatsAppValera } from '../lib/cita'
import MensajeGrupoCitas from './MensajeGrupoCitas'
import type { ContextoCita, OperacionCita } from '../lib/mensaje-grupo-citas'
import { registrarContacto } from '../lib/gamification'
import { parchearListasClientes } from '../lib/queryClient'
import { contextoIndependiente, crearAccionesFicha } from '../lib/ficha-acciones'
import GraficaIA, { type GraficaDatos } from './GraficaIA'
import TextoIA from './TextoIA'
import { TarjetaNovedad } from './NovedadesPopup'
import { Novedad, novedadesPendientes, todasLasNovedades, marcarNovedadesVistas } from '../lib/novedades'

type TarjetaEquipo = {
  nombre: string
  telefono: string | null
  publicaciones: number
  clientes_nuevos: number
  citas: number
  seguimientos: number
  interacciones: number
  mensaje: string
}

type Mensaje = {
  id: string
  role: 'user' | 'assistant'
  content: string
  error?: boolean
  imagen_uri?: string
  tarjetas?: TarjetaEquipo[]
  graficas?: GraficaDatos[]
  acciones?: AccionValeria[]
}

type ImagenPendiente = { base64: string; mimeType: string; uri: string }

// Lo que necesita el mensaje del grupo de citas de una cita agendada aquí.
type GrupoCita = { cliente: any; citaId: string | null; ctx: ContextoCita; operacion: OperacionCita }

function TarjetaMensaje({ t }: { t: TarjetaEquipo }) {
  const abrirWhatsApp = () => {
    if (!t.telefono) return
    const digits = t.telefono.replace(/\D/g, '')
    const tel = digits.startsWith('52') && digits.length >= 12 ? digits : `52${digits}`
    abrirChatWhatsApp(`https://wa.me/${tel}?text=${encodeURIComponent(t.mensaje)}`)
  }
  return (
    <View style={ts.tarjeta}>
      <View style={ts.tarjetaTop}>
        <Text style={ts.tarjetaNombre}>{t.nombre}</Text>
        <View style={ts.tarjetaStats}>
          <Text style={ts.stat}>📤 {t.publicaciones}</Text>
          {t.clientes_nuevos > 0 && <Text style={ts.stat}>👥 {t.clientes_nuevos}</Text>}
          {t.citas > 0 && <Text style={ts.stat}>📅 {t.citas}</Text>}
          {t.seguimientos > 0 && <Text style={ts.stat}>💬 {t.seguimientos}</Text>}
        </View>
      </View>
      <Text style={ts.tarjetaMensaje}>{t.mensaje}</Text>
      {t.telefono ? (
        <TouchableOpacity style={ts.tarjetaBtn} onPress={abrirWhatsApp} activeOpacity={0.8}>
          <Text style={ts.tarjetaBtnTxt}>Enviar por WhatsApp</Text>
        </TouchableOpacity>
      ) : (
        <Text style={ts.tarjetaSinTel}>Sin número registrado</Text>
      )}
    </View>
  )
}

const ts = StyleSheet.create({
  tarjeta: {
    backgroundColor: '#0d1b2a',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#2a4a5e',
    padding: 12,
    gap: 8,
    marginTop: 6,
  },
  tarjetaTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 4 },
  tarjetaNombre: { color: '#f0e6c8', fontWeight: '700', fontSize: 14, flexShrink: 1 },
  tarjetaStats: { flexDirection: 'row', gap: 8 },
  stat: { color: '#7a9aaa', fontSize: 12 },
  tarjetaMensaje: { color: '#c8dce6', fontSize: 13, lineHeight: 19 },
  tarjetaBtn: {
    backgroundColor: '#25D366',
    borderRadius: 8,
    paddingVertical: 8,
    alignItems: 'center',
  },
  tarjetaBtnTxt: { color: '#fff', fontWeight: '700', fontSize: 13 },
  tarjetaSinTel: { color: '#5a7a8a', fontSize: 12, fontStyle: 'italic' },
})

const SUGERENCIAS = [
  'Dame el resumen de este mes de un prospectador',
  'Gráfica de publicaciones por día de los últimos 30 días',
  '¿Quiénes registraron más clientes nuevos este mes?',
  'Gráfica de clientes por estado',
  '¿Cómo va el equipo hoy?',
  '¿Quién no ha publicado esta semana?',
  '¿Cómo van las misiones hoy?',
  '¿Quién lidera el ranking de XP?',
  '¿Cuántas citas hay esta semana?',
  '¿Quién tiene recordatorios vencidos?',
  'Muéstrame el ranking de publicaciones',
  '¿Cómo está el inventario?',
  '¿Cómo va Valera University?',
  '¿Cuántos leads hay sin asignar?',
  'Compara precios por zona',
  'Busca casas de 3 recámaras en venta',
  'Genera mensajes para el equipo de hoy',
]

// Modo EQUIPO (prospectadores, asesores…): solo su propia información, vía
// valera-ai-equipo. Los botones rápidos se contestan directo de la base, sin
// IA (0 tokens); por eso están siempre a la mano arriba del campo de texto.
const ACCIONES_EQUIPO: { accion: string; txt: string }[] = [
  { accion: 'contactar', txt: '📞 ¿A quién contacto hoy?' },
  { accion: 'citas', txt: '📅 Mis citas' },
  { accion: 'resumen_hoy', txt: '📊 Mis números de hoy' },
  // 'local:' = se contesta en la app (lib/valeria-bitacora.ts), no en la función.
  { accion: 'local:bitacora', txt: '📓 ¿Qué hice hoy?' },
  { accion: 'local:plan', txt: '☀️ ¿Por dónde empiezo?' },
  { accion: 'resumen_mes', txt: '🗓 Mi mes' },
  { accion: 'progreso', txt: '🏆 Mi XP y racha' },
  { accion: 'clientes', txt: '👥 Mis clientes' },
  // Lista de guías de la app (_shared/guia-app.ts en valera-ai-equipo).
  { accion: 'guia', txt: '📘 ¿Cómo se usa la app?' },
]

export default function ValeraAIChatAdmin({ modo = 'admin' }: { modo?: 'admin' | 'equipo' }) {
  const esEquipo = modo === 'equipo'
  const [abierto, setAbierto] = useState(false)
  // El botón se arrastra (el toque lo agarra el arrastre), así que la carita
  // reacciona desde aquí: cada número nuevo = un saludo.
  const [toques, setToques] = useState(0)
  const [mensajes, setMensajes] = useState<Mensaje[]>([])
  const [input, setInput] = useState('')
  const [cargando, setCargando] = useState(false)
  const [imagenPendiente, setImagenPendiente] = useState<ImagenPendiente | null>(null)
  const scrollRef = useRef<ScrollView>(null)

  // ── FAB arrastrable ────────────────────────────────────────────────────────
  // El botón estorbaba en la esquina; ahora se arrastra a donde el usuario quiera
  // (se pega al borde izq/der y recuerda la posición), y se pone semitransparente
  // en reposo para no tapar contenido. Un toque simple abre el chat.
  const FAB = 58, MARGEN = 14, TOPE = 64, PISO = 24
  const POS_KEY = esEquipo ? 'valera_fab_pos_equipo' : 'valera_fab_pos_admin'
  const { width: W, height: H } = Dimensions.get('window')
  const posDefault = { x: W - FAB - 20, y: H - FAB - 110 }
  const pos = useRef(posDefault)
  const pan = useRef(new Animated.ValueXY(posDefault)).current
  const opacidad = useRef(new Animated.Value(1)).current
  const fadeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clampX = (x: number) => Math.max(MARGEN, Math.min(W - FAB - MARGEN, x))
  const clampY = (y: number) => Math.max(TOPE, Math.min(H - FAB - PISO, y))
  const programarFade = useCallback(() => {
    if (fadeTimer.current) clearTimeout(fadeTimer.current)
    fadeTimer.current = setTimeout(() => {
      Animated.timing(opacidad, { toValue: 0.4, duration: 600, useNativeDriver: false }).start()
    }, 2800)
  }, [opacidad])
  const despertar = useCallback(() => {
    if (fadeTimer.current) clearTimeout(fadeTimer.current)
    Animated.timing(opacidad, { toValue: 1, duration: 120, useNativeDriver: false }).start()
  }, [opacidad])

  useEffect(() => {
    AsyncStorage.getItem(POS_KEY).then(v => {
      if (v) {
        try {
          const p = JSON.parse(v)
          const x = clampX(p.x), y = clampY(p.y)
          pos.current = { x, y }; pan.setValue({ x, y })
        } catch { /* posición inválida: se queda el default */ }
      }
    })
    programarFade()
    return () => { if (fadeTimer.current) clearTimeout(fadeTimer.current) }
  }, [])

  // En web, arrastrar el mouse selecciona el texto de la página y el botón salta.
  // Se desactiva la selección del body mientras se arrastra y se reactiva al soltar.
  const bloquearSeleccion = (bloquear: boolean) => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return
    const b: any = document.body.style
    b.userSelect = b.webkitUserSelect = b.msUserSelect = bloquear ? 'none' : ''
    b.cursor = bloquear ? 'grabbing' : ''
  }

  const panResponder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onStartShouldSetPanResponderCapture: () => true,
    // Solo arrastra si de verdad se movió (así un toque simple abre el chat).
    onMoveShouldSetPanResponder: (_e, g) => Math.abs(g.dx) > 4 || Math.abs(g.dy) > 4,
    onMoveShouldSetPanResponderCapture: (_e, g) => Math.abs(g.dx) > 4 || Math.abs(g.dy) > 4,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: (e) => {
      ;(e as any)?.preventDefault?.(); bloquearSeleccion(true)
      despertar(); setToques(n => n + 1); pan.setOffset(pos.current); pan.setValue({ x: 0, y: 0 })
    },
    onPanResponderMove: Animated.event([null, { dx: pan.x, dy: pan.y }], { useNativeDriver: false }),
    onPanResponderRelease: (_e, g) => {
      bloquearSeleccion(false)
      pan.flattenOffset()
      const esToque = Math.abs(g.dx) < 5 && Math.abs(g.dy) < 5
      if (esToque) { setAbierto(true); despertar(); programarFade(); return }
      // Soltar: pegar al borde más cercano (izq/der) y mantener dentro de pantalla.
      const rawX = pos.current.x + g.dx, rawY = pos.current.y + g.dy
      const x = (rawX + FAB / 2 < W / 2) ? MARGEN : W - FAB - MARGEN
      const y = clampY(rawY)
      pos.current = { x, y }
      Animated.spring(pan, { toValue: { x, y }, useNativeDriver: false, friction: 7, tension: 60 }).start()
      AsyncStorage.setItem(POS_KEY, JSON.stringify({ x, y })).catch(() => {})
      programarFade()
    },
    onPanResponderTerminate: () => { bloquearSeleccion(false); pan.flattenOffset(); programarFade() },
  }), [W, H, despertar, programarFade])

  const scrollAbajo = useCallback(() => {
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 100)
  }, [])

  const seleccionarImagen = useCallback(async (fuente: 'camera' | 'library') => {
    if (cargando) return
    try {
      const perms = fuente === 'camera'
        ? await ImagePicker.requestCameraPermissionsAsync()
        : await ImagePicker.requestMediaLibraryPermissionsAsync()
      if (perms.status !== 'granted') return

      const result = fuente === 'camera'
        ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'] as any, quality: 0.8 })
        : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'] as any, quality: 0.8 })

      if (result.canceled || !result.assets[0]) return

      const compressed = await ImageManipulator.manipulateAsync(
        result.assets[0].uri,
        [{ resize: { width: 700 } }],
        { compress: 0.75, format: ImageManipulator.SaveFormat.JPEG, base64: true },
      )
      setImagenPendiente({ base64: compressed.base64!, mimeType: 'image/jpeg', uri: compressed.uri })
    } catch {}
  }, [cargando])

  const abrirPickerImagen = useCallback(() => {
    if (cargando) return
    if (Platform.OS === 'web') {
      seleccionarImagen('library')
    } else {
      Alert.alert('Adjuntar imagen', 'Elige una fuente', [
        { text: 'Cámara', onPress: () => seleccionarImagen('camera') },
        { text: 'Galería', onPress: () => seleccionarImagen('library') },
        { text: 'Cancelar', style: 'cancel' },
      ])
    }
  }, [cargando, seleccionarImagen])

  // ── Cita agendada desde el chat ─────────────────────────────────────────
  const citaRef = useRef<BorradorCita | null>(null)
  const regRef = useRef<BorradorRegistro | null>(null)
  // El último mensaje escrito (no botón): si trae un perfil, "Aquí en el chat" lo usa completo.
  const ultimoTextoRef = useRef('')
  const gruposRef = useRef<Record<string, GrupoCita>>({})
  const [grupo, setGrupo] = useState<GrupoCita | null>(null)

  /** Guarda la cita (igual que la ficha del cliente) y abre el mensaje del grupo. */
  const guardarCitaChat = async (b: BorradorCita) => {
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) throw new Error('no se pudo verificar tu sesión')
    const fecha = fechaDe(b)!
    const prop = b.propiedad!
    const reagenda = b.modo === 'reagendar' && !!b.citaId
    let r: { citaId: string | null; error?: string }
    if (reagenda) {
      // Mover la cita: la MISMA función que la ficha del cliente y Notificaciones.
      const { data: res, error } = await supabase.rpc('confirmar_cita', {
        p_cita_id: b.citaId, p_desenlace: 'reagendada',
        p_nueva_fecha: fecha.toISOString(), p_proximo_seguimiento: fecha.toISOString(),
      })
      const err = error?.message ?? ((res as any)?.ok === false ? (res as any)?.error : null)
      if (err) throw new Error(err)
      parchearListasClientes(lista => lista.map(cl => cl.id !== b.cliente!.id ? cl
        : { ...cl, proximo_contacto: fecha.toISOString(), updated_at: new Date().toISOString() }))
      r = { citaId: b.citaId! }
    } else {
      // Cliente nuevo: se registra primero (igual que el formulario de Nuevo cliente).
      if (!b.cliente!.id && b.nuevo) b.cliente = { id: await crearClienteNuevo(b.nuevo, user.id), nombre: b.cliente!.nombre }
      r = await guardarCitaNueva({ userId: user.id, cliente: b.cliente!, propiedad: prop, fecha })
      if (r.error) throw new Error(r.error)
    }

    const [{ data: cli }, { data: perfil }] = await Promise.all([
      supabase.from('clientes').select('*').eq('id', b.cliente!.id).maybeSingle(),
      supabase.from('profiles').select('nombre').eq('id', user.id).maybeSingle(),
    ])
    const cliente = cli ?? { nombre: b.cliente!.nombre }
    const url = enlaceWhatsAppValera(mensajeCoordinacion({
      cliente, propiedad: prop.codigo ?? 'sin código', constructora: prop.nombre_constructora, fecha, reagenda,
    }))
    const g: GrupoCita = {
      cliente,
      citaId: r.citaId,
      operacion: cliente.tipo_operacion === 'renta' ? 'renta' : 'venta',
      ctx: { propiedad: prop.codigo ?? prop.titulo ?? 'Sin propiedad', fecha, prospectador: perfil?.nombre ?? '', coordino: null },
    }
    const clave = `g-${Date.now()}`
    gruposRef.current[clave] = g
    setMensajes(prev => [...prev, {
      id: `a-${Date.now()}`,
      role: 'assistant',
      content:
        (reagenda
          ? `📝 Cita movida en la app: ${b.cliente!.nombre}, ${prop.codigo}, ahora el ${fechaLegible(fecha)}.\n\n`
          : `📝 Cita registrada en la app: ${b.cliente!.nombre}, ${prop.codigo}, ${fechaLegible(fecha)}. Te dejé un recordatorio una hora antes.\n\n`) +
        `⚠️ OJO: ESTA CITA TODAVÍA NO ESTÁ CONFIRMADA. Registrarla aquí no la confirma: ` +
        `para eso es necesario que nos mandes el perfil del cliente por WhatsApp y nosotros te confirmamos la cita. ` +
        `Toca "Mandarnos WhatsApp" y envía el mensaje; también copia el mensaje para el grupo de citas.`,
      acciones: [
        { k: 'enlace', etiqueta: '📲 Mandarnos WhatsApp', url },
        { k: 'grupo', etiqueta: '📋 Mensaje para el grupo de citas', clave },
      ],
    }])
    setGrupo(g)
  }

  // ── Clasificador barato (valeria-intencion) ───────────────────────────────
  // Solo cuando las reglas no entendieron: un modelo chico dice qué acción es
  // y saca los datos (~0.6 s, pocos tokens); después lo hace el código de la app.
  const enviarRef = useRef<(t: string, a?: string, m?: string, interno?: boolean) => Promise<void>>(async () => {})
  const ultimaPregunta = () => [...mensajes].reverse().find(m => m.role === 'assistant')?.content.split('\n').filter(Boolean).pop() ?? ''
  type Clase = { accion: string; cliente?: string | null; telefono?: string | null; codigo?: string | null; cuando?: string | null; valor?: string | null }
  async function clasificar(texto: string, pregunta?: string): Promise<Clase | null> {
    try {
      const { data, error } = await supabase.functions.invoke('valeria-intencion', { body: { texto, pregunta: pregunta || null } })
      return error ? null : (data as Clase)
    } catch { return null }
  }
  /** La acción clasificada, dicha como la entienden las reglas de la app. */
  function fraseDe(j: Clase): string | null {
    const cli = j.cliente ?? '', tel = j.telefono ?? '', cuando = j.cuando ?? ''
    const num = (j.codigo ?? '').match(/\d{2,6}/)?.[0]
    const cod = num ? `VR-${num}` : ''
    switch (j.accion) {
      case 'agendar': return `agenda una cita${cli ? ` con ${cli}` : ''} ${cuando} ${cod}`.trim()
      case 'registrar': return `registra ${cli ? `a ${cli}` : 'un cliente nuevo'} ${tel}`.trim()
      case 'registrar_y_cita': return `registra ${cli ? `a ${cli}` : 'a un cliente'} ${tel} y sácale cita ${cuando} ${cod}`.trim()
      case 'coleccion': return `haz una colección${cli ? ` para ${cli}` : ''}`
      case 'seguimiento': return `mensaje de seguimiento${cli ? ` a ${cli}` : ''}`
      case 'borrar': return cli ? `borra al cliente ${cli}` : null
      case 'fotos': return cod ? `fotos de ${cod}` : 'fotos'
      case 'pdf': return cod ? `pdf de ${cod}` : 'pdf'
      case 'pdf_en': return cod ? `pdf en inglés de ${cod}` : 'pdf en inglés'
      case 'estado': return cli && j.valor ? `cambia a ${cli} a ${j.valor}` : null
      case 'nota': return cli && j.valor ? `nota a ${cli}: ${j.valor}` : null
      case 'recordatorio': return `recuérdame ${j.valor ?? ''} ${cuando}`.trim()
      case 'reagendar': return cli ? `mueve la cita de ${cli} ${cuando}`.trim() : null
      default: return null
    }
  }
  // Mensajes que pueden ser una orden (si no, ni se pregunta: va directo a la IA).
  const PARECE_ORDEN = /\b(cita|visita|ver la|recorrido|client\w*|prospect\w*|registr\w*|alta|anot\w*|agend\w*|program\w*|apart\w*|foto\w*|imagen\w*|pdf|ficha|colecci\w*|mensaj\w*|whats\w*|segui\w*|borr\w*|elimin\w*|quit\w*|papelera|vr|propiedad|casa|depa\w*|terreno|mand\w*|pas\w*)\b|\d{3,}/i

  const enviar = useCallback(async (texto: string, accion?: string, mostrar?: string, interno = false) => {
    let msg = texto.trim()
    // "📖 Solo explícame cómo": directo a la guía (IA), sin ofrecer hacerlo.
    const soloIA = msg.startsWith('__ia:')
    if (soloIA) msg = msg.slice(5).trim()
    const imgData = esEquipo || interno ? null : imagenPendiente
    if ((!msg && !imgData) || (cargando && !interno)) return

    // interno: lo manda Valeria misma tras clasificar; no se pinta otra burbuja.
    if (!interno) {
      setInput('')
      setImagenPendiente(null)
      setMensajes(prev => [...prev, {
        id: `u-${Date.now()}`,
        role: 'user',
        content: mostrar ?? (msg || '📷 Imagen adjunta'),
        imagen_uri: imgData?.uri,
      }])
    }
    setCargando(true)
    scrollAbajo()

    // Lo clasificado se vuelve a mandar "por dentro" como la frase que entienden las reglas.
    const redirigir = async (j: Clase | null): Promise<boolean> => {
      const frase = j ? fraseDe(j) : null
      if (!frase) return false
      await enviarRef.current(frase, undefined, undefined, true)
      return true
    }

    const perfilPrevio = ultimoTextoRef.current
    if (msg && !msg.startsWith('__')) ultimoTextoRef.current = msg

    // "Hazlo tú" / "sí, dale": se retoma lo último que pidió y se hace.
    let pedido = msg, forzar = false
    if (msg && !imgData && !accion && !soloIA && !citaRef.current && !regRef.current && esHazloTu(msg)) {
      const norm = (x: string) => x.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      const previo = [...mensajes].reverse().find(m => m.role === 'user' && detectarTipo(norm(m.content), true))
      if (previo) { pedido = previo.content; forzar = true }
    }

    // ¿Qué pasó con tu cita? (lib/valeria-confirmar.ts)
    if (msg && !imgData && !accion && !soloIA && (msg.startsWith('__conf:') || (!regRef.current && !citaRef.current && pideConfirmar(msg)))) {
      try {
        if (msg.startsWith('__conf:')) {
          const r = await seguirConfirmar(msg)
          if (r && 'reagendar' in r) {
            const p = await empezarReagenda({ id: r.reagendar.clienteId, nombre: r.reagendar.clienteNombre })
            citaRef.current = p.borrador
            setMensajes(prev => [...prev, { id: `a-${Date.now()}`, role: 'assistant', content: p.resp.texto, acciones: p.resp.acciones }])
          } else if (r) {
            setMensajes(prev => [...prev, { id: `a-${Date.now()}`, role: 'assistant', content: r.resp.texto, acciones: r.resp.acciones }])
          }
        } else {
          const r = await preguntaPendiente()
          setMensajes(prev => [...prev, { id: `a-${Date.now()}`, role: 'assistant', content: r?.texto ?? '✅ No tienes citas pasadas por confirmar.', acciones: r?.acciones }])
        }
      } catch (e: any) {
        setMensajes(prev => [...prev, { id: `e-${Date.now()}`, role: 'assistant', content: `No pude guardarlo: ${e?.message ?? 'intenta de nuevo'}`, error: true }])
      }
      setCargando(false)
      scrollAbajo()
      return
    }

    // Bitácora de Mi día: anotar, resumir un día, por dónde empezar
    // (lib/valeria-bitacora.ts). Va antes que las órdenes, la cita y las acciones
    // porque "anota que agendé con Juan" no es registrar ni agendar.
    if (esEquipo && msg && !imgData && !accion && !soloIA && !citaRef.current && !regRef.current && !msg.startsWith('__')) {
      try {
        const bit = await resolverBitacora(msg)
        if (bit) {
          setMensajes(prev => [...prev, { id: `a-${Date.now()}`, role: 'assistant', content: bit.texto, acciones: bit.acciones }])
          setCargando(false)
          scrollAbajo()
          return
        }
      } catch { /* si falla, sigue el camino de siempre */ }
    }

    // Órdenes sobre un cliente: estado, nota, recordatorio, mover cita (lib/valeria-comandos.ts).
    // Van antes que lo demás: "pon a Juan en cita por agendar" no es agendar y
    // "anótale a Pedro que…" no es registrar.
    if (msg && !imgData && !accion && !soloIA && (msg.startsWith('__cmd:') || (!regRef.current && !citaRef.current && !msg.startsWith('__')))) {
      try {
        const rc: ResultadoComando | null = msg.startsWith('__cmd:') ? await comandoElegido(msg) : await resolverComando(pedido)
        if (rc) {
          if ('cita' in rc) {
            regRef.current = null
            citaRef.current = rc.cita.borrador
            setMensajes(prev => [...prev, { id: `a-${Date.now()}`, role: 'assistant', content: rc.cita.resp.texto, acciones: rc.cita.resp.acciones }])
          } else {
            setMensajes(prev => [...prev, { id: `a-${Date.now()}`, role: 'assistant', content: rc.resp.texto, acciones: rc.resp.acciones }])
          }
          setCargando(false)
          scrollAbajo()
          return
        }
      } catch (e: any) {
        setMensajes(prev => [...prev, { id: `e-${Date.now()}`, role: 'assistant', content: `No pude hacerlo: ${e?.message ?? 'intenta de nuevo'}`, error: true }])
        setCargando(false)
        scrollAbajo()
        return
      }
    }

    // Registrar un cliente aquí mismo, campo por campo (lib/valeria-registro.ts).
    if (msg && !imgData && !accion && !soloIA) {
      try {
        let r: PasoRegistro | null = null
        if (regRef.current) {
          const bReg = regRef.current
          r = await seguirRegistro(bReg, msg)
          if ((!r || r.noEntendi) && !interno && !msg.startsWith('__')) {
            // No se entendió: ¿es la respuesta dicha de otra forma, u otra orden?
            const j = await clasificar(msg, ultimaPregunta())
            if (j?.accion === 'respuesta' && j.valor) {
              const r2 = await seguirRegistro(bReg, j.valor)
              if (r2 && !r2.noEntendi) r = r2
            } else if (j && j.accion !== 'pregunta' && j.accion !== 'respuesta' && fraseDe(j)) {
              regRef.current = null
              await redirigir(j)
              return
            }
          }
          if (!r) regRef.current = null       // preguntó otra cosa: se suelta el registro
        } else if (!citaRef.current && !msg.startsWith('__') && esRegistrarYCita(pedido)) {
          // "Regístralo y sácale cita": primero se escoge cómo registrarlo.
          const tel = (pedido.match(/[+\d][\d\s().-]{8,}\d/)?.[0] ?? '').replace(/\D/g, '').slice(-10)
          const nom = extraerNombre(pedido)
          const t10 = tel.length === 10 ? tel : ''
          const qs = [nom && `nombre=${encodeURIComponent(nom)}`, t10 && `telefono=${t10}`, 'luegoAgendar=1'].filter(Boolean).join('&')
          r = {
            borrador: null,
            resp: {
              texto: `Va: primero lo registro${nom ? ` (${[nom, t10].filter(Boolean).join(' · ')})` : ''} y luego le agendamos la cita. ¿Cómo lo quieres registrar?`,
              acciones: [
                { k: 'pedir', etiqueta: '💬 Aquí en el chat', texto: `__reg:empezar|${nom}|${t10}|cita` },
                { k: 'ruta', etiqueta: '📝 Abrir el formulario', ruta: `/(prospectador)/cliente-form?${qs}` },
              ],
            },
          }
        } else if (msg.startsWith('__reg:empezar')) {
          const [, nom, tel, luego] = msg.split('|')
          citaRef.current = null
          r = await empezarRegistro(nom || undefined, tel || undefined, luego === 'cita', perfilPrevio)
        } else if (msg.startsWith('__reg:')) {
          r = { borrador: null, resp: { texto: 'Ese registro ya no está en curso. Si quieres registrar a alguien, pídemelo de nuevo.' } }
        }
        if (r?.usarCliente) {
          // El cliente ya existía (mismo teléfono): la cita es con él, no se registra otra vez.
          regRef.current = null
          const c = await empezarCitaCon(r.usarCliente.id, r.usarCliente.cita)
          citaRef.current = c.borrador
          setMensajes(prev => [...prev, { id: `a-${Date.now()}`, role: 'assistant', content: `Va, la cita es con el cliente que ya tienes.\n\n${c.resp.texto}`, acciones: c.resp.acciones }])
          setCargando(false)
          scrollAbajo()
          return
        }
        if (r) {
          regRef.current = r.guardar ? null : r.borrador
          if (r.guardar && r.borrador) {
            const { data: { user } } = await supabase.auth.getUser()
            if (!user) throw new Error('no se pudo verificar tu sesión')
            const id = await guardarRegistro(r.borrador, user.id)
            const nom = r.borrador.datos.nombre ?? 'el cliente'
            if (r.borrador.luegoCita) {
              // Sigue directo con la cita de ese cliente.
              const c = await empezarCitaCon(id, r.borrador.cita ?? '')
              citaRef.current = c.borrador
              setMensajes(prev => [...prev, {
                id: `a-${Date.now()}`, role: 'assistant',
                content: `✅ Listo, registré a ${nom} en tu CRM. Ahora la cita:\n\n${c.resp.texto}`,
                acciones: c.resp.acciones,
              }])
              setCargando(false)
              scrollAbajo()
              return
            }
            setMensajes(prev => [...prev, {
              id: `a-${Date.now()}`, role: 'assistant',
              content: `✅ Listo, registré a ${nom} en tu CRM. ¿Qué sigue?`,
              acciones: [
                { k: 'pedir', etiqueta: `📅 Agendarle una cita`, texto: `__citacon:${id}` },
                { k: 'ruta', etiqueta: `👤 Ver su ficha`, ruta: `/(prospectador)/detalle-cliente?id=${id}` },
                { k: 'ruta', etiqueta: `📁 Hacerle una colección`, ruta: `/(prospectador)/colecciones?nuevoCliente=${id}&nuevoClienteNombre=${encodeURIComponent(nom)}` },
              ],
            }])
          } else {
            setMensajes(prev => [...prev, { id: `a-${Date.now()}`, role: 'assistant', content: r!.resp.texto, acciones: r!.resp.acciones }])
          }
          setCargando(false)
          scrollAbajo()
          return
        }
      } catch (e: any) {
        regRef.current = null
        setMensajes(prev => [...prev, { id: `e-${Date.now()}`, role: 'assistant', content: `No pude registrar al cliente: ${e?.message ?? 'intenta de nuevo'}`, error: true }])
        setCargando(false)
        scrollAbajo()
        return
      }
    }

    // Agendar una cita aquí mismo, paso a paso (lib/valeria-cita.ts).
    if (msg && !imgData && !accion && !soloIA) {
      try {
        let paso: Paso | null = null
        if (msg.startsWith('__citacon:')) {
          paso = await empezarCitaCon(msg.slice(10))
        } else if (citaRef.current) {
          const bCita = citaRef.current
          paso = await seguirCita(bCita, msg)
          if ((!paso || paso.noEntendi) && !interno && !msg.startsWith('__')) {
            const j = await clasificar(msg, ultimaPregunta())
            // "la de las dos de la tarde" → "2:00 pm"; "que tal mejor a las 6" → la hora de esta cita.
            const valor = j?.accion === 'respuesta' ? j.valor : j?.accion === 'agendar' && !j.cliente ? (j.cuando ?? j.codigo) : null
            if (valor) {
              const p2 = await seguirCita(bCita, valor)
              if (p2 && !p2.noEntendi) paso = p2
            } else if (j && j.accion !== 'pregunta' && j.accion !== 'respuesta' && fraseDe(j)) {
              citaRef.current = null
              await redirigir(j)
              return
            }
          }
          if (!paso) citaRef.current = null    // habló de otra cosa: se suelta la cita
        } else if (msg.startsWith('__cita:')) {
          paso = { borrador: null, resp: { texto: 'Esa cita ya no está en curso. Si quieres agendar otra, pídemelo de nuevo.' } }
        }
        if (!paso && esAgendar(pedido, forzar)) paso = await empezarCita(pedido)
        if (paso) {
          citaRef.current = paso.guardar ? null : paso.borrador
          if (paso.guardar && paso.borrador) await guardarCitaChat(paso.borrador)
          else setMensajes(prev => [...prev, { id: `a-${Date.now()}`, role: 'assistant', content: paso!.resp.texto, acciones: paso!.resp.acciones }])
          setCargando(false)
          scrollAbajo()
          return
        }
      } catch (e: any) {
        citaRef.current = null
        setMensajes(prev => [...prev, { id: `e-${Date.now()}`, role: 'assistant', content: `No pude agendar: ${e?.message ?? 'intenta de nuevo'}`, error: true }])
        setCargando(false)
        scrollAbajo()
        return
      }
    }

    // Pegaron un perfil de cliente sin decir nada más: se ofrece registrarlo.
    if (msg && !imgData && !accion && !soloIA && !msg.startsWith('__') && esPerfil(msg)) {
      const p = leerPerfil(msg)
      if (p.datos.nombre || p.datos.telefono) {
        const quien = [p.datos.nombre, p.datos.telefono].filter(Boolean).join(' · ')
        const qs = [p.datos.nombre && `nombre=${encodeURIComponent(p.datos.nombre)}`, p.datos.telefono && `telefono=${p.datos.telefono}`, p.cita && 'luegoAgendar=1'].filter(Boolean).join('&')
        setMensajes(prev => [...prev, {
          id: `a-${Date.now()}`, role: 'assistant',
          content: `Veo los datos de un cliente (${quien}).${p.cita ? ' También trae lo de la cita.' : ''} ¿Lo registro${p.cita ? ' y le agendo la cita' : ''}?`,
          acciones: [
            { k: 'pedir', etiqueta: '💬 Sí, aquí en el chat', texto: `__reg:empezar|||${p.cita ? 'cita' : ''}` },
            { k: 'ruta', etiqueta: '📝 Abrir el formulario', ruta: `/(prospectador)/cliente-form?${qs}` },
          ],
        }])
        setCargando(false)
        scrollAbajo()
        return
      }
    }

    // Pedidos que la app ya sabe hacer (fotos, PDF, registrar,
    // colección, seguimiento, borrar): se contestan aquí, sin IA ni tokens.
    if (msg && !imgData && !accion && !soloIA) {
      try {
        const local = msg.startsWith('__cliente:')
          ? await resolverClienteElegido(msg)
          : await resolverLocal(pedido, mensajes.map(m => m.content), forzar)
        if (local) {
          setMensajes(prev => [...prev, { id: `a-${Date.now()}`, role: 'assistant', content: local.texto, acciones: local.acciones }])
          setCargando(false)
          scrollAbajo()
          return
        }
      } catch { /* si falla, sigue a la IA */ }
    }

    // Las reglas no lo entendieron. Si parece una orden, el clasificador barato
    // decide qué es antes de gastar la IA completa.
    if (msg && !imgData && !accion && !soloIA && !interno && !msg.startsWith('__') && PARECE_ORDEN.test(msg)) {
      const j = await clasificar(msg)
      if (j && j.accion !== 'pregunta' && j.accion !== 'respuesta' && await redirigir(j)) return
    }

    try {
      const historial = mensajes.slice(-10).map(m => ({ role: m.role, content: m.content }))
      const body: Record<string, unknown> = { historial }
      if (msg) body.mensaje = msg
      if (imgData) body.imagen = { base64: imgData.base64, mimeType: imgData.mimeType }
      if (!msg && imgData) body.mensaje = ''
      if (accion) body.accion = accion

      const { data, error } = await supabase.functions.invoke(esEquipo ? 'valera-ai-equipo' : 'valera-ai', { body })

      const errorMsg = data?.error ?? error?.message
      if (errorMsg) throw new Error(errorMsg)

      setMensajes(prev => [...prev, {
        id: `a-${Date.now()}`,
        role: 'assistant',
        content: data.respuesta ?? 'Sin respuesta.',
        tarjetas: data.tarjetas ?? undefined,
        graficas: Array.isArray(data.graficas) ? data.graficas : undefined,
      }])
    } catch (e: any) {
      setMensajes(prev => [...prev, {
        id: `e-${Date.now()}`,
        role: 'assistant',
        content: `No pude procesar tu consulta: ${e.message}`,
        error: true,
      }])
    } finally {
      setCargando(false)
      scrollAbajo()
    }
  }, [cargando, mensajes, scrollAbajo, imagenPendiente, esEquipo])
  enviarRef.current = enviar

  // Otra pantalla pide abrir a Valeria con una pregunta (lib/valeria-bus.ts).
  useEffect(() => escucharPedidosValeria(texto => {
    setAbierto(true)
    setTimeout(() => enviarRef.current(texto), 250)
  }), [])

  const decir = useCallback((content: string, error = false) => {
    setMensajes(prev => [...prev, { id: `a-${Date.now()}`, role: 'assistant', content, error }])
    scrollAbajo()
  }, [scrollAbajo])

  const ejecutarAccion = useCallback((a: AccionValeria) => {
    if (a.k === 'ruta') {
      setAbierto(false)
      router.push(a.ruta as any)
      return
    }
    if (a.k === 'ficha') {
      // Fotos / PDF sin salir del chat: el mismo código que la pantalla de la propiedad.
      setCargando(true)
      ;(async () => {
        try {
          const { ctx, detalle } = await contextoIndependiente(a.propiedadId)
          if (!detalle.propiedad) { decir(`No tienes acceso a ${a.codigo}.`, true); return }
          const fx = crearAccionesFicha(ctx)
          if (a.que === 'fotos') await fx.descargarImagenes()
          else await fx.generarFichaPDF(a.que === 'pdf_en' ? 'en' : 'es')
        } catch (e: any) {
          decir(`No pude ${a.que === 'fotos' ? 'bajar las fotos' : 'generar el PDF'}: ${e?.message ?? 'intenta de nuevo'}`, true)
        } finally {
          setCargando(false)
        }
      })()
      return
    }
    if (a.k === 'pedir') { enviar(a.texto, undefined, a.etiqueta.replace(/^[^A-Za-z0-9ÁÉÍÓÚÜÑáéíóúüñ¿¡\s]+\s+/, '')); return }
    if (a.k === 'enlace') { abrirChatWhatsApp(a.url); return }
    if (a.k === 'grupo') { const g = gruposRef.current[a.clave]; if (g) setGrupo(g); return }
    if (a.k === 'whatsapp') {
      abrirChatWhatsApp(`https://wa.me/${a.telefono}?text=${encodeURIComponent(a.texto)}`)
      supabase.auth.getUser().then(({ data: { user } }) => { if (user) registrarContacto(user.id, a.clienteId, 'whatsapp').catch(() => {}) })
      return
    }
    if (a.k === 'borrar') {
      const hacer = async () => {
        const { data, error } = await supabase.rpc('eliminar_cliente', { p_id: a.clienteId })
        if (error || !data || data < 1) {
          decir((error?.message ?? '').includes('Access denied') ? 'No tienes permiso para borrar a ese cliente.' : `No se pudo borrar: ${error?.message ?? 'intenta de nuevo'}`, true)
          return
        }
        decir(`Listo, ${a.nombre} se fue a la papelera.`)
      }
      if (Platform.OS === 'web') { if (window.confirm(`¿Borrar a ${a.nombre}? Se va a la papelera.`)) hacer(); return }
      Alert.alert('Borrar cliente', `¿Borrar a ${a.nombre}? Se va a la papelera.`, [
        { text: 'Cancelar', style: 'cancel' },
        { text: 'Borrar', style: 'destructive', onPress: hacer },
      ])
    }
  }, [enviar, decir])

  const limpiar = useCallback(() => {
    setMensajes([])
    setInput('')
    setImagenPendiente(null)
  }, [])

  // ── 📰 Novedades de la app (lib/novedades.ts) ─────────────────────────────
  // Al abrir el chat se revisa si hay alguna sin ver para prender el punto
  // rojo; al abrir el panel se marcan vistas (así el popup ya no las repite).
  const [verNovedades, setVerNovedades] = useState(false)
  const [novedades, setNovedades] = useState<Novedad[] | null>(null)
  const [nuevas, setNuevas] = useState<Set<number>>(new Set())
  useEffect(() => {
    if (!abierto) return
    novedadesPendientes().then(l => setNuevas(new Set(l.map(n => n.id)))).catch(() => {})
  }, [abierto])

  // Citas que ya pasaron sin confirmar: Valeria pregunta qué pasó al abrir el
  // chat (una vez por sesión, y nunca a media cita o registro). Antes era una
  // notificación; ahora solo vive aquí (lib/valeria-confirmar.ts).
  const yaPreguntoCitas = useRef(false)
  useEffect(() => {
    if (!abierto || yaPreguntoCitas.current || citaRef.current || regRef.current) return
    yaPreguntoCitas.current = true
    preguntaPendiente().then(r => {
      if (!r) return
      setMensajes(prev => [...prev, { id: `a-${Date.now()}`, role: 'assistant', content: r.texto, acciones: r.acciones }])
      scrollAbajo()
    }).catch(() => {})
  }, [abierto, scrollAbajo])
  const abrirNovedades = useCallback(() => {
    setVerNovedades(true)
    todasLasNovedades().then(setNovedades).catch(() => setNovedades([]))
    if (nuevas.size) marcarNovedadesVistas(Math.max(...nuevas)).catch(() => {})
  }, [nuevas])
  const cerrarNovedades = useCallback(() => {
    setVerNovedades(false)
    setNuevas(new Set())
  }, [])

  return (
    <>
      {/* Botón flotante ARRASTRABLE (mantén presionado y muévelo; toca para abrir) */}
      <Animated.View
        {...panResponder.panHandlers}
        style={[s.fab, {
          left: 0, top: 0, right: undefined, bottom: undefined,
          opacity: opacidad,
          transform: pan.getTranslateTransform(),
          ...(Platform.OS === 'web' ? { userSelect: 'none', cursor: 'grab', touchAction: 'none' } as any : {}),
        }]}
      >
        <AvatarValeria size={FAB - 6} pensando={cargando} toque={toques} />
      </Animated.View>

      {/* Modal del chat */}
      <Modal
        visible={abierto}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setAbierto(false)}
      >
        <SafeAreaView style={s.modal}>
          {/* Header */}
          <View style={s.header}>
            <View style={s.headerLeft}>
              <AvatarValeria size={38} pensando={cargando} />
              <View>
                <NombreValeria size={18} />
                <Text style={s.headerSub}>{esEquipo ? 'Tu asistente personal' : 'Asistente de administración'}</Text>
              </View>
            </View>
            <View style={s.headerBotones}>
              <TouchableOpacity
                onPress={verNovedades ? cerrarNovedades : abrirNovedades}
                style={[s.btnIcono, verNovedades && { backgroundColor: '#c9a84c' }]}
                accessibilityLabel="Novedades de la app"
              >
                <Text style={s.btnIconoTxt}>📰</Text>
                {nuevas.size > 0 && !verNovedades ? <View style={s.puntoRojo} /> : null}
              </TouchableOpacity>
              <TouchableOpacity onPress={limpiar} style={s.btnIcono}>
                <Text style={s.btnIconoTxt}>🗑</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => setAbierto(false)} style={s.btnIcono}>
                <Text style={s.btnIconoTxt}>✕</Text>
              </TouchableOpacity>
            </View>
          </View>

          {verNovedades ? (
            <View style={{ flex: 1 }}>
              <View style={s.novHead}>
                <Text style={s.novTitulo}>📰 Novedades de la app</Text>
                <TouchableOpacity onPress={cerrarNovedades}>
                  <Text style={s.novVolver}>Volver al chat ›</Text>
                </TouchableOpacity>
              </View>
              <ScrollView style={s.scroll} contentContainerStyle={s.scrollContent}>
                {novedades === null
                  ? <ActivityIndicator color="#c9a84c" style={{ marginTop: 30 }} />
                  : novedades.length === 0
                    ? <Text style={s.novVacio}>Todavía no hay novedades publicadas.</Text>
                    : novedades.map(n => <TarjetaNovedad key={n.id} n={n} nueva={nuevas.has(n.id)} oscuro />)}
              </ScrollView>
            </View>
          ) : (
          <KeyboardAvoidingView
            style={{ flex: 1 }}
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
            keyboardVerticalOffset={0}
          >
            {/* Mensajes */}
            <ScrollView
              ref={scrollRef}
              style={s.scroll}
              contentContainerStyle={s.scrollContent}
              keyboardShouldPersistTaps="handled"
              onContentSizeChange={scrollAbajo}
            >
              {mensajes.length === 0 && (
                <View style={s.bienvenida}>
                  <AvatarValeria size={84} />
                  <Text style={[s.bienvenidaTitulo, { marginTop: 10 }]}>Hola, soy <NombreValeria size={22} /></Text>
                  <Text style={s.bienvenidaSub}>
                    {esEquipo
                      ? 'Pregúntame por tus clientes, tus citas, tus números o busca propiedades del catálogo. También te explico cómo usar la app (por ejemplo: "¿cómo coordino una cita?") y te ayudo con guiones y consejos de venta. Usa los botones de abajo para lo más común.'
                      : 'Pregúntame lo que quieras sobre la app: el equipo, clientes, propiedades, citas, campañas… Te armo resúmenes y gráficas.'}
                  </Text>
                  {!esEquipo && (
                    <View style={s.sugerencias}>
                      {SUGERENCIAS.map((s2, i) => (
                        <TouchableOpacity key={i} style={s.chip} onPress={() => enviar(s2)}>
                          <Text style={s.chipTxt}>{s2}</Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  )}
                </View>
              )}

              {mensajes.map(m => (
                <View key={m.id} style={[
                  s.burbuja,
                  m.role === 'user' ? s.burbujaUser : s.burbujaAI,
                  (m.tarjetas || m.graficas) && s.burbujaAncha,
                ]}>
                  {m.role === 'assistant' && (
                    <View style={s.etiquetaIA}><AvatarValeria size={18} /><NombreValeria size={12} /></View>
                  )}
                  {m.imagen_uri && (
                    <Image source={{ uri: m.imagen_uri }} style={s.burbujaImg} resizeMode="cover" />
                  )}
                  {m.role === 'assistant' && !m.error
                    ? <TextoIA texto={m.content} estilo={s.burbujaTxt} />
                    : (
                      <Text style={[s.burbujaTxt, m.error && s.burbujaError]}>
                        {m.content}
                      </Text>
                    )}
                  {m.graficas?.map((g, i) => <GraficaIA key={i} g={g} />)}
                  {m.tarjetas && m.tarjetas.map((t, i) => (
                    <TarjetaMensaje key={i} t={t} />
                  ))}
                  {/* Días y horas: botones chicos en renglón. */}
                  {m.acciones?.some(a => a.k === 'pedir' && a.chip) && (
                    <View style={s.chipsMsg}>
                      {m.acciones.filter(a => a.k === 'pedir' && a.chip).map((a, i) => (
                        <TouchableOpacity key={i} disabled={cargando} onPress={() => ejecutarAccion(a)} style={s.chipMsg}>
                          <Text style={s.chipMsgTxt}>{a.etiqueta}</Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  )}
                  {m.acciones && m.acciones.some(a => !(a.k === 'pedir' && a.chip)) && (
                    <View style={s.accionesMsg}>
                      {m.acciones.filter(a => !(a.k === 'pedir' && a.chip)).map((a, i) => (
                        <TouchableOpacity key={i} disabled={cargando} onPress={() => ejecutarAccion(a)}
                          style={[s.accionMsgBtn, a.k === 'borrar' && s.accionMsgBorrar, (a.k === 'whatsapp' || a.k === 'enlace') && s.accionMsgWa]}>
                          <Text style={[s.accionMsgTxt, (a.k === 'borrar' || a.k === 'whatsapp' || a.k === 'enlace') && { color: '#fff' }]}>{a.etiqueta}</Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  )}
                </View>
              ))}

              {cargando && (
                <View style={[s.burbuja, s.burbujaAI]}>
                  <View style={s.etiquetaIA}><AvatarValeria size={18} pensando /><NombreValeria size={12} /></View>
                  <View style={s.typing}>
                    <Text style={s.typingTxt}>Pensando…</Text>
                  </View>
                </View>
              )}
            </ScrollView>

            {/* Preview imagen pendiente */}
            {imagenPendiente && (
              <View style={s.imgPreviewBar}>
                <Image source={{ uri: imagenPendiente.uri }} style={s.imgPreview} resizeMode="cover" />
                <TouchableOpacity style={s.imgPreviewX} onPress={() => setImagenPendiente(null)}>
                  <Text style={s.imgPreviewXTxt}>✕</Text>
                </TouchableOpacity>
              </View>
            )}

            {/* Botones rápidos del equipo: sin IA, sin límite */}
            {esEquipo && (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={s.accionesBar} contentContainerStyle={s.accionesBarContent} keyboardShouldPersistTaps="handled">
                {ACCIONES_EQUIPO.map(a => (
                  <TouchableOpacity key={a.accion} style={s.accionChip} disabled={cargando} onPress={() => a.accion.startsWith('local:') ? enviar(a.txt.replace(/^\S+\s/, '')) : enviar(a.txt.replace(/^\S+\s/, ''), a.accion)}>
                    <Text style={s.chipTxt}>{a.txt}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            )}

            {/* Input */}
            <View style={s.inputBar}>
              {!esEquipo && <TouchableOpacity
                style={[s.imgBtn, cargando && s.imgBtnDisabled]}
                onPress={abrirPickerImagen}
                disabled={cargando}
              >
                <Text style={s.imgBtnIcon}>📷</Text>
              </TouchableOpacity>}
              <TextInput
                style={s.input}
                value={input}
                onChangeText={setInput}
                placeholder={imagenPendiente ? 'Añade un comentario (opcional)...' : 'Pregúntame algo...'}
                placeholderTextColor="#5a7a8a"
                multiline
                maxLength={500}
                returnKeyType="send"
                // Enter envía; Shift+Enter hace salto de línea (en web el campo
                // multilínea metía un salto con Enter y no mandaba nada).
                submitBehavior="submit"
                onSubmitEditing={() => enviar(input)}
                onKeyPress={(e: any) => {
                  if (Platform.OS !== 'web') return
                  const ne = e?.nativeEvent ?? {}
                  if (ne.key === 'Enter' && !ne.shiftKey && !ne.isComposing) {
                    e.preventDefault?.()
                    enviar(input)
                  }
                }}
                editable={!cargando}
              />
              <TouchableOpacity
                style={[s.sendBtn, ((!input.trim() && !imagenPendiente) || cargando) && s.sendBtnDisabled]}
                onPress={() => enviar(input)}
                disabled={(!input.trim() && !imagenPendiente) || cargando}
              >
                <Text style={s.sendIcon}>↑</Text>
              </TouchableOpacity>
            </View>
          </KeyboardAvoidingView>
          )}
        </SafeAreaView>

        {/* El mensaje para el grupo de citas, igual que en la ficha del cliente. */}
        {!!grupo && (
          <MensajeGrupoCitas
            visible
            onCerrar={() => setGrupo(null)}
            operacion={grupo.operacion}
            onCambiarOperacion={op => setGrupo(g => g ? { ...g, operacion: op } : g)}
            cliente={grupo.cliente}
            contexto={grupo.ctx}
            onGuardarCliente={async (cambios) => {
              if (!grupo.cliente?.id) return
              await supabase.from('clientes')
                .update({ ...cambios, updated_at: new Date().toISOString() })
                .eq('id', grupo.cliente.id)
            }}
            onGuardarCoordino={async (nombre) => {
              if (!grupo.citaId) return
              await supabase.from('citas_coordinacion').update({ coordino_nombre: nombre }).eq('id', grupo.citaId)
            }}
          />
        )}
      </Modal>
    </>
  )
}

const s = StyleSheet.create({
  etiquetaIA: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 },
  // ── Botón flotante ──────────────────────────────────────────
  fab: {
    position: 'absolute',
    bottom: 100,
    right: 20,
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: '#c9a84c',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 999,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 8,
    elevation: 10,
  },
  fabIcon: { fontSize: 16, color: '#0d1b2a', fontWeight: '700', lineHeight: 18 },
  fabLabel: { fontSize: 10, color: '#0d1b2a', fontWeight: '800', letterSpacing: 0.5 },

  // ── Modal ───────────────────────────────────────────────────
  modal: { flex: 1, backgroundColor: '#0d1b2a' },

  // ── Header ─────────────────────────────────────────────────
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: '#1a2d3e',
    borderBottomWidth: 1,
    borderBottomColor: '#1e3a4a',
  },
  headerLeft: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  avatarChico: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#c9a84c',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarIcon: { fontSize: 18, color: '#0d1b2a' },
  headerTitulo: { color: '#f0e6c8', fontWeight: '700', fontSize: 16 },
  headerSub: { color: '#7a9aaa', fontSize: 12 },
  headerBotones: { flexDirection: 'row', gap: 8 },
  btnIcono: {
    padding: 8,
    borderRadius: 8,
    backgroundColor: '#1e3a4a',
  },
  btnIconoTxt: { fontSize: 16, color: '#9ab0bc' },
  puntoRojo: { position: 'absolute', top: 4, right: 4, width: 9, height: 9, borderRadius: 5, backgroundColor: '#e11d48' },
  novHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 14 },
  novTitulo: { color: '#f0e6c8', fontSize: 16, fontWeight: '800' },
  novVolver: { color: '#c9a84c', fontSize: 14, fontWeight: '700' },
  novVacio: { color: '#7a9aaa', textAlign: 'center', marginTop: 30 },

  // ── Scroll ─────────────────────────────────────────────────
  scroll: { flex: 1 },
  scrollContent: { padding: 16, gap: 12, paddingBottom: 8 },

  // ── Bienvenida ─────────────────────────────────────────────
  bienvenida: { alignItems: 'center', paddingTop: 32, paddingHorizontal: 16, gap: 12 },
  bienvenidaIcon: { fontSize: 44, color: '#c9a84c' },
  bienvenidaTitulo: { color: '#f0e6c8', fontSize: 20, fontWeight: '700' },
  bienvenidaSub: { color: '#7a9aaa', fontSize: 14, textAlign: 'center', lineHeight: 21 },
  sugerencias: { width: '100%', gap: 8, marginTop: 8 },
  accionesMsg: { gap: 6, marginTop: 8 },
  chipsMsg: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 },
  chipMsg: { backgroundColor: '#c9a84c', borderRadius: 16, paddingVertical: 7, paddingHorizontal: 11 },
  chipMsgTxt: { color: '#0d1b2a', fontSize: 12.5, fontWeight: '700' },
  accionMsgBtn: { backgroundColor: '#c9a84c', borderRadius: 10, paddingVertical: 9, paddingHorizontal: 12, alignItems: 'center' },
  accionMsgBorrar: { backgroundColor: '#b3261e' },
  accionMsgWa: { backgroundColor: '#1f9d55' },
  accionMsgTxt: { color: '#0d1b2a', fontWeight: '700', fontSize: 14 },
  accionesBar: { flexGrow: 0, borderTopWidth: 1, borderTopColor: '#1e3a52' },
  accionesBarContent: { paddingHorizontal: 12, paddingVertical: 8, gap: 8 },
  accionChip: {
    backgroundColor: '#1a2d3e', borderWidth: 1, borderColor: '#2a475e',
    borderRadius: 18, paddingHorizontal: 12, paddingVertical: 7,
  },
  chip: {
    backgroundColor: '#1a2d3e',
    borderWidth: 1,
    borderColor: '#2a4a5e',
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  chipTxt: { color: '#c9a84c', fontSize: 13 },

  // ── Preview imagen ─────────────────────────────────────────
  imgPreviewBar: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    backgroundColor: '#1a2d3e',
    borderTopWidth: 1,
    borderTopColor: '#1e3a4a',
  },
  imgPreview: { width: 80, height: 80, borderRadius: 10, borderWidth: 1, borderColor: '#2a4a5e' },
  imgPreviewX: {
    position: 'absolute',
    top: 4,
    left: 84,
    backgroundColor: '#0d1b2a',
    borderRadius: 10,
    width: 20,
    height: 20,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#2a4a5e',
  },
  imgPreviewXTxt: { color: '#9ab0bc', fontSize: 10, lineHeight: 14 },

  // ── Botón cámara ────────────────────────────────────────────
  imgBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#1e3a4a',
    alignItems: 'center',
    justifyContent: 'center',
  },
  imgBtnDisabled: { opacity: 0.4 },
  imgBtnIcon: { fontSize: 18 },

  // ── Imagen en burbuja ───────────────────────────────────────
  burbujaImg: { width: '100%', height: 160, borderRadius: 8, marginBottom: 4 },

  // ── Burbujas ────────────────────────────────────────────────
  burbuja: { maxWidth: '88%', borderRadius: 14, padding: 12, gap: 4 },
  burbujaAncha: { maxWidth: '98%' },
  burbujaUser: {
    alignSelf: 'flex-end',
    backgroundColor: '#1a6470',
    borderBottomRightRadius: 4,
  },
  burbujaAI: {
    alignSelf: 'flex-start',
    backgroundColor: '#1a2d3e',
    borderBottomLeftRadius: 4,
    borderWidth: 1,
    borderColor: '#2a4a5e',
  },
  burbujaLabel: { color: '#c9a84c', fontSize: 11, fontWeight: '700' },
  burbujaTxt: { color: '#e8f0f4', fontSize: 14, lineHeight: 21 },
  burbujaError: { color: '#e07070' },

  // ── Typing ─────────────────────────────────────────────────
  typing: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  typingTxt: { color: '#7a9aaa', fontSize: 13 },

  // ── Input bar ───────────────────────────────────────────────
  inputBar: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    paddingHorizontal: 12,
    paddingVertical: 10,
    paddingBottom: Platform.OS === 'ios' ? 10 : 10,
    backgroundColor: '#1a2d3e',
    borderTopWidth: 1,
    borderTopColor: '#1e3a4a',
    gap: 8,
  },
  input: {
    flex: 1,
    backgroundColor: '#0d1b2a',
    borderWidth: 1,
    borderColor: '#2a4a5e',
    borderRadius: 20,
    paddingHorizontal: 16,
    paddingVertical: 10,
    color: '#e8f0f4',
    fontSize: 14,
    maxHeight: 100,
  },
  sendBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#c9a84c',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendBtnDisabled: { backgroundColor: '#3a5060' },
  sendIcon: { fontSize: 20, color: '#0d1b2a', fontWeight: '700', lineHeight: 22 },
})

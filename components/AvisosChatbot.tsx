// Avisos del chatbot de WhatsApp: el cliente pidió una visita, una llamada o
// hablar con una persona (tabla avisos_chatbot, la llena la edge function
// aviso-chatbot desde Make).
//
// También los clientes de Facebook Messenger e Instagram (canal 'messenger' o
// 'instagram', los dos por la edge
// notificar-lead-messenger). Messenger no da teléfono: el cliente le escribe al
// asesor por WhatsApp con un código (M-7KQ2) en el mensaje. La ventana muestra
// ese código, su último mensaje y la plática; en vez de Llamar / WhatsApp trae
// "Ya me escribió" (lo marca atendido y abre el formulario de cliente nuevo).
//
// Una sola ventana para todos los avisos pendientes (con pestañas si hay
// varios), con la ficha del cliente y los botones Llamar / WhatsApp siempre
// fijos abajo. Tocar cualquiera de los dos marca el aviso como atendido.
// Cerrarla no lo atiende: queda un botón flotante con el contador. Ese botón
// se puede esconder con su ✕; vuelve a salir solo cuando llega un aviso nuevo
// (los avisos siguen en Avisos y la ventana sigue saltando con cada uno nuevo).
//
// Salta sola al entrar, al volver a la app y en cuanto llega uno (Realtime).
// Solo al asesor dueño, y a los admins cuando no hay dueño. Admin, supervisor
// y gerente además ven los del equipo en la misma ventana, sin que les salte.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Modal, View, Text, TouchableOpacity, StyleSheet, ScrollView, Platform, AppState, Linking, Alert,
} from 'react-native'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { Ionicons } from '@expo/vector-icons'
import { router } from 'expo-router'
import { supabase } from '../lib/supabase'
import { getUsuarioActual } from '../lib/sesion'
import { useColors } from '../lib/ThemeContext'
import { normalizarTelefono } from '../lib/telefono'
import { abrirChatWhatsApp } from '../lib/whatsapp'

type Motivo = 'visita' | 'llamada' | 'asesor'

export type AvisoChatbot = {
  id: string
  canal: 'whatsapp' | 'messenger' | 'instagram' | null
  telefono: string | null
  codigo: string | null
  pagina_nombre: string | null
  mensaje: string | null
  historial: string | null
  nombre: string | null
  asesor_id: string | null
  cliente_id: string | null
  motivo: Motivo
  dia_hora_pedida: string | null
  resumen: string | null
  operacion: 'compra' | 'renta' | null
  tipo_propiedad: string | null
  zonas_actuales: string[] | null
  zonas_anteriores: string[] | null
  presupuesto_min: number | null
  presupuesto_max: number | null
  forma_pago: string | null
  recamaras: number | null
  para_cuando: string | null
  propiedades_mostradas: string[] | null
  propiedades_interes: string[] | null
  datos_faltantes: string[] | null
  estado: 'pendiente' | 'atendido'
  creado_en: string
}

const NO_LO_DIJO = 'No lo dijo'
const ROLES_EQUIPO = ['admin', 'supervisor', 'gerente']

const MOTIVO: Record<Motivo, { icono: keyof typeof Ionicons.glyphMap; txt: string; color: string; cuando: string }> = {
  visita:  { icono: 'home',          txt: 'Quiere una visita',             color: '#2e7d32', cuando: 'Día y hora para la visita' },
  llamada: { icono: 'call',          txt: 'Quiere que le llames',          color: '#1565c0', cuando: 'Cuándo quiere la llamada' },
  asesor:  { icono: 'person',        txt: 'Quiere hablar con una persona', color: '#ef6c00', cuando: 'Cuándo le queda' },
}

const PAGO: Record<string, string> = {
  contado: 'Contado', infonavit: 'Infonavit', fovissste: 'Fovissste', bancario: 'Crédito bancario', otro: 'Otro',
}

const pesos = (n: number) => `$${Math.round(n).toLocaleString('es-MX')}`

function presupuesto(a: AvisoChatbot): string {
  const { presupuesto_min: min, presupuesto_max: max } = a
  const mes = a.operacion === 'renta' ? ' al mes' : ''
  if (min && max && min !== max) return `${pesos(min)} – ${pesos(max)}${mes}`
  if (max) return `Hasta ${pesos(max)}${mes}`
  if (min) return `Desde ${pesos(min)}${mes}`
  return NO_LO_DIJO
}

const listaTxt = (l: string[] | null) => (l && l.length ? l.join(', ') : NO_LO_DIJO)
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

function haceCuanto(iso: string): string {
  const min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000))
  if (min < 1) return 'ahora'
  if (min < 60) return `hace ${min} min`
  const h = Math.round(min / 60)
  if (h < 24) return `hace ${h} h`
  return `hace ${Math.round(h / 24)} d`
}

// Messenger e Instagram funcionan igual (sin teléfono al inicio, con código);
// solo cambian el nombre, el icono y el color.
const FB = '#1877f2'
const RED = {
  messenger: { nombre: 'Messenger', icono: 'logo-facebook', color: FB, origen: 'Facebook Messenger', lugar: 'nuestra página de Facebook', fuente: 'messenger', casa: 'Facebook' },
  instagram: { nombre: 'Instagram', icono: 'logo-instagram', color: '#E1306C', origen: 'Instagram', lugar: 'nuestro Instagram', fuente: 'instagram', casa: 'Instagram' },
} as const
const esRedSocial = (a: AvisoChatbot) => a.canal === 'messenger' || a.canal === 'instagram'
const red = (a: AvisoChatbot) => RED[a.canal === 'instagram' ? 'instagram' : 'messenger']

// Abrir la ventana desde otra pantalla (p. ej. al tocar el aviso en Avisos).
const pedidosAbrir = new Set<() => void>()
export function abrirAvisosChatbot() { pedidosAbrir.forEach((fn) => fn()) }

function telBonito(tel: string | null): string {
  if (!tel) return ''
  const d = tel.slice(2)
  return d.length === 10 ? `+52 ${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}` : `+${tel}`
}

// "una casa en venta en Zibatá"
function queBusca(a: AvisoChatbot): string | null {
  const partes: string[] = []
  if (a.tipo_propiedad) {
    const t = a.tipo_propiedad.toLowerCase()
    partes.push(`${/a$/.test(t) ? 'una' : 'un'} ${t}`)
  } else if (a.operacion || a.zonas_actuales?.length) {
    partes.push('una propiedad')
  }
  if (a.operacion) partes.push(a.operacion === 'renta' ? 'en renta' : 'en venta')
  if (a.zonas_actuales?.length) partes.push(`en ${a.zonas_actuales.join(' o ')}`)
  return partes.length ? partes.join(' ') : null
}

function saludo(a: AvisoChatbot, yo: string | null): string {
  const quien = a.nombre?.trim().split(/\s+/)[0]
  const busca = queBusca(a)
  const prop = a.propiedades_interes?.length ? `, te interesó la ${a.propiedades_interes.join(' y la ')}` : ''
  const cuando = a.dia_hora_pedida ? ` (${a.dia_hora_pedida})` : ''
  const pide = a.motivo === 'visita' ? `te gustaría agendar una visita${cuando}`
    : a.motivo === 'llamada' ? `prefieres que te llame${cuando}`
    : 'te gustaría platicar con un asesor'
  const hola = `Hola${quien ? ` ${quien}` : ''}, soy ${yo ?? 'tu asesor'}, de Valera Real Estate 👋. `
  if (esRedSocial(a)) {
    return hola + `Te escribo por tu mensaje en ${red(a).lugar}${busca ? `: buscas ${busca}` : ''}${prop}. ` +
      '¿Te parece si lo platicamos por aquí?'
  }
  return hola +
    `Vi que ${busca ? `buscas ${busca}` : 'te interesa una propiedad'}${prop} y ${pide}. ¿Te parece si lo platicamos?`
}

// Tono corto en web (sin archivos). En el celular suena el push.
let ctxAudio: AudioContext | null = null
function sonar() {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return
  try {
    const AC = window.AudioContext ?? (window as any).webkitAudioContext
    if (!AC) return
    ctxAudio = ctxAudio ?? new AC()
    const ctx = ctxAudio!
    ;[0, 0.18, 0.36].forEach((t, i) => {
      const o = ctx.createOscillator()
      const g = ctx.createGain()
      o.type = 'sine'
      o.frequency.value = i === 2 ? 1046 : 784
      g.gain.setValueAtTime(0.0001, ctx.currentTime + t)
      g.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + t + 0.02)
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + t + 0.16)
      o.connect(g).connect(ctx.destination)
      o.start(ctx.currentTime + t)
      o.stop(ctx.currentTime + t + 0.17)
    })
  } catch { /* sin sonido no pasa nada: la ventana sale igual */ }
}

type Props = {
  grupo: '(prospectador)' | '(admin)'
  /** Qué tan arriba del borde va el botón flotante (para no tapar la barra de pestañas). */
  margenAbajo?: number
}

export default function AvisosChatbot({ grupo, margenAbajo = 24 }: Props) {
  const c = useColors()
  const [yo, setYo] = useState<{ id: string; nombre: string | null; equipo: boolean } | null>(null)
  const [avisos, setAvisos] = useState<AvisoChatbot[]>([])
  const [abierto, setAbierto] = useState(false)
  const [idSel, setIdSel] = useState<string | null>(null)
  const [atendiendo, setAtendiendo] = useState(false)
  const [verPlatica, setVerPlatica] = useState(false)
  // Los que ya salieron en la ventana: al volver a la app solo salta si hay uno nuevo.
  const vistosRef = useRef<Set<string>>(new Set())
  const yoRef = useRef(yo)
  yoRef.current = yo

  const esMio = useCallback((a: AvisoChatbot, u = yoRef.current) =>
    !!u && (a.asesor_id === u.id || (a.asesor_id == null && u.equipo)), [])

  const cargar = useCallback(async (saltar: boolean) => {
    const u = yoRef.current
    if (!u) return
    const { data, error } = await supabase
      .from('avisos_chatbot')
      .select('*')
      .eq('estado', 'pendiente')
      .order('creado_en', { ascending: true })
      .limit(100)
    if (error) return // sin la tabla (migración pendiente) o sin red: no se muestra nada
    const lista = (data ?? []) as AvisoChatbot[]
    setAvisos(lista)
    const nuevos = lista.filter((a) => esMio(a, u) && !vistosRef.current.has(a.id))
    if (saltar && nuevos.length) {
      nuevos.forEach((a) => vistosRef.current.add(a.id))
      setIdSel((sel) => (sel && lista.some((a) => a.id === sel) ? sel : nuevos[0].id))
      setAbierto(true)
      sonar()
    }
  }, [esMio])

  // Quién soy
  useEffect(() => {
    let vivo = true
    ;(async () => {
      const { data: { user } } = await getUsuarioActual()
      if (!user || !vivo) return
      const { data: p } = await supabase.from('profiles').select('nombre, role').eq('id', user.id).maybeSingle()
      if (!vivo) return
      setYo({ id: user.id, nombre: p?.nombre ?? null, equipo: ROLES_EQUIPO.includes(p?.role ?? '') })
    })()
    return () => { vivo = false }
  }, [])

  // Al entrar, al volver a la app y en tiempo real
  useEffect(() => {
    if (!yo) return
    cargar(true)
    const sub = AppState.addEventListener('change', (st) => { if (st === 'active') cargar(true) })
    const ch = supabase
      .channel(`avisos-chatbot-${yo.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'avisos_chatbot' }, (ev: any) => {
        // Uno nuevo hace saltar la ventana; un cambio solo refresca los datos.
        cargar(ev.eventType === 'INSERT')
      })
      .subscribe()
    return () => { sub.remove(); supabase.removeChannel(ch) }
  }, [yo, cargar])

  const mios = useMemo(() => avisos.filter((a) => esMio(a)), [avisos, esMio])
  const equipo = useMemo(() => avisos.filter((a) => !esMio(a)), [avisos, esMio])
  const enVentana = useMemo(() => [...mios, ...equipo], [mios, equipo])
  const sel = enVentana.find((a) => a.id === idSel) ?? enVentana[0] ?? null
  useEffect(() => { setVerPlatica(false) }, [sel?.id])

  // Botón flotante escondido: los avisos que había al tocar la ✕. Se guarda
  // en el dispositivo para que no regrese al abrir la app otra vez.
  const [ocultos, setOcultos] = useState<Set<string>>(new Set())
  const claveOcultos = yo ? `avisos-chatbot-flotante-oculto:${yo.id}` : null
  useEffect(() => {
    if (!claveOcultos) return
    AsyncStorage.getItem(claveOcultos)
      .then((raw) => { if (raw) setOcultos(new Set(JSON.parse(raw) as string[])) })
      .catch(() => {})
  }, [claveOcultos])
  const hayNuevoSinOcultar = enVentana.some((a) => !ocultos.has(a.id))
  const ocultarFlotante = () => {
    const ids = enVentana.map((a) => a.id)
    setOcultos(new Set(ids))
    if (claveOcultos) AsyncStorage.setItem(claveOcultos, JSON.stringify(ids)).catch(() => {})
  }

  useEffect(() => { if (abierto && !enVentana.length) setAbierto(false) }, [abierto, enVentana.length])

  const abrir = () => { setIdSel(mios[0]?.id ?? enVentana[0]?.id ?? null); setAbierto(true) }
  const abrirRef = useRef(abrir)
  abrirRef.current = abrir
  useEffect(() => {
    const fn = () => abrirRef.current()
    pedidosAbrir.add(fn)
    return () => { pedidosAbrir.delete(fn) }
  }, [])

  // Messenger: el cliente ya le escribió por WhatsApp. Se marca atendido y se
  // abre el formulario de cliente nuevo con lo que dijo el bot ya puesto.
  async function yaMeEscribio(a: AvisoChatbot) {
    if (await marcarAtendido(a, 'whatsapp')) abrirFormulario(a)
  }

  async function marcarAtendido(a: AvisoChatbot, por: 'llamada' | 'whatsapp'): Promise<boolean> {
    setAbierto(false)
    setAtendiendo(true)
    setAvisos((prev) => prev.filter((x) => x.id !== a.id))
    const { error } = await supabase.rpc('atender_aviso_chatbot', { p_id: a.id, p_por: por })
    setAtendiendo(false)
    if (error) {
      setAvisos((prev) => (prev.some((x) => x.id === a.id) ? prev : [...prev, a]))
      Alert.alert('No se pudo marcar como atendido', error.message)
      return false
    }
    return true
  }

  // Cliente nuevo de Messenger: el formulario con lo que dijo el bot ya puesto.
  function abrirFormulario(a: AvisoChatbot) {
    const notas = [
      `Cliente de ${red(a).nombre} (${a.pagina_nombre ?? red(a).casa})${a.codigo ? `, código ${a.codigo}` : ''}.`,
      a.resumen,
      a.mensaje && `Último mensaje: "${a.mensaje}"`,
    ].filter(Boolean).join('\n')
    const params: Record<string, string> = { fuente: red(a).fuente, notas }
    if (a.nombre) params.nombre = a.nombre
    if (a.telefono) params.telefono = a.telefono
    if (a.operacion) params.operacion = a.operacion === 'renta' ? 'renta' : 'venta'
    if (a.zonas_actuales?.length) params.zona = a.zonas_actuales.join(', ')
    const pres = a.presupuesto_max ?? a.presupuesto_min
    if (pres) params.presupuesto = String(pres)
    if (a.forma_pago) params.credito = a.forma_pago === 'fovissste' ? 'fovisste' : a.forma_pago
    // El formulario vive en (prospectador) y lo usan las dos vistas.
    router.push({ pathname: '/(prospectador)/cliente-form', params })
  }

  async function atender(a: AvisoChatbot, por: 'llamada' | 'whatsapp') {
    const tel = normalizarTelefono(a.telefono ?? '')
    // Se cierra antes: en iPhone no puede haber dos ventanas a la vez y el
    // selector de WhatsApp (normal o Business) es otra. Si quedan más, sigue el botón.
    setAbierto(false)
    // El enlace se abre primero (en web, después de un await el navegador lo bloquea).
    if (por === 'llamada') Linking.openURL(`tel:+${tel}`).catch(() => {})
    else abrirChatWhatsApp(`https://wa.me/${tel}?text=${encodeURIComponent(saludo(a, yo?.nombre ?? null))}`)
    // Messenger con teléfono: además se abre el formulario para darlo de alta.
    if (await marcarAtendido(a, por) && esRedSocial(a)) abrirFormulario(a)
  }

  async function verPropiedad(codigo: string) {
    const { data } = await supabase.from('propiedades').select('id').eq('codigo', codigo).maybeSingle()
    if (data?.id) {
      setAbierto(false)
      // Las dos vistas usan la ficha de (prospectador): (admin) no tiene la suya.
      router.push({ pathname: '/(prospectador)/detalle-propiedad', params: { id: data.id } })
    } else {
      Linking.openURL(`https://valeraapp.valerarealestate.com/ficha/${codigo}`).catch(() => {})
    }
  }

  function verConversacion(a: AvisoChatbot) {
    setAbierto(false)
    router.push({
      pathname: `/${grupo}/chat-cliente` as any,
      params: { telefono: normalizarTelefono(a.telefono ?? ''), nombre: a.nombre ?? '', ...(a.cliente_id ? { clienteId: a.cliente_id } : {}) },
    })
  }

  if (!yo || !enVentana.length) return null

  const contador = mios.length
  const txtFlotante = contador
    ? `${contador} ${contador === 1 ? 'cliente del chatbot te espera' : 'clientes del chatbot te esperan'}`
    : `${equipo.length} del chatbot en el equipo`

  return (
    <>
      {!abierto && hayNuevoSinOcultar && (
        <View style={[s.flotante, { bottom: margenAbajo }, !contador && s.flotanteEquipo]}>
          <TouchableOpacity style={s.flotanteAbrir} onPress={abrir} activeOpacity={0.85} accessibilityLabel={txtFlotante}>
            <Ionicons name="notifications" size={16} color="#fff" />
            <Text style={s.flotanteTxt}>{txtFlotante}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={ocultarFlotante}
            hitSlop={{ top: 10, bottom: 10, left: 6, right: 10 }}
            style={s.flotanteCerrar}
            accessibilityLabel="Esconder este botón (vuelve con un aviso nuevo)"
          >
            <Ionicons name="close" size={16} color="#fff" />
          </TouchableOpacity>
        </View>
      )}

      <Modal visible={abierto && !!sel} transparent animationType="fade" onRequestClose={() => setAbierto(false)} statusBarTranslucent>
        <View style={s.overlay}>
          {sel && (
            <View style={[s.card, { backgroundColor: c.card }]}>
              {/* Encabezado */}
              <View style={[s.header, { backgroundColor: colorDe(sel) }]}>
                <Ionicons name={esRedSocial(sel) ? red(sel).icono : 'chatbubbles'} size={18} color="#fff" />
                <Text style={s.headerTxt} numberOfLines={1}>
                  {enVentana.length > 1
                    ? `Tienes ${enVentana.length} clientes por atender`
                    : esRedSocial(sel)
                      ? (sel.telefono ? `Cliente de ${red(sel).nombre} listo para contactar` : `Un cliente de ${red(sel).nombre} te va a escribir`)
                      : 'El chatbot te pasó un cliente'}
                </Text>
                <TouchableOpacity onPress={() => setAbierto(false)} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }} accessibilityLabel="Cerrar">
                  <Ionicons name="close" size={22} color="#fff" />
                </TouchableOpacity>
              </View>

              {/* Varios avisos: pestañas, no una ventana encima de otra */}
              {enVentana.length > 1 && (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={[s.pestanas, { borderBottomColor: c.border }]} contentContainerStyle={s.pestanasIn}>
                  {enVentana.map((a, i) => {
                    const activo = a.id === sel.id
                    const primeroEquipo = i === mios.length && mios.length > 0
                    return (
                      <View key={a.id} style={s.pestanaFila}>
                        {primeroEquipo && <Text style={[s.equipoTag, { color: c.textSub }]}>Equipo:</Text>}
                        <TouchableOpacity
                          onPress={() => setIdSel(a.id)}
                          style={[s.pestana, { borderColor: activo ? colorDe(a) : c.border, backgroundColor: activo ? colorDe(a) + '22' : 'transparent' }]}
                        >
                          <Ionicons name={esRedSocial(a) ? red(a).icono : MOTIVO[a.motivo].icono} size={13} color={colorDe(a)} />
                          <Text style={[s.pestanaTxt, { color: c.text }]} numberOfLines={1}>
                            {a.nombre ?? (esRedSocial(a) ? `${red(a).nombre} ${a.codigo ?? ''}`.trim() : telBonito(a.telefono))}
                          </Text>
                        </TouchableOpacity>
                      </View>
                    )
                  })}
                </ScrollView>
              )}

              {/* Ficha: se desplaza; los botones de abajo no */}
              <ScrollView style={s.ficha} contentContainerStyle={s.fichaIn}>
                <Text style={[s.nombre, { color: c.text }]}>{sel.nombre ?? (esRedSocial(sel) ? `Cliente de ${red(sel).nombre}` : NO_LO_DIJO)}</Text>
                <Text style={[s.sub, { color: c.textSub }]}>
                  {esRedSocial(sel)
                    ? [sel.pagina_nombre ?? red(sel).origen, telBonito(sel.telefono)].filter(Boolean).join(' · ')
                    : telBonito(sel.telefono)} · {haceCuanto(sel.creado_en)}
                </Text>

                {esRedSocial(sel) ? (
                  <>
                    {sel.telefono ? (
                    <View style={[s.codigoBox, { borderColor: '#25a24488', backgroundColor: '#25a24414' }]}>
                      <Text style={[s.codigoBoxTxt, { color: c.textSub }]}>Le dio su WhatsApp al bot:</Text>
                      <Text style={[s.telGrande, { color: c.text }]} selectable>{telBonito(sel.telefono)}</Text>
                      <Text style={[s.codigoBoxTxt, { color: c.textSub }]}>Escríbele o llámale tú: ya espera tu mensaje.</Text>
                    </View>
                    ) : (
                    <View style={[s.codigoBox, { borderColor: colorDe(sel) + '88', backgroundColor: colorDe(sel) + '14' }]}>
                      <Text style={[s.codigoBoxTxt, { color: c.textSub }]}>Te va a escribir por WhatsApp con este código:</Text>
                      <Text style={[s.codigoGrande, { color: c.text }]} selectable>{sel.codigo ?? NO_LO_DIJO}</Text>
                      <Text style={[s.codigoBoxTxt, { color: c.textSub }]}>
                        Cuando te llegue un mensaje con ese código en tu WhatsApp, es este cliente.
                      </Text>
                    </View>
                    )}
                    <Seccion c={c} titulo={`Lo último que escribió en ${red(sel).nombre}`}>
                      <Text style={[s.resumen, { color: sel.mensaje ? c.text : c.textSub }, !sel.mensaje && s.noDijo]}>
                        {sel.mensaje ? `"${sel.mensaje}"` : NO_LO_DIJO}
                      </Text>
                    </Seccion>
                  </>
                ) : (
                  <>
                    <View style={[s.motivo, { backgroundColor: MOTIVO[sel.motivo].color + '1f', borderColor: MOTIVO[sel.motivo].color + '66' }]}>
                      <Ionicons name={MOTIVO[sel.motivo].icono} size={16} color={MOTIVO[sel.motivo].color} />
                      <Text style={[s.motivoTxt, { color: MOTIVO[sel.motivo].color }]}>{MOTIVO[sel.motivo].txt}</Text>
                    </View>
                    <Campo c={c} label={MOTIVO[sel.motivo].cuando} valor={sel.dia_hora_pedida} destacado />
                  </>
                )}
                {!esMio(sel) && <Text style={[s.nota, { color: c.textSub }]}>Es de otro asesor del equipo.</Text>}

                <Seccion c={c} titulo="Resumen">
                  <Text style={[s.resumen, { color: sel.resumen ? c.text : c.textSub }]}>{sel.resumen ?? NO_LO_DIJO}</Text>
                </Seccion>

                <Seccion c={c} titulo="Qué busca">
                  <Campo c={c} label="Operación" valor={sel.operacion ? (sel.operacion === 'renta' ? 'Renta' : 'Compra') : null} />
                  <Campo c={c} label="Tipo de propiedad" valor={sel.tipo_propiedad ? cap(sel.tipo_propiedad) : null} />
                  <Campo c={c} label="Zonas" valor={listaTxt(sel.zonas_actuales)} />
                  <Campo c={c} label="Zonas que dijo antes" valor={listaTxt(sel.zonas_anteriores)} />
                  <Campo c={c} label="Presupuesto" valor={presupuesto(sel)} />
                  <Campo c={c} label="Forma de pago" valor={sel.forma_pago ? (PAGO[sel.forma_pago] ?? cap(sel.forma_pago)) : null} />
                  <Campo c={c} label="Recámaras" valor={sel.recamaras != null ? String(sel.recamaras) : null} />
                  <Campo c={c} label="Para cuándo" valor={sel.para_cuando} />
                </Seccion>

                <Seccion c={c} titulo="Propiedades que le interesan">
                  <Codigos c={c} codigos={sel.propiedades_interes} onPress={verPropiedad} />
                </Seccion>
                {!esRedSocial(sel) && (
                  <Seccion c={c} titulo="Propiedades que le mostró el chatbot">
                    <Codigos c={c} codigos={sel.propiedades_mostradas} onPress={verPropiedad} />
                  </Seccion>
                )}

                <Seccion c={c} titulo="Datos que faltan">
                  {sel.datos_faltantes?.length ? (
                    sel.datos_faltantes.map((d) => <Text key={d} style={[s.falta, { color: c.text }]}>• {d}</Text>)
                  ) : (
                    <Text style={[s.falta, { color: c.textSub }]}>Ya tiene todo lo básico.</Text>
                  )}
                </Seccion>

                {esRedSocial(sel) && (
                  <Seccion c={c} titulo="Plática con el bot">
                    {sel.historial ? (
                      <Platica c={c} color={colorDe(sel)} historial={sel.historial} completa={verPlatica} onVerMas={() => setVerPlatica((v) => !v)} />
                    ) : (
                      <Text style={[s.falta, s.noDijo, { color: c.textSub }]}>{NO_LO_DIJO}</Text>
                    )}
                  </Seccion>
                )}
              </ScrollView>

              {/* Siempre visibles, aunque la ficha sea larga */}
              <View style={[s.footer, { borderTopColor: c.border }]}>
                {esRedSocial(sel) && !sel.telefono ? (
                  <View style={s.fila}>
                    <TouchableOpacity style={[s.btn, { backgroundColor: '#25a244', flex: 2 }, atendiendo && s.off]} disabled={atendiendo} onPress={() => yaMeEscribio(sel)} activeOpacity={0.85}>
                      <Ionicons name="checkmark-circle" size={18} color="#fff" />
                      <Text style={s.btnTxt}>Ya me escribió</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={[s.btnSec, { borderColor: c.border }]} onPress={() => setAbierto(false)}>
                      <Text style={[s.btnSecTxt, { color: c.textSub }]}>Todavía no</Text>
                    </TouchableOpacity>
                  </View>
                ) : (<>
                <View style={s.fila}>
                  <TouchableOpacity style={[s.btn, { backgroundColor: '#1565c0' }, atendiendo && s.off]} disabled={atendiendo} onPress={() => atender(sel, 'llamada')} activeOpacity={0.85}>
                    <Ionicons name="call" size={18} color="#fff" />
                    <Text style={s.btnTxt}>Llamar</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={[s.btn, { backgroundColor: '#25a244' }, atendiendo && s.off]} disabled={atendiendo} onPress={() => atender(sel, 'whatsapp')} activeOpacity={0.85}>
                    <Ionicons name="logo-whatsapp" size={18} color="#fff" />
                    <Text style={s.btnTxt}>WhatsApp</Text>
                  </TouchableOpacity>
                </View>
                <View style={s.fila}>
                  {!esRedSocial(sel) && (
                  <TouchableOpacity style={[s.btnSec, { borderColor: c.border }]} onPress={() => verConversacion(sel)}>
                    <Ionicons name="chatbubble-ellipses-outline" size={15} color={c.text} />
                    <Text style={[s.btnSecTxt, { color: c.text }]}>Ver conversación</Text>
                  </TouchableOpacity>
                  )}
                  <TouchableOpacity style={[s.btnSec, { borderColor: c.border }]} onPress={() => setAbierto(false)}>
                    <Text style={[s.btnSecTxt, { color: c.textSub }]}>Cerrar (queda pendiente)</Text>
                  </TouchableOpacity>
                </View>
                </>)}
              </View>
            </View>
          )}
        </View>
      </Modal>
    </>
  )
}

const colorDe = (a: AvisoChatbot) => (esRedSocial(a) ? red(a).color : MOTIVO[a.motivo].color)

type C = ReturnType<typeof useColors>

// La plática llega de Make en un solo texto, del turno más reciente al más viejo:
//   "Cliente: … / Asistente: … --- Cliente: … / Asistente: …"
// Se ordena como chat (lo más viejo arriba) con un globo por mensaje.
type Globo = { cliente: boolean; texto: string }
function leerPlatica(historial: string): Globo[] {
  const globos: Globo[] = []
  const turnos = historial.split(/\s*-{3,}\s*/).filter((t) => t.trim()).reverse()
  for (const turno of turnos) {
    const partes = turno.split(/(?:^|\s\/\s*|\n)\s*(Cliente|Usuario|Asistente|Bot)\s*:\s*/i)
    // partes = [antes, quién, texto, quién, texto, …]
    for (let i = 1; i < partes.length; i += 2) {
      const texto = partes[i + 1]?.replace(/\s*\/\s*$/, '').trim().replace(/^(\.{3}|…)\s*/, '')
      if (texto) globos.push({ cliente: /cliente|usuario/i.test(partes[i]), texto })
    }
  }
  return globos
}

const GLOBOS_CORTO = 4

function Platica({ c, color, historial, completa, onVerMas }: { c: C; color: string; historial: string; completa: boolean; onVerMas: () => void }) {
  const globos = useMemo(() => leerPlatica(historial), [historial])
  // Si no viene con el formato de siempre, se muestra el texto tal cual.
  if (!globos.length) {
    return <Text style={[s.platica, { color: c.text, borderColor: c.border }]} selectable>{historial}</Text>
  }
  const visibles = completa ? globos : globos.slice(-GLOBOS_CORTO)
  return (
    <View style={s.chat}>
      {globos.length > GLOBOS_CORTO && (
        <TouchableOpacity onPress={onVerMas}>
          <Text style={[s.verMas, { color }]}>
            {completa ? 'Ver solo lo último' : `Ver toda la plática (${globos.length} mensajes)`}
          </Text>
        </TouchableOpacity>
      )}
      {visibles.map((g, i) => (
        <View key={i} style={[s.globo, g.cliente
          ? { alignSelf: 'flex-start', backgroundColor: c.border + '55', borderTopLeftRadius: 4 }
          : { alignSelf: 'flex-end', backgroundColor: color + '22', borderTopRightRadius: 4 }]}
        >
          <Text style={[s.globoQuien, { color: g.cliente ? c.textSub : color }]}>{g.cliente ? 'Cliente' : 'Bot'}</Text>
          <Text style={[s.globoTxt, { color: c.text }]} selectable>{g.texto}</Text>
        </View>
      ))}
    </View>
  )
}

function Seccion({ c, titulo, children }: { c: C; titulo: string; children: React.ReactNode }) {
  return (
    <View style={[s.seccion, { borderTopColor: c.border }]}>
      <Text style={[s.seccionTit, { color: c.textSub }]}>{titulo.toUpperCase()}</Text>
      {children}
    </View>
  )
}

function Campo({ c, label, valor, destacado }: { c: C; label: string; valor: string | null; destacado?: boolean }) {
  const sabe = !!valor && valor !== NO_LO_DIJO
  return (
    <View style={[s.campo, destacado && s.campoDest]}>
      <Text style={[s.campoLabel, { color: c.textSub }]}>{label}</Text>
      <Text style={[s.campoValor, { color: sabe ? c.text : c.textSub }, !sabe && s.noDijo, destacado && sabe && s.campoValorDest]}>
        {sabe ? valor : NO_LO_DIJO}
      </Text>
    </View>
  )
}

function Codigos({ c, codigos, onPress }: { c: C; codigos: string[] | null; onPress: (codigo: string) => void }) {
  if (!codigos?.length) return <Text style={[s.campoValor, s.noDijo, { color: c.textSub }]}>{NO_LO_DIJO}</Text>
  return (
    <View style={s.codigos}>
      {codigos.map((cod) => (
        <TouchableOpacity key={cod} style={[s.codigo, { borderColor: '#c9a84c' }]} onPress={() => onPress(cod)} accessibilityLabel={`Ver ficha ${cod}`}>
          <Ionicons name="home-outline" size={13} color="#c9a84c" />
          <Text style={s.codigoTxt}>{cod}</Text>
          <Ionicons name="open-outline" size={12} color="#c9a84c" />
        </TouchableOpacity>
      ))}
    </View>
  )
}

const s = StyleSheet.create({
  flotante: {
    position: 'absolute', left: 16, zIndex: 50, flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: '#c62828', paddingLeft: 14, paddingRight: 6, paddingVertical: 6, borderRadius: 22, maxWidth: '80%',
    shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 8,
  },
  flotanteEquipo: { backgroundColor: '#546e7a' },
  flotanteAbrir: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4, flexShrink: 1 },
  flotanteCerrar: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.18)' },
  flotanteTxt: { color: '#fff', fontWeight: '700', fontSize: 13, flexShrink: 1 },

  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.65)', justifyContent: 'center', alignItems: 'center', padding: 14 },
  // maxHeight + ficha con flexShrink: la ficha se encoge y el pie siempre se ve.
  card: { width: '100%', maxWidth: 520, maxHeight: '94%', borderRadius: 16, overflow: 'hidden' },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 12 },
  headerTxt: { flex: 1, color: '#fff', fontWeight: '800', fontSize: 15 },

  pestanas: { flexGrow: 0, flexShrink: 0, borderBottomWidth: StyleSheet.hairlineWidth },
  pestanasIn: { gap: 8, paddingHorizontal: 12, paddingVertical: 10, alignItems: 'center' },
  pestanaFila: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  pestana: { flexDirection: 'row', alignItems: 'center', gap: 5, borderWidth: 1, borderRadius: 16, paddingHorizontal: 10, paddingVertical: 6, maxWidth: 170 },
  pestanaTxt: { fontSize: 12, fontWeight: '600', flexShrink: 1 },
  equipoTag: { fontSize: 11, fontWeight: '700' },

  ficha: { flexGrow: 0, flexShrink: 1 },
  fichaIn: { padding: 16, paddingBottom: 8 },
  nombre: { fontSize: 20, fontWeight: '800' },
  sub: { fontSize: 12, marginTop: 2 },
  motivo: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', borderWidth: 1, borderRadius: 14, paddingHorizontal: 10, paddingVertical: 5, marginTop: 10 },
  motivoTxt: { fontWeight: '800', fontSize: 13 },
  nota: { fontSize: 12, fontStyle: 'italic', marginTop: 4 },

  seccion: { borderTopWidth: StyleSheet.hairlineWidth, marginTop: 12, paddingTop: 10, gap: 6 },
  seccionTit: { fontSize: 11, fontWeight: '800', letterSpacing: 0.6 },
  resumen: { fontSize: 14, lineHeight: 20 },

  campo: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 2 },
  campoDest: { marginTop: 10 },
  campoLabel: { fontSize: 13, flexShrink: 0, maxWidth: '48%' },
  campoValor: { fontSize: 13, fontWeight: '600', flexShrink: 1, textAlign: 'right' },
  campoValorDest: { fontSize: 14, fontWeight: '800' },
  noDijo: { fontStyle: 'italic', fontWeight: '400' },

  codigos: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  codigo: { flexDirection: 'row', alignItems: 'center', gap: 5, borderWidth: 1, borderRadius: 14, paddingHorizontal: 10, paddingVertical: 5 },
  codigoTxt: { color: '#c9a84c', fontWeight: '700', fontSize: 12 },
  falta: { fontSize: 13 },

  codigoBox: { marginTop: 12, borderWidth: 1, borderRadius: 12, padding: 12, alignItems: 'center', gap: 4 },
  codigoBoxTxt: { fontSize: 12, textAlign: 'center' },
  telGrande: { fontSize: 26, fontWeight: '900', letterSpacing: 1 },
  codigoGrande: { fontSize: 30, fontWeight: '900', letterSpacing: 3 },
  platica: { fontSize: 13, lineHeight: 19, borderWidth: StyleSheet.hairlineWidth, borderRadius: 10, padding: 10 },
  verMas: { fontSize: 13, fontWeight: '700', marginBottom: 2 },
  chat: { gap: 6 },
  globo: { maxWidth: '88%', borderRadius: 12, paddingHorizontal: 10, paddingVertical: 7 },
  globoQuien: { fontSize: 11, fontWeight: '700', marginBottom: 2 },
  globoTxt: { fontSize: 13, lineHeight: 18 },

  footer: { borderTopWidth: StyleSheet.hairlineWidth, padding: 12, gap: 8 },
  fila: { flexDirection: 'row', gap: 8 },
  btn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 13, borderRadius: 12 },
  btnTxt: { color: '#fff', fontWeight: '800', fontSize: 15 },
  btnSec: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 9, borderRadius: 10, borderWidth: 1 },
  btnSecTxt: { fontSize: 12, fontWeight: '600', textAlign: 'center' },
  off: { opacity: 0.5 },
})

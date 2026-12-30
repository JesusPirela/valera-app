import { useState, useCallback, useRef, useMemo } from 'react'
import { Ionicons } from '@expo/vector-icons'
import {
  Modal,
  View,
  Text,
  StyleSheet,
  FlatList,
  ActivityIndicator,
  TouchableOpacity,
  Animated,
  RefreshControl,
  PanResponder,
  Platform,
  Dimensions,
  ScrollView,
  TextInput,
  Linking,
} from 'react-native'
import { useFocusEffect, router } from 'expo-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '../../lib/supabase'
import { useColors, useTheme } from '../../lib/ThemeContext'
import { Image } from 'expo-image'
import ConfirmarCitaModal, { type CitaPorConfirmar } from '../../components/ConfirmarCitaModal'
import SelectorFechaHora from '../../components/SelectorFechaHora'
import { categoria, esComentario, type Categoria } from '../../lib/notif-categorias'
import { thumb } from '../../lib/img'
import { abrirChatWhatsApp } from '../../lib/whatsapp'
import { linkWhatsApp, mensajeMatch, mensajeReactivar } from '../../lib/mensajes-cliente'
import { registrarContacto } from '../../lib/gamification'
import { abrirAvisosChatbot } from '../../components/AvisosChatbot'

// Lo que hace falta para pintar la tarjeta con foto y precio.
type PropInfo = { id: string; codigo: string | null; precio: number | null; operacion: string | null; titulo: string | null; foto: string | null }
type ClienteInfo = { id: string; nombre: string | null; telefono: string | null }

const COLOR_CAT: Record<Categoria, { fuerte: string; suave: string; suaveOscuro: string; etiqueta: string }> = {
  // suave = fondo de la tarjeta SIN LEER en claro; suaveOscuro, en oscuro.
  // Las novedades van en blanco: el tinte se guarda para lo que importa.
  accion:      { fuerte: '#d64545', suave: '#ffeaea', suaveOscuro: '#3a1519', etiqueta: '🔥 Requiere acción' },
  oportunidad: { fuerte: '#1a8a5a', suave: '#e3f6ec', suaveOscuro: '#10301f', etiqueta: '💡 Oportunidades' },
  novedad:     { fuerte: '#5b7183', suave: '#ffffff', suaveOscuro: '#16263a', etiqueta: '📰 Novedades' },
}

// Filtros por tipo, para encontrar rápido un tipo de aviso. Agrupan los tipos
// como los piensa el prospectador, no como se guardan. Lo que no cae en
// ningún grupo va en "Otros".
const GRUPOS_FILTRO: { id: string; label: string; tipos: string[] }[] = [
  { id: 'leads',        label: '🔥 Leads',        tipos: ['alarma_lead', 'nuevo_cliente', 'lead_caliente', 'aviso_chatbot', 'solicitud_web'] },
  { id: 'citas',        label: '📅 Citas',        tipos: ['cita', 'alarma_retro', 'apartado'] },
  { id: 'seguimientos', label: '⏰ Seguimientos', tipos: ['recordatorio'] },
  { id: 'clientes',     label: '👤 Mis clientes', tipos: ['reactivar_cliente', 'coleccion_favorito', 'coleccion_abierta', 'reel_visto', 'match_cliente'] },
  { id: 'propiedades',  label: '🏠 Propiedades',  tipos: ['nueva_propiedad', 'destacada', 'exclusiva', 'bajada_precio', 'propiedad_libre'] },
]
const GRUPO_DE_TIPO = new Map(GRUPOS_FILTRO.flatMap(g => g.tipos.map(t => [t, g.id] as const)))
const grupoDe = (tipo: string | null | undefined) => (tipo && GRUPO_DE_TIPO.get(tipo)) || 'otros'

const precioCorto = (n: number | null | undefined): string => {
  if (!n || !isFinite(n)) return ''
  if (n >= 1000000) return `$${(n / 1000000).toFixed(2).replace(/\.?0+$/, '')}M`
  if (n >= 1000) return `$${Math.round(n / 1000)}k`
  return `$${n}`
}

/** Etiqueta del botón principal según el tipo. '' = sin botón. */
function textoAccion(n: Notificacion): string {
  if (n.tipo === 'alarma_lead' || n.tipo === 'nuevo_cliente' || n.tipo === 'lead_caliente' || n.tipo === 'aviso_chatbot') return 'Atender ahora'
  if (esComentario(n.tipo)) return n.accion_url ? 'Abrir comentario' : ''
  if (n.tipo === 'alarma_retro') return 'Dar la retro'
  if (n.tipo === 'apartado') return 'Revisar apartado'
  if (n.tipo === 'coleccion_favorito') return 'Ver qué le gustó'
  if (n.tipo === 'coleccion_abierta') return 'Ver qué abrió'
  if (n.tipo === 'reel_visto') return 'Ver cliente'
  if (n.tipo === 'bajada_precio') return 'Ver propiedad'
  if (n.tipo === 'match_cliente') return n.propiedad_id ? 'Ver propiedad' : 'Ir a mis clientes'
  if (n.tipo === 'reactivar_cliente') return 'Ver propiedad'
  if (n.tipo === 'propiedad_libre') return 'Publicar ahora'
  return ''
}

const SCREEN_WIDTH = Dimensions.get('window').width
const SWIPE_THRESHOLD = -80
const ListSeparator10 = () => <View style={{ height: 10 }} />

type Notificacion = {
  id: string
  titulo: string
  mensaje: string
  leida: boolean
  created_at: string
  propiedad_id: string | null
  cliente_id: string | null
  chatbot_lead_id: string | null
  cita_id: string | null
  accion_url: string | null
  tipo: 'nueva_propiedad' | 'destacada' | 'exclusiva' | 'recordatorio' | 'lead_caliente' | 'cita' | string
}

function tiempoRelativo(fechaISO: string): string {
  const ahora = new Date()
  const fecha = new Date(fechaISO)
  const diffMs = ahora.getTime() - fecha.getTime()
  const diffMin = Math.floor(diffMs / 60000)
  const diffHrs = Math.floor(diffMin / 60)
  const diffDias = Math.floor(diffHrs / 24)

  if (diffMin < 1) return 'Hace un momento'
  if (diffMin < 60) return `Hace ${diffMin} min`
  if (diffHrs < 24) return `Hace ${diffHrs}h`
  if (diffDias === 1) return 'Ayer'
  if (diffDias < 7) return `Hace ${diffDias} días`
  return fecha.toLocaleDateString('es-MX', { day: 'numeric', month: 'short' })
}

function iconoPorTipo(tipo: string) {
  if (tipo === 'recordatorio') return '⏰'
  if (tipo === 'destacada')    return '⭐'
  if (tipo === 'exclusiva')    return '🔴'
  if (tipo === 'cofre')        return '🎁'
  if (tipo === 'cita')         return '📅'
  return '🔔'
}

// Normaliza a NFC para evitar que combinaciones de caracteres accentuados se
// rendericen como íconos de reemplazo en React Native Web
function nfc(s: string): string {
  try { return s.normalize('NFC') } catch { return s }
}

// Extrae el emoji inicial del título para mostrarlo en un Text sin fontWeight
// (evita que algunos emojis se rendericen como ?? en web con fontWeight)
function extraerEmoji(titulo: string): { emoji: string; texto: string } {
  const norm = nfc(titulo)
  // Extrae emoji inicial y elimina el ¡ de apertura (rinde como ?? en fontWeight 600)
  const match = norm.match(/^(\p{Extended_Pictographic})\s*¡?\s*(.*)/su)
  if (match) return { emoji: match[1], texto: nfc(match[2].trim()) }
  // Sin emoji: sólo eliminar ¡ inicial si lo hay
  return { emoji: '', texto: norm.replace(/^¡\s*/, '') }
}

// Los leads calientes del chatbot se muestran siempre arriba (alta prioridad),
// manteniendo el orden por fecha dentro de cada grupo (sort estable)
function ordenarPorPrioridad(items: Notificacion[]): Notificacion[] {
  return [...items].sort((a, b) => {
    const pa = a.tipo === 'lead_caliente' ? 0 : 1
    const pb = b.tipo === 'lead_caliente' ? 0 : 1
    return pa - pb
  })
}

function esNavegable(n: Notificacion): boolean {
  if (n.accion_url) return true
  if (n.cita_id) return true
  if (n.tipo === 'recordatorio' && n.cliente_id) return true
  if ((n.tipo === 'lead_caliente' || n.tipo === 'aviso_chatbot') && n.chatbot_lead_id) return true
  if (n.tipo === 'aviso_chatbot') return true // abre la ventana de avisos
  if (n.cliente_id) return true
  if (n.propiedad_id) return true
  return false
}

/**
 * ¿Este aviso habla de una cita que se puede mover?
 *
 * Se reporto asi: "la del Sr Hector me sale que es para hoy pero la tuve
 * ayer... como estoy desde mi celular no se como moverle la fecha". El aviso
 * no ofrecia nada: llevaba al perfil del cliente y ahi habia que ir a buscar
 * el boton. Ahora lo trae encima.
 *
 * Hace falta el cliente para poder abrir su ficha. Los avisos de tipo 'cita'
 * y los recordatorios que dicen "Confirmar cita con..." son los que aplican.
 */
function esDeCita(n: Notificacion): boolean {
  if (!n.cliente_id) return false
  if (n.tipo === 'cita') return true
  return n.tipo === 'recordatorio' && /cita/i.test(`${n.titulo} ${n.mensaje}`)
}

/**
 * ¿Este aviso es un seguimiento cuya fecha se puede mover?
 *
 * Los recordatorios que hablan de una cita ya tienen su propio botón, que
 * abre la ficha y mueve la CITA. Este es el otro caso: "contactar a Juan el
 * martes". Cuando ese día no se pudo, el aviso seguía apareciendo con la
 * fecha vieja y no había forma de correrlo desde el teléfono.
 */
function esDeSeguimiento(n: Notificacion): boolean {
  return n.tipo === 'recordatorio' && !!n.cliente_id && !esDeCita(n)
}

/** La marca que queda en el aviso cuando se movió. */
const MARCA_MOVIDO = '✓ Movido a '
function fechaLegible(d: Date): string {
  return d.toLocaleString('es-MX', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })
}

function hintTexto(n: Notificacion): string {
  if (!n.leida && esNavegable(n)) return 'Toca para ver →'
  if (!n.leida) return 'Toca para marcar como leída'
  if (esNavegable(n)) return 'Toca para ver →'
  return ''
}

type NotifItemProps = {
  item: Notificacion
  prop?: PropInfo
  cliente?: ClienteInfo
  onPress: (item: Notificacion) => void
  onDelete: (id: string) => void
  onMoverFecha: (item: Notificacion) => void
  onMoverSeguimiento: (item: Notificacion) => void
  onEnviarCliente: (item: Notificacion, prop: PropInfo, cliente: ClienteInfo) => void
}

function NotifItem({ item, prop, cliente, onPress, onDelete, onMoverFecha, onMoverSeguimiento, onEnviarCliente }: NotifItemProps) {
  const c = useColors()
  const { darkMode } = useTheme()
  const swipeX = useRef(new Animated.Value(0)).current
  const deleteOpacity = swipeX.interpolate({
    inputRange: [-120, -20],
    outputRange: [1, 0],
    extrapolate: 'clamp',
  })

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_, gs) =>
        Platform.OS !== 'web' && Math.abs(gs.dx) > 8 && Math.abs(gs.dy) < 15,
      onPanResponderMove: (_, gs) => {
        if (gs.dx < 0) swipeX.setValue(gs.dx)
      },
      onPanResponderRelease: (_, gs) => {
        if (gs.dx < SWIPE_THRESHOLD) {
          Animated.timing(swipeX, {
            toValue: -SCREEN_WIDTH,
            duration: 220,
            useNativeDriver: true,
          }).start(() => onDelete(item.id))
        } else {
          Animated.spring(swipeX, {
            toValue: 0,
            useNativeDriver: true,
          }).start()
        }
      },
    })
  ).current

  const cat = categoria(item.tipo)
  const col = COLOR_CAT[cat]
  const hint = hintTexto(item)
  const accion = textoAccion(item)
  const puedeEnviar = (item.tipo === 'match_cliente' || item.tipo === 'reactivar_cliente') && !!prop && !!cliente

  const { emoji: tituloEmoji, texto: tituloTexto } = extraerEmoji(item.titulo)
  const icono = tituloEmoji || iconoPorTipo(item.tipo)
  const mensajeNorm = nfc(item.mensaje)
  const fondo = !item.leida ? (darkMode ? col.suaveOscuro : col.suave) : c.card

  return (
    <View style={styles.swipeContainer}>
      {Platform.OS !== 'web' && (
        <Animated.View style={[styles.deleteBg, { opacity: deleteOpacity }]}>
          <Text style={styles.deleteBgIcon}>🗑</Text>
        </Animated.View>
      )}

      <Animated.View
        style={{ transform: [{ translateX: swipeX }] }}
        {...(Platform.OS !== 'web' ? panResponder.panHandlers : {})}
      >
        <TouchableOpacity
          style={[
            styles.card,
            { backgroundColor: fondo, borderColor: item.leida ? c.border : col.fuerte + '55', borderLeftColor: col.fuerte },
            !item.leida && styles.cardNoLeida,
          ]}
          onPress={() => onPress(item)}
          activeOpacity={0.8}
        >
          <View style={styles.cardFila}>
            {/* Con propiedad: su foto. Sin ella: el ícono en un círculo del
                color de la sección. */}
            {prop?.foto ? (
              <Image source={{ uri: thumb(prop.foto, { width: 160 }) }} style={styles.foto} contentFit="cover" />
            ) : (
              <View style={[styles.iconoCirculo, {
                // Círculo sólido con borde: en oscuro el tinte tenue se perdía.
                backgroundColor: darkMode ? col.fuerte + '40' : col.fuerte + '24',
                borderColor: col.fuerte + (darkMode ? 'cc' : '99'),
              }]}>
                <Text style={styles.icono}>{icono}</Text>
              </View>
            )}

            <View style={{ flex: 1, minWidth: 0 }}>
              <View style={styles.cardTop}>
                <Text
                  style={[styles.cardTitulo, { color: item.leida ? c.textSub : c.text }, !item.leida && styles.cardTituloNoLeido]}
                  numberOfLines={2}
                >
                  {prop?.foto && tituloEmoji ? `${tituloEmoji} ` : ''}{tituloTexto}
                </Text>
                <View style={styles.cardTopRight}>
                  {!item.leida && <View style={[styles.puntito, { backgroundColor: col.fuerte }]} />}
                  <Text style={[styles.tiempo, { color: c.textMute }]}>{tiempoRelativo(item.created_at)}</Text>
                  {Platform.OS === 'web' && (
                    <TouchableOpacity
                      style={styles.deleteBtn}
                      onPress={() => onDelete(item.id)}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    >
                      <Text style={styles.deleteBtnText}>✕</Text>
                    </TouchableOpacity>
                  )}
                </View>
              </View>

              <Text style={[styles.cardMensaje, { color: item.leida ? c.textMute : c.textSub }]} numberOfLines={4}>
                {mensajeNorm}
              </Text>

              {prop && (prop.precio || prop.codigo) ? (
                <View style={styles.chips}>
                  {prop.precio ? (
                    <View style={[styles.chip, { backgroundColor: col.fuerte + '18' }]}>
                      <Text style={[styles.chipTxt, { color: col.fuerte }]}>
                        {precioCorto(prop.precio)}{prop.operacion === 'renta' ? '/mes' : ''}
                      </Text>
                    </View>
                  ) : null}
                  {prop.codigo ? (
                    <View style={[styles.chip, { backgroundColor: c.border }]}>
                      <Text style={[styles.chipTxt, { color: c.textSub }]}>{prop.codigo}</Text>
                    </View>
                  ) : null}
                </View>
              ) : null}
            </View>
          </View>

          {/* Botones: lo que el aviso pide hacer, sin tener que adivinar. */}
          {(accion || puedeEnviar || esDeCita(item) || esDeSeguimiento(item)) && (
            <View style={styles.acciones}>
              {puedeEnviar && (
                <TouchableOpacity
                  style={[styles.btnPrincipal, { backgroundColor: '#25a244' }]}
                  onPress={() => onEnviarCliente(item, prop!, cliente!)}
                  hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                >
                  <Ionicons name="logo-whatsapp" size={14} color="#fff" />
                  <Text style={styles.btnPrincipalTxt} numberOfLines={1}>
                    Mandársela a {(cliente!.nombre ?? 'tu cliente').trim().split(/\s+/)[0]}
                  </Text>
                </TouchableOpacity>
              )}
              {accion !== '' && (
                <TouchableOpacity
                  style={[
                    puedeEnviar ? styles.btnSecundario : styles.btnPrincipal,
                    puedeEnviar ? { borderColor: col.fuerte } : { backgroundColor: col.fuerte },
                  ]}
                  onPress={() => onPress(item)}
                  hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                >
                  <Text style={puedeEnviar ? [styles.btnSecundarioTxt, { color: col.fuerte }] : styles.btnPrincipalTxt}>
                    {accion}
                  </Text>
                </TouchableOpacity>
              )}
              {/* Si el aviso habla de una cita, se puede mover la fecha desde
                  aquí mismo: una cita que ya se movió de palabra y el sistema
                  seguía avisando de la fecha vieja. */}
              {esDeCita(item) && (
                <TouchableOpacity
                  style={[styles.btnMover, darkMode && { borderColor: '#7fd8e3' }]}
                  onPress={() => onMoverFecha(item)}
                  hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                >
                  <Ionicons name="calendar-outline" size={14} color={darkMode ? '#7fd8e3' : '#1a6470'} />
                  <Text style={[styles.btnMoverTxt, darkMode && { color: '#7fd8e3' }]}>Mover fecha de la cita</Text>
                </TouchableOpacity>
              )}
              {/* Lo mismo para un seguimiento que no es una cita. */}
              {esDeSeguimiento(item) && (
                <TouchableOpacity
                  style={[styles.btnMover, darkMode && { borderColor: '#7fd8e3' }]}
                  onPress={() => onMoverSeguimiento(item)}
                  hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                >
                  <Ionicons name="calendar-outline" size={14} color={darkMode ? '#7fd8e3' : '#1a6470'} />
                  <Text style={[styles.btnMoverTxt, darkMode && { color: '#7fd8e3' }]}>Cambiar fecha del seguimiento</Text>
                </TouchableOpacity>
              )}
            </View>
          )}

          {!accion && !puedeEnviar && hint !== '' && (
            <Text style={[styles.tapHint, { color: col.fuerte }]}>{hint}</Text>
          )}
        </TouchableOpacity>
      </Animated.View>
    </View>
  )
}

export default function Notificaciones() {
  const c = useColors()
  const queryClient = useQueryClient()
  const [marcandoTodas, setMarcandoTodas] = useState(false)
  // El seguimiento cuya fecha se está cambiando, y la fecha elegida.
  const [moviendo, setMoviendo] = useState<Notificacion | null>(null)
  const [fechaNueva, setFechaNueva] = useState<Date | null>(null)
  const [guardandoFecha, setGuardandoFecha] = useState(false)
  const [eliminandoTodas, setEliminandoTodas] = useState(false)

  // React Query: la lista cacheada aparece al instante al volver; solo se
  // refresca en segundo plano si pasó >1 min. Antes recargaba desde cero en
  // cada foco. Las mutaciones actualizan el cache de forma optimista.
  const { data: notificaciones = [], isLoading: loading, refetch } = useQuery({
    queryKey: ['notificaciones'],
    queryFn: async () => {
      const { data: { session } } = await supabase.auth.getSession()
      const uid = session?.user?.id
      if (!uid) return [] as Notificacion[]
      const { data, error } = await supabase
        .from('notificaciones')
        .select('id, titulo, mensaje, leida, created_at, propiedad_id, cliente_id, chatbot_lead_id, cita_id, accion_url, tipo')
        .eq('user_id', uid)
        .order('created_at', { ascending: false })
      if (error) throw error
      return ordenarPorPrioridad(data ?? [])
    },
    staleTime: 1000 * 60,
    networkMode: 'offlineFirst',
  })

  // Citas que ya pasaron y siguen sin confirmar. Alimentan el banner y el tap
  // sobre la notificación "¿La cita se realizó?".
  const { data: citasPorConfirmar = [], refetch: refetchCitas } = useQuery({
    queryKey: ['citas-por-confirmar'],
    queryFn: async () => {
      // Banner opcional: si la RPC falla, no molestamos al usuario ni
      // reintentamos; simplemente no se muestra.
      const { data, error } = await supabase.rpc('get_citas_por_confirmar')
      if (error) return [] as CitaPorConfirmar[]
      return (data ?? []) as CitaPorConfirmar[]
    },
    staleTime: 1000 * 60,
    networkMode: 'offlineFirst',
  })

  const [citaAbierta, setCitaAbierta] = useState<CitaPorConfirmar | null>(null)
  // Filtro por tipo (null = todos).
  const [filtro, setFiltro] = useState<string | null>(null)

  // Apartado por confirmar: el admin toca el aviso y contesta Sí o No.
  const { data: esAdmin = false } = useQuery({
    queryKey: ['notif-es-admin'],
    staleTime: Infinity,
    queryFn: async () => {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) return false
      const { data } = await supabase.from('profiles').select('role').eq('id', session.user.id).maybeSingle()
      return data?.role === 'admin'
    },
  })
  const [apartado, setApartado] = useState<{ notif: Notificacion; cliente: string } | null>(null)
  const [rechazando, setRechazando] = useState(false)
  const [motivo, setMotivo] = useState('')
  const [resolviendo, setResolviendo] = useState(false)
  async function resolverApartado(aprobar: boolean) {
    if (!apartado?.notif.cliente_id) return
    setResolviendo(true)
    const { error } = await supabase.rpc('resolver_apartado', {
      p_cliente: apartado.notif.cliente_id, p_aprobar: aprobar, p_motivo: aprobar ? null : motivo.trim() || null,
    })
    setResolviendo(false)
    if (error) {
      const m = 'No se pudo guardar: ' + error.message
      Platform.OS === 'web' ? window.alert(m) : alert(m)
      return
    }
    setApartado(null); setRechazando(false); setMotivo('')
    queryClient.invalidateQueries({ queryKey: ['notificaciones'] })
    queryClient.invalidateQueries({ queryKey: ['clientes'] })
  }
  // Abiertas al entrar (lo pidió el usuario); se pueden plegar con su encabezado.
  const [verNovedades, setVerNovedades] = useState(true)

  // Foto, precio y código de las propiedades de los avisos visibles (acción,
  // oportunidades y, si están abiertas, las novedades), en dos consultas.
  const idsProp = useMemo(() => {
    const visibles = notificaciones.filter(n => categoria(n.tipo) !== 'novedad' || verNovedades).slice(0, 120)
    return [...new Set(visibles.map(n => n.propiedad_id).filter(Boolean) as string[])].sort()
  }, [notificaciones, verNovedades])
  const { data: props = {} } = useQuery({
    queryKey: ['notif-props', idsProp],
    enabled: idsProp.length > 0,
    staleTime: 1000 * 60 * 5,
    queryFn: async () => {
      const [{ data: ps }, { data: fotos }] = await Promise.all([
        supabase.from('propiedades').select('id, codigo, precio, operacion, titulo').in('id', idsProp),
        supabase.from('propiedad_imagenes').select('propiedad_id, url, thumb_url, orden').in('propiedad_id', idsProp).order('orden', { nullsFirst: false }),
      ])
      const primera = new Map<string, string>()
      for (const f of (fotos ?? []) as any[]) if (!primera.has(f.propiedad_id)) primera.set(f.propiedad_id, f.thumb_url ?? f.url)
      const out: Record<string, PropInfo> = {}
      for (const p of (ps ?? []) as any[]) out[p.id] = { ...p, precio: p.precio != null ? Number(p.precio) : null, foto: primera.get(p.id) ?? null }
      return out
    },
  })

  // El cliente de las alertas "le queda a tu cliente" (para mandársela).
  const idsCliente = useMemo(() => [...new Set(notificaciones
    .filter(n => (n.tipo === 'match_cliente' || n.tipo === 'reactivar_cliente') && n.cliente_id).map(n => n.cliente_id as string))].sort(), [notificaciones])
  const { data: clientes = {} } = useQuery({
    queryKey: ['notif-clientes', idsCliente],
    enabled: idsCliente.length > 0,
    staleTime: 1000 * 60 * 5,
    queryFn: async () => {
      const { data } = await supabase.from('clientes').select('id, nombre, telefono').in('id', idsCliente)
      return Object.fromEntries(((data ?? []) as ClienteInfo[]).map(c => [c.id, c])) as Record<string, ClienteInfo>
    },
  })

  function enviarACliente(item: Notificacion, prop: PropInfo, cliente: ClienteInfo) {
    if (!item.leida) marcarLeida(item.id)
    // Reactivación: otro saludo (hace tiempo que no se le escribe) y cuenta
    // como contacto, que es lo que lo saca de "dormido".
    const reactivar = item.tipo === 'reactivar_cliente'
    const msg = (reactivar ? mensajeReactivar : mensajeMatch)(cliente.nombre, prop)
    if (reactivar) {
      supabase.auth.getSession().then(({ data: { session } }) => {
        if (session?.user?.id) registrarContacto(session.user.id, cliente.id, 'whatsapp').catch(() => {})
      })
    }
    abrirChatWhatsApp(linkWhatsApp(cliente.telefono, msg))
  }


  // Secciones. Dentro de cada una: sin leer primero, luego por fecha.
  // Cuántos avisos hay de cada grupo (y sin leer), para pintar solo los
  // filtros que tienen algo.
  const conteoGrupos = useMemo(() => {
    const m: Record<string, { total: number; sinLeer: number }> = {}
    for (const n of notificaciones) {
      const g = (m[grupoDe(n.tipo)] ??= { total: 0, sinLeer: 0 })
      g.total++; if (!n.leida) g.sinLeer++
    }
    return m
  }, [notificaciones])
  const filtrosVisibles = [...GRUPOS_FILTRO, { id: 'otros', label: '🔔 Otros', tipos: [] }].filter(g => conteoGrupos[g.id]?.total)
  // Si el filtro elegido se quedó sin avisos (se borraron), vuelve a Todos.
  const filtroEf = filtro && conteoGrupos[filtro]?.total ? filtro : null

  const secciones = useMemo(() => {
    const g: Record<Categoria, Notificacion[]> = { accion: [], oportunidad: [], novedad: [] }
    for (const n of notificaciones) if (!filtroEf || grupoDe(n.tipo) === filtroEf) g[categoria(n.tipo)].push(n)
    for (const k of Object.keys(g) as Categoria[]) g[k].sort((a, b) =>
      Number(a.leida) - Number(b.leida) || b.created_at.localeCompare(a.created_at))
    return g
  }, [notificaciones, filtroEf])
  const pendientesAccion = secciones.accion.filter(n => !n.leida).length
  const nuevasOport = secciones.oportunidad.filter(n => !n.leida).length

  type Fila = { k: 'h'; cat: Categoria; total: number; sinLeer: number } | { k: 'n'; n: Notificacion }
  const filas = useMemo(() => {
    const out: Fila[] = []
    for (const cat of ['accion', 'oportunidad', 'novedad'] as Categoria[]) {
      const lista = secciones[cat]
      if (!lista.length) continue
      out.push({ k: 'h', cat, total: lista.length, sinLeer: lista.filter(n => !n.leida).length })
      if (cat === 'novedad' && !verNovedades) continue
      for (const n of lista) out.push({ k: 'n', n })
    }
    return out
  }, [secciones, verNovedades])

  // Jalar para actualizar
  const [refreshing, setRefreshing] = useState(false)
  const onPull = useCallback(async () => {
    setRefreshing(true)
    try { await Promise.all([refetch(), refetchCitas()]) } catch {} finally { setRefreshing(false) }
  }, [refetch, refetchCitas])

  useFocusEffect(useCallback(() => {
    const st = queryClient.getQueryState(['notificaciones'])
    if (!st?.dataUpdatedAt || Date.now() - st.dataUpdatedAt > 1000 * 60) {
      queryClient.invalidateQueries({ queryKey: ['notificaciones'] })
    }
  }, [queryClient]))

  const setNotis = (updater: (prev: Notificacion[]) => Notificacion[]) =>
    queryClient.setQueryData<Notificacion[]>(['notificaciones'], (old) => updater(old ?? []))

  async function marcarLeida(id: string) {
    const { error } = await supabase
      .from('notificaciones')
      .update({ leida: true })
      .eq('id', id)

    if (!error) setNotis((prev) => prev.map((n) => (n.id === id ? { ...n, leida: true } : n)))
  }

  // "Marcar leídas" NO toca lo que requiere acción: eso solo se quita
  // atendiéndolo (tocarlo lleva a atenderlo). Si se pudiera barrer con un
  // botón, volveríamos al 0% de leads leídos.
  async function marcarTodasLeidas() {
    const ids = notificaciones.filter((n) => !n.leida && categoria(n.tipo) !== 'accion').map(n => n.id)
    if (ids.length === 0) return

    setMarcandoTodas(true)
    let ok = true
    for (let i = 0; i < ids.length; i += 200) {
      const { error } = await supabase.from('notificaciones').update({ leida: true }).in('id', ids.slice(i, i + 200))
      if (error) { ok = false; break }
    }
    if (ok) {
      const set = new Set(ids)
      setNotis((prev) => prev.map((n) => (set.has(n.id) ? { ...n, leida: true } : n)))
    }
    setMarcandoTodas(false)
  }

  async function eliminarNotificacion(id: string) {
    setNotis((prev) => prev.filter((n) => n.id !== id))
    await supabase.from('notificaciones').delete().eq('id', id)
  }

  async function eliminarTodasLeidas() {
    const leidas = notificaciones.filter((n) => n.leida)
    if (leidas.length === 0) return
    setEliminandoTodas(true)
    const { data: { session } } = await supabase.auth.getSession()
    const uid = session?.user?.id
    if (!uid) { setEliminandoTodas(false); return }
    const { error } = await supabase
      .from('notificaciones')
      .delete()
      .eq('user_id', uid)
      .eq('leida', true)
    if (!error) setNotis((prev) => prev.filter((n) => !n.leida))
    setEliminandoTodas(false)
  }

  /**
   * Abre la ficha del cliente con el cambio de fecha ya desplegado.
   *
   * No se resuelve aqui cual cita mover: la ficha ya sabe cual es la que sigue
   * viva de ese cliente, y duplicar esa logica haria que un dia las dos
   * pantallas no coincidieran.
   */
  /**
   * Mueve la fecha de un seguimiento desde su aviso.
   *
   * Se mueve el RECORDATORIO, no el aviso: el aviso es solo el papelito que
   * salió de él. Al cambiarlo, el disparador de la base corrige también el
   * próximo contacto del cliente, que es lo que ordena el CRM.
   *
   * Qué recordatorio: el pendiente de ese cliente más cercano al momento en
   * que se emitió el aviso. De 88 clientes con pendientes, 76 tienen uno
   * solo, así que casi siempre no hay nada que elegir.
   */
  async function guardarNuevaFecha(nueva: Date) {
    const item = moviendo
    if (!item?.cliente_id) return
    setGuardandoFecha(true)
    try {
      const { data: { user } } = await supabase.auth.getUser()
      const { data: pendientes } = await supabase
        .from('recordatorios')
        .select('id, fecha_hora')
        .eq('cliente_id', item.cliente_id)
        .eq('completado', false)
      const emitido = new Date(item.created_at).getTime()
      const elegido = (pendientes ?? []).slice().sort((a: any, b: any) =>
        Math.abs(new Date(a.fecha_hora).getTime() - emitido) -
        Math.abs(new Date(b.fecha_hora).getTime() - emitido))[0]

      if (elegido) {
        // Los avisos se vuelven a emitir para la fecha nueva: si no se
        // reinician, el recordatorio se mueve y nunca vuelve a sonar.
        const { error } = await supabase.from('recordatorios').update({
          fecha_hora: nueva.toISOString(),
          notificado: false, notificado_24h: false, notificado_2h: false,
        }).eq('id', elegido.id)
        if (error) throw error
      } else {
        // Ya no quedaba ninguno vivo (se completó o se borró). Se crea uno
        // nuevo en vez de no hacer nada: lo que el usuario pidió es que ese
        // cliente se vuelva a ver en la fecha que eligió.
        const { error } = await supabase.from('recordatorios').insert({
          cliente_id: item.cliente_id,
          user_id: user?.id ?? null,
          titulo: item.titulo?.replace(/^.*?:\s*/, '') || 'Seguimiento',
          fecha_hora: nueva.toISOString(),
        })
        if (error) throw error
      }

      // Y el aviso queda marcado, para que se vea que ya se atendió y a qué
      // fecha se fue. Sin esto el aviso se queda idéntico y al rato alguien
      // lo vuelve a mover.
      // Si ya se había movido antes, se reemplaza la marca anterior en vez de
      // ir apilando una debajo de otra.
      const sinMarca = String(item.mensaje ?? '').split(MARCA_MOVIDO)[0].trimEnd()
      const mensajeNuevo = `${sinMarca}\n\n${MARCA_MOVIDO}${fechaLegible(nueva)}`
      await supabase.from('notificaciones')
        .update({ mensaje: mensajeNuevo, leida: true })
        .eq('id', item.id)

      queryClient.setQueryData(['notificaciones'], (prev: any) =>
        (prev ?? []).map((n: Notificacion) =>
          n.id === item.id ? { ...n, mensaje: mensajeNuevo, leida: true } : n))
      setMoviendo(null)
      setFechaNueva(null)
    } catch (e: any) {
      const m = 'No se pudo cambiar la fecha: ' + (e?.message ?? '')
      Platform.OS === 'web' ? window.alert(m) : alert(m)
    } finally {
      setGuardandoFecha(false)
    }
  }

  function moverFecha(item: Notificacion) {
    if (!item.cliente_id) return
    if (!item.leida) marcarLeida(item.id)
    router.push(`/(prospectador)/detalle-cliente?id=${item.cliente_id}&reagendar=1` as any)
  }

  async function handlePress(item: Notificacion) {
    if (!item.leida) marcarLeida(item.id)

    // Si la notificación apunta a una cita que sigue sin confirmar, abrimos el
    // modal de confirmación en vez de navegar. Si ya se confirmó (o es el aviso
    // de "cita en 2 horas"), cae al comportamiento normal de abajo.
    if (item.cita_id) {
      const pendiente = citasPorConfirmar.find(c => c.id === item.cita_id)
      if (pendiente) { setCitaAbierta(pendiente); return }
    }

    // Ruta directa (ej. colección) tiene prioridad sobre cliente/propiedad.
    if (esComentario(item.tipo)) {
      if (item.accion_url) Linking.openURL(item.accion_url).catch(() => {})
      return
    }
    if (item.accion_url) { router.push(item.accion_url as any); return }

    // Admin + apartado que sigue pendiente: Sí / No aquí mismo. Si ya se
    // resolvió (o es un aviso viejo), abre la ficha como siempre.
    if (item.tipo === 'apartado' && esAdmin && item.cliente_id) {
      const { data: cl } = await supabase.from('clientes')
        .select('nombre, apartado_pendiente_at').eq('id', item.cliente_id).maybeSingle()
      if (cl?.apartado_pendiente_at) {
        setRechazando(false); setMotivo('')
        setApartado({ notif: item, cliente: cl.nombre ?? 'el cliente' })
        return
      }
    }

    if (item.tipo === 'recordatorio' && item.cliente_id) {
      router.push(`/(prospectador)/detalle-cliente?id=${item.cliente_id}`)
    } else if (item.tipo === 'aviso_chatbot' && !item.chatbot_lead_id) {
      // Cliente de Messenger (no tiene chat en la app): abre la ventana con su ficha.
      abrirAvisosChatbot()
    } else if ((item.tipo === 'lead_caliente' || item.tipo === 'aviso_chatbot') && item.chatbot_lead_id) {
      const { data: lead } = await supabase
        .from('chatbot_leads')
        .select('telefono, nombre')
        .eq('id', item.chatbot_lead_id)
        .maybeSingle()

      if (lead?.telefono) {
        router.push(`/(prospectador)/chat-cliente?telefono=${lead.telefono}&nombre=${encodeURIComponent(lead.nombre ?? '')}`)
      } else if (item.cliente_id) {
        router.push(`/(prospectador)/detalle-cliente?id=${item.cliente_id}`)
      }
    } else if (item.cliente_id) {
      router.push(`/(prospectador)/detalle-cliente?id=${item.cliente_id}`)
    } else if (item.propiedad_id) {
      router.push(`/(prospectador)/detalle-propiedad?id=${item.propiedad_id}`)
    }
  }

  const hayNoLeidas = notificaciones.some((n) => !n.leida && categoria(n.tipo) !== 'accion')

  return (
    <View style={[styles.container, { backgroundColor: c.bg }]}>
      {/* El banner "Tienes N citas por confirmar" ya no va aquí: Valeria lo
          pregunta al abrir el chat (lib/valeria-confirmar.ts). */}
      {false && citasPorConfirmar.length > 0 && (
        <TouchableOpacity
          style={styles.citasBanner}
          onPress={() => setCitaAbierta(citasPorConfirmar[0])}
          activeOpacity={0.85}
        >
          <Text style={styles.citasBannerIcono}>📅</Text>
          <View style={{ flex: 1 }}>
            <Text style={styles.citasBannerTitulo}>
              {citasPorConfirmar.length === 1
                ? 'Tienes 1 cita por confirmar'
                : `Tienes ${citasPorConfirmar.length} citas por confirmar`}
            </Text>
            <Text style={styles.citasBannerSub}>Toca para decirnos qué pasó →</Text>
          </View>
        </TouchableOpacity>
      )}

      <ConfirmarCitaModal
        cita={citaAbierta}
        onClose={() => setCitaAbierta(null)}
        onConfirmado={() => {
          setCitaAbierta(null)
          refetchCitas()
          queryClient.invalidateQueries({ queryKey: ['notificaciones'] })
          queryClient.invalidateQueries({ queryKey: ['ranking'] })
        }}
      />

      {/* Encabezado: lo primero que se ve es si hay algo que atender. */}
      {!loading && notificaciones.length > 0 && (
        <View style={[styles.hero, { backgroundColor: pendientesAccion > 0 ? '#d64545' : nuevasOport > 0 ? '#1a8a5a' : '#1a6470' }]}>
          <Text style={styles.heroIcono}>{pendientesAccion > 0 ? '🔥' : nuevasOport > 0 ? '💡' : '✅'}</Text>
          <View style={{ flex: 1 }}>
            <Text style={styles.heroTitulo}>
              {pendientesAccion > 0
                ? `Tienes ${pendientesAccion} ${pendientesAccion === 1 ? 'pendiente' : 'pendientes'} por atender`
                : nuevasOport > 0
                  ? `${nuevasOport} ${nuevasOport === 1 ? 'oportunidad nueva' : 'oportunidades nuevas'}`
                  : 'Estás al día'}
            </Text>
            <Text style={styles.heroSub}>
              {pendientesAccion > 0
                ? 'No se quitan con "Marcar leídas": se quitan atendiéndolos.'
                : nuevasOport > 0
                  ? 'Propiedades que les quedan a tus clientes y cambios de precio.'
                  : 'No tienes nada pendiente. ¡Bien!'}
            </Text>
          </View>
        </View>
      )}

      {(hayNoLeidas || notificaciones.some((n) => n.leida)) && (
        <View style={styles.accionesRow}>
          {hayNoLeidas && (
            <TouchableOpacity
              style={styles.marcarTodasBtn}
              onPress={marcarTodasLeidas}
              disabled={marcandoTodas}
            >
              <Text style={styles.marcarTodasText}>
                {marcandoTodas ? 'Marcando...' : 'Marcar leídas'}
              </Text>
            </TouchableOpacity>
          )}
          {notificaciones.some((n) => n.leida) && (
            <TouchableOpacity
              style={styles.eliminarLeidasBtn}
              onPress={eliminarTodasLeidas}
              disabled={eliminandoTodas}
            >
              <Text style={styles.eliminarLeidasText}>
                {eliminandoTodas ? 'Borrando...' : '🗑 Borrar leídas'}
              </Text>
            </TouchableOpacity>
          )}
        </View>
      )}

      {filtrosVisibles.length > 1 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.filtrosRow} contentContainerStyle={styles.filtrosInner}>
          {[{ id: null as string | null, label: 'Todos' }, ...filtrosVisibles].map(g => {
            const activo = filtroEf === g.id
            const sinLeer = g.id ? conteoGrupos[g.id]?.sinLeer ?? 0 : 0
            return (
              <TouchableOpacity key={g.id ?? 'todos'} onPress={() => setFiltro(g.id)} activeOpacity={0.8}
                style={[styles.filtroChip, { borderColor: activo ? '#1a6470' : c.border, backgroundColor: activo ? '#1a6470' : c.card }]}>
                <Text style={[styles.filtroTxt, { color: activo ? '#fff' : c.text }]}>{g.label}</Text>
                {sinLeer > 0 && (
                  <View style={[styles.filtroBadge, { backgroundColor: activo ? '#fff' : '#d64545' }]}>
                    <Text style={[styles.filtroBadgeTxt, { color: activo ? '#1a6470' : '#fff' }]}>{sinLeer > 99 ? '99+' : sinLeer}</Text>
                  </View>
                )}
              </TouchableOpacity>
            )
          })}
        </ScrollView>
      )}

      {loading ? (
        <ActivityIndicator size="large" color="#1a6470" style={{ marginTop: 40 }} />
      ) : notificaciones.length === 0 ? (
        <View style={styles.emptyContainer}>
          <Text style={styles.emptyTitle}>Sin notificaciones</Text>
          <Text style={styles.emptySubtitle}>
            Aquí aparecerán avisos de nuevas propiedades y tus recordatorios de seguimiento.
          </Text>
        </View>
      ) : (
        <FlatList
          data={filas}
          keyExtractor={(f) => (f.k === 'h' ? `h-${f.cat}` : f.n.id)}
          contentContainerStyle={{ paddingBottom: 24 }}
          removeClippedSubviews
          maxToRenderPerBatch={10}
          windowSize={7}
          initialNumToRender={15}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onPull} tintColor="#1a6470" colors={['#1a6470']} />}
          renderItem={({ item: f }) => f.k === 'h' ? (
            <TouchableOpacity
              disabled={f.cat !== 'novedad'}
              onPress={() => setVerNovedades(v => !v)}
              style={styles.seccion}
              activeOpacity={0.7}
            >
              <Text style={[styles.seccionTxt, { color: COLOR_CAT[f.cat].fuerte }]}>{COLOR_CAT[f.cat].etiqueta}</Text>
              {f.sinLeer > 0 && (
                <View style={[styles.seccionBadge, { backgroundColor: COLOR_CAT[f.cat].fuerte }]}>
                  <Text style={styles.seccionBadgeTxt}>{f.sinLeer > 99 ? '99+' : f.sinLeer}</Text>
                </View>
              )}
              <View style={{ flex: 1 }} />
              {f.cat === 'novedad' && (
                <Text style={[styles.seccionVer, { color: c.textSub }]}>
                  {verNovedades ? 'Ocultar' : `Ver ${f.total}`} {verNovedades ? '▲' : '▼'}
                </Text>
              )}
            </TouchableOpacity>
          ) : (
            <NotifItem
              item={f.n}
              prop={f.n.propiedad_id ? props[f.n.propiedad_id] : undefined}
              cliente={f.n.cliente_id ? clientes[f.n.cliente_id] : undefined}
              onPress={handlePress}
              onDelete={eliminarNotificacion}
              onMoverFecha={moverFecha}
              onMoverSeguimiento={(n) => { setMoviendo(n); setFechaNueva(null) }}
              onEnviarCliente={enviarACliente}
            />
          )}
          ItemSeparatorComponent={ListSeparator10}
        />
      )}

      {/* Cambiar la fecha de un seguimiento, con el mismo calendario que la
          ficha del cliente. */}
      <Modal visible={!!moviendo} transparent animationType="fade" onRequestClose={() => setMoviendo(null)}>
        <View style={styles.movOverlay}>
          <View style={styles.movModal}>
            <Text style={styles.movTitulo}>Cambiar fecha del seguimiento</Text>
            <Text style={styles.movSub} numberOfLines={2}>{moviendo?.titulo}</Text>
            <SelectorFechaHora
              label="Nueva fecha y hora"
              value={fechaNueva}
              onChange={setFechaNueva}
            />
            <View style={styles.movAcciones}>
              <TouchableOpacity style={styles.movCancelar} onPress={() => setMoviendo(null)}>
                <Text style={styles.movCancelarTxt}>Cancelar</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.movGuardar, (!fechaNueva || guardandoFecha) && { opacity: 0.5 }]
                }
                disabled={!fechaNueva || guardandoFecha}
                onPress={() => fechaNueva && guardarNuevaFecha(fechaNueva)}
              >
                {guardandoFecha
                  ? <ActivityIndicator size="small" color="#fff" />
                  : <Text style={styles.movGuardarTxt}>Cambiar fecha</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Confirmar un apartado (solo admin). */}
      <Modal visible={!!apartado} transparent animationType="fade" onRequestClose={() => setApartado(null)}>
        <View style={styles.movOverlay}>
          <View style={styles.movModal}>
            <Text style={styles.movTitulo}>¿Se confirma el apartado?</Text>
            <Text style={styles.movSub}>{apartado?.notif.mensaje?.split('\n')[0]}</Text>
            {rechazando ? (
              <>
                <Text style={styles.aparLbl}>¿Por qué no? (opcional, se lo enviamos al prospectador)</Text>
                <TextInput value={motivo} onChangeText={setMotivo} placeholder="Ej. todavía no deja el apartado" placeholderTextColor="#99a"
                  style={styles.aparInput} multiline maxLength={200} />
                <View style={styles.movAcciones}>
                  <TouchableOpacity style={styles.movCancelar} onPress={() => setRechazando(false)} disabled={resolviendo}>
                    <Text style={styles.movCancelarTxt}>Atrás</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={[styles.movGuardar, { backgroundColor: '#d64545' }, resolviendo && { opacity: 0.5 }]}
                    onPress={() => resolverApartado(false)} disabled={resolviendo}>
                    {resolviendo ? <ActivityIndicator size="small" color="#fff" /> : <Text style={styles.movGuardarTxt}>No confirmar</Text>}
                  </TouchableOpacity>
                </View>
              </>
            ) : (
              <View style={styles.movAcciones}>
                <TouchableOpacity style={styles.movCancelar} onPress={() => setApartado(null)} disabled={resolviendo}>
                  <Text style={styles.movCancelarTxt}>Después</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[styles.movGuardar, { backgroundColor: '#d64545', minWidth: 80 }]} onPress={() => setRechazando(true)} disabled={resolviendo}>
                  <Text style={styles.movGuardarTxt}>No</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[styles.movGuardar, { backgroundColor: '#1a8a5a', minWidth: 80 }, resolviendo && { opacity: 0.5 }]}
                  onPress={() => resolverApartado(true)} disabled={resolviendo}>
                  {resolviendo ? <ActivityIndicator size="small" color="#fff" /> : <Text style={styles.movGuardarTxt}>Sí, apartó</Text>}
                </TouchableOpacity>
              </View>
            )}
            {apartado && (
              <TouchableOpacity onPress={() => { const id = apartado.notif.cliente_id; setApartado(null); router.push(`/(prospectador)/detalle-cliente?id=${id}` as any) }}>
                <Text style={styles.aparVer}>Ver ficha de {apartado.cliente} ›</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
      </Modal>
    </View>
  )
}

const styles = StyleSheet.create({
  filtrosRow: { flexGrow: 0, flexShrink: 0, minHeight: 46, marginBottom: 8 },
  filtrosInner: { gap: 8, paddingRight: 8, paddingVertical: 4, alignItems: 'center' },
  filtroChip: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderRadius: 18, paddingHorizontal: 12, paddingVertical: 7 },
  filtroTxt: { fontSize: 13, fontWeight: '700' },
  filtroBadge: { minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 5, alignItems: 'center', justifyContent: 'center' },
  filtroBadgeTxt: { fontSize: 10.5, fontWeight: '900' },
  aparLbl: { fontSize: 12.5, color: '#556', fontWeight: '700', marginBottom: 6 },
  aparInput: { borderWidth: 1, borderColor: '#d5dde3', borderRadius: 10, padding: 10, minHeight: 60, fontSize: 14, color: '#1a2a33', marginBottom: 12, textAlignVertical: 'top' },
  aparVer: { textAlign: 'center', color: '#1a6470', fontWeight: '700', fontSize: 13, marginTop: 14 },
  container: { flex: 1, padding: 16, backgroundColor: '#f5f5f5' },
  movOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', alignItems: 'center', padding: 20 },
  movModal: { backgroundColor: '#fff', borderRadius: 18, padding: 20, width: '100%', maxWidth: 420 },
  movTitulo: { fontSize: 15.5, fontWeight: '800', color: '#1a6470', marginBottom: 4 },
  movSub: { fontSize: 12.5, color: '#667', marginBottom: 14 },
  movAcciones: { flexDirection: 'row', gap: 9, justifyContent: 'flex-end' },
  movCancelar: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: 9, backgroundColor: '#f0f0f0' },
  movCancelarTxt: { color: '#555', fontWeight: '700', fontSize: 13 },
  movGuardar: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 9, backgroundColor: '#1a6470', minWidth: 128, alignItems: 'center' },
  movGuardarTxt: { color: '#fff', fontWeight: '800', fontSize: 13 },
  citasBanner: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    backgroundColor: '#1a6470', borderRadius: 12,
    padding: 14, marginHorizontal: 12, marginTop: 10, marginBottom: 4,
  },
  citasBannerIcono:  { fontSize: 24 },
  citasBannerTitulo: { color: '#fff', fontSize: 14.5, fontWeight: '800' },
  citasBannerSub:    { color: 'rgba(255,255,255,0.85)', fontSize: 12, marginTop: 2 },
  accionesRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: 8,
    marginBottom: 12,
  },
  marcarTodasBtn: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#1a6470',
  },
  marcarTodasText: { fontSize: 13, color: '#1a6470', fontWeight: '600' },
  eliminarLeidasBtn: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#e53935',
  },
  eliminarLeidasText: { fontSize: 13, color: '#e53935', fontWeight: '600' },
  emptyContainer: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 },
  emptyTitle: { fontSize: 18, fontWeight: '700', color: '#1a6470', marginBottom: 8, textAlign: 'center' },
  emptySubtitle: { fontSize: 14, color: '#999', textAlign: 'center', lineHeight: 20 },

  swipeContainer: {
    position: 'relative',
  },
  deleteBg: {
    position: 'absolute',
    right: 0,
    top: 0,
    bottom: 0,
    width: 80,
    backgroundColor: '#e53935',
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deleteBgIcon: { fontSize: 22 },

  card: {
    backgroundColor: '#fff',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderLeftWidth: 5,
    borderColor: '#eee',
    // Sombra: la tarjeta se despega del fondo en claro y en oscuro.
    ...Platform.select({
      web: { boxShadow: '0 2px 8px rgba(15,23,42,0.10)' } as any,
      default: { elevation: 2, shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 6, shadowOffset: { width: 0, height: 2 } },
    }),
  },
  cardFila: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  foto: { width: 64, height: 64, borderRadius: 10, backgroundColor: '#e5e7eb' },
  iconoCirculo: { width: 48, height: 48, borderRadius: 24, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  chips: { flexDirection: 'row', gap: 6, marginTop: 7, flexWrap: 'wrap' },
  chip: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  chipTxt: { fontSize: 12, fontWeight: '800' },
  acciones: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  btnPrincipal: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingHorizontal: 13, paddingVertical: 8, borderRadius: 9, maxWidth: '100%',
  },
  btnPrincipalTxt: { color: '#fff', fontWeight: '800', fontSize: 12.5 },
  btnSecundario: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 9, borderWidth: 1.5 },
  btnSecundarioTxt: { fontWeight: '800', fontSize: 12.5 },
  hero: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    borderRadius: 14, padding: 14, marginBottom: 12,
  },
  heroIcono: { fontSize: 28 },
  heroTitulo: { color: '#fff', fontSize: 16, fontWeight: '900' },
  heroSub: { color: 'rgba(255,255,255,0.88)', fontSize: 12.5, marginTop: 2 },
  seccion: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 8, paddingBottom: 2 },
  seccionTxt: { fontSize: 13.5, fontWeight: '900', letterSpacing: 0.2 },
  seccionBadge: { minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center' },
  seccionBadgeTxt: { color: '#fff', fontSize: 11, fontWeight: '900' },
  seccionVer: { fontSize: 12.5, fontWeight: '700' },
  // Sin fondo propio: el color lo pone la sección (claro u oscuro). Un fondo
  // fijo aquí dejaba las tarjetas casi blancas en modo oscuro.
  cardNoLeida: {
    borderWidth: 1.5,
  },
  cardNavegable: {
    borderRightWidth: 3,
  },
  cardTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 5,
  },
  cardTituloCont: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    gap: 6,
  },
  cardTopRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  icono: { fontSize: 22, flexShrink: 0 },
  puntito: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#1a6470',
    flexShrink: 0,
  },
  cardTitulo: { fontSize: 14, fontWeight: '600', color: '#555', flex: 1 },
  // Solo más grueso: el color lo pone el tema (un verde fijo no se leía en oscuro).
  cardTituloNoLeido: { fontWeight: '800' },
  tiempo: { fontSize: 11, color: '#aaa' },
  deleteBtn: {
    padding: 2,
  },
  deleteBtnText: { fontSize: 13, color: '#bbb', fontWeight: '700' },
  cardMensaje: { fontSize: 14, color: '#888', lineHeight: 20 },
  cardMensajeNoLeido: { color: '#333' },
  btnMover: {
    flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start',
    marginTop: 9, borderWidth: 1.5, borderColor: '#1a6470', borderRadius: 9,
    paddingHorizontal: 11, paddingVertical: 7,
  },
  btnMoverTxt: { fontSize: 12.5, fontWeight: '800', color: '#1a6470' },
  tapHint: { fontSize: 11, color: '#7a9ee8', marginTop: 6 },

  // Recordatorio — naranja/ámbar
  cardRecordatorio: {
    borderColor: '#e67e22',
    borderWidth: 1.5,
    backgroundColor: '#fffaf5',
  },
  cardRecordatorioNoLeida: {
    backgroundColor: '#fff3e0',
    borderColor: '#e67e22',
  },
  puntitoRecordatorio: { backgroundColor: '#e67e22' },
  cardTituloRecordatorio: { color: '#b94d00' },
  tapHintRecordatorio: { color: '#e67e22' },

  // Destacada — amarillo
  cardDestacada: {
    borderColor: '#f5c518',
    borderWidth: 2,
    backgroundColor: '#fffdf0',
  },
  cardDestacadaNoLeida: {
    backgroundColor: '#fff8d6',
    borderColor: '#f5c518',
  },
  puntitoDestacada: { backgroundColor: '#c8960c' },
  cardTituloDestacada: { color: '#7a5500' },
  tapHintDestacada: { color: '#c8960c' },

  // Exclusiva — rojo
  cardExclusiva: {
    borderColor: '#c0392b',
    borderWidth: 2,
    backgroundColor: '#fff5f5',
  },
  cardExclusivaNoLeida: {
    backgroundColor: '#fde8e8',
    borderColor: '#c0392b',
  },
  puntitoExclusiva: { backgroundColor: '#c0392b' },
  cardTituloExclusiva: { color: '#c0392b' },
  tapHintExclusiva: { color: '#c0392b' },

  // Cofre — dorado
  cardCofre: {
    borderColor: '#c9a84c',
    borderWidth: 1.5,
    backgroundColor: '#fffbf0',
  },
  cardCofreNoLeida: {
    backgroundColor: '#fff8dc',
    borderColor: '#c9a84c',
  },
  puntitoCofre:    { backgroundColor: '#c9a84c' },
  cardTituloCofre: { color: '#7a5200' },
  tapHintCofre:    { color: '#c9a84c' },
})

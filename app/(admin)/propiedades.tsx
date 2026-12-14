import { useState, useCallback, useRef, useEffect, useMemo } from 'react'
import {
  View,
  Text,
  TouchableOpacity,
  Pressable,
  Animated,
  StyleSheet,
  FlatList,
  TextInput,
  ActivityIndicator,
  Alert,
  Platform,
  ScrollView,
  Modal,
  useWindowDimensions,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { router, useFocusEffect } from 'expo-router'
import * as Clipboard from 'expo-clipboard'
import { supabase } from '../../lib/supabase'
import { useColors } from '../../lib/ThemeContext'
import { ThumbImage } from '../../components/ThumbImage'
import { normalizar, parsearPrecioBusqueda } from '../../lib/texto'
import { useSupervisorBlock } from '../../hooks/useSupervisorBlock'
import { useScrollHorizontalConRueda } from '../../hooks/useScrollHorizontalConRueda'
import { EstadoPropiedad, esCerrada, esBorrador, etiquetaEstado, colorEstado } from '../../lib/estado-propiedad'
import { puedeVerPublicaciones } from '../../lib/permisos'
import { olvidarPropiedad, refrescarPropiedades } from '../../lib/queryClient'

type Propiedad = {
  id: string
  codigo: string
  titulo: string
  precio: number | null
  direccion: string
  operacion: string | null
  tipo: string | null
  estado: string | null
  destacada: boolean
  destacada_mensaje: string | null
  destacada_hasta: string | null
  directa: boolean
  es_constructora: boolean | null
  nombre_constructora: string | null
  recamaras: number | null
  banos: number | null
  medios_banos: number | null
  m2: number | null
  m2_terreno: number | null
  estacionamientos: number | null
  inmobiliaria_id: string | null
  es_inventario: boolean | null
  inmobiliarias: { nombre: string; logo_url: string | null; exclusiva: boolean } | null
  asesores: { nombre: string; inmobiliaria: string | null } | null
  propiedad_imagenes: { url: string; thumb_url: string | null; orden: number }[]
}

function contactoLabel(p: { asesores?: { nombre: string; inmobiliaria: string | null } | null; inmobiliarias?: { nombre: string } | null }): string | null {
  const asesor = p.asesores?.nombre?.trim() || null
  const empresa = p.inmobiliarias?.nombre?.trim() || p.asesores?.inmobiliaria?.trim() || null
  if (asesor && empresa) return `${asesor} — ${empresa}`
  return asesor ?? empresa ?? null
}

type FiltroOperacion = 'venta' | 'renta' | null
type FiltroEstado = EstadoPropiedad | null
type FiltroTipo = 'casa' | 'departamento' | 'local' | 'terreno' | null
type OrdenPrecio = 'asc' | 'desc' | null
type OrdenPublicaciones = 'desc' | 'asc' | null

// Íconos rellenos (filled) + color propio por item: el glifo blanco lee nítido
// sobre el tile de color y el color distinto de cada uno sirve de guía visual
// (patrón tipo Ajustes de iOS/macOS). Paleta curada y armónica, no arcoíris.
const NAV_ITEMS = [
  // Inicio — visión general
  { label: 'Panel', desc: 'KPIs, embudo y actividad', ion: 'analytics', color: '#0D9488', route: '/(admin)/cockpit', grupo: 'Inicio' },
  { label: 'Actividad', desc: 'Bitácora de actividad', ion: 'pulse', color: '#7C3AED', route: '/(admin)/actividad', grupo: 'Inicio' },
  { label: 'Monitoreo', desc: 'Errores y salud', ion: 'medkit', color: '#DC2626', route: '/(admin)/monitoreo', grupo: 'Inicio' },
  { label: 'Historial IA', desc: 'Qué le preguntan a Valera IA', ion: 'chatbubbles', color: '#9333EA', route: '/(admin)/historial-ia', grupo: 'Inicio' },

  // Inventario — propiedades y desarrollos
  { label: 'Nueva', desc: 'Publicar propiedad', ion: 'add-circle', color: '#16A34A', route: '/(admin)/nueva-propiedad', grupo: 'Inventario' },
  { label: 'Constructoras QRO', desc: 'Desarrollos locales', ion: 'business', color: '#2563EB', route: '/(admin)/constructoras?scope=queretaro', grupo: 'Inventario' },
  { label: 'Constructoras Nal.', desc: 'Desarrollos del país', ion: 'earth', color: '#0EA5E9', route: '/(admin)/constructoras?scope=nacional', grupo: 'Inventario' },
  { label: 'Proyectos', desc: 'Desarrollos y proyectos', ion: 'briefcase', color: '#CA8A04', route: '/(admin)/proyectos', grupo: 'Inventario' },
  { label: 'Tabla precios', desc: 'Precios por zona', ion: 'pricetags', color: '#0D9488', route: '/(admin)/inventario-tabla', grupo: 'Inventario' },
  { label: 'Publicaciones', desc: 'Veces publicada c/u', ion: 'bar-chart', color: '#4F46E5', route: '/(admin)/estadisticas-propiedades', grupo: 'Inventario' },
  { label: 'Repetidas', desc: 'Propiedades metidas dos veces', ion: 'copy', color: '#B91C1C', route: '/(admin)/duplicados', grupo: 'Inventario' },
  { label: 'Colores ficha', desc: 'Personaliza fichas', ion: 'color-palette', color: '#DB2777', route: '/(admin)/colores-ficha', grupo: 'Inventario' },

  // Ventas — CRM, citas y cierres
  { label: 'CRM', desc: 'Clientes y pipeline', ion: 'people', color: '#EA580C', route: '/(admin)/crm', grupo: 'Ventas' },
  { label: 'Citas', desc: 'Coordinación de citas', ion: 'calendar', color: '#2563EB', route: '/(admin)/coordinacion-citas', grupo: 'Ventas' },
  { label: 'Citas asesores', desc: 'Tablero de citas por asesor', ion: 'people', color: '#9333EA', route: '/(prospectador)/citas-asesores', grupo: 'Ventas' },
  { label: 'Citas de venta', desc: 'Registro y retro', ion: 'document-text', color: '#0D9488', route: '/(admin)/citas-venta', grupo: 'Ventas' },
  { label: 'Accountability', desc: 'En qué quedó cada cita', ion: 'clipboard', color: '#B45309', route: '/(admin)/accountability-citas', grupo: 'Ventas' },
  { label: 'Cierres', desc: 'Ventas y rentas cerradas', ion: 'ribbon', color: '#16A34A', route: '/(admin)/cierres', grupo: 'Ventas' },
  { label: 'Calendario', desc: 'Tu agenda y citas', ion: 'calendar-number', color: '#7C3AED', route: '/(admin)/calendario', grupo: 'Ventas' },
  { label: 'Leads campañas', desc: 'Leads de Facebook Ads', ion: 'funnel', color: '#0284C7', route: '/(admin)/leads-campanias', grupo: 'Ventas' },
  { label: 'Pool Leads', desc: 'Leads sin dueño', ion: 'flame', color: '#DC2626', route: '/(admin)/leads-pool', grupo: 'Ventas' },
  { label: 'Donaciones', desc: 'Clientes donados', ion: 'heart', color: '#DB2777', route: '/(admin)/donaciones', grupo: 'Ventas' },

  // Equipo — personas y comunicación
  { label: 'Usuarios', desc: 'Cuentas del equipo', ion: 'person-add', color: '#2563EB', route: '/(admin)/prospectadores', grupo: 'Equipo' },
  { label: 'Colaboradores', desc: 'Portales y fuentes externas', ion: 'people-circle', color: '#9333EA', route: '/(admin)/colaboradores', grupo: 'Equipo' },
  { label: 'Inmobiliarias', desc: 'Empresas asociadas a propiedades', ion: 'business', color: '#7C3AED', route: '/(admin)/inmobiliarias', grupo: 'Equipo' },
  { label: 'Asesores externos', desc: 'Apoyo por zona (nombre y tel.)', ion: 'id-card', color: '#0D9488', route: '/(admin)/asesores-externos', grupo: 'Equipo' },
  { label: 'Bloques', desc: 'Grupos de prospectadores', ion: 'apps', color: '#6366F1', route: '/(admin)/bloques', grupo: 'Equipo' },
  { label: '1 a 1', desc: 'Entrevistas del equipo', ion: 'headset', color: '#7C3AED', route: '/(admin)/uno-a-uno', grupo: 'Equipo' },
  { label: 'Anuncios', desc: 'Avisos al equipo', ion: 'megaphone', color: '#E11D48', route: '/(admin)/anuncios', grupo: 'Equipo' },
  { label: 'Agenda', desc: 'Directorio de contactos', ion: 'reader', color: '#0891B2', route: '/(admin)/agenda', grupo: 'Equipo' },

  // Crecimiento — gamificación y contenido
  { label: 'Universidad', desc: 'Cursos y certificados', ion: 'school', color: '#CA8A04', route: '/(admin)/university', grupo: 'Crecimiento' },
  { label: 'Reels', desc: 'Videos cortos de University', ion: 'film', color: '#B45309', route: '/(prospectador)/reels?desde=admin', grupo: 'Crecimiento' },
  { label: 'Misiones', desc: 'Retos y recompensas', ion: 'flag', color: '#DB2777', route: '/(admin)/misiones', grupo: 'Crecimiento' },
  { label: 'Ranking', desc: 'Tabla de posiciones', ion: 'trophy', color: '#F59E0B', route: '/(prospectador)/ranking', grupo: 'Crecimiento' },
  { label: 'Cofres', desc: 'Gestión de premios', ion: 'gift', color: '#9333EA', route: '/(admin)/gestion-cofres', grupo: 'Crecimiento' },
  { label: 'Tienda', desc: 'Compras y recompensas', ion: 'cart', color: '#16A34A', route: '/(admin)/tienda-compras', grupo: 'Crecimiento' },
  { label: 'Videos', desc: 'Material de marketing', ion: 'videocam', color: '#E11D48', route: '/(admin)/videos-marketing', grupo: 'Crecimiento' },

  // Gestión — solicitudes externas al sistema (sitio web público, etc.)
  { label: 'Solicitudes web', desc: 'Contactos y candidatos del sitio', ion: 'globe', color: '#0D9488', route: '/(admin)/solicitudes-web', grupo: 'Gestión' },

  // Sistema
  { label: 'Cuenta', desc: 'Ver como rol / salir', ion: 'settings', color: '#64748B', route: '/(admin)/cuenta', grupo: 'Sistema' },
] as const

const NAV_GRUPOS = ['Inicio', 'Inventario', 'Ventas', 'Equipo', 'Crecimiento', 'Gestión', 'Sistema']

// Tarjeta de navegación con micro-animaciones (como en apps profesionales):
// elevación al pasar el mouse (web) y ligero "scale" al presionar. Todas se
// muestran visibles desde el primer frame (sin animación de entrada que las
// oculte). Driver nativo, fluido en web y móvil.
function NavCard({ item, width, badge }: {
  item: typeof NAV_ITEMS[number]; width: number; badge: number
}) {
  const c = useColors()
  const press = useRef(new Animated.Value(0)).current   // 0 reposo · 1 presionado
  const hover = useRef(new Animated.Value(0)).current   // 0 fuera · 1 hover (web)

  const anim = (v: Animated.Value, to: number) =>
    Animated.spring(v, { toValue: to, useNativeDriver: true, speed: 28, bounciness: 5 }).start()

  const scale = Animated.multiply(
    press.interpolate({ inputRange: [0, 1], outputRange: [1, 0.96] }),
    hover.interpolate({ inputRange: [0, 1], outputRange: [1, 1.02] }),
  )
  const translateY = hover.interpolate({ inputRange: [0, 1], outputRange: [0, -3] })

  return (
    <Animated.View style={{ width, transform: [{ translateY }, { scale }] }}>
      <Pressable
        onPress={() => router.push(item.route as any)}
        onPressIn={() => anim(press, 1)}
        onPressOut={() => anim(press, 0)}
        onHoverIn={() => anim(hover, 1)}
        onHoverOut={() => anim(hover, 0)}
        style={[styles.navCard, { backgroundColor: c.card, borderColor: c.border }]}
      >
        <View style={[styles.navIconTile, { backgroundColor: item.color, shadowColor: item.color }]}>
          <Ionicons name={item.ion as any} size={20} color="#fff" />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[styles.navLabel, { color: c.text }]} numberOfLines={1}>{item.label}</Text>
          <Text style={[styles.navDesc, { color: c.textMute }]} numberOfLines={1}>{(item as any).desc}</Text>
        </View>
        {badge > 0 && (
          <View style={styles.navBadge}>
            <Text style={styles.navBadgeText}>{badge > 99 ? '99+' : badge}</Text>
          </View>
        )}
      </Pressable>
    </Animated.View>
  )
}

// En web, las filas de chips horizontales no se pueden arrastrar con el mouse
// (sin scrollbar visible) y la rueda del mouse solo hace scroll vertical. Este
// hook traduce el scroll vertical de la rueda en scroll horizontal de la fila.
// Se usa un listener nativo (no el prop onWheel de React) con passive:false,
// porque React adjunta "wheel" como passive por defecto y ahí preventDefault()
// no funciona — por eso el scroll seguía "filtrando" hacia la página completa.
function FiltroChip({ label, active, onPress, textSubColor }: { label: string; active: boolean; onPress: () => void; textSubColor: string }) {
  return (
    <TouchableOpacity style={[styles.chip, active && styles.chipActive]} onPress={onPress}>
      <Text style={[styles.chipText, { color: textSubColor }, active && styles.chipTextActive]}>{label}</Text>
    </TouchableOpacity>
  )
}

export default function AdminPropiedades() {
  useSupervisorBlock()
  const c = useColors()
  const scrollOperacionRef = useScrollHorizontalConRueda()
  const scrollEstadoRef = useScrollHorizontalConRueda()
  const scrollTipoRef = useScrollHorizontalConRueda()
  const scrollPrecioRef = useScrollHorizontalConRueda()
  const scrollPublicacionesRef = useScrollHorizontalConRueda()
  const scrollContactoRef = useScrollHorizontalConRueda()
  const [propiedades, setPropiedades] = useState<Propiedad[]>([])
  const [empresaMatrizMap, setEmpresaMatrizMap] = useState<Map<string, string>>(new Map())
  const [busqueda, setBusqueda] = useState('')
  const [loading, setLoading] = useState(true)
  const yaCargoRef = useRef(false)
  const [mostrarFiltros, setMostrarFiltros] = useState(false)
  // Todas las secciones del menú arrancan abiertas (el usuario puede plegarlas).
  const [gruposAbiertos, setGruposAbiertos] = useState<Set<string>>(() => new Set(NAV_GRUPOS))

  function toggleGrupo(grupo: string) {
    setGruposAbiertos((prev) => {
      const next = new Set(prev)
      if (next.has(grupo)) next.delete(grupo); else next.add(grupo)
      return next
    })
  }

  const [filtroOperacion, setFiltroOperacion] = useState<FiltroOperacion>(null)
  const [filtroEstado, setFiltroEstado] = useState<FiltroEstado>(null)
  const [filtroTipo, setFiltroTipo] = useState<FiltroTipo>(null)
  const [ordenPrecio, setOrdenPrecio] = useState<OrdenPrecio>(null)
  const [ordenPublicaciones, setOrdenPublicaciones] = useState<OrdenPublicaciones>(null)
  const [filtroDirecta, setFiltroDirecta] = useState(false)
  // Calificación de la ficha (0-100, ver calificacion_propiedades en la base).
  // Solo la reciben admin y supervisor.
  const [calificaciones, setCalificaciones] = useState<Record<string, { c: number; faltan: string[] }>>({})
  const [filtroCalif, setFiltroCalif] = useState<'baja' | 'media' | 'alta' | null>(null)
  const [ordenArreglar, setOrdenArreglar] = useState(false)
  const [generandoLinkDirectas, setGenerandoLinkDirectas] = useState(false)
  const [generandoLinkInvitacion, setGenerandoLinkInvitacion] = useState(false)
  const [publicacionesMap, setPublicacionesMap] = useState<Record<string, number>>({})
  const [comprasPendientes, setComprasPendientes] = useState(0)
  const [campanasPendientes, setCampanasPendientes] = useState(0)
  const [solicitudesPendientes, setSolicitudesPendientes] = useState(0)
  const [busquedaContacto, setBusquedaContacto] = useState('')

  const [modalVisible, setModalVisible] = useState(false)
  const [propSeleccionada, setPropSeleccionada] = useState<Propiedad | null>(null)
  const [mensajeDestacado, setMensajeDestacado] = useState('')
  const [diasDestacado, setDiasDestacado] = useState<7 | 15 | 30 | 60 | null>(null)
  const [guardandoDestacado, setGuardandoDestacado] = useState(false)

  const [role, setRole] = useState<string | null>(null)
  const esSupervisor = role === 'supervisor'
  const esAdmin = role === 'admin'

  // Modo selección múltiple
  const [modoSeleccion, setModoSeleccion] = useState(false)
  const [seleccionados, setSeleccionados] = useState<Set<string>>(new Set())
  const [aplicandoMasivo, setAplicandoMasivo] = useState(false)
  const [modalEstadoMasivo, setModalEstadoMasivo] = useState(false)

  // Web: renderizado incremental para no montar 1000+ tarjetas/imágenes de golpe
  const PAGE_WEB = 24
  const [visibleCount, setVisibleCount] = useState(PAGE_WEB)

  async function cargarPropiedades() {
    if (yaCargoRef.current === false) setLoading(true)
    // Paginar: PostgREST corta en 1000 filas/petición. Sin esto, las
    // propiedades más viejas (códigos VR bajos) no se cargan ni se pueden buscar.
    const PAGE = 1000
    let todas: any[] = []
    let huboError = false
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await supabase
        .from('propiedades')
        .select('id, codigo, titulo, precio, direccion, operacion, tipo, estado, destacada, destacada_mensaje, destacada_hasta, directa, es_constructora, nombre_constructora, recamaras, banos, medios_banos, m2, m2_terreno, estacionamientos, inmobiliaria_id, es_inventario, inmobiliarias(nombre, logo_url, exclusiva, es_aliada), asesores(nombre, inmobiliaria), propiedad_imagenes(url, thumb_url, orden)')
        .order('created_at', { ascending: false })
        .order('orden', { referencedTable: 'propiedad_imagenes', ascending: true })
        .limit(1, { referencedTable: 'propiedad_imagenes' })
        .range(from, from + PAGE - 1)
      if (error) { huboError = true; break }
      todas = todas.concat(data ?? [])
      if (!data || data.length < PAGE) break
    }
    if (huboError) Alert.alert('Error', 'No se pudieron cargar las propiedades.')
    else {
      const normalizadas = todas
        .map((p: any) => ({
          ...p,
          inmobiliarias: Array.isArray(p.inmobiliarias) ? p.inmobiliarias[0] ?? null : p.inmobiliarias,
          asesores: Array.isArray(p.asesores) ? p.asesores[0] ?? null : p.asesores,
        }))
        // TEMPORAL mientras se prueban las cuentas aliadas: sus propiedades no
        // deben salir en el catálogo que ve el equipo de Valera. Quitar este
        // filter() cuando el catálogo compartido esté listo para activarse.
        .filter((p: any) => !p.inmobiliarias?.es_aliada)
      setPropiedades(normalizadas)
      yaCargoRef.current = true
    }
    setLoading(false)

    // Cargar empresa_matriz para el badge en los cards
    supabase.from('constructoras').select('nombre, empresa_matriz')
      .then(({ data }) => {
        const m = new Map<string, string>()
        for (const row of data ?? []) if (row.nombre && row.empresa_matriz) m.set(row.nombre, row.empresa_matriz)
        setEmpresaMatrizMap(m)
      })
  }

  async function cargarRolEInmobiliarias() {
    const { data: { session } } = await supabase.auth.getSession()
    const uid = session?.user?.id ?? null
    // El rol se resuelve ANTES que el resto: el conteo de publicaciones sale de
    // una función que exige admin o supervisor, y esta pantalla también la abren
    // gerencia y supervisión parcial. Pedirlo sin mirar el rol devolvía "Access
    // denied" en silencio. No se amplía el permiso: solo se pide a quien puede.
    const perfilRes = uid
      ? await supabase.from('profiles').select('role').eq('id', uid).maybeSingle()
      : { data: null }
    const rolActual = (perfilRes as any).data?.role ?? null

    const [conteoRes, pendRes, campRes, solWebRes, candRecRes] = await Promise.all([
      puedeVerPublicaciones(rolActual) ? supabase.rpc('get_publicaciones_conteo') : Promise.resolve({ data: null }),
      supabase.rpc('get_compras_pendientes_count'),
      supabase.from('campanias').select('id, asignado_a, leads_campania(count)'),
      supabase.from('solicitudes_sitio_web').select('id', { count: 'exact', head: true }).eq('estado', 'nuevo'),
      supabase.from('candidatos_reclutamiento').select('id', { count: 'exact', head: true }).eq('estado', 'nuevo'),
    ])
    setRole(rolActual)
    if (rolActual === 'admin' || rolActual === 'supervisor') {
      // En bloques de 1000: la base no entrega más por consulta y hay ~3,000
      // propiedades. Sin esto, dos tercios se quedaban sin calificación.
      ;(async () => {
        const todas: { id: string; calificacion: number; faltan: string[] | null }[] = []
        for (let desde = 0; desde < 20000; desde += 1000) {
          const { data, error } = await supabase.rpc('calificacion_propiedades').range(desde, desde + 999)
          if (error || !data) break
          todas.push(...(data as typeof todas))
          if ((data as unknown[]).length < 1000) break
        }
        setCalificaciones(Object.fromEntries(todas.map(r => [r.id, { c: r.calificacion, faltan: r.faltan ?? [] }])))
      })()
    }
    const conteo = (conteoRes as any).data
    if (conteo) {
      setPublicacionesMap(Object.fromEntries(
        (conteo as { propiedad_id: string; total: number }[]).map((r) => [r.propiedad_id, r.total])
      ))
    }
    setComprasPendientes(typeof (pendRes as any).data === 'number' ? (pendRes as any).data : 0)
    // Campañas sin asignar y con leads = "pendientes de repartir" → badge.
    const campanias = (campRes as any).data ?? []
    setCampanasPendientes(campanias.filter((c: any) => !c.asignado_a && (c.leads_campania?.[0]?.count ?? 0) > 0).length)
    // Solicitudes del sitio web + candidatos de reclutamiento sin atender aún.
    setSolicitudesPendientes((solWebRes.count ?? 0) + (candRecRes.count ?? 0))
  }

  useFocusEffect(useCallback(() => { cargarPropiedades(); cargarRolEInmobiliarias() }, []))

  const navItems = esSupervisor
    ? NAV_ITEMS.filter((item) => ![
        '/(admin)/citas-venta',
        '/(admin)/accountability-citas',
        '/(admin)/cierres',
        '/(admin)/anuncios',
        '/(admin)/uno-a-uno',
        '/(admin)/calendario',
        '/(admin)/nueva-propiedad',
        '/(admin)/university',
        '/(admin)/tienda-compras',
        '/(admin)/misiones',
        '/(admin)/gestion-cofres',
        '/(admin)/prospectadores',
        '/(admin)/bloques',
        '/(admin)/colores-ficha',
        '/(admin)/cuenta',
      ].includes(item.route))
    : NAV_ITEMS

  const filtrosActivos = [filtroOperacion, filtroEstado, filtroTipo, ordenPrecio, ordenPublicaciones, busquedaContacto, filtroDirecta || null, filtroCalif, ordenArreglar || null].filter(Boolean).length

  const inventarioCount = propiedades.filter((p) => p.es_inventario).length
  const { propiedadesFiltradas, propiedadesParaSugerenciasContacto } = useMemo(() => {
  let propiedadesFiltradas = propiedades.filter((p) => !p.es_inventario)
  if (busqueda.trim()) {
    // Suma precio y texto en vez de elegir uno (ver la nota en la pantalla del
    // prospectador): un monto sin comas daba 0 resultados.
    const matchPrecio = parsearPrecioBusqueda(busqueda)
    const q = normalizar(busqueda.trim())
    const qDigits = q.replace(/\D/g, '')
    propiedadesFiltradas = propiedadesFiltradas.filter((p) => {
      if (matchPrecio && matchPrecio(p.precio)) return true
      const cod = normalizar(p.codigo)
      const codMatch = cod.includes(q) || (qDigits !== '' && cod.replace(/\D/g, '').includes(qDigits))
      return codMatch ||
        normalizar(p.direccion).includes(q) ||
        normalizar(p.titulo).includes(q) ||
        // Por desarrollo/constructora: escribir "balkan" trae sus modelos.
        normalizar(p.nombre_constructora).includes(q)
    })
  }
  if (filtroOperacion) propiedadesFiltradas = propiedadesFiltradas.filter((p) => p.operacion === filtroOperacion)
  if (filtroEstado) propiedadesFiltradas = propiedadesFiltradas.filter((p) => p.estado === filtroEstado)
  if (filtroTipo) propiedadesFiltradas = propiedadesFiltradas.filter((p) => p.tipo === filtroTipo)
  // Base para las sugerencias de "Contacto responsable": antes de aplicar el
  // propio filtro de contacto, pero después de los demás filtros activos. Así
  // un chip sugerido siempre tiene al menos 1 resultado al hacer clic — antes
  // se construían desde TODAS las propiedades sin filtrar, así que un chip
  // podía no tener ninguna coincidencia dentro de lo que ya estaba filtrado.
  const propiedadesParaSugerenciasContacto = propiedadesFiltradas
  if (busquedaContacto.trim()) {
    const qc = normalizar(busquedaContacto.trim())
    propiedadesFiltradas = propiedadesFiltradas.filter((p) => {
      const label = contactoLabel(p)
      return label ? normalizar(label).includes(qc) : false
    })
  }
  if (ordenPrecio) {
    propiedadesFiltradas = [...propiedadesFiltradas].sort((a, b) =>
      ordenPrecio === 'asc'
        ? (a.precio ?? Infinity) - (b.precio ?? Infinity)
        : (b.precio ?? -Infinity) - (a.precio ?? -Infinity)
    )
  }
  if (ordenPublicaciones) {
    propiedadesFiltradas = [...propiedadesFiltradas].sort((a, b) => {
      const pa = publicacionesMap[a.id] ?? 0
      const pb = publicacionesMap[b.id] ?? 0
      return ordenPublicaciones === 'desc' ? pb - pa : pa - pb
    })
  }
  if (filtroDirecta) {
    propiedadesFiltradas = propiedadesFiltradas.filter(p => p.directa === true)
  }
  if (filtroCalif) {
    propiedadesFiltradas = propiedadesFiltradas.filter(p => {
      const c = calificaciones[p.id]?.c
      if (c == null) return false
      return filtroCalif === 'baja' ? c < 50 : filtroCalif === 'media' ? c >= 50 && c < 80 : c >= 80
    })
  }
  // "Arreglar primero": la peor calificada arriba y, a igual calificación, la
  // que más se publica (una ficha mala que circula mucho es la que más daña).
  if (ordenArreglar) {
    propiedadesFiltradas = [...propiedadesFiltradas].sort((a, b) =>
      (calificaciones[a.id]?.c ?? 101) - (calificaciones[b.id]?.c ?? 101) ||
      (publicacionesMap[b.id] ?? 0) - (publicacionesMap[a.id] ?? 0))
  }

  // Destacadas siempre al tope (dentro de lo que queda tras filtros y sort)
  const ahora = Date.now()
  const estaDestacada = (p: Propiedad) =>
    p.destacada && (!p.destacada_hasta || new Date(p.destacada_hasta).getTime() > ahora)
  propiedadesFiltradas = [...propiedadesFiltradas].sort((a, b) => {
    const aD = estaDestacada(a) ? 1 : 0
    const bD = estaDestacada(b) ? 1 : 0
    return bD - aD
  })

  // Garantía final: ningún sort puede colarse sobre el filtro de operación.
  if (filtroOperacion) propiedadesFiltradas = propiedadesFiltradas.filter(p => p.operacion === filtroOperacion)

  return { propiedadesFiltradas, propiedadesParaSugerenciasContacto }
  }, [propiedades, busqueda, filtroOperacion, filtroEstado, filtroTipo, busquedaContacto, ordenPrecio, ordenPublicaciones, publicacionesMap, filtroDirecta, filtroCalif, ordenArreglar, calificaciones])

  // Al cambiar cualquier filtro/búsqueda, volver al primer bloque visible
  useEffect(() => { setVisibleCount(PAGE_WEB) }, [
    busqueda, filtroOperacion, filtroEstado, filtroTipo, ordenPrecio,
    ordenPublicaciones, busquedaContacto, filtroDirecta, filtroCalif, ordenArreglar,
  ])

  // Link evergreen con las propiedades directas para mandar a aliados externos.
  // Siempre el MISMO token (el RPC reutiliza la colección si ya existe), y lo
  // que se ve ahí se arma en vivo del lado del servidor — no hay que
  // regenerarlo si luego cambian las directas.
  async function generarLinkDirectas() {
    setGenerandoLinkDirectas(true)
    try {
      const { data, error } = await supabase.rpc('obtener_coleccion_directas')
      if (error || !data?.token) {
        Alert.alert('Error', error?.message ?? 'No se pudo generar el link.')
        return
      }
      const link = `https://valeraapp.valerarealestate.com/coleccion/${data.token}`
      await Clipboard.setStringAsync(link)
      const texto = `✓ Link copiado (${data.n_props} directa${data.n_props === 1 ? '' : 's'})\n${link}`
      if (Platform.OS === 'web') window.alert(texto)
      else Alert.alert('✓ Link copiado', texto)
    } finally {
      setGenerandoLinkDirectas(false)
    }
  }

  // Link evergreen para inmobiliarias que TODAVÍA NO son clientes: enseña
  // directas + constructoras (lo que de verdad nos diferencia) y, en vez de
  // un botón al asesor, trae "Quiero probarlo" para que pidan cuenta de
  // prueba. Mismo patrón que generarLinkDirectas: un solo token reutilizado.
  async function generarLinkInvitacion() {
    setGenerandoLinkInvitacion(true)
    try {
      const { data, error } = await supabase.rpc('obtener_coleccion_invitacion')
      if (error || !data?.token) {
        Alert.alert('Error', error?.message ?? 'No se pudo generar el link.')
        return
      }
      const link = `https://valeraapp.valerarealestate.com/coleccion/${data.token}`
      await Clipboard.setStringAsync(link)
      const texto = `✓ Link copiado (${data.n_props} propiedad${data.n_props === 1 ? '' : 'es'})\n${link}`
      if (Platform.OS === 'web') window.alert(texto)
      else Alert.alert('✓ Link copiado', texto)
    } finally {
      setGenerandoLinkInvitacion(false)
    }
  }

  function ejecutarBorrado(id: string) {
    const run = async () => {
      const { error: errorImagenes } = await supabase.from('propiedad_imagenes').delete().eq('propiedad_id', id)
      if (errorImagenes) { Alert.alert('Error', `No se pudieron borrar las imágenes: ${errorImagenes.message}`); return }
      const { error } = await supabase.from('propiedades').delete().eq('id', id)
      if (error) Alert.alert('Error', `No se pudo borrar la propiedad: ${error.message}`)
      else {
        setPropiedades((prev) => prev.filter((p) => p.id !== id))
        // Tambien del cache del catalogo, que esta en localStorage y
        // sobrevive a un Ctrl+Shift+R.
        olvidarPropiedad(id)
      }
    }
    run()
  }

  function handleBorrar(id: string, titulo: string) {
    if (Platform.OS === 'web') {
      if (window.confirm(`¿Eliminar "${titulo}"? Esta acción no se puede deshacer.`)) ejecutarBorrado(id)
    } else {
      Alert.alert('Borrar propiedad', `¿Eliminar "${titulo}"?`, [
        { text: 'Cancelar', style: 'cancel' },
        { text: 'Borrar', style: 'destructive', onPress: () => ejecutarBorrado(id) },
      ])
    }
  }

  function abrirModalDestacar(prop: Propiedad) {
    setPropSeleccionada(prop)
    setMensajeDestacado('')
    setDiasDestacado(null)
    setModalVisible(true)
  }

  async function confirmarDestacar() {
    if (!propSeleccionada) return
    setGuardandoDestacado(true)
    const { error } = await supabase.rpc('destacar_propiedad_manual', {
      p_id: propSeleccionada.id,
      p_mensaje: mensajeDestacado.trim() || null,
      p_dias: diasDestacado,
    })
    setGuardandoDestacado(false)
    setModalVisible(false)
    if (error) {
      Alert.alert('Error', 'No se pudo destacar la propiedad.')
    } else {
      const hasta = diasDestacado
        ? new Date(Date.now() + diasDestacado * 86400_000).toISOString()
        : null
      setPropiedades((prev) =>
        prev.map((p) =>
          p.id === propSeleccionada.id
            ? {
                ...p,
                destacada: true,
                destacada_mensaje: mensajeDestacado.trim() || 'El administrador ha destacado esta propiedad como una oportunidad especial.',
                destacada_hasta: hasta,
              }
            : p
        )
      )
    }
  }

  async function quitarDestacada(id: string) {
    const { error } = await supabase.rpc('quitar_destacada', { p_id: id })
    if (!error) setPropiedades((prev) => prev.map((p) => p.id === id ? { ...p, destacada: false, destacada_mensaje: null, destacada_hasta: null } : p))
  }

  function formatPrecio(precio: number | null) {
    if (precio == null) return 'Sin precio'
    return `$${precio.toLocaleString('es-MX')} MXN`
  }

  function toggleSeleccion(id: string) {
    setSeleccionados(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id); else next.add(id)
      return next
    })
  }

  function salirModoSeleccion() {
    setModoSeleccion(false)
    setSeleccionados(new Set())
  }

  async function aplicarDestacadoMasivo() {
    if (!seleccionados.size) return
    setAplicandoMasivo(true)
    const ids = Array.from(seleccionados)
    await Promise.all(ids.map(id =>
      supabase.rpc('destacar_propiedad_manual', { p_id: id, p_mensaje: null, p_dias: 7 })
    ))
    setPropiedades(prev => prev.map(p =>
      seleccionados.has(p.id)
        ? { ...p, destacada: true, destacada_mensaje: null, destacada_hasta: new Date(Date.now() + 7 * 86400_000).toISOString() }
        : p
    ))
    setAplicandoMasivo(false)
    salirModoSeleccion()
  }

  async function aplicarEstadoMasivo(nuevoEstado: string) {
    if (!seleccionados.size) return
    setAplicandoMasivo(true)
    setModalEstadoMasivo(false)
    const ids = Array.from(seleccionados)
    await supabase.from('propiedades').update({ estado: nuevoEstado }).in('id', ids)
    // El feed solo trae disponible/vendida/rentada: un cambio de estado
    // mete o saca la propiedad del catalogo de los demas.
    refrescarPropiedades()
    setPropiedades(prev => prev.map(p =>
      seleccionados.has(p.id) ? { ...p, estado: nuevoEstado } : p
    ))
    setAplicandoMasivo(false)
    salirModoSeleccion()
  }

  async function aplicarArchivarMasivo() {
    if (!seleccionados.size) return
    const confirmar = Platform.OS === 'web'
      ? window.confirm(`¿Mover ${seleccionados.size} propiedad(es) a Inventario?`)
      : await new Promise<boolean>(res => Alert.alert(
          'Mover a Inventario',
          `¿Mover ${seleccionados.size} propiedad(es) a Inventario?`,
          [{ text: 'Cancelar', onPress: () => res(false) }, { text: 'Mover', onPress: () => res(true) }]
        ))
    if (!confirmar) return
    setAplicandoMasivo(true)
    const ids = Array.from(seleccionados)
    await supabase.from('propiedades').update({ es_inventario: true }).in('id', ids)
    refrescarPropiedades()
    setPropiedades(prev => prev.map(p =>
      seleccionados.has(p.id) ? { ...p, es_inventario: true } : p
    ))
    setAplicandoMasivo(false)
    salirModoSeleccion()
  }

  function limpiarFiltros() {
    setFiltroOperacion(null)
    setFiltroEstado(null)
    setFiltroTipo(null)
    setOrdenPrecio(null)
    setOrdenPublicaciones(null)
    setBusquedaContacto('')
    setFiltroCalif(null)
    setOrdenArreglar(false)
  }

  const { width: screenWidth } = useWindowDimensions()
  const isWeb = Platform.OS === 'web'
  const numCols = isWeb ? 4 : 1
  const contentWidth = screenWidth - 32
  const cardWidth = isWeb ? (contentWidth - 16 * (numCols - 1)) / numCols : undefined

  // Columnas responsivas del menú: ~240px por card, entre 2 (móvil) y 4 (desktop)
  const NAV_GAP = 10
  const navCols = Math.max(2, Math.min(4, Math.floor(contentWidth / 240)))
  const navCardW = (contentWidth - NAV_GAP * (navCols - 1)) / navCols

  // Cuadrícula de navegación — fija arriba en móvil, parte del scroll en web
  const navHeader = (
    <>
      {NAV_GRUPOS.map((grupo) => {
        const items = navItems.filter((item) => item.grupo === grupo)
        if (items.length === 0) return null
        const abierto = gruposAbiertos.has(grupo)
        return (
          <View key={grupo} style={styles.navGroup}>
            <TouchableOpacity
              style={styles.navGroupHead}
              onPress={() => toggleGrupo(grupo)}
              activeOpacity={0.7}
            >
              <Text style={[styles.navGroupTitle, { color: c.textSub }]}>{grupo.toUpperCase()}</Text>
              <View style={[styles.navGroupLine, { backgroundColor: c.border }]} />
              <Text style={[styles.navGroupCount, { color: c.textMute }]}>{items.length}</Text>
              <Ionicons
                name={abierto ? 'chevron-up-outline' : 'chevron-down-outline'}
                size={18}
                color={c.textMute}
                style={styles.navGroupChevron}
              />
            </TouchableOpacity>
            {abierto && (
            <View style={[styles.navGrid, { gap: NAV_GAP }]}>
              {items.map((item) => {
                const badge = item.route === '/(admin)/tienda-compras' ? comprasPendientes
                  : item.route === '/(admin)/leads-campanias' ? campanasPendientes
                  : item.route === '/(admin)/solicitudes-web' ? solicitudesPendientes : 0
                return <NavCard key={item.route} item={item} width={navCardW} badge={badge} />
              })}
            </View>
            )}
          </View>
        )
      })}

    </>
  )

  // Buscador + filtros + selección múltiple — scrollean con las tarjetas
  const listHeader = (
    <>
      {!esSupervisor && (
        <TouchableOpacity
          style={[styles.seleccionarBtn, modoSeleccion && styles.seleccionarBtnActivo]}
          onPress={() => modoSeleccion ? salirModoSeleccion() : setModoSeleccion(true)}
        >
          <Text style={[styles.seleccionarBtnTxt, modoSeleccion && { color: '#fff' }]}>
            {modoSeleccion ? `✕ Cancelar selección (${seleccionados.size})` : '☑ Selección múltiple'}
          </Text>
        </TouchableOpacity>
      )}

      <View style={[styles.searchRow, { backgroundColor: c.card, borderColor: c.inputBorder }]}>
        <Text style={styles.searchIcon}>🔍</Text>
        <TextInput
          style={[styles.searchInput, { color: c.inputText }]}
          placeholder="Código, título, dirección o precio (ej. 2,5)"
          placeholderTextColor={c.placeholder}
          value={busqueda}
          onChangeText={setBusqueda}
          autoCapitalize="none"
          autoCorrect={false}
        />
        {busqueda.length > 0 && (
          <TouchableOpacity onPress={() => setBusqueda('')} style={styles.clearBtn}>
            <Text style={styles.clearBtnText}>✕</Text>
          </TouchableOpacity>
        )}
      </View>

      {!esSupervisor && (
        <TouchableOpacity style={styles.inventarioBtn} onPress={() => router.push('/(admin)/inventario')}>
          <Text style={styles.inventarioBtnIcon}>📦</Text>
          <View style={{ flex: 1 }}>
            <Text style={styles.inventarioBtnTitle}>Inventario</Text>
          </View>
          {inventarioCount > 0 && (
            <View style={styles.inventarioBadge}>
              <Text style={styles.inventarioBadgeText}>{inventarioCount}</Text>
            </View>
          )}
          <Text style={styles.inventarioChevron}>›</Text>
        </TouchableOpacity>
      )}

      <TouchableOpacity style={styles.filtrosToggle} onPress={() => setMostrarFiltros((v) => !v)}>
        <Text style={styles.filtrosToggleText}>
          {filtrosActivos > 0 ? `Filtros (${filtrosActivos}) ` : 'Filtros '}
          {mostrarFiltros ? '▲' : '▼'}
        </Text>
      </TouchableOpacity>

      {mostrarFiltros && (
        <View style={[styles.filtrosPanel, { backgroundColor: c.card, borderColor: c.border }]}>
          <Text style={[styles.filtroLabel, { color: c.textMute }]}>Operación</Text>
          <ScrollView ref={scrollOperacionRef} horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow}>
            <FiltroChip label="Todas" active={filtroOperacion === null} onPress={() => setFiltroOperacion(null)} textSubColor={c.textSub}/>
            <FiltroChip label="Venta" active={filtroOperacion === 'venta'} onPress={() => setFiltroOperacion(filtroOperacion === 'venta' ? null : 'venta')} textSubColor={c.textSub}/>
            <FiltroChip label="Renta" active={filtroOperacion === 'renta'} onPress={() => setFiltroOperacion(filtroOperacion === 'renta' ? null : 'renta')} textSubColor={c.textSub}/>
          </ScrollView>
          <Text style={[styles.filtroLabel, { color: c.textMute }]}>Estado</Text>
          <ScrollView ref={scrollEstadoRef} horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow}>
            <FiltroChip label="Todos" active={filtroEstado === null} onPress={() => setFiltroEstado(null)}  textSubColor={c.textSub}/>
            <FiltroChip label="Disponible" active={filtroEstado === 'disponible'} onPress={() => setFiltroEstado(filtroEstado === 'disponible' ? null : 'disponible')}  textSubColor={c.textSub}/>
            <FiltroChip label="Vendida" active={filtroEstado === 'vendida'} onPress={() => setFiltroEstado(filtroEstado === 'vendida' ? null : 'vendida')}  textSubColor={c.textSub}/>
            <FiltroChip label="Rentada" active={filtroEstado === 'rentada'} onPress={() => setFiltroEstado(filtroEstado === 'rentada' ? null : 'rentada')}  textSubColor={c.textSub}/>
            <FiltroChip label="Borrador" active={filtroEstado === 'borrador'} onPress={() => setFiltroEstado(filtroEstado === 'borrador' ? null : 'borrador')}  textSubColor={c.textSub}/>
          </ScrollView>
          <Text style={[styles.filtroLabel, { color: c.textMute }]}>Tipo</Text>
          <ScrollView ref={scrollTipoRef} horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow}>
            <FiltroChip label="Todos" active={filtroTipo === null} onPress={() => setFiltroTipo(null)}  textSubColor={c.textSub}/>
            <FiltroChip label="Casa" active={filtroTipo === 'casa'} onPress={() => setFiltroTipo(filtroTipo === 'casa' ? null : 'casa')}  textSubColor={c.textSub}/>
            <FiltroChip label="Departamento" active={filtroTipo === 'departamento'} onPress={() => setFiltroTipo(filtroTipo === 'departamento' ? null : 'departamento')}  textSubColor={c.textSub}/>
            <FiltroChip label="Local" active={filtroTipo === 'local'} onPress={() => setFiltroTipo(filtroTipo === 'local' ? null : 'local')}  textSubColor={c.textSub}/>
            <FiltroChip label="Terreno" active={filtroTipo === 'terreno'} onPress={() => setFiltroTipo(filtroTipo === 'terreno' ? null : 'terreno')}  textSubColor={c.textSub}/>
          </ScrollView>
          <Text style={[styles.filtroLabel, { color: c.textMute }]}>Precio</Text>
          <ScrollView ref={scrollPrecioRef} horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow}>
            <FiltroChip label="Sin orden" active={ordenPrecio === null} onPress={() => setOrdenPrecio(null)}  textSubColor={c.textSub}/>
            <FiltroChip label="↑ Menor" active={ordenPrecio === 'asc'} onPress={() => setOrdenPrecio(ordenPrecio === 'asc' ? null : 'asc')}  textSubColor={c.textSub}/>
            <FiltroChip label="↓ Mayor" active={ordenPrecio === 'desc'} onPress={() => setOrdenPrecio(ordenPrecio === 'desc' ? null : 'desc')}  textSubColor={c.textSub}/>
          </ScrollView>
          <Text style={[styles.filtroLabel, { color: c.textMute }]}>Publicaciones</Text>
          <ScrollView ref={scrollPublicacionesRef} horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow}>
            <FiltroChip label="Sin orden" active={ordenPublicaciones === null} onPress={() => setOrdenPublicaciones(null)}  textSubColor={c.textSub}/>
            <FiltroChip label="🔥 Más publicadas" active={ordenPublicaciones === 'desc'} onPress={() => setOrdenPublicaciones(ordenPublicaciones === 'desc' ? null : 'desc')}  textSubColor={c.textSub}/>
            <FiltroChip label="Menos publicadas" active={ordenPublicaciones === 'asc'} onPress={() => setOrdenPublicaciones(ordenPublicaciones === 'asc' ? null : 'asc')}  textSubColor={c.textSub}/>
          </ScrollView>
          <Text style={[styles.filtroLabel, { color: c.textMute }]}>Trato</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow}>
            <FiltroChip label="🎯 Directas" active={filtroDirecta} onPress={() => setFiltroDirecta(v => !v)} textSubColor={c.textSub}/>
          </ScrollView>
          {Object.keys(calificaciones).length > 0 && (
            <>
              <Text style={[styles.filtroLabel, { color: c.textMute }]}>Calificación de la ficha</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow}>
                <FiltroChip label="Todas" active={filtroCalif === null} onPress={() => setFiltroCalif(null)} textSubColor={c.textSub}/>
                <FiltroChip label="🔴 Baja (<50)" active={filtroCalif === 'baja'} onPress={() => setFiltroCalif(filtroCalif === 'baja' ? null : 'baja')} textSubColor={c.textSub}/>
                <FiltroChip label="🟡 Media (50-79)" active={filtroCalif === 'media'} onPress={() => setFiltroCalif(filtroCalif === 'media' ? null : 'media')} textSubColor={c.textSub}/>
                <FiltroChip label="🟢 Alta (80+)" active={filtroCalif === 'alta'} onPress={() => setFiltroCalif(filtroCalif === 'alta' ? null : 'alta')} textSubColor={c.textSub}/>
                <FiltroChip label="🛠 Arreglar primero" active={ordenArreglar} onPress={() => setOrdenArreglar(v => !v)} textSubColor={c.textSub}/>
              </ScrollView>
            </>
          )}
          <TouchableOpacity
            style={[styles.btnLinkDirectas, generandoLinkDirectas && { opacity: 0.6 }]}
            onPress={generarLinkDirectas}
            disabled={generandoLinkDirectas}
            activeOpacity={0.85}
          >
            {generandoLinkDirectas
              ? <ActivityIndicator color="#fff" size="small" />
              : <>
                  <Ionicons name="link-outline" size={15} color="#fff" />
                  <Text style={styles.btnLinkDirectasTxt}>Link de directas para aliados</Text>
                </>}
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.btnLinkDirectas, { backgroundColor: '#5e35b1' }, generandoLinkInvitacion && { opacity: 0.6 }]}
            onPress={generarLinkInvitacion}
            disabled={generandoLinkInvitacion}
            activeOpacity={0.85}
          >
            {generandoLinkInvitacion
              ? <ActivityIndicator color="#fff" size="small" />
              : <>
                  <Ionicons name="send-outline" size={15} color="#fff" />
                  <Text style={styles.btnLinkDirectasTxt}>Link de invitación para inmobiliarias</Text>
                </>}
          </TouchableOpacity>
          {(() => {
            // Sugerencias: etiquetas únicas que coinciden con el texto escrito
            const qc = normalizar(busquedaContacto.trim())
            const labels = new Set<string>()
            propiedadesParaSugerenciasContacto.forEach(p => {
              const l = contactoLabel(p)
              if (l) labels.add(l)
            })
            const sugerencias = Array.from(labels)
              .filter(l => !qc || normalizar(l).includes(qc))
              .sort()
            return (
              <>
                <Text style={[styles.filtroLabel, { color: c.textMute }]}>Contacto responsable</Text>
                <View style={styles.contactoInputRow}>
                  <TextInput
                    style={[styles.contactoInput, { color: c.inputText, borderColor: busquedaContacto ? '#1a6470' : c.border }]}
                    placeholder="Buscar asesor o inmobiliaria..."
                    placeholderTextColor={c.placeholder}
                    value={busquedaContacto}
                    onChangeText={setBusquedaContacto}
                    autoCapitalize="none"
                    autoCorrect={false}
                  />
                  {busquedaContacto.length > 0 && (
                    <TouchableOpacity onPress={() => setBusquedaContacto('')} style={styles.contactoLimpiar}>
                      <Text style={{ color: '#888', fontSize: 13 }}>✕</Text>
                    </TouchableOpacity>
                  )}
                </View>
                {sugerencias.length > 0 && (
                  <ScrollView ref={scrollContactoRef} horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow}>
                    {sugerencias.map(label => (
                      <FiltroChip
                        key={label}
                        label={label}
                        active={normalizar(busquedaContacto.trim()) === normalizar(label)}
                        onPress={() => setBusquedaContacto(busquedaContacto.trim() === label ? '' : label)}
                        textSubColor={c.textSub}
                      />
                    ))}
                  </ScrollView>
                )}
              </>
            )
          })()}
          {filtrosActivos > 0 && (
            <TouchableOpacity style={styles.limpiarBtn} onPress={limpiarFiltros}>
              <Text style={styles.limpiarText}>Limpiar filtros</Text>
            </TouchableOpacity>
          )}
        </View>
      )}
    </>
  )

  function renderCardContent(item: Propiedad, width?: number) {
    const primera = (item.propiedad_imagenes ?? [])[0]
    const tieneMeta = item.recamaras != null || item.banos != null || item.medios_banos != null || item.m2 != null || item.m2_terreno != null || item.estacionamientos != null
    const estaSeleccionada = seleccionados.has(item.id)
    const CardWrapper: any = (esSupervisor || modoSeleccion) ? TouchableOpacity : View
    return (
      <CardWrapper
        key={item.id}
        style={[styles.card, { backgroundColor: c.card, borderColor: c.border }, item.destacada && styles.cardDestacada, estaSeleccionada && styles.cardSeleccionada, width ? { width } : undefined]}
        {...((esSupervisor || modoSeleccion) ? {
          activeOpacity: 0.85,
          onPress: () => modoSeleccion
            ? toggleSeleccion(item.id)
            : router.push({ pathname: '/(prospectador)/detalle-propiedad', params: { id: item.id } }),
        } : {})}
      >
        {modoSeleccion && (
          <View style={[styles.checkboxOverlay, estaSeleccionada && styles.checkboxOverlayActivo]}>
            <Text style={styles.checkboxIcon}>{estaSeleccionada ? '✓' : ''}</Text>
          </View>
        )}
        <View style={styles.imagenWrapper}>
          {primera?.url ? (
            <ThumbImage url={primera.thumb_url ?? primera.url} style={[styles.cardImagen, esCerrada(item.estado) && styles.fotoCerrada]} />
          ) : (
            <View style={styles.cardImagenPlaceholder}>
              <Text style={styles.cardImagenPlaceholderText}>🏠</Text>
            </View>
          )}
          <View style={styles.imagenOverlay} />

          {/* Sello de cerrada, igual que en el catálogo: con la foto a todo
              color la tarjeta se sigue leyendo como disponible aunque lleve
              su etiqueta arriba. */}
          {esCerrada(item.estado) && (
            <View style={styles.selloCapa}>
              <View style={[styles.selloCaja, { borderColor: colorEstado(item.estado) }]}>
                <Text style={[styles.selloTxt, { color: colorEstado(item.estado) }]}>
                  {etiquetaEstado(item.estado).toUpperCase()}
                </Text>
                <Text style={styles.selloSub}>YA NO ESTÁ DISPONIBLE</Text>
              </View>
            </View>
          )}

          {esBorrador(item.estado) && (
            <View style={styles.selloCapa}>
              <View style={[styles.selloCaja, { borderColor: colorEstado(item.estado) }]}>
                <Text style={[styles.selloTxt, { color: colorEstado(item.estado) }]}>
                  📝 BORRADOR
                </Text>
                <Text style={styles.selloSub}>FALTA PONER PRECIO</Text>
              </View>
            </View>
          )}

          <View style={styles.badgesTop}>
            <Text style={styles.codigoBadge}>{item.codigo ?? '—'}</Text>
            {item.destacada && <Text style={styles.destacadaBadge}>★ Destacada</Text>}
            {item.directa && <Text style={styles.directaBadge}>🎯 Directa</Text>}
            {calificaciones[item.id] && (
              <Text style={[styles.califBadge, {
                backgroundColor: calificaciones[item.id].c >= 80 ? '#1a8a5a' : calificaciones[item.id].c >= 50 ? '#c98a0c' : '#d64545',
              }]}>
                {calificaciones[item.id].c}/100
              </Text>
            )}
            {/* El color va en el FONDO, no en el texto: el texto siempre en
                blanco, que es lo que se lee sobre cualquier foto. */}
            <View style={[styles.estadoBadge, { backgroundColor: colorEstado(item.estado) },
                          esCerrada(item.estado) && styles.estadoCerrada]}>
              <Text style={styles.estadoText}>
                {esCerrada(item.estado) ? etiquetaEstado(item.estado).toUpperCase() : etiquetaEstado(item.estado)}
              </Text>
            </View>
          </View>
          <View style={styles.precioBadge}>
            <Text style={styles.precioText}>{formatPrecio(item.precio)}</Text>
          </View>
        </View>

        <View style={styles.cardBody}>
          {/* Qué le falta a la ficha, para arreglarla sin adivinar. */}
          {calificaciones[item.id] && calificaciones[item.id].c < 80 && calificaciones[item.id].faltan.length > 0 && (
            <Text style={styles.califFaltan} numberOfLines={2}>
              🛠 {calificaciones[item.id].faltan.join(' · ')}
            </Text>
          )}
          {item.destacada && item.destacada_mensaje ? (
            <Text style={styles.destacadaMensaje}>{item.destacada_mensaje}</Text>
          ) : null}
          {item.destacada && item.destacada_hasta ? (
            <Text style={styles.destacadaHasta}>
              ⏱ Destacada hasta {new Date(item.destacada_hasta).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' })}
            </Text>
          ) : null}
          {item.tipo && (
            <Text style={[styles.cardTipo, { color: c.textMute }]}>
              {item.tipo.charAt(0).toUpperCase() + item.tipo.slice(1)}
              {item.operacion ? ` · ${item.operacion}` : ''}
            </Text>
          )}
          {item.es_constructora && (
            <View>
              <Text style={styles.constructoraBadge}>
                🏗️ {item.nombre_constructora ? item.nombre_constructora : 'Constructora'}
              </Text>
              {item.nombre_constructora && empresaMatrizMap.get(item.nombre_constructora) && (
                <Text style={styles.empresaMatrizBadge}>
                  🏢 {empresaMatrizMap.get(item.nombre_constructora)}
                </Text>
              )}
            </View>
          )}
          <Text style={[styles.cardTitulo, { color: c.text }]}>{item.titulo}</Text>
          <Text style={[styles.cardDireccion, { color: c.textMute }]} numberOfLines={1}>📍 {item.direccion}</Text>
          {contactoLabel(item) && (
            <Text style={[styles.contactoBadge, { color: c.textMute }]} numberOfLines={1}>
              👤 {item.asesores?.nombre?.trim() || ''}
              {item.asesores?.nombre?.trim() && (item.inmobiliarias?.nombre?.trim() || item.asesores?.inmobiliaria?.trim()) ? ' — ' : ''}
              {esAdmin && item.inmobiliaria_id && item.inmobiliarias?.nombre?.trim() ? (
                <Text
                  style={styles.contactoBadgeLink}
                  onPress={() => router.push({ pathname: '/(admin)/inmobiliarias', params: { id: item.inmobiliaria_id! } })}
                >
                  {item.inmobiliarias.nombre}
                </Text>
              ) : (
                item.inmobiliarias?.nombre?.trim() || item.asesores?.inmobiliaria?.trim() || ''
              )}
            </Text>
          )}
          <Text style={styles.pubBadge}>📤 {publicacionesMap[item.id] ?? 0} publicaciones</Text>
          {tieneMeta && (
            <View style={styles.metaRow}>
              {item.recamaras != null && <Text style={styles.metaItem}>🛏 {item.recamaras}</Text>}
              {item.banos != null && <Text style={styles.metaItem}>🚿 {item.banos}</Text>}
              {item.medios_banos != null && item.medios_banos > 0 && <Text style={styles.metaItem}>🚿 ½ {item.medios_banos}</Text>}
              {item.m2 != null && <Text style={styles.metaItem}>📐 {item.m2}m² const.</Text>}
              {item.m2_terreno != null && <Text style={styles.metaItem}>🌳 {item.m2_terreno}m² terr.</Text>}
              {item.estacionamientos != null && <Text style={styles.metaItem}>🚗 {item.estacionamientos}</Text>}
            </View>
          )}
          {!esSupervisor && (
            <>
              <TouchableOpacity
                style={styles.btnVerComoUsuario}
                onPress={() => router.push({ pathname: '/(prospectador)/detalle-propiedad', params: { id: item.id } })}
              >
                <Text style={styles.btnVerComoUsuarioText}>👁 Ver como usuario</Text>
              </TouchableOpacity>
              <View style={styles.cardAcciones}>
                <TouchableOpacity
                  style={styles.btnEditar}
                  onPress={() => router.push({ pathname: '/(admin)/editar-propiedad', params: { id: item.id } })}
                >
                  <Text style={styles.btnEditarText}>✏️ Editar</Text>
                </TouchableOpacity>
                {item.destacada ? (
                  <TouchableOpacity style={styles.btnQuitarDestacada} onPress={() => quitarDestacada(item.id)}>
                    <Text style={styles.btnQuitarDestacadaText}>✕ Destacado</Text>
                  </TouchableOpacity>
                ) : (
                  <TouchableOpacity style={styles.btnDestacar} onPress={() => abrirModalDestacar(item)}>
                    <Text style={styles.btnDestacarText}>★ Destacar</Text>
                  </TouchableOpacity>
                )}
                <TouchableOpacity style={styles.btnBorrar} onPress={() => handleBorrar(item.id, item.titulo)}>
                  <Text style={styles.btnBorrarText}>🗑</Text>
                </TouchableOpacity>
              </View>
            </>
          )}
        </View>
      </CardWrapper>
    )
  }

  const emptyView = (
    <View style={styles.emptyContainer}>
      <Text style={styles.emptyIcon}>🏠</Text>
      <Text style={styles.emptyText}>
        {busqueda.trim() || filtrosActivos > 0 ? 'Sin resultados para esa búsqueda.' : 'No hay propiedades aún.'}
      </Text>
    </View>
  )

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      {isWeb ? (
        // Web: un solo ScrollView (navGrid → filtros → tarjetas)
        <ScrollView
          contentContainerStyle={styles.webOuterContent}
          showsVerticalScrollIndicator
          scrollEventThrottle={200}
          onScroll={({ nativeEvent }) => {
            const { layoutMeasurement, contentOffset, contentSize } = nativeEvent
            if (layoutMeasurement.height + contentOffset.y >= contentSize.height - 600) {
              setVisibleCount(v => v < propiedadesFiltradas.length ? v + PAGE_WEB : v)
            }
          }}
        >
          {navHeader}
          {listHeader}
          {loading ? (
            <ActivityIndicator size="large" color="#1a6470" style={{ marginTop: 40 }} />
          ) : propiedadesFiltradas.length === 0 ? emptyView : (
            <>
              <View style={styles.webGrid}>
                {propiedadesFiltradas.slice(0, visibleCount).map((item) => renderCardContent(item, cardWidth))}
              </View>
              {visibleCount < propiedadesFiltradas.length && (
                <View style={{ paddingVertical: 24, alignItems: 'center' }}>
                  <ActivityIndicator size="small" color="#1a6470" />
                  <Text style={{ color: c.textMute, fontSize: 12, marginTop: 6 }}>
                    Mostrando {visibleCount} de {propiedadesFiltradas.length}
                  </Text>
                </View>
              )}
            </>
          )}
        </ScrollView>
      ) : (
        // Móvil: todo scrollea (navGrid incluido), así el usuario puede subir y ocultarlo
        <View style={{ flex: 1 }}>
          {loading ? (
            <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 16, paddingBottom: 24 }}>
              {navHeader}
              {listHeader}
              <ActivityIndicator size="large" color="#1a6470" style={{ marginTop: 40 }} />
            </ScrollView>
          ) : propiedadesFiltradas.length === 0 ? (
            <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 16, paddingBottom: 24 }}>
              {navHeader}
              {listHeader}
              {emptyView}
            </ScrollView>
          ) : (
            <FlatList
              data={propiedadesFiltradas}
              keyExtractor={(item) => item.id}
              contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 16, paddingBottom: 24 }}
              ListHeaderComponent={<>{navHeader}{listHeader}</>}
              renderItem={({ item }) => renderCardContent(item)}
              removeClippedSubviews
              initialNumToRender={6}
              maxToRenderPerBatch={8}
              windowSize={11}
            />
          )}
        </View>
      )}

      {/* Modal destacar */}
      <Modal visible={modalVisible} transparent animationType="fade" onRequestClose={() => setModalVisible(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalBox}>
            <Text style={styles.modalTitulo}>Destacar propiedad</Text>
            <Text style={styles.modalSubtitulo}>
              {propSeleccionada?.codigo} – {propSeleccionada?.titulo}
            </Text>
            <Text style={[styles.modalLabel, { color: c.textSub }]}>Duración del destacado (opcional)</Text>
            <View style={styles.duracionRow}>
              {([null, 7, 15, 30, 60] as const).map((d) => {
                const label = d === null ? 'Sin límite' : d === 60 ? '2 meses' : `${d} días`
                const activo = diasDestacado === d
                return (
                  <TouchableOpacity
                    key={String(d)}
                    style={[styles.duracionChip, activo && styles.duracionChipActivo]}
                    onPress={() => setDiasDestacado(d)}
                  >
                    <Text style={[styles.duracionChipText, activo && styles.duracionChipTextActivo]}>{label}</Text>
                  </TouchableOpacity>
                )
              })}
            </View>
            <Text style={[styles.modalLabel, { color: c.textSub, marginTop: 12 }]}>Mensaje para los prospectadores (opcional)</Text>
            <TextInput
              style={styles.modalInput}
              placeholder="Ej: Se están agendando muchas citas en esta propiedad..."
              value={mensajeDestacado}
              onChangeText={setMensajeDestacado}
              multiline
              numberOfLines={3}
              textAlignVertical="top"
            />
            <Text style={styles.modalHint}>
              Si lo dejas vacío se usará el mensaje por defecto. Se enviará una notificación a todos los prospectadores.
            </Text>
            <View style={styles.modalAcciones}>
              <TouchableOpacity style={styles.modalCancelar} onPress={() => setModalVisible(false)}>
                <Text style={styles.modalCancelarText}>Cancelar</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalConfirmar, guardandoDestacado && { opacity: 0.6 }]}
                onPress={confirmarDestacar}
                disabled={guardandoDestacado}
              >
                {guardandoDestacado
                  ? <ActivityIndicator color="#fff" size="small" />
                  : <Text style={styles.modalConfirmarText}>Destacar y notificar</Text>
                }
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Modal cambio de estado masivo */}
      <Modal visible={modalEstadoMasivo} transparent animationType="fade" onRequestClose={() => setModalEstadoMasivo(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalBox}>
            <Text style={styles.modalTitulo}>Cambiar estado</Text>
            <Text style={styles.modalSubtitulo}>{seleccionados.size} propiedad{seleccionados.size !== 1 ? 'es' : ''} seleccionada{seleccionados.size !== 1 ? 's' : ''}</Text>
            {(['disponible', 'vendida', 'rentada'] as const).map((est) => (
              <TouchableOpacity
                key={est}
                style={styles.estadoOpcionBtn}
                onPress={() => aplicarEstadoMasivo(est)}
                disabled={aplicandoMasivo}
              >
                <Text style={styles.estadoOpcionTxt}>
                  {est === 'disponible' ? '🟢 Disponible' : est === 'vendida' ? '🔴 Vendida' : '🔵 Rentada'}
                </Text>
              </TouchableOpacity>
            ))}
            <TouchableOpacity style={[styles.modalCancelar, { marginTop: 12 }]} onPress={() => setModalEstadoMasivo(false)}>
              <Text style={styles.modalCancelarText}>Cancelar</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Barra de acciones masivas */}
      {modoSeleccion && seleccionados.size > 0 && (
        <View style={styles.accionesBar}>
          <Text style={styles.accionesBarTxt}>{seleccionados.size} seleccionada{seleccionados.size !== 1 ? 's' : ''}</Text>
          <View style={styles.accionesBarBtns}>
            <TouchableOpacity
              style={[styles.accionBtn, { backgroundColor: '#c9a84c' }, aplicandoMasivo && { opacity: 0.5 }]}
              onPress={aplicarDestacadoMasivo}
              disabled={aplicandoMasivo}
            >
              {aplicandoMasivo
                ? <ActivityIndicator size="small" color="#fff" />
                : <Text style={styles.accionBtnTxt}>★ Destacar 7d</Text>
              }
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.accionBtn, { backgroundColor: '#1a6470' }, aplicandoMasivo && { opacity: 0.5 }]}
              onPress={() => setModalEstadoMasivo(true)}
              disabled={aplicandoMasivo}
            >
              <Text style={styles.accionBtnTxt}>🔄 Estado</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.accionBtn, { backgroundColor: '#c0392b' }, aplicandoMasivo && { opacity: 0.5 }]}
              onPress={aplicarArchivarMasivo}
              disabled={aplicandoMasivo}
            >
              <Text style={styles.accionBtnTxt}>📦 Archivar</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  // Web: el contentContainer del ScrollView global
  webOuterContent: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 32 },
  webGrid: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: 16, marginTop: 8 },

  // Grid de navegación agrupado por categoría, 4 columnas
  navGroup: { marginBottom: 20 },
  navGroupHead: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 11, paddingVertical: 4 },
  navGroupLine: { flex: 1, height: 1, borderRadius: 1 },
  navGroupCount: { fontSize: 11.5, fontWeight: '700' },
  navGroupTitle: {
    fontSize: 11.5,
    fontWeight: '800',
    letterSpacing: 1.1,
  },
  navGroupChevron: { marginLeft: 'auto' },
  navGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  navCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 14,
    borderWidth: 1,
    paddingVertical: 11,
    paddingHorizontal: 12,
    shadowColor: '#0f172a',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 5,
    elevation: 2,
  },
  navIconTile: {
    width: 40, height: 40, borderRadius: 11, alignItems: 'center', justifyContent: 'center', flexShrink: 0,
    shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.3, shadowRadius: 5, elevation: 3,
  },
  navIcon: { fontSize: 19 },
  navLabel: { fontSize: 13.5, fontWeight: '700' },
  navDesc: { fontSize: 11, marginTop: 1 },
  navBadge: {
    position: 'absolute', top: -5, right: -5,
    backgroundColor: '#e53935', borderRadius: 11, minWidth: 22, height: 22,
    alignItems: 'center', justifyContent: 'center', paddingHorizontal: 5,
    borderWidth: 2, borderColor: '#fff',
  },
  navBadgeText: { color: '#fff', fontSize: 11, fontWeight: '800' },

  // Búsqueda
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#fff',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#dde8e9',
    paddingHorizontal: 12,
    marginBottom: 8,
    shadowColor: '#000',
    shadowOpacity: 0.04,
    shadowRadius: 4,
    elevation: 1,
  },
  searchIcon: { fontSize: 16, marginRight: 8 },
  searchInput: {
    flex: 1,
    paddingVertical: 12,
    fontSize: 15,
  },
  clearBtn: { padding: 4 },
  clearBtnText: { color: '#aaa', fontSize: 16 },

  // Inventario
  inventarioBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#fffbf0',
    borderColor: '#c9a84c',
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 8,
  },
  inventarioBtnIcon: { fontSize: 20 },
  inventarioBtnTitle: { fontSize: 15, fontWeight: '800', color: '#8a6d1a' },
  inventarioBtnSub: { fontSize: 11, color: '#a8893f', marginTop: 1 },
  inventarioBadge: {
    backgroundColor: '#c9a84c',
    borderRadius: 11,
    minWidth: 22,
    height: 22,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  inventarioBadgeText: { color: '#fff', fontSize: 12, fontWeight: '800' },
  inventarioChevron: { fontSize: 22, color: '#c9a84c', fontWeight: '700' },

  // Filtros
  filtrosToggle: {
    alignSelf: 'flex-end',
    paddingVertical: 6,
    paddingHorizontal: 12,
    marginBottom: 8,
  },
  filtrosToggleText: { color: '#1a6470', fontSize: 14, fontWeight: '600' },
  filtrosPanel: {
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 14,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#dde8e9',
  },
  filtroLabel: { fontSize: 11, fontWeight: '700', marginBottom: 6, marginTop: 8, textTransform: 'uppercase', letterSpacing: 0.5 },
  chipRow: { flexDirection: 'row', marginBottom: 2 },
  btnLinkDirectas: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    backgroundColor: '#1a6470', borderRadius: 10, paddingVertical: 10, marginTop: 10,
  },
  btnLinkDirectasTxt: { color: '#fff', fontSize: 13, fontWeight: '700' },
  chip: {
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 5,
    marginRight: 8,
    backgroundColor: '#fff',
  },
  chipActive: { backgroundColor: '#1a6470', borderColor: '#1a6470' },
  chipText: { fontSize: 12 },
  chipTextActive: { color: '#fff', fontWeight: '600' },
  limpiarBtn: { marginTop: 10, alignSelf: 'flex-end' },
  limpiarText: { fontSize: 12, color: '#c0392b', fontWeight: '600' },

  // Empty
  emptyContainer: { flex: 1, alignItems: 'center', justifyContent: 'center', marginTop: 60 },
  emptyIcon: { fontSize: 48, marginBottom: 12 },
  emptyText: { color: '#aaa', fontSize: 15, textAlign: 'center' },

  // Card
  card: {
    backgroundColor: '#fff',
    borderRadius: 16,
    marginBottom: 14,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.07,
    shadowRadius: 8,
    elevation: 3,
  },
  cardDestacada: {
    borderWidth: 2,
    borderColor: '#c9a84c',
  },

  // Imagen con badges superpuestos
  imagenWrapper: { position: 'relative' },
  cardImagen: { width: '100%', height: 180 },
  // La foto apagada es lo que hace que la tarjeta se lea como cerrada de un
  // vistazo; la etiqueta sola se pierde entre las demás.
  fotoCerrada: { opacity: 0.38 },
  selloCapa: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: 'rgba(17,24,39,0.34)', zIndex: 2,
  },
  selloCaja: {
    borderWidth: 3, borderRadius: 8, paddingHorizontal: 18, paddingVertical: 8,
    backgroundColor: 'rgba(255,255,255,0.94)', alignItems: 'center',
    transform: [{ rotate: '-9deg' }],
  },
  selloTxt: { fontSize: 22, fontWeight: '900', letterSpacing: 2.5 },
  selloSub: { fontSize: 9.5, fontWeight: '800', color: '#374151', letterSpacing: 0.8, marginTop: 1 },
  cardImagenPlaceholder: {
    width: '100%',
    height: 120,
    backgroundColor: '#e8f0f0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardImagenPlaceholderText: { fontSize: 40 },
  imagenOverlay: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    height: 60,
    backgroundColor: 'rgba(0,0,0,0.25)',
  },
  badgesTop: {
    position: 'absolute',
    top: 10,
    left: 10,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  califBadge: {
    fontSize: 11,
    fontWeight: '900',
    color: '#fff',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
    overflow: 'hidden',
  },
  califFaltan: { fontSize: 11.5, fontWeight: '700', color: '#b0452e', marginBottom: 4 },
  codigoBadge: {
    fontSize: 11,
    fontWeight: '800',
    color: '#fff',
    backgroundColor: '#1a6470',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    overflow: 'hidden',
  },
  destacadaBadge: {
    fontSize: 11,
    fontWeight: '700',
    color: '#1a2e00',
    backgroundColor: '#c9a84c',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    overflow: 'hidden',
  },
  directaBadge: {
    fontSize: 11,
    fontWeight: '700',
    color: '#fff',
    backgroundColor: '#1a6470',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    overflow: 'hidden',
  },
  estadoBadge: {
    backgroundColor: 'rgba(46,125,50,0.85)',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  // Vendida o rentada se marcan con más fuerza que "disponible": borde blanco
  // para que recorten contra la foto, y la letra más grande y espaciada. Antes
  // era el mismo chip translúcido para los tres estados y se perdía.
  estadoCerrada: { borderWidth: 1.5, borderColor: '#fff', paddingHorizontal: 10, paddingVertical: 4 },
  estadoText: { fontSize: 11, fontWeight: '900', color: '#fff', letterSpacing: 0.6 },
  precioBadge: {
    position: 'absolute',
    bottom: 10,
    right: 10,
    backgroundColor: 'rgba(0,0,0,0.55)',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  precioText: { fontSize: 13, fontWeight: '700', color: '#fff' },

  // Cuerpo
  cardBody: { padding: 14 },
  destacadaMensaje: {
    fontSize: 12,
    color: '#7a5500',
    backgroundColor: '#fffbe6',
    borderRadius: 6,
    padding: 8,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#f5e07a',
  },
  destacadaHasta: {
    fontSize: 11,
    color: '#9e7a00',
    marginBottom: 6,
    fontWeight: '600',
  },
  cardTipo: { fontSize: 11, marginBottom: 3, textTransform: 'uppercase', letterSpacing: 0.5, fontWeight: '600' },
  constructoraBadge: {
    alignSelf: 'flex-start',
    backgroundColor: '#e8f4fd',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
    marginBottom: 3,
    fontSize: 12,
    color: '#1a4a6b',
    fontWeight: '600',
    overflow: 'hidden',
  },
  empresaMatrizBadge: {
    alignSelf: 'flex-start',
    backgroundColor: '#f0fdf4',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
    marginBottom: 6,
    fontSize: 11,
    color: '#166534',
    fontWeight: '600',
    overflow: 'hidden',
  },
  cardTitulo: { fontSize: 16, fontWeight: '700', marginBottom: 4 },
  cardDireccion: { fontSize: 13, marginBottom: 4 },
  pubBadge: { fontSize: 12, fontWeight: '700', color: '#7B1FA2', marginBottom: 10 },
  metaRow: { flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginBottom: 12 },
  metaItem: {
    fontSize: 12,
    color: '#1a6470',
    backgroundColor: '#e8f4f4',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 4,
    fontWeight: '600',
  },

  // Botones de acción
  btnVerComoUsuario: {
    borderWidth: 1.5,
    borderColor: '#7B1FA2',
    backgroundColor: '#f6eefb',
    borderRadius: 10,
    paddingVertical: 9,
    alignItems: 'center',
    marginBottom: 8,
  },
  btnVerComoUsuarioText: { color: '#7B1FA2', fontSize: 13, fontWeight: '700' },
  cardAcciones: { flexDirection: 'row', gap: 8 },
  btnEditar: {
    flex: 2,
    borderWidth: 1.5,
    borderColor: '#1a6470',
    borderRadius: 10,
    paddingVertical: 9,
    alignItems: 'center',
  },
  btnEditarText: { color: '#1a6470', fontSize: 13, fontWeight: '700' },
  btnDestacar: {
    flex: 2,
    borderRadius: 10,
    paddingVertical: 9,
    alignItems: 'center',
    backgroundColor: '#c9a84c',
  },
  btnDestacarText: { color: '#fff', fontSize: 13, fontWeight: '700' },
  btnQuitarDestacada: {
    flex: 2,
    borderWidth: 1,
    borderColor: '#ccc',
    borderRadius: 10,
    paddingVertical: 9,
    alignItems: 'center',
  },
  btnQuitarDestacadaText: { color: '#888', fontSize: 12, fontWeight: '600' },
  btnBorrar: {
    flex: 1,
    borderWidth: 1.5,
    borderColor: '#c0392b',
    borderRadius: 10,
    paddingVertical: 9,
    alignItems: 'center',
  },
  btnBorrarText: { fontSize: 16 },

  // Modal
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  modalBox: {
    backgroundColor: '#fff',
    borderRadius: 20,
    padding: 24,
    width: '100%',
    maxWidth: 480,
  },
  modalTitulo: { fontSize: 18, fontWeight: '800', color: '#1a6470', marginBottom: 4 },
  modalSubtitulo: { fontSize: 13, color: '#888', marginBottom: 16 },
  modalLabel: { fontSize: 13, fontWeight: '600', marginBottom: 8 },
  modalInput: {
    borderWidth: 1,
    borderColor: '#dde8e9',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    minHeight: 80,
    marginBottom: 8,
  },
  contactoInputRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 8 },
  contactoInput: {
    flex: 1, backgroundColor: '#f5f5f5', borderRadius: 8, borderWidth: 1,
    paddingHorizontal: 10, paddingVertical: 8, fontSize: 13,
  },
  contactoLimpiar: { paddingHorizontal: 10, paddingVertical: 8 },
  contactoBadge: { fontSize: 12, marginBottom: 4 },
  contactoBadgeLink: { fontWeight: '700', textDecorationLine: 'underline' },
  duracionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 4 },
  duracionChip: {
    paddingHorizontal: 12, paddingVertical: 7, borderRadius: 20,
    borderWidth: 1.5, borderColor: '#ccc', backgroundColor: '#f5f5f5',
  },
  duracionChipActivo: { borderColor: '#1a6470', backgroundColor: '#e8f4f5' },
  duracionChipText: { fontSize: 13, color: '#666', fontWeight: '600' },
  duracionChipTextActivo: { color: '#1a6470' },
  modalHint: { fontSize: 12, color: '#aaa', marginBottom: 20, lineHeight: 17 },
  modalAcciones: { flexDirection: 'row', gap: 10 },
  modalCancelar: {
    flex: 1,
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: 'center',
  },
  modalCancelarText: { color: '#888', fontSize: 14, fontWeight: '600' },
  modalConfirmar: {
    flex: 2,
    backgroundColor: '#1a6470',
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: 'center',
  },
  modalConfirmarText: { color: '#fff', fontSize: 14, fontWeight: '700' },

  // Selección múltiple
  seleccionarBtn: {
    borderWidth: 1.5,
    borderColor: '#1a6470',
    borderRadius: 10,
    paddingVertical: 9,
    alignItems: 'center',
    marginBottom: 10,
  },
  seleccionarBtnActivo: { backgroundColor: '#1a6470' },
  seleccionarBtnTxt: { color: '#1a6470', fontSize: 13, fontWeight: '700' },

  cardSeleccionada: { borderWidth: 2.5, borderColor: '#1a6470' },
  checkboxOverlay: {
    position: 'absolute',
    top: 10,
    right: 10,
    zIndex: 10,
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 2,
    borderColor: '#1a6470',
    backgroundColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxOverlayActivo: { backgroundColor: '#1a6470' },
  checkboxIcon: { color: '#fff', fontSize: 14, fontWeight: '800' },

  // Barra de acciones masivas
  accionesBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: '#1a2e38',
    paddingHorizontal: 16,
    paddingVertical: 12,
    paddingBottom: 20,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -3 },
    shadowOpacity: 0.2,
    shadowRadius: 8,
    elevation: 16,
  },
  accionesBarTxt: { color: '#c9a84c', fontSize: 13, fontWeight: '700', flex: 1 },
  accionesBarBtns: { flexDirection: 'row', gap: 8 },
  accionBtn: { borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, alignItems: 'center', justifyContent: 'center' },
  accionBtnTxt: { color: '#fff', fontSize: 12, fontWeight: '700' },

  // Opciones de estado masivo
  estadoOpcionBtn: {
    borderWidth: 1.5,
    borderColor: '#dde8e9',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    marginBottom: 8,
  },
  estadoOpcionTxt: { fontSize: 15, fontWeight: '700', color: '#1a3a44' },
})

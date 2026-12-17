import { useEffect, useState, useRef, useCallback } from 'react'
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  TouchableOpacity,
  Platform,
  Alert,
  Linking,
  TextInput,
  Modal,
  FlatList,
  useWindowDimensions,
  Share,
} from 'react-native'
import { Image } from 'expo-image'
import { useLocalSearchParams, router } from 'expo-router'
import { Asset } from 'expo-asset'
import { supabase } from '../../lib/supabase'
import { VALERA_PHONE, VALERA_WA, TIPOS_CREDITO_LABEL, construirInfoCliente } from '../../lib/cita'
import { getUsuarioActual } from '../../lib/sesion'
import CompartirFormulario from '../../components/CompartirFormulario'
import { esPlusOMejor, esStaffSupervision, esAdmin, puedeVerPublicaciones, esAliado } from '../../lib/permisos'
import { esAdminPrincipal, NOMBRE_MARCA } from '../../lib/adminsPrincipales'
import { thumb, proxyImagen, imagenParaGaleria } from '../../lib/img'
import { rotarFotos, lotePublicacion, TOPE_LOTE, MINIMO_PARA_RECORTAR } from '../../lib/orden-fotos'
import {
  IdiomaFicha, tf, tipoOperacionLabel, formatPrecioLang, traducirFicha,
} from '../../lib/ficha-i18n'
import { enqueuePublicacion } from '../../lib/offline-queue'
import { ThumbImage } from '../../components/ThumbImage'
import { useVistaComo } from '../../lib/VistaComo'
import * as MediaLibrary from 'expo-media-library'
import { asegurarPermisoGaleria } from '../../lib/permiso-galeria'
import * as Clipboard from 'expo-clipboard'
import * as FileSystem from 'expo-file-system'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { usePullRefresh } from '../../hooks/usePullRefresh'
import { useNetworkStatus } from '../../hooks/useNetworkStatus'
import { OfflineBanner } from '../../components/OfflineBanner'
import { conReintentoData, generarIdemKey, conTimeout } from '../../lib/redIntentos'
import PropMapa from '../../components/PropMapa'
import { actualizarMisionesPorCategoria, registrarAccion } from '../../lib/gamification'
import { marcarDesbloqueada, estaDesbloqueada } from '../../lib/publicarUnlock'
import { fetchPublicacionesUsuario, explicarBloqueo, type PublicacionesData } from '../../lib/publicaciones'
import { actualizarWidgetMiDia } from '../../lib/widgetUpdate'
import { esCerrada, colorEstado } from '../../lib/estado-propiedad'
import { olvidarPropiedad } from '../../lib/queryClient'
import { abrirChatWhatsApp } from '../../lib/whatsapp'


type Propiedad = {
  id: string
  codigo: string
  titulo: string
  precio: number | null
  precio_anterior: number | null
  precio_actualizado_at: string | null
  direccion: string
  operacion: string | null
  tipo: string | null
  estado: string | null
  recamaras: number | null
  banos: number | null
  medios_banos: number | null
  m2: number | null
  m2_terreno: number | null
  estacionamientos: number | null
  descripcion: string | null
  created_by: string | null
  asesor_id: string | null
  exclusiva: boolean | null
  es_constructora: boolean | null
  nombre_constructora: string | null
  inmobiliaria_id: string | null
  inmobiliarias: { nombre: string; logo_url: string | null; exclusiva: boolean; es_aliada: boolean | null; comparte_catalogo: boolean | null } | null
  asesores: { nombre: string; inmobiliaria: string | null; telefono: string | null } | null
  lat: number | null
  lng: number | null
  video_url: string | null
  url_origen: string | null
  propiedad_imagenes: { url: string; orden: number }[]
}

type SubidoPor = { nombre: string; telefono: string | null; colorFicha: string | null }

type SimilarProp = {
  id: string; codigo: string; titulo: string; precio: number | null
  operacion: string | null; tipo: string | null
  recamaras: number | null; banos: number | null; m2: number | null
  direccion: string | null; imagen: string | null
}

type ClienteCRM = {
  id: string
  nombre: string
  telefono: string
  estado: string
  tipo_operacion?: 'venta' | 'renta' | null
  nivel_interes?: 'alto' | 'medio' | 'bajo' | null
  email?: string | null
  tipo_credito?: string | null
  presupuesto?: string | null
  zona_busqueda?: string | null
  num_personas?: string | null
  tiene_mascotas?: boolean | null
  detalle_mascotas?: string | null
  fecha_mudanza?: string | null
  problemas_poliza?: boolean | null
}

// TIPOS_CREDITO_LABEL, construirInfoCliente, VALERA_PHONE y VALERA_WA ahora
// viven en lib/cita.ts: desde que tambien se puede agendar desde la ficha del
// cliente, dos copias del mismo mensaje se habrian separado.

const GMAPS_KEY = 'AIzaSyCPML-wonbnHif1HswVfTk-ypInP1u94sE'


const ESTADOS_LABEL: Record<string, string> = {
  por_perfilar: 'Por perfilar',
  no_contesta: 'No contesta',
  cita_por_agendar: 'Cita por agendar',
  cita_agendada: 'Cita agendada',
  seguimiento_cierre: 'Seg. de cierre',
  compro: 'Apartó / Compró',
  descartado: 'Descartado',
}


function formatPrecio(precio: number | null) {
  if (precio == null) return 'Precio a consultar'
  return `$${precio.toLocaleString('es-MX')} MXN`
}

// Hace cuánto se publicó la propiedad en la página (a partir de created_at).
function publicadaHace(iso: string | null | undefined): string | null {
  if (!iso) return null
  const ms = Date.now() - new Date(iso).getTime()
  if (!Number.isFinite(ms) || ms < 0) return null
  const min = Math.floor(ms / 60000)
  if (min < 60) return min <= 1 ? 'hace un momento' : `hace ${min} minutos`
  const h = Math.floor(min / 60)
  if (h < 24) return h === 1 ? 'hace 1 hora' : `hace ${h} horas`
  const d = Math.floor(h / 24)
  if (d < 7) return d === 1 ? 'hace 1 día' : `hace ${d} días`
  if (d < 30) { const s = Math.floor(d / 7); return s === 1 ? 'hace 1 semana' : `hace ${s} semanas` }
  if (d < 365) { const m = Math.floor(d / 30); return m === 1 ? 'hace 1 mes' : `hace ${m} meses` }
  const a = Math.floor(d / 365); return a === 1 ? 'hace 1 año' : `hace ${a} años`
}

function capitalize(s: string | null) {
  if (!s) return ''
  return s.charAt(0).toUpperCase() + s.slice(1)
}


export default function DetallePropiedad() {
  // accion=fotos|pdf|pdf_en: llega desde Valeria ("mándame las fotos de VR-…")
  // y hace lo mismo que tocar el botón, con las mismas reglas.
  const { id, accion } = useLocalSearchParams<{ id: string; accion?: string }>()
  const { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } = useWindowDimensions()
  // Alto del carrusel principal. Se muestra la foto COMPLETA (contain), no una
  // franja recortada: en móvil el alto crece con el ancho para que una foto
  // horizontal entre entera; en web se acota para que no domine la pantalla.
  const heroH = Platform.OS === 'web'
    ? Math.min(SCREEN_HEIGHT * 0.62, 560)
    : Math.round(SCREEN_WIDTH * 0.82)
  const isOnline = useNetworkStatus()
  const queryClient = useQueryClient()
  const [imagenActual, setImagenActual] = useState(0)
  const [descargando, setDescargando] = useState(false)
  const [descargandoVideo, setDescargandoVideo] = useState(false)
  const [modalSeleccion, setModalSeleccion] = useState(false)
  const [preparandoSeleccion, setPreparandoSeleccion] = useState(false)
  const [seleccionadas, setSeleccionadas] = useState<Set<number>>(new Set())
  const [nota, setNota] = useState('')
  const [notaGuardada, setNotaGuardada] = useState('')
  const [guardandoNota, setGuardandoNota] = useState(false)
  const scrollRef = useRef<FlatList<any>>(null)
  const [lightboxVisible, setLightboxVisible] = useState(false)
  const [lightboxIndex, setLightboxIndex]     = useState(0)
  const [lightboxLoading, setLightboxLoading] = useState(false)
  // URLs cuya versión optimizada (thumb/render) falló al cargar: se reintenta
  // con la URL original sin transformar como respaldo.
  const [thumbFallidas, setThumbFallidas] = useState<Set<string>>(new Set())
  // Carrusel de "Opciones similares" (flechas en web).
  const similaresRef = useRef<ScrollView>(null)
  const similaresX = useRef(0)

  const { vistaComo } = useVistaComo()
  const { data: detalle, isLoading, isFetching, refetch } = useQuery({
    queryKey: vistaComo ? ['detalle-propiedad', id, vistaComo] : ['detalle-propiedad', id],
    queryFn: async () => {
      const { data: { session } } = await supabase.auth.getSession()
      const userId = session?.user?.id

      // Sesión fresca ANTES de leer: el mismo problema que ya se resolvió en
      // togglePublicacion() — si el usuario copia la descripción/fotos y se va
      // a pegarlas a Marketplace, al volver el token pudo expirar mientras la
      // app estaba en segundo plano, y el refresh interno de supabase-js se
      // cuelga a mitad del fetch (sobre todo en Android). Con
      // refetchOnMount:'always' eso disparaba justo al regresar, la consulta
      // tronaba y, si ya no quedaba caché de esta propiedad, la ficha completa
      // se reemplazaba por "No se pudo cargar la propiedad." — literalmente
      // "se desaparecía" en el peor momento, justo cuando ya se iba a marcar
      // como publicada.
      try {
        const expMs = (session?.expires_at ?? 0) * 1000
        if (session && expMs - Date.now() < 60_000) {
          await conTimeout(supabase.auth.refreshSession(), 8000).catch(() => {})
        }
      } catch { /* no bloquear la carga por esto */ }

      let nombreUsuario: string | null = null
      let rol: string | null = null
      // La marca de quien genera la ficha. Para el equipo es la nuestra; para
      // una inmobiliaria aliada es la SUYA, y si no han subido logo no va
      // ninguno: antes que colarles el nuestro, mejor sin logo.
      let marca: { nombre: string; logo_url: string | null } | null = null
      let miInmob: string | null = null
      if (userId) {
        const { data: miPerfil } = await supabase
          .from('profiles').select('nombre, role, inmobiliaria_id').eq('id', userId).maybeSingle()
        nombreUsuario = miPerfil?.nombre ?? null
        rol = miPerfil?.role ?? null
        miInmob = (miPerfil as any)?.inmobiliaria_id ?? null
        if (miInmob && (rol === 'aliado_admin' || rol === 'aliado_agente')) {
          const { data: ag } = await supabase
            .from('inmobiliarias').select('nombre, logo_url').eq('id', miInmob).maybeSingle()
          if (ag) marca = { nombre: ag.nombre, logo_url: ag.logo_url ?? null }
        }
      }
      rol = vistaComo ?? rol  // rol efectivo (admin "viendo como")

      const SELECT_PROPIEDAD = 'id, codigo, titulo, precio, precio_anterior, precio_actualizado_at, direccion, operacion, tipo, estado, recamaras, banos, medios_banos, m2, m2_terreno, estacionamientos, descripcion, created_at, created_by, asesor_id, exclusiva, es_constructora, nombre_constructora, inmobiliaria_id, video_url, url_origen, inmobiliarias(nombre, logo_url, exclusiva, es_aliada, comparte_catalogo), asesores(nombre, inmobiliaria, telefono), lat, lng, propiedad_imagenes(url, orden)'

      let { data, error } = await supabase.from('propiedades').select(SELECT_PROPIEDAD).eq('id', id).single()

      // Error de auth (token recién expirado, el refresh de arriba no alcanzó
      // a tiempo) → refrescar y reintentar UNA vez antes de rendirse.
      if (error && /jwt|token|expir|unauthor|not authenticated|no autenticado|401|403/i.test(error.message ?? '')) {
        try { await conTimeout(supabase.auth.refreshSession(), 8000) } catch { /* el reintento decide */ }
        ;({ data, error } = await supabase.from('propiedades').select(SELECT_PROPIEDAD).eq('id', id).single())
      }

      if (error) throw error

      const dataNormalizada = {
        ...data,
        inmobiliarias: Array.isArray((data as any).inmobiliarias) ? (data as any).inmobiliarias[0] ?? null : (data as any).inmobiliarias,
        asesores: Array.isArray((data as any).asesores) ? (data as any).asesores[0] ?? null : (data as any).asesores,
      }

      // Restricción: Prospectador/Nuevo no pueden ver propiedades de inmobiliarias exclusivas
      if (!esPlusOMejor(rol)) {
        const propiedadAny = dataNormalizada as unknown as Propiedad
        if (propiedadAny.exclusiva || propiedadAny.inmobiliarias?.exclusiva) {
          return { propiedad: null, subidoPor: null, nombreUsuario, rol, marca, miInmobiliariaId: null, sinAcceso: true as const }
        }
      }

      // Las propiedades en borrador (sin precio todavía) no se publican: nadie
      // fuera del staff debe poder verlas aunque entren con el link directo.
      if (dataNormalizada.estado === 'borrador' && !esStaffSupervision(rol)) {
        return { propiedad: null, subidoPor: null, nombreUsuario, rol, marca, miInmobiliariaId: null, sinAcceso: true as const }
      }

      let subidoPor: SubidoPor | null = null

      // Usar siempre el perfil del admin que creó la propiedad para coordinar citas
      if (dataNormalizada.created_by) {
        const { data: perfil } = await supabase
          .from('profiles').select('nombre, telefono, color_ficha').eq('id', dataNormalizada.created_by).maybeSingle()
        if (perfil) {
          // Ante un usuario normal, solo se nombra a las cuentas de la casa. Si la
          // subió un asesor con rol admin, se muestra la marca en vez de su nombre.
          // El teléfono no se toca: la cita y el WhatsApp siguen yendo a quien
          // corresponde. El staff ve siempre el nombre real.
          const ocultarNombre = !esStaffSupervision(rol) && !esAdminPrincipal(dataNormalizada.created_by)
          subidoPor = {
            nombre: ocultarNombre ? NOMBRE_MARCA : (perfil.nombre ?? 'Admin'),
            telefono: perfil.telefono ?? null,
            colorFicha: (perfil as any).color_ficha ?? null,
          }
        }
      }

      return { propiedad: dataNormalizada as unknown as Propiedad, subidoPor, nombreUsuario, rol, marca, miInmobiliariaId: miInmob ?? null, sinAcceso: false as const }
    },
    enabled: !!id,
    networkMode: 'offlineFirst',
    staleTime: 1000 * 60 * 5,
    // Siempre revalidar al abrir: con offlineFirst el caché se muestra al
    // instante y se corrige en segundo plano. Evita quedarse con una versión
    // vieja/parcial guardada (p. ej. una propiedad importada/editada después de
    // haberla cacheado: solo salía la 1a foto y sin descripción hasta cerrar
    // sesión, que era lo único que limpiaba el caché).
    refetchOnMount: 'always',
  })

  const { data: notaData } = useQuery({
    queryKey: ['nota-propiedad', id],
    queryFn: async () => {
      const { data: { session } } = await supabase.auth.getSession()
      const userId = session?.user?.id
      if (!userId) return { contenido: '' }
      const { data } = await supabase
        .from('notas_propiedad').select('contenido')
        .eq('propiedad_id', id).eq('user_id', userId).maybeSingle()
      return { contenido: data?.contenido ?? '' }
    },
    enabled: !!id,
    networkMode: 'offlineFirst',
    staleTime: 1000 * 60 * 5,
  })

  const propiedad = detalle?.propiedad ?? null
  const subidoPor = detalle?.subidoPor ?? null
  const nombreUsuario = detalle?.nombreUsuario ?? null
  // La marca que va en la ficha: la de SU inmobiliaria si es una cuenta
  // aliada, la nuestra si es del equipo. Null = equipo Valera.
  const marcaAliado = detalle?.marca ?? null
  const rol = detalle?.rol ?? null
  // Solo puede editar/borrar lo que es de SU agencia — lo mismo que ya
  // exige la base (RLS de propiedades_update_aliado/propiedades_delete_aliado).
  const esMiPropiedadAliado = esAliado(rol) && detalle?.miInmobiliariaId != null
    && propiedad?.inmobiliaria_id === detalle?.miInmobiliariaId
  const { refreshControl } = usePullRefresh(refetch)
  const esStaff = esStaffSupervision(rol)

  // Registra la vista de la propiedad para el algoritmo de "nunca vistas primero".
  // Se dispara una vez por montaje (cuando la propiedad carga).
  useEffect(() => {
    if (!id || !propiedad) return
    supabase.rpc('registrar_vista_propiedad', { p_propiedad_id: id }).then(() => {}, () => {})
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!propiedad])

  // Lista COMPLETA de fotos, pedida directo a la base al momento de usarla.
  // El detalle se siembra desde el listado con SOLO la portada (para abrir al
  // instante); si el usuario genera el PDF o descarga fotos antes de que el
  // refetch complete (o si falló por red), propiedad_imagenes trae 1 sola foto
  // y el PDF/la descarga salían con una única imagen. Si esta consulta falla,
  // se usa lo que haya en cache (mejor 1 foto que nada).
  async function obtenerImagenesCompletas(): Promise<{ url: string; orden: number }[]> {
    try {
      const { data } = await conTimeout(
        supabase.from('propiedad_imagenes').select('url, orden').eq('propiedad_id', id).order('orden'),
        10_000,
      )
      if (data && data.length > 0) {
        // Sincronizar el cache del detalle para que la galería/modal también
        // muestren todas las fotos aunque el refetch original haya fallado.
        queryClient.setQueryData(['detalle-propiedad', id], (old: any) =>
          old?.propiedad ? { ...old, propiedad: { ...old.propiedad, propiedad_imagenes: data } } : old)
        return data as { url: string; orden: number }[]
      }
    } catch { /* sin red: usar el cache */ }
    return [...(propiedad?.propiedad_imagenes ?? [])].sort((a, b) => a.orden - b.orden)
  }

  /**
   * ¿Esta persona ya publicó ESTA propiedad?
   *
   * El contador de la pantalla (vecesPublicada) sale de una consulta que se
   * vuelve a pedir COMPLETA cada vez que se abre una propiedad: todas las
   * publicaciones de la persona, paginadas de mil en mil (2,092 filas en el
   * usuario más activo, 17 usuarios arriba de 500). Mientras no llega, el mapa
   * viene vacío y `vecesPublicada` vale 0, que la app lee como "no la he
   * publicado" y recorta el lote de fotos.
   *
   * O sea que quien ya había publicado y le tocaban TODAS las fotos recibía
   * nomás 20 si tocaba "Guardar todas" antes de que esa consulta terminara.
   * Eso es el "a veces no me bajan todas": no dependía de la propiedad, sino
   * de si la consulta había alcanzado a llegar.
   *
   * Aquí se pregunta por esta propiedad y esta persona nada más —una fila— así
   * que responde al instante incluso con mala señal. Si tampoco responde, se
   * usa lo que haya en pantalla, que es lo que se hacía antes.
   */
  async function yaLaPubliqueYo(): Promise<boolean> {
    if (vecesPublicada > 0) return true
    if (!uid || !id) return false
    try {
      const { data } = await conTimeout(
        supabase.from('propiedad_publicacion')
          .select('veces_publicada')
          .eq('propiedad_id', id)
          .eq('user_id', uid)
          .maybeSingle(),
        8_000,
      )
      return (data?.veces_publicada ?? 0) > 0
    } catch {
      return false
    }
  }

  // Admin/Supervisor: quiénes publicaron esta propiedad y cuántas veces
  const { data: publicadores } = useQuery({
    queryKey: ['publicadores-propiedad', id],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_publicadores_propiedad', { p_propiedad_id: id })
      if (error) return [] as { user_id: string; nombre: string; veces: number }[]
      return (data ?? []) as { user_id: string; nombre: string; veces: number }[]
    },
    // La función SQL exige admin o supervisor. Con esStaff entraban también
    // asesor y gerente, que recibían "Access denied" en silencio. No se toca el
    // permiso de la base: simplemente no se pide cuando el rol no puede verlo.
    enabled: !!id && puedeVerPublicaciones(rol),
    staleTime: 1000 * 30,
  })

  // Opciones similares: misma zona (proximidad), precio y características.
  const { data: similares } = useQuery({
    queryKey: ['similares', id, esPlusOMejor(rol)],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('propiedades_similares', {
        p_id: id, p_incluir_exclusivas: esPlusOMejor(rol), p_limit: 10,
      })
      if (error) return [] as SimilarProp[]
      return (data ?? []) as SimilarProp[]
    },
    enabled: !!id && !!propiedad,
    staleTime: 1000 * 60 * 5,
  })

  // Clientes del agente a los que "les sirve" esta propiedad (matching por
  // operación, presupuesto y zona). Estilo Idealista/Zillow: "esta casa le
  // sirve a Juan" — para que el agente la mande de inmediato a quien encaja.
  const { data: clientesMatch } = useQuery({
    queryKey: ['clientes-match', propiedad?.id],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('clientes_para_propiedad', {
        p_propiedad_id: propiedad!.id,
      })
      if (error) return [] as { id: string; nombre: string; telefono: string | null }[]
      return (data ?? []) as { id: string; nombre: string; telefono: string | null }[]
    },
    enabled: !!propiedad?.id,
    staleTime: 1000 * 60 * 2,
  })

  // Sin permiso para ver esta propiedad (inmobiliaria exclusiva) → volver al listado
  useEffect(() => {
    if (detalle?.sinAcceso) {
      router.replace('/(prospectador)/propiedades')
    }
  }, [detalle?.sinAcceso])

  // Sincronizar nota desde caché cuando carga
  useEffect(() => {
    if (notaData?.contenido !== undefined) {
      setNota(notaData.contenido)
      setNotaGuardada(notaData.contenido)
    }
  }, [notaData?.contenido])

  // Modal selección de cliente para cita
  const [modalCitaVisible, setModalCitaVisible] = useState(false)
  const [clientesCRM, setClientesCRM] = useState<ClienteCRM[]>([])
  const [busquedaCliente, setBusquedaCliente] = useState('')
  const [loadingClientes, setLoadingClientes] = useState(false)
  const [mostrarFormNuevo, setMostrarFormNuevo] = useState(false)
  const [nuevoNombre, setNuevoNombre] = useState('')
  const [nuevoTelefono, setNuevoTelefono] = useState('')
  const [guardandoCliente, setGuardandoCliente] = useState(false)
  const [solicitandoDiseno, setSolicitandoDiseno] = useState(false)
  // Tokens de diseño: se necesita 1 para pedir un diseño. Se compran (100 coins,
  // máx 2/día) o se ganan en cofres.
  const [disenoTokens, setDisenoTokens] = useState<number | null>(null)
  const [modalDiseno, setModalDiseno] = useState(false)
  const [comprandoDiseno, setComprandoDiseno] = useState(false)

  const cargarDisenoTokens = useCallback(async () => {
    try {
      const { data: { user } } = await getUsuarioActual()
      if (!user) return
      const { data } = await supabase.from('user_stats').select('disenos_tokens').eq('id', user.id).maybeSingle()
      setDisenoTokens((data as any)?.disenos_tokens ?? 0)
    } catch { /* sin red: se reintenta al abrir el modal */ }
  }, [])
  useEffect(() => { cargarDisenoTokens() }, [cargarDisenoTokens])
  const [generandoPDF, setGenerandoPDF] = useState(false)
  const [descripcionCopiada, setDescripcionCopiada] = useState(false)
  const [origenCopiado, setOrigenCopiado] = useState(false)
  const [togglingPublicacion, setTogglingPublicacion] = useState(false)
  const [uid, setUid] = useState<string | null>(null)
  // El botón de publicar de DENTRO usa exactamente la misma fuente que el de FUERA
  // (el listado): la query 'publicaciones-usuario'. Así el conteo es DERIVADO (una
  // sola fuente de verdad) y ya no puede quedar "pegado" el estado de la propiedad
  // anterior (bug del "ya publicada 1/10"). Antes usaba estado local + cargarPublicacion.
  // Misma queryKey que el listado → MISMA caché. Por eso la implementación es
  // compartida (lib/publicaciones.ts): cuando esta pantalla tenía su propia
  // versión sin paginar, al abrir una propiedad sobrescribía en caché el mapa
  // completo del listado con solo las primeras 1000 filas y reaparecía el bug
  // de "Sin publicar" en usuarios con más de 1000 publicaciones.
  const { data: pubData } = useQuery<PublicacionesData>({
    queryKey: ['publicaciones-usuario', uid],
    queryFn: () => fetchPublicacionesUsuario(uid!),
    enabled: !!uid,
    staleTime: 0, gcTime: 0, networkMode: 'offlineFirst', refetchOnWindowFocus: false,
  })
  const vecesPublicada = pubData?.publicacionesMap?.[id as string] ?? 0
  const fechaPublicacion = pubData?.publicacionFechasMap?.[id as string] ?? null
  const [deshaciendoPub, setDeshaciendoPub] = useState(false)

  // Modal "Registrar con constructora"
  const [modalConstructoraVisible, setModalConstructoraVisible] = useState(false)
  const [regNombre, setRegNombre] = useState('')
  const [regTelefono, setRegTelefono] = useState('')
  const [regCorreo, setRegCorreo] = useState('')
  const [registrandoConstructora, setRegistrandoConstructora] = useState(false)

  // Paso 2: selección de fecha/hora de la cita
  const [clienteParaCita, setClienteParaCita] = useState<ClienteCRM | null>(null)
  const [pasoCita, setPasoCita] = useState<'seleccion' | 'fecha'>('seleccion')
  const [fechaCita, setFechaCita] = useState<Date>(new Date())

  function cerrarModalCita() {
    setModalCitaVisible(false)
    setPasoCita('seleccion')
  }

  // Cargar el uid una vez (para la query de publicaciones, misma que el listado).
  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => setUid(session?.user?.id ?? null))
  }, [])

  // Si esta propiedad ya está publicada, desbloquear (antes lo hacía cargarPublicacion).
  useEffect(() => {
    if (vecesPublicada > 0) marcarDesbloqueada(id as string)
  }, [vecesPublicada, id])

  useEffect(() => {
    if (!id) return
    const timer = setTimeout(() => { if (isOnline) registrarActividad('vista') }, 30_000)
    return () => clearTimeout(timer)
  }, [id, isOnline])

  // Registrar vista para el algoritmo de propiedades personalizadas.
  // Fire-and-forget: no bloquea la UI ni muestra error al usuario.
  useEffect(() => {
    if (!id || !isOnline) return
    supabase.rpc('registrar_vista_propiedad', { p_propiedad_id: id }).then(() => {})
  }, [id])

  // Resetear estado de carga al cambiar de imagen en el lightbox
  useEffect(() => {
    if (lightboxVisible) setLightboxLoading(true)
  }, [lightboxIndex, lightboxVisible])

  // Teclado para lightbox en web
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined' || !lightboxVisible) return
    const len = propiedad?.propiedad_imagenes?.length ?? 0
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape')      setLightboxVisible(false)
      if (e.key === 'ArrowRight')  setLightboxIndex(i => Math.min(len - 1, i + 1))
      if (e.key === 'ArrowLeft')   setLightboxIndex(i => Math.max(0, i - 1))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [lightboxVisible, propiedad])

  async function togglePublicacion() {
    // getSession() es local (no cuelga sin red); getUser() hace un round-trip.
    const { data: { session } } = await supabase.auth.getSession()
    const user = session?.user
    if (!user) return

    if (!estaDesbloqueada(id as string)) {
      const msg = 'Para marcarla como publicada, primero copia la descripción o descarga las imágenes de esta propiedad.'
      if (Platform.OS === 'web') window.alert(msg)
      else Alert.alert('Primero prepara la propiedad', msg, [{ text: 'Entendido' }])
      return
    }

    if (vecesPublicada >= 10) {
      // Mismo texto que cuando lo frena el servidor: el aviso no debe cambiar
      // según dónde se detecte el tope.
      const { titulo, mensaje } = explicarBloqueo({ error: 'limite' })
      if (Platform.OS === 'web') window.alert(`${titulo}\n\n${mensaje}`)
      else Alert.alert(titulo, mensaje)
      return
    }

    setTogglingPublicacion(true)

    // Mismo diseño robusto que el botón del listado: la publicación NUNCA se
    // pierde (si la red falla se ENCOLA con el mismo idem key y se envía sola
    // al reconectar — la RPC es idempotente, no puede duplicar) y el spinner
    // SIEMPRE se limpia (try/finally).
    const idemKey = generarIdemKey()
    const exito = (veces: number, fecha?: string | null) => {
      actualizarMisionesPorCategoria(user.id, 'propiedad').catch(() => {})
      actualizarProgresoTareasPublicar(user.id)
      actualizarWidgetMiDia().catch(() => {})
      // Actualización optimista exacta: igual que publicarPropiedad() en propiedades.tsx.
      // Solo toca ESTA propiedad en el mapa; no depende de que el refetch llegue
      // con la sesión en buen estado (en iOS el refresh de token puede solaparse).
      queryClient.setQueryData<PublicacionesData>(
        ['publicaciones-usuario', user.id],
        (old) => ({
          publicacionesMap: { ...(old?.publicacionesMap ?? {}), [id as string]: veces },
          publicacionFechasMap: { ...(old?.publicacionFechasMap ?? {}), ...(fecha ? { [id as string]: fecha } : {}) },
        })
      )
      // Refetch eventual para confirmar el estado real del servidor.
      queryClient.invalidateQueries({ queryKey: ['publicaciones-usuario', user.id], exact: true })
      // Actualizar el conteo de publicadores para que el badge "NADIE LO HA PUBLICADO"
      // desaparezca inmediatamente sin esperar los 15 min de staleTime.
      queryClient.invalidateQueries({ queryKey: ['publicaciones-conteo'] })
    }
    const encolar = async () => {
      await enqueuePublicacion(id as string, idemKey, user.id).catch(() => {})
      // Optimista: se refleja ya en la MISMA query que el listado; la cola lo hace
      // real al reconectar.
      queryClient.setQueryData<PublicacionesData>(
        ['publicaciones-usuario', user.id],
        (old) => ({
          publicacionesMap: { ...(old?.publicacionesMap ?? {}), [id as string]: vecesPublicada + 1 },
          publicacionFechasMap: { ...(old?.publicacionFechasMap ?? {}), [id as string]: new Date().toISOString() },
        })
      )
      const msg = 'La conexión está inestable. Tu publicación quedó guardada y se registrará sola en cuanto haya señal — no necesitas volver a intentar.'
      if (Platform.OS === 'web') window.alert(`Publicación pendiente: ${msg}`)
      else Alert.alert('Publicación pendiente', msg)
    }

    try {
      // Sesión fresca ANTES de llamar (token expirado tras background en
      // Android colgaba el refresh interno de supabase-js a mitad de la RPC).
      try {
        const expMs = (session.expires_at ?? 0) * 1000
        if (expMs - Date.now() < 60_000) {
          await conTimeout(supabase.auth.refreshSession(), 8000).catch(() => {})
        }
      } catch { /* no bloquear */ }

      const llamar = () => conReintentoData<{ ok: boolean; error?: string; veces_publicada?: number; fecha_publicacion?: string }>(
        (signal) => supabase.rpc('publicar_propiedad_atomico', { p_propiedad_id: id, p_idem_key: idemKey }).abortSignal(signal),
        { intentos: 2, timeoutMs: 12_000 },
      )
      let { ok, data, errorMsg } = await llamar()

      // Error de auth → refrescar sesión y reintentar UNA vez (idempotente).
      if (!ok && errorMsg && /jwt|token|expir|unauthor|not authenticated|no autenticado|401|403/i.test(errorMsg)) {
        try { await conTimeout(supabase.auth.refreshSession(), 8000) } catch { /* el reintento decide */ }
        ;({ ok, data, errorMsg } = await llamar())
      }

      // Timeout sin respuesta: la escritura pudo llegar igual. Verificar.
      if (!ok && !errorMsg) {
        try {
          const { data: chk } = await conTimeout(
            supabase.from('propiedad_publicacion')
              .select('veces_publicada, fecha_publicacion')
              .eq('propiedad_id', id).eq('user_id', user.id).maybeSingle(),
            8000,
          )
          if (chk && (chk.veces_publicada ?? 0) > vecesPublicada) {
            exito(chk.veces_publicada!, chk.fecha_publicacion)
            return
          }
        } catch { /* la verificación también falló: sigue el flujo */ }
      }

      if (ok && data?.ok) {
        exito(data.veces_publicada ?? vecesPublicada + 1, data.fecha_publicacion)
        return
      }
      if (ok && data && data.ok === false) {
        // Error de negocio del servidor: reintentar no ayuda, así que en vez
        // de un reintento lo que toca es EXPLICAR.
        //
        // Antes salía la palabra clave cruda del servidor —"No se pudo
        // publicar: saturada"— que no le dice nada a nadie: ni qué pasó, ni
        // por qué, ni qué hacer. La función ya devuelve los números (cuántas
        // van, cuántas personas, desde cuándo se libera); solo faltaba usarlos.
        const { titulo, mensaje } = explicarBloqueo(data)
        if (Platform.OS === 'web') window.alert(`${titulo}\n\n${mensaje}`)
        else Alert.alert(titulo, mensaje)
        return
      }
      // Red/timeout/error transitorio → encolar (nunca se pierde).
      await encolar()
      return
    } finally {
      setTogglingPublicacion(false)
    }
  }

  // Actualiza el progreso de tareas "publicar_propiedades" tras una publicación
  // exitosa. En segundo plano y a prueba de fallos: nunca bloquea el botón.
  async function actualizarProgresoTareasPublicar(userId: string) {
    try {
      const { count } = await supabase
        .from('propiedad_publicacion')
        .select('*', { count: 'exact', head: true })
        .eq('user_id', userId)
        .gt('veces_publicada', 0)

      const totalPublicadas = count ?? 0

      const { data: asigs } = await supabase
        .from('tarea_asignaciones')
        .select('id, tarea:tareas!inner(tipo, meta_cantidad)')
        .eq('user_id', userId)
        .eq('completada', false)
        .eq('tareas.tipo', 'publicar_propiedades')

      for (const a of (asigs ?? []) as any[]) {
        const meta = a.tarea?.meta_cantidad ?? 1
        const completada = totalPublicadas >= meta
        await supabase
          .from('tarea_asignaciones')
          .update({
            progreso: Math.min(totalPublicadas, meta),
            completada,
            completada_at: completada ? new Date().toISOString() : null,
          })
          .eq('id', a.id)
      }
    } catch { /* mejor perder el tick de la tarea que romper la publicación */ }
  }

  async function deshacerPublicacion() {
    if (vecesPublicada <= 0 || deshaciendoPub) return

    const msg = `Esto deshará tu ÚLTIMA publicación y el contador quedará en ${vecesPublicada - 1}/10.\n\nÚsalo SOLO si le diste click a "Publicar" por error. También se restarán los puntos ganados por esa publicación (-10 XP, -2 coins).`
    const confirmado = Platform.OS === 'web'
      ? window.confirm(`¿Deshacer última publicación?\n\n${msg}`)
      : await new Promise<boolean>((res) => {
          Alert.alert('¿Deshacer última publicación?', msg, [
            { text: 'Cancelar', style: 'cancel', onPress: () => res(false) },
            { text: 'Sí, fue un error', style: 'destructive', onPress: () => res(true) },
          ])
        })
    if (!confirmado) return

    setDeshaciendoPub(true)
    const { data, error } = await supabase.rpc('despublicar_propiedad', { p_propiedad_id: id })
    const resp = data as { ok: boolean; veces_publicada?: number; fecha_publicacion?: string | null } | null

    if (!error && resp?.ok) {
      const nuevas = resp.veces_publicada ?? 0
      const { data: { session: sesActual } } = await supabase.auth.getSession()
      const uidActual = sesActual?.user?.id
      if (uidActual) {
        queryClient.setQueryData<PublicacionesData>(
          ['publicaciones-usuario', uidActual],
          (old) => {
            const mapa = { ...(old?.publicacionesMap ?? {}) }
            if (nuevas > 0) mapa[id as string] = nuevas
            else delete mapa[id as string]
            return { publicacionesMap: mapa, publicacionFechasMap: { ...(old?.publicacionFechasMap ?? {}) } }
          }
        )
        queryClient.invalidateQueries({ queryKey: ['publicaciones-usuario', uidActual], exact: true })
        queryClient.invalidateQueries({ queryKey: ['publicaciones-conteo'] })
      }
    } else {
      const errMsg = 'No se pudo deshacer la publicación. Intenta de nuevo.'
      if (Platform.OS === 'web') window.alert(errMsg)
      else Alert.alert('Error', errMsg)
    }
    setDeshaciendoPub(false)
  }

  async function guardarNota() {
    const { data: { user } } = await getUsuarioActual()
    if (!user) return
    setGuardandoNota(true)
    const { error } = await supabase
      .from('notas_propiedad')
      .upsert({ propiedad_id: id, user_id: user.id, contenido: nota, updated_at: new Date().toISOString() })
    setGuardandoNota(false)
    if (!error) setNotaGuardada(nota)
  }

  async function registrarActividad(tipo: 'vista' | 'descarga') {
    const { data: { user } } = await getUsuarioActual()
    if (!user) return
    await supabase.from('propiedad_actividad').insert({ propiedad_id: id, user_id: user.id, tipo })
  }

  // ── Enviar la ficha al cliente por WhatsApp ────────────────────────────────
  // Se manda el ENLACE público de la ficha (no un archivo): WhatsApp no permite
  // adjuntar archivos desde un link, solo texto. El enlace se ve con preview,
  // siempre está actualizado y no ocupa almacenamiento.
  const [modalEnviar, setModalEnviar] = useState(false)
  const [modalFormulario, setModalFormulario] = useState(false)
  const [clientesEnviar, setClientesEnviar] = useState<{ id: string; nombre: string; telefono: string | null }[]>([])
  const [cargandoClientes, setCargandoClientes] = useState(false)
  const [buscaCliente, setBuscaCliente] = useState('')
  // Idioma de la ficha (PDF y link). Opcional: arranca en español; con un toque
  // se cambia a inglés y afecta tanto el PDF como el link que se comparte.
  const [idiomaFicha, setIdiomaFicha] = useState<IdiomaFicha>('es')

  const accionHecha = useRef<string | null>(null)
  useEffect(() => {
    if (!accion || !propiedad || !uid || accionHecha.current === `${id}:${accion}`) return
    accionHecha.current = `${id}:${accion}`
    router.setParams({ accion: '' } as any)
    if (accion === 'fotos') descargarImagenes()
    else if (accion === 'pdf' || accion === 'pdf_en') {
      const lang: IdiomaFicha = accion === 'pdf_en' ? 'en' : 'es'
      setIdiomaFicha(lang)
      generarFichaPDF(lang)
    }
  }, [accion, propiedad, uid, id])

  async function abrirEnviarCliente() {
    setModalEnviar(true)
    setBuscaCliente('')
    setCargandoClientes(true)
    try {
      const { data: { user } } = await getUsuarioActual()
      if (!user) { setCargandoClientes(false); return }
      const { data } = await supabase
        .from('clientes')
        .select('id, nombre, telefono')
        .eq('responsable_id', user.id)
        .order('nombre')
      setClientesEnviar((data ?? []) as any)
    } catch { /* sin red */ } finally {
      setCargandoClientes(false)
    }
  }

  async function enviarACliente(c: { nombre: string; telefono: string | null }) {
    if (!propiedad) return
    const tel = (c.telefono ?? '').replace(/\D/g, '')
    if (!tel) return
    const en = idiomaFicha === 'en'

    // Si se manda en inglés: dejar la traducción LISTA en la base ANTES de abrir
    // WhatsApp, para que la vista previa del link (que la lee el robot de
    // WhatsApp al instante) ya salga en inglés y no en español.
    let tituloTxt = propiedad.titulo
    if (en) {
      const tr = await traducirFicha(propiedad.codigo)
      if (tr?.titulo_en) tituloTxt = tr.titulo_en
    }

    const link = `https://valeraapp.valerarealestate.com/ficha/${propiedad.codigo}${en ? '?lang=en' : ''}`
    // Saludo genérico a propósito: el mensaje NO lleva el nombre del cliente.
    // El chat ya es de esa persona, así que nombrarla sobraba (y si el nombre
    // estaba capturado raro en el CRM, se veía mal en el mensaje).
    const msg = en
      ? `Hi, I'd like to share this property with you:\n\n${tituloTxt}\n${formatPrecioLang(propiedad.precio, 'en')}\n\n${link}`
      : `Hola, te comparto esta propiedad:\n\n${tituloTxt}\n${formatPrecio(propiedad.precio)}\n\n${link}`
    abrirChatWhatsApp(`https://wa.me/52${tel}?text=${encodeURIComponent(msg)}`)
    setModalEnviar(false)
  }

  // Compartir el link de la propiedad (share nativo o copiar en web).
  async function compartirLinkFicha() {
    if (!propiedad) return
    const link = `https://valeraapp.valerarealestate.com/ficha/${propiedad.codigo}`
    const msg = `${propiedad.titulo}\n${formatPrecio(propiedad.precio)}\n\n${link}`
    if (Platform.OS === 'web') {
      // En web/PC: copiar el link directo (sin el diálogo del sistema con la
      // vista previa/imagen, que no gusta en escritorio).
      try {
        await navigator.clipboard.writeText(link)
        Alert.alert('Link copiado', 'El link de la propiedad se copió al portapapeles.')
      } catch {
        try { (window as any).prompt('Copia el link de la propiedad:', link) } catch { /* no-op */ }
      }
    } else {
      try { await Share.share({ message: msg, url: link }) } catch { /* cancelado */ }
    }
  }

  // XP por descargar: se otorga UNA sola vez cuando la descarga se completó,
  // NO por cada imagen.
  async function premiarDescarga() {
    // Una cuenta aliada no juega: descargar fotos/ficha de SU propiedad (o
    // de una del catálogo compartido) no regala XP.
    if (esAliado(rol)) return
    try {
      const { data: { user } } = await getUsuarioActual()
      if (user) registrarAccion(user.id, 'descargar_propiedad').catch(() => {})
    } catch { /* no-op */ }
  }

  async function guardarVideoEnGaleria() {
    if (!propiedad?.video_url) return
    if (Platform.OS === 'web') { Linking.openURL(propiedad.video_url); return }
    // Mismo trato que las fotos: explicar antes y ofrecer los Ajustes. Antes
    // decia 'activa el acceso' sin decir donde, que es un callejon sin salida.
    if (!(await asegurarPermisoGaleria('el video'))) return
    setDescargandoVideo(true)
    try {
      const ext = propiedad.video_url.split('?')[0].split('.').pop() ?? 'mp4'
      const localUri = `${FileSystem.cacheDirectory}valera_prop_${propiedad.id}.${ext}`
      const dl = FileSystem.createDownloadResumable(propiedad.video_url, localUri)
      const result = await dl.downloadAsync()
      if (!result?.uri) throw new Error('Descarga fallida')
      await MediaLibrary.saveToLibraryAsync(result.uri)
      Alert.alert('¡Guardado!', 'El video se guardó en tu galería.')
    } catch (e: any) {
      Alert.alert('Error', e.message ?? 'No se pudo descargar el video.')
    } finally {
      setDescargandoVideo(false)
    }
  }

  async function compartirVideo() {
    if (!propiedad?.video_url) return
    if (Platform.OS === 'web') { Linking.openURL(propiedad.video_url); return }
    setDescargandoVideo(true)
    try {
      const ext = propiedad.video_url.split('?')[0].split('.').pop() ?? 'mp4'
      const localUri = `${FileSystem.cacheDirectory}valera_share_${propiedad.id}.${ext}`
      const info = await FileSystem.getInfoAsync(localUri)
      if (!info.exists) {
        const dl = FileSystem.createDownloadResumable(propiedad.video_url, localUri)
        const result = await dl.downloadAsync()
        if (!result?.uri) throw new Error('Descarga fallida')
      }
      const ShareLib = await import('expo-sharing')
      const ok = await ShareLib.isAvailableAsync()
      if (ok) {
        await ShareLib.shareAsync(localUri, { mimeType: 'video/mp4', dialogTitle: propiedad.titulo ?? 'Video' })
      } else {
        Linking.openURL(propiedad.video_url)
      }
    } catch (e: any) {
      Alert.alert('Error', e.message ?? 'No se pudo compartir el video.')
    } finally {
      setDescargandoVideo(false)
    }
  }

  // Abrir el anuncio original. En web se abre en pestaña nueva para no perder
  // la ficha; en el teléfono lo manda al navegador.
  function abrirUrlOrigen() {
    const u = propiedad?.url_origen
    if (!u) return
    if (Platform.OS === 'web' && typeof window !== 'undefined') window.open(u, '_blank')
    else Linking.openURL(u).catch(() => {})
  }

  const [borrandoPropiedad, setBorrandoPropiedad] = useState(false)

  async function ejecutarBorradoAliado() {
    if (!propiedad) return
    setBorrandoPropiedad(true)
    try {
      const { error: errorImagenes } = await supabase.from('propiedad_imagenes').delete().eq('propiedad_id', propiedad.id)
      if (errorImagenes) throw errorImagenes
      const { error } = await supabase.from('propiedades').delete().eq('id', propiedad.id)
      if (error) throw error
      // El listado (prospectador-propiedades) tiene staleTime de 5 min y no
      // refresca al enfocar: sin esto, la propiedad borrada seguía
      // apareciendo ahí aunque ya no existiera en la base.
      //
      // olvidarPropiedad en vez de invalidar: la quita de la lista al
      // instante (invalidar vuelve a bajar las ~1500 filas para borrar una)
      // y ademas tira la ficha guardada en disco, que si no seguia
      // abriendose desde el link aunque la propiedad ya no exista.
      olvidarPropiedad(propiedad.id)
      router.replace('/(prospectador)/propiedades')
    } catch (e: any) {
      const msg = 'No se pudo eliminar: ' + (e?.message ?? 'intenta de nuevo.')
      if (Platform.OS === 'web') window.alert(msg)
      else Alert.alert('Error', msg)
    } finally {
      setBorrandoPropiedad(false)
    }
  }

  function confirmarBorradoAliado() {
    if (!propiedad) return
    const titulo = propiedad.titulo ?? propiedad.codigo ?? 'esta propiedad'
    if (Platform.OS === 'web') {
      if (window.confirm(`¿Eliminar "${titulo}"? Esta acción no se puede deshacer.`)) ejecutarBorradoAliado()
    } else {
      Alert.alert('Eliminar propiedad', `¿Eliminar "${titulo}"? Esta acción no se puede deshacer.`, [
        { text: 'Cancelar', style: 'cancel' },
        { text: 'Eliminar', style: 'destructive', onPress: ejecutarBorradoAliado },
      ])
    }
  }

  async function copiarUrlOrigen() {
    const u = propiedad?.url_origen
    if (!u) return
    if (Platform.OS === 'web') {
      try { await navigator.clipboard.writeText(u) } catch { /* ignorar */ }
    } else {
      await Clipboard.setStringAsync(u)
    }
    setOrigenCopiado(true)
    setTimeout(() => setOrigenCopiado(false), 2000)
  }

  async function copiarDescripcion() {
    if (!propiedad?.descripcion) return
    // SE COPIA TAL CUAL ESTA GUARDADA. Sin IA y sin reacomodos.
    //
    // Aqui hubo dos cosas y las dos se retiraron:
    //  1. Un banco de versiones reescritas por IA (24/nov/2026): el 17%
    //     afirmaba amenidades que la propiedad no tiene y nadie las revisaba,
    //     porque se copiaban ya sustituidas.
    //  2. Un reacomodo de los parrafos que ya estaban escritos, para que
    //     Facebook no marcara duplicado (27/nov/2026, a peticion del equipo:
    //     "da mucho error").
    //
    // Lo que se publica es, desde hoy, exactamente lo que dice la propiedad.
    // El efecto conocido y aceptado: la misma propiedad la publican 8.3
    // personas en promedio (maximo medido: 58) y Marketplace puede volver a
    // marcarlas como duplicadas. Si eso estorba, la salida NO es reescribir el
    // texto solo: es escribir descripciones distintas en la propiedad.
    const texto = `ID: ${propiedad.codigo}\n\n${propiedad.descripcion}`
    if (Platform.OS === 'web') {
      try { await navigator.clipboard.writeText(texto) } catch { /* ignorar */ }
    } else {
      await Clipboard.setStringAsync(texto)
    }
    marcarDesbloqueada(propiedad.id)
    setDescripcionCopiada(true)
    setTimeout(() => setDescripcionCopiada(false), 2000)
  }

  // IA: genera una descripción para publicar (única en cada clic) y la copia.
  async function copiarTexto(texto: string) {
    if (Platform.OS === 'web') {
      try { await navigator.clipboard.writeText(texto) } catch { /* ignorar */ }
    } else {
      await Clipboard.setStringAsync(texto)
    }
  }
  async function getLogoBase64(): Promise<string> {
    try {
      if (Platform.OS === 'web') {
        const logoModule = require('../../assets/logo-recortado.png')
        const uri = typeof logoModule === 'string' ? logoModule : (logoModule?.uri ?? '')
        if (!uri) return ''
        try {
          const res = await fetch(uri)
          const blob = await res.blob()
          return await new Promise<string>((resolve, reject) => {
            const reader = new FileReader()
            reader.onloadend = () => resolve(reader.result as string)
            reader.onerror = reject
            reader.readAsDataURL(blob)
          })
        } catch {
          return uri
        }
      }
      const asset = Asset.fromModule(require('../../assets/logo-recortado.png'))
      await asset.downloadAsync()
      if (!asset.localUri) return ''
      const b64 = await FileSystem.readAsStringAsync(asset.localUri, { encoding: FileSystem.EncodingType.Base64 })
      return `data:image/png;base64,${b64}`
    } catch { return '' }
  }

  // Devuelve null si no se pudo descargar/optimizar la imagen — el llamador
  // debe OMITIRLA del PDF. Nunca hay que caer de vuelta a la URL original
  // sin redimensionar: con internet inestable basta que una de varias fotos
  // falle para que el WebView de Android tenga que decodificarla a
  // resolución completa al renderizar el PDF, reproduciendo el mismo
  // OutOfMemoryError que se intenta evitar.
  async function imagenABase64(url: string, _anchoMax = 1100): Promise<string | null> {
    if (Platform.OS === 'web') {
      // Carga la imagen con crossOrigin='anonymous' (CORS: * confirmado en bucket propiedades)
      // y convierte via canvas.toDataURL. Esto evita todo problema de fetch/CORS/supabase client.
      const cargarConCanvas = (): Promise<string | null> =>
        new Promise((resolve) => {
          const img = new window.Image()
          img.crossOrigin = 'anonymous'
          const timer = setTimeout(() => { img.src = ''; resolve(null) }, 20000)
          img.onload = () => {
            clearTimeout(timer)
            try {
              const MAX = 1100
              const ratio = Math.min(1, MAX / (img.naturalWidth || 1), MAX / (img.naturalHeight || 1))
              const canvas = document.createElement('canvas')
              canvas.width  = Math.round((img.naturalWidth  || 1) * ratio)
              canvas.height = Math.round((img.naturalHeight || 1) * ratio)
              const ctx = canvas.getContext('2d')
              if (!ctx) { resolve(null); return }
              ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
              const data = canvas.toDataURL('image/jpeg', 0.88)
              resolve(data && data.length > 100 ? data : null)
            } catch (e) {
              console.error('[PDF] canvas error:', url, e)
              resolve(null)
            }
          }
          img.onerror = (e) => {
            clearTimeout(timer)
            console.error('[PDF] img error:', url, e)
            resolve(null)
          }
          // Se carga SIEMPRE vía proxy (wsrv): agrega CORS y normaliza el
          // formato, así funcionan también las fotos de CDNs externos (CloudFront
          // sin CORS) que dejaban las fichas sin imágenes. Cache-bust incluido.
          const viaProxy = proxyImagen(url, { width: 1100 }) ?? url
          img.src = viaProxy + (viaProxy.includes('?') ? '&' : '?') + '_pdf=' + Date.now()
        })

      // Primer intento con canvas
      const r1 = await cargarConCanvas()
      if (r1) return r1

      // Fallback: fetch + FileReader (también por proxy, para CORS)
      try {
        const resp = await fetch(proxyImagen(url, { width: 1100 }) ?? url)
        if (resp.ok) {
          const blob = await resp.blob()
          const b64 = await new Promise<string | null>((res) => {
            const reader = new FileReader()
            reader.onloadend = () => res(typeof reader.result === 'string' && reader.result.length > 100 ? reader.result : null)
            reader.onerror = () => res(null)
            reader.readAsDataURL(blob)
          })
          if (b64) return b64
        }
      } catch (e) {
        console.error('[PDF] fetch fallback error:', url, e)
      }

      return null
    }
    // Nativo: se descarga la imagen al sistema de archivos y se lee como base64.
    // Se intenta PRIMERO la versión redimensionada por el proxy (wsrv, liviana);
    // si el proxy falla o tarda, se cae a la imagen ORIGINAL directa de Supabase.
    // Así el PDF nunca sale sin fotos aunque el proxy esté lento/caído (era la
    // causa de las fichas sin imágenes tras cambiar thumb() a wsrv).
    const candidatas = [
      proxyImagen(url, { width: _anchoMax, quality: 72 }) ?? url,
      url, // respaldo: original directo, sin proxy
    ]
    for (const candidata of candidatas) {
      for (let intento = 1; intento <= 2; intento++) {
        try {
          const localUri = FileSystem.cacheDirectory + 'ficha_img_' + Math.random().toString(36).slice(2) + '.jpg'
          const { uri } = await conTimeout(FileSystem.downloadAsync(candidata, localUri), 15000)
          const base64 = await FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64 })
          FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {})
          if (!base64) throw new Error('descarga vacía')
          return `data:image/jpeg;base64,${base64}`
        } catch {
          if (intento < 2) await new Promise((r) => setTimeout(r, 500 * intento))
        }
      }
    }
    return null
  }

  async function generarFichaPDF(lang: IdiomaFicha = 'es') {
    if (!propiedad) return

    setGenerandoPDF(true)
    try {
      // En inglés: traducir título y descripción (DeepL, con caché). Si por lo
      // que sea no llega la traducción, se sigue con el texto en español para
      // no dejar la ficha a medias.
      let tituloTxt = propiedad.titulo
      let descTxt = propiedad.descripcion
      if (lang === 'en') {
        const tr = await traducirFicha(propiedad.codigo)
        if (tr?.titulo_en) tituloTxt = tr.titulo_en
        if (tr?.descripcion_en) descTxt = tr.descripcion_en
      }
      // Color de la ficha según quién subió la propiedad (created_by).
      // Configurable por admin; por defecto el teal de Valera.
      const colorFicha = subidoPor?.colorFicha || '#0a2a5e'
      const colorFichaMap = colorFicha.replace('#', '0x')

      const esc = (s: string | null | undefined) =>
        (s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

      const en = lang === 'en'
      // Título de sección con la regla dorada→azul característica de la ficha.
      const sec = (t: string) => `<div class="seccion">${esc(t)}</div><div class="seccion-rule"></div>`

      // Convierte emoji en <img> embebida como data URI para que se vean en el PDF.
      // Android: descarga PNG 72x72 de Twemoji vía FileSystem (mismo mecanismo que
      // las fotos de la propiedad). data:image/png siempre funciona en el renderer
      // de impresión de Android; data:image/svg+xml no renderiza en ese contexto.
      // Web: mantiene SVG vía fetch (mayor calidad vectorial en jsPDF).
      // Construye el mapa emoji→<img> (Twemoji) para un texto dado. Extraído de
      // prepararDescripcionPDF para poder reutilizarlo en la sección de
      // "Distribución de espacios" (que también lleva emojis).
      const construirMapaEmojis = async (texto: string): Promise<Map<string, string>> => {
        const EMOJI_RE = /[\u{1F300}-\u{1FAFF}]|[\u{2600}-\u{27BF}]|[\u{1F900}-\u{1F9FF}]|[\u{231A}\u{231B}\u{23E9}-\u{23F3}\u{2702}\u{2705}\u{2708}-\u{270D}\u{270F}\u{2712}\u{2714}\u{2716}\u{2721}\u{2728}\u{274C}\u{274E}\u{2753}-\u{2755}\u{2757}\u{2764}\u{2795}-\u{2797}\u{27A1}\u{27B0}\u{27BF}]/gu
        const uniqueEmoji = [...new Set([...texto.matchAll(EMOJI_RE)].map(m => m[0]))]
        const emojiMap = new Map<string, string>()
        await Promise.all(uniqueEmoji.map(async (emoji) => {
          try {
            const cp = [...emoji]
              .map(c => c.codePointAt(0)!)
              .filter(c => c !== 0xFE0F && c !== 0xFE0E && c !== 0x200D)
              .map(c => c.toString(16))
              .join('-')
            if (!cp) return

            if (Platform.OS !== 'web') {
              // Nativo: PNG descargado a caché temporal y leído como base64.
              // PNG es el formato que el renderer de impresión de Android soporta
              // siempre; SVG data URI no renderiza en ese contexto.
              const localUri = FileSystem.cacheDirectory + `emoji_${cp}.png`
              try {
                const { status } = await conTimeout(
                  FileSystem.downloadAsync(
                    `https://cdn.jsdelivr.net/npm/@twemoji/api@latest/assets/72x72/${cp}.png`,
                    localUri,
                  ),
                  8000,
                )
                if (status !== 200) return
                const b64 = await FileSystem.readAsStringAsync(localUri, { encoding: FileSystem.EncodingType.Base64 })
                FileSystem.deleteAsync(localUri, { idempotent: true }).catch(() => {})
                if (!b64) return
                emojiMap.set(emoji, `<img src="data:image/png;base64,${b64}" style="height:1.1em;width:1.1em;vertical-align:middle;margin:0 1px;">`)
              } catch {
                FileSystem.deleteAsync(localUri, { idempotent: true }).catch(() => {})
              }
            } else {
              // Web: SVG vectorial vía fetch
              const resp = await fetch(`https://cdn.jsdelivr.net/npm/@twemoji/api@latest/assets/svg/${cp}.svg`)
              if (!resp.ok) return
              const svgText = await resp.text()
              const b64 = btoa(unescape(encodeURIComponent(svgText)))
              emojiMap.set(emoji, `<img src="data:image/svg+xml;base64,${b64}" style="height:1em;width:1em;vertical-align:middle;margin:0 1px;">`)
            }
          } catch { /* deja el emoji como texto si falla */ }
        }))
        return emojiMap
      }

      // Reemplaza los glifos de emoji por sus <img> según el mapa dado.
      const aplicarEmojis = (texto: string, mapa: Map<string, string>): string => {
        let result = texto
        for (const [emoji, img] of mapa) result = result.split(emoji).join(img)
        return result
      }

      const prepararDescripcionPDF = async (desc: string): Promise<string> => {
        const mapa = await construirMapaEmojis(desc)
        const result = aplicarEmojis(esc(desc), mapa)
        // Compactar: quitar espacios sobrantes al final de línea y COLAPSAR las
        // líneas en blanco (el texto suele traer dobles saltos `\n\n` que en el
        // PDF se veían como huecos enormes entre cada renglón). Queda una lista
        // limpia, un renglón por punto.
        return result
          .replace(/[ \t]+\n/g, '\n')
          .replace(/(?:\r?\n){2,}/g, '\n')
          .replace(/^\s+|\s+$/g, '')
          .replace(/\r?\n/g, '<br>')
      }

      const precio = formatPrecioLang(propiedad.precio, lang)
      // "Casa en Renta" (es) / "House for Rent" (en). Ya viene unido.
      const tipoOp = tipoOperacionLabel(propiedad.tipo, propiedad.operacion, lang)

      const imagenes = await obtenerImagenesCompletas()

      // Presupuesto de memoria del PDF: el WebView de impresión en Android tiene
      // poca tolerancia a HTMLs pesados con muchas imágenes base64. Con 14 fotos
      // a 900px el WebView se congela sin crashear (promise que nunca resuelve).
      // Android: lotes de 4 en paralelo — 13 simultáneas saturaban el stack de
      // red y todas fallaban; 1 por 1 tardaba ~40 s. Lotes de 4 ≈ 4 rondas ~12 s.
      const esWeb = Platform.OS === 'web'
      const esAndroid = Platform.OS === 'android'
      const maxFotos = esAndroid ? 13 : 14
      const anchoPrincipal = esWeb ? 1100 : esAndroid ? 600 : 900
      const anchoGaleria = esWeb ? 700 : esAndroid ? 340 : 560

      const descargarEnLotes = async (
        items: { url: string; orden: number }[],
        tamLote: number,
      ): Promise<Array<{ url: string; orden: number; src: string | null }>> => {
        const resultados: Array<{ url: string; orden: number; src: string | null }> = []
        for (let i = 0; i < items.length; i += tamLote) {
          const lote = items.slice(i, i + tamLote)
          const srcs = await Promise.all(
            lote.map((img, j) => imagenABase64(img.url, i + j === 0 ? anchoPrincipal : anchoGaleria))
          )
          lote.forEach((img, j) => {
            if (!srcs[j]) console.error('[PDF] imagen no cargó:', img.url)
            resultados.push({ ...img, src: srcs[j] })
          })
        }
        return resultados
      }

      const batch = imagenes.slice(0, maxFotos)
      const tamLote = esAndroid ? 4 : 6
      const [imagenesConSrcRaw, logoSrc, inmobiliariaLogoSrc] = await Promise.all([
        esWeb
          ? Promise.all(batch.map(async (img, i) => {
              const src = await imagenABase64(img.url, i === 0 ? anchoPrincipal : anchoGaleria)
              if (!src) console.error('[PDF] imagen no cargó:', img.url)
              return { ...img, src }
            }))
          : descargarEnLotes(batch, tamLote),
        // El logo de la cabecera. Para una cuenta aliada es el SUYO; si no
        // subieron ninguno va vacío y la ficha sale sin logo, que la
        // plantilla ya contempla. Nunca el nuestro en una ficha suya.
        marcaAliado
          ? (marcaAliado.logo_url ? imagenABase64(marcaAliado.logo_url).then(x => x ?? '') : Promise.resolve(''))
          : getLogoBase64(),
        propiedad.inmobiliarias?.logo_url ? imagenABase64(propiedad.inmobiliarias.logo_url) : Promise.resolve(null),
      ])

      // Omitir las fotos que no se pudieron descargar/optimizar (mejor una
      // ficha con menos fotos que arriesgar un crash por memoria).
      const imagenesConSrc = imagenesConSrcRaw.filter(
        (img): img is typeof img & { src: string } => !!img.src
      )

      console.log(`[PDF] ${imagenesConSrc.length}/${imagenes.length} imágenes cargadas`)
      const imagenPrincipal = imagenesConSrc[0]
      // Galería en UN solo flujo (2 por fila) que arranca justo después de la
      // descripción. Antes se agrupaban de 6 con salto de página forzado por
      // grupo, lo que dejaba un hueco grande antes de las fotos. Ahora cada foto
      // evita cortarse a la mitad (break-inside en .foto-galeria) pero el flujo
      // sigue de una página a la otra, sin huecos.
      const fotosRestantes = imagenesConSrc.slice(1)
      const galeriaHTML = fotosRestantes.length > 0
        ? `<div class="seccion-grupo">${sec(lang === 'en' ? 'Photo gallery' : 'Galería de fotos')}</div>
           <div class="fotos">${fotosRestantes.map(img => `<img src="${img.src}" class="foto-galeria" />`).join('')}</div>`
        : ''

      const cars: string[] = []
      if (propiedad.recamaras != null) cars.push(`<div class="car"><span class="car-val">${propiedad.recamaras}</span><span class="car-lbl">${tf(lang, 'recamarasFull')}</span></div>`)
      if (propiedad.banos != null) cars.push(`<div class="car"><span class="car-val">${propiedad.banos}</span><span class="car-lbl">${tf(lang, 'banosFull')}</span></div>`)
      if (propiedad.medios_banos != null && propiedad.medios_banos > 0) cars.push(`<div class="car"><span class="car-val">${propiedad.medios_banos}</span><span class="car-lbl">${propiedad.medios_banos === 1 ? tf(lang, 'medioBanoSing') : tf(lang, 'medioBanoPlur')}</span></div>`)
      if (propiedad.m2 != null) cars.push(`<div class="car"><span class="car-val">${propiedad.m2}</span><span class="car-lbl">${tf(lang, 'm2constFull')}</span></div>`)
      if (propiedad.m2_terreno != null) cars.push(`<div class="car"><span class="car-val">${propiedad.m2_terreno}</span><span class="car-lbl">${tf(lang, 'm2terrenoFull')}</span></div>`)
      if (propiedad.estacionamientos != null) cars.push(`<div class="car"><span class="car-val">${propiedad.estacionamientos}</span><span class="car-lbl">${tf(lang, 'estacionamientosFull')}</span></div>`)

      // Mapa estático de Google si hay coordenadas
      let mapaHTML = ''
      if (propiedad.lat && propiedad.lng) {
        const lat = propiedad.lat
        const lng = propiedad.lng
        const staticUrl = esAndroid
          ? `https://maps.googleapis.com/maps/api/staticmap?center=${lat},${lng}&zoom=15&size=400x200&scale=1&markers=color:${colorFichaMap}%7C${lat},${lng}&key=${GMAPS_KEY}`
          : `https://maps.googleapis.com/maps/api/staticmap?center=${lat},${lng}&zoom=15&size=740x340&scale=2&markers=color:${colorFichaMap}%7C${lat},${lng}&key=${GMAPS_KEY}`
        const mapSrc = await imagenABase64(staticUrl)
        mapaHTML = `
          <div class="seccion-grupo">
            ${sec(lang === 'en' ? 'Location' : 'Ubicación')}
            <div class="mapa-box">
              ${mapSrc ? `<img src="${mapSrc}" class="mapa-img" />` : ''}
              <div class="mapa-dir">📍 ${esc(propiedad.direccion)}</div>
            </div>
          </div>`
      }

      const descHTML = descTxt ? await prepararDescripcionPDF(descTxt) : null

      // ── Distribución de espacios (emojis dinámicos) ─────────────────────────
      // Regla de oro de la guía de fichas: "el emoji sigue al dato, nunca al
      // revés". Solo se listan espacios que la propiedad REALMENTE tiene, a
      // partir de sus datos estructurados. No se inventan jardines, albercas ni
      // cocinas: la BD no los registra, así que no aparecen. Si en el futuro se
      // capturan más espacios, se agregan aquí.
      const espacios: { emoji: string; nombre: string }[] = []
      const nRec = propiedad.recamaras ?? 0
      for (let i = 0; i < nRec; i++) {
        espacios.push({
          emoji: '🛏️',
          nombre: i === 0
            ? (en ? 'Master bedroom' : 'Recámara principal')
            : (en ? `Bedroom ${i + 1}` : `Recámara ${i + 1}`),
        })
      }
      if (propiedad.banos != null && propiedad.banos > 0) {
        espacios.push({
          emoji: '🚿',
          nombre: propiedad.banos === 1
            ? (en ? '1 full bathroom' : '1 baño completo')
            : (en ? `${propiedad.banos} full bathrooms` : `${propiedad.banos} baños completos`),
        })
      }
      if (propiedad.medios_banos != null && propiedad.medios_banos > 0) {
        espacios.push({
          emoji: '🚽',
          nombre: propiedad.medios_banos === 1
            ? (en ? 'Half bathroom' : 'Medio baño')
            : (en ? `${propiedad.medios_banos} half bathrooms` : `${propiedad.medios_banos} medios baños`),
        })
      }
      if (propiedad.estacionamientos != null && propiedad.estacionamientos > 0) {
        espacios.push({
          emoji: '🚗',
          nombre: propiedad.estacionamientos === 1
            ? (en ? 'Parking for 1 car' : 'Estacionamiento (1 auto)')
            : (en ? `Parking for ${propiedad.estacionamientos} cars` : `Estacionamiento (${propiedad.estacionamientos} autos)`),
        })
      }
      let espaciosHTML = ''
      if (espacios.length > 0) {
        const mapaEsp = await construirMapaEmojis(espacios.map(e => e.emoji).join(' '))
        const filas = espacios.map(e =>
          `<div class="espacio"><span class="espacio-emoji">${aplicarEmojis(e.emoji, mapaEsp)}</span><span class="espacio-nombre">${esc(e.nombre)}</span></div>`
        ).join('')
        espaciosHTML = `<div class="seccion-grupo">${sec(en ? 'Layout' : 'Distribución de espacios')}<div class="espacios">${filas}</div></div>`
      }

      const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${propiedad.codigo ?? 'ficha'}</title><style>
        * {
          box-sizing: border-box; margin: 0; padding: 0;
          -webkit-print-color-adjust: exact; print-color-adjust: exact; color-adjust: exact;
        }
        body { font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; color: #1a1a2e; background: #f5f8fc; }
        /* Header azul, contenido centrado (logo → código → nombre → ciudad → precio → tipo). */
        .header { background-color: ${colorFicha}; text-align: center; }
        /* Foto principal ARRIBA con el precio encima: es lo que se ve en la
           miniatura del PDF (WhatsApp/descargas) sin abrirlo. */
        /* Se intentó forzar un alto fijo (con y sin object-fit) para que el
           precio quedara más arriba, pero en ambos casos la miniatura de
           WhatsApp dejó de mostrar CUALQUIER foto — no solo no mejoró, se
           rompió. Vuelta al original: sin altura fija ni object-fit, alto
           AUTOMÁTICO = proporción natural (es lo único que ha mostrado foto
           de verdad en las pruebas). */
        .hero-top { position: relative; width: 100%; overflow: hidden; background: #12304a; }
        /* Clase propia para la FOTO (no ".hero-top img", que también pegaba al logo
           y lo agrandaba al 100% por ser más específica → salía gigante). */
        /* Alto fijo, no "auto".
         *
         * Con "auto" una foto vertical de celular se renderiza a 1,422 px
         * sobre los 800 del documento: 1.7 páginas de A4 para UNA foto, y el
         * cortador de páginas la parte por la mitad porque no encuentra
         * ningún renglón blanco donde cortar. Medido con VR-2730.
         *
         * 520 px (≈387 pt) deja la primera página con el encabezado, la foto
         * completa y las características. Recorta igual que la galería, que
         * ya usa alto fijo con object-fit: cover. */
        .hero-photo { width: 100%; height: 520px; object-fit: cover; object-position: center; display: block; }
        /* Logo PEQUEÑO en la esquina superior derecha de la foto. */
        .hero-logo-corner { position: absolute; top: 14px; right: 14px; width: 56px; height: auto; border-radius: 9px; }
        /* La info va ARRIBA de la foto, no debajo.
         *
         * El precio vivía encima de la foto y el código, el título y la
         * dirección debajo de ella. Con una foto vertical eso deja la primera
         * pantalla entera en foto: la vista previa de WhatsApp (y la
         * miniatura del PDF) enseñaban una fachada sin precio, sin título y
         * sin a quién pertenece. Ahora lo primero que se ve, sin abrir nada,
         * es qué es, dónde está y cuánto cuesta. */
        .header-info { padding: 20px 28px 20px; }
        .header-logo { height: 58px; max-width: 150px; object-fit: contain; border-radius: 12px; margin: 6px auto 0; display: block; }
        .codigo { font-size: 11px; color: rgba(255,255,255,0.72); font-weight: 700; letter-spacing: 4px; text-transform: uppercase; margin-bottom: 8px; }
        .titulo { font-size: 24px; font-weight: 800; color: #fff; margin-bottom: 5px; line-height: 1.15; }
        .ciudad { font-size: 13px; color: rgba(255,255,255,0.72); margin-bottom: 12px; }
        .precio { font-size: 33px; font-weight: 800; color: #FFD700; margin-bottom: 5px; letter-spacing: 0.5px; }
        .tipo-op { font-size: 11px; color: rgba(255,255,255,0.72); font-weight: 700; letter-spacing: 2.5px; text-transform: uppercase; }
        /* Cuerpo gris claro */
        .body { padding: 26px 32px 30px; background: #f5f8fc; }
        .inmob-logo-wrap { text-align: center; margin-bottom: 20px; }
        .inmob-logo { max-height: 74px; max-width: 220px; object-fit: contain; }
        .inmob-nombre { font-size: 11px; color: #8a94a6; font-weight: 600; margin-top: 4px; }
        /* Título de sección + regla dorada→azul */
        .seccion { font-size: 13px; font-weight: 800; color: ${colorFicha}; letter-spacing: 1.5px; text-transform: uppercase; margin-top: 24px; clear: both; }
        .seccion-rule { height: 3px; border-radius: 2px; margin: 8px 0 16px; background: linear-gradient(to right, #FFD700 0, #FFD700 64px, ${colorFicha} 64px, ${colorFicha} 100%); }
        .seccion-grupo { break-inside: avoid; page-break-inside: avoid; overflow: hidden; }
        /* Tarjetas de características: 3 por fila, blancas, con borde izquierdo azul */
        .cars { display: flex; flex-wrap: wrap; gap: 14px; margin-bottom: 4px; }
        .car { width: calc(33.333% - 10px); background: #fff; border-radius: 10px; border-left: 4px solid ${colorFicha}; padding: 16px 12px; text-align: center; box-shadow: 0 1px 3px rgba(10,42,94,0.08); break-inside: avoid; page-break-inside: avoid; }
        .car-val { display: block; font-size: 25px; font-weight: 800; color: ${colorFicha}; }
        .car-lbl { display: block; font-size: 10px; color: #8a94a6; font-weight: 700; letter-spacing: 0.6px; text-transform: uppercase; margin-top: 5px; }
        /* Descripción */
        .desc { display: block; clear: both; font-size: 14px; font-weight: 500; line-height: 1.55; color: #444; margin-bottom: 4px; word-break: break-word; white-space: normal; overflow: visible; break-inside: avoid; page-break-inside: avoid; }
        /* Distribución de espacios: 2 columnas, etiqueta azul negrita */
        .espacios { display: flex; flex-wrap: wrap; margin-bottom: 4px; }
        .espacio { width: 50%; display: flex; align-items: center; gap: 9px; padding: 8px 12px 8px 0; break-inside: avoid; page-break-inside: avoid; }
        .espacio-emoji { font-size: 17px; line-height: 1; flex-shrink: 0; }
        .espacio-nombre { font-size: 13px; font-weight: 700; color: ${colorFicha}; }
        /* Galería: 3 por fila */
        .fotos { display: flex; flex-wrap: wrap; gap: 12px; margin-bottom: 4px; }
        .foto-galeria { width: calc(33.333% - 8px); height: 190px; object-fit: cover; background: ${colorFicha}; border-radius: 8px; break-inside: avoid; page-break-inside: avoid; }
        /* Mapa */
        .mapa-box { border-radius: 10px; overflow: hidden; margin-bottom: 4px; box-shadow: 0 1px 3px rgba(10,42,94,0.08); break-inside: avoid; page-break-inside: avoid; }
        .mapa-img { width: 100%; height: 320px; object-fit: cover; display: block; }
        .mapa-dir { background: #fff; padding: 10px 14px; font-size: 12px; color: ${colorFicha}; font-weight: 600; }
        /* Footer azul con borde dorado */
        .footer { background-color: ${colorFicha}; border-top: 4px solid #FFD700; text-align: center; padding: 24px 20px; }
        .footer-marca { color: #FFD700; font-weight: 800; font-size: 14px; letter-spacing: 1.5px; margin-bottom: 7px; }
        .footer-linea { color: rgba(255,255,255,0.85); font-size: 12px; margin-bottom: 3px; }
        .footer-handle { font-weight: 700; color: #fff; }
        .footer-eslogan { color: rgba(255,255,255,0.6); font-size: 11px; font-style: italic; margin-top: 9px; }
      </style></head><body>
      <div class="header">
        <div class="header-info">
          <div class="codigo">${esc(propiedad.codigo)}</div>
          <div class="titulo">${esc(tituloTxt)}</div>
          <div class="ciudad">${esc(propiedad.direccion)}</div>
          <div class="precio">${precio}</div>
          <div class="tipo-op">${esc(tipoOp)} • MXN</div>
          ${!imagenPrincipal && logoSrc ? `<img src="${logoSrc}" class="header-logo" />` : ''}
        </div>
        ${imagenPrincipal ? `
          <div class="hero-top">
            <img src="${imagenPrincipal.src}" class="hero-photo" />
            ${logoSrc ? `<img src="${logoSrc}" class="hero-logo-corner" />` : ''}
          </div>` : ''}
      </div>
      <div class="body">
        ${inmobiliariaLogoSrc ? `<div class="inmob-logo-wrap">
          <img src="${inmobiliariaLogoSrc}" class="inmob-logo" />
          ${propiedad.inmobiliarias?.nombre ? `<div class="inmob-nombre">${esc(propiedad.inmobiliarias.nombre)}</div>` : ''}
        </div>` : ''}
        ${cars.length > 0 ? `<div class="seccion-grupo"><div class="cars">${cars.join('')}</div></div>` : ''}
        ${descHTML !== null && descHTML.trim() !== '' ? `<div class="seccion-grupo">${sec(tf(lang, 'descripcion'))}<div class="desc">${descHTML}</div></div>` : ''}
        ${espaciosHTML}
        ${galeriaHTML}
        ${mapaHTML}
      </div>
      <div class="footer">
        <div class="footer-marca">${esc(marcaAliado ? marcaAliado.nombre : 'VALERA REAL ESTATE')}</div>
        ${marcaAliado ? '' : `<div class="footer-linea">${en ? 'Follow us on Instagram: ' : 'Síguenos en Instagram: '}<span class="footer-handle">@valerarealestate</span></div>
        <div class="footer-linea">valerarealstate.com</div>`}
        <div class="footer-eslogan">${en ? 'The real estate solution that will transform your life' : 'La solución inmobiliaria que transformará tu vida'}</div>
      </div>
      </body></html>`

      // Nombre del archivo CON el precio, para verlo sin abrir el PDF (en WhatsApp,
      // descargas, etc. se ve el nombre del archivo). Ej: "VR-1234 - 2,500,000 MXN.pdf".
      // Se conservan comas/espacios (válidos en el nombre) y solo se quitan los
      // caracteres inválidos de archivo.
      const precioNombre = propiedad.precio != null ? ` - ${precio.replace(/\$/g, '').replace(/\s+/g, ' ').trim()}` : ''
      const nombreArchivo = `${(propiedad.codigo || 'ficha')}${precioNombre}`
        .replace(/[\/\\:*?"<>|\x00-\x1f]/g, '').replace(/\s+/g, ' ').trim() + '.pdf'

      if (Platform.OS === 'web') {
        const { jsPDF } = await import('jspdf')
        const html2canvas = (await import('html2canvas')).default

        const container = document.createElement('div')
        // ABSOLUTE (no fixed): html2canvas tiene un bug conocido con elementos
        // position:fixed cuando la página está scrolleada (aplica el offset del
        // scroll al clon y captura un área vacía → PDF en blanco). El botón de
        // descargar vive abajo del fold, así que la página casi siempre está
        // scrolleada. absolute + top:0 ancla al documento y es inmune al scroll.
        container.style.position = 'absolute'
        container.style.top = '0'
        container.style.left = '-10000px'
        container.style.width = '800px'
        container.innerHTML = html
        document.body.appendChild(container)

        try {
          await new Promise<void>(resolve => {
            const imgs = Array.from(container.querySelectorAll('img'))
            if (imgs.length === 0) return resolve()
            let restantes = imgs.length
            const listo = () => { restantes--; if (restantes <= 0) resolve() }
            imgs.forEach(img => {
              if (img.complete) listo()
              else {
                img.addEventListener('load', listo)
                img.addEventListener('error', listo)
              }
            })
            setTimeout(resolve, 8000)
          })
          const renderizar = () => html2canvas(container, {
            useCORS: false,
            allowTaint: true,
            scale: 2,
            width: 800,
            windowWidth: 800,
            scrollX: 0,
            scrollY: 0,
            backgroundColor: '#ffffff',
          })
          let canvas = await renderizar()

          // Guardia anti-PDF-en-blanco: si el canvas salió completamente blanco
          // (síntoma del bug de scroll de html2canvas), reintentar una vez con la
          // página en el tope y restaurar el scroll del usuario después.
          const canvasEnBlanco = (cv: HTMLCanvasElement): boolean => {
            const cctx = cv.getContext('2d')
            if (!cctx) return false
            const paso = Math.max(1, Math.floor(cv.height / 24))
            for (let y = 0; y < cv.height; y += paso) {
              const { data } = cctx.getImageData(0, y, cv.width, 1)
              for (let i = 0; i < data.length; i += 4) {
                if (data[i] < 245 || data[i + 1] < 245 || data[i + 2] < 245) return false
              }
            }
            return true
          }
          if (canvasEnBlanco(canvas)) {
            const sx = window.scrollX, sy = window.scrollY
            window.scrollTo(0, 0)
            try {
              await new Promise<void>(r => setTimeout(r, 150))
              canvas = await renderizar()
            } finally {
              window.scrollTo(sx, sy)
            }
            if (canvasEnBlanco(canvas)) throw new Error('captura en blanco')
          }

          const doc = new jsPDF('p', 'pt', 'a4')
          const pageWidth = doc.internal.pageSize.getWidth()
          const pageHeight = doc.internal.pageSize.getHeight()
          const pxPerPt = canvas.width / pageWidth
          const pageHeightPx = pageHeight * pxPerPt
          const searchMarginPx = 60 * (canvas.width / 800)

          const ctx = canvas.getContext('2d')
          const isRowBlank = (y: number) => {
            if (!ctx) return false
            const { data } = ctx.getImageData(0, y, canvas.width, 1)
            for (let i = 0; i < data.length; i += 4) {
              if (data[i] < 245 || data[i + 1] < 245 || data[i + 2] < 245) return false
            }
            return true
          }
          const findBreak = (idealY: number) => {
            const minY = Math.max(0, idealY - searchMarginPx)
            for (let y = idealY; y > minY; y--) {
              if (isRowBlank(y)) return y
            }
            return idealY
          }

          // Evita cortar imágenes/tarjetas/mapa a la mitad entre páginas
          const containerRect = container.getBoundingClientRect()
          const scaleFactor = canvas.width / containerRect.width
          const avoidRanges = Array.from(container.querySelectorAll('img, .car, .mapa-box, .footer, .galeria-grupo, .seccion-grupo'))
            .map(el => {
              const r = el.getBoundingClientRect()
              return {
                top: (r.top - containerRect.top) * scaleFactor,
                bottom: (r.bottom - containerRect.top) * scaleFactor,
              }
            })
            .sort((a, b) => a.top - b.top)

          const resolveBreak = (renderedPx: number, idealEnd: number) => {
            if (idealEnd >= canvas.height) return canvas.height
            const conflict = avoidRanges.find(r => idealEnd > r.top + 1 && idealEnd < r.bottom - 1)
            if (conflict) {
              if (conflict.top > renderedPx) return conflict.top
              if (conflict.bottom - renderedPx <= pageHeightPx) return conflict.bottom
            }
            return findBreak(Math.floor(idealEnd))
          }

          // Forzar salto de página entre cada grupo de fotos de la galería (máx. 6 por hoja)
          const forceBreaks = Array.from(container.querySelectorAll('.galeria-grupo'))
            .slice(1)
            .map(el => {
              const r = el.getBoundingClientRect()
              return (r.top - containerRect.top) * scaleFactor
            })
            .sort((a, b) => a - b)

          const sliceCanvas = document.createElement('canvas')
          const sliceCtx = sliceCanvas.getContext('2d')!
          sliceCanvas.width = canvas.width

          let renderedPx = 0
          let firstPage = true
          while (renderedPx < canvas.height) {
            const idealEnd = renderedPx + pageHeightPx
            let end = resolveBreak(renderedPx, idealEnd)
            const nextForceBreak = forceBreaks.find(f => f > renderedPx + 1 && f < end)
            if (nextForceBreak !== undefined) end = nextForceBreak
            const sliceHeightPx = Math.max(1, end - renderedPx)

            sliceCanvas.height = sliceHeightPx
            sliceCtx.clearRect(0, 0, sliceCanvas.width, sliceHeightPx)
            sliceCtx.drawImage(canvas, 0, renderedPx, canvas.width, sliceHeightPx, 0, 0, canvas.width, sliceHeightPx)
            const sliceData = sliceCanvas.toDataURL('image/jpeg', 0.92)
            const sliceHeightPt = sliceHeightPx / pxPerPt

            if (!firstPage) doc.addPage()
            doc.addImage(sliceData, 'JPEG', 0, 0, pageWidth, sliceHeightPt)

            renderedPx = end
            firstPage = false
          }

          doc.save(nombreArchivo)
        } finally {
          document.body.removeChild(container)
        }
      } else {
        const Print = await import('expo-print')
        const ShareLib = await import('expo-sharing')
        // Mecanismo original (probado y funcionando): html directo en ambas
        // plataformas. Cambiarlo a { uri: archivo } rompió iOS (WKWebView) y no
        // resolvía nada: el original ya generaba fichas con muchas fotos sin
        // cerrar la app. No reintroducir el archivo temporal ni el split por SO.
        const { uri: pdfUri } = await Promise.race([
          Print.printToFileAsync({ html, width: 595 }),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('El PDF tardó demasiado. Intenta de nuevo o usa la versión web.')), 90000)
          ),
        ])
        const isAvailable = await ShareLib.isAvailableAsync()
        if (!isAvailable) {
          Alert.alert('Error', 'Compartir no está disponible en este dispositivo.')
          return
        }
        // Renombrar el PDF temporal (nombre aleatorio) al nombre con el precio, para
        // que al compartirlo por WhatsApp se vea el precio sin abrirlo. Si la copia
        // falla por lo que sea, se comparte el temporal (nunca se rompe el flujo).
        let compartirUri = pdfUri
        try {
          const destino = FileSystem.cacheDirectory + nombreArchivo
          await FileSystem.deleteAsync(destino, { idempotent: true }).catch(() => {})
          await FileSystem.copyAsync({ from: pdfUri, to: destino })
          compartirUri = destino
        } catch { /* usar el temporal */ }
        await ShareLib.shareAsync(compartirUri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle: nombreArchivo })
      }
      // El PDF también premia, igual que descargar las fotos: 3 XP una sola vez
      // por ficha generada (y sujeto al tope diario de descargas).
      premiarDescarga()
    } catch (e: any) {
      console.error('[PDF] generarFichaPDF error:', e)
      if (Platform.OS === 'web') {
        window.alert(`No se pudo generar el PDF.\n\n${e?.message ?? e ?? ''}`)
      } else {
        Alert.alert('Error', `No se pudo generar la ficha PDF.\n\n${e?.message ?? ''}`)
      }
    } finally {
      setGenerandoPDF(false)
    }
  }

  // Abre WhatsApp con André para el diseño (después de consumir el token).
  function abrirWhatsAppDiseno() {
    if (!propiedad) return
    const nombre = nombreUsuario ?? 'Un prospectador'
    const mensaje = `Hola André, soy *${nombre}* y quisiera solicitar un diseño para la propiedad *${propiedad.codigo}* (ID: ${propiedad.id}). ¿Me puedes ayudar?`
    abrirChatWhatsApp(`https://wa.me/524428790740?text=${encodeURIComponent(mensaje)}`)
  }

  // Pedir un diseño: consume 1 token. Si no hay, abre el modal para conseguirlo.
  async function pedirDiseno() {
    if (!propiedad) return
    if ((disenoTokens ?? 0) <= 0) { setModalDiseno(true); return }

    setSolicitandoDiseno(true)
    try {
      const { data, error } = await supabase.rpc('usar_token_diseno')
      if (error || !data?.ok) {
        // Sin token (o carrera): abrir el modal para comprar.
        setDisenoTokens(0)
        setModalDiseno(true)
        return
      }
      setDisenoTokens(data.tokens ?? 0)
      try {
        const uid = (await getUsuarioActual()).data.user?.id
        if (uid) await supabase.from('propiedad_actividad').insert({
          propiedad_id: propiedad.id, tipo: 'solicitud_diseno', user_id: uid,
        })
      } catch { /* el registro de actividad no es crítico */ }
      abrirWhatsAppDiseno()
    } finally {
      setSolicitandoDiseno(false)
    }
  }

  // Comprar un token de diseño (100 coins, máx 2/día).
  async function comprarDiseno() {
    if (comprandoDiseno) return
    setComprandoDiseno(true)
    try {
      const { data, error } = await supabase.rpc('comprar_token_diseno')
      if (error || !data?.ok) {
        const msg = data?.mensaje ?? 'No se pudo comprar el diseño.'
        Platform.OS === 'web' ? window.alert(msg) : Alert.alert('Diseño', msg)
        return
      }
      setDisenoTokens(data.tokens ?? ((disenoTokens ?? 0) + 1))
    } finally {
      setComprandoDiseno(false)
    }
  }

  function normalizarTelMx(telRaw: string): string {
    let phone = telRaw.replace(/\D/g, '')
    if (phone.startsWith('5252')) phone = phone.slice(2)
    if (phone.startsWith('521') && phone.length === 13) phone = '52' + phone.slice(3)
    return phone.length === 10 ? `52${phone}` : phone
  }

  // Registra al cliente en el CRM y abre WhatsApp con el mensaje listo para
  // enviárselo a la constructora — automatiza lo que antes se redactaba a
  // mano cada vez que un cliente se interesaba en un desarrollo.
  async function registrarConConstructora() {
    if (!propiedad) return
    if (!regNombre.trim() || !regTelefono.trim() || !regCorreo.trim()) {
      Alert.alert('Faltan datos', 'Nombre, teléfono y correo son obligatorios para registrar al cliente con la constructora.')
      return
    }
    setRegistrandoConstructora(true)
    try {
      const { data: { user } } = await getUsuarioActual()
      if (!user) return

      const nombreConstructora = propiedad.nombre_constructora?.trim() ?? ''
      const { data: constructora } = nombreConstructora
        ? await supabase.from('constructoras').select('telefono_contacto').eq('nombre', nombreConstructora).maybeSingle()
        : { data: null }

      const { data: clienteCreado, error: errorCliente } = await supabase
        .from('clientes')
        .insert({
          nombre: regNombre.trim(),
          telefono: regTelefono.trim(),
          email: regCorreo.trim(),
          fuente_lead: 'constructora',
          estado: 'por_perfilar',
          notas: `Registrado con constructora "${nombreConstructora || propiedad.nombre_constructora}" — propiedad ${propiedad.codigo}: ${propiedad.titulo}`,
          responsable_id: user.id,
        })
        .select('id')
        .single()
      if (errorCliente) { Alert.alert('Error al registrar', errorCliente.message); return }

      await supabase.from('interacciones').insert({
        cliente_id: clienteCreado.id, user_id: user.id,
        tipo: 'nota', descripcion: `Cliente registrado con constructora "${nombreConstructora}".`,
      })
      // El aviso a los admins y el premio de XP son de un prospectador NUESTRO
      // registrando un lead; un aliado registrando a SU cliente no es ruido
      // nuestro que avisar ni algo que premiar.
      if (!esAliado(rol)) {
        await supabase.rpc('notificar_admins_nuevo_cliente', {
          p_cliente_nombre: regNombre.trim(),
          p_cliente_id: clienteCreado.id,
          p_prospectador_nombre: nombreUsuario ?? 'Un prospectador',
        })
        registrarAccion(user.id, 'agregar_cliente').catch(() => {})
      }

      setModalConstructoraVisible(false)
      setRegNombre(''); setRegTelefono(''); setRegCorreo('')

      const telConstructora = constructora?.telefono_contacto?.trim()
      if (!telConstructora) {
        Alert.alert(
          'Cliente registrado',
          `Se guardó el cliente en el CRM, pero "${nombreConstructora}" no tiene teléfono de contacto configurado todavía. Pide a un admin que lo agregue en Constructoras para poder enviar el WhatsApp automáticamente la próxima vez.`,
        )
        return
      }
      if (!propiedad.created_by) {
        Alert.alert(
          'Cliente registrado',
          'Se guardó el cliente en el CRM, pero no se pudo identificar a qué admin avisarle (la propiedad no tiene un creador registrado). Avísale tú mismo al admin correspondiente.',
        )
        return
      }

      // El mensaje NO se manda desde el celular del prospectador — eso lo
      // enviaría desde su propio número. En vez de eso, se le avisa (campanita
      // + push) al admin que subió la propiedad, con el link de WhatsApp ya
      // armado, para que LO ENVÍE ÉL desde su número configurado.
      const mensajeWa = `Hola, quiero registrar un cliente interesado en ${propiedad.titulo} (${propiedad.codigo}):\n\nNombre: ${regNombre.trim()}\nTeléfono: ${regTelefono.trim()}\nCorreo: ${regCorreo.trim()}`
      const accionUrl = `https://wa.me/${normalizarTelMx(telConstructora)}?text=${encodeURIComponent(mensajeWa)}`
      const tituloNotif = `Enviar registro a ${nombreConstructora}`
      const mensajeNotif = `${nombreUsuario ?? 'Un prospectador'} registró a ${regNombre.trim()} para ${propiedad.titulo}. Toca para abrir WhatsApp y enviarlo.`

      await supabase.rpc('notificar_usuario', {
        p_user_id: propiedad.created_by,
        p_titulo: tituloNotif,
        p_mensaje: mensajeNotif,
        p_tipo: 'registro_constructora',
        p_propiedad_id: propiedad.id,
        p_cliente_id: clienteCreado.id,
        p_accion_url: accionUrl,
      })
      // El push lo maneja el cron procesar-pushes al detectar push_enviado=false

      Alert.alert(
        'Cliente registrado',
        `Se le avisó a ${subidoPor?.nombre ?? 'el admin de esta propiedad'} para que envíe el mensaje a ${nombreConstructora} desde su WhatsApp.`,
      )
    } finally {
      setRegistrandoConstructora(false)
    }
  }

  function agendarValera() {
    if (!propiedad) return
    const nombre = nombreUsuario ?? 'Un prospectador'
    const mensaje = `Hola, ${nombre} quiere agendar una cita para la propiedad *${propiedad.codigo}* con Valera Estudios.`
    abrirChatWhatsApp(`https://wa.me/${VALERA_WA}?text=${encodeURIComponent(mensaje)}`)
  }

  async function abrirModalCita(forzar = false) {
    if (!propiedad) return
    if (esCerrada(propiedad.estado) && !forzar) {
      Alert.alert(
        '⚠️ Propiedad no disponible',
        'Esta propiedad ya fue vendida. ¿Deseas coordinar la cita de todos modos?',
        [
          { text: 'Cancelar', style: 'cancel' },
          { text: 'Continuar', onPress: () => abrirModalCita(true) },
        ]
      )
      return
    }
    setBusquedaCliente('')
    setMostrarFormNuevo(false)
    setNuevoNombre('')
    setNuevoTelefono('')
    setModalCitaVisible(true)
    setLoadingClientes(true)
    const { data: { user } } = await getUsuarioActual()
    const { data } = await supabase
      .from('clientes')
      .select('id, nombre, telefono, estado, tipo_operacion, nivel_interes, email, tipo_credito, presupuesto, zona_busqueda, num_personas, tiene_mascotas, detalle_mascotas, fecha_mudanza, problemas_poliza')
      .eq('responsable_id', user?.id)
      .order('nombre', { ascending: true })
    setClientesCRM(data ?? [])
    setLoadingClientes(false)
  }

  function seleccionarClienteYCoordinar(cliente: ClienteCRM) {
    const manana = new Date()
    manana.setDate(manana.getDate() + 1)
    manana.setHours(10, 0, 0, 0)
    setClienteParaCita(cliente)
    setFechaCita(manana)
    setPasoCita('fecha')
  }

  async function guardarNuevoClienteYCoordinar() {
    if (!nuevoNombre.trim()) {
      if (Platform.OS === 'web') window.alert('El nombre es requerido')
      else Alert.alert('Error', 'El nombre es requerido')
      return
    }
    if (!nuevoTelefono.trim()) {
      if (Platform.OS === 'web') window.alert('El teléfono es requerido')
      else Alert.alert('Error', 'El teléfono es requerido')
      return
    }
    setGuardandoCliente(true)
    const { data: { user } } = await getUsuarioActual()
    const { data, error } = await supabase
      .from('clientes')
      .insert({
        nombre: nuevoNombre.trim(),
        telefono: nuevoTelefono.trim(),
        fuente_lead: 'otro',
        estado: 'cita_por_agendar',
        responsable_id: user?.id,
      })
      .select('id, nombre, telefono, estado')
      .single()
    setGuardandoCliente(false)
    if (!error && data) {
      seleccionarClienteYCoordinar(data)
    } else {
      if (Platform.OS === 'web') window.alert('No se pudo guardar el cliente')
      else Alert.alert('Error', 'No se pudo guardar el cliente')
    }
  }

  async function confirmarCitaConFecha() {
    if (!propiedad || !clienteParaCita) return
    const { data: { user } } = await getUsuarioActual()
    if (!user) return

    await supabase
      .from('clientes')
      .update({
        estado: 'cita_agendada',
        proximo_contacto: fechaCita.toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', clienteParaCita.id)

    const recordatorioFecha = new Date(fechaCita.getTime() - 60 * 60 * 1000)
    const horaStr = fechaCita.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })
    await supabase.from('recordatorios').insert({
      cliente_id: clienteParaCita.id,
      user_id: user.id,
      titulo: `Confirmar cita con ${clienteParaCita.nombre}`,
      descripcion: `Cita para ${propiedad.codigo} a las ${horaStr}. ¿Ya la confirmaste?`,
      fecha_hora: recordatorioFecha.toISOString(),
    })

    await supabase.from('citas_coordinacion').insert({
      cliente_id: clienteParaCita.id,
      prospectador_id: user.id,
      propiedad_id: propiedad.id,
      estado: 'coordinada',
      fecha_cita: fechaCita.toISOString(),
    })

    cerrarModalCita()

    const fechaStr = fechaCita.toLocaleString('es-MX', {
      weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit',
    })
    const constructoraStr = propiedad.es_constructora && propiedad.nombre_constructora
      ? ` (${propiedad.nombre_constructora})`
      : ''
    const infoCliente = construirInfoCliente(clienteParaCita)
    const mensaje = `Hola, quiero coordinar una cita para *${clienteParaCita.nombre}* (${clienteParaCita.telefono}) para la propiedad *${propiedad.codigo}*${constructoraStr} el *${fechaStr}*.${infoCliente}`
    abrirChatWhatsApp(`https://wa.me/${VALERA_WA}?text=${encodeURIComponent(mensaje)}`)
  }


  async function descargarImagenes(seleccion?: { url: string }[]) {
    if (!propiedad) return
    // "Descargar todas": pedir la lista completa (el cache puede tener solo la
    // portada sembrada desde el listado — bajaba 1 sola foto).
    const crudas = seleccion ?? await obtenerImagenesCompletas()
    if (crudas.length === 0) return

    // Qué fotos se bajan, y por qué no siempre todas.
    //
    // Rotar el orden no basta cuando hay muchas fotos: dos personas que suben
    // LAS MISMAS 30 imágenes publican dos anuncios con el mismo contenido,
    // nomás empezando en otro punto. Facebook compara las imágenes, no su orden.
    //
    // Antes de publicar se baja un lote distinto por persona. Ya publicada, se
    // bajan todas: el lote es para que el primer anuncio no salga idéntico al
    // del compañero, no para esconderle fotos a nadie.
    //
    // Si la persona eligió a mano cuáles quiere (botón "Elegir"), se respeta su
    // elección y no se recorta nada.
    const yaPublico = await yaLaPubliqueYo()
    const imagenes = (seleccion || yaPublico)
      ? rotarFotos(crudas, propiedad.id, uid)
      : lotePublicacion(crudas, propiedad.id, uid)
    const recortadas = crudas.length - imagenes.length
    // Se explica SIEMPRE que se recorte. Que a uno le falten fotos sin saber
    // por qué parece una falla de la app, y lo que haría es volver a intentarlo
    // una y otra vez.
    const avisoLote = recortadas > 0
      ? `\n\nTe tocaron ${imagenes.length} de las ${crudas.length} fotos, y es a propósito: si varios subimos las mismas, Facebook ve los anuncios como repetidos y los baja. A cada quien le toca un juego distinto.\n\nEn cuanto marques la publicación aquí, vuelve a tocar este botón y bajas las ${recortadas} que faltan.`
      : ''

    setDescargando(true)
    registrarActividad('descarga')

    if (Platform.OS === 'web') {
      try {
        const idCasa = (propiedad.codigo ?? propiedad.id).replace(/[^a-zA-Z0-9._-]/g, '_')
        // Sin aviso previo: al tocar "Descargar todas" las fotos se bajan solas.
        // Se bajan TODAS en paralelo PRIMERO (por el proxy si la CDN no da CORS).
        // Antes era secuencial con pausa de 500ms (lento) y, cuando fallaba el
        // CORS, abría pestañas nuevas (`target=_blank`) → eso era el parpadeo.
        // Ahora ya no se abren pestañas y descarga mucho más rápido.
        const viaProxy = (u: string) => `https://wsrv.nl/?url=${encodeURIComponent(u)}`
        const objectUrls = await Promise.all(imagenes.map(async (img) => {
          let blob: Blob | null = null
          try { const r = await fetch(img.url); if (r.ok) blob = await r.blob() } catch { /* CORS */ }
          if (!blob) { try { const r = await fetch(viaProxy(img.url)); if (r.ok) blob = await r.blob() } catch { /* */ } }
          return blob ? URL.createObjectURL(blob) : null
        }))
        for (let i = 0; i < objectUrls.length; i++) {
          const u = objectUrls[i]
          if (!u) continue
          const a = document.createElement('a')
          a.href = u
          a.download = `${idCasa}-foto-${i + 1}.jpg`
          document.body.appendChild(a)
          a.click()
          document.body.removeChild(a)
          setTimeout(() => URL.revokeObjectURL(u), 60_000)
          // Pausa mínima entre descargas para que el navegador no las bloquee.
          if (i < objectUrls.length - 1) await new Promise<void>(r => setTimeout(r, 120))
        }
        const bajadas = objectUrls.filter(Boolean).length
        if (bajadas > 0) {
          premiarDescarga(); marcarDesbloqueada(propiedad.id)
          const total = imagenes.length
          window.alert(
            (bajadas === total
              ? `Se ${bajadas === 1 ? 'descargó' : 'descargaron'} ${bajadas} ${bajadas === 1 ? 'foto' : 'fotos'}.`
              : `Se descargaron ${bajadas} de ${total} fotos (${total - bajadas} no se pudieron).`
            ) + avisoLote
          )
        } else {
          window.alert('No se pudo descargar ninguna imagen.')
        }
      } finally {
        setDescargando(false)
      }
    } else {
      // Explica ANTES de que salga la ventana del sistema, y detecta el caso
      // de "acceso limitado", que el sistema reporta como concedido pero deja
      // las fotos donde la galeria no las ensenia.
      if (!(await asegurarPermisoGaleria('las fotos'))) {
        setDescargando(false)
        return
      }

      let guardadas = 0
      const errores: string[] = []
      for (let i = 0; i < imagenes.length; i++) {
        try {
          const url = imagenes[i].url
          const ext = url.split('?')[0].split('.').pop()?.toLowerCase() ?? 'jpg'
          const extValida = ['jpg', 'jpeg', 'png', 'webp', 'heic'].includes(ext) ? ext : 'jpg'
          // cacheDirectory (no documentDirectory): es un archivo temporal, ya
          // una vez copiado a la galería no debe quedarse ocupando espacio
          // permanente de la app — antes se acumulaban para siempre y con
          // varias propiedades publicadas llenaban el almacenamiento del
          // teléfono hasta dejarlo sin memoria.
          const base = `${FileSystem.cacheDirectory}${propiedad.codigo ?? 'prop'}-${i + 1}-${Date.now()}`

          // Intentar descarga directa con timeout de 15 s. Si falla (CDN externo,
          // 403, redirect que expo-file-system no sigue), reintentar vía el proxy
          // wsrv.nl — mismo mecanismo que usa imagenABase64() para el PDF.
          // PRIMERO la version normalizada, no la directa.
          //
          // Antes era al reves y por eso salian de cabeza: hay propiedades con
          // fotos en PNG que llevan dentro una etiqueta EXIF de "girar 180
          // grados" (medido en VR-2419). La app la respeta y se ven bien, pero
          // la galeria de Android y el selector de Facebook la ignoran. Bajar
          // el archivo tal cual se lleva la etiqueta y el problema.
          //
          // El proxy aplica el giro a los pixeles y entrega un JPEG limpio, asi
          // que ya no queda etiqueta que nadie pueda ignorar. De paso pesa como
          // cinco veces menos.
          let dlUri: string | null = null
          const urlNormalizada = imagenParaGaleria(url)
          if (urlNormalizada) {
            try {
              const { uri, status: s } = await conTimeout(
                FileSystem.downloadAsync(urlNormalizada, `${base}.jpg`), 15000
              )
              if (s === 200) dlUri = uri
            } catch { /* el proxy no respondio */ }
          }

          // Respaldo: el archivo original. Puede salir girado, pero es mejor
          // que quedarse sin la foto si el proxy esta caido.
          if (!dlUri) {
            try {
              const { uri, status: s } = await conTimeout(
                FileSystem.downloadAsync(url, `${base}.${extValida}`), 15000
              )
              if (s === 200) dlUri = uri
            } catch { /* timeout o error de red */ }
          }

          if (!dlUri) { errores.push(`img${i + 1}: sin respuesta`); continue }
          await MediaLibrary.createAssetAsync(dlUri)
          FileSystem.deleteAsync(dlUri, { idempotent: true }).catch(() => {})
          guardadas++
        } catch (e: any) {
          errores.push(`img${i + 1}: ${e?.message ?? e}`)
        }
      }
      setDescargando(false)
      if (guardadas > 0) { premiarDescarga(); marcarDesbloqueada(propiedad.id) }
      const total = imagenes.length
      Alert.alert(
        guardadas > 0 ? 'Listo' : 'Error',
        guardadas === 0
          ? `No se pudo guardar ninguna imagen.\n\nError: ${errores[0] ?? 'desconocido'}`
          : (guardadas === total
              ? `Se ${guardadas === 1 ? 'guardó' : 'guardaron'} ${guardadas} ${guardadas === 1 ? 'foto' : 'fotos'} en tu galería.`
              : `Se guardaron ${guardadas} de ${total} fotos (${total - guardadas} no se pudieron descargar).`
            ) + avisoLote
      )
    }
  }

  if (isLoading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="large" color="#1a6470" />
      </View>
    )
  }

  if (!propiedad) {
    return (
      <View style={styles.centered}>
        <Text style={styles.errorText}>No se pudo cargar la propiedad.</Text>
      </View>
    )
  }

  const imagenes = [...(propiedad.propiedad_imagenes ?? [])].sort((a, b) => a.orden - b.orden)

  function irAImagen(index: number) {
    setImagenActual(index)
    scrollRef.current?.scrollToOffset({ offset: index * SCREEN_WIDTH, animated: true })
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={{ paddingBottom: 40 }} refreshControl={refreshControl}>
      <OfflineBanner />
      {/* Galería de imágenes */}
      {imagenes.length > 0 ? (
        <View>
          <View style={{ position: 'relative' }}>
            <FlatList
              ref={scrollRef}
              horizontal
              pagingEnabled
              showsHorizontalScrollIndicator={false}
              data={imagenes}
              keyExtractor={(_, i) => String(i)}
              initialNumToRender={1}
              maxToRenderPerBatch={2}
              windowSize={3}
              getItemLayout={(_, index) => ({ length: SCREEN_WIDTH, offset: SCREEN_WIDTH * index, index })}
              onScroll={(e) => {
                const index = Math.round(e.nativeEvent.contentOffset.x / SCREEN_WIDTH)
                if (index !== imagenActual) setImagenActual(index)
              }}
              scrollEventThrottle={16}
              onMomentumScrollEnd={(e) => {
                const index = Math.round(e.nativeEvent.contentOffset.x / SCREEN_WIDTH)
                setImagenActual(index)
              }}
              renderItem={({ item: img, index: i }) => (
                <TouchableOpacity
                  activeOpacity={0.92}
                  onPress={() => { setLightboxIndex(i); setLightboxVisible(true) }}
                >
                  <Image
                    source={{ uri: thumbFallidas.has(img.url) ? img.url : thumb(img.url, { width: Math.round(SCREEN_WIDTH * 2), quality: 72 }) }}
                    recyclingKey={img.url}
                    style={[styles.imagen, { width: SCREEN_WIDTH, height: heroH }]}
                    contentFit="contain"
                    cachePolicy="memory-disk"
                    priority={i === 0 ? 'high' : 'normal'}
                    transition={120}
                    onError={() => setThumbFallidas(prev => prev.has(img.url) ? prev : new Set(prev).add(img.url))}
                  />
                </TouchableOpacity>
              )}
            />

            {/* Flechas para navegar el carrusel (en web no se puede deslizar
                con el mouse; sin esto solo se ve la primera foto). */}
            {Platform.OS === 'web' && imagenes.length > 1 && imagenActual > 0 && (
              <TouchableOpacity style={[styles.galFlecha, { left: 12 }]} onPress={() => irAImagen(imagenActual - 1)}>
                <Text style={styles.galFlechaTxt}>‹</Text>
              </TouchableOpacity>
            )}
            {Platform.OS === 'web' && imagenes.length > 1 && imagenActual < imagenes.length - 1 && (
              <TouchableOpacity style={[styles.galFlecha, { right: 12 }]} onPress={() => irAImagen(imagenActual + 1)}>
                <Text style={styles.galFlechaTxt}>›</Text>
              </TouchableOpacity>
            )}
            {imagenes.length > 1 && (
              <View style={styles.galContador}>
                <Text style={styles.galContadorTxt}>{imagenActual + 1} / {imagenes.length}</Text>
              </View>
            )}
            {/* Compartir link — ícono circular flotante */}
            <TouchableOpacity style={styles.shareCirc} onPress={compartirLinkFicha} activeOpacity={0.8}>
              <Text style={styles.shareCircTxt}>🔗</Text>
            </TouchableOpacity>
          </View>

          {/* Puntos solo cuando son pocos; con muchas fotos el contador basta. */}
          {imagenes.length > 1 && imagenes.length <= 12 && (
            <View style={styles.paginador}>
              {imagenes.map((_, i) => (
                <TouchableOpacity key={i} onPress={() => irAImagen(i)}>
                  <View style={[styles.punto, i === imagenActual && styles.puntoActivo]} />
                </TouchableOpacity>
              ))}
            </View>
          )}
        </View>
      ) : isFetching ? (
        // Caché sembrada sin fotos todavía + refetch en curso: mostrar carga,
        // no "Sin imágenes" (evita el falso "sin fotos" en redes lentas).
        <View style={[styles.sinImagen, { width: SCREEN_WIDTH, height: heroH }]}>
          <ActivityIndicator size="large" color="#1a6470" />
        </View>
      ) : (
        <View style={[styles.sinImagen, { width: SCREEN_WIDTH }]}>
          <Text style={styles.sinImagenText}>Sin imágenes</Text>
        </View>
      )}

      {/* Video de la propiedad */}
      {propiedad.video_url ? (
        <View style={styles.videoSection}>
          <TouchableOpacity
            style={styles.videoThumb}
            onPress={() => Linking.openURL(propiedad.video_url!)}
            activeOpacity={0.85}
          >
            <View style={styles.videoPlayOverlay}>
              <View style={styles.videoPlayBtn}>
                <Text style={styles.videoPlayIcon}>▶</Text>
              </View>
              <Text style={styles.videoPlayLabel}>Ver video</Text>
            </View>
          </TouchableOpacity>
          <View style={styles.videoBtns}>
            <TouchableOpacity
              style={[styles.videoBtn, { backgroundColor: '#1a6470' }]}
              onPress={guardarVideoEnGaleria}
              disabled={descargandoVideo}
            >
              {descargandoVideo
                ? <ActivityIndicator size="small" color="#fff" />
                : <Text style={styles.videoBtnTxt}>⬇ Guardar</Text>
              }
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.videoBtn, { backgroundColor: '#25D366' }]}
              onPress={compartirVideo}
              disabled={descargandoVideo}
            >
              {descargandoVideo
                ? <ActivityIndicator size="small" color="#fff" />
                : <Text style={styles.videoBtnTxt}>↗ Compartir</Text>
              }
            </TouchableOpacity>
          </View>
        </View>
      ) : null}

      {/* Contenido */}
      <View style={styles.content}>
        {/* Logo de la inmobiliaria — solo staff */}
        {esStaff && propiedad.inmobiliarias?.logo_url && (
          <View style={styles.inmobiliariaLogoWrapper}>
            <Image source={{ uri: propiedad.inmobiliarias.logo_url }} style={styles.inmobiliariaLogo} contentFit="contain" cachePolicy="memory-disk" />
            {propiedad.inmobiliarias.nombre && (
              <Text style={styles.inmobiliariaNombre}>{propiedad.inmobiliarias.nombre}</Text>
            )}
          </View>
        )}

        {/* Badges */}
        <View style={styles.badgeRow}>
          <Text style={styles.codigoBadge}>{propiedad.codigo ?? '—'}</Text>
          {propiedad.tipo && (
            <Text style={styles.tipoBadge}>{capitalize(propiedad.tipo)}</Text>
          )}
          {propiedad.operacion && (
            <Text style={styles.operacionBadge}>{capitalize(propiedad.operacion)}</Text>
          )}
          {propiedad.estado && (
            <Text style={[
              styles.estadoBadge,
              esCerrada(propiedad.estado) && styles.estadoVendida,
              propiedad.estado === 'rentada' && { backgroundColor: colorEstado('rentada') },
            ]}>
              {esCerrada(propiedad.estado)
                ? `${capitalize(propiedad.estado)} · no disponible`
                : capitalize(propiedad.estado)}
            </Text>
          )}
          {propiedad.es_constructora && (
            <TouchableOpacity
              onPress={() => {
                const q = propiedad.nombre_constructora ?? ''
                if (esStaff) router.push(`/(admin)/constructoras?q=${encodeURIComponent(q)}`)
                else router.push(`/(prospectador)/constructoras?q=${encodeURIComponent(q)}`)
              }}
              activeOpacity={0.7}
            >
              <Text style={[styles.constructoraBadge, { textDecorationLine: 'underline' }]}>
                🏗 {propiedad.nombre_constructora ?? 'Constructora'}
              </Text>
            </TouchableOpacity>
          )}
          {esStaff ? (() => {
            // Staff ve: asesor — empresa (o solo uno si falta el otro)
            const asesorNombre = propiedad.asesores?.nombre?.trim() || null
            const empresa = propiedad.inmobiliarias?.nombre?.trim() || propiedad.asesores?.inmobiliaria?.trim() || null
            const etiqueta = asesorNombre && empresa
              ? `${asesorNombre} — ${empresa}`
              : (asesorNombre ?? empresa ?? subidoPor?.nombre ?? null)
            return etiqueta ? <Text style={styles.asesorBadge}>👤 {etiqueta}</Text> : null
          })() : (
            // Prospectadores solo ven quien la subió
            subidoPor ? <Text style={styles.asesorBadge}>👤 {subidoPor.nombre}</Text> : null
          )}
        </View>

        {/* Título y precio */}
        <Text style={styles.titulo}>{propiedad.titulo}</Text>
        <Text style={styles.precio}>{formatPrecio(propiedad.precio)}</Text>
        {propiedad.precio != null && propiedad.precio_anterior != null
          && propiedad.precio < propiedad.precio_anterior
          && propiedad.precio_actualizado_at != null
          && Date.now() - new Date(propiedad.precio_actualizado_at).getTime() < 30 * 86400000 && (
          <View style={styles.precioBajoBadge}>
            <Text style={styles.precioBajoText}>
              ↓ Precio reducido desde ${propiedad.precio_anterior.toLocaleString('es-MX')} MXN
            </Text>
          </View>
        )}
        <Text style={styles.direccion}>{propiedad.direccion}</Text>
        {publicadaHace((propiedad as any).created_at) && (
          <Text style={styles.publicadaHace}>🗓️ Publicada {publicadaHace((propiedad as any).created_at)}</Text>
        )}

        {/* Editar/Eliminar — únicamente sobre las propiedades de SU agencia.
            La base ya lo exige vía RLS (propiedades_update/delete_aliado);
            aquí solo se enseña el botón cuando de verdad va a funcionar. */}
        {esMiPropiedadAliado && (
          <View style={styles.aliadoAccionesRow}>
            <TouchableOpacity
              style={[styles.aliadoAccionBtn, { backgroundColor: '#5e35b1' }]}
              onPress={() => router.push(`/(prospectador)/nueva-propiedad-aliado?id=${propiedad.id}` as any)}
              activeOpacity={0.85}
            >
              <Text style={styles.aliadoAccionTxt}>✎ Editar</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.aliadoAccionBtn, { backgroundColor: '#c0392b' }, borrandoPropiedad && styles.btnDisabled]}
              onPress={confirmarBorradoAliado}
              disabled={borrandoPropiedad}
              activeOpacity={0.85}
            >
              {borrandoPropiedad
                ? <ActivityIndicator color="#fff" size="small" />
                : <Text style={styles.aliadoAccionTxt}>🗑 Eliminar</Text>}
            </TouchableOpacity>
          </View>
        )}

        {/* Contactar Valera — para preguntarle a NUESTRO equipo sobre una
            propiedad del catálogo general. No aplica a una propiedad de una
            inmobiliaria aliada, salvo que esa agencia comparta su catálogo
            con el nuestro (comparte_catalogo) — ahí sí es, para fines
            prácticos, parte del catálogo general. */}
        <View style={styles.accionesRapidas}>
          {!esMiPropiedadAliado && (!propiedad.inmobiliarias?.es_aliada || propiedad.inmobiliarias?.comparte_catalogo) && (
          <>
          <TouchableOpacity
            style={[styles.accionBtn, { backgroundColor: '#25d366' }]}
            onPress={() => {
              abrirChatWhatsApp(`https://wa.me/${VALERA_WA}?text=${encodeURIComponent(`Hola, me interesa la propiedad ${propiedad.codigo}: ${propiedad.titulo}`)}`)
            }}
          >
            <Text style={styles.accionBtnText}>📱 WhatsApp Valera</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.accionBtn, { backgroundColor: '#1a6470' }]}
            onPress={() => Linking.openURL(`tel:${VALERA_PHONE}`)}
          >
            <Text style={styles.accionBtnText}>📞 Llamar</Text>
          </TouchableOpacity>
          </>
          )}
          {propiedad.es_constructora && (
            <TouchableOpacity
              style={[styles.accionBtn, { backgroundColor: '#c9a84c' }]}
              onPress={() => setModalConstructoraVisible(true)}
            >
              <Text style={styles.accionBtnText}>🏗 Registrar con constructora</Text>
            </TouchableOpacity>
          )}
        </View>

        {/* Características */}
        {(propiedad.recamaras != null || propiedad.banos != null || propiedad.medios_banos != null || propiedad.m2 != null || propiedad.m2_terreno != null || propiedad.estacionamientos != null) && (
          <View style={styles.seccion}>
            <Text style={styles.seccionTitulo}>Características</Text>
            <View style={styles.caracteristicasGrid}>
              {propiedad.recamaras != null && (
                <View style={styles.caracteristica}>
                  <Text style={styles.carValor}>{propiedad.recamaras}</Text>
                  <Text style={styles.carLabel}>Recámaras</Text>
                </View>
              )}
              {propiedad.banos != null && (
                <View style={styles.caracteristica}>
                  <Text style={styles.carValor}>{propiedad.banos}</Text>
                  <Text style={styles.carLabel}>Baño{propiedad.banos === 1 ? '' : 's'} completo{propiedad.banos === 1 ? '' : 's'}</Text>
                </View>
              )}
              {propiedad.medios_banos != null && propiedad.medios_banos > 0 && (
                <View style={styles.caracteristica}>
                  <Text style={styles.carValor}>{propiedad.medios_banos}</Text>
                  <Text style={styles.carLabel}>Medio{propiedad.medios_banos === 1 ? '' : 's'} baño{propiedad.medios_banos === 1 ? '' : 's'}</Text>
                </View>
              )}
              {propiedad.m2 != null && (
                <View style={styles.caracteristica}>
                  <Text style={styles.carValor}>{propiedad.m2}</Text>
                  <Text style={styles.carLabel}>m² construcción</Text>
                </View>
              )}
              {propiedad.m2_terreno != null && (
                <View style={styles.caracteristica}>
                  <Text style={styles.carValor}>{propiedad.m2_terreno}</Text>
                  <Text style={styles.carLabel}>m² terreno</Text>
                </View>
              )}
              {propiedad.estacionamientos != null && (
                <View style={styles.caracteristica}>
                  <Text style={styles.carValor}>{propiedad.estacionamientos}</Text>
                  <Text style={styles.carLabel}>Estacionamientos</Text>
                </View>
              )}
            </View>
          </View>
        )}

        {/* Descripción */}
        {propiedad.descripcion ? (
          <View style={styles.seccion}>
            <View style={styles.seccionHeader}>
              <Text style={styles.seccionTitulo}>Descripción</Text>
              <TouchableOpacity
                style={[styles.copiarBtn, descripcionCopiada && styles.copiarBtnActivo]}
                onPress={copiarDescripcion}
              >
                <Text style={[styles.copiarBtnText, descripcionCopiada && styles.copiarBtnTextActivo]}>
                  {descripcionCopiada ? '✓ Copiado' : '📋 Copiar'}
                </Text>
              </TouchableOpacity>
            </View>
            <Text style={styles.descripcion}>{propiedad.descripcion}</Text>
          </View>
        ) : null}

        {/* De dónde salió — el anuncio original del que se importó.
            SOLO para admin, igual que en la pantalla de editar: de dónde
            sacamos una propiedad es información interna, y el resto del equipo
            no tiene por qué ver el anuncio de la otra inmobiliaria.
            Ojo: `rol` es el rol EFECTIVO, así que un admin en modo "ver como"
            tampoco lo ve — que es justo lo que se quiere al revisar qué mira
            cada quien. */}
        {esAdmin(rol) && propiedad.url_origen ? (
          <View style={styles.seccion}>
            <View style={styles.seccionHeader}>
              <Text style={styles.seccionTitulo}>De dónde salió</Text>
              <TouchableOpacity
                style={[styles.copiarBtn, origenCopiado && styles.copiarBtnActivo]}
                onPress={copiarUrlOrigen}
              >
                <Text style={[styles.copiarBtnText, origenCopiado && styles.copiarBtnTextActivo]}>
                  {origenCopiado ? '✓ Copiado' : '📋 Copiar'}
                </Text>
              </TouchableOpacity>
            </View>
            <TouchableOpacity
              style={styles.origenLinkBox}
              onPress={abrirUrlOrigen}
              activeOpacity={0.7}
            >
              <Text style={styles.origenLinkIcono}>🔗</Text>
              <Text style={styles.origenLinkTexto} numberOfLines={2}>{propiedad.url_origen}</Text>
            </TouchableOpacity>
            <Text style={styles.origenLinkHint}>Toca para abrir el anuncio original</Text>
          </View>
        ) : null}

        {/* Ubicación — mapa interactivo (acercar/alejar/mover) + abrir en Google Maps */}
        {propiedad.lat != null && propiedad.lng != null && (
          <View style={styles.seccion}>
            <Text style={styles.seccionTitulo}>Ubicación</Text>
            <View style={styles.mapaWrapper}>
              <PropMapa key={propiedad.id} lat={propiedad.lat} lng={propiedad.lng} titulo={propiedad.titulo} height={340} />
              <TouchableOpacity
                style={styles.mapaOverlayBtn}
                activeOpacity={0.85}
                onPress={() => {
                  const url = `https://www.google.com/maps/search/?api=1&query=${propiedad.lat},${propiedad.lng}`
                  if (Platform.OS === 'web') window.open(url, '_blank')
                  else Linking.openURL(url)
                }}
              >
                <Text style={styles.mapaOverlayBtnText}>🗺️ Abrir en Maps</Text>
              </TouchableOpacity>
            </View>
            <Text style={styles.mapaDireccion}>📍 {propiedad.direccion}</Text>
          </View>
        )}

        {/* Quiénes la publicaron — solo admin/supervisor */}
        {esStaff && (
          <View style={styles.seccion}>
            <Text style={styles.seccionTitulo}>Quiénes la publicaron</Text>
            {(publicadores?.length ?? 0) === 0 ? (
              <Text style={styles.publicadoresVacio}>Nadie la ha publicado aún.</Text>
            ) : (
              <View style={styles.publicadoresLista}>
                {publicadores!.map((p) => (
                  <View key={p.user_id} style={styles.publicadorRow}>
                    <Text style={styles.publicadorNombre} numberOfLines={1}>👤 {p.nombre}</Text>
                    <Text style={styles.publicadorVeces}>×{p.veces} {p.veces === 1 ? 'vez' : 'veces'}</Text>
                  </View>
                ))}
              </View>
            )}
          </View>
        )}

        {/* Mis notas privadas */}
        <View style={styles.seccion}>
          <Text style={styles.seccionTitulo}>Mis notas privadas</Text>
          <TextInput
            style={styles.notaInput}
            placeholder="Escribe tus notas sobre esta propiedad... (solo tú las ves)"
            value={nota}
            onChangeText={setNota}
            multiline
            numberOfLines={4}
            textAlignVertical="top"
          />
          {nota !== notaGuardada && (
            <TouchableOpacity
              style={[styles.notaGuardarBtn, guardandoNota && styles.btnDisabled]}
              onPress={guardarNota}
              disabled={guardandoNota}
            >
              {guardandoNota
                ? <ActivityIndicator color="#fff" size="small" />
                : <Text style={styles.notaGuardarText}>Guardar nota</Text>
              }
            </TouchableOpacity>
          )}
        </View>

        {/* Estado de publicación (tarjeta rediseñada) — es nuestro conteo
            antispam de republicar en redes; no le toca a una cuenta aliada. */}
        {!esAliado(rol) && (
        <View style={styles.pubCard}>
          <View style={styles.pubCardHead}>
            <Text style={styles.pubCardTitle}>Estado de publicación</Text>
            <View style={[
              styles.pubBadge,
              vecesPublicada >= 10 ? styles.pubBadgeLimite : vecesPublicada > 0 ? styles.pubBadgeOk : styles.pubBadgePend,
            ]}>
              <Text style={[
                styles.pubBadgeTxt,
                { color: vecesPublicada >= 10 ? '#c0392b' : vecesPublicada > 0 ? '#0f6b52' : '#a5710f' },
              ]}>
                {vecesPublicada >= 10 ? '🚫 Límite' : vecesPublicada > 0 ? '✅ Publicada' : '⏳ Pendiente'}
              </Text>
            </View>
          </View>

          {/* Barra de progreso X/10 */}
          <View style={styles.pubTrack}>
            <View style={[
              styles.pubFill,
              { width: `${Math.min(100, (vecesPublicada / 10) * 100)}%` as any,
                backgroundColor: vecesPublicada >= 10 ? '#c0392b' : '#1a6855' },
            ]} />
          </View>
          <View style={styles.pubMetaRow}>
            <Text style={styles.pubMetaMain}>{vecesPublicada} de 10 publicaciones</Text>
            {vecesPublicada > 0 && vecesPublicada < 10 && (
              <Text style={styles.pubMetaSub}>Te quedan {10 - vecesPublicada}</Text>
            )}
          </View>
          {vecesPublicada > 0 && fechaPublicacion && (
            <Text style={styles.pubMetaFecha}>
              Última vez: {new Date(fechaPublicacion).toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' })}
            </Text>
          )}

          {/* Botón principal grande */}
          <TouchableOpacity
            style={[
              styles.pubCTA,
              vecesPublicada >= 10 ? styles.pubCTALimite : vecesPublicada > 0 ? styles.pubCTAOk : styles.pubCTAPend,
              (togglingPublicacion || vecesPublicada >= 10) && styles.btnDisabled,
            ]}
            onPress={togglePublicacion}
            disabled={togglingPublicacion || vecesPublicada >= 10}
            activeOpacity={0.85}
          >
            {togglingPublicacion
              ? <ActivityIndicator color="#fff" size="small" />
              : <Text style={styles.pubCTATxt} numberOfLines={1}>
                  {vecesPublicada === 0 ? '📢  Marcar como publicada' : vecesPublicada >= 10 ? '🚫  Límite alcanzado' : '➕  Marcar otra publicación'}
                </Text>}
          </TouchableOpacity>

          {/* Deshacer (sutil, solo si ya se publicó) */}
          {vecesPublicada > 0 && (
            <TouchableOpacity style={styles.pubDeshacerBtn} onPress={deshacerPublicacion} disabled={deshaciendoPub} activeOpacity={0.7}>
              {deshaciendoPub
                ? <ActivityIndicator color="#94a3b8" size="small" />
                : <Text style={styles.pubDeshacerTxt}>↩  Deshacer última publicación (si fue por error)</Text>}
            </TouchableOpacity>
          )}
        </View>
        )}

        {/* Botones descargar imágenes */}
        {imagenes.length > 0 && (
          <View style={styles.descargarRow}>
            {/* Descargar todas directamente */}
            <TouchableOpacity
              style={[styles.descargarBtn, styles.descargarBtnTodas, descargando && styles.btnDisabled]}
              onPress={() => descargarImagenes()}
              disabled={descargando}
            >
              {descargando ? (
                <ActivityIndicator color="#fff" size="small" />
              ) : (
                <Text style={styles.descargarText}>
                  {Platform.OS === 'web' ? '⬇ Todas' : '⬇ Guardar todas'}
                </Text>
              )}
            </TouchableOpacity>

            {/* Elegir cuáles descargar */}
            <TouchableOpacity
              style={[styles.descargarBtn, styles.descargarBtnElegir, (descargando || preparandoSeleccion) && styles.btnDisabled]}
              onPress={async () => {
                setSeleccionadas(new Set())
                // Cargar la lista COMPLETA antes de abrir el modal: si el cache
                // solo tiene la portada, el conteo "X de Y" salía corto (decía 1
                // de 1 cuando había 30). Ahora el modal siempre abre con el total real.
                setPreparandoSeleccion(true)
                await obtenerImagenesCompletas().catch(() => {})
                setPreparandoSeleccion(false)
                setModalSeleccion(true)
              }}
              disabled={descargando || preparandoSeleccion}
            >
              {preparandoSeleccion
                ? <ActivityIndicator color="#fff" size="small" />
                : <Text style={styles.descargarText}>☑ Elegir</Text>}
            </TouchableOpacity>
          </View>
        )}

        {/*
          Se avisa ANTES de descargar, no solo después. Encontrarse con menos
          fotos de las que se ven en pantalla, sin explicación, parece una falla
          de la app: lo natural sería volver a intentarlo varias veces.

          Solo sale cuando de verdad va a recortar, o sea desde
          MINIMO_PARA_RECORTAR fotos y sin haber publicado todavía. El umbral
          es el MISMO que usa lotePublicacion: cuando aquí decía
          "> TOPE_LOTE", una propiedad de 22 fotos anunciaba un recorte que ya
          no ocurre. Con "Elegir" no aplica, porque ahí manda la selección de
          la persona.
        */}
        {imagenes.length >= MINIMO_PARA_RECORTAR && (
          <View style={[styles.loteAviso, vecesPublicada > 0 && styles.loteAvisoListo]}>
            <Text style={[styles.loteAvisoTxt, vecesPublicada > 0 && styles.loteAvisoTxtListo]}>
              {vecesPublicada > 0
                ? `✓ Ya publicaste esta propiedad, así que "${Platform.OS === 'web' ? 'Todas' : 'Guardar todas'}" te baja las ${imagenes.length} fotos completas.`
                : `📸 "${Platform.OS === 'web' ? 'Todas' : 'Guardar todas'}" te va a bajar ${TOPE_LOTE} de las ${imagenes.length} fotos. A cada quien le toca un juego distinto, para que Facebook no vea los anuncios como repetidos. Al marcar tu publicación aquí se desbloquean las demás.`}
            </Text>
          </View>
        )}

        {/* Idioma de la ficha (opcional): afecta el PDF y el link que compartes */}
        <View style={styles.idiomaRow}>
          <Text style={styles.idiomaLabel}>🌐 Idioma de la ficha</Text>
          <View style={styles.idiomaToggle}>
            <TouchableOpacity
              style={[styles.idiomaBtn, idiomaFicha === 'es' && styles.idiomaBtnActive]}
              onPress={() => setIdiomaFicha('es')}
            >
              <Text style={[styles.idiomaBtnTxt, idiomaFicha === 'es' && styles.idiomaBtnTxtActive]}>Español</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.idiomaBtn, idiomaFicha === 'en' && styles.idiomaBtnActive]}
              onPress={() => setIdiomaFicha('en')}
            >
              <Text style={[styles.idiomaBtnTxt, idiomaFicha === 'en' && styles.idiomaBtnTxtActive]}>🇬🇧 English</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Botón generar ficha PDF */}
        <TouchableOpacity
          style={[styles.btnPDF, generandoPDF && styles.btnDisabled]}
          onPress={() => generarFichaPDF(idiomaFicha)}
          disabled={generandoPDF}
        >
          {generandoPDF
            ? <ActivityIndicator color="#fff" size="small" />
            : <Text style={styles.btnPDFText}>📄 {idiomaFicha === 'en' ? 'Generate PDF sheet' : 'Generar ficha PDF'}</Text>
          }
        </TouchableOpacity>

        {/* Matching: clientes del CRM a los que les sirve esta propiedad */}
        {clientesMatch && clientesMatch.length > 0 && (
          <View style={styles.matchBox}>
            <Text style={styles.matchTitulo}>🎯 Le sirve a {clientesMatch.length} de tus clientes</Text>
            <Text style={styles.matchSub}>Encaja con su zona y presupuesto. Toca para enviarle la ficha por WhatsApp.</Text>
            <View style={styles.matchChips}>
              {clientesMatch.map((c) => (
                <TouchableOpacity
                  key={c.id}
                  style={[styles.matchChip, !(c.telefono ?? '').replace(/\D/g, '') && styles.matchChipSinTel]}
                  onPress={() => enviarACliente(c)}
                  disabled={!(c.telefono ?? '').replace(/\D/g, '')}
                >
                  <Text style={styles.matchChipText}>📲 {c.nombre}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        )}

        {/* Enviar la ficha a un cliente por WhatsApp */}
        <TouchableOpacity
          style={[styles.btnEnviarCliente, !propiedad && styles.btnDisabled]}
          onPress={abrirEnviarCliente}
          disabled={!propiedad}
        >
          <Text style={styles.btnEnviarClienteText}>📲 Enviar a mi cliente</Text>
        </TouchableOpacity>

        {/* Popup: elegir a qué cliente enviarle la ficha por WhatsApp */}
        {modalFormulario && propiedad && (
          <CompartirFormulario tipo="ficha" refId={propiedad.codigo} titulo={propiedad.titulo} onClose={() => setModalFormulario(false)} />
        )}

        <Modal visible={modalEnviar} transparent animationType="slide" onRequestClose={() => setModalEnviar(false)}>
          <View style={styles.envOverlay}>
            <View style={styles.envBox}>
              <View style={styles.envHeader}>
                <Text style={styles.envTitulo}>📲 Enviar a mi cliente</Text>
                <TouchableOpacity onPress={() => setModalEnviar(false)} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
                  <Text style={styles.envCerrar}>✕</Text>
                </TouchableOpacity>
              </View>
              <Text style={styles.envSub}>Elige el cliente y se abrirá su WhatsApp con la ficha lista para enviar.</Text>

              <TextInput
                style={styles.envInput}
                placeholder="Buscar cliente…"
                placeholderTextColor="#9aa5ab"
                value={buscaCliente}
                onChangeText={setBuscaCliente}
              />

              {cargandoClientes ? (
                <ActivityIndicator color="#1a6470" style={{ marginVertical: 24 }} />
              ) : (
                <ScrollView style={{ maxHeight: 340 }} keyboardShouldPersistTaps="handled">
                  {clientesEnviar
                    .filter(c => !buscaCliente.trim() || (c.nombre ?? '').toLowerCase().includes(buscaCliente.trim().toLowerCase()))
                    .map(c => {
                      const sinTel = !((c.telefono ?? '').replace(/\D/g, ''))
                      return (
                        <TouchableOpacity
                          key={c.id}
                          style={[styles.envFila, sinTel && { opacity: 0.45 }]}
                          onPress={() => enviarACliente(c)}
                          disabled={sinTel}
                        >
                          <View style={{ flex: 1 }}>
                            <Text style={styles.envNombre}>{c.nombre}</Text>
                            <Text style={styles.envTel}>{sinTel ? 'Sin teléfono' : `📞 ${c.telefono}`}</Text>
                          </View>
                          {!sinTel && <Text style={styles.envWa}>WhatsApp</Text>}
                        </TouchableOpacity>
                      )
                    })}
                  {clientesEnviar.length === 0 && (
                    <Text style={styles.envVacio}>Aún no tienes clientes en tu CRM.</Text>
                  )}
                </ScrollView>
              )}
            </View>
          </View>
        </Modal>

        {/* Botón coordinar cita — con NUESTRO equipo, sobre una propiedad que
            para un aliado es suya. Su propia agenda va por citas-aliado.tsx. */}
        {!esAliado(rol) && (
        <>
        <TouchableOpacity
          style={[styles.btnCita, !propiedad && styles.btnDisabled]}
          onPress={() => abrirModalCita()}
          disabled={!propiedad}
        >
          <Text style={styles.btnCitaText}>
            📅 Coordinar cita con Valera
          </Text>
        </TouchableOpacity>

        {esCerrada(propiedad?.estado) && (
          <View style={styles.avisoVendida}>
            <Text style={styles.avisoVendidaText}>
              ⚠️ Esta propiedad ya se {propiedad?.estado === 'rentada' ? 'rentó' : 'vendió'}. Si coordinás la cita, avisa al cliente que puede no estar disponible.
            </Text>
          </View>
        )}
        </>
        )}

        {/* Compartir con formulario de registro */}
        <TouchableOpacity style={styles.btnFormulario} onPress={() => setModalFormulario(true)} disabled={!propiedad}>
          <Text style={styles.btnFormularioText}>📝  Compartir con formulario</Text>
        </TouchableOpacity>

        {/* Botón solicitar diseño con André (monedas/cofres) y el de impulsar
            con campaña — ambos son herramientas de MARKETING de Valera para
            nuestras propias publicaciones; no aplica a una cuenta aliada,
            que ni junta monedas ni paga campañas con nosotros. */}
        {!esAliado(rol) && (
        <>
        {(() => {
          const tokens = disenoTokens ?? 0
          const bloqueado = tokens <= 0
          return (
            <TouchableOpacity
              style={[styles.btnDiseno, bloqueado && { backgroundColor: '#8a7a3f' }, (!propiedad || solicitandoDiseno) && styles.btnDisabled]}
              onPress={pedirDiseno}
              disabled={!propiedad || solicitandoDiseno}
            >
              {solicitandoDiseno
                ? <ActivityIndicator color="#fff" size="small" />
                : <Text style={styles.btnDisenoText}>
                    {bloqueado ? '🔒 Diseño profesional' : `🎨 Solicitar diseño con André (${tokens})`}
                  </Text>
              }
            </TouchableOpacity>
          )
        })()}
        <Text style={styles.btnDisenoHint}>
          {(disenoTokens ?? 0) > 0
            ? `Tienes ${disenoTokens} diseño${disenoTokens === 1 ? '' : 's'} disponible${disenoTokens === 1 ? '' : 's'}`
            : 'Desbloquéalo con 50 monedas o gánalo en los cofres'}
        </Text>

        {/* Modal: conseguir un token de diseño */}
        <Modal visible={modalDiseno} transparent animationType="fade" onRequestClose={() => setModalDiseno(false)}>
          <TouchableOpacity style={styles.envOverlay} activeOpacity={1} onPress={() => setModalDiseno(false)}>
            <View style={[styles.envBox, { alignItems: 'center' }]}>
              <Text style={{ fontSize: 40 }}>🎨</Text>
              <Text style={styles.envTitulo}>Diseño profesional</Text>
              <Text style={{ color: '#5a6b78', textAlign: 'center', marginTop: 6, marginBottom: 4, fontSize: 13.5 }}>
                Necesitas un diseño para pedírselo a André. Cómpralo por 50 monedas (máx. 2 al día) o gánalo en los cofres. Se guarda como token para usarlo cuando quieras.
              </Text>
              <Text style={{ color: '#1a6470', fontWeight: '800', marginVertical: 8 }}>
                Tienes {disenoTokens ?? 0} diseño{(disenoTokens ?? 0) === 1 ? '' : 's'}
              </Text>
              <TouchableOpacity
                style={[styles.btnDiseno, { alignSelf: 'stretch' }, comprandoDiseno && styles.btnDisabled]}
                onPress={comprarDiseno}
                disabled={comprandoDiseno}
              >
                {comprandoDiseno
                  ? <ActivityIndicator color="#fff" size="small" />
                  : <Text style={styles.btnDisenoText}>Comprar por 50 💰</Text>}
              </TouchableOpacity>
              {(disenoTokens ?? 0) > 0 && (
                <TouchableOpacity
                  style={{ marginTop: 10, paddingVertical: 8 }}
                  onPress={() => { setModalDiseno(false); pedirDiseno() }}
                >
                  <Text style={{ color: '#16a34a', fontWeight: '800' }}>Usar uno ahora →</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity style={{ marginTop: 6, paddingVertical: 6 }} onPress={() => setModalDiseno(false)}>
                <Text style={{ color: '#94a3b8' }}>Cerrar</Text>
              </TouchableOpacity>
            </View>
          </TouchableOpacity>
        </Modal>

        {/* Botón agendar con Valera */}
        <TouchableOpacity
          style={[styles.btnValera, !propiedad && styles.btnDisabled]}
          onPress={agendarValera}
          disabled={!propiedad}
        >
          <Text style={styles.btnValeraText}>📣 Impulsar la promoción de la propiedad mediante una campaña</Text>
        </TouchableOpacity>
        </>
        )}


        {/* ── Opciones similares (misma zona, precio y características) ── */}
        {similares && similares.length > 0 && (
          <View style={styles.similaresSection}>
            <Text style={styles.similaresTitulo}>Opciones similares</Text>
            <Text style={styles.similaresSub}>En la misma zona y rango de precio</Text>
            <View style={{ position: 'relative' }}>
              <ScrollView
                ref={similaresRef}
                horizontal
                showsHorizontalScrollIndicator={false}
                scrollEventThrottle={16}
                onScroll={(e) => { similaresX.current = e.nativeEvent.contentOffset.x }}
                contentContainerStyle={{ gap: 10, paddingRight: 12 }}
              >
                {similares.map(sp => (
                  <TouchableOpacity
                    key={sp.id}
                    style={styles.simCard}
                    activeOpacity={0.85}
                    onPress={() => router.push(`/(prospectador)/detalle-propiedad?id=${sp.id}` as any)}
                  >
                    {sp.imagen
                      ? <Image source={{ uri: thumb(sp.imagen) }} style={styles.simImg} contentFit="cover" cachePolicy="memory-disk" />
                      : <View style={[styles.simImg, styles.simImgPlaceholder]}><Text style={{ fontSize: 26 }}>🏠</Text></View>
                    }
                    <View style={styles.simInfo}>
                      <Text style={styles.simTitulo} numberOfLines={2}>{sp.titulo}</Text>
                      <Text style={styles.simPrecio}>{formatPrecio(sp.precio)}</Text>
                      <Text style={styles.simSpecs} numberOfLines={1}>
                        {[
                          sp.recamaras != null ? `${sp.recamaras} rec` : null,
                          sp.banos != null ? `${sp.banos} baños` : null,
                          sp.m2 != null ? `${sp.m2} m²` : null,
                        ].filter(Boolean).join('  ·  ') || (sp.tipo ? capitalize(sp.tipo) : '')}
                      </Text>
                    </View>
                  </TouchableOpacity>
                ))}
              </ScrollView>

              {Platform.OS === 'web' && similares.length > 2 && (
                <>
                  <TouchableOpacity
                    style={[styles.simArrow, { left: 2 }]}
                    onPress={() => similaresRef.current?.scrollTo({ x: Math.max(0, similaresX.current - 600), animated: true })}
                  >
                    <Text style={styles.simArrowTxt}>‹</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.simArrow, { right: 2 }]}
                    onPress={() => similaresRef.current?.scrollTo({ x: similaresX.current + 600, animated: true })}
                  >
                    <Text style={styles.simArrowTxt}>›</Text>
                  </TouchableOpacity>
                </>
              )}
            </View>
          </View>
        )}

        {/* Botón volver */}
        <TouchableOpacity
          style={styles.volverBtn}
          onPress={() => {
            if (router.canGoBack()) {
              router.back()
            } else {
              router.replace('/(prospectador)/propiedades')
            }
          }}
        >
          <Text style={styles.volverText}>← Volver a propiedades</Text>
        </TouchableOpacity>
      </View>

      {/* ── Lightbox de imágenes ── */}
      <Modal
        visible={lightboxVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setLightboxVisible(false)}
        statusBarTranslucent
      >
        <View style={styles.lbOverlay}>
          {/* Cerrar */}
          <TouchableOpacity style={styles.lbClose} onPress={() => setLightboxVisible(false)}>
            <Text style={styles.lbCloseTxt}>✕</Text>
          </TouchableOpacity>

          {/* Contador */}
          {imagenes.length > 1 && (
            <Text style={styles.lbCounter}>{lightboxIndex + 1} / {imagenes.length}</Text>
          )}

          {/* Imagen principal — click fuera cierra */}
          <TouchableOpacity
            activeOpacity={1}
            style={{ flex: 1, width: '100%', justifyContent: 'center', alignItems: 'center' }}
            onPress={() => setLightboxVisible(false)}
          >
            <TouchableOpacity activeOpacity={1} onPress={() => {}}>
              <View style={{ width: SCREEN_WIDTH, height: SCREEN_HEIGHT * 0.72, justifyContent: 'center', alignItems: 'center' }}>
                {lightboxLoading && (
                  <ActivityIndicator color="rgba(255,255,255,0.7)" size="large" style={{ position: 'absolute', zIndex: 1 }} />
                )}
                <Image
                  source={{ uri: imagenes[lightboxIndex]?.url }}
                  style={{ position: 'absolute', width: SCREEN_WIDTH, height: SCREEN_HEIGHT * 0.72 }}
                  contentFit="contain"
                  cachePolicy="memory-disk"
                  onLoad={() => setLightboxLoading(false)}
                />
              </View>
            </TouchableOpacity>
          </TouchableOpacity>

          {/* Flechas */}
          {imagenes.length > 1 && lightboxIndex > 0 && (
            <TouchableOpacity style={[styles.lbArrow, styles.lbArrowLeft]} onPress={() => setLightboxIndex(i => i - 1)}>
              <Text style={styles.lbArrowTxt}>‹</Text>
            </TouchableOpacity>
          )}
          {imagenes.length > 1 && lightboxIndex < imagenes.length - 1 && (
            <TouchableOpacity style={[styles.lbArrow, styles.lbArrowRight]} onPress={() => setLightboxIndex(i => i + 1)}>
              <Text style={styles.lbArrowTxt}>›</Text>
            </TouchableOpacity>
          )}

          {/* Miniaturas */}
          {imagenes.length > 1 && (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.lbThumbs}
              contentContainerStyle={{ paddingHorizontal: 12, gap: 6, alignItems: 'center' }}
            >
              {imagenes.map((img, i) => (
                <TouchableOpacity key={i} onPress={() => setLightboxIndex(i)}>
                  <ThumbImage
                    url={img.url}
                    opts={{ width: 160, quality: 55 }}
                    style={[styles.lbThumb, i === lightboxIndex && styles.lbThumbActive]}
                  />
                </TouchableOpacity>
              ))}
            </ScrollView>
          )}
        </View>
      </Modal>

      {/* Modal selección de fotos a descargar */}
      <Modal
        visible={modalSeleccion}
        animationType="slide"
        transparent
        onRequestClose={() => setModalSeleccion(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.modalSeleccionCard, { maxHeight: SCREEN_HEIGHT * 0.85 }]}>
            <View style={styles.modalSeleccionHeader}>
              <Text style={styles.modalSeleccionTitle}>Selecciona las fotos</Text>
              <Text style={styles.modalSeleccionSub}>{seleccionadas.size} de {imagenes.length} seleccionadas</Text>
            </View>

            <TouchableOpacity
              style={styles.seleccionarTodasBtn}
              onPress={() => {
                if (seleccionadas.size === imagenes.length) setSeleccionadas(new Set())
                else setSeleccionadas(new Set(imagenes.map((_, i) => i)))
              }}
            >
              <Text style={styles.seleccionarTodasText}>
                {seleccionadas.size === imagenes.length ? 'Quitar todas' : 'Seleccionar todas'}
              </Text>
            </TouchableOpacity>

            <FlatList
              data={imagenes}
              keyExtractor={(_, i) => String(i)}
              numColumns={3}
              contentContainerStyle={{ padding: 8 }}
              renderItem={({ item, index }) => {
                const elegida = seleccionadas.has(index)
                return (
                  <TouchableOpacity
                    style={styles.miniaturaSeleccion}
                    onPress={() => {
                      setSeleccionadas(prev => {
                        const next = new Set(prev)
                        if (next.has(index)) next.delete(index)
                        else next.add(index)
                        return next
                      })
                    }}
                  >
                    <ThumbImage url={item.url} opts={{ width: 200, quality: 55 }} style={styles.miniaturaSeleccionImg} />
                    <View style={[styles.miniaturaCheck, elegida && styles.miniaturaCheckActivo]}>
                      {elegida && <Text style={styles.miniaturaCheckText}>✓</Text>}
                    </View>
                  </TouchableOpacity>
                )
              }}
            />

            <View style={styles.modalSeleccionFooter}>
              <TouchableOpacity style={styles.modalSeleccionCancelar} onPress={() => setModalSeleccion(false)}>
                <Text style={styles.modalSeleccionCancelarText}>Cancelar</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalSeleccionDescargar, seleccionadas.size === 0 && styles.btnDisabled]}
                disabled={seleccionadas.size === 0}
                onPress={() => {
                  const elegidas = imagenes.filter((_, i) => seleccionadas.has(i))
                  setModalSeleccion(false)
                  descargarImagenes(elegidas)
                }}
              >
                <Text style={styles.modalSeleccionDescargarText}>
                  {Platform.OS === 'web' ? `Descargar (${seleccionadas.size})` : `Guardar en galería (${seleccionadas.size})`}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Modal selección de cliente / fecha de cita */}
      <Modal
        visible={modalCitaVisible}
        animationType="slide"
        transparent
        onRequestClose={cerrarModalCita}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitulo}>
                {pasoCita === 'seleccion' ? 'Seleccionar cliente' : '¿Cuándo es la cita?'}
              </Text>
              <TouchableOpacity onPress={cerrarModalCita}>
                <Text style={styles.modalCerrar}>✕</Text>
              </TouchableOpacity>
            </View>

            {pasoCita === 'seleccion' && (
              <>
                <TextInput
                  style={styles.modalBusqueda}
                  placeholder="Buscar por nombre o teléfono..."
                  value={busquedaCliente}
                  onChangeText={setBusquedaCliente}
                  autoCapitalize="none"
                  autoCorrect={false}
                />

                {loadingClientes ? (
                  <ActivityIndicator color="#1a6470" style={{ marginVertical: 24 }} />
                ) : (
                  <FlatList
                    data={clientesCRM.filter((c) => {
                      const q = busquedaCliente.trim().toLowerCase()
                      if (!q) return true
                      return c.nombre.toLowerCase().includes(q) || c.telefono.includes(q)
                    })}
                    keyExtractor={(item) => item.id}
                    style={{ maxHeight: 320 }}
                    ListEmptyComponent={
                      <Text style={styles.modalVacio}>
                        {busquedaCliente.trim() ? 'Sin resultados.' : 'No hay clientes en el CRM.'}
                      </Text>
                    }
                    renderItem={({ item }) => (
                      <TouchableOpacity
                        style={styles.clienteRow}
                        onPress={() => seleccionarClienteYCoordinar(item)}
                      >
                        <View style={{ flex: 1 }}>
                          <Text style={styles.clienteNombre}>{item.nombre}</Text>
                          <Text style={styles.clienteTelefono}>{item.telefono}</Text>
                        </View>
                        <Text style={styles.clienteEstado}>
                          {ESTADOS_LABEL[item.estado] ?? item.estado}
                        </Text>
                      </TouchableOpacity>
                    )}
                  />
                )}

                {/* Formulario nuevo cliente */}
                {mostrarFormNuevo ? (
                  <View style={styles.formNuevo}>
                    <Text style={styles.formNuevoTitulo}>Nuevo cliente</Text>
                    <TextInput
                      style={styles.formInput}
                      placeholder="Nombre *"
                      value={nuevoNombre}
                      onChangeText={setNuevoNombre}
                      autoCapitalize="words"
                    />
                    <TextInput
                      style={styles.formInput}
                      placeholder="Teléfono *"
                      value={nuevoTelefono}
                      onChangeText={setNuevoTelefono}
                      keyboardType="phone-pad"
                    />
                    <View style={styles.formNuevoBtns}>
                      <TouchableOpacity
                        style={styles.formBtnCancelar}
                        onPress={() => setMostrarFormNuevo(false)}
                      >
                        <Text style={styles.formBtnCancelarText}>Cancelar</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[styles.formBtnGuardar, guardandoCliente && styles.btnDisabled]}
                        onPress={guardarNuevoClienteYCoordinar}
                        disabled={guardandoCliente}
                      >
                        {guardandoCliente
                          ? <ActivityIndicator color="#fff" size="small" />
                          : <Text style={styles.formBtnGuardarText}>Guardar y agendar</Text>
                        }
                      </TouchableOpacity>
                    </View>
                  </View>
                ) : (
                  <TouchableOpacity
                    style={styles.btnNuevoCliente}
                    onPress={() => setMostrarFormNuevo(true)}
                  >
                    <Text style={styles.btnNuevoClienteText}>+ Agregar nuevo cliente</Text>
                  </TouchableOpacity>
                )}
              </>
            )}

            {pasoCita === 'fecha' && clienteParaCita && (
              <View style={styles.pickerFechaContainer}>
                <Text style={styles.pickerSubtitulo}>{clienteParaCita.nombre}</Text>

                <View style={styles.pickerRow}>
                  <TouchableOpacity
                    style={styles.pickerArrow}
                    onPress={() => {
                      const d = new Date(fechaCita)
                      d.setDate(d.getDate() - 1)
                      setFechaCita(d)
                    }}
                  >
                    <Text style={styles.pickerArrowText}>◀</Text>
                  </TouchableOpacity>
                  <Text style={styles.pickerValor}>
                    {fechaCita.toLocaleDateString('es-MX', { weekday: 'short', day: 'numeric', month: 'short' })}
                  </Text>
                  <TouchableOpacity
                    style={styles.pickerArrow}
                    onPress={() => {
                      const d = new Date(fechaCita)
                      d.setDate(d.getDate() + 1)
                      setFechaCita(d)
                    }}
                  >
                    <Text style={styles.pickerArrowText}>▶</Text>
                  </TouchableOpacity>
                </View>

                <View style={styles.pickerRow}>
                  <TouchableOpacity
                    style={styles.pickerArrow}
                    onPress={() => {
                      const d = new Date(fechaCita)
                      d.setMinutes(d.getMinutes() - 30)
                      setFechaCita(d)
                    }}
                  >
                    <Text style={styles.pickerArrowText}>◀</Text>
                  </TouchableOpacity>
                  <Text style={styles.pickerValor}>
                    {fechaCita.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}
                  </Text>
                  <TouchableOpacity
                    style={styles.pickerArrow}
                    onPress={() => {
                      const d = new Date(fechaCita)
                      d.setMinutes(d.getMinutes() + 30)
                      setFechaCita(d)
                    }}
                  >
                    <Text style={styles.pickerArrowText}>▶</Text>
                  </TouchableOpacity>
                </View>

                <Text style={styles.pickerHint}>
                  Recibirás un recordatorio 1 hora antes de la cita.
                </Text>

                <TouchableOpacity style={styles.btnConfirmarCita} onPress={confirmarCitaConFecha}>
                  <Text style={styles.btnConfirmarCitaText}>Coordinar por WhatsApp</Text>
                </TouchableOpacity>

                <TouchableOpacity style={styles.btnVolverPaso} onPress={() => setPasoCita('seleccion')}>
                  <Text style={styles.btnVolverPasoText}>← Cambiar cliente</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        </View>
      </Modal>

      {/* Modal: Registrar con constructora */}
      <Modal visible={modalConstructoraVisible} transparent animationType="slide" onRequestClose={() => setModalConstructoraVisible(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitulo}>Registrar con constructora</Text>
              <TouchableOpacity onPress={() => setModalConstructoraVisible(false)}>
                <Text style={styles.modalCerrar}>✕</Text>
              </TouchableOpacity>
            </View>

            <Text style={[styles.pickerHint, { marginBottom: 12 }]}>
              Estos datos se guardan en el CRM y se preparan en un mensaje de WhatsApp listo para enviárselo a {propiedad?.nombre_constructora ?? 'la constructora'}.
            </Text>

            <TextInput
              style={styles.formInput}
              placeholder="Nombre del cliente *"
              value={regNombre}
              onChangeText={setRegNombre}
              autoCapitalize="words"
            />
            <TextInput
              style={styles.formInput}
              placeholder="Teléfono del cliente *"
              value={regTelefono}
              onChangeText={setRegTelefono}
              keyboardType="phone-pad"
            />
            <TextInput
              style={styles.formInput}
              placeholder="Correo del cliente *"
              value={regCorreo}
              onChangeText={setRegCorreo}
              keyboardType="email-address"
              autoCapitalize="none"
            />

            <TouchableOpacity
              style={[styles.btnConfirmarCita, registrandoConstructora && { opacity: 0.6 }]}
              onPress={registrarConConstructora}
              disabled={registrandoConstructora}
            >
              {registrandoConstructora
                ? <ActivityIndicator color="#fff" />
                : <Text style={styles.btnConfirmarCitaText}>Registrar y abrir WhatsApp</Text>
              }
            </TouchableOpacity>
            <TouchableOpacity style={styles.btnVolverPaso} onPress={() => setModalConstructoraVisible(false)}>
              <Text style={styles.btnVolverPasoText}>Cancelar</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f5f5f5' },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  errorText: { color: '#aaa', fontSize: 15 },

  // El alto real se pasa inline (heroH). El fondo claro hace que las barras de
  // una foto vertical se fundan en vez de verse como un marco gris oscuro.
  imagen: { height: 340, backgroundColor: '#eef2f3' },

  // Opciones similares
  similaresSection: { marginTop: 26, marginBottom: 6 },
  similaresTitulo: { fontSize: 18, fontWeight: '800', color: '#1a1a2e', marginBottom: 2 },
  similaresSub: { fontSize: 12, color: '#8aa0ab', marginBottom: 12 },
  simCard: {
    width: 190, borderRadius: 12, backgroundColor: '#fff',
    borderWidth: 1, borderColor: '#e8eef0', overflow: 'hidden',
  },
  simImg: { width: 190, height: 120 },
  simImgPlaceholder: { backgroundColor: '#e8f4f8', alignItems: 'center', justifyContent: 'center' },
  simInfo: { padding: 10 },
  simTitulo: { fontSize: 12, fontWeight: '700', color: '#1a1a2e', marginBottom: 4, minHeight: 32 },
  simPrecio: { fontSize: 14, fontWeight: '800', color: '#1a6470', marginBottom: 3 },
  simSpecs: { fontSize: 11, color: '#8aa0ab' },
  simArrow: {
    position: 'absolute', top: 42,
    width: 36, height: 36, borderRadius: 18,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center', justifyContent: 'center', zIndex: 5,
    // @ts-ignore — cursor solo aplica en web
    cursor: 'pointer',
  },
  simArrowTxt: { color: '#fff', fontSize: 24, fontWeight: '700', lineHeight: 26, marginTop: -2 },
  sinImagen: {
    height: 180,
    backgroundColor: '#e0e0e0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sinImagenText: { color: '#aaa', fontSize: 14 },

  galFlecha: {
    position: 'absolute', top: 150,
    width: 40, height: 40, borderRadius: 20,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center', justifyContent: 'center',
    zIndex: 5,
    // @ts-ignore — cursor solo aplica en web
    cursor: 'pointer',
  },
  galFlechaTxt: { color: '#fff', fontSize: 28, fontWeight: '700', lineHeight: 30, marginTop: -3 },
  galContador: {
    position: 'absolute', bottom: 10, right: 10,
    backgroundColor: 'rgba(0,0,0,0.55)', borderRadius: 12,
    paddingHorizontal: 10, paddingVertical: 4, zIndex: 5,
  },
  galContadorTxt: { color: '#fff', fontSize: 12, fontWeight: '700' },
  shareCirc: {
    position: 'absolute', top: 12, right: 12, zIndex: 6,
    width: 40, height: 40, borderRadius: 20,
    backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center',
  },
  shareCircTxt: { fontSize: 18 },

  paginador: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: 10,
    gap: 6,
    backgroundColor: '#1a6470',
  },
  punto: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: 'rgba(255,255,255,0.4)',
  },
  puntoActivo: {
    backgroundColor: '#fff',
    width: 9,
    height: 9,
  },

  content: { padding: 20 },

  inmobiliariaLogoWrapper: { alignItems: 'center', marginBottom: 14 },
  inmobiliariaLogo: { width: 180, height: 70 },
  inmobiliariaNombre: { fontSize: 13, color: '#888', fontWeight: '600', marginTop: 4 },

  badgeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  codigoBadge: {
    fontSize: 12,
    fontWeight: '700',
    color: '#fff',
    backgroundColor: '#1a6470',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
    overflow: 'hidden',
  },
  tipoBadge: {
    fontSize: 12,
    color: '#555',
    backgroundColor: '#e8e8e8',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
  },
  operacionBadge: {
    fontSize: 12,
    color: '#1a6b3a',
    backgroundColor: '#d4f0e0',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
    fontWeight: '600',
  },
  estadoBadge: {
    fontSize: 12,
    color: '#1a6470',
    backgroundColor: '#d4e8f5',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
    fontWeight: '600',
  },
  // En la ficha es donde alguien decide coordinar una cita, así que el estado
  // cerrado no se insinúa en tono pastel: va en sólido y en mayúsculas.
  estadoVendida: {
    color: '#fff',
    backgroundColor: '#c0392b',
    fontWeight: '900',
    letterSpacing: 0.8,
    textTransform: 'uppercase',
  },
  avisoVendida: {
    backgroundColor: '#fff8e1',
    borderColor: '#fbc02d',
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginTop: 8,
  },
  avisoVendidaText: {
    color: '#7c5a00',
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 18,
  },


  titulo: { fontSize: 22, fontWeight: '800', color: '#1a6470', marginBottom: 6 },
  precio: { fontSize: 20, fontWeight: '700', color: '#1a6470', marginBottom: 4 },
  precioBajoBadge: {
    backgroundColor: '#f0fdf4', borderLeftWidth: 3, borderLeftColor: '#16a34a',
    paddingHorizontal: 10, paddingVertical: 5, borderRadius: 5, marginBottom: 6, alignSelf: 'flex-start',
  },
  precioBajoText: { fontSize: 12, fontWeight: '700', color: '#15803d' },
  aliadoAccionesRow: { flexDirection: 'row', gap: 10, marginTop: 10, marginBottom: 4 },
  aliadoAccionBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    paddingVertical: 11, borderRadius: 10,
  },
  aliadoAccionTxt: { color: '#fff', fontWeight: '800', fontSize: 13.5 },
  direccion: { fontSize: 14, color: '#888', marginBottom: 4 },
  publicadaHace: { fontSize: 12.5, color: '#9aa5ab', marginBottom: 20 },

  seccion: {
    backgroundColor: '#fff',
    borderRadius: 14,
    padding: 16,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#eee',
  },
  seccionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  seccionTitulo: {
    fontSize: 13,
    fontWeight: '700',
    color: '#888',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  // El link de origen: una caja tocable, no un texto suelto. El dedo necesita
  // area, y el link puede ser larguisimo (inmuebles24 mete medio parrafo en la
  // ruta), asi que se corta a dos lineas en vez de empujar el ancho.
  origenLinkBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    marginTop: 8,
    padding: 12,
    borderRadius: 10,
    backgroundColor: '#eef6f7',
    borderWidth: 1,
    borderColor: '#cfe3e6',
  },
  origenLinkIcono: {
    fontSize: 15,
    lineHeight: 20,
  },
  origenLinkTexto: {
    flex: 1,
    color: '#1a6470',
    fontSize: 13,
    lineHeight: 20,
    fontWeight: '600',
    textDecorationLine: 'underline',
  },
  origenLinkHint: {
    marginTop: 6,
    fontSize: 11,
    color: '#999',
  },
  copiarBtn: {
    borderWidth: 1,
    borderColor: '#1a6470',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  copiarBtnActivo: {
    backgroundColor: '#1a6470',
    borderColor: '#1a6470',
  },
  copiarBtnText: {
    fontSize: 12,
    color: '#1a6470',
    fontWeight: '600',
  },
  copiarBtnTextActivo: {
    color: '#fff',
  },

  caracteristicasGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  caracteristica: {
    alignItems: 'center',
    backgroundColor: '#f5f5f5',
    borderRadius: 10,
    paddingHorizontal: 20,
    paddingVertical: 12,
    minWidth: 80,
  },
  carValor: { fontSize: 22, fontWeight: '800', color: '#1a6470' },
  carLabel: { fontSize: 12, color: '#888', marginTop: 2 },

  descripcion: { fontSize: 15, color: '#444', lineHeight: 23 },

  mapaImagen: {
    width: '100%',
    height: 180,
    borderRadius: 12,
    backgroundColor: '#e0e0e0',
  },
  mapaDireccion: { fontSize: 13, color: '#666', marginTop: 8 },
  mapaWrapper: { position: 'relative' },
  mapaOverlayBtn: {
    position: 'absolute',
    top: 10,
    right: 10,
    zIndex: 1000,
    backgroundColor: '#1a6470',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    flexDirection: 'row',
    alignItems: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 5,
    elevation: 6,
  },
  mapaOverlayBtnText: { color: '#fff', fontSize: 13, fontWeight: '800' },

  btnWhatsapp: {
    backgroundColor: '#25D366',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    marginBottom: 10,
  },
  btnWhatsappText: {
    color: '#fff',
    fontSize: 15,
    fontWeight: '700',
  },
  btnCompartirFotos: {
    borderWidth: 1.5,
    borderColor: '#25D366',
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
  },
  btnCompartirFotosText: {
    color: '#128C7E',
    fontSize: 14,
    fontWeight: '700',
  },

  btnDisabled: { opacity: 0.6 },

  descargarRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 12,
  },
  loteAviso: {
    backgroundColor: '#fff6e5',
    borderLeftWidth: 3,
    borderLeftColor: '#e08e3c',
    borderRadius: 8,
    paddingVertical: 10,
    paddingHorizontal: 12,
    marginBottom: 12,
  },
  loteAvisoListo: {
    backgroundColor: '#e8f5ee',
    borderLeftColor: '#1a8a5a',
  },
  loteAvisoTxt: {
    fontSize: 12,
    lineHeight: 17,
    color: '#5c4a2a',
  },
  // El café del aviso ámbar no se lee sobre el verde del aviso ya publicado.
  loteAvisoTxtListo: {
    color: '#1d4b36',
  },
  descargarBtn: {
    backgroundColor: '#1a6470',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
  },
  descargarBtnTodas: { flex: 3 },
  descargarBtnElegir: { flex: 2, backgroundColor: '#1e3a4a' },
  descargarText: { color: '#fff', fontSize: 15, fontWeight: '700' },

  modalSeleccionCard: {
    backgroundColor: '#fff',
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    paddingTop: 16,
  },
  modalSeleccionHeader: { paddingHorizontal: 16, marginBottom: 10 },
  modalSeleccionTitle: { fontSize: 17, fontWeight: '800', color: '#1a1a2e' },
  modalSeleccionSub: { fontSize: 13, color: '#888', marginTop: 2 },
  seleccionarTodasBtn: { alignSelf: 'flex-end', marginRight: 16, marginBottom: 6 },
  seleccionarTodasText: { color: '#1a6470', fontWeight: '700', fontSize: 13 },
  miniaturaSeleccion: {
    width: '32%',
    aspectRatio: 1,
    margin: '0.65%',
    borderRadius: 8,
    overflow: 'hidden',
  },
  miniaturaSeleccionImg: { width: '100%', height: '100%' },
  miniaturaCheck: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: 'rgba(0,0,0,0.4)',
    borderWidth: 1.5,
    borderColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniaturaCheckActivo: { backgroundColor: '#1a6470', borderColor: '#1a6470' },
  miniaturaCheckText: { color: '#fff', fontSize: 13, fontWeight: '800' },
  modalSeleccionFooter: {
    flexDirection: 'row',
    gap: 10,
    padding: 16,
    borderTopWidth: 1,
    borderTopColor: '#eee',
  },
  modalSeleccionCancelar: {
    flex: 1,
    paddingVertical: 13,
    borderRadius: 12,
    alignItems: 'center',
    backgroundColor: '#f0f0f0',
  },
  modalSeleccionCancelarText: { color: '#555', fontWeight: '700', fontSize: 14 },
  modalSeleccionDescargar: {
    flex: 2,
    paddingVertical: 13,
    borderRadius: 12,
    alignItems: 'center',
    backgroundColor: '#1a6470',
  },
  modalSeleccionDescargarText: { color: '#fff', fontWeight: '700', fontSize: 14 },

  volverBtn: { marginTop: 8 },
  volverText: { fontSize: 14, color: '#1a6470', fontWeight: '600' },

  notaInput: {
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: '#1a6470',
    minHeight: 90,
    backgroundColor: '#fafafa',
  },
  publicadoresVacio: { fontSize: 13, color: '#94a3b8', fontStyle: 'italic' },
  publicadoresLista: { gap: 8 },
  publicadorRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    backgroundColor: '#f0f5f5', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10,
  },
  publicadorNombre: { fontSize: 14, fontWeight: '600', color: '#1a1a2e', flex: 1, marginRight: 8 },
  publicadorVeces: { fontSize: 13, fontWeight: '800', color: '#1a6470' },
  notaGuardarBtn: {
    backgroundColor: '#1a6470',
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
    marginTop: 10,
  },
  notaGuardarText: { color: '#fff', fontSize: 14, fontWeight: '600' },
  btnValera: {
    backgroundColor: '#4a4a8a',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    marginBottom: 10,
  },
  btnValeraText: { color: '#fff', fontSize: 15, fontWeight: '700' },
  btnPDF: {
    backgroundColor: '#2c3e50',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    marginBottom: 10,
  },
  btnPDFText: { color: '#fff', fontSize: 15, fontWeight: '700' },
  idiomaRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    marginBottom: 10, flexWrap: 'wrap', gap: 8,
  },
  idiomaLabel: { fontSize: 13, fontWeight: '600', color: '#64748b' },
  idiomaToggle: {
    flexDirection: 'row', backgroundColor: '#eef2f4', borderRadius: 10, padding: 3,
    borderWidth: 1, borderColor: '#e0e6ea',
  },
  idiomaBtn: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8 },
  idiomaBtnActive: {
    backgroundColor: '#fff',
    ...Platform.select({ web: { boxShadow: '0 1px 2px rgba(0,0,0,0.12)' } as any, default: { elevation: 2 } }),
  },
  idiomaBtnTxt: { fontSize: 13, fontWeight: '700', color: '#8aa0ab' },
  idiomaBtnTxtActive: { color: '#1a6470' },
  btnEnviarCliente: {
    backgroundColor: '#25D366', borderRadius: 12, paddingVertical: 14,
    alignItems: 'center', marginBottom: 10,
  },
  btnEnviarClienteText: { color: '#fff', fontSize: 15, fontWeight: '700' },
  // Matching cliente↔propiedad ("le sirve a Juan")
  matchBox: {
    backgroundColor: '#f0fdf4', borderWidth: 1, borderColor: '#bbf7d0',
    borderRadius: 12, padding: 12, marginBottom: 10,
  },
  matchTitulo: { color: '#15803d', fontSize: 14, fontWeight: '800' },
  matchSub: { color: '#3f6b52', fontSize: 12, marginTop: 2, marginBottom: 10 },
  matchChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  matchChip: {
    backgroundColor: '#25D366', borderRadius: 20, paddingVertical: 8,
    paddingHorizontal: 14,
  },
  matchChipSinTel: { backgroundColor: '#9aa5ab' },
  matchChipText: { color: '#fff', fontSize: 13, fontWeight: '700' },
  // Popup "Enviar a mi cliente"
  envOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'flex-end' },
  envBox: { backgroundColor: '#fff', borderTopLeftRadius: 18, borderTopRightRadius: 18, padding: 18, paddingBottom: 28, maxHeight: '80%' },
  envHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  envTitulo: { fontSize: 17, fontWeight: '800', color: '#1a1a2e' },
  envCerrar: { fontSize: 18, color: '#94a3b8', fontWeight: '700' },
  envSub: { fontSize: 12.5, color: '#64748b', marginTop: 4, marginBottom: 12 },
  envInput: {
    borderWidth: 1, borderColor: '#e2e8f0', borderRadius: 10,
    paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, color: '#1a1a2e', marginBottom: 10,
  },
  envFila: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: '#f1f5f9',
  },
  envNombre: { fontSize: 14.5, fontWeight: '700', color: '#1a1a2e' },
  envTel: { fontSize: 12, color: '#64748b', marginTop: 1 },
  envWa: { fontSize: 12, fontWeight: '800', color: '#25D366' },
  envVacio: { fontSize: 13, color: '#94a3b8', textAlign: 'center', marginVertical: 24 },
  btnCita: {
    backgroundColor: '#1a6b3a',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    marginBottom: 10,
  },
  btnCitaText: { color: '#fff', fontSize: 15, fontWeight: '700' },
  asesorBadge: {
    fontSize: 12,
    color: '#5a3e00',
    backgroundColor: '#fff3cd',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
    fontWeight: '600',
  },
  accionesRapidas: { flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginVertical: 12 },
  accionBtn: { borderRadius: 10, paddingHorizontal: 14, paddingVertical: 10, alignItems: 'center' },
  accionBtnText: { color: '#fff', fontWeight: '700', fontSize: 13 },

  // Modal selección de cliente
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: '#fff',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 20,
    paddingBottom: 36,
    maxHeight: '85%',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  modalTitulo: {
    fontSize: 17,
    fontWeight: '700',
    color: '#1a6470',
  },
  modalCerrar: {
    fontSize: 18,
    color: '#888',
    paddingHorizontal: 6,
  },
  modalBusqueda: {
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
    color: '#1a6470',
    marginBottom: 10,
    backgroundColor: '#fafafa',
  },
  modalVacio: {
    textAlign: 'center',
    color: '#aaa',
    fontSize: 14,
    paddingVertical: 20,
  },
  clienteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 4,
    borderBottomWidth: 1,
    borderBottomColor: '#f0f0f0',
    gap: 8,
  },
  clienteNombre: {
    fontSize: 15,
    fontWeight: '600',
    color: '#1a6470',
  },
  clienteTelefono: {
    fontSize: 12,
    color: '#888',
    marginTop: 2,
  },
  clienteEstado: {
    fontSize: 11,
    color: '#555',
    backgroundColor: '#f0f0f0',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    flexShrink: 0,
  },
  btnNuevoCliente: {
    marginTop: 14,
    borderWidth: 1.5,
    borderColor: '#1a6470',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },
  btnNuevoClienteText: {
    color: '#1a6470',
    fontWeight: '700',
    fontSize: 14,
  },
  formNuevo: {
    marginTop: 14,
    backgroundColor: '#f8fafb',
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: '#dde8ea',
  },
  formNuevoTitulo: {
    fontSize: 14,
    fontWeight: '700',
    color: '#1a6470',
    marginBottom: 10,
  },
  formInput: {
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
    color: '#1a6470',
    backgroundColor: '#fff',
    marginBottom: 8,
  },
  formNuevoBtns: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 4,
  },
  formBtnCancelar: {
    flex: 1,
    borderWidth: 1,
    borderColor: '#ccc',
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: 'center',
  },
  formBtnCancelarText: {
    color: '#666',
    fontWeight: '600',
    fontSize: 14,
  },
  formBtnGuardar: {
    flex: 2,
    backgroundColor: '#1a6470',
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: 'center',
  },
  formBtnGuardarText: {
    color: '#fff',
    fontWeight: '700',
    fontSize: 14,
  },

  // Picker fecha/hora cita
  pickerFechaContainer: {
    paddingTop: 8,
  },
  pickerSubtitulo: {
    textAlign: 'center',
    fontSize: 14,
    color: '#555',
    marginBottom: 20,
  },
  pickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#f5f9fa',
    borderRadius: 12,
    paddingVertical: 14,
    paddingHorizontal: 8,
    marginBottom: 12,
  },
  pickerArrow: {
    paddingHorizontal: 14,
    paddingVertical: 4,
  },
  pickerArrowText: {
    fontSize: 18,
    color: '#1a6470',
  },
  pickerValor: {
    flex: 1,
    textAlign: 'center',
    fontSize: 16,
    fontWeight: '700',
    color: '#1a6470',
  },
  pickerHint: {
    textAlign: 'center',
    fontSize: 12,
    color: '#888',
    fontStyle: 'italic',
    marginBottom: 20,
  },
  btnConfirmarCita: {
    backgroundColor: '#25D366',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    marginBottom: 10,
  },
  btnConfirmarCitaText: {
    color: '#fff',
    fontSize: 15,
    fontWeight: '700',
  },
  btnVolverPaso: {
    paddingVertical: 10,
    alignItems: 'center',
  },
  btnVolverPasoText: {
    color: '#1a6470',
    fontSize: 14,
    fontWeight: '600',
  },

  btnDiseno: {
    backgroundColor: '#c9a84c',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    marginBottom: 4,
  },
  btnDisenoText: { color: '#fff', fontSize: 15, fontWeight: '700' },
  btnFormulario: { backgroundColor: '#1a6470', borderRadius: 12, paddingVertical: 14, alignItems: 'center', marginBottom: 10 },
  btnFormularioText: { color: '#fff', fontSize: 15, fontWeight: '700' },
  btnDisenoHint: {
    textAlign: 'center',
    fontSize: 12,
    color: '#888',
    marginBottom: 10,
  },
  pubRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  pubEstado: { fontSize: 15, fontWeight: '700', color: '#1a2e30' },
  pubFecha: { fontSize: 12, color: '#888', marginTop: 3 },
  pubContador: { fontSize: 13, fontWeight: '700', color: '#1a6470' },
  pubContadorLimite: { color: '#c0392b' },
  pubBtn: { borderRadius: 10, paddingHorizontal: 14, paddingVertical: 9 },
  pubBtnPendiente: { backgroundColor: '#1a6470' },
  pubBtnActiva: { backgroundColor: '#1a6855' },   // verde éxito (antes gris tristón)
  deshacerRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: '#f0e8e8', gap: 10,
  },
  deshacerHint: { flex: 1, fontSize: 12, color: '#999', fontStyle: 'italic' },
  deshacerBtn: {
    borderRadius: 8, paddingHorizontal: 12, paddingVertical: 7,
    borderWidth: 1, borderColor: '#e4bcbc', backgroundColor: '#fdf6f6',
  },
  deshacerBtnText: { fontSize: 12, fontWeight: '600', color: '#c0392b' },
  pubBtnText: { color: '#fff', fontSize: 13, fontWeight: '700' },

  // ── Tarjeta de publicación rediseñada ──────────────────────────────────────
  pubCard: {
    // Destaca de TODO lo demás: marco dorado (color de marca que ningún otro
    // botón usa) + fondo cálido + sombra marcada, para que sea EL bloque importante.
    backgroundColor: '#fffdf6', borderRadius: 16, borderWidth: 2, borderColor: '#d9b85c',
    padding: 18, marginHorizontal: 12, marginBottom: 14, marginTop: 6,
    ...Platform.select({ web: { boxShadow: '0 4px 16px rgba(201,168,76,0.28)' } as any, default: { elevation: 5, shadowColor: '#c9a84c', shadowOpacity: 0.35, shadowRadius: 10, shadowOffset: { width: 0, height: 4 } } }),
  },
  pubCardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 },
  pubCardTitle: { fontSize: 16, fontWeight: '800', color: '#1a2e30' },
  pubBadge: { borderRadius: 20, paddingHorizontal: 11, paddingVertical: 4, borderWidth: 1 },
  pubBadgePend: { backgroundColor: '#fff8ec', borderColor: '#f0dcae' },
  pubBadgeOk: { backgroundColor: '#eafaf3', borderColor: '#b6e3d3' },
  pubBadgeLimite: { backgroundColor: '#fdecea', borderColor: '#f5c6c0' },
  pubBadgeTxt: { fontSize: 12, fontWeight: '800' },
  pubTrack: { height: 9, borderRadius: 5, backgroundColor: '#eef2f5', overflow: 'hidden', marginBottom: 8 },
  pubFill: { height: 9, borderRadius: 5 },
  pubMetaRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  pubMetaMain: { fontSize: 13.5, fontWeight: '700', color: '#334155' },
  pubMetaSub: { fontSize: 12.5, color: '#64748b', fontWeight: '600' },
  pubMetaFecha: { fontSize: 12, color: '#94a3b8', marginTop: 4 },
  pubCTA: {
    borderRadius: 12, paddingVertical: 15, alignItems: 'center', justifyContent: 'center', marginTop: 14,
    ...Platform.select({ web: { boxShadow: '0 3px 10px rgba(184,140,20,0.35)' } as any, default: { elevation: 3 } }),
  },
  pubCTAPend: { backgroundColor: '#c9931f' },   // dorado fuerte: EL botón que destaca
  pubCTAOk: { backgroundColor: '#1a6855' },      // verde: ya publicada
  pubCTALimite: { backgroundColor: '#c7ccd1' },
  pubCTATxt: { color: '#fff', fontSize: 16, fontWeight: '900', letterSpacing: 0.2 },
  pubDeshacerBtn: { alignItems: 'center', paddingVertical: 11, marginTop: 2 },
  pubDeshacerTxt: { fontSize: 12, color: '#94a3b8', fontWeight: '600' },

  constructoraBadge: {
    fontSize: 12,
    color: '#1a4a6b',
    backgroundColor: '#d4e8f5',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
    fontWeight: '600' as const,
  },

  // ── Lightbox ──────────────────────────────────────────────────
  lbOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.96)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  lbClose: {
    position: 'absolute',
    top: 48,
    right: 20,
    zIndex: 20,
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  lbCloseTxt: { color: '#fff', fontSize: 18, fontWeight: '700' },
  lbCounter: {
    position: 'absolute',
    top: 56,
    alignSelf: 'center',
    color: 'rgba(255,255,255,0.6)',
    fontSize: 13,
    fontWeight: '600',
    zIndex: 10,
  },
  lbArrow: {
    position: 'absolute',
    top: '42%' as any,
    width: 48,
    height: 60,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 10,
  },
  lbArrowLeft:  { left: 10 },
  lbArrowRight: { right: 10 },
  lbArrowTxt:   { color: '#fff', fontSize: 36, fontWeight: '300', lineHeight: 42 },
  lbThumbs: {
    position: 'absolute',
    bottom: 36,
    width: '100%',
    maxHeight: 72,
  },
  lbThumb: {
    width: 58,
    height: 58,
    borderRadius: 8,
    opacity: 0.45,
  },
  lbThumbActive: {
    opacity: 1,
    borderWidth: 2.5,
    borderColor: '#fff',
    borderRadius: 8,
  },

  // Sección de video de la propiedad
  videoSection: {
    marginHorizontal: 16,
    marginTop: 16,
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: '#0d1b2a',
  },
  videoThumb: {
    height: 200,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#0d1b2a',
  },
  videoPlayOverlay: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  videoPlayBtn: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: 'rgba(255,255,255,0.15)',
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.6)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  videoPlayIcon: {
    color: '#fff',
    fontSize: 26,
    marginLeft: 4,
  },
  videoPlayLabel: {
    color: 'rgba(255,255,255,0.8)',
    fontSize: 13,
    fontWeight: '600',
  },
  videoBtns: {
    flexDirection: 'row',
    gap: 0,
  },
  videoBtn: {
    flex: 1,
    paddingVertical: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  videoBtnTxt: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '700',
  },
})

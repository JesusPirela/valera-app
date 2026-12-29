import { useState, useCallback, useEffect, useRef } from 'react'
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  ActivityIndicator, Alert, TextInput, Modal, Platform, Linking,
} from 'react-native'
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { supabase } from '../../lib/supabase'
import PropietarioForm, { type DatosPropietario } from '../../components/PropietarioForm'
import DateTimePicker from '../../components/SelectorFechaHora'
import { getUsuarioActual } from '../../lib/sesion'
import { useColors } from '../../lib/ThemeContext'
import { ESTADOS, ESTADOS_CERRADOS, ETAPAS_CLIENTE } from './crm'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { usePullRefresh } from '../../hooks/usePullRefresh'
import { registrarAccion , registrarSeguimiento, registrarContacto } from '../../lib/gamification'
import { programarRecordatorios } from '../../lib/notificaciones-locales'
import { OfflineBanner } from '../../components/OfflineBanner'
import { Ionicons } from '@expo/vector-icons'
import { puedeEnviarClienteAChatbot, esStaffSupervision, esAliado } from '../../lib/permisos'
import { useOfflineSync } from '../../hooks/useOfflineSync'
import { enqueueRecordatorioUpdate } from '../../lib/offline-queue'
import { parchearListasClientes } from '../../lib/queryClient'
import { conTimeout } from '../../lib/redIntentos'
import PropiedadesSugeridas from '../../components/PropiedadesSugeridas'
import SelectorEtapa from '../../components/SelectorEtapa'
import { mezclar, legibleSobre } from '../../lib/color'
import { mensajeCoordinacion, enlaceWhatsAppValera, fechaCitaLegible } from '../../lib/cita'
import { registrarLlamada } from '../../lib/llamada-pendiente'
import { abrirChatWhatsApp } from '../../lib/whatsapp'
import MensajeGrupoCitas from '../../components/MensajeGrupoCitas'
import { guardarCitaNueva } from '../../lib/valeria-cita'
import { OperacionCita, ContextoCita } from '../../lib/mensaje-grupo-citas'
import { marcarLeadVisto, LEADS_NUEVOS_KEY } from '../../lib/leads-nuevos'

/** Una cita todavía viva de este cliente (ver la consulta más abajo). */
type CitaPendiente = {
  id: string
  fecha_cita: string | null
  estado: string
  propiedad_id: string | null
  propiedad_externa: string | null
  // PostgREST devuelve el embebido como OBJETO cuando la relacion es
  // muchos-a-uno, pero los tipos generados lo dan como arreglo. Se acepta
  // cualquiera de las dos formas y se normaliza con propDeCita().
  propiedades: unknown
  /** Quien coordino la cita, para el mensaje del grupo. Se escribe una vez. */
  coordino_nombre?: string | null
}

/** Lo mínimo de una propiedad para poder elegirla y nombrarla en el mensaje. */
type PropLite = {
  id: string
  codigo: string | null
  titulo: string | null
  direccion: string | null
  precio: number | null
  operacion: string | null
  nombre_constructora: string | null
}

/** El codigo/constructora de la propiedad de una cita, venga como objeto o como arreglo. */
function propDeCita(cita: CitaPendiente | null): { codigo: string | null; nombre_constructora: string | null } | null {
  const p: any = cita?.propiedades
  if (!p) return null
  return Array.isArray(p) ? (p[0] ?? null) : p
}

type Cliente = {
  id: string; nombre: string; telefono: string; email: string | null
  empresa: string | null; fuente_lead: string; estado: string
  tipo_operacion: string | null; tipo_credito: string | null; presupuesto: string | null
  zona_busqueda: string | null; notas: string | null; proximo_contacto: string | null
  nivel_interes: string | null
  cierre_completado?: boolean | null
  cierre_notas?: string | null
  created_at: string; responsable_id: string
  donado_por_nombre?: string | null
  recibido_de_nombre?: string | null
  recibido_at?: string | null
  // Pidió "Apartó / Compró" y espera que un admin lo confirme.
  apartado_pendiente_at?: string | null
  // Los de la ficha que alimentan el mensaje del grupo de citas. Ya venian en
  // el select('*'); solo faltaba declararlos.
  num_personas?: string | null
  tiene_mascotas?: boolean | null
  detalle_mascotas?: string | null
  fecha_mudanza?: string | null
  problemas_poliza?: boolean | null
}

type Interaccion = { id: string; tipo: string; descripcion: string; created_at: string }

// "3 dic 2026 · hace 12 días" (hora de México).
function fechaRegistro(iso?: string | null): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (isNaN(+d)) return '—'
  const fecha = d.toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'America/Mexico_City' })
  const hoy = new Date(new Date().toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' }) + 'T00:00:00')
  const dia = new Date(d.toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' }) + 'T00:00:00')
  const dias = Math.round((+hoy - +dia) / 86400000)
  const hace = dias <= 0 ? 'hoy' : dias === 1 ? 'ayer' : dias < 31 ? `hace ${dias} días`
    : dias < 365 ? `hace ${Math.round(dias / 30)} ${Math.round(dias / 30) === 1 ? 'mes' : 'meses'}`
    : `hace ${Math.floor(dias / 365)} ${Math.floor(dias / 365) === 1 ? 'año' : 'años'}`
  return `${fecha} · ${hace}`
}

type Recordatorio = {
  id: string; titulo: string; descripcion: string | null
  fecha_hora: string; completado: boolean; notificado: boolean
}

const TIPOS_INTERACCION = [
  { value: 'nota', label: 'Nota' },
  { value: 'llamada', label: 'Llamada' },
  { value: 'mensaje', label: 'Mensaje' },
  { value: 'visita', label: 'Visita' },
]

const FUENTE_LABELS: Record<string, string> = {
  marketplace: 'Marketplace', tokko: 'Tokko', campana_fb: 'Campaña FB',
  ficha_compartida: 'Ficha compartida', coleccion_compartida: 'Colección',
  grupo_fb: 'Grupo FB', messenger: 'Messenger FB', instagram: 'Instagram', otro: 'Otro', referido: 'Referido',
  redes_sociales: 'Redes sociales', sitio_web: 'Sitio web',
  llamada_fria: 'Llamada fría', evento: 'Evento',
}

const INTERES_LABELS: Record<string, string> = {
  alto: '🔥 Alto', medio: '🌡️ Medio', bajo: '❄️ Bajo',
}

const CREDITO_LABELS: Record<string, string> = {
  infonavit: 'Infonavit', fovisste: 'Fovisste',
  bancario: 'Bancario', contado: 'Contado', otro: 'Otro',
}

const TIPO_ICON: Record<string, { icon: string; color: string }> = {
  nota:            { icon: 'document-text-outline', color: '#1565c0' },
  llamada:         { icon: 'call-outline',          color: '#2e7d32' },
  mensaje:         { icon: 'chatbubble-outline',    color: '#6a1b9a' },
  visita:          { icon: 'home-outline',          color: '#e65100' },
  estado_cambiado: { icon: 'git-branch-outline',   color: '#1a6470' },
  reel:            { icon: 'film-outline',          color: '#b8860b' },
  reel_visto:      { icon: 'eye-outline',           color: '#b8860b' },
}


function tiempoRelativo(fechaISO: string) {
  const diff = Date.now() - new Date(fechaISO).getTime()
  const min = Math.floor(diff / 60000)
  const hrs = Math.floor(min / 60)
  const dias = Math.floor(hrs / 24)
  if (min < 1) return 'Hace un momento'
  if (min < 60) return `Hace ${min} min`
  if (hrs < 24) return `Hace ${hrs}h`
  if (dias === 1) return 'Ayer'
  if (dias < 7) return `Hace ${dias} días`
  return new Date(fechaISO).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' })
}

function formatFechaHora(fechaISO: string) {
  return new Date(fechaISO).toLocaleString('es-MX', {
    weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
  })
}



// ── SectionTitle ─────────────────────────────────────────
function SectionTitle({ icon, label, accentColor }: { icon: string; label: string; accentColor: string }) {
  // El color del título lo pone el tema: estaba fijo en un azul casi negro y en
  // modo oscuro quedaba del color del fondo, ilegible.
  const c = useColors()
  return (
    <View style={stStyles.row}>
      <View style={[stStyles.bar, { backgroundColor: accentColor }]} />
      <Ionicons name={icon as any} size={15} color={accentColor} />
      <Text style={[stStyles.text, { color: c.text }]}>{label}</Text>
    </View>
  )
}
const stStyles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  bar: { width: 3, height: 16, borderRadius: 2 },
  text: { fontSize: 13, fontWeight: '800', letterSpacing: 0.2 },
})

// ── Plegable ─────────────────────────────────────────────
// Una sección de la ficha que se abre y se cierra.
//
// POR QUÉ TODAS: la ficha creció hasta siete bloques —pendientes,
// información, gestión, mensajes, historial, opciones y armar— y en un celular
// eso son varias pantallas de scroll para llegar a lo de abajo. Plegadas, la
// ficha entera se ve de un vistazo y cada quien abre lo que va a usar.
//
// Arranca abierto lo que se mira siempre (pendientes e información) y cerrado
// lo que se consulta de vez en cuando. Cerrado NO es escondido: el número al
// lado del título dice cuánto hay dentro, que es lo que evita que alguien dé
// por hecho que la sección está vacía y no la abra nunca.
//
// Los botones de la sección —"Agendar", "Registrar"— viven FUERA del toque que
// abre y cierra: si estuvieran dentro, apuntar mal a uno plegaría la sección
// en vez de hacer lo que se quería.
//
// La flecha va pegada al título y no en la esquina derecha: separada por media
// pantalla deja de leerse como parte del mismo control.
function Plegable({
  icon, label, accentColor, cuenta, abiertoInicial = false, acciones, estiloCaja, children,
}: {
  icon: string
  label: string
  accentColor: string
  /** Cuántas cosas hay dentro. Se enseña al lado del título, abierto o no. */
  cuenta?: number
  abiertoInicial?: boolean
  acciones?: React.ReactNode
  estiloCaja?: any
  children: React.ReactNode
}) {
  const c = useColors()
  const [abierto, setAbierto] = useState(abiertoInicial)
  const fondoCuenta = mezclar(accentColor, c.bg, 0.16)
  return (
    <View style={[styles.section, estiloCaja]}>
      <View style={styles.plegableCab}>
        <TouchableOpacity
          style={styles.plegableToque}
          onPress={() => setAbierto(v => !v)}
          activeOpacity={0.7}
          accessibilityRole="button"
          accessibilityState={{ expanded: abierto }}
          accessibilityLabel={`${abierto ? 'Ocultar' : 'Ver'} ${label.toLowerCase()}`}
        >
          <SectionTitle icon={icon} label={label} accentColor={accentColor} />
          {cuenta ? (
            <View style={[styles.plegableCuenta, { backgroundColor: fondoCuenta }]}>
              <Text style={[styles.plegableCuentaTxt, { color: legibleSobre(accentColor, fondoCuenta, 4.5) }]}>
                {cuenta}
              </Text>
            </View>
          ) : null}
          <Ionicons name={abierto ? 'chevron-up' : 'chevron-down'} size={18} color={c.textSub} />
          <View style={{ flex: 1 }} />
        </TouchableOpacity>
        {acciones ?? null}
      </View>
      {/* Se oculta, no se desmonta: hay secciones que piden datos al montarse
          y plegarlas no debería volver a pedirlos. */}
      <View style={!abierto ? { display: 'none' } : undefined}>{children}</View>
    </View>
  )
}

// ── InfoRow ──────────────────────────────────────────────
// Un renglón de la ficha. Si recibe `onEditar`, se toca y se edita ahí mismo:
// antes había que subir hasta "Editar", abrir el formulario entero y buscar el
// campo para cambiar una zona o un teléfono.
function InfoRow({ icon, label, value, isLast, accentColor, onEditar }: {
  icon: string; label: string; value: string; isLast?: boolean; accentColor: string
  onEditar?: () => void
}) {
  const c = useColors()
  const cuerpo = (
    <>
      <View style={[irStyles.iconWrap, { backgroundColor: accentColor + '18' }]}>
        <Ionicons name={icon as any} size={14} color={accentColor} />
      </View>
      <Text style={[irStyles.label, { color: c.textMute }]} numberOfLines={1}>{label}</Text>
      <Text style={[irStyles.value, { color: c.text }]} numberOfLines={2}>{value}</Text>
      {onEditar ? <Ionicons name="pencil" size={12} color={c.textMute} /> : null}
    </>
  )
  const estilo = [irStyles.row, !isLast && [irStyles.rowBorder, { borderBottomColor: c.border }]]
  if (!onEditar) return <View style={estilo}>{cuerpo}</View>
  return (
    <TouchableOpacity
      style={estilo}
      onPress={onEditar}
      activeOpacity={0.6}
      accessibilityRole="button"
      accessibilityLabel={`Cambiar ${label}`}
    >
      {cuerpo}
    </TouchableOpacity>
  )
}
const irStyles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 11, gap: 10 },
  rowBorder: { borderBottomWidth: 1 },
  iconWrap: { width: 30, height: 30, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  // 96 y no 88: "Presupuesto" no cabía y se partía en dos líneas, dejando una
  // "o" suelta debajo.
  label: { fontSize: 12, width: 96 },
  value: { flex: 1, fontSize: 13, fontWeight: '600' },
})

const OPCIONES_INTERES = Object.entries(INTERES_LABELS).map(([value, label]) => ({ value, label }))
const OPCIONES_FUENTE = Object.entries(FUENTE_LABELS).map(([value, label]) => ({ value, label }))
const OPCIONES_CREDITO = Object.entries(CREDITO_LABELS).map(([value, label]) => ({ value, label }))
const OPCIONES_OPERACION = [
  { value: 'venta', label: 'Venta' },
  { value: 'renta', label: 'Renta' },
  { value: 'captacion', label: 'Captación' },
]

/** Un campo de la ficha abierto para cambiarlo. */
type CampoEditable = {
  /** La columna en `clientes`. */
  campo: string
  label: string
  tipo: 'texto' | 'telefono' | 'numero' | 'multilinea' | 'opciones'
  /** Solo para `opciones`. */
  opciones?: { value: string; label: string }[]
}

// ── Pantalla principal ───────────────────────────────────
export default function DetalleCliente() {
  const c = useColors()
  const { id, ro, agendar, reagendar } = useLocalSearchParams<{ id: string; ro?: string; agendar?: string; reagendar?: string }>()
  const soloLectura = ro === '1'  // viendo el cliente de otra persona: no se edita
  const queryClient = useQueryClient()
  // Abrir su ficha apaga la etiqueta "Recién añadido" (y el rojo de la pestaña).
  useEffect(() => {
    if (!id || soloLectura) return
    marcarLeadVisto(String(id)).then(() => queryClient.invalidateQueries({ queryKey: LEADS_NUEVOS_KEY }))
  }, [id, soloLectura])
  const { refreshPending } = useOfflineSync()

  const { data, isLoading, refetch } = useQuery({
    // Sufijo 'v2': ver nota en (prospectador)/crm.tsx — invalida caché en
    // disco de antes de restringir la RLS de clientes a supervisor/asesor.
    queryKey: ['detalle-cliente', id, 'v2'],
    queryFn: async () => {
      const [{ data: c }, { data: i }, { data: r }, { data: ct }] = await Promise.all([
        supabase.from('clientes').select('*').eq('id', id).single(),
        supabase.from('interacciones').select('*').eq('cliente_id', id).order('created_at', { ascending: false }),
        supabase.from('recordatorios').select('*').eq('cliente_id', id).order('fecha_hora', { ascending: true }),
        // La cita que sigue viva: ni realizada ni cancelada, y todavía sin
        // confirmar. Es la que se puede mover de fecha.
        supabase.from('citas_coordinacion')
          .select('id, fecha_cita, estado, propiedad_id, propiedad_externa, coordino_nombre, propiedades(codigo, nombre_constructora)')
          .eq('cliente_id', id)
          .in('estado', ['coordinada', 'reagendada', 'en_coordinacion', 'buscando_opciones'])
          .is('confirmada_at', null)
          .order('fecha_cita', { ascending: false })
          .limit(1),
      ])
      if (!c) throw new Error('Cliente no encontrado')
      return {
        cliente: c as Cliente,
        interacciones: (i ?? []) as Interaccion[],
        recordatorios: (r ?? []) as Recordatorio[],
        cita: ((ct ?? [])[0] ?? null) as CitaPendiente | null,
      }
    },
    enabled: !!id,
    networkMode: 'offlineFirst',
    staleTime: 1000 * 60 * 5,
  })

  useFocusEffect(useCallback(() => { refetch() }, [refetch]))
  const { refreshControl } = usePullRefresh(refetch)

  const cliente = data?.cliente ?? null
  const interacciones = data?.interacciones ?? []
  const recordatorios = data?.recordatorios ?? []
  const citaPendiente = data?.cita ?? null

  const [modalInteraccion, setModalInteraccion] = useState(false)
  const [tipoInteraccion, setTipoInteraccion] = useState('nota')
  const [textoInteraccion, setTextoInteraccion] = useState('')
  const [guardandoInteraccion, setGuardandoInteraccion] = useState(false)

  const [modalRecordatorio, setModalRecordatorio] = useState(false)
  const [tituloRec, setTituloRec] = useState('')
  const [descRec, setDescRec] = useState('')
  const [fechaRec, setFechaRec] = useState<Date | null>(null)
  const [guardandoRec, setGuardandoRec] = useState(false)

  const [modalSeguimientoRapido, setModalSeguimientoRapido] = useState(false)
  const [tituloSeguimiento, setTituloSeguimiento] = useState('')
  const [guardandoSeguimiento, setGuardandoSeguimiento] = useState(false)

  const [userRole, setUserRole] = useState<string | null>(null)
  // El nombre de quien esta usando la app: va al pie del mensaje del grupo,
  // en el renglon "Prospectador".
  const [miNombre, setMiNombre] = useState('')

  // ── El mensaje para el grupo de citas ─────────────────────────────────────
  // Se abre solo en cuanto la cita queda agendada, y tambien desde el boton de
  // la tarjeta de la cita, por si se cerro sin copiarlo.
  const [grupoCtx, setGrupoCtx] = useState<ContextoCita | null>(null)
  const [grupoOperacion, setGrupoOperacion] = useState<OperacionCita>('venta')
  const [grupoCitaId, setGrupoCitaId] = useState<string | null>(null)
  // Donar cliente (menú: al pool o a una persona)
  const [donarModal, setDonarModal] = useState(false)
  const [donarModo, setDonarModo] = useState<'menu' | 'persona'>('menu')
  const [donarPersonas, setDonarPersonas] = useState<{ id: string; nombre: string }[]>([])
  const [buscaDonar, setBuscaDonar] = useState('')
  const [donando, setDonando] = useState(false)
  const [donarCargando, setDonarCargando] = useState(false)

  // ── Agendar cita desde aquí ───────────────────────────────────────────────
  // Lo mismo que ya existía en la ficha de la propiedad, pero al revés: ahí se
  // parte de la casa y se busca al cliente; aquí se parte del cliente y se
  // busca la casa. Acaba igual: cita coordinada + recordatorio + el mensaje de
  // WhatsApp listo para mandárnoslo.
  const [modalCita, setModalCita] = useState(false)
  const [pasoCita, setPasoCita] = useState<'propiedad' | 'fecha'>('propiedad')
  const [busquedaProp, setBusquedaProp] = useState('')
  const [propsCita, setPropsCita] = useState<PropLite[]>([])
  const [buscandoProps, setBuscandoProps] = useState(false)
  const [propElegida, setPropElegida] = useState<PropLite | null>(null)
  const [fechaCita, setFechaCita] = useState<Date | null>(null)
  const [guardandoCita, setGuardandoCita] = useState(false)
  // Mover de fecha una cita que ya existe.
  const [modalReagendar, setModalReagendar] = useState(false)
  const [fechaReagenda, setFechaReagenda] = useState<Date | null>(null)
  const [reagendando, setReagendando] = useState(false)

  const [modalChatbot, setModalChatbot] = useState(false)
  const [yaEnChatbot, setYaEnChatbot] = useState(false)
  const [chatbotTelefono, setChatbotTelefono] = useState('')
  const [chatbotPresupuesto, setChatbotPresupuesto] = useState('')
  const [chatbotError, setChatbotError] = useState<string | null>(null)
  const [chatbotEnviando, setChatbotEnviando] = useState(false)

  useEffect(() => {
    supabase.auth.getSession().then(({ data: s }) => {
      const uid = s.session?.user?.id
      if (uid) {
        supabase.from('profiles').select('role, nombre').eq('id', uid).maybeSingle().then(({ data: p }) => {
          if (p?.role) setUserRole(p.role)
          if (p?.nombre) setMiNombre(p.nombre)
        })
      }
    })
  }, [])

  // ¿Este cliente ya está en chatbot_leads? Para no dejar mandarlo dos veces
  // por accidente (el backend lo rechazaría igual, pero así se ve a simple vista).
  useEffect(() => {
    const tel = (cliente?.telefono ?? '').replace(/\D/g, '').slice(-10)
    if (!tel) { setYaEnChatbot(false); return }
    supabase.from('chatbot_leads').select('id').ilike('telefono', `%${tel}`).maybeSingle()
      .then(({ data }) => setYaEnChatbot(!!data))
  }, [cliente?.telefono])

  function abrirModalChatbot() {
    if (!cliente) return
    setChatbotTelefono(cliente.telefono ?? '')
    setChatbotPresupuesto((cliente.presupuesto ?? '').replace(/\D/g, ''))
    setChatbotError(null)
    setModalChatbot(true)
  }

  async function enviarClienteAChatbot() {
    if (soloLectura) return
    if (!cliente) return
    setChatbotError(null)
    const presupuestoNum = Number(chatbotPresupuesto)
    if (!Number.isFinite(presupuestoNum) || presupuestoNum <= 1_800_000) {
      setChatbotError('El presupuesto debe ser mayor a $1,800,000.')
      return
    }
    setChatbotEnviando(true)
    try {
      const { data, error } = await supabase.functions.invoke('agregar-cliente-chatbot', {
        body: {
          clienteId: cliente.id,
          nombre: cliente.nombre,
          telefono: chatbotTelefono,
          tipoOperacion: cliente.tipo_operacion,
          presupuesto: presupuestoNum,
        },
      })
      if (error || data?.error) {
        let msg = data?.error || 'No se pudo enviar al chatbot.'
        if (!data?.error && error) {
          try {
            const body = await (error as any).context?.json?.()
            msg = body?.error || error.message || msg
          } catch { msg = error.message || msg }
        }
        setChatbotError(msg)
        return
      }
      setModalChatbot(false)
      setYaEnChatbot(true)
      const successMsg = `${cliente.nombre} fue enviado al chatbot.`
      if (Platform.OS === 'web') window.alert(successMsg)
      else Alert.alert('Listo', successMsg)
    } catch (e) {
      setChatbotError(e instanceof Error ? e.message : 'No se pudo enviar al chatbot.')
    } finally {
      setChatbotEnviando(false)
    }
  }

  // Toca la fila de clientes en el servidor para que updated_at quede en "ahora".
  // Esto evita que el refetch posterior devuelva el valor viejo y reaparezcas en el banner.
  function tocarCliente() {
    const ahora = new Date().toISOString()
    supabase.from('clientes').update({ updated_at: ahora }).eq('id', id as string).then()
    parchearListasClientes(lista =>
      lista.map(cl => cl.id !== id ? cl : { ...cl, updated_at: ahora }))
  }

  // Cambiar la etapa desde el botón grande, sin entrar a Editar.
  //
  // Guarda primero y refresca después: si fallara, se avisa y la pantalla se
  // vuelve a traer de la base, así que el botón nunca se queda enseñando una
  // etapa que no se guardó.
  async function cambiarEtapa(etapa: string) {
    if (soloLectura) return
    // Quien no es admin no lo pone en "Apartó / Compró": lo PIDE y un admin lo
    // confirma (lo detiene la base, ver 20261217_apartado_por_confirmar).
    const pide = etapa === 'compro' && userRole !== 'admin' && !esAliado(userRole) && cliente?.estado !== 'compro'
    if (pide) {
      const msg = '¿El cliente ya apartó? Se le avisa a un admin para que lo confirme. Mientras tanto se queda en su etapa actual como "⏳ Apartado por confirmar".'
      const ok = Platform.OS === 'web'
        ? window.confirm(msg)
        : await new Promise<boolean>(r => Alert.alert('Confirmar apartado', msg, [
            { text: 'Cancelar', style: 'cancel', onPress: () => r(false) },
            { text: 'Sí, enviar', onPress: () => r(true) },
          ]))
      if (!ok) return
    }
    // Se pide de vuelta la fila: un UPDATE que RLS rechaza NO devuelve error,
    // devuelve cero filas. Sin esto, abrir el cliente de alguien más y tocar
    // una etapa no hacía nada y tampoco avisaba de nada.
    const { data: tocadas, error } = await supabase
      .from('clientes')
      .update({ estado: etapa, updated_at: new Date().toISOString() })
      .eq('id', id as string)
      .select('id')
    if (error || !tocadas || tocadas.length === 0) {
      const msg = error
        ? 'No se pudo cambiar la etapa: ' + error.message
        : 'No tienes permiso para cambiar la etapa de este cliente.'
      if (Platform.OS === 'web') window.alert('⚠ ' + msg)
      else Alert.alert('Error', msg)
    }
    else if (pide) {
      const m = '✅ Solicitud enviada. Te avisamos en cuanto un admin confirme el apartado.'
      if (Platform.OS === 'web') window.alert(m)
      else Alert.alert('Solicitud enviada', m)
    }
    // El CRM agrupa por etapa, así que también hay que refrescarlo.
    queryClient.invalidateQueries({ queryKey: ['clientes'] })
    await refetch()
  }

  async function agregarInteraccion() {
    if (soloLectura) return
    if (!textoInteraccion.trim()) { Alert.alert('Requerido', 'Escribe una descripción.'); return }
    setGuardandoInteraccion(true)
    const { data: { user } } = await getUsuarioActual()
    const { error } = await supabase.from('interacciones').insert({
      cliente_id: id, user_id: user!.id, tipo: tipoInteraccion, descripcion: textoInteraccion.trim(),
    })
    setGuardandoInteraccion(false)
    if (error) { Alert.alert('Error', error.message); return }
    if (!esAliado(userRole)) registrarAccion(user!.id, 'agregar_interaccion').catch(() => {})
    setTextoInteraccion(''); setTipoInteraccion('nota'); setModalInteraccion(false)
    refetch()
  }

  // Entrar con ?agendar=1 abre el flujo de agendar sin un toque de más. Lo usa
  // el aviso de después de la llamada: de colgar a cita puesta, dos toques.
  const yaAbrioAgendar = useRef(false)
  useEffect(() => {
    if (agendar !== '1' || soloLectura || yaAbrioAgendar.current) return
    if (!cliente) return   // esperar a que cargue
    yaAbrioAgendar.current = true
    abrirAgendar()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agendar, cliente, soloLectura])

  // Y con ?reagendar=1 abre directo el "Mover la cita". Lo usan los avisos de
  // citas: se reportó que desde el celular no habia forma de cambiarle la
  // fecha a una cita que ya se habia movido de palabra.
  const yaAbrioReagendar = useRef(false)
  useEffect(() => {
    if (reagendar !== '1' || soloLectura || yaAbrioReagendar.current) return
    if (!cliente) return
    if (!citaPendiente) return   // esperar a que cargue la cita
    yaAbrioReagendar.current = true
    abrirReagendar()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reagendar, cliente, citaPendiente, soloLectura])

  function abrirAgendar() {
    if (soloLectura) return
    setPropElegida(null)
    setBusquedaProp('')
    setPropsCita([])
    setFechaCita(null)
    setPasoCita('propiedad')
    setModalCita(true)
  }

  /**
   * Busca propiedades por código, título o dirección.
   *
   * Se busca en el SERVIDOR y no se baja el catálogo: son 2,533 propiedades y
   * esta pantalla no necesita tenerlas en memoria para elegir una.
   */
  useEffect(() => {
    if (!modalCita || pasoCita !== 'propiedad') return
    const q = busquedaProp.trim()
    let vivo = true
    setBuscandoProps(true)
    const t = setTimeout(async () => {
      let consulta = supabase
        .from('propiedades')
        .select('id, codigo, titulo, direccion, precio, operacion, nombre_constructora')
        .eq('estado', 'disponible')
        .eq('es_inventario', false)
        .limit(25)
      // Sin texto se enseñan las más recientes, para que la lista nunca esté
      // vacía y se pueda elegir sin teclear.
      consulta = q.length >= 2
        ? consulta.or(`codigo.ilike.%${q}%,titulo.ilike.%${q}%,direccion.ilike.%${q}%`)
        : consulta.order('created_at', { ascending: false })
      const { data: res } = await consulta
      if (!vivo) return
      setPropsCita((res ?? []) as PropLite[])
      setBuscandoProps(false)
    }, 320)
    return () => { vivo = false; clearTimeout(t) }
  }, [modalCita, pasoCita, busquedaProp])

  function elegirPropiedad(p: PropLite) {
    setPropElegida(p)
    // Mañana a las 10:00 como punto de partida, igual que en la ficha de la
    // propiedad: casi ninguna cita se agenda para dentro de un rato.
    const manana = new Date()
    manana.setDate(manana.getDate() + 1)
    manana.setHours(10, 0, 0, 0)
    setFechaCita(manana)
    setPasoCita('fecha')
  }

  async function confirmarCita() {
    if (!cliente || !propElegida || !fechaCita) return
    setGuardandoCita(true)
    try {
      const { data: { user } } = await getUsuarioActual()
      if (!user) { Alert.alert('Error', 'No se pudo verificar tu sesión.'); return }
      // Lo mismo que hace Valeria cuando se le pide agendar (lib/valeria-cita.ts):
      // cliente a "cita agendada", recordatorio 1 h antes, cita y puntos.
      const { citaId, error } = await guardarCitaNueva({
        userId: user.id,
        cliente: { id: cliente.id, nombre: cliente.nombre },
        propiedad: propElegida,
        fecha: fechaCita,
      })
      if (error) { Alert.alert('Error', `No se pudo registrar la cita: ${error}`); return }
      const citaCreada = { id: citaId }

      setModalCita(false)
      await refetch()

      abrirChatWhatsApp(enlaceWhatsAppValera(mensajeCoordinacion({
        cliente,
        propiedad: propElegida.codigo ?? 'sin código',
        constructora: propElegida.nombre_constructora,
        fecha: fechaCita,
      })))

      // Y el aviso para el grupo, justo despues de agendar, que es cuando la
      // persona todavia tiene en la cabeza lo que el cliente le acaba de
      // contar. Si lo cierra, el boton de la tarjeta lo vuelve a abrir.
      setGrupoOperacion(cliente.tipo_operacion === 'renta' ? 'renta' : 'venta')
      setGrupoCitaId(citaCreada?.id ?? null)
      setGrupoCtx({
        propiedad: propElegida.codigo ?? propElegida.titulo ?? 'Sin propiedad',
        fecha: fechaCita,
        prospectador: miNombre,
        coordino: null,
      })
    } finally {
      setGuardandoCita(false)
    }
  }

  function abrirMensajeGrupo() {
    if (!citaPendiente?.fecha_cita) return
    setGrupoOperacion(cliente?.tipo_operacion === 'renta' ? 'renta' : 'venta')
    setGrupoCitaId(citaPendiente.id)
    setGrupoCtx({
      propiedad: propDeCita(citaPendiente)?.codigo
        ?? citaPendiente.propiedad_externa
        ?? 'Sin propiedad',
      fecha: new Date(citaPendiente.fecha_cita),
      prospectador: miNombre,
      coordino: citaPendiente.coordino_nombre ?? null,
    })
  }

  function abrirReagendar() {
    if (soloLectura || !citaPendiente) return
    const base = citaPendiente.fecha_cita ? new Date(citaPendiente.fecha_cita) : new Date()
    setFechaReagenda(base)
    setModalReagendar(true)
  }

  async function confirmarReagenda() {
    if (!cliente || !citaPendiente || !fechaReagenda) return
    setReagendando(true)
    try {
      // Se usa la MISMA función del servidor que usa Notificaciones para
      // reagendar: ahí viven las reglas (que la cita sea tuya, que no esté ya
      // confirmada, limpiar los avisos previos). No se reimplementan aquí.
      const { data: res, error } = await supabase.rpc('confirmar_cita', {
        p_cita_id: citaPendiente.id,
        p_desenlace: 'reagendada',
        p_nueva_fecha: fechaReagenda.toISOString(),
        p_proximo_seguimiento: fechaReagenda.toISOString(),
      })
      if (error || (res && (res as any).ok === false)) {
        const msg = error?.message ?? (res as any)?.error ?? 'No se pudo reagendar.'
        Alert.alert('Error', msg)
        return
      }
      setModalReagendar(false)
      await refetch()
      parchearListasClientes(lista => lista.map(cl => cl.id !== cliente.id ? cl
        : { ...cl, proximo_contacto: fechaReagenda.toISOString(), updated_at: new Date().toISOString() }))

      const codigo = propDeCita(citaPendiente)?.codigo ?? citaPendiente.propiedad_externa ?? 'la propiedad'
      abrirChatWhatsApp(enlaceWhatsAppValera(mensajeCoordinacion({
        cliente,
        propiedad: codigo,
        constructora: propDeCita(citaPendiente)?.nombre_constructora,
        fecha: fechaReagenda,
        reagenda: true,
      })))
    } finally {
      setReagendando(false)
    }
  }

  async function agregarRecordatorio() {
    if (soloLectura) return
    if (!tituloRec.trim()) { Alert.alert('Requerido', 'El título es obligatorio.'); return }
    if (!fechaRec) { Alert.alert('Requerido', 'Selecciona una fecha y hora.'); return }
    setGuardandoRec(true)
    try {
      // getSession() lee del storage local — funciona aunque haya red inestable.
      // getUser() hace una petición de red; si falla, user es null y user!.id lanza
      // TypeError sin try/catch, silenciando el error para el usuario.
      const { data: { session } } = await supabase.auth.getSession()
      const uid = session?.user?.id
      if (!uid) { Alert.alert('Error', 'Sesión expirada. Vuelve a iniciar sesión.'); return }
      const { error } = await supabase.from('recordatorios').insert({
        cliente_id: id, user_id: uid, titulo: tituloRec.trim(),
        descripcion: descRec.trim() || null, fecha_hora: fechaRec.toISOString(),
      })
      if (error) { Alert.alert('Error al guardar', error.message); return }
      setTituloRec(''); setDescRec(''); setFechaRec(null); setModalRecordatorio(false)
      tocarCliente()
      refetch()
    } catch (e: any) {
      Alert.alert('Error inesperado', e?.message ?? 'Intenta de nuevo.')
    } finally {
      setGuardandoRec(false)
    }
  }

  // Escritura de un campo de recordatorio con timeout + 1 reintento y, si aun
  // así no llega (offline o sesión colgada), se ENCOLA para reintentar sola.
  // Sin esto el cambio se veía guardado por el optimista pero al recargar
  // revertía sin avisar (ver mismo patrón en crm.tsx).
  async function guardarRecordatorio(recId: string, payload: Record<string, any>): Promise<boolean> {
    queryClient.setQueryData(['detalle-cliente', id, 'v2'], (old: typeof data) => {
      if (!old) return old
      return { ...old, recordatorios: old.recordatorios.map(r => r.id === recId ? { ...r, ...payload } : r) }
    })
    tocarCliente()

    let ok = false
    for (let intento = 1; intento <= 2; intento++) {
      try {
        const { error } = await conTimeout(
          supabase.from('recordatorios').update(payload).eq('id', recId),
          12_000,
        )
        if (!error) { ok = true; break }
        break  // error real del servidor: no reintentar
      } catch { /* timeout / caída de red: reintentar una vez */ }
    }

    if (!ok) {
      await enqueueRecordatorioUpdate(recId, payload, payload.completado ? (id as string) : undefined)
      await refreshPending()
    }
    return ok
  }

  async function aplazar15min(recId: string, fechaActual: string) {
    if (soloLectura) return
    const nueva = new Date(new Date(fechaActual).getTime() + 15 * 60 * 1000)
    const ok = await guardarRecordatorio(recId, { fecha_hora: nueva.toISOString() })
    refetch()
    if (ok) programarRecordatorios()
  }

  async function hacerManana(recId: string, fechaActual: string) {
    if (soloLectura) return
    const base = new Date(fechaActual)
    const manana = new Date()
    manana.setDate(manana.getDate() + 1)
    manana.setHours(base.getHours(), base.getMinutes(), 0, 0)
    const ok = await guardarRecordatorio(recId, { fecha_hora: manana.toISOString() })
    refetch()
    if (ok) programarRecordatorios()
  }

  async function completarRecordatorio(recId: string) {
    if (soloLectura) return
    const ok = await guardarRecordatorio(recId, { completado: true })
    if (ok && !esAliado(userRole)) {
      const { data: { user } } = await getUsuarioActual()
      if (user) registrarSeguimiento(user.id, id as string).catch(() => {})
    }
  }

  async function registrarSeguimientoRapido() {
    if (soloLectura) return
    const titulo = tituloSeguimiento.trim() || 'Seguimiento'
    setGuardandoSeguimiento(true)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const uid = session?.user?.id
      if (!uid) { Alert.alert('Error', 'Sesión expirada.'); return }
      const ahora = new Date().toISOString()
      const { error } = await supabase.from('recordatorios').insert({
        cliente_id: id, user_id: uid, titulo,
        fecha_hora: ahora, completado: true,
      })
      if (error) { Alert.alert('Error al guardar', error.message); return }
      if (!esAliado(userRole)) registrarSeguimiento(uid, id as string).catch(() => {})
      setTituloSeguimiento('')
      setModalSeguimientoRapido(false)
      tocarCliente()
      refetch()
    } catch (e: any) {
      Alert.alert('Error inesperado', e?.message ?? 'Intenta de nuevo.')
    } finally {
      setGuardandoSeguimiento(false)
    }
  }

  async function eliminarCliente() {
    if (soloLectura) return
    const volver = () => router.canGoBack() ? router.back() : router.replace('/(prospectador)/crm')
    const run = async () => {
      // RPC SECURITY DEFINER. Manda el cliente a la PAPELERA: deja de verse
      // aquí y en el CRM, pero el registro NO se va de la base. Quién lo
      // saca de verdad es gerencia, desde la papelera del CRM de admin.
      // Devuelve 1 si lo logró, igual que cuando borraba de verdad.
      // (El DELETE directo, antes de la RPC, lo bloqueaba RLS en silencio.)
      const { data, error } = await supabase.rpc('eliminar_cliente', { p_id: id })
      if (error || !data || data < 1) {
        const msg = (error?.message ?? '').includes('Access denied')
          ? 'No tienes permiso para eliminar este cliente.'
          : (error?.message || 'No se pudo eliminar el cliente. Intenta de nuevo.')
        if (Platform.OS === 'web') window.alert('⚠ ' + msg)
        else Alert.alert('Error', msg)
        return
      }
      // Éxito: refrescar el CRM, confirmar y volver
      queryClient.invalidateQueries({ queryKey: ['clientes'] })
      queryClient.removeQueries({ queryKey: ['detalle-cliente', id] })
      if (Platform.OS === 'web') {
        window.alert('✓ Cliente eliminado correctamente')
        volver()
      } else {
        Alert.alert('✓ Cliente eliminado', 'El cliente se eliminó correctamente.', [
          { text: 'OK', onPress: volver },
        ])
      }
    }
    if (Platform.OS === 'web') {
      if (window.confirm('¿Eliminar este cliente? Esta acción no se puede deshacer.')) run()
    } else {
      Alert.alert('Eliminar cliente', '¿Estás seguro? Esta acción no se puede deshacer.', [
        { text: 'Cancelar', style: 'cancel' },
        { text: 'Eliminar', style: 'destructive', onPress: run },
      ])
    }
  }

  // Donar cliente: abre el menú (al pool con comisión, o a una persona sin comisión).
  async function abrirDonar() {
    if (soloLectura) return
    setDonarModal(true); setDonarModo('menu'); setBuscaDonar('')
    if (donarPersonas.length === 0) {
      // Solo compañeros ACTIVOS (con actividad en la última semana): así no se
      // donan clientes a gente inactiva y se evita el reparto entre inactivos.
      setDonarCargando(true)
      const { data } = await supabase.rpc('get_asesores_activos')
      setDonarPersonas((data ?? []) as { id: string; nombre: string }[])
      setDonarCargando(false)
    }
  }

  async function ejecutarDonar(destinoId: string | null) {
    if (soloLectura) return
    setDonando(true)
    const { data, error } = await supabase.rpc('donar_cliente', { p_cliente_id: id, p_destino_id: destinoId })
    setDonando(false)
    if (error || !data?.ok) {
      const msg = error?.message || data?.error || 'No se pudo donar el cliente.'
      if (Platform.OS === 'web') window.alert('⚠ ' + msg); else Alert.alert('Error', msg)
      return
    }
    setDonarModal(false)
    queryClient.invalidateQueries({ queryKey: ['clientes'] })
    queryClient.removeQueries({ queryKey: ['detalle-cliente', id] })
    const volver = () => router.canGoBack() ? router.back() : router.replace('/(prospectador)/crm')
    const ok = data.mensaje ?? '🤝 ¡Donado!'
    if (Platform.OS === 'web') { window.alert(ok); volver() }
    else Alert.alert('¡Donado!', ok, [{ text: 'OK', onPress: volver }])
  }

  // ── Mover esta ficha a la cartera de propietarios ───────────────────────
  //
  // Los tres CRM son la misma tabla con banderas distintas, asi que mover es
  // cambiar campos: la ficha conserva sus notas, su historial y sus citas.
  const [moviendo, setMoviendo] = useState(false)
  const puedeMover = userRole === 'gerente' || userRole === 'admin'

  // ── Editar la ficha tocándola ───────────────────────────────────────────
  //
  // Cada renglón de "Información" y las notas se abren aquí. Antes había que
  // ir al botón "Editar" de arriba, que abre el formulario completo, para
  // cambiar una zona.
  // Los mensajes rápidos arrancan cerrados; la información, abierta.

  // ── Lo que antes solo existía en la ficha de (admin) ────────────────────
  //
  // Había DOS fichas de cliente —(admin) y (prospectador)— y recargar la
  // página abría la de admin, porque una URL sin grupo se resuelve a ese. O
  // sea: la misma persona veía dos diseños distintos según si entraba desde
  // el CRM o si recargaba. Ahora hay una sola, y esto es lo que se trajo de
  // la otra: el asesor asignado, el cierre y la hoja de ruta.
  const esGerencia = userRole === 'admin' || userRole === 'gerente' || userRole === 'supervisor'
  const [responsableNombre, setResponsableNombre] = useState<string | null>(null)
  const [usuarios, setUsuarios] = useState<{ id: string; nombre: string | null }[]>([])
  const [asesorSeleccionado, setAsesorSeleccionado] = useState('')
  const [modalReasignar, setModalReasignar] = useState(false)
  const [guardandoReasignar, setGuardandoReasignar] = useState(false)
  const [cierreNotas, setCierreNotas] = useState('')
  const [guardandoCierre, setGuardandoCierre] = useState(false)
  const [editando, setEditando] = useState<CampoEditable | null>(null)
  const [borrador, setBorrador] = useState('')
  const [guardandoCampo, setGuardandoCampo] = useState(false)

  // `profiles` NO se puede traer con un join desde `clientes`: la llave de
  // responsable_id apunta a auth.users, no a profiles, y PostgREST responde
  // "no encuentro la relación" y deja la lista vacía sin avisar. Por eso va
  // en una segunda consulta.
  useEffect(() => {
    const rid = (data?.cliente as Cliente | undefined)?.responsable_id
    if (!rid) { setResponsableNombre(null); return }
    let vivo = true
    supabase.from('profiles').select('nombre').eq('id', rid).maybeSingle()
      .then(({ data: p }) => { if (vivo) setResponsableNombre((p as any)?.nombre ?? null) })
    return () => { vivo = false }
  }, [(data?.cliente as Cliente | undefined)?.responsable_id])

  useEffect(() => {
    setCierreNotas(((data?.cliente as Cliente | undefined)?.cierre_notas) ?? '')
  }, [(data?.cliente as Cliente | undefined)?.cierre_notas])

  async function abrirReasignar() {
    const { data: lista } = await supabase
      .from('profiles').select('id, nombre').neq('role', 'admin').order('nombre')
    setUsuarios((lista ?? []) as { id: string; nombre: string | null }[])
    setAsesorSeleccionado(cliente?.responsable_id ?? '')
    setModalReasignar(true)
  }

  async function guardarReasignacion() {
    if (!asesorSeleccionado) { avisarMover('Selecciona un asesor.'); return }
    setGuardandoReasignar(true)
    const { data: tocadas, error } = await supabase.from('clientes')
      .update({ responsable_id: asesorSeleccionado }).eq('id', id as string).select('id')
    setGuardandoReasignar(false)
    if (error || !tocadas || tocadas.length === 0) {
      avisarMover(error ? 'No se pudo reasignar: ' + error.message
        : 'No tienes permiso para reasignar este cliente.')
      return
    }
    setModalReasignar(false)
    queryClient.invalidateQueries({ queryKey: ['clientes'] })
    await refetch()
  }

  async function alternarCierreCompletado() {
    if (!cliente) return
    const nuevo = !cliente.cierre_completado
    setGuardandoCierre(true)
    const { data: tocadas, error } = await supabase.from('clientes')
      .update({ cierre_completado: nuevo }).eq('id', id as string).select('id')
    if (error || !tocadas || tocadas.length === 0) {
      setGuardandoCierre(false)
      avisarMover(error ? 'No se pudo guardar: ' + error.message
        : 'No tienes permiso para cambiar el cierre de este cliente.')
      return
    }
    // Queda en el historial: un cierre que cambia de estado sin rastro es
    // justo lo que después nadie sabe explicar.
    const { data: { user } } = await getUsuarioActual()
    if (user) {
      await supabase.from('interacciones').insert({
        cliente_id: id, user_id: user.id, tipo: 'estado_cambiado',
        descripcion: nuevo ? 'Cierre marcado como completado.' : 'Cierre marcado como pendiente.',
      })
    }
    setGuardandoCierre(false)
    await refetch()
  }

  async function guardarCierreNotas() {
    setGuardandoCierre(true)
    const { error } = await supabase.from('clientes')
      .update({ cierre_notas: cierreNotas.trim() || null }).eq('id', id as string)
    setGuardandoCierre(false)
    if (error) avisarMover('No se pudieron guardar las notas de cierre: ' + error.message)
  }

  function abrirCampo(campo: CampoEditable, valorActual: string | null | undefined) {
    if (soloLectura) return
    setBorrador(valorActual ?? '')
    setEditando(campo)
  }

  async function guardarCampo(valor?: string) {
    if (!editando || soloLectura) return
    const nuevo = (valor ?? borrador).trim()
    setGuardandoCampo(true)
    // Se pide la fila de vuelta: un UPDATE que RLS rechaza NO da error, da
    // cero filas. Sin esto, tocar la ficha de otra persona no hacía nada y
    // tampoco avisaba — el mismo tropiezo que ya se arregló en cambiarEtapa.
    const { data: tocadas, error } = await supabase
      .from('clientes')
      .update({ [editando.campo]: nuevo || null, updated_at: new Date().toISOString() })
      .eq('id', id as string)
      .select('id')
    setGuardandoCampo(false)
    if (error || !tocadas || tocadas.length === 0) {
      const msg = error
        ? `No se pudo guardar ${editando.label}: ` + error.message
        : 'No tienes permiso para cambiar la ficha de este cliente.'
      if (Platform.OS === 'web') window.alert('⚠ ' + msg)
      else Alert.alert('Error', msg)
      return
    }
    setEditando(null)
    queryClient.invalidateQueries({ queryKey: ['clientes'] })
    await refetch()
  }

  function avisarMover(mensaje: string) {
    if (Platform.OS === 'web') window.alert(mensaje)
    else Alert.alert('', mensaje)
  }

  async function moverAPropietarios(datos: DatosPropietario) {
    if (!cliente) return
    // `select('id')` no es adorno: si la ficha no es tuya, la regla de la
    // base filtra la actualizacion y NO devuelve error, devuelve cero filas.
    // Sin esto no pasaba nada y tampoco avisaba.
    const { data, error } = await supabase.from('clientes').update({
      tipo_operacion: 'captacion',
      prop_ubicacion: datos.prop_ubicacion,
      prop_operacion: datos.prop_operacion,
      propiedad_id: datos.propiedad_id,
    }).eq('id', cliente.id).select('id')
    setMoviendo(false)
    if (error) { avisarMover('No fue posible mover la ficha: ' + error.message); return }
    if (!data || data.length === 0) {
      avisarMover('No se movió nada. Esta ficha es de otra persona y solo quien la lleva puede moverla.')
      return
    }
    avisarMover(`${cliente.nombre || 'La ficha'} pasó a la cartera de propietarios.`)
    router.replace('/(admin)/propietarios' as any)
  }

  // ── Copiar a mi CRM ──────────────────────────────────────────────────────
  // Viendo el cliente de otra persona: se hace una COPIA en mi CRM con todo su
  // perfil (datos, notas y el historial como una nota), para trabajarlo y
  // sacarlo a WhatsApp desde mi cuenta. El original se queda con su dueño.
  const [copiando, setCopiando] = useState(false)
  async function copiarAMiCrm() {
    if (!cliente || copiando) return
    const preguntar = (t: string, m: string, si: string) => Platform.OS === 'web'
      ? Promise.resolve(window.confirm(`${t}\n\n${m}`))
      : new Promise<boolean>(r => Alert.alert(t, m, [{ text: 'Cancelar', style: 'cancel', onPress: () => r(false) }, { text: si, onPress: () => r(true) }]))
    const avisarC = (t: string, m: string) => Platform.OS === 'web' ? window.alert(`${t}\n\n${m}`) : Alert.alert(t, m)
    const { data: { user } } = await getUsuarioActual()
    if (!user) return
    if (cliente.responsable_id === user.id) return avisarC('Ya es tuyo', 'Este cliente ya está en tu CRM.')
    // ¿Ya lo tengo? (mismo teléfono, últimos 10 dígitos: +524421234567 = 4421234567)
    const t10 = String(cliente.telefono ?? '').replace(/\D/g, '').slice(-10)
    if (t10.length === 10) {
      const { data: mios } = await supabase.from('clientes').select('id, telefono, nombre')
        .eq('responsable_id', user.id).is('eliminado_at', null).ilike('telefono', `%${t10.slice(-8)}`).limit(5)
      const ya = (mios ?? []).find(x => String(x.telefono ?? '').replace(/\D/g, '').slice(-10) === t10)
      if (ya) {
        if (await preguntar('Ya lo tienes en tu CRM', `Ya tienes a ${ya.nombre ?? 'este cliente'} con ese teléfono. ¿Lo abrimos?`, 'Abrir')) router.replace(`/(prospectador)/detalle-cliente?id=${ya.id}` as any)
        return
      }
    }
    const { data: dueno } = cliente.responsable_id
      ? await supabase.from('profiles').select('nombre').eq('id', cliente.responsable_id).maybeSingle()
      : { data: null }
    const de = String(dueno?.nombre ?? 'otro asesor').replace(/^Asesor\s+/i, '')
    if (!(await preguntar('Copiar a mi CRM', `Se crea una copia de ${cliente.nombre || 'este cliente'} en tu CRM con su perfil, notas e historial. El original se queda con ${de}.`, 'Copiar'))) return
    setCopiando(true)
    try {
      const hoy = new Date().toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' })
      const c0 = cliente as any
      const copia: Record<string, unknown> = {
        nombre: c0.nombre, telefono: c0.telefono, email: c0.email, empresa: c0.empresa, fuente_lead: c0.fuente_lead,
        estado: c0.estado, tipo_operacion: c0.tipo_operacion, tipo_credito: c0.tipo_credito, presupuesto: c0.presupuesto,
        zona_busqueda: c0.zona_busqueda, num_personas: c0.num_personas, tiene_mascotas: c0.tiene_mascotas,
        detalle_mascotas: c0.detalle_mascotas, fecha_mudanza: c0.fecha_mudanza, problemas_poliza: c0.problemas_poliza,
        nivel_interes: c0.nivel_interes, prop_operacion: c0.prop_operacion, prop_ubicacion: c0.prop_ubicacion, propiedad_id: c0.propiedad_id,
        notas: [`📋 Copiado del CRM de ${de} el ${hoy}.`, c0.notas].filter(Boolean).join('\n'),
        responsable_id: user.id, es_lead_campania: false, enviado_crm: true, en_bandeja_leads: false,
      }
      const { data: nuevo, error } = await supabase.from('clientes').insert(copia).select('id').single()
      if (error || !nuevo) throw new Error(error?.message ?? 'No se pudo crear la copia')
      // El historial va como UNA nota (no se copian llamadas ni mensajes uno por
      // uno: contarían como contactos tuyos en tus misiones).
      if (interacciones.length) {
        const linea = (x: any) => `• ${new Date(x.created_at).toLocaleString('es-MX', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })} · ${x.tipo}${x.descripcion ? `: ${String(x.descripcion).replace(/\s+/g, ' ').slice(0, 400)}` : ''}`
        const historial = interacciones.map(linea).join('\n').slice(0, 8000)
        await supabase.from('interacciones').insert({ cliente_id: nuevo.id, user_id: user.id, tipo: 'nota', descripcion: `📋 Historial copiado del CRM de ${de}:\n${historial}` })
      }
      queryClient.invalidateQueries({ queryKey: ['clientes'] })
      avisarC('✅ Copiado a tu CRM', `${cliente.nombre || 'El cliente'} ya está en tu CRM. Desde ahí lo puedes editar y escribirle por WhatsApp.`)
      router.replace(`/(prospectador)/detalle-cliente?id=${nuevo.id}` as any)
    } catch (e) {
      avisarC('No se pudo copiar', e instanceof Error ? e.message : String(e))
    } finally { setCopiando(false) }
  }

  function abrirWhatsApp(msg: string) {
    if (!cliente) return
    let phone = cliente.telefono.replace(/\D/g, '')
    if (phone.startsWith('5252')) phone = phone.slice(2)
    if (phone.startsWith('521') && phone.length === 13) phone = '52' + phone.slice(3)
    const tel = phone.length === 10 ? `52${phone}` : phone
    abrirChatWhatsApp(`https://wa.me/${tel}?text=${encodeURIComponent(msg)}`)
    // Contactar por WhatsApp cuenta para la misión de interacción.
    if (!esAliado(userRole)) {
      getUsuarioActual().then(({ data: { user } }) => { if (user) registrarContacto(user.id, cliente.id, 'whatsapp').catch(() => {}) })
    }
  }

  if (isLoading) return (
    <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#f0f4f8' }}>
      <ActivityIndicator size="large" color="#1a6470" />
    </View>
  )
  if (!cliente) return (
    <View style={styles.container}>
      <Text style={{ padding: 24, color: '#aaa' }}>Cliente no encontrado.</Text>
    </View>
  )

  // Si el estado no está en el catálogo (quedan 2 fichas con 'interesado',
  // de antes), se usa el teal de la marca y no un gris muerto: un color apagado
  // hace pensar que la ficha está rota, cuando solo es un valor viejo.
  const info = ESTADOS[cliente.estado] ?? { label: cliente.estado, color: '#1a6470', bg: '#e6eff1' }

  // El encabezado va con el color del estado OSCURECIDO un 18%, y de un solo
  // tono de arriba abajo.
  //
  // Antes el color iba limpio arriba y la franja del estado llevaba su propio
  // velo oscuro encima, y se notaba el escalón: parecían dos colores cuando es
  // uno. El velo no era capricho — el blanco sobre el ámbar (#a07020, el más
  // claro de los once) mide 4.34:1 y el rótulo de la franja, a 9.5 px, pide
  // 4.5:1. Oscurecer el encabezado ENTERO arregla las dos cosas: se ve de un
  // solo tono y el blanco sube a ~6:1 en todo él.
  const colorEncabezado = mezclar('#000000', info.color, 0.18)
  const recPendientes = recordatorios.filter((r) => !r.completado)
  const recCompletados = recordatorios.filter((r) => r.completado)
  const waDefault = `Hola ${cliente.nombre}, soy tu asesor de Valera Real Estate. Te contacto para dar seguimiento a tu búsqueda de propiedad. ¿Tienes un momento para platicar?`

  return (
    <ScrollView style={[styles.container, { backgroundColor: c.bg }]} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false} refreshControl={refreshControl}>
      <OfflineBanner />
      {soloLectura && (
        <View style={[styles.roBanner, { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 10 }]}>
          <Text style={styles.roBannerTxt}>👁 Cliente de otra persona — solo lectura</Text>
          {!esAliado(userRole) && (
            <TouchableOpacity onPress={copiarAMiCrm} disabled={copiando} accessibilityLabel="Copiar este cliente a mi CRM"
              style={{ backgroundColor: '#fff', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 5 }}>
              <Text style={{ color: '#1a6470', fontWeight: '800', fontSize: 12.5 }}>{copiando ? 'Copiando…' : '📋 Copiar a mi CRM'}</Text>
            </TouchableOpacity>
          )}
        </View>
      )}

      {/* ── Encabezado ────────────────────────────────── */}
      {/* El estado de seguimiento vive AQUÍ, no en un bloque aparte al fondo.
          Ese bloque repetía el color que este encabezado ya está pintando y
          obligaba a bajar para cambiar algo que se mira aquí arriba.

          Dos renglones y no uno: con el estado a la izquierda y "Editar" a la
          derecha, en un celular al nombre le quedaban unos 150 px y se cortaba
          a media palabra. Así el nombre tiene todo el ancho y queda centrado
          de verdad. */}
      <View style={[styles.hero, { backgroundColor: colorEncabezado }]}>
        <View style={styles.heroFila}>
          {!soloLectura && (
            <TouchableOpacity
              style={styles.heroEditBtn}
              onPress={() => router.push(`/(prospectador)/cliente-form?id=${id}`)}
              accessibilityLabel="Editar la ficha completa"
            >
              <Ionicons name="create-outline" size={16} color="#fff" />
              <Text style={styles.heroEditText}>Editar</Text>
            </TouchableOpacity>
          )}
        </View>

        <Text style={styles.heroNombre} numberOfLines={2}>{cliente.nombre}</Text>

        {/* Los contadores de actividades y pendientes se quitaron de aquí: ya
            se ven en sus propias secciones más abajo y lo único que hacían era
            ocupar el sitio donde ahora va el botón del estado. Esta línea solo
            sale cuando hay algo que de verdad no se dice en otro lado. */}
        {(cliente.empresa || cliente.recibido_de_nombre || cliente.donado_por_nombre) ? (
          <View style={styles.heroMeta}>
            {cliente.empresa ? <Text style={styles.heroMetaTxt} numberOfLines={1}>{cliente.empresa}</Text> : null}
            {cliente.recibido_de_nombre ? (
              <Text style={styles.heroMetaTxt} numberOfLines={1}>📥 era de {cliente.recibido_de_nombre}</Text>
            ) : null}
            {cliente.donado_por_nombre ? (
              <Text style={styles.heroMetaTxt} numberOfLines={1}>🎁 donado por {cliente.donado_por_nombre}</Text>
            ) : null}
          </View>
        ) : null}

        {/* La franja del estado cierra el encabezado, de borde a borde. Va
            fuera del padding lateral a propósito: una franja que cruza toda
            la pantalla se lee como control; un recuadro flotando en medio, no. */}
        <View style={styles.heroEstado}>
          <SelectorEtapa
            etapas={ETAPAS_CLIENTE}
            estados={ESTADOS}
            valor={cliente.estado}
            deshabilitado={soloLectura}
            onCambiar={cambiarEtapa}
            cerrados={ESTADOS_CERRADOS}
          />
          {cliente.apartado_pendiente_at ? (
            <Text style={styles.apartadoPendiente}>⏳ Apartado por confirmar · un admin lo está revisando</Text>
          ) : null}
        </View>
      </View>

      {/* ── Action bar ────────────────────────────────── */}
      <View style={styles.actionBar}>
        <TouchableOpacity
          style={[styles.actionBtn, { backgroundColor: info.color }]}
          onPress={() => {
            Linking.openURL(`tel:${cliente.telefono}`)
            if (!esAliado(userRole)) {
              getUsuarioActual().then(({ data: { user } }) => { if (user) registrarContacto(user.id, cliente.id, 'llamada').catch(() => {}) })
            }
            // Al volver de la llamada se pregunta cómo fue (PopupTrasLlamada) —
            // le sirve igual a un aliado, solo el premio de arriba no aplica.
            registrarLlamada(cliente.id, cliente.nombre, cliente.telefono)
          }}
        >
          <Ionicons name="call" size={20} color="#fff" />
          <Text style={styles.actionBtnTxt} numberOfLines={1}>Llamar</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.actionBtn, { backgroundColor: '#25d366' }]}
          onPress={() => abrirWhatsApp(waDefault)}
        >
          <Ionicons name="logo-whatsapp" size={20} color="#fff" />
          <Text style={styles.actionBtnTxt} numberOfLines={1}>WhatsApp</Text>
        </TouchableOpacity>
        {/* "Agendar cita" de aquí escribe en citas_coordinacion — el pool
            interno que reparte un admin/gerente a SU equipo. Una cuenta
            aliada tiene su propia agenda aparte (citas-aliado.tsx, tabla
            citas_aliado): mezclarla en esta no es solo un premio de más,
            es la cita de un cliente ajeno cayendo en nuestro pool interno. */}
        {!soloLectura && !esAliado(userRole) && (
          <TouchableOpacity
            style={[styles.actionBtn, { backgroundColor: '#1a6470' }]}
            onPress={citaPendiente ? abrirReagendar : abrirAgendar}
          >
            <Ionicons name={citaPendiente ? 'calendar' : 'calendar-outline'} size={20} color="#fff" />
            <Text style={styles.actionBtnTxt} numberOfLines={1}>
              {citaPendiente ? 'Reagendar' : 'Agendar cita'}
            </Text>
          </TouchableOpacity>
        )}
        {puedeMover && !soloLectura && cliente.tipo_operacion !== 'captacion' && (
          <TouchableOpacity
            style={[styles.actionBtn, { backgroundColor: '#8a5a1f' }]}
            onPress={() => setMoviendo(true)}
          >
            <Ionicons name="home-outline" size={20} color="#fff" />
            <Text style={styles.actionBtnTxt} numberOfLines={1}>A propietarios</Text>
          </TouchableOpacity>
        )}
        {puedeEnviarClienteAChatbot(userRole) && (
          yaEnChatbot ? (
            <View style={[styles.actionBtn, { backgroundColor: '#64748b' }]}>
              <Ionicons name="checkmark-circle-outline" size={20} color="#fff" />
              <Text style={styles.actionBtnTxt} numberOfLines={1}>Ya enviado</Text>
            </View>
          ) : (
            <TouchableOpacity
              style={[styles.actionBtn, { backgroundColor: '#7c3aed' }]}
              onPress={abrirModalChatbot}
            >
              <Ionicons name="chatbubbles-outline" size={20} color="#fff" />
              <Text style={styles.actionBtnTxt} numberOfLines={1}>Chatbot</Text>
            </TouchableOpacity>
          )
        )}
      </View>

      {/* ── Recordatorios y seguimiento ───────────────────
          Arriba del todo, que es lo que se viene a ver al abrir una ficha:
          qué hay que hacer con esta persona y cuándo. Antes estaban debajo de
          la información y de los mensajes, o sea a dos pantallas de scroll.

          Y en una línea por recordatorio. La tarjeta de antes medía ~110 px
          —icono grande, título, fecha, descripción y tres botones apilados—
          así que tres pendientes ya tapaban la pantalla. Ahora son ~52 px:
          los botones van en fila y la fecha comparte renglón con el resto. */}
      <Plegable
        icon="alarm-outline"
        label="Pendientes"
        cuenta={recPendientes.length}
        accentColor={info.color}
        abiertoInicial
        estiloCaja={{ marginTop: 14 }}
        acciones={!soloLectura ? (
            <View style={{ flexDirection: 'row', gap: 6 }}>
              <TouchableOpacity
                style={[styles.addBtn, { borderColor: '#16a34a', backgroundColor: '#f0fdf4' }]}
                onPress={() => { setTituloSeguimiento(''); setModalSeguimientoRapido(true) }}
              >
                <Ionicons name="checkmark-done-outline" size={14} color="#16a34a" />
                <Text style={[styles.addBtnText, { color: '#16a34a' }]}>Seguimiento</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.addBtn, { borderColor: info.color }]} onPress={() => setModalRecordatorio(true)}>
                <Ionicons name="add" size={14} color={info.color} />
                <Text style={[styles.addBtnText, { color: info.color }]}>Agendar</Text>
              </TouchableOpacity>
            </View>
        ) : null}
      >
        {recPendientes.length === 0 ? (
          <Text style={[styles.emptyText, { color: c.textSub }]}>Sin pendientes. Agenda uno para no perderle el hilo.</Text>
        ) : (
          <View style={[styles.recLista, { backgroundColor: c.card }]}>
            {recPendientes.map((r, i) => {
              const vencido = new Date(r.fecha_hora) < new Date()
              return (
                <View
                  key={r.id}
                  style={[
                    styles.recFila,
                    i > 0 && { borderTopWidth: 1, borderTopColor: c.border },
                    { borderLeftColor: vencido ? '#e53935' : info.color },
                  ]}
                >
                  <Ionicons
                    name={vencido ? 'warning' : 'alarm-outline'}
                    size={17}
                    color={vencido ? '#e53935' : info.color}
                  />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={[styles.recFilaTit, { color: vencido ? '#c0392b' : c.text }]} numberOfLines={1}>
                      {r.titulo}
                    </Text>
                    <Text style={[styles.recFilaSub, { color: vencido ? '#c0392b' : c.textMute }]} numberOfLines={1}>
                      {vencido ? 'Vencido · ' : ''}{formatFechaHora(r.fecha_hora)}
                      {r.descripcion ? ` · ${r.descripcion}` : ''}
                    </Text>
                  </View>
                  {!soloLectura && (
                    <>
                      <TouchableOpacity style={styles.recMini} onPress={() => aplazar15min(r.id, r.fecha_hora)}>
                        <Text style={styles.recMiniTxt}>+15m</Text>
                      </TouchableOpacity>
                      <TouchableOpacity style={styles.recMini} onPress={() => hacerManana(r.id, r.fecha_hora)}>
                        <Text style={styles.recMiniTxt}>Mañana</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        onPress={() => completarRecordatorio(r.id)}
                        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                        accessibilityLabel={`Marcar "${r.titulo}" como hecho`}
                      >
                        <Ionicons name="checkmark-circle" size={25} color={info.color} />
                      </TouchableOpacity>
                    </>
                  )}
                </View>
              )
            })}
          </View>
        )}
        {recCompletados.length > 0 && (
          <Text style={styles.recCompletadosLabel}>
            {recCompletados.length} completado{recCompletados.length > 1 ? 's' : ''}
          </Text>
        )}
      </Plegable>

      {/* ── La cita que sigue viva ──────────────────────── */}
      {citaPendiente?.fecha_cita && (
        <View style={styles.section}>
          <View style={[styles.citaCard, { backgroundColor: c.card, borderLeftColor: '#1a6470' }]}>
            <Ionicons name="calendar" size={18} color="#1a6470" />
            <View style={{ flex: 1 }}>
              <Text style={[styles.citaTitulo, { color: c.text }]} numberOfLines={2}>
                {fechaCitaLegible(new Date(citaPendiente.fecha_cita))}
              </Text>
              <Text style={[styles.citaSub, { color: c.textMute }]} numberOfLines={1}>
                {propDeCita(citaPendiente)?.codigo ?? citaPendiente.propiedad_externa ?? 'Sin propiedad'}
                {citaPendiente.estado === 'reagendada' ? ' · ya se movió una vez' : ''}
              </Text>
            </View>
            {!soloLectura && (
              <TouchableOpacity style={styles.citaBtn} onPress={abrirReagendar}>
                <Text style={styles.citaBtnTxt}>Mover</Text>
              </TouchableOpacity>
            )}
          </View>

          {/* Se pidio que este boton se VEA. El mensaje del grupo es lo que
              hace que todas las citas lleguen con los mismos datos, asi que no
              puede quedar escondido detras de un icono. */}
          {!soloLectura && (
            <TouchableOpacity
              style={[styles.grupoBtn, { backgroundColor: '#1a6470' }]}
              onPress={abrirMensajeGrupo}
              accessibilityRole="button"
              accessibilityLabel="Armar el mensaje para el grupo de citas"
            >
              <Ionicons name="chatbubbles" size={16} color="#fff" />
              <Text style={styles.grupoBtnTxt}>Mensaje para el grupo</Text>
            </TouchableOpacity>
          )}
        </View>
      )}

      {/* ── Información ───────────────────────────────────
          ABIERTA de entrada: es lo que se consulta siempre, y arrancarla
          cerrada sería esconder lo normal para ahorrar un espacio que no
          estorba. Se puede cerrar para llegar antes a lo de abajo. */}
      <Plegable
        icon="person-circle-outline"
        label="Información"
        accentColor={info.color}
        abiertoInicial
      >
        {/* Todos los renglones se tocan y se cambian ahí mismo. Los que antes
            solo salían si había dato (Email, Busca en, Crédito) ahora salen
            siempre: si están vacíos no se podían llenar sin entrar a Editar. */}
        <View style={[styles.infoCard, { backgroundColor: c.card }]}>
          <InfoRow icon="call-outline" label="Teléfono" value={cliente.telefono} accentColor={info.color}
            onEditar={soloLectura ? undefined : () => abrirCampo({ campo: 'telefono', label: 'el teléfono', tipo: 'telefono' }, cliente.telefono)} />
          <InfoRow icon="mail-outline" label="Email" value={cliente.email || '—'} accentColor={info.color}
            onEditar={soloLectura ? undefined : () => abrirCampo({ campo: 'email', label: 'el email', tipo: 'texto' }, cliente.email)} />
          <InfoRow icon="flame-outline" label="Interés" value={INTERES_LABELS[cliente.nivel_interes ?? ''] ?? '—'} accentColor={info.color}
            onEditar={soloLectura ? undefined : () => abrirCampo({ campo: 'nivel_interes', label: 'el nivel de interés', tipo: 'opciones', opciones: OPCIONES_INTERES }, cliente.nivel_interes)} />
          <InfoRow icon="megaphone-outline" label="Fuente" value={FUENTE_LABELS[cliente.fuente_lead] ?? cliente.fuente_lead ?? '—'} accentColor={info.color}
            onEditar={soloLectura ? undefined : () => abrirCampo({ campo: 'fuente_lead', label: 'la fuente', tipo: 'opciones', opciones: OPCIONES_FUENTE }, cliente.fuente_lead)} />
          {/* Cuándo se registró (no se edita). */}
          <InfoRow icon="calendar-outline" label="Registrado" value={fechaRegistro(cliente.created_at)} accentColor={info.color} />
          <InfoRow icon="home-outline" label="Busca en" value={cliente.tipo_operacion === 'venta' ? 'Venta' : cliente.tipo_operacion === 'renta' ? 'Renta' : cliente.tipo_operacion === 'captacion' ? 'Captación' : '—'} accentColor={info.color}
            onEditar={soloLectura ? undefined : () => abrirCampo({ campo: 'tipo_operacion', label: 'lo que busca', tipo: 'opciones', opciones: OPCIONES_OPERACION }, cliente.tipo_operacion)} />
          <InfoRow icon="map-outline" label="Zona" value={cliente.zona_busqueda || '—'} accentColor={info.color}
            onEditar={soloLectura ? undefined : () => abrirCampo({ campo: 'zona_busqueda', label: 'la zona', tipo: 'texto' }, cliente.zona_busqueda)} />
          <InfoRow icon="card-outline" label="Crédito" value={CREDITO_LABELS[cliente.tipo_credito ?? ''] ?? '—'} accentColor={info.color}
            onEditar={soloLectura ? undefined : () => abrirCampo({ campo: 'tipo_credito', label: 'el crédito', tipo: 'opciones', opciones: OPCIONES_CREDITO }, cliente.tipo_credito)} />
          <InfoRow icon="cash-outline" label="Presupuesto" value={cliente.presupuesto || '—'} isLast accentColor={info.color}
            onEditar={soloLectura ? undefined : () => abrirCampo({ campo: 'presupuesto', label: 'el presupuesto', tipo: 'texto' }, cliente.presupuesto)} />
        </View>

        {/* La tarjeta de notas sale SIEMPRE, aunque estén vacías: si solo
            aparecía cuando ya había algo escrito, no había dónde tocar para
            escribir la primera. */}
        <TouchableOpacity
          style={[styles.notasCard, { backgroundColor: c.card, borderLeftColor: info.color }]}
          onPress={() => abrirCampo({ campo: 'notas', label: 'las notas', tipo: 'multilinea' }, cliente.notas)}
          disabled={soloLectura}
          activeOpacity={0.6}
          accessibilityRole="button"
          accessibilityLabel="Cambiar las notas de este cliente"
        >
          <View style={styles.notasHeader}>
            <Ionicons name="document-text-outline" size={14} color={info.color} />
            <Text style={[styles.notasLabel, { color: info.color }]}>Notas</Text>
            {!soloLectura ? <Ionicons name="pencil" size={11} color={c.textMute} /> : null}
          </View>
          <Text style={[styles.notasText, { color: cliente.notas ? c.text : c.textMute }]}>
            {cliente.notas || (soloLectura ? 'Sin notas.' : 'Toca para escribir una nota…')}
          </Text>
        </TouchableOpacity>
      </Plegable>

      {/* ── Gerencia: asesor, cierre y hoja de ruta ───────
          Solo para admin, gerente y supervisor, que son los roles a los que
          la ficha de (admin) daba acceso. Un asesor no reasigna clientes. */}
      {esGerencia ? (
        <Plegable icon="briefcase-outline" label="Gestión" accentColor={info.color}>
          <View style={[styles.gestionCard, { backgroundColor: c.card }]}>
            <View style={[styles.gestionFila, { borderBottomWidth: 1, borderBottomColor: c.border }]}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[styles.gestionLbl, { color: c.textMute }]}>ASESOR ASIGNADO</Text>
                <Text style={[styles.gestionVal, { color: c.text }]} numberOfLines={1}>
                  {responsableNombre ?? 'Sin asignar'}
                </Text>
              </View>
              {!soloLectura && (
                <TouchableOpacity style={[styles.gestionBtn, { backgroundColor: info.color }]} onPress={abrirReasignar}>
                  <Text style={styles.gestionBtnTxt}>Cambiar</Text>
                </TouchableOpacity>
              )}
            </View>

            <View style={styles.gestionFila}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[styles.gestionLbl, { color: c.textMute }]}>DOCUMENTACIÓN Y CIERRE</Text>
                <Text style={[styles.gestionVal, { color: cliente.cierre_completado ? '#2e7d32' : c.text }]}>
                  {cliente.cierre_completado ? 'Cierre completado' : 'Cierre pendiente'}
                </Text>
              </View>
              {!soloLectura && (
                <TouchableOpacity
                  style={[styles.gestionBtn, { backgroundColor: cliente.cierre_completado ? '#2e7d32' : info.color }, guardandoCierre && { opacity: 0.6 }]}
                  onPress={alternarCierreCompletado}
                  disabled={guardandoCierre}
                >
                  <Text style={styles.gestionBtnTxt}>
                    {cliente.cierre_completado ? 'Marcar pendiente' : 'Marcar completado'}
                  </Text>
                </TouchableOpacity>
              )}
            </View>

            <TextInput
              style={[styles.gestionNotas, { color: c.text, borderColor: c.border, backgroundColor: c.bg }]}
              value={cierreNotas}
              onChangeText={setCierreNotas}
              onBlur={guardarCierreNotas}
              placeholder="Notas de cierre: documentos pendientes, detalles…"
              placeholderTextColor={c.textMute}
              editable={!soloLectura}
              multiline
            />

            <TouchableOpacity
              style={[styles.gestionRuta, { borderTopColor: c.border }]}
              onPress={() => router.push({ pathname: '/(admin)/hoja-de-ruta', params: { clienteId: cliente.id } } as any)}
              activeOpacity={0.7}
            >
              <Ionicons name="map-outline" size={16} color={info.color} />
              <Text style={[styles.gestionRutaTxt, { color: info.color }]}>Hoja de ruta del recorrido</Text>
              <Ionicons name="chevron-forward" size={15} color={c.textMute} />
            </TouchableOpacity>
          </View>
        </Plegable>
      ) : null}

      {/* ── Mensajes rápidos ───────────────────────────
          Cerrado al entrar: son cuatro plantillas que se usan de vez en
          cuando, y abiertas empujaban hacia abajo lo que sí se mira siempre. */}
      <Plegable icon="chatbubbles-outline" label="Mensajes rápidos" accentColor={info.color}>
        <View style={[styles.waCard, { backgroundColor: c.card }]}>
          {(() => {
            const proxCita = recPendientes[0]
            const horaStr = proxCita ? formatFechaHora(proxCita.fecha_hora) : '[hora pendiente]'
            const msgs = [
              { label: 'Recordatorio de cita',  icon: 'alarm-outline' as const,            iconBg: '#fff3cd', iconColor: '#e6a817',
                msg: `Hola ${cliente.nombre}, lo contacto para confirmar su cita programada para el día *${horaStr}*. ¿Podría indicarme si contaremos con su presencia? Quedo a sus órdenes para cualquier ajuste que requiera.` },
              { label: 'Compartir propiedad',    icon: 'home-outline' as const,             iconBg: '#e8f4f5', iconColor: '#1a6470',
                msg: `Hola ${cliente.nombre}, encontré una propiedad que puede interesarte. ¿Tienes unos minutos para que te cuente los detalles?` },
              { label: 'Reagendar cita',         icon: 'calendar-outline' as const,         iconBg: '#f0ebff', iconColor: '#7c3aed',
                msg: `Hola ${cliente.nombre}, para recordarte que tenemos pendiente ver la propiedad, ¿te queda bien entre semana o fin de semana?` },
              { label: 'Seguimiento post-visita',icon: 'checkmark-circle-outline' as const, iconBg: '#e8fdf0', iconColor: '#16a34a',
                msg: `Hola ${cliente.nombre}, ¿qué te pareció la propiedad que visitamos? Quedo a tus órdenes para cualquier duda.` },
            ]
            return msgs.map((t, i) => (
              <TouchableOpacity
                key={t.label}
                style={[styles.waRow, i < msgs.length - 1 && styles.waRowBorder]}
                onPress={() => abrirWhatsApp(t.msg)}
              >
                <View style={[styles.waIconWrap, { backgroundColor: t.iconBg }]}>
                  <Ionicons name={t.icon} size={16} color={t.iconColor} />
                </View>
                <Text style={[styles.waLabel, { color: c.text }]}>{t.label}</Text>
                <Ionicons name="logo-whatsapp" size={18} color="#25d366" />
              </TouchableOpacity>
            ))
          })()}
        </View>
      </Plegable>

      {/* ── Historial ──────────────────────────────────
          Cerrado de entrada, con el número de registros al lado: es lo más
          largo de la ficha —una línea por llamada, mensaje y visita— y abierto
          empujaba hasta abajo todo lo que viene después. */}
      <Plegable
        icon="time-outline"
        label="Historial"
        cuenta={interacciones.length}
        accentColor={info.color}
        acciones={
          <TouchableOpacity style={[styles.addBtn, { borderColor: info.color }]} onPress={() => setModalInteraccion(true)}>
            <Ionicons name="add" size={14} color={info.color} />
            <Text style={[styles.addBtnText, { color: info.color }]}>Registrar</Text>
          </TouchableOpacity>
        }
      >
        {interacciones.length === 0 ? (
          <Text style={[styles.emptyText, { color: c.textSub }]}>Sin actividad registrada aún.</Text>
        ) : (
          interacciones.map((item, idx) => {
            const ti = TIPO_ICON[item.tipo] ?? { icon: 'ellipse-outline', color: '#aaa' }
            const tipoLabel = TIPOS_INTERACCION.find(t => t.value === item.tipo)?.label
            return (
              <View key={item.id} style={styles.timelineRow}>
                <View style={styles.timelineLeft}>
                  <View style={[styles.timelineDot, { backgroundColor: ti.color + '20', borderColor: ti.color }]}>
                    <Ionicons name={ti.icon as any} size={14} color={ti.color} />
                  </View>
                  {idx < interacciones.length - 1 && <View style={styles.timelineLine} />}
                </View>
                <View style={[styles.timelineBody, { backgroundColor: c.card }]}>
                  <View style={styles.timelineMeta}>
                    {tipoLabel && (
                      <View style={[styles.tipoPill, { backgroundColor: ti.color + '18' }]}>
                        <Text style={[styles.tipoPillTxt, { color: ti.color }]}>{tipoLabel}</Text>
                      </View>
                    )}
                    <Text style={styles.timelineFecha}>{tiempoRelativo(item.created_at)}</Text>
                  </View>
                  <Text style={[styles.timelineDesc, { color: c.text }]}>{item.descripcion}</Text>
                </View>
              </View>
            )
          })
        )}
      </Plegable>

      {/* ── Propiedades que le quedan ──────────────────── */}
      {/* Va justo ANTES de "Armar colección" a propósito: es el paso que
          faltaba. Antes había que salir a buscar el inventario a mano y volver;
          ahora se eligen aquí y de estas mismas sale la colección. */}
      {cliente && (
        <PropiedadesSugeridas
          clienteId={cliente.id}
          clienteNombre={cliente.nombre}
          clienteTelefono={cliente.telefono}
          presupuesto={cliente.presupuesto}
          zonaBusqueda={cliente.zona_busqueda}
          tipoOperacion={cliente.tipo_operacion}
        />
      )}

      {/* ── Armar algo para este cliente ───────────────── */}
      {/* Las dos salen de lo mismo —un puñado de propiedades elegidas para una
          persona— y antes vivían en extremos opuestos de la pantalla: la
          colección abajo y la hoja de ruta arriba del todo. Puestas juntas se
          elige de una vez, y de paso se ve la diferencia: una se le manda al
          cliente, la otra se la queda el asesor. */}
      <Plegable icon="construct-outline" label="Armar para este cliente" accentColor={info.color} abiertoInicial>
        <View style={styles.armarFila}>
        <TouchableOpacity
          style={[styles.armarTarjeta, { backgroundColor: '#1a6470' }]}
          onPress={() => cliente && router.push(`/(prospectador)/colecciones?nuevoCliente=${id}&nuevoClienteNombre=${encodeURIComponent(cliente.nombre)}`)}
          activeOpacity={0.85}
        >
          <Ionicons name="albums-outline" size={21} color="#fff" />
          <Text style={styles.armarTit}>Colección</Text>
          <Text style={styles.armarSub}>Propiedades para mandárselas</Text>
        </TouchableOpacity>

        {/* De asesor para arriba: la hoja lleva el teléfono directo del asesor
            externo de cada propiedad. La pantalla se vuelve a bloquear sola. */}
        {esStaffSupervision(userRole) && (
          <TouchableOpacity
            style={[styles.armarTarjeta, { backgroundColor: '#1e3a5f' }]}
            onPress={() => cliente && router.push({ pathname: '/(prospectador)/hoja-de-ruta', params: { clienteId: cliente.id } })}
            activeOpacity={0.85}
          >
            <Ionicons name="map-outline" size={21} color="#fff" />
            <Text style={styles.armarTit}>Hoja de ruta</Text>
            <Text style={styles.armarSub}>El recorrido del día, interna</Text>
          </TouchableOpacity>
        )}
        </View>
      </Plegable>

      {/* ── Donar al pool — pasarle el cliente a un compañero de VALERA a
          cambio de comisión/coins/XP. No aplica a un aliado: no tiene
          "compañeros" ni pool de Valera, y el cliente es de su agencia. ── */}
      {!esAliado(userRole) && (
      <>
      <TouchableOpacity style={styles.btnDonar} onPress={abrirDonar}>
        <Ionicons name="gift-outline" size={17} color="#0f6b52" />
        <Text style={styles.btnDonarText}>Donar cliente</Text>
      </TouchableOpacity>
      <Text style={styles.donarNota}>
        Si el cliente que donas cierra la compra, te toca comisión + 200 coins y 300 XP — al pool o a un compañero activo. 🤝
      </Text>
      </>
      )}

      {/* ── Eliminar ─────────────────────────────────── */}
      <TouchableOpacity style={styles.btnEliminar} onPress={eliminarCliente}>
        <Ionicons name="trash-outline" size={16} color="#c0392b" />
        <Text style={styles.btnEliminarText}>Eliminar cliente</Text>
      </TouchableOpacity>

      {/* ── Modal: Donar cliente (pool o persona) ────── */}
      {!esAliado(userRole) && (
      <Modal visible={donarModal} transparent animationType="slide" onRequestClose={() => setDonarModal(false)}>
        <View style={modal.overlay}>
          <View style={[modal.sheet, { maxHeight: '80%' }]}>
            <Text style={modal.title}>Donar cliente</Text>

            {donarModo === 'menu' ? (
              <>
                <TouchableOpacity
                  style={{ borderWidth: 1, borderColor: '#b6e3d3', backgroundColor: '#eefaf5', borderRadius: 12, padding: 14, marginBottom: 12 }}
                  onPress={() => ejecutarDonar(null)} disabled={donando}>
                  <Text style={{ fontWeight: '800', color: '#0f6b52', fontSize: 15, marginBottom: 3 }}>🎁 Donar al pool</Text>
                  <Text style={{ color: '#4b7a6b', fontSize: 12.5, lineHeight: 17 }}>
                    Va al banco de leads (lo toma alguien al azar). Si ese cliente cierra la compra, TE TOCA tu parte de comisión + coins/XP.
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={{ borderWidth: 1, borderColor: '#cbd5e1', backgroundColor: '#f8fafc', borderRadius: 12, padding: 14 }}
                  onPress={() => setDonarModo('persona')} disabled={donando}>
                  <Text style={{ fontWeight: '800', color: '#334155', fontSize: 15, marginBottom: 3 }}>👤 Donar a una persona</Text>
                  <Text style={{ color: '#64748b', fontSize: 12.5, lineHeight: 17 }}>
                    Se lo pasas directo a un compañero ACTIVO. También te da comisión si lo cierra. (Solo aparecen los activos de los últimos 30 días.)
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity style={{ alignItems: 'center', paddingVertical: 14 }} onPress={() => setDonarModal(false)}>
                  <Text style={{ color: '#94a3b8', fontSize: 14 }}>Cancelar</Text>
                </TouchableOpacity>
              </>
            ) : (
              <>
                <Text style={{ color: '#64748b', fontSize: 12.5, marginBottom: 8 }}>Elige a quién donarle este cliente (solo compañeros activos):</Text>
                <TextInput
                  style={[modal.input, { marginBottom: 8 }]}
                  placeholder="Buscar por nombre…" value={buscaDonar} onChangeText={setBuscaDonar} autoCapitalize="words" />
                <ScrollView style={{ maxHeight: 320 }} keyboardShouldPersistTaps="handled">
                  {donarPersonas
                    .filter(p => !buscaDonar || p.nombre.toLowerCase().includes(buscaDonar.toLowerCase()))
                    .map(p => (
                      <TouchableOpacity key={p.id}
                        style={{ paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: '#e2e8f0' }}
                        onPress={() => ejecutarDonar(p.id)} disabled={donando}>
                        <Text style={{ fontSize: 15, color: '#1e293b' }}>{p.nombre}</Text>
                      </TouchableOpacity>
                    ))}
                  {donarCargando && <ActivityIndicator color="#1a6470" style={{ marginTop: 16 }} />}
                  {!donarCargando && donarPersonas.length === 0 && (
                    <Text style={{ color: '#94a3b8', fontSize: 13, textAlign: 'center', marginTop: 16 }}>No hay compañeros activos en este momento.</Text>
                  )}
                </ScrollView>
                <TouchableOpacity style={{ alignItems: 'center', paddingVertical: 14 }} onPress={() => setDonarModo('menu')}>
                  <Text style={{ color: '#94a3b8', fontSize: 14 }}>‹ Regresar</Text>
                </TouchableOpacity>
              </>
            )}
            {donando && <ActivityIndicator color="#1a6470" style={{ marginTop: 6 }} />}
          </View>
        </View>
      </Modal>
      )}

      {/* ── Modal: Registrar interacción ──────────────── */}
      <Modal visible={modalInteraccion} transparent animationType="slide">
        <View style={modal.overlay}>
          <View style={modal.sheet}>
            <Text style={modal.title}>Registrar actividad</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 14 }}>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                {TIPOS_INTERACCION.map((t) => {
                  const ti = TIPO_ICON[t.value]
                  const activo = tipoInteraccion === t.value
                  return (
                    <TouchableOpacity
                      key={t.value}
                      style={[modal.chip, activo && { backgroundColor: ti?.color + '18', borderColor: ti?.color }]}
                      onPress={() => setTipoInteraccion(t.value)}
                    >
                      <Ionicons name={(ti?.icon ?? 'ellipse-outline') as any} size={14} color={activo ? ti?.color : '#aaa'} />
                      <Text style={[modal.chipText, activo && { color: ti?.color, fontWeight: '700' }]}>{t.label}</Text>
                    </TouchableOpacity>
                  )
                })}
              </View>
            </ScrollView>
            <TextInput
              style={modal.textarea}
              value={textoInteraccion}
              onChangeText={setTextoInteraccion}
              placeholder="¿Qué pasó en esta interacción?"
              multiline numberOfLines={4} textAlignVertical="top" autoFocus
            />
            <View style={modal.actions}>
              <TouchableOpacity style={modal.btnCancel} onPress={() => { setModalInteraccion(false); setTextoInteraccion('') }}>
                <Text style={modal.btnCancelText}>Cancelar</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[modal.btnConfirm, guardandoInteraccion && { opacity: 0.6 }]}
                onPress={agregarInteraccion} disabled={guardandoInteraccion}
              >
                {guardandoInteraccion
                  ? <ActivityIndicator color="#fff" size="small" />
                  : <Text style={modal.btnConfirmText}>Guardar</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ── Modal: Agendar cita (paso 1 propiedad, paso 2 fecha) ── */}
      <Modal visible={modalCita} transparent animationType="slide" onRequestClose={() => setModalCita(false)}>
        <View style={modal.overlay}>
          <ScrollView style={modal.sheetScroll} contentContainerStyle={modal.sheetContent} keyboardShouldPersistTaps="handled">
            {pasoCita === 'propiedad' ? (
              <>
                <Text style={modal.title}>¿Qué propiedad va a ver?</Text>
                <TextInput
                  style={modal.input}
                  value={busquedaProp}
                  onChangeText={setBusquedaProp}
                  placeholder="Código, título o dirección (ej. VR-1701)"
                  autoFocus
                />
                {buscandoProps ? (
                  <ActivityIndicator color="#1a6470" style={{ marginVertical: 20 }} />
                ) : propsCita.length === 0 ? (
                  <Text style={[modal.fieldLabel, { marginTop: 14 }]}>
                    No se encontró ninguna propiedad disponible con eso.
                  </Text>
                ) : (
                  <View style={{ marginTop: 6 }}>
                    {propsCita.map(p => (
                      <TouchableOpacity key={p.id} style={styles.propOpcion} onPress={() => elegirPropiedad(p)}>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.propOpcionCodigo} numberOfLines={1}>
                            {p.codigo}{p.nombre_constructora ? ` · ${p.nombre_constructora}` : ''}
                          </Text>
                          <Text style={styles.propOpcionTitulo} numberOfLines={1}>{p.titulo ?? p.direccion ?? ''}</Text>
                          {p.precio != null && (
                            <Text style={styles.propOpcionPrecio}>${p.precio.toLocaleString('es-MX')}</Text>
                          )}
                        </View>
                        <Ionicons name="chevron-forward" size={18} color="#1a6470" />
                      </TouchableOpacity>
                    ))}
                  </View>
                )}
                <View style={modal.actions}>
                  <TouchableOpacity style={modal.btnCancel} onPress={() => setModalCita(false)}>
                    <Text style={modal.btnCancelText}>Cancelar</Text>
                  </TouchableOpacity>
                </View>
              </>
            ) : (
              <>
                <Text style={modal.title}>¿Cuándo?</Text>
                <Text style={[modal.fieldLabel, { marginBottom: 14 }]}>
                  {propElegida?.codigo} · {cliente?.nombre}
                </Text>
                <DateTimePicker label="Fecha y hora *" value={fechaCita} onChange={setFechaCita} />
                <Text style={[modal.fieldLabel, { marginTop: 14 }]}>
                  Al guardar se agenda la cita, te queda un recordatorio una hora antes, se abre
                  WhatsApp con el mensaje listo para mandárnoslo y después el mensaje para pegar
                  en el grupo de citas.
                </Text>
                <View style={modal.actions}>
                  <TouchableOpacity style={modal.btnCancel} onPress={() => setPasoCita('propiedad')}>
                    <Text style={modal.btnCancelText}>Atrás</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[modal.btnConfirm, (guardandoCita || !fechaCita) && { opacity: 0.6 }]}
                    onPress={confirmarCita}
                    disabled={guardandoCita || !fechaCita}
                  >
                    {guardandoCita
                      ? <ActivityIndicator color="#fff" size="small" />
                      : <Text style={modal.btnConfirmText}>Agendar y avisar</Text>}
                  </TouchableOpacity>
                </View>
              </>
            )}
          </ScrollView>
        </View>
      </Modal>

      {/* ── Modal: mover la cita a otra fecha ── */}
      <Modal visible={modalReagendar} transparent animationType="slide" onRequestClose={() => setModalReagendar(false)}>
        <View style={modal.overlay}>
          <ScrollView style={modal.sheetScroll} contentContainerStyle={modal.sheetContent} keyboardShouldPersistTaps="handled">
            <Text style={modal.title}>Mover la cita</Text>
            {citaPendiente?.fecha_cita && (
              <Text style={[modal.fieldLabel, { marginBottom: 14 }]}>
                Estaba para el {fechaCitaLegible(new Date(citaPendiente.fecha_cita))}
                {propDeCita(citaPendiente)?.codigo ? ` · ${propDeCita(citaPendiente)?.codigo}` : ''}
              </Text>
            )}
            <DateTimePicker label="Nueva fecha y hora *" value={fechaReagenda} onChange={setFechaReagenda} />
            <Text style={[modal.fieldLabel, { marginTop: 14 }]}>
              Se mueve la cita, se actualiza tu próximo seguimiento y se abre WhatsApp con el aviso.
            </Text>
            <View style={modal.actions}>
              <TouchableOpacity style={modal.btnCancel} onPress={() => setModalReagendar(false)}>
                <Text style={modal.btnCancelText}>Cancelar</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[modal.btnConfirm, (reagendando || !fechaReagenda) && { opacity: 0.6 }]}
                onPress={confirmarReagenda}
                disabled={reagendando || !fechaReagenda}
              >
                {reagendando
                  ? <ActivityIndicator color="#fff" size="small" />
                  : <Text style={modal.btnConfirmText}>Mover y avisar</Text>}
              </TouchableOpacity>
            </View>
          </ScrollView>
        </View>
      </Modal>

      {/* ── Modal: Agregar recordatorio ────────────────── */}
      {/* ── El mensaje para el grupo de citas ──────────────
          Se monta solo cuando hace falta para que vuelva a leer la ficha cada
          vez: entre una cita y otra el cliente pudo haber cambiado. */}
      {!!grupoCtx && !!cliente && (
        <MensajeGrupoCitas
          visible
          onCerrar={() => { setGrupoCtx(null); setGrupoCitaId(null) }}
          operacion={grupoOperacion}
          onCambiarOperacion={setGrupoOperacion}
          cliente={cliente}
          contexto={grupoCtx}
          onGuardarCliente={async (cambios) => {
            // Lo que se contesto aqui se queda en la ficha. Sin esto, el mismo
            // cliente volveria a pedir las mismas mascotas en cada cita.
            await supabase.from('clientes')
              .update({ ...cambios, updated_at: new Date().toISOString() })
              .eq('id', cliente.id)
            await refetch()
          }}
          onGuardarCoordino={async (nombre) => {
            if (!grupoCitaId) return
            await supabase.from('citas_coordinacion')
              .update({ coordino_nombre: nombre })
              .eq('id', grupoCitaId)
            await refetch()
          }}
        />
      )}

      <Modal visible={modalRecordatorio} transparent animationType="slide">
        <View style={modal.overlay}>
          <ScrollView style={modal.sheetScroll} contentContainerStyle={modal.sheetContent} keyboardShouldPersistTaps="handled">
            <Text style={modal.title}>Nuevo recordatorio</Text>
            <Text style={modal.fieldLabel}>Título *</Text>
            <TextInput style={modal.input} value={tituloRec} onChangeText={setTituloRec} placeholder="Ej: Llamar para confirmar cita" autoFocus />
            <Text style={modal.fieldLabel}>Descripción</Text>
            <TextInput style={[modal.input, { height: 72, textAlignVertical: 'top' }]} value={descRec} onChangeText={setDescRec} placeholder="Detalles adicionales (opcional)" multiline />
            <DateTimePicker label="Fecha y hora *" value={fechaRec} onChange={setFechaRec} />
            <View style={modal.actions}>
              <TouchableOpacity style={modal.btnCancel} onPress={() => { setModalRecordatorio(false); setTituloRec(''); setDescRec(''); setFechaRec(null) }}>
                <Text style={modal.btnCancelText}>Cancelar</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[modal.btnConfirm, guardandoRec && { opacity: 0.6 }]}
                onPress={agregarRecordatorio} disabled={guardandoRec}
              >
                {guardandoRec ? <ActivityIndicator color="#fff" size="small" /> : <Text style={modal.btnConfirmText}>Guardar</Text>}
              </TouchableOpacity>
            </View>
          </ScrollView>
        </View>
      </Modal>

      {/* ── Modal: Seguimiento rápido ─────────────────── */}
      <Modal visible={modalSeguimientoRapido} transparent animationType="slide">
        <View style={modal.overlay}>
          <View style={modal.sheetContent}>
            <Text style={modal.title}>Registrar seguimiento</Text>
            <Text style={[modal.fieldLabel, { marginBottom: 4 }]}>
              Se guarda como seguimiento completado ahora mismo.
            </Text>
            <Text style={modal.fieldLabel}>Descripción (opcional)</Text>
            <TextInput
              style={modal.input}
              value={tituloSeguimiento}
              onChangeText={setTituloSeguimiento}
              placeholder="Ej: Llamé, envié propiedades, visita realizada…"
              autoFocus
            />
            <View style={modal.actions}>
              <TouchableOpacity
                style={modal.btnCancel}
                onPress={() => { setModalSeguimientoRapido(false); setTituloSeguimiento('') }}
              >
                <Text style={modal.btnCancelText}>Cancelar</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[modal.btnConfirm, { backgroundColor: '#16a34a' }, guardandoSeguimiento && { opacity: 0.6 }]}
                onPress={registrarSeguimientoRapido} disabled={guardandoSeguimiento}
              >
                {guardandoSeguimiento
                  ? <ActivityIndicator color="#fff" size="small" />
                  : <Text style={modal.btnConfirmText}>✓ Guardar seguimiento</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
      {/* ── Modal: Enviar al chatbot ─────────────────── */}
      <Modal visible={modalChatbot} transparent animationType="fade" onRequestClose={() => { if (!chatbotEnviando) setModalChatbot(false) }}>
        <TouchableOpacity style={[modal.overlay, { justifyContent: 'center' }]} activeOpacity={1} onPress={() => { if (!chatbotEnviando) setModalChatbot(false) }}>
          <TouchableOpacity activeOpacity={1} style={modal.chatbotBox} onPress={e => e.stopPropagation()}>
            <Ionicons name="chatbubbles-outline" size={28} color="#7c3aed" style={{ marginBottom: 8 }} />
            <Text style={modal.chatbotTitle}>Enviar al chatbot</Text>
            <Text style={modal.chatbotSub}>{cliente?.nombre}</Text>

            {cliente?.tipo_operacion?.toLowerCase() !== 'venta' ? (
              <Text style={modal.chatbotInfo}>
                Solo se pueden enviar al chatbot clientes de venta. Este cliente está marcado como{' '}
                {cliente?.tipo_operacion || 'sin operación'}.
              </Text>
            ) : (
              <>
                <Text style={[modal.chatbotInfo, { textAlign: 'left', marginBottom: 8 }]}>
                  Solo clientes de venta con presupuesto mayor a $1,800,000.
                  Confirma o corrige los datos antes de enviar.
                </Text>

                <Text style={modal.fieldLabel}>Teléfono</Text>
                <TextInput
                  style={modal.input}
                  value={chatbotTelefono}
                  onChangeText={setChatbotTelefono}
                  placeholder="10 dígitos"
                  keyboardType="phone-pad"
                />

                <Text style={modal.fieldLabel}>Presupuesto (MXN)</Text>
                <TextInput
                  style={modal.input}
                  value={chatbotPresupuesto ? Number(chatbotPresupuesto).toLocaleString('es-MX') : ''}
                  onChangeText={(t) => setChatbotPresupuesto(t.replace(/\D/g, ''))}
                  placeholder="Ej. 2500000"
                  keyboardType="number-pad"
                />

                {chatbotError && (
                  <Text style={modal.chatbotError}>{chatbotError}</Text>
                )}

                <TouchableOpacity
                  style={[modal.btnConfirm, { alignSelf: 'stretch', alignItems: 'center', backgroundColor: '#7c3aed', marginTop: 4 }, chatbotEnviando && { opacity: 0.6 }]}
                  onPress={enviarClienteAChatbot}
                  disabled={chatbotEnviando}
                >
                  {chatbotEnviando
                    ? <ActivityIndicator color="#fff" size="small" />
                    : <Text style={modal.btnConfirmText}>Enviar al chatbot</Text>}
                </TouchableOpacity>
              </>
            )}

            <TouchableOpacity
              style={[modal.btnCancel, { alignSelf: 'stretch', alignItems: 'center', marginTop: 8 }]}
              onPress={() => setModalChatbot(false)}
              disabled={chatbotEnviando}
            >
              <Text style={modal.btnCancelText}>Cerrar</Text>
            </TouchableOpacity>
          </TouchableOpacity>
        </TouchableOpacity>
      </Modal>

      {/* Mover esta ficha a la cartera de propietarios. */}
      {moviendo && cliente ? (
        <PropietarioForm
          titulo="Mover a la cartera de propietarios"
          inicial={{ nombre: cliente.nombre ?? '', telefono: cliente.telefono ?? '' }}
          /* El nombre y el teléfono ya están en la ficha: si hay que
             corregirlos, se hace editando al cliente. */
          bloquearPersona
          onCerrar={() => setMoviendo(false)}
          onGuardar={moverAPropietarios}
        />
      ) : null}

      {/* ── Reasignar el cliente a otro asesor ─────────── */}
      <Modal visible={modalReasignar} transparent animationType="fade" onRequestClose={() => setModalReasignar(false)}>
        <View style={edit.fondo}>
          <View style={[edit.tarjeta, { backgroundColor: c.card, maxHeight: '85%' }]}>
            <Text style={[edit.titulo, { color: c.text }]}>Reasignar a otro asesor</Text>
            <ScrollView style={{ maxHeight: 380 }}>
              {usuarios.length === 0 ? (
                <Text style={{ color: c.textMute, fontStyle: 'italic', paddingVertical: 12 }}>
                  No hay asesores para elegir.
                </Text>
              ) : usuarios.map(u => {
                const puesto = asesorSeleccionado === u.id
                return (
                  <TouchableOpacity
                    key={u.id}
                    style={[edit.opcion, { borderColor: puesto ? info.color : c.border, backgroundColor: puesto ? info.color + '1f' : 'transparent' }]}
                    onPress={() => setAsesorSeleccionado(u.id)}
                    activeOpacity={0.7}
                  >
                    <Text style={[edit.opcionTxt, { color: c.text, fontWeight: puesto ? '800' : '600' }]} numberOfLines={1}>
                      {u.nombre ?? 'Sin nombre'}
                    </Text>
                    {puesto ? <Ionicons name="checkmark-circle" size={18} color={info.color} /> : null}
                  </TouchableOpacity>
                )
              })}
            </ScrollView>
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
              <TouchableOpacity
                style={[edit.boton, { backgroundColor: c.border, flex: 1 }]}
                onPress={() => setModalReasignar(false)}
                disabled={guardandoReasignar}
              >
                <Text style={[edit.botonTxt, { color: c.text }]}>Cancelar</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[edit.boton, { backgroundColor: info.color, flex: 1 }]}
                onPress={guardarReasignacion}
                disabled={guardandoReasignar}
              >
                {guardandoReasignar
                  ? <ActivityIndicator color="#fff" />
                  : <Text style={[edit.botonTxt, { color: '#fff' }]}>Reasignar</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ── Cambiar un campo de la ficha ───────────────── */}
      <Modal visible={!!editando} transparent animationType="fade" onRequestClose={() => setEditando(null)}>
        <View style={edit.fondo}>
          <View style={[edit.tarjeta, { backgroundColor: c.card }]}>
            <Text style={[edit.titulo, { color: c.text }]}>
              Cambiar {editando?.label}
            </Text>

            {editando?.tipo === 'opciones' ? (
              /* Las opciones se guardan al tocarlas: pedir después un
                 "Guardar" sería un paso de más para elegir de una lista. */
              <ScrollView style={{ maxHeight: 330 }}>
                {(editando.opciones ?? []).map(o => {
                  const puesta = borrador === o.value
                  return (
                    <TouchableOpacity
                      key={o.value}
                      style={[edit.opcion, { borderColor: puesta ? info.color : c.border, backgroundColor: puesta ? info.color + '1f' : 'transparent' }]}
                      onPress={() => { setBorrador(o.value); guardarCampo(o.value) }}
                      disabled={guardandoCampo}
                      activeOpacity={0.7}
                    >
                      <Text style={[edit.opcionTxt, { color: c.text, fontWeight: puesta ? '800' : '600' }]}>{o.label}</Text>
                      {puesta ? <Ionicons name="checkmark-circle" size={18} color={info.color} /> : null}
                    </TouchableOpacity>
                  )
                })}
                {/* Dejar el campo en blanco es un valor válido: un cliente
                    puede no tener nivel de interés todavía. */}
                <TouchableOpacity
                  style={[edit.opcion, { borderColor: c.border }]}
                  onPress={() => { setBorrador(''); guardarCampo('') }}
                  disabled={guardandoCampo}
                  activeOpacity={0.7}
                >
                  <Text style={[edit.opcionTxt, { color: c.textMute }]}>Dejar sin definir</Text>
                </TouchableOpacity>
              </ScrollView>
            ) : (
              <TextInput
                style={[
                  edit.campo,
                  { color: c.text, borderColor: c.border, backgroundColor: c.bg },
                  editando?.tipo === 'multilinea' && { height: 150, textAlignVertical: 'top' },
                ]}
                value={borrador}
                onChangeText={setBorrador}
                multiline={editando?.tipo === 'multilinea'}
                keyboardType={editando?.tipo === 'telefono' ? 'phone-pad' : editando?.tipo === 'numero' ? 'numeric' : 'default'}
                placeholder="Déjalo en blanco para borrarlo"
                placeholderTextColor={c.textMute}
                autoFocus
              />
            )}

            <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
              <TouchableOpacity
                style={[edit.boton, { backgroundColor: c.border, flex: 1 }]}
                onPress={() => setEditando(null)}
                disabled={guardandoCampo}
              >
                <Text style={[edit.botonTxt, { color: c.text }]}>Cancelar</Text>
              </TouchableOpacity>
              {editando?.tipo !== 'opciones' ? (
                <TouchableOpacity
                  style={[edit.boton, { backgroundColor: info.color, flex: 1 }]}
                  onPress={() => guardarCampo()}
                  disabled={guardandoCampo}
                >
                  {guardandoCampo
                    ? <ActivityIndicator color="#fff" />
                    : <Text style={[edit.botonTxt, { color: '#fff' }]}>Guardar</Text>}
                </TouchableOpacity>
              ) : null}
            </View>
          </View>
        </View>
      </Modal>
    </ScrollView>
  )
}


// ── Main styles ──────────────────────────────────────────
const styles = StyleSheet.create({
  apartadoPendiente: { textAlign: 'center', fontSize: 12.5, fontWeight: '800', color: '#8a5a00', backgroundColor: '#fff7e0', paddingVertical: 6, paddingHorizontal: 10 },
  container: { flex: 1, backgroundColor: '#f0f4f8' },
  content: { paddingBottom: 60 },

  // Hero
  hero: {
    paddingTop: 12,
    paddingHorizontal: 16,
    borderBottomLeftRadius: 20,
    borderBottomRightRadius: 20,
    overflow: 'hidden',
  },
  heroFila: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', minHeight: 30 },
  // Márgenes negativos para salirse del padding del encabezado: la franja
  // tiene que llegar a los dos bordes o deja de leerse como una fila.
  heroEstado: { marginHorizontal: -16, marginTop: 12 },
  roBanner: { backgroundColor: '#1a6470', paddingVertical: 9, paddingHorizontal: 14, alignItems: 'center' },
  roBannerTxt: { color: '#fff', fontWeight: '800', fontSize: 13 },
  // Velo NEGRO y no blanco. Medido sobre el ámbar, el fondo blanco al 20% que
  // traía dejaba el texto en 3.07:1, por debajo del 4.5:1 que WCAG pide a este
  // tamaño. Aclarar el fondo sobre un color ya claro es justo lo contrario de
  // lo que hace falta. Con el negro al 22% mide 6.46:1.
  heroEditBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    backgroundColor: 'rgba(0,0,0,0.22)', borderRadius: 20,
    paddingHorizontal: 12, paddingVertical: 6,
  },
  heroEditText: { color: '#fff', fontSize: 13, fontWeight: '700' },
  // El nombre es lo primero que se lee, así que va a 24. El tamaño ya no está
  // atado al contraste: antes estaba clavado en 20 para que WCAG lo contara
  // como "texto grande" y le pidiera 3:1 en vez de 4.5:1, porque el blanco
  // sobre el ámbar daba 4.34:1. Desde que el encabezado entero se oscurece un
  // 18%, mide 5.98:1 y pasa de sobra a cualquier tamaño.
  heroNombre: {
    fontSize: 24, fontWeight: '800', color: '#fff',
    textAlign: 'center', marginTop: 8,
  },
  // Lleva su propio velo oscuro, igual que el chip del estado. A 11.5 px
  // WCAG pide 4.5:1 y el blanco a pelo sobre el ámbar da 4.34:1 — se queda
  // corto. Con el velo mide 6.46:1.
  heroMeta: {
    flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap',
    justifyContent: 'center', columnGap: 7, rowGap: 2, marginTop: 5,
    alignSelf: 'center', backgroundColor: 'rgba(0,0,0,0.22)',
    borderRadius: 11, paddingHorizontal: 10, paddingVertical: 4,
  },
  heroMetaTxt: { color: '#fff', fontSize: 11.5, fontWeight: '600' },

  // Action buttons
  armarFila: { flexDirection: 'row', gap: 10 },
  armarTarjeta: { flex: 1, borderRadius: 13, padding: 14, gap: 5, minHeight: 104 },
  armarTit: { color: '#fff', fontSize: 15, fontWeight: '800', marginTop: 3 },
  armarSub: { color: 'rgba(255,255,255,0.78)', fontSize: 11.5, lineHeight: 15 },
  // Se dobla en varios renglones. Con los cinco botones en una sola fila, en
  // un celular de 390 px quedaban en "Ll...", "W...", "A...", "A ..." y
  // "Ch...": dos botones distintos —"Agendar cita" y "A propietarios"— se
  // veían igual, y eso no es un detalle estético, es tocar el equivocado.
  actionBar: {
    flexDirection: 'row', flexWrap: 'wrap', gap: 10,
    marginHorizontal: 16, marginTop: 16, marginBottom: 4,
  },
  actionBtn: {
    // `minWidth` 128 es lo que mide el más largo ("A propietarios") sin
    // cortarse; `flexGrow` reparte lo que sobre del renglón.
    flexGrow: 1, flexBasis: 128, minWidth: 128,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: 6, paddingVertical: 14, paddingHorizontal: 10, borderRadius: 16,
    shadowColor: '#000', shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.15, shadowRadius: 6, elevation: 3,
  },
  // 13.5 y no 15, y el texto encoge si hace falta: con los tres botones
  // (Llamar, WhatsApp, Chatbot) el de en medio no cabía y las etiquetas se
  // montaban unas sobre otras en pantallas de móvil.
  actionBtnTxt: { color: '#fff', fontSize: 13.5, fontWeight: '700', flexShrink: 1 },
  citaCard: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    borderLeftWidth: 4, borderRadius: 12, padding: 12,
  },
  citaTitulo: { fontSize: 14, fontWeight: '700', textTransform: 'capitalize' },
  citaSub: { fontSize: 12, marginTop: 2 },
  citaBtn: {
    borderWidth: 1.5, borderColor: '#1a6470', borderRadius: 8,
    paddingHorizontal: 12, paddingVertical: 6,
  },
  citaBtnTxt: { color: '#1a6470', fontWeight: '800', fontSize: 12 },
  grupoBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    borderRadius: 12, paddingVertical: 12, marginTop: 9,
  },
  grupoBtnTxt: { color: '#fff', fontSize: 14, fontWeight: '800' },
  propOpcion: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    borderWidth: 1, borderColor: '#e2e8f0', borderRadius: 10,
    paddingHorizontal: 12, paddingVertical: 10, marginBottom: 8,
  },
  propOpcionCodigo: { fontSize: 13, fontWeight: '800', color: '#1a6470' },
  propOpcionTitulo: { fontSize: 12, color: '#64748b', marginTop: 1 },
  propOpcionPrecio: { fontSize: 12, fontWeight: '700', color: '#2e7d32', marginTop: 2 },

  // Sections
  section: { marginHorizontal: 16, marginTop: 24 },
  addBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    borderWidth: 1.5, borderRadius: 20, paddingHorizontal: 10, paddingVertical: 5,
  },
  addBtnText: { fontSize: 12, fontWeight: '700' },

  // Info card
  infoCard: {
    backgroundColor: '#fff', borderRadius: 16, paddingHorizontal: 14,
    shadowColor: '#1a2e30', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.07, shadowRadius: 8, elevation: 2,
  },
  notasCard: {
    backgroundColor: '#fff', borderRadius: 14, padding: 14, marginTop: 10,
    borderLeftWidth: 3,
    shadowColor: '#1a2e30', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.06, shadowRadius: 6, elevation: 2,
  },
  notasHeader: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 },
  notasLabel: { fontSize: 12, fontWeight: '700' },
  notasText: { fontSize: 13, color: '#4a5568', lineHeight: 20, fontStyle: 'italic' },

  // Pipeline
  pipelineRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 4, paddingHorizontal: 2 },
  pipelineChip: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    borderWidth: 1.5, borderColor: '#ddd', borderRadius: 20,
    paddingHorizontal: 10, paddingVertical: 7, backgroundColor: '#fff',
  },
  pipelineNumCircle: {
    width: 18, height: 18, borderRadius: 9,
    backgroundColor: '#f0f3f5', alignItems: 'center', justifyContent: 'center',
  },
  pipelineNum: { fontSize: 10, fontWeight: '800', color: '#bbb' },
  pipelineLabel: { fontSize: 11, fontWeight: '600', color: '#bbb' },
  pipelineConnector: { width: 14, height: 2, backgroundColor: '#ddd', marginHorizontal: 2 },

  // WA messages
  waCard: {
    backgroundColor: '#fff', borderRadius: 16, paddingHorizontal: 14,
    shadowColor: '#1a2e30', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.07, shadowRadius: 8, elevation: 2,
  },
  waRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 13, gap: 12 },
  waRowBorder: { borderBottomWidth: 1, borderBottomColor: '#f0f3f5' },
  waIconWrap: { width: 34, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  waLabel: { flex: 1, fontSize: 13, color: '#1a1a2e', fontWeight: '500' },

  // Recordatorios
  gestionCard: { borderRadius: 14, overflow: 'hidden', paddingHorizontal: 14 },
  gestionFila: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 13 },
  gestionLbl: { fontSize: 10, fontWeight: '800', letterSpacing: 0.6, marginBottom: 2 },
  gestionVal: { fontSize: 14.5, fontWeight: '700' },
  gestionBtn: { borderRadius: 10, paddingHorizontal: 13, paddingVertical: 8 },
  // Blanco sobre el color del estado: el peor de los once (ámbar #a07020) da
  // 4.34:1 y a 13 px pide 4.5:1, así que el botón va en negrita y a 13.5.
  gestionBtnTxt: { color: '#fff', fontSize: 13.5, fontWeight: '800' },
  gestionNotas: {
    borderWidth: 1, borderRadius: 10, paddingHorizontal: 11, paddingVertical: 9,
    fontSize: 13.5, minHeight: 66, textAlignVertical: 'top', marginBottom: 12,
  },
  gestionRuta: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    borderTopWidth: 1, paddingVertical: 13, marginHorizontal: -14, paddingHorizontal: 14,
  },
  gestionRutaTxt: { flex: 1, fontSize: 14, fontWeight: '700' },

  plegableCab: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 },
  plegableToque: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 7, paddingVertical: 4 },
  plegableCuenta: { minWidth: 21, paddingHorizontal: 6, paddingVertical: 1, borderRadius: 999, alignItems: 'center' },
  plegableCuentaTxt: { fontSize: 11.5, fontWeight: '800' },
  // Una tarjeta para TODOS los pendientes, con separadores: antes cada uno
  // era su propia tarjeta con margen, y el aire entre ellas pesaba mas que el
  // contenido.
  recLista: { borderRadius: 14, overflow: 'hidden' },
  recFila: {
    flexDirection: 'row', alignItems: 'center', gap: 9,
    paddingVertical: 10, paddingHorizontal: 12, borderLeftWidth: 4,
  },
  recFilaTit: { fontSize: 14, fontWeight: '700' },
  recFilaSub: { fontSize: 11.5, marginTop: 1 },
  recMini: {
    borderRadius: 7, paddingHorizontal: 8, paddingVertical: 5,
    backgroundColor: 'rgba(127,127,127,0.16)',
  },
  // Gris medio: se lee igual sobre la tarjeta clara y sobre la oscura.
  recMiniTxt: { fontSize: 10.5, fontWeight: '800', color: '#7a8a8d' },

  recCard: {
    flexDirection: 'row', alignItems: 'flex-start',
    backgroundColor: '#fff', borderRadius: 14, padding: 14,
    marginBottom: 8, gap: 12, borderLeftWidth: 4,
    shadowColor: '#1a2e30', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 5, elevation: 1,
  },
  recIconWrap: { width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  recTituloRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 2 },
  recTitulo: { fontSize: 14, fontWeight: '700', color: '#1a1a2e' },
  recTituloVencido: { color: '#c0392b' },
  recFecha: { fontSize: 12, color: '#9eafb2' },
  recDesc: { fontSize: 12, color: '#666', marginTop: 3 },
  recVencidoPill: { backgroundColor: '#fde8e8', borderRadius: 10, paddingHorizontal: 7, paddingVertical: 2 },
  recVencidoTxt: { fontSize: 10, color: '#e53935', fontWeight: '700' },
  recActions:    { flexDirection: 'column', alignItems: 'flex-end', gap: 4, flexShrink: 0 },
  recAplazarBtn: { backgroundColor: '#fff3cd', borderRadius: 6, paddingHorizontal: 7, paddingVertical: 3, borderWidth: 1, borderColor: '#ffc107' },
  recAplazarTxt: { fontSize: 10, fontWeight: '700', color: '#856404' },
  recMananaBtn:  { backgroundColor: '#e8f4f5', borderRadius: 6, paddingHorizontal: 7, paddingVertical: 3, borderWidth: 1, borderColor: '#1a6470' },
  recMananaTxt:  { fontSize: 10, fontWeight: '700', color: '#1a6470' },
  recDoneBtn:    { padding: 4, flexShrink: 0 },
  recCompletadosLabel: { fontSize: 12, color: '#bbb', marginTop: 4, textAlign: 'center' },

  // Timeline
  timelineRow: { flexDirection: 'row', gap: 12, marginBottom: 4 },
  timelineLeft: { alignItems: 'center', width: 34 },
  timelineDot: {
    width: 34, height: 34, borderRadius: 17,
    alignItems: 'center', justifyContent: 'center',
    borderWidth: 1.5, flexShrink: 0,
  },
  timelineLine: { width: 1.5, flex: 1, backgroundColor: '#e0e8ea', marginTop: 4, marginBottom: 4 },
  timelineBody: {
    flex: 1, backgroundColor: '#fff', borderRadius: 14, padding: 12, marginBottom: 8,
    shadowColor: '#1a2e30', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.04, shadowRadius: 4, elevation: 1,
  },
  timelineMeta: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 },
  tipoPill: { borderRadius: 10, paddingHorizontal: 8, paddingVertical: 3 },
  tipoPillTxt: { fontSize: 10, fontWeight: '700' },
  timelineDesc: { fontSize: 13, color: '#2d3748', lineHeight: 19 },
  timelineFecha: { fontSize: 11, color: '#9eafb2' },

  // El color lo pone el componente con c.textSub. Estaba fijo en #c0cdd0,
  // que sobre el fondo claro mide 1.7:1 — prácticamente invisible, y ahora
  // que los pendientes están arriba se nota todo el tiempo.
  emptyText: { fontSize: 13, marginBottom: 8 },

  btnEliminar: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    marginHorizontal: 16, marginTop: 32,
    borderWidth: 1, borderColor: '#fbc9c9', borderRadius: 14, paddingVertical: 14,
    backgroundColor: '#fff8f8',
  },
  btnEliminarText: { color: '#c0392b', fontWeight: '600', fontSize: 14 },
  btnDonar: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    marginHorizontal: 16, marginTop: 20,
    borderWidth: 1, borderColor: '#b6e3d3', borderRadius: 14, paddingVertical: 14,
    backgroundColor: '#eefaf5',
  },
  btnDonarText: { color: '#0f6b52', fontWeight: '700', fontSize: 14 },
  donarNota: { color: '#4b7a6b', fontSize: 12, textAlign: 'center', marginHorizontal: 28, marginTop: 6, lineHeight: 16 },
})

// ── Modal styles ─────────────────────────────────────────
const modal = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#fff', borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 24, paddingBottom: 40 },
  sheetScroll: { backgroundColor: '#fff', borderTopLeftRadius: 24, borderTopRightRadius: 24, maxHeight: '90%' },
  sheetContent: { padding: 24, paddingBottom: 40 },
  title: { fontSize: 18, fontWeight: '800', color: '#1a1a2e', marginBottom: 18 },
  fieldLabel: { fontSize: 13, fontWeight: '600', color: '#6b8082', marginBottom: 6 },
  input: {
    backgroundColor: '#f5f7f8', borderRadius: 12, borderWidth: 1, borderColor: '#e0e8ea',
    paddingHorizontal: 14, paddingVertical: 12, fontSize: 14, color: '#1a1a2e', marginBottom: 14,
  },
  textarea: {
    backgroundColor: '#f5f7f8', borderRadius: 12, borderWidth: 1, borderColor: '#e0e8ea',
    paddingHorizontal: 14, paddingVertical: 12, fontSize: 14, color: '#1a1a2e', height: 100, marginBottom: 14,
  },
  chip: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    borderWidth: 1, borderColor: '#e0e8ea', borderRadius: 20,
    paddingHorizontal: 14, paddingVertical: 8, backgroundColor: '#fafbfc',
  },
  chipText: { fontSize: 13, color: '#6b8082' },
  actions: { flexDirection: 'row', gap: 10, marginTop: 10, justifyContent: 'flex-end' },
  btnCancel: { paddingHorizontal: 18, paddingVertical: 11, borderRadius: 10, backgroundColor: '#f0f3f5' },
  btnCancelText: { color: '#555', fontWeight: '600', fontSize: 14 },
  btnConfirm: { paddingHorizontal: 22, paddingVertical: 11, borderRadius: 10, backgroundColor: '#1a6470' },
  btnConfirmText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  chatbotBox: {
    backgroundColor: '#fff', borderRadius: 20, padding: 24, marginHorizontal: 24,
    alignItems: 'center', shadowColor: '#000', shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15, shadowRadius: 12, elevation: 8,
  },
  chatbotTitle: { fontSize: 18, fontWeight: '800', color: '#1a1a2e', marginBottom: 4 },
  chatbotSub: { fontSize: 14, color: '#6b8082', marginBottom: 12 },
  chatbotInfo: { fontSize: 13, color: '#6b8082', textAlign: 'center', marginBottom: 4, lineHeight: 19 },
  chatbotError: { color: '#c0392b', fontSize: 13, fontWeight: '600', marginBottom: 8, textAlign: 'center' },
})

const edit = StyleSheet.create({
  fondo: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'center', padding: 22 },
  tarjeta: { width: '100%', maxWidth: 430, borderRadius: 18, padding: 20, alignSelf: 'center' },
  titulo: { fontSize: 16, fontWeight: '800', marginBottom: 12 },
  campo: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 13, paddingVertical: 11, fontSize: 15 },
  opcion: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderWidth: 1.5, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, marginBottom: 8 },
  opcionTxt: { fontSize: 14.5 },
  boton: { borderRadius: 12, paddingVertical: 13, alignItems: 'center' },
  botonTxt: { fontSize: 15, fontWeight: '800' },
})

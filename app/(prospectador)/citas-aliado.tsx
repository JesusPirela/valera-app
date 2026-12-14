// "Mis citas" para una inmobiliaria aliada — agenda APARTE de la de nuestros
// asesores (citas_coordinacion es el pool de leads NUESTROS que un
// admin/gerente reparte; mezclar ahí a un aliado sería dejarlo tocar
// información interna). Aquí cada aliado agenda y da seguimiento a SUS
// propios clientes, con el mismo vocabulario de estados y las mismas tres
// vistas (Lista/Tablero/Tabla) que ya usan nuestros asesores en
// (prospectador)/asesor-citas.tsx — se reimportan tal cual (son constantes
// exportadas, sin lógica de servidor detrás) para que se vea igual.
//
// Vive DENTRO de (prospectador) (igual que nueva-propiedad-aliado.tsx y
// mi-agencia-aliado.tsx) para conservar el header/tab bar real — es el
// mismo archivo que (aliado)/mis-citas.tsx, solo que importa asesor-citas
// del mismo directorio en vez de cruzar de grupo.
import { useState, useCallback, useMemo, createElement } from 'react'
import {
  View, Text, StyleSheet, TouchableOpacity, ScrollView, Modal, TextInput,
  ActivityIndicator, Platform, Linking, Alert, useWindowDimensions,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useFocusEffect } from 'expo-router'
import { supabase } from '../../lib/supabase'
import { useColors, useTheme } from '../../lib/ThemeContext'
import { ESTADOS, ORDEN } from './asesor-citas'
import SelectorFechaHora from '../../components/SelectorFechaHora'
import { abrirChatWhatsApp } from '../../lib/whatsapp'

type Estado = typeof ORDEN[number]

const COL_W = 250
const TABLE_COLS = [
  { id: 'cliente', label: 'Cliente', w: 180 },
  { id: 'tel', label: 'Teléfono', w: 130 },
  { id: 'prop', label: 'Propiedad', w: 220 },
  { id: 'fecha', label: 'Fecha', w: 175 },
  { id: 'estado', label: 'Estado', w: 230 },
]

type Cita = {
  id: string; cliente_id: string; estado: string; fecha_cita: string | null
  notas: string | null; retro: string | null; propiedad_externa: string | null; responsable_id: string
  updated_at: string
  clientes: { nombre: string; telefono: string | null; zona_busqueda: string | null } | null
  propiedad: { titulo: string } | null
}
type ClienteOpcion = { id: string; nombre: string | null }
type PropiedadOpcion = { id: string; codigo: string | null; titulo: string | null }
type Miembro = { id: string; nombre: string | null; role: string }

function colDe(e: string): Estado { return (ESTADOS as any)[e] ? (e as Estado) : 'coordinada' }

const DIAS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb']
// El tooltip del calendario es un <div> de HTML puro (fuera del árbol de
// React Native Web), así que sin esto heredaba la fuente serif por defecto
// del navegador en vez de la del resto de la app.
const FONT_STACK = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif"
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
function fmtFecha(iso: string | null): string {
  if (!iso) return 'Sin fecha'
  const d = new Date(iso); if (isNaN(d.getTime())) return 'Sin fecha'
  const h = d.getHours(); const ampm = h < 12 ? 'am' : 'pm'; const h12 = h % 12 || 12
  return `${DIAS[d.getDay()]} ${d.getDate()} ${MESES[d.getMonth()]} · ${h12}:${String(d.getMinutes()).padStart(2, '0')} ${ampm}`
}
function iniciales(n: string | null | undefined): string {
  const p = (n ?? '').trim().split(/\s+/).filter(Boolean)
  return ((p[0]?.[0] ?? '') + (p[1]?.[0] ?? '')).toUpperCase() || '?'
}
function limpiarTel(t: string | null | undefined): string { return (t ?? '').replace(/[^\d+]/g, '') }

// El saludo de WhatsApp cambia según en qué va la cita — mismo criterio que
// usa (prospectador)/detalle-cliente.tsx con sus "Mensajes rápidos" (uno por
// escenario), solo que aquí se elige solo, con el estado actual de la cita.
function mensajeWhatsappCita(estado: string, nombreCliente: string, prop: string | null): string {
  const nombre = nombreCliente || 'qué tal'
  const propTxt = prop ? ` de *${prop}*` : ''
  switch (colDe(estado)) {
    case 'realizada':
      return `Hola ${nombre}, gracias por tomarse el tiempo de ver la propiedad${propTxt}. ¿Qué le pareció? Quedo a sus órdenes para cualquier duda.`
    case 'buscando_opciones':
      return `Hola ${nombre}, voy a buscarle más opciones que se ajusten a lo que busca. En cuanto tenga algo se lo comparto.`
    case 'seguimiento_cierre_alto':
      return `Hola ${nombre}, sé que le interesó${propTxt}. ¿Platicamos para avanzar con la compra?`
    case 'seguimiento_cierre_bajo':
      return `Hola ${nombre}, quería saber si sigue interesado${propTxt} o prefiere que le muestre otras opciones.`
    case 'falta_perfilamiento':
      return `Hola ${nombre}, para avanzar necesitamos terminar de revisar su presupuesto/crédito. ¿Tiene unos minutos para platicarlo?`
    case 'compra_futuro':
      return `Hola ${nombre}, quedamos en retomar la búsqueda más adelante. Le aviso en cuanto tenga novedades.`
    case 'aparto':
      return `Hola ${nombre}, ¡felicidades por apartar${propTxt}! Seguimos en contacto para los siguientes pasos.`
    case 'reagendada':
      return `Hola ${nombre}, confirmo que reagendamos la cita${propTxt}. ¿Me confirma el nuevo día y hora?`
    case 'cancelada':
      return `Hola ${nombre}, entiendo que no podremos concretar la cita${propTxt}. Quedo a sus órdenes si surge algo más.`
    default:
      return `Hola ${nombre}, le escribo para confirmar nuestra cita${propTxt}${prop ? '' : ' pendiente'}. ¿Seguimos como quedamos?`
  }
}

const SELECT_CITA = `id, cliente_id, estado, fecha_cita, notas, retro, propiedad_externa, responsable_id, updated_at,
  clientes ( nombre, telefono, zona_busqueda ), propiedad:propiedades ( titulo )`

function claveDia(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
function soloHora(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso); if (isNaN(d.getTime())) return ''
  const h = d.getHours(); const ampm = h < 12 ? 'am' : 'pm'
  return `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${ampm}`
}

export default function CitasAliado() {
  const c = useColors()
  const { darkMode } = useTheme()
  const { width } = useWindowDimensions()
  const [miId, setMiId] = useState<string | null>(null)
  const [citas, setCitas] = useState<Cita[]>([])
  const [loading, setLoading] = useState(true)
  const [vista, setVista] = useState<'lista' | 'tablero' | 'tabla' | 'calendario'>('lista')
  const [busca, setBusca] = useState('')
  const [detalle, setDetalle] = useState<Cita | null>(null)
  const [dragCita, setDragCita] = useState<Cita | null>(null)
  const [dragOver, setDragOver] = useState<Estado | null>(null)

  const [esTitular, setEsTitular] = useState(false)
  const [equipo, setEquipo] = useState<Miembro[]>([])
  const [viendo, setViendo] = useState<{ id: string; nombre: string } | null>(null)
  const [modalEquipo, setModalEquipo] = useState(false)

  const [modalNueva, setModalNueva] = useState(false)
  const [misClientes, setMisClientes] = useState<ClienteOpcion[]>([])
  const [clienteElegido, setClienteElegido] = useState<ClienteOpcion | null>(null)
  const [modalCliente, setModalCliente] = useState(false)
  const [buscaCliente, setBuscaCliente] = useState('')
  const [propQuery, setPropQuery] = useState('')
  const [propElegida, setPropElegida] = useState<PropiedadOpcion | null>(null)
  const [propSugerencias, setPropSugerencias] = useState<PropiedadOpcion[]>([])
  const [buscandoProp, setBuscandoProp] = useState(false)
  const [fechaCita, setFechaCita] = useState<Date | null>(null)
  const [notasNueva, setNotasNueva] = useState('')
  const [guardando, setGuardando] = useState(false)

  function alerta(msg: string) {
    if (Platform.OS === 'web') window.alert(msg)
    else Alert.alert('Aviso', msg)
  }

  const cargarCitas = useCallback(async (responsableId: string) => {
    const { data } = await supabase.from('citas_aliado').select(SELECT_CITA)
      .eq('responsable_id', responsableId).order('fecha_cita', { ascending: false, nullsFirst: false })
    setCitas((data ?? []) as unknown as Cita[])
  }, [])

  const cargar = useCallback(async () => {
    const { data: { session } } = await supabase.auth.getSession()
    if (!session) { setLoading(false); return }
    setMiId(session.user.id)
    const { data: perfil } = await supabase.from('profiles').select('role').eq('id', session.user.id).single()
    const titular = perfil?.role === 'aliado_admin'
    setEsTitular(titular)
    if (titular) {
      const { data: eq } = await supabase.rpc('mi_equipo_aliado')
      setEquipo((eq?.equipo ?? []) as Miembro[])
    }
    await cargarCitas(viendo?.id ?? session.user.id)
    setLoading(false)
  }, [cargarCitas, viendo])

  useFocusEffect(useCallback(() => { cargar() }, [cargar]))

  function verAgente(m: Miembro) {
    setModalEquipo(false)
    setViendo({ id: m.id, nombre: m.nombre ?? 'este usuario' })
    setLoading(true)
    cargarCitas(m.id).finally(() => setLoading(false))
  }
  function volverAMiAgenda() {
    if (!miId) return
    setViendo(null)
    setLoading(true)
    cargarCitas(miId).finally(() => setLoading(false))
  }
  const soloLectura = !!viendo

  const visibles = useMemo(() => {
    const q = busca.trim().toLowerCase()
    if (!q) return citas
    return citas.filter(ci => `${ci.clientes?.nombre ?? ''} ${ci.propiedad?.titulo ?? ''} ${ci.propiedad_externa ?? ''}`.toLowerCase().includes(q))
  }, [citas, busca])

  const clientesFiltrados = useMemo(() => {
    const q = buscaCliente.trim().toLowerCase()
    if (!q) return misClientes
    return misClientes.filter(cl2 => (cl2.nombre ?? '').toLowerCase().includes(q))
  }, [misClientes, buscaCliente])

  const porEstado = useMemo(() => {
    const m = Object.fromEntries(ORDEN.map(e => [e, [] as Cita[]])) as Record<Estado, Cita[]>
    for (const ci of visibles) m[colDe(ci.estado)].push(ci)
    return m
  }, [visibles])

  // Citas CON fecha, agrupadas por día — lo que pinta el calendario.
  const citasPorDia = useMemo(() => {
    const m: Record<string, Cita[]> = {}
    for (const ci of visibles) {
      if (!ci.fecha_cita) continue
      const d = new Date(ci.fecha_cita)
      if (isNaN(d.getTime())) continue
      const k = claveDia(d)
      ;(m[k] ??= []).push(ci)
    }
    for (const k in m) m[k].sort((a, b) => (a.fecha_cita ?? '').localeCompare(b.fecha_cita ?? ''))
    return m
  }, [visibles])

  async function mover(ci: Cita, e: Estado) {
    if (soloLectura) return
    setCitas(prev => prev.map(x => x.id === ci.id ? { ...x, estado: e } : x))
    setDetalle(d => d && d.id === ci.id ? { ...d, estado: e } : d)
    await supabase.from('citas_aliado').update({ estado: e }).eq('id', ci.id)
  }
  async function guardarRetro(ci: Cita, texto: string) {
    const valor = texto.trim() || null
    setCitas(prev => prev.map(x => x.id === ci.id ? { ...x, retro: valor } : x))
    setDetalle(d => d && d.id === ci.id ? { ...d, retro: valor } : d)
    const { error } = await supabase.from('citas_aliado').update({ retro: valor }).eq('id', ci.id)
    if (error) alerta('Error al guardar la retro: ' + error.message)
  }
  const propNombre = (ci: Cita) => ci.propiedad?.titulo || ci.propiedad_externa || null

  async function abrirNueva() {
    if (!miId) return
    const { data } = await supabase.from('clientes').select('id, nombre').eq('responsable_id', miId).order('nombre')
    setMisClientes((data ?? []) as ClienteOpcion[])
    setClienteElegido(null)
    setBuscaCliente('')
    setModalCliente(false)
    setPropQuery(''); setPropElegida(null); setPropSugerencias([])
    setFechaCita(null); setNotasNueva('')
    setModalNueva(true)
  }

  // Busca en el MISMO catálogo compartido que ya ve en "Propiedades" — por
  // código o por título, así no hace falta acordarse del nombre exacto.
  async function buscarPropiedades(q: string) {
    setPropQuery(q)
    setPropElegida(null)
    if (q.trim().length < 2) { setPropSugerencias([]); return }
    setBuscandoProp(true)
    const { data } = await supabase.from('propiedades')
      .select('id, codigo, titulo')
      .eq('es_inventario', false)
      .or(`titulo.ilike.%${q.trim()}%,codigo.ilike.%${q.trim()}%`)
      .limit(8)
    setPropSugerencias((data ?? []) as PropiedadOpcion[])
    setBuscandoProp(false)
  }

  function elegirPropiedad(p: PropiedadOpcion) {
    setPropElegida(p)
    setPropQuery(`${p.codigo ?? ''} — ${p.titulo ?? ''}`.trim())
    setPropSugerencias([])
  }

  async function guardarNueva() {
    if (!clienteElegido || !miId) { alerta('Elige a qué cliente es la cita.'); return }
    setGuardando(true)
    try {
      // Si escribió algo pero nunca tocó una sugerencia, se guarda como texto
      // libre (una propiedad que todavía no está en nuestro catálogo).
      const quedoLibre = !propElegida && propQuery.trim()
      const { error } = await supabase.from('citas_aliado').insert({
        cliente_id: clienteElegido.id,
        propiedad_id: propElegida?.id ?? null,
        propiedad_externa: quedoLibre ? propQuery.trim() : null,
        fecha_cita: fechaCita ? fechaCita.toISOString() : null,
        notas: notasNueva.trim() || null,
        responsable_id: miId,
        estado: 'coordinada',
      })
      if (error) throw error
      setModalNueva(false)
      cargar()
    } catch (e: any) {
      alerta('Error: ' + (e?.message ?? 'No se pudo guardar.'))
    } finally {
      setGuardando(false)
    }
  }

  function TarjetaLista({ ci }: { ci: Cita }) {
    const est = ESTADOS[colDe(ci.estado)]
    return (
      <TouchableOpacity style={[cl.card, { backgroundColor: c.card, borderColor: c.border }]} activeOpacity={0.8} onPress={() => setDetalle(ci)}>
        <View style={[cl.cardBar, { backgroundColor: est.color }]} />
        <View style={cl.cardBody}>
          <View style={cl.cardHead}>
            <View style={[cl.avatar, { backgroundColor: est.color + '22' }]}><Text style={[cl.avatarTxt, { color: est.color }]}>{iniciales(ci.clientes?.nombre)}</Text></View>
            <View style={cl.cardHeadInfo}>
              <Text style={[cl.cardNombre, { color: c.text }]} numberOfLines={1}>{ci.clientes?.nombre || 'Cliente'}</Text>
              {propNombre(ci) ? <Text style={[cl.linea, { color: c.textSub }]} numberOfLines={1}>🏠 {propNombre(ci)}</Text> : null}
            </View>
            <View style={[cl.estadoBadge, { backgroundColor: est.color + '22' }]}>
              <View style={[cl.estadoDot, { backgroundColor: est.color }]} />
              <Text style={[cl.estadoTxt, { color: est.color }]} numberOfLines={1}>{est.label}</Text>
            </View>
          </View>
          <Text style={[cl.linea, { color: c.textSub }]} numberOfLines={1}>📅 {fmtFecha(ci.fecha_cita)}</Text>
          {ci.notas ? <Text style={[cl.linea, { color: c.textMute }]} numberOfLines={2}>📝 {ci.notas}</Text> : null}
        </View>
      </TouchableOpacity>
    )
  }

  function TarjetaTablero({ ci }: { ci: Cita }) {
    const est = ESTADOS[colDe(ci.estado)]
    const tel = limpiarTel(ci.clientes?.telefono)
    const card = (
      <TouchableOpacity style={[kc.card, { backgroundColor: c.card, borderColor: c.border }]} activeOpacity={0.85} onPress={() => setDetalle(ci)}>
        <View style={[kc.colorBar, { backgroundColor: est.color }]} />
        <View style={kc.body}>
          <View style={kc.headRow}>
            <View style={[kc.avatar, { backgroundColor: est.color + '22' }]}><Text style={[kc.avatarTxt, { color: est.color }]}>{iniciales(ci.clientes?.nombre)}</Text></View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={[kc.nombre, { color: c.text }]} numberOfLines={1}>{ci.clientes?.nombre || 'Cliente'}</Text>
              {tel ? <Text style={[kc.tel, { color: c.textMute }]}>{tel}</Text> : null}
            </View>
          </View>
          {ci.fecha_cita ? <View style={[kc.fechaRow, { backgroundColor: est.color + '1a' }]}><Ionicons name="calendar-outline" size={11} color={est.color} /><Text style={[kc.fechaTxt, { color: est.color }]}>{fmtFecha(ci.fecha_cita)}</Text></View> : null}
          {propNombre(ci) ? <View style={kc.proyectoRow}><Ionicons name="business-outline" size={10} color="#0d9488" /><Text style={kc.proyectoTxt} numberOfLines={1}>{propNombre(ci)}</Text></View> : null}
          {ci.notas ? <Text style={[kc.notas, { color: c.textMute }]} numberOfLines={2}>{ci.notas}</Text> : null}
        </View>
      </TouchableOpacity>
    )
    if (Platform.OS === 'web' && !soloLectura) {
      return createElement('div', {
        draggable: true,
        onDragStart: () => setDragCita(ci),
        onDragEnd: () => { setDragCita(null); setDragOver(null) },
        style: { cursor: 'grab', opacity: dragCita?.id === ci.id ? 0.45 : 1 },
      }, card)
    }
    return card
  }

  if (loading) {
    return <View style={st.vacioCentro}><ActivityIndicator size="large" color={c.text} /></View>
  }

  return (
    <View style={[st.page, { backgroundColor: c.bg }]}>
      <View style={st.top}>
        <View style={{ flex: 1 }}>
          <Text style={[st.h1, { color: c.text }]}>{viendo ? `Citas de ${viendo.nombre}` : 'Mis citas'}</Text>
          <Text style={[st.sub, { color: c.textMute }]}>{citas.length} cita{citas.length !== 1 ? 's' : ''}</Text>
        </View>
        {!soloLectura && (
          <TouchableOpacity style={st.btnAgregar} onPress={abrirNueva}>
            <Ionicons name="add" size={18} color="#fff" />
            <Text style={st.btnAgregarTxt}>Agendar</Text>
          </TouchableOpacity>
        )}
      </View>

      {soloLectura ? (
        <View style={st.roBanner}>
          <Text style={st.roBannerTxt} numberOfLines={1}>👁 Viendo las citas de {viendo!.nombre} — solo lectura</Text>
          <TouchableOpacity onPress={volverAMiAgenda}><Text style={st.roBannerLink}>Volver a las mías</Text></TouchableOpacity>
        </View>
      ) : esTitular && (
        <TouchableOpacity style={[st.btnEquipo, { borderColor: c.border }]} onPress={() => setModalEquipo(true)}>
          <Ionicons name="people-outline" size={15} color="#5e35b1" />
          <Text style={st.btnEquipoTxt}>Ver citas de mi equipo</Text>
        </TouchableOpacity>
      )}

      <View style={st.toggleRow}>
        {(['lista', 'tablero', 'tabla', 'calendario'] as const).map(v => (
          <TouchableOpacity key={v} onPress={() => setVista(v)} style={[st.toggleBtn, { borderColor: c.border }, vista === v && st.toggleOn]}>
            <Text style={[st.toggleTxt, { color: vista === v ? '#fff' : c.textSub }]}>{v === 'lista' ? '☰ Lista' : v === 'tablero' ? '▦ Tablero' : v === 'tabla' ? '▤ Tabla' : '📅 Calendario'}</Text>
          </TouchableOpacity>
        ))}
        <TextInput style={[st.busca, { color: c.text, borderColor: c.border, backgroundColor: c.card }]} value={busca} onChangeText={setBusca} placeholder="Buscar…" placeholderTextColor={c.placeholder} />
      </View>

      {citas.length === 0 ? (
        <View style={st.vacio}>
          <Text style={{ fontSize: 46 }}>📭</Text>
          <Text style={[st.vacioTxt, { color: c.textMute }]}>
            {soloLectura ? 'Esta persona todavía no tiene citas agendadas.' : 'Aquí llevas tus citas con clientes. Toca "Agendar" para crear la primera.'}
          </Text>
        </View>
      ) : vista === 'lista' ? (
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 12, paddingBottom: 48 }} showsVerticalScrollIndicator={false}>
          {visibles.map(ci => <TarjetaLista key={ci.id} ci={ci} />)}
          {visibles.length === 0 && <Text style={{ color: c.textMute, textAlign: 'center', marginTop: 20 }}>Sin resultados.</Text>}
        </ScrollView>
      ) : vista === 'tablero' ? (
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 10 }} showsVerticalScrollIndicator={false}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10 }}>
            {ORDEN.map(e => {
              const colW = Math.min(COL_W, width - 40)
              const resaltar = dragOver === e && dragCita && colDe(dragCita.estado) !== e
              const inner = (
                <View style={[tb.col, { width: colW, backgroundColor: darkMode ? '#0f1d2e' : '#eef2f6' }, resaltar && { borderWidth: 2, borderColor: ESTADOS[e].color }]}>
                  <View style={[tb.colHead, { backgroundColor: ESTADOS[e].color + (darkMode ? '2e' : '22'), borderColor: ESTADOS[e].color }]}>
                    <Text style={[tb.colHeadTxt, { color: ESTADOS[e].color }]}>{ESTADOS[e].emoji} {ESTADOS[e].label}</Text>
                    <View style={[tb.colCount, { backgroundColor: ESTADOS[e].color }]}><Text style={tb.colCountTxt}>{porEstado[e].length}</Text></View>
                  </View>
                  <View style={{ paddingBottom: 12 }}>
                    {porEstado[e].map(ci => <TarjetaTablero key={ci.id} ci={ci} />)}
                    {porEstado[e].length === 0 && <Text style={[tb.colVacio, { color: c.textMute }]}>{Platform.OS === 'web' && !soloLectura ? 'Suelta aquí' : '—'}</Text>}
                  </View>
                </View>
              )
              if (Platform.OS !== 'web' || soloLectura) return <View key={e}>{inner}</View>
              return createElement('div', {
                key: e,
                onDragEnter: (ev: any) => { ev.preventDefault(); setDragOver(e) },
                onDragOver: (ev: any) => ev.preventDefault(),
                onDrop: (ev: any) => { ev.preventDefault(); if (dragCita && colDe(dragCita.estado) !== e) mover(dragCita, e); setDragCita(null); setDragOver(null) },
                style: { flexShrink: 0 },
              }, inner)
            })}
          </ScrollView>
        </ScrollView>
      ) : vista === 'calendario' ? (
        <VistaCalendario citasPorDia={citasPorDia} onAbrir={setDetalle} c={c} />
      ) : (
        <ScrollView style={{ flex: 1 }} showsVerticalScrollIndicator={false}>
          <ScrollView horizontal showsHorizontalScrollIndicator contentContainerStyle={{ paddingBottom: 40 }}>
            <View style={{ width: TABLE_COLS.reduce((s, cc) => s + cc.w, 0) }}>
              <View style={tbl.trHead}>
                {TABLE_COLS.map(cc => (
                  <View key={cc.id} style={[tbl.th, { width: cc.w }]}><Text style={tbl.thTxt} numberOfLines={1}>{cc.label}</Text></View>
                ))}
              </View>
              {visibles.map((ci, idx) => {
                const est = ESTADOS[colDe(ci.estado)]
                return (
                  <TouchableOpacity key={ci.id} activeOpacity={0.7} onPress={() => setDetalle(ci)}
                    style={[tbl.tr, { borderBottomColor: c.border, backgroundColor: idx % 2 ? (darkMode ? '#0a1827' : '#f8fafc') : c.card }]}>
                    <View style={[tbl.td, { width: TABLE_COLS[0].w }]}><Text style={[tbl.tdBold, { color: c.text }]} numberOfLines={1}>{ci.clientes?.nombre || 'Cliente'}</Text></View>
                    <View style={[tbl.td, { width: TABLE_COLS[1].w }]}><Text style={[tbl.tdTxt, { color: c.textSub }]} numberOfLines={1}>{limpiarTel(ci.clientes?.telefono) || '—'}</Text></View>
                    <View style={[tbl.td, { width: TABLE_COLS[2].w }]}><Text style={[tbl.tdTxt, { color: c.textSub }]} numberOfLines={1}>{propNombre(ci) || '—'}</Text></View>
                    <View style={[tbl.td, { width: TABLE_COLS[3].w }]}><Text style={[tbl.tdTxt, { color: c.textSub }]} numberOfLines={1}>{fmtFecha(ci.fecha_cita)}</Text></View>
                    <View style={[tbl.td, { width: TABLE_COLS[4].w }]}>
                      <View style={[tbl.chip, { backgroundColor: est.color + '22', maxWidth: TABLE_COLS[4].w - 24 }]}><Text style={[tbl.chipTxt, { color: est.color }]} numberOfLines={1}>{est.emoji} {est.label}</Text></View>
                    </View>
                  </TouchableOpacity>
                )
              })}
              {visibles.length === 0 && <Text style={{ color: c.textMute, textAlign: 'center', margin: 20 }}>Sin resultados.</Text>}
            </View>
          </ScrollView>
        </ScrollView>
      )}

      {detalle && (
        <DetalleModal cita={detalle} soloLectura={soloLectura} onClose={() => setDetalle(null)} onMover={mover} onGuardarRetro={guardarRetro} c={c} />
      )}

      {/* Agendar cita nueva */}
      {/* El selector de cliente va DENTRO de esta misma hoja, no en un
          segundo Modal: iOS no presenta un Modal mientras otro está abierto,
          y el botón "Selecciona un cliente…" no hacía nada en iPhone. */}
      <Modal visible={modalNueva} transparent animationType="slide"
        onRequestClose={() => modalCliente ? setModalCliente(false) : setModalNueva(false)}>
        <View style={dm.overlay}>
          <View style={[dm.sheet, { backgroundColor: c.card }]}>
            <View style={dm.handle} />
            {modalCliente ? (
              <View style={{ flexShrink: 1 }}>
                <Text style={[dm.titulo, { color: c.text }]}>Selecciona un cliente</Text>
                <TextInput
                  style={[nv.input, { backgroundColor: c.input, borderColor: c.inputBorder, color: c.inputText, marginTop: 10 }]}
                  value={buscaCliente} onChangeText={setBuscaCliente}
                  placeholder="Buscar por nombre…" placeholderTextColor={c.placeholder}
                />
                <ScrollView style={{ marginTop: 6, flexShrink: 1 }} keyboardShouldPersistTaps="handled">
                  {clientesFiltrados.map(cl2 => (
                    <TouchableOpacity
                      key={cl2.id}
                      style={[nv.opcionCliente, { borderBottomColor: c.border }]}
                      onPress={() => { setClienteElegido(cl2); setModalCliente(false) }}
                    >
                      <Text style={[nv.opcionClienteTxt, { color: c.text }, clienteElegido?.id === cl2.id && { color: '#5e35b1', fontWeight: '800' }]}>
                        {cl2.nombre ?? 'Sin nombre'}
                      </Text>
                      {clienteElegido?.id === cl2.id && <Ionicons name="checkmark" size={16} color="#5e35b1" />}
                    </TouchableOpacity>
                  ))}
                  {clientesFiltrados.length === 0 && (
                    <Text style={{ color: c.textMute, textAlign: 'center', marginTop: 16, fontSize: 13 }}>Sin resultados.</Text>
                  )}
                </ScrollView>
                <TouchableOpacity style={dm.cerrar} onPress={() => setModalCliente(false)}>
                  <Text style={[dm.cerrarTxt, { color: c.textSub }]}>← Volver</Text>
                </TouchableOpacity>
              </View>
            ) : (
            <ScrollView showsVerticalScrollIndicator={false}>
              <Text style={[dm.titulo, { color: c.text }]}>Agendar cita</Text>
              <Text style={[dm.sub, { color: c.textSub }]}>Cliente</Text>
              {misClientes.length === 0 ? (
                <Text style={{ color: c.textMute, fontSize: 12.5 }}>No tienes clientes todavía — agrégalos primero en "Clientes".</Text>
              ) : (
                <TouchableOpacity
                  style={[nv.selector, { backgroundColor: c.input, borderColor: c.inputBorder }]}
                  onPress={() => setModalCliente(true)}
                >
                  <Text style={[nv.selectorTxt, { color: clienteElegido ? c.inputText : c.placeholder }]} numberOfLines={1}>
                    {clienteElegido ? (clienteElegido.nombre ?? 'Sin nombre') : 'Selecciona un cliente…'}
                  </Text>
                  <Text style={[nv.selectorArrow, { color: c.textMute }]}>▾</Text>
                </TouchableOpacity>
              )}
              <Text style={[dm.sub, { color: c.textSub }]}>Propiedad (opcional)</Text>
              <TextInput style={[nv.input, { backgroundColor: c.input, borderColor: c.inputBorder, color: c.inputText }]}
                value={propQuery} onChangeText={buscarPropiedades}
                placeholder="Busca por código o título — o escribe una externa" placeholderTextColor={c.placeholder} />
              {buscandoProp && <ActivityIndicator size="small" color={c.textSub} style={{ marginTop: 6 }} />}
              {propSugerencias.length > 0 && (
                <View style={[nv.sugerencias, { borderColor: c.border, backgroundColor: c.card }]}>
                  {propSugerencias.map(p => (
                    <TouchableOpacity key={p.id} style={nv.sugerenciaFila} onPress={() => elegirPropiedad(p)}>
                      <Text style={[nv.sugerenciaTxt, { color: c.text }]} numberOfLines={1}>
                        <Text style={{ fontWeight: '800' }}>{p.codigo}</Text> — {p.titulo}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              )}
              {propElegida && (
                <Text style={[nv.propConfirmada, { color: '#2e7d32' }]}>✓ Ligada a {propElegida.codigo}</Text>
              )}

              <SelectorFechaHora label="Fecha y hora (opcional)" value={fechaCita} onChange={setFechaCita} />
              <Text style={[dm.sub, { color: c.textSub }]}>Notas</Text>
              <TextInput style={[nv.input, nv.textArea, { backgroundColor: c.input, borderColor: c.inputBorder, color: c.inputText }]}
                value={notasNueva} onChangeText={setNotasNueva} multiline placeholderTextColor={c.placeholder} />
              <TouchableOpacity style={[nv.btnGuardar, guardando && { opacity: 0.6 }]} onPress={guardarNueva} disabled={guardando}>
                {guardando ? <ActivityIndicator color="#fff" size="small" /> : <Text style={nv.btnGuardarTxt}>Guardar</Text>}
              </TouchableOpacity>
              <TouchableOpacity style={dm.cerrar} onPress={() => setModalNueva(false)}>
                <Text style={[dm.cerrarTxt, { color: c.textSub }]}>Cancelar</Text>
              </TouchableOpacity>
            </ScrollView>
            )}
          </View>
        </View>
      </Modal>

      {/* Elegir de quién ver las citas — solo titular */}
      <Modal visible={modalEquipo} transparent animationType="fade" onRequestClose={() => setModalEquipo(false)}>
        <View style={dm.overlay}>
          <View style={[dm.sheet, { backgroundColor: c.card, maxHeight: '60%' }]}>
            <Text style={[dm.titulo, { color: c.text }]}>Ver citas de</Text>
            {equipo.filter(m => m.id !== miId).map(m => (
              <TouchableOpacity key={m.id} style={nv.filaEquipo} onPress={() => verAgente(m)}>
                <Ionicons name="person-outline" size={16} color={c.textSub} />
                <Text style={[nv.filaEquipoTxt, { color: c.text }]}>{m.nombre ?? 'Sin nombre'}</Text>
              </TouchableOpacity>
            ))}
            {equipo.filter(m => m.id !== miId).length === 0 && (
              <Text style={{ color: c.textMute, fontSize: 13 }}>Todavía no tienes más gente en tu equipo.</Text>
            )}
            <TouchableOpacity style={dm.cerrar} onPress={() => setModalEquipo(false)}>
              <Text style={[dm.cerrarTxt, { color: c.textSub }]}>Cerrar</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  )
}

const MESES_LARGOS = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre']

// Calendario de mes: marca los días con cita (un punto por estado) y, al
// tocarlos (o pasar el mouse en web), enseña quién es la cita, a qué hora y
// en qué zona — sin tener que entrar a cada una desde la lista.
function VistaCalendario({ citasPorDia, onAbrir, c }: {
  citasPorDia: Record<string, Cita[]>; onAbrir: (ci: Cita) => void; c: ReturnType<typeof useColors>
}) {
  const [cursor, setCursor] = useState(() => new Date())
  const [diaAbierto, setDiaAbierto] = useState<string | null>(null)
  const [diaHover, setDiaHover] = useState<string | null>(null)
  const esWeb = Platform.OS === 'web'

  const y = cursor.getFullYear(), m = cursor.getMonth()
  const primerDia = new Date(y, m, 1).getDay()   // 0=Dom
  const diasMes = new Date(y, m + 1, 0).getDate()
  const celdas: (number | null)[] = [...Array(primerDia).fill(null), ...Array.from({ length: diasMes }, (_, i) => i + 1)]
  const hoyClave = claveDia(new Date())

  function mover(dir: 1 | -1) { setCursor(new Date(y, m + dir, 1)) }

  const infoDia = (clave: string) => citasPorDia[clave] ?? []

  return (
    <View style={{ flex: 1, padding: 14, alignItems: 'center' }}>
      <View style={{ width: '100%', maxWidth: 440 }}>
      <View style={cal.navRow}>
        <TouchableOpacity onPress={() => mover(-1)} style={[cal.navBtn, { backgroundColor: c.card, borderColor: c.border }]}><Text style={cal.navTxt}>‹</Text></TouchableOpacity>
        <Text style={[cal.mesTxt, { color: c.text }]}>{MESES_LARGOS[m]} {y}</Text>
        <TouchableOpacity onPress={() => mover(1)} style={[cal.navBtn, { backgroundColor: c.card, borderColor: c.border }]}><Text style={cal.navTxt}>›</Text></TouchableOpacity>
      </View>

      <View style={[cal.grid, { backgroundColor: c.card, borderColor: c.border }]}>
        <View style={{ flexDirection: 'row' }}>
          {DIAS.map((d, i) => <Text key={i} style={[cal.dow, { color: c.textMute }]}>{d}</Text>)}
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
          {celdas.map((dd, i) => {
            if (dd === null) return <View key={i} style={cal.cellBlank} />
            const clave = `${y}-${String(m + 1).padStart(2, '0')}-${String(dd).padStart(2, '0')}`
            const citasDia = infoDia(clave)
            const esHoy = clave === hoyClave
            const tieneCitas = citasDia.length > 0

            const celda = (
              <TouchableOpacity
                style={cal.cell}
                activeOpacity={tieneCitas ? 0.6 : 1}
                onPress={() => { if (tieneCitas) setDiaAbierto(clave) }}
              >
                <View style={[
                  cal.diaWrap,
                  esHoy && { backgroundColor: '#5e35b1' },
                  !esHoy && tieneCitas && { backgroundColor: c.border },
                ]}>
                  <Text style={{ color: esHoy ? '#fff' : c.text, fontWeight: esHoy || tieneCitas ? '800' : '500', fontSize: 14 }}>{dd}</Text>
                </View>
                {tieneCitas && (
                  <View style={cal.puntos}>
                    {citasDia.slice(0, 4).map(ci => (
                      <View key={ci.id} style={[cal.punto, { backgroundColor: ESTADOS[colDe(ci.estado)].color }]} />
                    ))}
                  </View>
                )}
              </TouchableOpacity>
            )

            if (!esWeb || !tieneCitas) return <View key={i} style={cal.celdaWrap}>{celda}</View>

            // Web: al pasar el mouse, un tooltip con cliente/hora/zona de
            // cada cita de ese día — sin tener que hacer clic.
            return createElement('div', {
              key: i,
              style: { position: 'relative', width: `${100 / 7}%` },
              onMouseEnter: () => setDiaHover(clave),
              onMouseLeave: () => setDiaHover(d => d === clave ? null : d),
            },
              celda,
              diaHover === clave && createElement('div', {
                style: {
                  position: 'absolute', top: '100%', left: 0, zIndex: 50, marginTop: 6,
                  minWidth: 230, maxWidth: 290, background: c.card, border: `1px solid ${c.border}`,
                  borderRadius: 12, padding: '6px 12px', boxShadow: '0 8px 24px rgba(0,0,0,0.22)',
                  fontFamily: FONT_STACK,
                },
              },
                citasDia.map((ci, idx) => (
                  createElement('div', {
                    key: ci.id,
                    style: {
                      padding: '9px 0', lineHeight: 1.45,
                      borderTop: idx > 0 ? `1px solid ${c.border}` : undefined,
                    },
                  },
                    createElement('div', { style: { fontWeight: 700, fontSize: 13.5, color: c.text, letterSpacing: 0.1 } }, ci.clientes?.nombre || 'Cliente'),
                    createElement('div', { style: { fontSize: 12, color: c.textSub, marginTop: 3 } }, `🕐  ${soloHora(ci.fecha_cita)}`),
                    (ci.propiedad?.titulo || ci.propiedad_externa) && createElement('div', { style: { fontSize: 12, color: c.textSub, marginTop: 2 } }, `🏠  ${ci.propiedad?.titulo || ci.propiedad_externa}`),
                    ci.clientes?.zona_busqueda && createElement('div', { style: { fontSize: 12, color: c.textSub, marginTop: 2 } }, `📍  ${ci.clientes.zona_busqueda}`),
                  )
                ))
              )
            )
          })}
        </View>
      </View>

      <Text style={[cal.hint, { color: c.textMute }]}>
        {esWeb ? 'Pasa el mouse sobre un día con punto para ver sus citas, o tócalo para abrirlas.' : 'Toca un día con punto para ver sus citas.'}
      </Text>
      </View>

      {/* Mobile / clic: lista de las citas de ese día */}
      <Modal visible={!!diaAbierto} transparent animationType="fade" onRequestClose={() => setDiaAbierto(null)}>
        <TouchableOpacity style={dm.overlay} activeOpacity={1} onPress={() => setDiaAbierto(null)}>
          <View onStartShouldSetResponder={() => true} style={[dm.sheet, { backgroundColor: c.card, maxHeight: '70%' }]}>
            <View style={dm.handle} />
            <Text style={[dm.titulo, { color: c.text }]}>
              {diaAbierto ? (() => {
                const [yy, mm, ddN] = diaAbierto.split('-').map(Number)
                return `${ddN} de ${MESES_LARGOS[mm - 1]}`
              })() : ''}
            </Text>
            <ScrollView style={{ marginTop: 8 }}>
              {diaAbierto && infoDia(diaAbierto).map(ci => {
                const est = ESTADOS[colDe(ci.estado)]
                return (
                  <TouchableOpacity key={ci.id} style={cal.filaCita} onPress={() => { setDiaAbierto(null); onAbrir(ci) }}>
                    <View style={[cal.filaDot, { backgroundColor: est.color }]} />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={[cal.filaNombre, { color: c.text }]} numberOfLines={1}>{ci.clientes?.nombre || 'Cliente'}</Text>
                      <Text style={[cal.filaSub, { color: c.textSub }]} numberOfLines={1}>
                        🕐 {soloHora(ci.fecha_cita)}{(ci.propiedad?.titulo || ci.propiedad_externa) ? ` · 🏠 ${ci.propiedad?.titulo || ci.propiedad_externa}` : ''}
                      </Text>
                      {ci.clientes?.zona_busqueda ? <Text style={[cal.filaSub, { color: c.textMute }]} numberOfLines={1}>📍 {ci.clientes.zona_busqueda}</Text> : null}
                    </View>
                    <Text style={[cal.filaEstado, { color: est.color }]}>{est.emoji}</Text>
                  </TouchableOpacity>
                )
              })}
            </ScrollView>
            <TouchableOpacity style={dm.cerrar} onPress={() => setDiaAbierto(null)}>
              <Text style={[dm.cerrarTxt, { color: c.textSub }]}>Cerrar</Text>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </Modal>
    </View>
  )
}

const cal = StyleSheet.create({
  navRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 14, justifyContent: 'center' },
  navBtn: { width: 34, height: 34, borderRadius: 17, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  navTxt: { fontSize: 20, color: '#5e35b1', fontWeight: '800' },
  mesTxt: { fontSize: 17, fontWeight: '900', minWidth: 150, textAlign: 'center' },
  grid: {
    borderWidth: 1, borderRadius: 18, padding: 10, width: '100%',
    ...Platform.select({ web: { boxShadow: '0 2px 14px rgba(0,0,0,0.08)' } as any, default: { elevation: 1 } }),
  },
  dow: { flex: 1, textAlign: 'center', fontSize: 11.5, fontWeight: '800', paddingVertical: 6, textTransform: 'uppercase', letterSpacing: 0.4 },
  celdaWrap: { width: `${100 / 7}%` },
  cellBlank: { width: `${100 / 7}%`, height: 54 },
  cell: { width: '100%', height: 54, alignItems: 'center', paddingTop: 4 },
  diaWrap: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  puntos: { flexDirection: 'row', gap: 3, marginTop: 4, height: 8, alignItems: 'center' },
  punto: { width: 7, height: 7, borderRadius: 3.5 },
  hint: { fontSize: 11.5, marginTop: 12, textAlign: 'center', lineHeight: 16 },
  filaCita: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 11, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#80808033' },
  filaDot: { width: 8, height: 8, borderRadius: 4 },
  filaNombre: { fontSize: 14.5, fontWeight: '700' },
  filaSub: { fontSize: 12, marginTop: 2 },
  filaEstado: { fontSize: 16 },
})

function DetalleModal({ cita, soloLectura, onClose, onMover, onGuardarRetro, c }: {
  cita: Cita; soloLectura: boolean; onClose: () => void; onMover: (ci: Cita, e: Estado) => void
  onGuardarRetro: (ci: Cita, texto: string) => void
  c: ReturnType<typeof useColors>
}) {
  const tel = limpiarTel(cita.clientes?.telefono)
  const prop = cita.propiedad?.titulo || cita.propiedad_externa || null
  const [retro, setRetro] = useState(cita.retro ?? '')
  const [guardandoRetro, setGuardandoRetro] = useState(false)
  const retroCambio = retro !== (cita.retro ?? '')

  async function guardar() {
    setGuardandoRetro(true)
    await onGuardarRetro(cita, retro)
    setGuardandoRetro(false)
  }

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <View style={dm.overlay}>
        <View style={[dm.sheet, { backgroundColor: c.card }]}>
          <View style={dm.handle} />
          <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
            <Text style={[dm.titulo, { color: c.text }]}>{cita.clientes?.nombre || 'Cliente'}</Text>
            {prop ? <Text style={[dm.linea, { color: c.textSub }]}>🏠 {prop}</Text> : null}
            <Text style={[dm.linea, { color: c.textSub }]}>📅 {fmtFecha(cita.fecha_cita)}</Text>
            {cita.notas ? <Text style={[dm.linea, { color: c.textMute }]}>📝 {cita.notas}</Text> : null}

            {tel ? (
              <View style={dm.accionRow}>
                <TouchableOpacity
                  style={[dm.accion, { backgroundColor: '#16a34a' }]}
                  onPress={() => {
                    const msg = encodeURIComponent(mensajeWhatsappCita(cita.estado, cita.clientes?.nombre ?? '', prop))
                    abrirChatWhatsApp(`https://wa.me/52${tel.replace(/^\+?52/, '')}?text=${msg}`)
                  }}
                ><Text style={dm.accionTxt}>💬 WhatsApp</Text></TouchableOpacity>
                <TouchableOpacity style={[dm.accion, { backgroundColor: '#1a6470' }]} onPress={() => Linking.openURL(`tel:${tel}`)}><Text style={dm.accionTxt}>📞 Llamar</Text></TouchableOpacity>
              </View>
            ) : null}

            {/* Retro: lo que anotas DESPUÉS de la cita — a diferencia de
                "Mover a", se puede editar siempre, se haya realizado o no. */}
            <Text style={[dm.sub, { color: c.textSub }]}>Retro de la cita</Text>
            <TextInput
              style={[nv.input, nv.textArea, { backgroundColor: c.input, borderColor: c.inputBorder, color: c.inputText }]}
              value={retro} onChangeText={setRetro} multiline
              placeholder="¿Cómo estuvo? ¿Qué sigue? Puedes editarla cuando quieras…"
              placeholderTextColor={c.placeholder}
              editable={!soloLectura}
            />
            {!soloLectura && retroCambio && (
              <TouchableOpacity style={[nv.btnGuardar, guardandoRetro && { opacity: 0.6 }]} onPress={guardar} disabled={guardandoRetro}>
                {guardandoRetro ? <ActivityIndicator color="#fff" size="small" /> : <Text style={nv.btnGuardarTxt}>Guardar retro</Text>}
              </TouchableOpacity>
            )}

            {!soloLectura && (
              <>
                <Text style={[dm.sub, { color: c.textSub }]}>Mover a</Text>
                <View style={{ gap: 8 }}>
                  {ORDEN.map(e => {
                    const on = colDe(cita.estado) === e
                    return (
                      <TouchableOpacity key={e} onPress={() => onMover(cita, e)} style={[dm.estadoOpt, { borderColor: on ? ESTADOS[e].color : c.border, backgroundColor: on ? ESTADOS[e].bg : 'transparent' }]}>
                        <Text style={[dm.estadoOptTxt, { color: on ? ESTADOS[e].color : c.text }]}>{ESTADOS[e].emoji} {ESTADOS[e].label}</Text>
                        {on && <Text style={{ color: ESTADOS[e].color, fontWeight: '900' }}>✓</Text>}
                      </TouchableOpacity>
                    )
                  })}
                </View>
              </>
            )}
            <TouchableOpacity style={dm.cerrar} onPress={onClose}><Text style={[dm.cerrarTxt, { color: c.textSub }]}>Cerrar</Text></TouchableOpacity>
          </ScrollView>
        </View>
      </View>
    </Modal>
  )
}

const st = StyleSheet.create({
  page: { flex: 1 },
  vacioCentro: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  top: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingTop: 10 },
  h1: { fontSize: 21, fontWeight: '900' },
  sub: { fontSize: 12.5, marginTop: 1 },
  btnAgregar: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    backgroundColor: '#5e35b1', borderRadius: 9, paddingHorizontal: 12, paddingVertical: 9,
  },
  btnAgregarTxt: { color: '#fff', fontWeight: '800', fontSize: 13 },
  btnEquipo: {
    flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 10, marginHorizontal: 14, alignSelf: 'flex-start',
    borderWidth: 1, borderRadius: 10, paddingVertical: 8, paddingHorizontal: 12,
  },
  btnEquipoTxt: { color: '#5e35b1', fontWeight: '700', fontSize: 12.5 },
  roBanner: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    backgroundColor: '#1a6470', borderRadius: 10, paddingHorizontal: 14, paddingVertical: 10, marginHorizontal: 14, marginTop: 10,
  },
  roBannerTxt: { color: '#fff', fontWeight: '700', fontSize: 12.5, flex: 1, marginRight: 8 },
  roBannerLink: { color: '#fff', fontWeight: '800', fontSize: 12.5, textDecorationLine: 'underline' },
  toggleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, marginTop: 10 },
  toggleBtn: { borderWidth: 1, borderRadius: 9, paddingHorizontal: 12, paddingVertical: 7 },
  toggleOn: { backgroundColor: '#1a6470', borderColor: '#1a6470' },
  toggleTxt: { fontSize: 12.5, fontWeight: '800' },
  busca: { flex: 1, borderWidth: 1, borderRadius: 9, paddingHorizontal: 11, paddingVertical: 7, fontSize: 13.5 },
  vacio: { alignItems: 'center', marginTop: 60, gap: 12, paddingHorizontal: 36 },
  vacioTxt: { fontSize: 14, textAlign: 'center', lineHeight: 20 },
})

const cl = StyleSheet.create({
  card: { borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, marginBottom: 10, flexDirection: 'row', overflow: 'hidden' },
  cardBar: { width: 4 },
  cardBody: { flex: 1, padding: 14 },
  cardHead: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, marginBottom: 8 },
  avatar: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  avatarTxt: { fontSize: 15, fontWeight: '800' },
  cardHeadInfo: { flex: 1, minWidth: 0 },
  cardNombre: { fontSize: 15, fontWeight: '700', marginBottom: 2 },
  estadoBadge: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 8, paddingHorizontal: 7, paddingVertical: 4, flexShrink: 0, maxWidth: 130 },
  estadoDot: { width: 5, height: 5, borderRadius: 3 },
  estadoTxt: { fontSize: 11, fontWeight: '700' },
  linea: { fontSize: 12.5, marginTop: 2 },
})

const tb = StyleSheet.create({
  col: { borderRadius: 12, padding: 8 },
  colHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderWidth: 1, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, marginBottom: 8 },
  colHeadTxt: { fontSize: 13, fontWeight: '900' },
  colCount: { minWidth: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  colCountTxt: { color: '#fff', fontSize: 12, fontWeight: '800' },
  colVacio: { textAlign: 'center', color: '#cbd5e1', fontSize: 20, marginTop: 8 },
})
const kc = StyleSheet.create({
  card: { borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, marginBottom: 8, flexDirection: 'row', overflow: 'hidden' },
  colorBar: { width: 4 },
  body: { flex: 1, padding: 10, gap: 5 },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  avatar: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  avatarTxt: { fontSize: 11, fontWeight: '800' },
  nombre: { fontSize: 13, fontWeight: '700', color: '#0f172a' },
  tel: { fontSize: 11, color: '#64748b' },
  fechaRow: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 6, paddingHorizontal: 7, paddingVertical: 3, alignSelf: 'flex-start' },
  fechaTxt: { fontSize: 11, fontWeight: '600' },
  notas: { fontSize: 11, color: '#64748b', lineHeight: 15 },
  proyectoRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  proyectoTxt: { fontSize: 10, color: '#0d9488', fontWeight: '600', flexShrink: 1 },
})
const tbl = StyleSheet.create({
  trHead: { flexDirection: 'row', backgroundColor: '#1a3547', minHeight: 44, alignItems: 'stretch' },
  th: { justifyContent: 'center', paddingHorizontal: 12, paddingVertical: 10, borderRightWidth: 1, borderRightColor: 'rgba(255,255,255,0.08)' },
  thTxt: { color: '#fff', fontSize: 12, fontWeight: '700', letterSpacing: 0.3 },
  tr: { flexDirection: 'row', minHeight: 50, alignItems: 'stretch', borderBottomWidth: 1 },
  td: { justifyContent: 'center', paddingHorizontal: 12, paddingVertical: 10, overflow: 'hidden' },
  tdTxt: { fontSize: 13 },
  tdBold: { fontSize: 13, fontWeight: '700' },
  chip: { alignSelf: 'flex-start', borderRadius: 7, paddingHorizontal: 8, paddingVertical: 3 },
  chipTxt: { fontSize: 11.5, fontWeight: '800' },
})
const dm = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 18, paddingBottom: 28, maxHeight: '88%' },
  handle: { width: 40, height: 4, borderRadius: 2, backgroundColor: '#88888855', alignSelf: 'center', marginBottom: 12 },
  titulo: { fontSize: 20, fontWeight: '900' },
  linea: { fontSize: 14, marginTop: 5, lineHeight: 19 },
  accionRow: { flexDirection: 'row', gap: 10, marginTop: 14 },
  accion: { flex: 1, borderRadius: 11, paddingVertical: 12, alignItems: 'center' },
  accionTxt: { color: '#fff', fontWeight: '800', fontSize: 14 },
  sub: { fontSize: 13, fontWeight: '800', marginTop: 18, marginBottom: 8 },
  estadoOpt: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderWidth: 1.5, borderRadius: 11, paddingHorizontal: 14, paddingVertical: 13 },
  estadoOptTxt: { fontSize: 14.5, fontWeight: '700' },
  cerrar: { alignItems: 'center', paddingVertical: 14, marginTop: 8 },
  cerrarTxt: { fontSize: 14, fontWeight: '700' },
})
const nv = StyleSheet.create({
  pill: { borderWidth: 1.5, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 7 },
  pillTxt: { fontSize: 13, fontWeight: '700' },
  selector: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    borderWidth: 1, borderRadius: 9, paddingHorizontal: 12, paddingVertical: 12, marginTop: 2,
  },
  selectorTxt: { fontSize: 14, flex: 1 },
  selectorArrow: { fontSize: 13, marginLeft: 8 },
  opcionCliente: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingVertical: 13, borderBottomWidth: StyleSheet.hairlineWidth,
  },
  opcionClienteTxt: { fontSize: 14.5 },
  input: { borderWidth: 1, borderRadius: 9, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, marginTop: 2 },
  sugerencias: { borderWidth: 1, borderRadius: 9, marginTop: 6, overflow: 'hidden' },
  sugerenciaFila: { paddingHorizontal: 12, paddingVertical: 9, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#80808033' },
  sugerenciaTxt: { fontSize: 13 },
  propConfirmada: { fontSize: 12, fontWeight: '700', marginTop: 6 },
  textArea: { minHeight: 70, textAlignVertical: 'top' },
  btnGuardar: { backgroundColor: '#5e35b1', borderRadius: 10, paddingVertical: 13, alignItems: 'center', marginTop: 16 },
  btnGuardarTxt: { color: '#fff', fontWeight: '800', fontSize: 14.5 },
  filaEquipo: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 11 },
  filaEquipoTxt: { fontSize: 14, fontWeight: '700' },
})

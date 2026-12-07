import { useState, useCallback, useMemo } from 'react'
import {
  View, Text, StyleSheet, ScrollView, ActivityIndicator,
  TouchableOpacity, TextInput, Platform, Alert, Modal, Linking,
} from 'react-native'
import { useFocusEffect, useLocalSearchParams, router } from 'expo-router'
import { supabase } from '../../lib/supabase'
import { getUsuarioActual } from '../../lib/sesion'
import { useColors } from '../../lib/ThemeContext'
import { ThumbImage } from '../../components/ThumbImage'
import { normalizar } from '../../lib/texto'
import { zonaDetallada } from '../../lib/zonas-interes'
import { detectarEstadoMexico } from '../../lib/estados-mexico'
import { usePullRefresh } from '../../hooks/usePullRefresh'
import { abrirChatWhatsApp } from '../../lib/whatsapp'

type Modelo = {
  id: string
  codigo: string | null
  titulo: string
  precio: number | null
  nombre_constructora: string | null
  zona: string | null
  estado_mx: string | null
  direccion: string | null
  exclusiva: boolean | null
  inmobiliarias: { exclusiva: boolean } | null
  propiedad_imagenes: { url: string; thumb_url: string | null; orden: number }[]
}

type ModeloZona = Modelo & { zonaDet: string; ciudad: string }

const CIUDAD_LABELS: Record<string, string> = {
  queretaro: 'Querétaro', monterrey: 'Monterrey', puebla: 'Puebla',
}
// Estado (para el catálogo NACIONAL, que secciona por estado → zona).
const ESTADO_LABELS: Record<string, string> = {
  queretaro: 'Querétaro', monterrey: 'Nuevo León', puebla: 'Puebla',
}
const SIN_ZONA = 'Otras zonas'

type Contacto = {
  id: string
  nombre: string
  empresa_matriz: string | null
  imagen_portada: string | null
  coordinador_nombre: string | null
  telefono_contacto: string | null
  email: string | null
  cargo: string | null
  notas: string | null
}

const SIN_CONSTRUCTORA = 'Sin constructora'
const EMPTY_CONTACTO: Omit<Contacto, 'id'> = {
  nombre: '',
  empresa_matriz: null,
  imagen_portada: null,
  coordinador_nombre: null,
  telefono_contacto: null,
  email: null,
  cargo: null,
  notas: null,
}

// ── Desarrollos pendientes de subir (solo admin/gerente) ────────────────────
type EstadoPendiente = 'pendiente' | 'en_proceso' | 'subido'
type Pendiente = {
  id: string
  nombre: string
  constructora: string | null
  zona: string | null
  notas: string | null
  estado: EstadoPendiente
  created_at: string
}
const EMPTY_PENDIENTE: Omit<Pendiente, 'id' | 'estado' | 'created_at'> = {
  nombre: '', constructora: null, zona: null, notas: null,
}
const ESTADO_PEND_LABEL: Record<EstadoPendiente, string> = {
  pendiente: 'Pendiente', en_proceso: 'En proceso', subido: 'Subido',
}
const ESTADO_PEND_COLOR: Record<EstadoPendiente, string> = {
  pendiente: '#c9a84c', en_proceso: '#0284C7', subido: '#16A34A',
}

function formatPrecio(precio: number | null) {
  if (precio == null) return 'Precio a consultar'
  return `$${precio.toLocaleString('es-MX')} MXN`
}

// Estado de una propiedad. La ubicación real vive en el campo `zona` (texto
// libre: "queretaro", "monterrey", "Cancun", "Coahuila"…), así que se detecta
// primero de ahí; luego de dirección/título; por defecto Querétaro.
function estadoDePropiedad(m: { direccion: string | null; titulo: string; zona: string | null; estado_mx?: string | null }): string {
  // Preferir la columna persistida (la calcula el trigger en la BD); si por
  // alguna razón no está, se detecta al vuelo como respaldo.
  if (m.estado_mx) return m.estado_mx
  const det = detectarEstadoMexico(`${m.zona ?? ''} ${m.direccion ?? ''} ${m.titulo ?? ''}`)
  if (det) return det
  if (m.zona && ESTADO_LABELS[m.zona]) return ESTADO_LABELS[m.zona]
  return 'Querétaro'
}

// Ubicación de un desarrollo: fraccionamiento(s) de sus modelos + ciudad.
function ubicacionDesarrollo(mods: ModeloZona[]): string {
  const fracs = [...new Set(mods.map(m => m.zonaDet).filter(z => z && z !== SIN_ZONA))]
  const ciudad = mods.find(m => m.ciudad)?.ciudad ?? ''
  if (fracs.length) {
    const lista = fracs.slice(0, 2).join(', ') + (fracs.length > 2 ? '…' : '')
    return ciudad ? `${lista} · ${ciudad}` : lista
  }
  return ciudad
}

function alerta(msg: string) {
  if (Platform.OS === 'web') window.alert(msg)
  else Alert.alert('Aviso', msg)
}

export default function AdminConstructoras() {
  const c = useColors()
  const params = useLocalSearchParams<{ vista?: string; q?: string; scope?: string }>()
  // 'queretaro' (por defecto) muestra SOLO desarrollos de Querétaro; 'nacional'
  // muestra los de otros estados, seccionados por estado → zona.
  const scope: 'queretaro' | 'nacional' = params.scope === 'nacional' ? 'nacional' : 'queretaro'
  const [vista, setVista] = useState<'catalogo' | 'contactos' | 'pendientes'>(
    params.vista === 'contactos' ? 'contactos' : params.vista === 'pendientes' ? 'pendientes' : 'catalogo'
  )
  const [rol, setRol] = useState<string | null>(null)

  // ── Catálogo (igual al que ve el prospectador) ──────────────────────────
  const [modelos, setModelos] = useState<Modelo[]>([])
  const [loadingCatalogo, setLoadingCatalogo] = useState(true)
  const [abiertas, setAbiertas] = useState<Record<string, boolean>>({})
  const [busqueda, setBusqueda] = useState(params.q ?? '')
  const [zonaSel, setZonaSel] = useState<string | null>(null)

  // ── Contactos (coordinadores de constructoras — solo admin) ──────────────
  const [contactos, setContactos] = useState<Contacto[]>([])
  const [loadingContactos, setLoadingContactos] = useState(true)
  const [busquedaContactos, setBusquedaContactos] = useState('')
  const [modal, setModal] = useState(false)
  const [editando, setEditando] = useState<Contacto | null>(null)
  const [form, setForm] = useState<Omit<Contacto, 'id'>>(EMPTY_CONTACTO)
  const [guardando, setGuardando] = useState(false)

  // ── Desarrollos pendientes (solo admin/gerente) ───────────────────────────
  const [pendientes, setPendientes] = useState<Pendiente[]>([])
  const [loadingPendientes, setLoadingPendientes] = useState(true)
  const [modalPendiente, setModalPendiente] = useState(false)
  const [editandoPendiente, setEditandoPendiente] = useState<Pendiente | null>(null)
  const [formPendiente, setFormPendiente] = useState<Omit<Pendiente, 'id' | 'estado' | 'created_at'>>(EMPTY_PENDIENTE)
  const [guardandoPendiente, setGuardandoPendiente] = useState(false)
  const [actualizandoPendiente, setActualizandoPendiente] = useState<string | null>(null)

  useFocusEffect(useCallback(() => {
    cargarRol()
    cargarCatalogo()
    cargarContactos()
    cargarPendientes()
  }, []))
  const { refreshControl } = usePullRefresh(async () => {
    await Promise.all([cargarCatalogo(), cargarContactos(), cargarPendientes()])
  })

  async function cargarRol() {
    const { data: { user } } = await getUsuarioActual()
    if (!user) return
    const { data } = await supabase.from('profiles').select('role').eq('id', user.id).maybeSingle()
    setRol(data?.role ?? null)
  }

  async function cargarCatalogo() {
    setLoadingCatalogo(true)
    const { data } = await supabase
      .from('propiedades')
      .select('id, codigo, titulo, precio, nombre_constructora, zona, estado_mx, direccion, exclusiva, inmobiliarias(exclusiva), propiedad_imagenes(url, thumb_url, orden)')
      .eq('es_constructora', true)
      .eq('es_inventario', false)
      .order('nombre_constructora', { ascending: true, nullsFirst: false })
      .order('precio', { ascending: true, nullsFirst: false })

    const lista = (data ?? []).map((p: any) => ({
      ...p,
      inmobiliarias: Array.isArray(p.inmobiliarias) ? p.inmobiliarias[0] ?? null : p.inmobiliarias,
    })) as Modelo[]

    setModelos(lista)
    setLoadingCatalogo(false)
  }

  async function cargarContactos() {
    setLoadingContactos(true)
    const { data } = await supabase.from('constructoras').select('*').order('nombre')
    setContactos(data ?? [])
    setLoadingContactos(false)
  }

  const ORDEN_ESTADO_PEND: Record<EstadoPendiente, number> = { pendiente: 0, en_proceso: 1, subido: 2 }
  async function cargarPendientes() {
    setLoadingPendientes(true)
    const { data } = await supabase
      .from('desarrollos_pendientes')
      .select('*')
      .order('created_at', { ascending: false })
    // Pendientes/en proceso arriba, subidos al final — más útil que orden
    // alfabético para "qué me falta por subir".
    const lista = ((data as Pendiente[]) ?? []).sort((a, b) => ORDEN_ESTADO_PEND[a.estado] - ORDEN_ESTADO_PEND[b.estado])
    setPendientes(lista)
    setLoadingPendientes(false)
  }

  // Cada modelo con su fraccionamiento/colonia (derivado de dirección + título).
  const enriquecidos: ModeloZona[] = useMemo(() => modelos.map(m => ({
    ...m,
    zonaDet: zonaDetallada(`${m.direccion ?? ''} ${m.titulo ?? ''}`) ?? SIN_ZONA,
    ciudad: m.zona ? (CIUDAD_LABELS[m.zona] ?? m.zona) : '',
  })), [modelos])

  // Filtrado por alcance: Querétaro (zona 'queretaro' o sin zona) vs Nacional
  // (cualquier otro estado). El nacional NO incluye ningún desarrollo de Qro.
  const enriquecidosScope = useMemo(() => enriquecidos.filter(m => {
    const esQro = estadoDePropiedad(m) === 'Querétaro'
    return scope === 'nacional' ? !esQro : esQro
  }), [enriquecidos, scope])

  const zonasDisponibles = useMemo(() => {
    const cont = new Map<string, number>()
    for (const m of enriquecidosScope) cont.set(m.zonaDet, (cont.get(m.zonaDet) ?? 0) + 1)
    return Array.from(cont.entries())
      .sort((a, b) => {
        if (a[0] === SIN_ZONA) return 1
        if (b[0] === SIN_ZONA) return -1
        return b[1] - a[1]
      })
      .map(([nombre, n]) => ({ nombre, n }))
  }, [enriquecidos])

  const filtrados = useMemo(() => {
    const q = normalizar(busqueda.trim())
    return enriquecidosScope.filter(m => {
      if (zonaSel && m.zonaDet !== zonaSel) return false
      if (!q) return true
      return (
        normalizar(m.nombre_constructora ?? '').includes(q) ||
        normalizar(m.titulo ?? '').includes(q) ||
        normalizar(m.codigo ?? '').includes(q) ||
        normalizar(m.zonaDet).includes(q) ||
        normalizar(m.direccion ?? '').includes(q)
      )
    })
  }, [enriquecidosScope, busqueda, zonaSel])

  // Agrupar: fraccionamiento → constructora
  const zonaGrupos = useMemo(() => {
    const porZona = new Map<string, ModeloZona[]>()
    for (const m of filtrados) {
      if (!porZona.has(m.zonaDet)) porZona.set(m.zonaDet, [])
      porZona.get(m.zonaDet)!.push(m)
    }
    const orden = new Map(zonasDisponibles.map((z, i) => [z.nombre, i]))
    return Array.from(porZona.entries())
      .sort((a, b) => (orden.get(a[0]) ?? 999) - (orden.get(b[0]) ?? 999))
      .map(([zona, mods]) => {
        const ciudad = mods[0]?.ciudad ?? ''
        const constMap = new Map<string, ModeloZona[]>()
        for (const m of mods) {
          const nombre = m.nombre_constructora?.trim() || SIN_CONSTRUCTORA
          if (!constMap.has(nombre)) constMap.set(nombre, [])
          constMap.get(nombre)!.push(m)
        }
        const grupos = Array.from(constMap.entries())
          .map(([nombre, ms]) => ({ nombre, modelos: ms }))
          .sort((a, b) => b.modelos.length - a.modelos.length)
        return { zona, ciudad, total: mods.length, grupos }
      })
  }, [filtrados, zonasDisponibles])

  const SIN_CONSTRUCTORA_ADM = 'Sin constructora'
  const SIN_MATRIZ = 'Otros'

  const empresaMap = useMemo(() => {
    const m = new Map<string, string | null>()
    for (const ct of contactos) m.set(ct.nombre, ct.empresa_matriz)
    return m
  }, [contactos])

  const empresaGrupos = useMemo(() => {
    const q = normalizar(busqueda.trim())
    const lista = enriquecidosScope.filter(m => {
      if (!q) return true
      return (
        normalizar(m.nombre_constructora ?? '').includes(q) ||
        normalizar(m.titulo ?? '').includes(q) ||
        normalizar(m.codigo ?? '').includes(q) ||
        normalizar(m.zonaDet).includes(q) ||
        normalizar(m.direccion ?? '').includes(q) ||
        normalizar(empresaMap.get(m.nombre_constructora?.trim() ?? '') ?? '').includes(q)
      )
    })
    const porEmpresa = new Map<string, Map<string, ModeloZona[]>>()
    for (const m of lista) {
      const constructora = m.nombre_constructora?.trim() || SIN_CONSTRUCTORA_ADM
      const empresa = empresaMap.get(constructora) ?? SIN_MATRIZ
      if (!porEmpresa.has(empresa)) porEmpresa.set(empresa, new Map())
      const porDesarrollo = porEmpresa.get(empresa)!
      if (!porDesarrollo.has(constructora)) porDesarrollo.set(constructora, [])
      porDesarrollo.get(constructora)!.push(m)
    }
    return Array.from(porEmpresa.entries())
      .map(([empresa, desarrollosMap]) => ({
        empresa,
        desarrollos: Array.from(desarrollosMap.entries())
          .map(([nombre, mods]) => ({ nombre, modelos: mods, ubicacion: ubicacionDesarrollo(mods) }))
          .sort((a, b) => a.nombre.localeCompare(b.nombre)),
        total: Array.from(desarrollosMap.values()).reduce((s, ms) => s + ms.length, 0),
      }))
      .sort((a, b) => {
        if (a.empresa === SIN_MATRIZ) return 1
        if (b.empresa === SIN_MATRIZ) return -1
        return b.total - a.total
      })
  }, [enriquecidosScope, busqueda, empresaMap])

  // NACIONAL: agrupa por estado → zona (colonia) → constructora → modelos.
  const estadoGrupos = useMemo(() => {
    const q = normalizar(busqueda.trim())
    const lista = enriquecidosScope.filter(m => {
      if (!q) return true
      return (
        normalizar(m.nombre_constructora ?? '').includes(q) ||
        normalizar(m.titulo ?? '').includes(q) ||
        normalizar(m.codigo ?? '').includes(q) ||
        normalizar(m.zonaDet).includes(q) ||
        normalizar(m.direccion ?? '').includes(q)
      )
    })
    const porEstado = new Map<string, ModeloZona[]>()
    for (const m of lista) {
      const e = estadoDePropiedad(m)
      if (!porEstado.has(e)) porEstado.set(e, [])
      porEstado.get(e)!.push(m)
    }
    return Array.from(porEstado.entries())
      .sort((a, b) => b[1].length - a[1].length)
      .map(([estado, mods]) => {
        const porZona = new Map<string, ModeloZona[]>()
        for (const m of mods) {
          if (!porZona.has(m.zonaDet)) porZona.set(m.zonaDet, [])
          porZona.get(m.zonaDet)!.push(m)
        }
        const zonas = Array.from(porZona.entries())
          .sort((a, b) => (a[0] === SIN_ZONA ? 1 : b[0] === SIN_ZONA ? -1 : b[1].length - a[1].length))
          .map(([zona, zmods]) => {
            const constMap = new Map<string, ModeloZona[]>()
            for (const m of zmods) {
              const nombre = m.nombre_constructora?.trim() || SIN_CONSTRUCTORA_ADM
              if (!constMap.has(nombre)) constMap.set(nombre, [])
              constMap.get(nombre)!.push(m)
            }
            const constructoras = Array.from(constMap.entries())
              .map(([nombre, ms]) => ({ nombre, modelos: ms }))
              .sort((a, b) => b.modelos.length - a.modelos.length)
            return { zona, total: zmods.length, constructoras }
          })
        return { estado, total: mods.length, zonas }
      })
  }, [enriquecidosScope, busqueda])

  // Contactos ya guardados (coordinador + teléfono), sin repetir, para reusarlos
  // con un click en el formulario en vez de reescribir el número cada vez.
  const contactosGuardados = useMemo(() => {
    const vistos = new Set<string>()
    const out: { key: string; coordinador: string | null; telefono: string; cargo: string | null; email: string | null }[] = []
    for (const ct of contactos) {
      const tel = (ct.telefono_contacto ?? '').replace(/\D/g, '')
      if (!tel) continue
      const key = `${(ct.coordinador_nombre ?? '').trim().toLowerCase()}|${tel}`
      if (vistos.has(key)) continue
      vistos.add(key)
      out.push({ key, coordinador: ct.coordinador_nombre, telefono: ct.telefono_contacto!, cargo: ct.cargo, email: ct.email })
    }
    return out
  }, [contactos])

  function abrirNuevoContacto() {
    setEditando(null)
    setForm(EMPTY_CONTACTO)
    setModal(true)
  }

  function abrirEditarContacto(item: Contacto) {
    setEditando(item)
    setForm({
      nombre: item.nombre,
      empresa_matriz: item.empresa_matriz,
      imagen_portada: item.imagen_portada,
      coordinador_nombre: item.coordinador_nombre,
      telefono_contacto: item.telefono_contacto,
      email: item.email,
      cargo: item.cargo,
      notas: item.notas,
    })
    setModal(true)
  }

  async function guardarContacto() {
    if (!form.nombre.trim()) { alerta('El nombre de la constructora es obligatorio'); return }
    setGuardando(true)
    try {
      const payload = {
        nombre:              form.nombre.trim(),
        imagen_portada:      form.imagen_portada?.trim() || null,
        coordinador_nombre:  form.coordinador_nombre?.trim() || null,
        telefono_contacto:   form.telefono_contacto?.trim() || null,
        email:               form.email?.trim() || null,
        cargo:               form.cargo?.trim() || null,
        notas:               form.notas?.trim() || null,
      }
      if (editando) {
        const { error } = await supabase.from('constructoras').update(payload).eq('id', editando.id)
        if (error) throw error
      } else {
        const { error } = await supabase.from('constructoras').insert(payload)
        if (error) throw error
      }
      setModal(false)
      cargarContactos()
    } catch (e: any) {
      alerta('Error: ' + e.message)
    } finally {
      setGuardando(false)
    }
  }

  async function eliminarContacto(item: Contacto) {
    const confirmar = async () => {
      const { error } = await supabase.from('constructoras').delete().eq('id', item.id)
      if (error) alerta('Error: ' + error.message)
      else cargarContactos()
    }
    const msg = `¿Eliminar "${item.nombre}"? Las propiedades que la usan no se borran, solo deja de poder generarse el mensaje de WhatsApp para ella.`
    if (Platform.OS === 'web') {
      if (window.confirm(msg)) confirmar()
    } else {
      Alert.alert('Eliminar', msg, [
        { text: 'Cancelar', style: 'cancel' },
        { text: 'Eliminar', style: 'destructive', onPress: confirmar },
      ])
    }
  }

  function abrirNuevoPendiente() {
    setEditandoPendiente(null)
    setFormPendiente(EMPTY_PENDIENTE)
    setModalPendiente(true)
  }

  function abrirEditarPendiente(item: Pendiente) {
    setEditandoPendiente(item)
    setFormPendiente({ nombre: item.nombre, constructora: item.constructora, zona: item.zona, notas: item.notas })
    setModalPendiente(true)
  }

  async function guardarPendiente() {
    if (!formPendiente.nombre.trim()) { alerta('El nombre del desarrollo es obligatorio'); return }
    setGuardandoPendiente(true)
    try {
      const payload = {
        nombre:       formPendiente.nombre.trim(),
        constructora: formPendiente.constructora?.trim() || null,
        zona:         formPendiente.zona?.trim() || null,
        notas:        formPendiente.notas?.trim() || null,
      }
      if (editandoPendiente) {
        const { error } = await supabase.from('desarrollos_pendientes').update(payload).eq('id', editandoPendiente.id)
        if (error) throw error
      } else {
        const { data: { user } } = await getUsuarioActual()
        const { error } = await supabase.from('desarrollos_pendientes').insert({ ...payload, created_by: user?.id ?? null })
        if (error) throw error
      }
      setModalPendiente(false)
      cargarPendientes()
    } catch (e: any) {
      alerta('Error: ' + e.message)
    } finally {
      setGuardandoPendiente(false)
    }
  }

  async function eliminarPendiente(item: Pendiente) {
    const confirmar = async () => {
      const { error } = await supabase.from('desarrollos_pendientes').delete().eq('id', item.id)
      if (error) alerta('Error: ' + error.message)
      else cargarPendientes()
    }
    const msg = `¿Quitar "${item.nombre}" de la lista de pendientes?`
    if (Platform.OS === 'web') {
      if (window.confirm(msg)) confirmar()
    } else {
      Alert.alert('Quitar', msg, [
        { text: 'Cancelar', style: 'cancel' },
        { text: 'Quitar', style: 'destructive', onPress: confirmar },
      ])
    }
  }

  async function cambiarEstadoPendiente(id: string, estado: EstadoPendiente) {
    setActualizandoPendiente(id)
    setPendientes(prev => prev.map(x => x.id === id ? { ...x, estado } : x)) // optimista
    const { error } = await supabase.from('desarrollos_pendientes').update({ estado }).eq('id', id)
    setActualizandoPendiente(null)
    if (error) cargarPendientes() // revertir si falló
  }

  const esAdmin = rol === 'admin'
  const esGerente = rol === 'gerente'
  const puedeGestionarPendientes = esAdmin || esGerente
  const pendientesActivos = pendientes.filter(p => p.estado !== 'subido').length

  return (
    <View style={[styles.container, { backgroundColor: c.bg }]}>
      <View style={styles.headerRow}>
        {vista !== 'catalogo' && (
          <TouchableOpacity
            style={[styles.toggleBtn, styles.toggleBtnActivo]}
            onPress={() => setVista('catalogo')}
          >
            <Text style={[styles.toggleBtnTxt, styles.toggleBtnTxtActivo]}>🏗️ Ver catálogo</Text>
          </TouchableOpacity>
        )}
        {vista === 'catalogo' && esAdmin && (
          <TouchableOpacity style={styles.toggleBtn} onPress={() => setVista('contactos')}>
            <Text style={styles.toggleBtnTxt}>📞 Ver contactos de constructoras</Text>
          </TouchableOpacity>
        )}
        {vista === 'catalogo' && puedeGestionarPendientes && (
          <TouchableOpacity style={styles.toggleBtn} onPress={() => setVista('pendientes')}>
            <Text style={styles.toggleBtnTxt}>
              📝 Desarrollos pendientes{pendientesActivos > 0 ? ` (${pendientesActivos})` : ''}
            </Text>
          </TouchableOpacity>
        )}
      </View>

      {vista === 'pendientes' && puedeGestionarPendientes ? (
        <>
          {/* Barra superior: título + botón nuevo */}
          <View style={styles.contactosTopRow}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.introTitle, { color: c.text, fontSize: 18 }]}>📝 Desarrollos pendientes</Text>
              <Text style={[styles.introSub, { color: c.textMute }]}>Lo que sabemos que falta por subir al catálogo.</Text>
            </View>
            <TouchableOpacity style={styles.btnNuevoCircle} onPress={abrirNuevoPendiente}>
              <Text style={styles.btnNuevoCircleTxt}>+</Text>
            </TouchableOpacity>
          </View>

          {loadingPendientes ? (
            <ActivityIndicator color="#c9a84c" size="large" style={{ marginTop: 40 }} />
          ) : pendientes.length === 0 ? (
            <View style={styles.empty}>
              <Text style={{ fontSize: 46, marginBottom: 10 }}>📝</Text>
              <Text style={[styles.emptyText, { color: c.textMute }]}>No hay desarrollos pendientes anotados.</Text>
              <TouchableOpacity style={styles.btnAdd} onPress={abrirNuevoPendiente}>
                <Text style={styles.btnAddText}>+ Agregar el primero</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <ScrollView contentContainerStyle={{ paddingBottom: 32, gap: 10 }} showsVerticalScrollIndicator={false} refreshControl={refreshControl}>
              {pendientes.map(item => (
                <View key={item.id} style={[styles.contactoCard, { backgroundColor: c.card, borderColor: c.border }]}>
                  <View style={styles.contactoHeaderRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.contactoEmpresa, { color: c.text }]}>{item.nombre}</Text>
                      {item.constructora ? (
                        <Text style={[styles.contactoCargo, { color: '#1a6470' }]}>🏗️ {item.constructora}</Text>
                      ) : null}
                      {item.zona ? (
                        <Text style={[styles.contactoCargo, { color: c.textMute }]}>📍 {item.zona}</Text>
                      ) : null}
                    </View>
                    <View style={{ flexDirection: 'row', gap: 4 }}>
                      <TouchableOpacity style={styles.contactoAccionBtn} onPress={() => abrirEditarPendiente(item)}>
                        <Text style={styles.contactoAccionIco}>✏️</Text>
                      </TouchableOpacity>
                      <TouchableOpacity style={styles.contactoAccionBtn} onPress={() => eliminarPendiente(item)}>
                        <Text style={styles.contactoAccionIco}>🗑️</Text>
                      </TouchableOpacity>
                    </View>
                  </View>

                  {item.notas ? (
                    <View style={[styles.contactoNotas, { backgroundColor: c.bg }]}>
                      <Text style={[styles.contactoNotasTxt, { color: c.textMute }]}>{item.notas}</Text>
                    </View>
                  ) : null}

                  <View style={styles.estadoPendRow}>
                    {(['pendiente', 'en_proceso', 'subido'] as const).map(e => (
                      <TouchableOpacity
                        key={e}
                        onPress={() => cambiarEstadoPendiente(item.id, e)}
                        disabled={actualizandoPendiente === item.id}
                        style={[
                          styles.estadoPendBtn,
                          { borderColor: ESTADO_PEND_COLOR[e] },
                          item.estado === e && { backgroundColor: ESTADO_PEND_COLOR[e] },
                        ]}
                      >
                        <Text style={[styles.estadoPendBtnTxt, { color: item.estado === e ? '#fff' : ESTADO_PEND_COLOR[e] }]}>
                          {ESTADO_PEND_LABEL[e]}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>
              ))}
            </ScrollView>
          )}
        </>
      ) : vista === 'catalogo' || !esAdmin ? (
        <>
          <View style={styles.intro}>
            <Text style={[styles.introTitle, { color: c.text }]}>
              {scope === 'nacional' ? '🌎 Constructoras Nacionales' : '🏗️ Constructoras de Querétaro'}
            </Text>
            <Text style={[styles.introSub, { color: c.textMute }]}>
              {scope === 'nacional'
                ? 'Desarrollos de otros estados, seccionados por estado → zona.'
                : 'Vista por empresa matriz → desarrollo → modelos.'}
            </Text>
          </View>

          <View style={[styles.searchBox, { backgroundColor: c.card, borderColor: c.border }]}>
            <Text style={styles.searchIcon}>🔍</Text>
            <TextInput
              style={[styles.searchInput, { color: c.text }]}
              placeholder="Buscar constructora, modelo o zona…"
              placeholderTextColor={c.textMute}
              value={busqueda}
              onChangeText={setBusqueda}
              autoCapitalize="none"
              autoCorrect={false}
            />
            {busqueda.length > 0 && (
              <TouchableOpacity onPress={() => setBusqueda('')}>
                <Text style={[styles.clearBtn, { color: c.textMute }]}>✕</Text>
              </TouchableOpacity>
            )}
          </View>

          {loadingCatalogo ? (
            <ActivityIndicator size="large" color="#1a6470" style={{ marginTop: 40 }} />
          ) : scope === 'nacional' ? (
            estadoGrupos.length === 0 ? (
              <View style={styles.empty}>
                <Text style={{ fontSize: 46, marginBottom: 10 }}>🌎</Text>
                <Text style={[styles.emptyText, { color: c.textMute }]}>
                  {busqueda ? 'Sin resultados para ese filtro.' : 'Aún no hay desarrollos de otros estados. Agrega propiedades de constructora fuera de Querétaro y aquí se organizan por estado y zona.'}
                </Text>
              </View>
            ) : (
              <ScrollView contentContainerStyle={{ paddingBottom: 40 }} showsVerticalScrollIndicator={false} refreshControl={refreshControl}>
                {estadoGrupos.map(est => (
                  <View key={est.estado} style={{ marginBottom: 10 }}>
                    <View style={[styles.empresaHeader, { backgroundColor: '#0f4c81' }]}>
                      <Text style={styles.empresaTitulo} numberOfLines={1}>📍 {est.estado}</Text>
                      <Text style={styles.empresaMeta}>
                        {est.zonas.length} {est.zonas.length === 1 ? 'zona' : 'zonas'} · {est.total} {est.total === 1 ? 'modelo' : 'modelos'}
                      </Text>
                    </View>
                    {est.zonas.map(z => (
                      <View key={`${est.estado}_${z.zona}`} style={{ paddingLeft: 10, marginTop: 6 }}>
                        {z.zona !== SIN_ZONA && (
                          <View style={[styles.zonaBanner, { backgroundColor: c.card, borderColor: c.border }]}>
                            <Text style={[styles.zonaBannerTxt, { color: c.textSub }]} numberOfLines={1}>🏘️ {z.zona}</Text>
                            <Text style={styles.grupoMeta}>{z.total}</Text>
                          </View>
                        )}
                        {z.constructoras.map(ct => {
                          const key = `nac_${est.estado}_${z.zona}_${ct.nombre}`
                          const abierta = abiertas[key] ?? busqueda.trim().length > 0
                          return (
                            <View key={key} style={{ paddingLeft: 10, marginTop: 4 }}>
                              <TouchableOpacity
                                style={[styles.grupoHeader, { backgroundColor: c.card, borderColor: '#c9a84c', borderWidth: 1.4 }]}
                                onPress={() => setAbiertas(s => ({ ...s, [key]: !abierta }))}
                                activeOpacity={0.8}
                              >
                                <Text style={[styles.grupoChevron, { color: '#c9a84c' }]}>{abierta ? '▼' : '▶'}</Text>
                                <Text style={[styles.grupoTitulo, { color: c.text, flex: 1 }]} numberOfLines={1}>{ct.nombre}</Text>
                                <Text style={styles.grupoMeta}>{ct.modelos.length} {ct.modelos.length === 1 ? 'modelo' : 'modelos'}</Text>
                              </TouchableOpacity>
                              {abierta && ct.modelos.map(m => {
                                const img = (m.propiedad_imagenes ?? [])[0]
                                return (
                                  <TouchableOpacity
                                    key={m.id}
                                    style={[styles.modeloCard, { backgroundColor: c.card, borderColor: c.border, marginLeft: 8 }]}
                                    // La ficha de la app, igual que en cualquier otro
                                    // listado. Antes abría /ficha/<código>, que es la página
                                    // PÚBLICA del link para compartir: desde dentro de la app
                                    // es otra pantalla y sin las acciones del asesor.
                                    onPress={() => router.push({ pathname: '/(prospectador)/detalle-propiedad', params: { id: m.id } })}
                                    activeOpacity={0.85}
                                  >
                                    {img?.url ? (
                                      <ThumbImage url={img.thumb_url ?? img.url} style={styles.modeloImg} />
                                    ) : (
                                      <View style={[styles.modeloImg, styles.modeloImgPh]}><Text style={{ fontSize: 24 }}>🏠</Text></View>
                                    )}
                                    <View style={{ flex: 1 }}>
                                      <Text style={[styles.modeloTitulo, { color: c.text }]} numberOfLines={2}>{m.titulo}</Text>
                                      <Text style={styles.modeloPrecio}>{formatPrecio(m.precio)}</Text>
                                      {m.codigo ? <Text style={styles.modeloCodigo}>{m.codigo}</Text> : null}
                                    </View>
                                    <Text style={styles.modeloChevron}>›</Text>
                                  </TouchableOpacity>
                                )
                              })}
                            </View>
                          )
                        })}
                      </View>
                    ))}
                  </View>
                ))}
              </ScrollView>
            )
          ) : empresaGrupos.length === 0 ? (
            <View style={styles.empty}>
              <Text style={{ fontSize: 46, marginBottom: 10 }}>🏗️</Text>
              <Text style={[styles.emptyText, { color: c.textMute }]}>
                {busqueda ? 'Sin resultados para ese filtro.' : 'No hay propiedades de constructora aún.'}
              </Text>
            </View>
          ) : (
            <ScrollView contentContainerStyle={{ paddingBottom: 40 }} showsVerticalScrollIndicator={false} refreshControl={refreshControl}>
              {empresaGrupos.map(eg => {
                const empKey = `emp_${eg.empresa}`
                const empAbierta = abiertas[empKey] ?? busqueda.trim().length > 0
                return (
                  <View key={eg.empresa} style={{ marginBottom: 6 }}>
                    <TouchableOpacity
                      style={[styles.empresaHeader, { backgroundColor: '#1a6470' }]}
                      onPress={() => setAbiertas(s => ({ ...s, [empKey]: !empAbierta }))}
                      activeOpacity={0.85}
                    >
                      <Text style={styles.empresaChevron}>{empAbierta ? '▼' : '▶'}</Text>
                      <Text style={styles.empresaTitulo} numberOfLines={1}>{eg.empresa}</Text>
                      <Text style={styles.empresaMeta}>
                        {eg.desarrollos.length} {eg.desarrollos.length === 1 ? 'desarrollo' : 'desarrollos'} · {eg.total} {eg.total === 1 ? 'modelo' : 'modelos'}
                      </Text>
                    </TouchableOpacity>

                    {empAbierta && eg.desarrollos.map(d => {
                      const devKey = `dev_${eg.empresa}_${d.nombre}`
                      const devAbierta = abiertas[devKey] ?? busqueda.trim().length > 0
                      return (
                        <View key={devKey} style={{ paddingLeft: 12, marginTop: 4 }}>
                          <TouchableOpacity
                            style={[styles.grupoHeader, { backgroundColor: c.card, borderColor: '#c9a84c', borderWidth: 1.4 }]}
                            onPress={() => setAbiertas(s => ({ ...s, [devKey]: !devAbierta }))}
                            activeOpacity={0.8}
                          >
                            <Text style={[styles.grupoChevron, { color: '#c9a84c' }]}>{devAbierta ? '▼' : '▶'}</Text>
                            <View style={{ flex: 1 }}>
                              <Text style={[styles.grupoTitulo, { color: c.text }]} numberOfLines={1}>{d.nombre}</Text>
                              {d.ubicacion ? (
                                <Text style={[styles.grupoUbic, { color: c.textSub }]} numberOfLines={1}>📍 {d.ubicacion}</Text>
                              ) : null}
                            </View>
                            <Text style={styles.grupoMeta}>{d.modelos.length} {d.modelos.length === 1 ? 'modelo' : 'modelos'}</Text>
                          </TouchableOpacity>

                          {devAbierta && d.modelos.map((m) => {
                            const img = (m.propiedad_imagenes ?? [])[0]
                            return (
                              <TouchableOpacity
                                key={m.id}
                                style={[styles.modeloCard, { backgroundColor: c.card, borderColor: c.border, marginLeft: 8 }]}
                                onPress={() => router.push({ pathname: '/(prospectador)/detalle-propiedad', params: { id: m.id } })}
                                activeOpacity={0.85}
                              >
                                {img?.url ? (
                                  <ThumbImage url={img.thumb_url ?? img.url} style={styles.modeloImg} />
                                ) : (
                                  <View style={[styles.modeloImg, styles.modeloImgPh]}><Text style={{ fontSize: 24 }}>🏠</Text></View>
                                )}
                                <View style={{ flex: 1 }}>
                                  <Text style={[styles.modeloTitulo, { color: c.text }]} numberOfLines={2}>{m.titulo}</Text>
                                  <Text style={styles.modeloPrecio}>{formatPrecio(m.precio)}</Text>
                                  {m.codigo ? <Text style={styles.modeloCodigo}>{m.codigo}</Text> : null}
                                </View>
                                <Text style={styles.modeloChevron}>›</Text>
                              </TouchableOpacity>
                            )
                          })}
                        </View>
                      )
                    })}
                  </View>
                )
              })}
            </ScrollView>
          )}
        </>
      ) : (
        <>
          {/* Barra superior: búsqueda + botón nuevo */}
          <View style={styles.contactosTopRow}>
            <View style={[styles.searchBox, { flex: 1, backgroundColor: c.card, borderColor: c.border }]}>
              <Text style={styles.searchIcon}>🔍</Text>
              <TextInput
                style={[styles.searchInput, { color: c.text }]}
                placeholder="Buscar constructora o coordinador…"
                placeholderTextColor={c.textMute}
                value={busquedaContactos}
                onChangeText={setBusquedaContactos}
                autoCapitalize="none"
                autoCorrect={false}
              />
              {busquedaContactos.length > 0 && (
                <TouchableOpacity onPress={() => setBusquedaContactos('')}>
                  <Text style={[styles.clearBtn, { color: c.textMute }]}>✕</Text>
                </TouchableOpacity>
              )}
            </View>
            <TouchableOpacity style={styles.btnNuevoCircle} onPress={abrirNuevoContacto}>
              <Text style={styles.btnNuevoCircleTxt}>+</Text>
            </TouchableOpacity>
          </View>

          {loadingContactos ? (
            <ActivityIndicator color="#c9a84c" size="large" style={{ marginTop: 40 }} />
          ) : (() => {
            const q = normalizar(busquedaContactos.trim())
            const filtrados = contactos.filter(item =>
              !q ||
              normalizar(item.nombre).includes(q) ||
              normalizar(item.coordinador_nombre ?? '').includes(q) ||
              normalizar(item.cargo ?? '').includes(q) ||
              normalizar(item.email ?? '').includes(q)
            )
            if (contactos.length === 0) return (
              <View style={styles.empty}>
                <Text style={{ fontSize: 46, marginBottom: 10 }}>📋</Text>
                <Text style={[styles.emptyText, { color: c.textMute }]}>No hay contactos registrados aún.</Text>
                <TouchableOpacity style={styles.btnAdd} onPress={abrirNuevoContacto}>
                  <Text style={styles.btnAddText}>+ Agregar primero</Text>
                </TouchableOpacity>
              </View>
            )
            if (filtrados.length === 0) return (
              <View style={styles.empty}>
                <Text style={[styles.emptyText, { color: c.textMute }]}>Sin resultados para "{busquedaContactos}".</Text>
              </View>
            )
            return (
              <ScrollView contentContainerStyle={{ paddingBottom: 32, gap: 12 }} showsVerticalScrollIndicator={false} refreshControl={refreshControl}>
                <Text style={[styles.contactosCount, { color: c.textMute }]}>
                  {filtrados.length} {filtrados.length === 1 ? 'constructora' : 'constructoras'}
                </Text>
                {filtrados.map(item => (
                  <View key={item.id} style={[styles.contactoCard, { backgroundColor: c.card, borderColor: c.border }]}>
                    {/* Encabezado: empresa + acciones */}
                    <View style={styles.contactoHeaderRow}>
                      <View style={[styles.contactoIconBig, { backgroundColor: '#e8f4f0' }]}>
                        <Text style={{ fontSize: 24 }}>🏗️</Text>
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.contactoEmpresa, { color: c.text }]}>{item.nombre}</Text>
                        {item.cargo ? (
                          <Text style={[styles.contactoCargo, { color: '#1a6470' }]}>{item.cargo}</Text>
                        ) : null}
                      </View>
                      <View style={{ flexDirection: 'row', gap: 4 }}>
                        <TouchableOpacity style={styles.contactoAccionBtn} onPress={() => abrirEditarContacto(item)}>
                          <Text style={styles.contactoAccionIco}>✏️</Text>
                        </TouchableOpacity>
                        <TouchableOpacity style={styles.contactoAccionBtn} onPress={() => eliminarContacto(item)}>
                          <Text style={styles.contactoAccionIco}>🗑️</Text>
                        </TouchableOpacity>
                      </View>
                    </View>

                    {/* Datos del coordinador */}
                    {item.coordinador_nombre ? (
                      <View style={styles.contactoRow}>
                        <Text style={styles.contactoRowIco}>👤</Text>
                        <Text style={[styles.contactoRowTxt, { color: c.text }]}>{item.coordinador_nombre}</Text>
                      </View>
                    ) : null}

                    {/* Teléfono + botón WhatsApp */}
                    {item.telefono_contacto ? (
                      <View style={styles.contactoRow}>
                        <Text style={styles.contactoRowIco}>📞</Text>
                        <Text style={[styles.contactoRowTxt, { color: c.text, flex: 1 }]}>{item.telefono_contacto}</Text>
                        <TouchableOpacity
                          style={styles.contactoWaBtn}
                          onPress={() => {
                            const tel = item.telefono_contacto!.replace(/\D/g, '')
                            const nombre = item.coordinador_nombre ? ` con ${item.coordinador_nombre}` : ''
                            const txt = encodeURIComponent(`Hola${nombre}, soy de Valera. Me gustaría agendar una cita para presentar a un prospecto interesado en ${item.nombre}.`)
                            abrirChatWhatsApp(`https://wa.me/52${tel}?text=${txt}`)
                          }}
                        >
                          <Text style={styles.contactoWaTxt}>WhatsApp</Text>
                        </TouchableOpacity>
                      </View>
                    ) : (
                      <View style={styles.contactoRow}>
                        <Text style={styles.contactoRowIco}>📞</Text>
                        <Text style={styles.contactoFalta}>Sin teléfono de contacto</Text>
                      </View>
                    )}

                    {/* Email */}
                    {item.email ? (
                      <TouchableOpacity
                        style={styles.contactoRow}
                        onPress={() => Linking.openURL(`mailto:${item.email}`)}
                      >
                        <Text style={styles.contactoRowIco}>✉️</Text>
                        <Text style={[styles.contactoRowTxt, { color: '#1a6470', textDecorationLine: 'underline' }]}>{item.email}</Text>
                      </TouchableOpacity>
                    ) : null}

                    {/* Notas */}
                    {item.notas ? (
                      <View style={[styles.contactoNotas, { backgroundColor: c.bg }]}>
                        <Text style={[styles.contactoNotasTxt, { color: c.textMute }]}>{item.notas}</Text>
                      </View>
                    ) : null}
                  </View>
                ))}
              </ScrollView>
            )
          })()}
        </>
      )}

      {/* Modal agregar/editar contacto */}
      <Modal visible={modal} transparent animationType="slide" onRequestClose={() => setModal(false)}>
        <View style={styles.modalOverlay}>
          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={{ justifyContent: 'flex-end', flexGrow: 1 }}
            keyboardShouldPersistTaps="always"
          >
            <View style={[styles.modalBox, { backgroundColor: c.card }]}>
              <Text style={[styles.modalTitulo, { color: c.text }]}>
                {editando ? 'Editar constructora' : 'Nueva constructora'}
              </Text>

              <Text style={[styles.fieldLabel, { color: c.textSub }]}>Nombre de la constructora *</Text>
              <TextInput
                style={[styles.input, { backgroundColor: c.input, borderColor: c.inputBorder, color: c.inputText }]}
                value={form.nombre}
                onChangeText={v => setForm(f => ({ ...f, nombre: v }))}
                placeholder="Ej. Spacio Vitale"
                placeholderTextColor={c.placeholder}
                autoCapitalize="words"
              />

              <Text style={[styles.fieldLabel, { color: c.textSub }]}>Imagen de portada (URL)</Text>
              <TextInput
                style={[styles.input, { backgroundColor: c.input, borderColor: c.inputBorder, color: c.inputText }]}
                value={form.imagen_portada ?? ''}
                onChangeText={v => setForm(f => ({ ...f, imagen_portada: v }))}
                placeholder="https://… (foto del desarrollo)"
                placeholderTextColor={c.placeholder}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
              />

              {/* Reusar un contacto ya guardado: llena coordinador + teléfono (+
                  cargo/email) con un toque, sin reescribir el número cada vez. */}
              {contactosGuardados.length > 0 && (
                <>
                  <Text style={[styles.fieldLabel, { color: c.textSub }]}>Reusar un contacto guardado</Text>
                  <View style={styles.reusarWrap}>
                    {contactosGuardados.map(cg => (
                      <TouchableOpacity
                        key={cg.key}
                        style={[styles.reusarChip, { borderColor: c.border, backgroundColor: c.input }]}
                        onPress={() => setForm(f => ({
                          ...f,
                          coordinador_nombre: cg.coordinador,
                          telefono_contacto: cg.telefono,
                          cargo: cg.cargo ?? f.cargo,
                          email: cg.email ?? f.email,
                        }))}
                      >
                        <Text style={[styles.reusarChipTxt, { color: c.text }]} numberOfLines={1}>
                          👤 {cg.coordinador || 'Contacto'} · 📞 {cg.telefono}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </>
              )}

              <Text style={[styles.fieldLabel, { color: c.textSub }]}>Nombre del coordinador</Text>
              <TextInput
                style={[styles.input, { backgroundColor: c.input, borderColor: c.inputBorder, color: c.inputText }]}
                value={form.coordinador_nombre ?? ''}
                onChangeText={v => setForm(f => ({ ...f, coordinador_nombre: v }))}
                placeholder="Ej. Ana García"
                placeholderTextColor={c.placeholder}
                autoCapitalize="words"
              />

              <Text style={[styles.fieldLabel, { color: c.textSub }]}>Cargo</Text>
              <TextInput
                style={[styles.input, { backgroundColor: c.input, borderColor: c.inputBorder, color: c.inputText }]}
                value={form.cargo ?? ''}
                onChangeText={v => setForm(f => ({ ...f, cargo: v }))}
                placeholder="Ej. Coordinadora de ventas"
                placeholderTextColor={c.placeholder}
                autoCapitalize="sentences"
              />

              <Text style={[styles.fieldLabel, { color: c.textSub }]}>Teléfono (WhatsApp)</Text>
              <TextInput
                style={[styles.input, { backgroundColor: c.input, borderColor: c.inputBorder, color: c.inputText }]}
                value={form.telefono_contacto ?? ''}
                onChangeText={v => setForm(f => ({ ...f, telefono_contacto: v }))}
                placeholder="Ej. 4421234567"
                placeholderTextColor={c.placeholder}
                keyboardType="phone-pad"
              />

              <Text style={[styles.fieldLabel, { color: c.textSub }]}>Email</Text>
              <TextInput
                style={[styles.input, { backgroundColor: c.input, borderColor: c.inputBorder, color: c.inputText }]}
                value={form.email ?? ''}
                onChangeText={v => setForm(f => ({ ...f, email: v }))}
                placeholder="Ej. coordinacion@constructora.com"
                placeholderTextColor={c.placeholder}
                keyboardType="email-address"
                autoCapitalize="none"
              />

              <Text style={[styles.fieldLabel, { color: c.textSub }]}>Notas</Text>
              <TextInput
                style={[styles.input, styles.inputMultiline, { backgroundColor: c.input, borderColor: c.inputBorder, color: c.inputText }]}
                value={form.notas ?? ''}
                onChangeText={v => setForm(f => ({ ...f, notas: v }))}
                placeholder="Horario de atención, observaciones, etc."
                placeholderTextColor={c.placeholder}
                multiline
                numberOfLines={3}
                textAlignVertical="top"
              />

              <TouchableOpacity
                style={[styles.btnGuardar, guardando && { opacity: 0.5 }]}
                onPress={guardarContacto}
                disabled={guardando}
              >
                {guardando
                  ? <ActivityIndicator color="#000" />
                  : <Text style={styles.btnGuardarText}>Guardar</Text>
                }
              </TouchableOpacity>
              <TouchableOpacity style={styles.btnCancelar} onPress={() => setModal(false)}>
                <Text style={[styles.btnCancelarText, { color: c.textSub }]}>Cancelar</Text>
              </TouchableOpacity>
            </View>
          </ScrollView>
        </View>
      </Modal>

      {/* Modal agregar/editar desarrollo pendiente */}
      <Modal visible={modalPendiente} transparent animationType="slide" onRequestClose={() => setModalPendiente(false)}>
        <View style={styles.modalOverlay}>
          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={{ justifyContent: 'flex-end', flexGrow: 1 }}
            keyboardShouldPersistTaps="always"
          >
            <View style={[styles.modalBox, { backgroundColor: c.card }]}>
              <Text style={[styles.modalTitulo, { color: c.text }]}>
                {editandoPendiente ? 'Editar pendiente' : 'Nuevo desarrollo pendiente'}
              </Text>

              <Text style={[styles.fieldLabel, { color: c.textSub }]}>Nombre del desarrollo *</Text>
              <TextInput
                style={[styles.input, { backgroundColor: c.input, borderColor: c.inputBorder, color: c.inputText }]}
                value={formPendiente.nombre}
                onChangeText={v => setFormPendiente(f => ({ ...f, nombre: v }))}
                placeholder="Ej. Residencial Las Torres"
                placeholderTextColor={c.placeholder}
                autoCapitalize="words"
              />

              <Text style={[styles.fieldLabel, { color: c.textSub }]}>Constructora</Text>
              <TextInput
                style={[styles.input, { backgroundColor: c.input, borderColor: c.inputBorder, color: c.inputText }]}
                value={formPendiente.constructora ?? ''}
                onChangeText={v => setFormPendiente(f => ({ ...f, constructora: v }))}
                placeholder="Ej. Spacio Vitale"
                placeholderTextColor={c.placeholder}
                autoCapitalize="words"
              />

              <Text style={[styles.fieldLabel, { color: c.textSub }]}>Zona / ciudad</Text>
              <TextInput
                style={[styles.input, { backgroundColor: c.input, borderColor: c.inputBorder, color: c.inputText }]}
                value={formPendiente.zona ?? ''}
                onChangeText={v => setFormPendiente(f => ({ ...f, zona: v }))}
                placeholder="Ej. Querétaro, El Marqués"
                placeholderTextColor={c.placeholder}
                autoCapitalize="words"
              />

              <Text style={[styles.fieldLabel, { color: c.textSub }]}>Notas</Text>
              <TextInput
                style={[styles.input, styles.inputMultiline, { backgroundColor: c.input, borderColor: c.inputBorder, color: c.inputText }]}
                value={formPendiente.notas ?? ''}
                onChangeText={v => setFormPendiente(f => ({ ...f, notas: v }))}
                placeholder="Qué falta, con quién se habló, fecha estimada, etc."
                placeholderTextColor={c.placeholder}
                multiline
                numberOfLines={3}
                textAlignVertical="top"
              />

              <TouchableOpacity
                style={[styles.btnGuardar, guardandoPendiente && { opacity: 0.5 }]}
                onPress={guardarPendiente}
                disabled={guardandoPendiente}
              >
                {guardandoPendiente
                  ? <ActivityIndicator color="#000" />
                  : <Text style={styles.btnGuardarText}>Guardar</Text>
                }
              </TouchableOpacity>
              <TouchableOpacity style={styles.btnCancelar} onPress={() => setModalPendiente(false)}>
                <Text style={[styles.btnCancelarText, { color: c.textSub }]}>Cancelar</Text>
              </TouchableOpacity>
            </View>
          </ScrollView>
        </View>
      </Modal>
    </View>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, paddingHorizontal: 16, paddingTop: 8 },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 },
  toggleBtn: { backgroundColor: '#eef2f2', borderRadius: 20, paddingHorizontal: 14, paddingVertical: 8 },
  toggleBtnActivo: { backgroundColor: '#1a6470' },
  toggleBtnTxt: { fontSize: 12, fontWeight: '700', color: '#1a6470' },
  toggleBtnTxtActivo: { color: '#fff' },

  intro: { marginBottom: 12 },
  introTitle: { fontSize: 22, fontWeight: '900' },
  introSub: { fontSize: 12, marginTop: 3 },

  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', marginTop: 60, paddingHorizontal: 20, gap: 16 },
  emptyText: { fontSize: 14, textAlign: 'center', lineHeight: 21 },
  btnAdd: { backgroundColor: '#c9a84c', borderRadius: 10, paddingHorizontal: 20, paddingVertical: 12 },
  btnAddText: { color: '#000', fontWeight: '700' },

  searchBox: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, height: 42, marginBottom: 10,
  },
  searchIcon: { fontSize: 14 },
  searchInput: { flex: 1, fontSize: 14 },
  clearBtn: { fontSize: 16, paddingHorizontal: 4 },

  chipsWrap: { marginBottom: 10 },
  chipsRow: { gap: 8, paddingRight: 8 },
  chip: { borderWidth: 1, borderRadius: 18, paddingHorizontal: 12, paddingVertical: 7 },
  chipActivo: { backgroundColor: '#1a6470', borderColor: '#1a6470' },
  chipTxt: { fontSize: 12.5, fontWeight: '700' },

  zonaSectionHeader: {
    paddingVertical: 8, marginTop: 6, marginBottom: 4, borderBottomWidth: 1,
  },
  zonaSectionTitle: { fontSize: 15, fontWeight: '900' },
  zonaSectionMeta: { fontSize: 11.5, fontWeight: '600', marginTop: 2 },

  empresaHeader: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    borderRadius: 10, paddingHorizontal: 14, paddingVertical: 13, marginBottom: 4,
  },
  empresaChevron: { color: '#fff', fontSize: 13, fontWeight: '700', flexShrink: 0 },
  empresaTitulo: { flex: 1, color: '#fff', fontSize: 15, fontWeight: '800' },
  empresaMeta: { color: 'rgba(255,255,255,0.75)', fontSize: 11.5, fontWeight: '600', flexShrink: 0 },

  grupo: { marginBottom: 14 },
  grupoHeader: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    borderRadius: 10, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 11, marginBottom: 8,
  },
  grupoChevron: { fontSize: 12, fontWeight: '800' },
  grupoTitulo: { fontSize: 15, fontWeight: '800' },
  grupoUbic: { fontSize: 12, fontWeight: '600', marginTop: 2 },
  grupoMeta: { fontSize: 12, fontWeight: '700', color: '#1a6470' },
  zonaBanner: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10,
    borderRadius: 8, borderWidth: 1, borderLeftWidth: 4, borderLeftColor: '#0f4c81',
    paddingHorizontal: 12, paddingVertical: 8, marginBottom: 6,
  },
  zonaBannerTxt: { fontSize: 13.5, fontWeight: '800', flex: 1 },

  modeloCard: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    borderRadius: 12, borderWidth: 1, padding: 10, marginBottom: 8,
  },
  modeloImg: { width: 70, height: 70, borderRadius: 8, backgroundColor: '#e8f0f0' },
  modeloImgPh: { alignItems: 'center', justifyContent: 'center' },
  modeloTitulo: { fontSize: 14, fontWeight: '700', marginBottom: 2 },
  modeloPrecio: { fontSize: 14, fontWeight: '800', color: '#1a6470' },
  modeloCodigo: { fontSize: 11, color: '#aaa', marginTop: 2, fontWeight: '600' },
  modeloChevron: { fontSize: 26, color: '#c9a84c', fontWeight: '700' },

  contactosTopRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 10 },
  contactosCount: { fontSize: 12, fontWeight: '600', marginBottom: 4, paddingLeft: 2 },

  btnNuevoCircle: {
    width: 42, height: 42, borderRadius: 21,
    backgroundColor: '#c9a84c', alignItems: 'center', justifyContent: 'center',
    flexShrink: 0,
  },
  btnNuevoCircleTxt: { color: '#000', fontSize: 26, fontWeight: '700', lineHeight: 30 },

  contactoCard: {
    borderRadius: 14, borderWidth: 1, padding: 14, gap: 10,
  },
  contactoHeaderRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  contactoIconBig: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  contactoEmpresa: { fontSize: 16, fontWeight: '800' },
  contactoCargo: { fontSize: 12, fontWeight: '600', marginTop: 2 },

  contactoAccionBtn: { padding: 6 },
  contactoAccionIco: { fontSize: 18 },

  contactoRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  contactoRowIco: { fontSize: 16, flexShrink: 0 },
  contactoRowTxt: { fontSize: 14, flex: 1 },

  contactoWaBtn: {
    backgroundColor: '#25D366', borderRadius: 14,
    paddingHorizontal: 12, paddingVertical: 5, flexShrink: 0,
  },
  contactoWaTxt: { color: '#fff', fontSize: 12, fontWeight: '700' },

  contactoNotas: { borderRadius: 8, padding: 10 },
  contactoNotasTxt: { fontSize: 13, lineHeight: 19 },

  contactoFalta: { fontSize: 12, color: '#c0392b', fontWeight: '600' },

  estadoPendRow: { flexDirection: 'row', gap: 8, marginTop: 4 },
  estadoPendBtn: { flex: 1, borderRadius: 10, borderWidth: 1.5, paddingVertical: 8, alignItems: 'center' },
  estadoPendBtnTxt: { fontSize: 12.5, fontWeight: '800' },

  inputMultiline: { minHeight: 80 },

  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.7)', justifyContent: 'flex-end' },
  modalBox: { borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 24, gap: 4 },
  modalTitulo: { fontSize: 18, fontWeight: '800', marginBottom: 12 },
  fieldLabel: { fontSize: 12, fontWeight: '600', marginBottom: 4 },
  input: { borderRadius: 8, borderWidth: 1, padding: 12, fontSize: 14, marginBottom: 10 },
  reusarWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 10 },
  reusarChip: { borderWidth: 1, borderRadius: 16, paddingHorizontal: 10, paddingVertical: 6, maxWidth: '100%' },
  reusarChipTxt: { fontSize: 12, fontWeight: '600' },
  btnGuardar: { backgroundColor: '#c9a84c', borderRadius: 10, paddingVertical: 14, alignItems: 'center', marginTop: 8 },
  btnGuardarText: { color: '#000', fontWeight: '800', fontSize: 15 },
  btnCancelar: { paddingVertical: 12, alignItems: 'center' },
  btnCancelarText: { fontSize: 14 },
})

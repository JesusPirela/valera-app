import React, { useState, useMemo, useCallback } from 'react'
import {
  View, Text, ScrollView, TouchableOpacity, StyleSheet, Platform,
  Linking, ActivityIndicator, RefreshControl, Modal, TextInput, Alert, useWindowDimensions,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useFocusEffect, router, useLocalSearchParams } from 'expo-router'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { supabase } from '../../lib/supabase'
import { getUsuarioActual } from '../../lib/sesion'
import { useColors, useTheme } from '../../lib/ThemeContext'
import { registrarContacto, sincronizarMisionesDiarias } from '../../lib/gamification'
import { abrirWhatsApp } from './crm'
import PropietarioForm, { type DatosPropietario } from '../../components/PropietarioForm'
import CampaniasEmbudo from '../../components/CampaniasEmbudo'
import { ETAPA_BOT, etapaBot } from '../../lib/etapa-bot'
import { useLeadsNuevos, marcarLeadVisto, LEADS_NUEVOS_KEY } from '../../lib/leads-nuevos'

// Marca de "ya vistos" para el popup que molesta: al abrir esta tabla se
// registran todos los ids actuales como vistos, así el popup deja de insistir.
const SEEN_KEY = 'lc_seen_v1'
const META = 5 // meta de contactos (cadencia de 5 toques)

type Lead = {
  id: string
  nombre: string
  telefono: string
  zona_busqueda: string | null
  presupuesto: string | null
  estado: string | null
  notas: string | null
  wa_count: number | null
  call_count: number | null
  primer_contacto_at: string | null
  respuesta_cliente: boolean | null
  enviado_crm: boolean | null
  enviado_crm_at: string | null
  created_at: string
  // Todas las respuestas del formulario de Facebook, tal como llegaron. Es un
  // arreglo porque PostgREST devuelve así las tablas relacionadas, aunque en la
  // práctica cada cliente viene de un solo lead.
  leads_campania?: { extra: Record<string, string> | null }[] | null
}

type SortCol = 'nombre' | 'telefono' | 'zona' | 'presupuesto' | 'ingreso'
type Sort = { col: SortCol; dir: 'asc' | 'desc' }

// Parseo heurístico del presupuesto en texto libre → número, para ordenar.
function parsePresu(txt: string | null): number {
  if (!txt) return -1
  const limpio = txt.replace(/[,$]/g, ' ').toLowerCase()
  const m = limpio.match(/(\d+(?:\.\d+)?)\s*(m|k)?/)
  if (!m) return -1
  let n = parseFloat(m[1])
  if (m[2] === 'm' || n < 100) n *= 1_000_000
  else if (m[2] === 'k') n *= 1_000
  return n
}

// Las respuestas de la campaña vienen con guiones bajos y prefijos; se limpian
// para mostrarlas legibles ("zona_zona_sur_(milenio,...)" → "Zona sur (milenio,...)").
function prettyZona(z: string | null): string {
  if (!z) return '—'
  return z.split('|').map(part =>
    part.replace(/^zona_/, '').replace(/_/g, ' ').trim()
  ).filter(Boolean).map(t => t.charAt(0).toUpperCase() + t.slice(1)).join(', ')
}
function prettyPresu(p: string | null): string {
  if (!p) return '—'
  return p.replace(/_/g, ' ').trim()
}

/**
 * Lo que la persona contestó en el anuncio y NO cabe en las otras columnas:
 * recámaras, plazos, tipo de crédito... lo que cada campaña haya preguntado.
 *
 * Se descartan presupuesto y zona porque ya tienen columna propia, y el
 * nombre, teléfono y correo porque son los datos de contacto, no respuestas.
 *
 * Las preguntas de Facebook llegan como '¿cuántas_recámaras_buscas?' y las
 * respuestas como '3_recámaras'. Se limpian las dos para que se lean.
 */
function otrasRespuestas(lead: Lead): { pregunta: string; valor: string }[] {
  const extra = lead.leads_campania?.[0]?.extra
  if (!extra) return []
  const YA_TIENEN_COLUMNA = /presupuesto|zona|nombre|tel[eé]fono|phone|correo|email|full_name/i
  return Object.entries(extra)
    .filter(([pregunta, valor]) => valor && !YA_TIENEN_COLUMNA.test(pregunta))
    .map(([pregunta, valor]) => ({
      pregunta: pregunta.replace(/[¿?]/g, '').replace(/_/g, ' ').trim(),
      valor: valor.replace(/_/g, ' ').trim(),
    }))
}

function llamar(tel: string) { Linking.openURL(`tel:${tel}`) }
function fechaCorta(iso: string): string {
  try { return new Date(iso).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' }) } catch { return '' }
}
// Fecha de ingreso legible: "hoy 14:30", "ayer 09:12" o "12 ago 14:30".
function fechaIngreso(iso: string): string {
  try {
    const d = new Date(iso)
    const hora = d.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })
    const hoy = new Date(); const ayer = new Date(Date.now() - 86400000)
    const mismoDia = (a: Date, b: Date) => a.toDateString() === b.toDateString()
    if (mismoDia(d, hoy)) return `hoy ${hora}`
    if (mismoDia(d, ayer)) return `ayer ${hora}`
    return `${d.toLocaleDateString('es-MX', { day: 'numeric', month: 'short' })} ${hora}`
  } catch { return '' }
}

// Semáforo por lead: verde = atendido o recién llegado; amarillo = +20 min sin
// atender; rojo = +1 h sin atender. "Sin atender" = WhatsApp y Llamar en 0.
function semaforo(l: { wa_count: number | null; call_count: number | null; created_at: string }): { color: string; label: string } {
  const atendido = (l.wa_count ?? 0) > 0 || (l.call_count ?? 0) > 0
  if (atendido) return { color: '#16a34a', label: 'Atendido' }
  const mins = (Date.now() - new Date(l.created_at).getTime()) / 60000
  if (mins < 20) return { color: '#22c55e', label: 'Nuevo' }
  if (mins < 60) return { color: '#f59e0b', label: 'Apúrate (+20 min)' }
  return { color: '#ef4444', label: 'Urgente (+1 h sin atender)' }
}

// Normaliza para buscar sin importar acentos ni mayúsculas.
function normalizar(s: string | null): string {
  const acentos = new RegExp('[\\u0300-\\u036f]', 'g')
  return (s ?? '').toLowerCase().normalize('NFD').replace(acentos, '')
}

export default function LeadsCampania() {
  const c = useColors()
  const { darkMode } = useTheme()
  const qc = useQueryClient()
  // ?verUid=<id> → ver el CRM de campaña de OTRA persona, en solo lectura.
  const { verUid } = useLocalSearchParams<{ verUid?: string }>()
  const soloLectura = !!verUid
  // "🆕 Recién añadido": le acaban de llegar (del bot, del reparto o se lo pasaron).
  const { data: leadsNuevos } = useLeadsNuevos(!soloLectura)
  const nuevosSet = useMemo(() => new Set(soloLectura ? [] : leadsNuevos?.ids ?? []), [leadsNuevos, soloLectura])
  const TagNuevo = ({ id }: { id: string }) => nuevosSet.has(id) ? (
    <View style={{ backgroundColor: '#dc2626', borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, alignSelf: 'flex-start' }}>
      <Text style={{ color: '#fff', fontSize: 10.5, fontWeight: '800' }}>🆕 Recién añadido</Text>
    </View>
  ) : null
  const [sort, setSort] = useState<Sort>({ col: 'ingreso', dir: 'desc' })
  const [busqueda, setBusqueda] = useState('')
  const [tab, setTab] = useState<'activos' | 'historial' | 'campanias'>('activos')
  // En celular cada lead es una tarjeta (la tabla no cabe); en compu, la tabla.
  const movil = useWindowDimensions().width < 760
  const [notaModal, setNotaModal] = useState<{ id: string; nombre: string; value: string } | null>(null)
  const [guardandoNota, setGuardandoNota] = useState(false)

  const { data: leads = [], isLoading, refetch } = useQuery<Lead[]>({
    queryKey: ['leads-campania', verUid ?? 'mio'],
    queryFn: async () => {
      let respId = verUid
      if (!respId) {
        const { data: { user } } = await getUsuarioActual()
        if (!user) return []
        respId = user.id
      }
      const { data, error } = await supabase
        .from('clientes')
        .select('id, nombre, telefono, zona_busqueda, presupuesto, estado, notas, wa_count, call_count, primer_contacto_at, respuesta_cliente, enviado_crm, enviado_crm_at, created_at, leads_campania(extra)')
        // Las que vinieron de una campaña y las que se mandaron aquí a mano.
        .or('es_lead_campania.eq.true,en_bandeja_leads.eq.true')
        .eq('responsable_id', respId)
        .is('eliminado_at', null)
        .order('created_at', { ascending: false })
      if (error) throw error
      return data ?? []
    },
    staleTime: 1000 * 60 * 2,
  })

  const [refreshing, setRefreshing] = useState(false)
  const onPull = useCallback(async () => {
    setRefreshing(true)
    try { await refetch() } catch {} finally { setRefreshing(false) }
  }, [refetch])

  // Al entrar, marca todos los leads actuales como "vistos" para el popup.
  useFocusEffect(useCallback(() => {
    if (!leads.length) return
    AsyncStorage.getItem(SEEN_KEY).then(raw => {
      const seen: string[] = raw ? JSON.parse(raw) : []
      const merged = Array.from(new Set([...seen, ...leads.map(l => l.id)]))
      AsyncStorage.setItem(SEEN_KEY, JSON.stringify(merged)).catch(() => {})
    }).catch(() => {})
  }, [leads]))

  const activos = useMemo(() => leads.filter(l => !l.enviado_crm), [leads])
  const historial = useMemo(() => leads.filter(l => l.enviado_crm), [leads])

  const ordenados = useMemo(() => {
    const base = tab === 'activos' ? activos : historial
    const q = normalizar(busqueda.trim())
    const arr = q
      ? base.filter(l =>
          normalizar(l.nombre).includes(q) ||
          (l.telefono || '').includes(q) ||
          normalizar(prettyZona(l.zona_busqueda)).includes(q) ||
          normalizar(prettyPresu(l.presupuesto)).includes(q))
      : [...base]
    arr.sort((a, b) => {
      // Los recién añadidos siempre arriba.
      const na = nuevosSet.has(a.id) ? 1 : 0, nb = nuevosSet.has(b.id) ? 1 : 0
      if (na !== nb) return nb - na
      let cmp = 0
      if (sort.col === 'nombre') cmp = a.nombre.localeCompare(b.nombre, 'es')
      else if (sort.col === 'telefono') cmp = (a.telefono || '').localeCompare(b.telefono || '')
      else if (sort.col === 'zona') cmp = prettyZona(a.zona_busqueda).localeCompare(prettyZona(b.zona_busqueda), 'es')
      else if (sort.col === 'presupuesto') cmp = parsePresu(a.presupuesto) - parsePresu(b.presupuesto)
      else if (sort.col === 'ingreso') cmp = new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
      return sort.dir === 'asc' ? cmp : -cmp
    })
    return arr
  }, [activos, historial, tab, sort, busqueda, nuevosSet])

  // ── Bot de campañas: que el bot contacte a uno o a toda la lista ──────
  // (antes había una regla de "24 h sin que marques que contestó"; ahora el
  // bot solo escribe cuando alguien lo pide aquí).
  const idsVisibles = useMemo(() => ordenados.map(l => l.id), [ordenados])
  // ¿El bot ya lo contacta? Se busca por TELÉFONO (últimos 10 dígitos:
  // +524421234567 = 4421234567), aunque en la plática tenga otro nombre o sea
  // de otro asesor. Queda por id del lead.
  const { data: convsBot = {}, refetch: refetchBot } = useQuery<Record<string, { id: string; estado: string; pausado: boolean; asesor: string | null; respondio?: boolean }>>({
    queryKey: ['bot-convs-leads', idsVisibles.join(',')],
    enabled: idsVisibles.length > 0,
    staleTime: 60_000,
    queryFn: async () => {
      const t10 = (t: string | null) => (t ?? '').replace(/\D/g, '').slice(-10)
      const porId = new Map(leads.filter(l => idsVisibles.includes(l.id)).map(l => [l.id, t10(l.telefono)]))
      const tels = [...new Set([...porId.values()].filter(t => t.length === 10))]
      if (!tels.length) return {}
      const { data } = await supabase.functions.invoke('bot-campania', { body: { bot_por_telefono: tels } })
      const bot = (data?.bot ?? {}) as Record<string, { id: string; estado: string; pausado: boolean; asesor: string | null; respondio?: boolean }>
      const m: Record<string, { id: string; estado: string; pausado: boolean; asesor: string | null; respondio?: boolean }> = {}
      for (const [id, t] of porId) if (bot[t]) m[id] = bot[t]
      return m
    },
  })
  const [botEnviando, setBotEnviando] = useState<string | null>(null)
  // Mandar sus leads al bot: todos menos aliados (el servidor revisa que el lead sea suyo).
  const { data: esAdmin = false } = useQuery({
    queryKey: ['soy-admin'],
    staleTime: 10 * 60 * 1000,
    queryFn: async () => {
      const { data: { user } } = await getUsuarioActual()
      if (!user) return false
      const { data } = await supabase.from('profiles').select('role').eq('id', user.id).maybeSingle()
      return !!data?.role && !String(data.role).startsWith('aliado')
    },
  })
  const sinBot = useMemo(() => ordenados.filter(l => !convsBot[l.id]), [ordenados, convsBot])
  // Filtro "🤖 Con el bot": solo los que el bot ya está contactando.
  const [soloBot, setSoloBot] = useState(false)
  const conBot = useMemo(() => ordenados.filter(l => convsBot[l.id]).length, [ordenados, convsBot])
  const visibles = useMemo(() => soloBot ? ordenados.filter(l => convsBot[l.id]) : ordenados, [soloBot, ordenados, convsBot])
  // Etiqueta morada junto al nombre: qué está pasando con el bot.
  const ChipBot = ({ id }: { id: string }) => {
    const b = convsBot[id]
    if (!b) return null
    const et = ETAPA_BOT[etapaBot(b.estado, !!b.respondio)]
    const etapa = b.pausado ? 'lo atiende una persona' : `${et.icono} ${et.txt}${b.estado === 'asignado' && b.asesor ? ` de ${b.asesor.split(' ')[0]}` : ''}`
    const txt = `🤖 Este cliente ya lo está contactando el bot · ${etapa}`
    return (
      <TouchableOpacity onPress={() => router.push(`/(prospectador)/platica-bot?conv=${b.id}` as any)} hitSlop={6}
        style={{ backgroundColor: '#7c3aed', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4, alignSelf: 'flex-start', maxWidth: '100%' }}>
        <Text style={{ color: '#fff', fontSize: 11.5, fontWeight: '800' }} numberOfLines={2}>{txt} ›</Text>
      </TouchableOpacity>
    )
  }
  // Elegir cuáles mandar al bot (casillas). Solo cuentan los que siguen sin bot.
  const [elegidosBot, setElegidosBot] = useState<Set<string>>(new Set())
  const elegidosVivos = useMemo(() => sinBot.filter(l => elegidosBot.has(l.id)).map(l => l.id), [sinBot, elegidosBot])
  const toggleElegido = (id: string) => setElegidosBot(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n })
  const Casilla = ({ id }: { id: string }) => {
    const on = elegidosBot.has(id)
    return (
      <TouchableOpacity onPress={() => toggleElegido(id)} hitSlop={8} activeOpacity={0.7}
        style={{ width: 22, height: 22, borderRadius: 6, borderWidth: 2, borderColor: '#7c3aed', backgroundColor: on ? '#7c3aed' : 'transparent', alignItems: 'center', justifyContent: 'center' }}
        accessibilityLabel={on ? 'Quitar de los elegidos para el bot' : 'Elegir para mandar al bot'}>
        {on && <Ionicons name="checkmark" size={15} color="#fff" />}
      </TouchableOpacity>
    )
  }
  const avisarBot = (t: string, m: string) => Platform.OS === 'web' ? window.alert(`${t}\n\n${m}`) : Alert.alert(t, m)
  async function contactarConBot(ids: string[], etiqueta: string) {
    const ok = Platform.OS === 'web'
      ? window.confirm(`¿Que el bot le escriba por WhatsApp a ${etiqueta}?`)
      : await new Promise<boolean>(res => Alert.alert('Bot de campañas', `¿Que el bot le escriba por WhatsApp a ${etiqueta}?`, [{ text: 'Cancelar', style: 'cancel', onPress: () => res(false) }, { text: 'Sí, mándalo', onPress: () => res(true) }]))
    if (!ok) return
    let enviados = 0, ya = 0; const errores: string[] = []
    for (let i = 0; i < ids.length; i += 25) {
      setBotEnviando(`${Math.min(i + 25, ids.length)}/${ids.length}`)
      const { data, error } = await supabase.functions.invoke('bot-campania', { body: { contactar_clientes: ids.slice(i, i + 25) } })
      if (error || data?.error) { errores.push(data?.error ?? error?.message); break }
      enviados += data.enviados ?? 0; ya += data.yaContactados ?? 0; errores.push(...(data.errores ?? []))
    }
    setBotEnviando(null); refetchBot(); setElegidosBot(new Set())
    avisarBot(enviados ? `🤖 El bot ya le escribió a ${enviados}` : 'No se mandó ninguno',
      [ya ? `${ya} ya tenían plática con el bot.` : '', errores.length ? `Errores: ${errores.slice(0, 3).join(' · ')}` : '',
       enviados ? 'Cuando contesten, el bot los perfila y les agenda; te avisamos y se actualiza su ficha.' : ''].filter(Boolean).join('\n'))
  }
  const BOT_TXT: Record<string, string> = { pendiente: '⏳ Enviando', conversando: '💬 Platicando', listo: '✅ Listo', asignado: '✅ Te lo pasó', no_interesa: '✖ No le interesa', sin_respuesta: '… Sin respuesta' }

  function toggleSort(col: SortCol) {
    setSort(prev => prev.col === col
      ? { col, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
      : { col, dir: 'asc' })
  }

  // Actualiza un campo del lead en el caché (optimista) y en la BD.
  function patchLead(id: string, patch: Partial<Lead>) {
    if (soloLectura) return  // viendo el CRM de campaña de otro: no se edita
    qc.setQueryData<Lead[]>(['leads-campania', verUid ?? 'mio'], old =>
      (old ?? []).map(l => l.id === id ? { ...l, ...patch } : l))
    supabase.from('clientes').update(patch).eq('id', id).then(undefined, () => {})
    if (nuevosSet.has(id)) marcarLeadVisto(id).then(() => qc.invalidateQueries({ queryKey: LEADS_NUEVOS_KEY }))
  }

  // El reloj de 24h para el chatbot automático arranca en el PRIMER toque
  // (WhatsApp o llamada, lo que ocurra primero) — nunca se vuelve a mover en
  // toques siguientes, por eso solo se fija si todavía está vacío.
  function marcarPrimerContacto(l: Lead) {
    const yaHuboContacto = (l.wa_count ?? 0) > 0 || (l.call_count ?? 0) > 0
    if (!yaHuboContacto && !l.primer_contacto_at) {
      patchLead(l.id, { primer_contacto_at: new Date().toISOString() })
    }
  }

  // Apuntar el toque. Es lo único que de verdad tiene que pasar para que el
  // lead cuente como atendido: el semáforo, la cadencia de 5 y el reloj de 24h
  // del chatbot leen estos contadores, no si se abrió WhatsApp.
  function apuntarToque(l: Lead, canal: 'whatsapp' | 'llamada') {
    marcarPrimerContacto(l)
    patchLead(l.id, canal === 'whatsapp'
      ? { wa_count: (l.wa_count ?? 0) + 1 }
      : { call_count: (l.call_count ?? 0) + 1 })
    if (!soloLectura) getUsuarioActual().then(({ data: { user } }) => {
      if (user) registrarContacto(user.id, l.id, canal).catch(() => {})
    })
  }

  function contactarWhatsApp(l: Lead) {
    apuntarToque(l, 'whatsapp')
    abrirWhatsApp(l.telefono, l.nombre)
  }
  function contactarLlamada(l: Lead) {
    apuntarToque(l, 'llamada')
    llamar(l.telefono)
  }

  // "Ya lo contacté" — el mismo registro, sin abrir WhatsApp ni el teléfono.
  //
  // Nace de que al cliente muchas veces se le habla fuera de la app (desde
  // WhatsApp Web, o marcando directo del celular), y entonces había que volver
  // aquí y tocar el botón solo para que quedara apuntado. Eso abría otra vez
  // la conversación con el cliente, que es justo lo que no se quería.
  const [contactoManual, setContactoManual] = useState<Lead | null>(null)

  function confirmarContactoManual(canal: 'whatsapp' | 'llamada') {
    if (!contactoManual) return
    apuntarToque(contactoManual, canal)
    setContactoManual(null)
  }

  // Un rojo fijo no sirve: #b91c1c mide 6.5:1 sobre la tarjeta blanca pero
  // 2.6:1 sobre la oscura, y #f87171 justo al revés. Por eso depende del tema.
  const rojoQuitar = darkMode ? '#f87171' : '#b91c1c'

  // Quitar un toque: para cuando se tocó el botón por error.
  //
  // Hay que deshacer las TRES cosas que deja un toque, no solo el número: el
  // contador, la interacción (que es lo que cuenta para misiones y racha) y,
  // si no queda ningún toque, el reloj de 24 h del chatbot — si ese se
  // quedara puesto, seguiría corriendo por un contacto que nunca pasó.
  async function quitarToque(canal: 'whatsapp' | 'llamada') {
    const l = contactoManual
    if (!l || soloLectura) return
    const wa = canal === 'whatsapp' ? Math.max(0, (l.wa_count ?? 0) - 1) : (l.wa_count ?? 0)
    const call = canal === 'llamada' ? Math.max(0, (l.call_count ?? 0) - 1) : (l.call_count ?? 0)
    const patch: Partial<Lead> = canal === 'whatsapp' ? { wa_count: wa } : { call_count: call }
    if (wa === 0 && call === 0) patch.primer_contacto_at = null
    patchLead(l.id, patch)
    setContactoManual(null)

    const { data: { user } } = await getUsuarioActual()
    if (!user) return
    const tipo = canal === 'llamada' ? 'llamada' : 'mensaje'
    // La regla de la base deja a cada quien borrar sus propias interacciones,
    // así que esto no necesita función aparte.
    const { data: filas } = await supabase.from('interacciones')
      .select('id').eq('cliente_id', l.id).eq('user_id', user.id).eq('tipo', tipo)
      .order('created_at', { ascending: false }).limit(1)
    const idInter = filas?.[0]?.id
    if (idInter) await supabase.from('interacciones').delete().eq('id', idInter)
    // Las misiones se RECALCULAN desde la base, así que el avance baja solo.
    sincronizarMisionesDiarias(user.id).catch(() => {})
  }

  // Confirmación manual de respuesta — ni WhatsApp personal ni llamada pasan
  // por Twilio, así que no hay forma de detectarlo solo. Si en 24h nadie
  // marca "Sí" aquí, no pasa nada solo: el bot entra cuando alguien toca
  // "🤖 Contactar" o "Que el bot contacte a todos".
  function marcarRespuesta(l: Lead, respondio: boolean) {
    patchLead(l.id, { respuesta_cliente: respondio })
  }

  async function guardarNota() {
    if (!notaModal) return
    setGuardandoNota(true)
    const { id, value } = notaModal
    patchLead(id, { notas: value })
    setGuardandoNota(false)
    setNotaModal(null)
  }

  // El lead que se esta pasando a la cartera de propietarios, mientras se
  // completan los datos del inmueble que la campaña no trae.
  const [aPropietario, setAPropietario] = useState<Lead | null>(null)

  // Mandar un lead al CRM normal: aparece allá, sale de "Activos" y queda en
  // "Historial". El cliente NO se borra; solo se marca enviado_crm.
  function enviarACrm(l: Lead) {
    patchLead(l.id, { enviado_crm: true, enviado_crm_at: new Date().toISOString(), en_bandeja_leads: false } as any)
    qc.invalidateQueries({ queryKey: ['clientes'] }) // que el CRM normal lo tome
    // Ya es del asesor: el bot deja de escribirle (hasta que se lo devuelvan).
    if (!soloLectura) supabase.functions.invoke('bot-campania', { body: { pausar_cliente: l.id } }).then(() => refetchBot(), () => {})
  }
  // Pasarlo a la CARTERA DE PROPIETARIOS: es la misma ficha, marcada como
  // captación y con lo del inmueble. Sale de "Activos" igual que al mandarlo
  // al CRM de clientes, porque ya quedo clasificado.
  function enviarAPropietarios(l: Lead, datos: DatosPropietario) {
    patchLead(l.id, {
      tipo_operacion: 'captacion',
      prop_ubicacion: datos.prop_ubicacion,
      prop_operacion: datos.prop_operacion,
      propiedad_id: datos.propiedad_id,
      enviado_crm: true,
      enviado_crm_at: new Date().toISOString(),
      en_bandeja_leads: false,
    } as any)
    qc.invalidateQueries({ queryKey: ['clientes'] })
    setAPropietario(null)
  }

  // Deshacer: regresarlo al apartado de campaña (sale del CRM normal).
  function regresarACampania(l: Lead) {
    patchLead(l.id, { enviado_crm: false, enviado_crm_at: null })
    qc.invalidateQueries({ queryKey: ['clientes'] })
  }

  const FormPropietario = aPropietario ? (
    <PropietarioForm
      titulo="Mover a la cartera de propietarios"
      inicial={{ nombre: aPropietario.nombre, telefono: aPropietario.telefono }}
      // El nombre y el teléfono vienen del lead y no se editan aquí: si están
      // mal, se corrigen en el expediente.
      bloquearPersona
      onCerrar={() => setAPropietario(null)}
      onGuardar={(datos) => enviarAPropietarios(aPropietario, datos)}
    />
  ) : null

  const HeaderCell = ({ col, label, w }: { col: SortCol; label: string; w: number }) => (
    <TouchableOpacity style={[styles.th, { width: w }]} onPress={() => toggleSort(col)} activeOpacity={0.7}>
      <Text style={[styles.thTxt, { color: '#fff' }]} numberOfLines={1}>{label}</Text>
      {sort.col === col && (
        <Ionicons name={sort.dir === 'asc' ? 'caret-up' : 'caret-down'} size={11} color="#fff" style={{ marginLeft: 2 }} />
      )}
    </TouchableOpacity>
  )

  // Botón de acción con contador n/5.
  const AccionBtn = ({ icon, color, count, onPress }: {
    icon: any; color: string; count: number; onPress: () => void
  }) => {
    const done = count >= META
    return (
      <TouchableOpacity style={styles.actBtn} onPress={onPress} activeOpacity={0.7}>
        <Ionicons name={icon} size={24} color={color} />
        <View style={[styles.contador, done && styles.contadorDone]}>
          <Text style={[styles.contadorTxt, done && { color: '#fff' }]}>{count}/{META}</Text>
        </View>
      </TouchableOpacity>
    )
  }

  // ── Tarjeta de un lead (celular) ─────────────────────────────────────
  const irDetalle = (l: Lead) => router.push(`/(prospectador)/detalle-cliente?id=${l.id}` as any)
  const tarjetaMovil = (l: Lead) => {
    const sem = semaforo(l)
    const bot = convsBot[l.id]
    const datos = [prettyZona(l.zona_busqueda), prettyPresu(l.presupuesto)].filter(x => x && x !== '—')
    // Botón redondo de icono con una palabra abajo (como los de una app de celular).
    const Redondo = ({ icon, color, txt, onPress, badge, punto, off }: { icon: any; color: string; txt: string; onPress: () => void; badge?: string; punto?: boolean; off?: boolean }) => (
      <TouchableOpacity style={[styles.mBtn, off && { opacity: 0.4 }]} onPress={onPress} disabled={off} activeOpacity={0.7}>
        <View style={[styles.mCirculo, { backgroundColor: color + '1f' }]}>
          <Ionicons name={icon} size={22} color={color} />
          {!!badge && <View style={[styles.mBadge, { backgroundColor: color }]}><Text style={styles.mBadgeTxt}>{badge}</Text></View>}
          {punto && <View style={[styles.mPunto, { backgroundColor: color, borderColor: c.card }]} />}
        </View>
        <Text style={[styles.mBtnTxt, { color: c.textMute }]} numberOfLines={1}>{txt}</Text>
      </TouchableOpacity>
    )
    return (
      <View key={l.id} style={[styles.mCard, { backgroundColor: c.card, borderColor: elegidosBot.has(l.id) ? '#7c3aed' : c.border }]}>
        <View style={[styles.mFila, { gap: 10 }]}>
        {tab === 'activos' && !bot && esAdmin && !soloLectura && <Casilla id={l.id} />}
        <TouchableOpacity activeOpacity={0.7} onPress={() => irDetalle(l)} style={[styles.mFila, { flex: 1 }]}>
          <View style={[styles.mAvatar, { backgroundColor: sem.color + '26' }]}>
            <Text style={{ color: sem.color, fontWeight: '900', fontSize: 15 }}>
              {(l.nombre ?? '?').trim().split(/\s+/).slice(0, 2).map(w => w[0]?.toUpperCase() ?? '').join('')}
            </Text>
            <View style={[styles.mSem, { backgroundColor: sem.color, borderColor: c.card }]} />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={[styles.mNombre, { color: c.text }]} numberOfLines={1}>{l.nombre}</Text>
            <TagNuevo id={l.id} />
            <Text style={[styles.mSub, { color: c.textMute }]} numberOfLines={1}>{fechaIngreso(l.created_at)}</Text>
            {!!bot && <View style={{ marginTop: 4 }}><ChipBot id={l.id} /></View>}
          </View>
          <Ionicons name="chevron-forward" size={18} color={c.textMute} />
        </TouchableOpacity>
        </View>

        {datos.length > 0 && (
          <View style={[styles.mFila, { gap: 6 }]}>
            {datos.map(d => (
              <View key={d} style={[styles.mChip, { backgroundColor: c.bg, flexShrink: 1 }]}><Text style={[styles.mChipTxt, { color: c.textSub }]} numberOfLines={1}>{d}</Text></View>
            ))}
          </View>
        )}

        {/* La nota, a la vista (tocarla la edita) */}
        {!!l.notas && (
          <TouchableOpacity style={styles.mNotaVisible} onPress={() => setNotaModal({ id: l.id, nombre: l.nombre, value: l.notas ?? '' })} activeOpacity={0.75}>
            <Ionicons name="document-text" size={14} color="#92400e" />
            <Text style={styles.mNotaTxt} numberOfLines={3}>{l.notas}</Text>
          </TouchableOpacity>
        )}

        {tab === 'activos' ? (
          <>
            <View style={styles.mBotones}>
              <Redondo icon="logo-whatsapp" color="#16a34a" txt="WhatsApp" badge={`${l.wa_count ?? 0}/${META}`} onPress={() => contactarWhatsApp(l)} />
              <Redondo icon="call" color="#2563eb" txt="Llamar" badge={`${l.call_count ?? 0}/${META}`} onPress={() => contactarLlamada(l)} />
              <Redondo icon="checkmark-done" color="#0f766e" txt="Contacté" onPress={() => setContactoManual(l)} off={soloLectura} />
              {bot
                ? <Redondo icon="chatbubbles" color="#7c3aed" txt={bot.pausado ? 'Tomada' : 'Bot'} punto onPress={() => router.push(`/(prospectador)/platica-bot?conv=${bot.id}` as any)} />
                : <Redondo icon="sparkles" color="#7c3aed" txt="Bot" onPress={() => contactarConBot([l.id], l.nombre)} off={!esAdmin || soloLectura || !!botEnviando} />}
              <Redondo icon="create-outline" color="#b45309" txt="Nota" onPress={() => setNotaModal({ id: l.id, nombre: l.nombre, value: l.notas ?? '' })} />
            </View>

            <View style={[styles.mFila, { gap: 8, flexWrap: 'wrap', rowGap: 10 }]}>
              {/* ¿Contestó? como un solo control redondo */}
              <View style={[styles.mSegmento, { borderColor: c.border }]}>
                <Text style={[styles.mSegTxt, { color: c.textMute }]}>¿Contestó?</Text>
                <TouchableOpacity style={[styles.mSeg, l.respuesta_cliente === true && { backgroundColor: '#16a34a' }]} onPress={() => marcarRespuesta(l, true)}>
                  <Text style={[styles.mPillTxt, { color: l.respuesta_cliente === true ? '#fff' : c.text }]}>Sí</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[styles.mSeg, l.respuesta_cliente === false && { backgroundColor: '#dc2626' }]} onPress={() => marcarRespuesta(l, false)}>
                  <Text style={[styles.mPillTxt, { color: l.respuesta_cliente === false ? '#fff' : c.text }]}>No</Text>
                </TouchableOpacity>
              </View>
            </View>

            {/* Sacarlo de esta lista: o es un cliente que busca, o es un propietario */}
            <View style={[styles.mFila, { gap: 8 }]}>
              <TouchableOpacity style={[styles.mMandar, { backgroundColor: '#7c3aed' }]} onPress={() => enviarACrm(l)} activeOpacity={0.85}>
                <Ionicons name="person-add" size={15} color="#fff" />
                <Text style={styles.mMandarTxt} numberOfLines={1}>A mis clientes</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.mMandar, { backgroundColor: '#8a5a1f' }]} onPress={() => setAPropietario(l)} activeOpacity={0.85}>
                <Ionicons name="home" size={15} color="#fff" />
                <Text style={styles.mMandarTxt} numberOfLines={1}>Es propietario</Text>
              </TouchableOpacity>
            </View>
          </>
        ) : (
          <View style={[styles.mFila, { gap: 10 }]}>
            <Text style={styles.enviadoTxt}>✓ En tu CRM</Text>
            {l.enviado_crm_at ? <Text style={[styles.mSub, { color: c.textMute, flex: 1 }]}>{fechaCorta(l.enviado_crm_at)}</Text> : <View style={{ flex: 1 }} />}
            <TouchableOpacity style={[styles.mSiNo, { borderColor: c.border }]} onPress={() => regresarACampania(l)}>
              <Text style={[styles.mPillTxt, { color: c.text }]}>Deshacer</Text>
            </TouchableOpacity>
          </View>
        )}
      </View>
    )
  }

  return (
    <View style={[styles.container, { backgroundColor: c.bg }]}>
      {soloLectura && (
        <View style={styles.roBanner}><Text style={styles.roBannerTxt}>👁 CRM de campaña de otra persona — solo lectura</Text></View>
      )}
      <View style={styles.headerBar}>
        <Text style={[styles.title, { color: c.text }]}>📣 Leads de campaña</Text>
        {!movil && <View style={styles.subRow}>
          <Text style={[styles.sub, { color: c.textMute }]}>
            {tab === 'activos'
              ? (movil ? `${activos.length} por atender · los más nuevos arriba` : `${activos.length} por atender · toca un encabezado para ordenar`)
              : tab === 'campanias'
                ? 'Qué campaña funcionó mejor · toca una para ver sus leads'
                : `${historial.length} enviados a tu CRM normal`}
          </Text>
          {!(sort.col === 'ingreso' && sort.dir === 'desc') && (
            <TouchableOpacity style={styles.limpiarBtn} onPress={() => setSort({ col: 'ingreso', dir: 'desc' })} activeOpacity={0.8}>
              <Ionicons name="refresh" size={13} color="#7c3aed" />
              <Text style={styles.limpiarTxt}>Limpiar orden</Text>
            </TouchableOpacity>
          )}
        </View>}

        {/* Pestañas: activos (por atender) / historial (ya enviados al CRM) */}
        <View style={styles.tabs}>
          <TouchableOpacity style={[styles.tabBtn, tab === 'activos' && styles.tabBtnOn]} onPress={() => setTab('activos')} activeOpacity={0.8}>
            <Text style={[styles.tabTxt, { color: tab === 'activos' ? '#fff' : c.textMute }]} numberOfLines={1}>{movil ? `Por atender · ${activos.length}` : `Por atender (${activos.length})`}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.tabBtn, tab === 'historial' && styles.tabBtnOn]} onPress={() => setTab('historial')} activeOpacity={0.8}>
            <Text style={[styles.tabTxt, { color: tab === 'historial' ? '#fff' : c.textMute }]} numberOfLines={1}>{movil ? `En CRM · ${historial.length}` : `Enviados al CRM (${historial.length})`}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.tabBtn, tab === 'campanias' && styles.tabBtnOn]} onPress={() => setTab('campanias')} activeOpacity={0.8}>
            <Text style={[styles.tabTxt, { color: tab === 'campanias' ? '#fff' : c.textMute }]} numberOfLines={1}>{movil ? '📊 Campañas' : '📊 Por campaña'}</Text>
          </TouchableOpacity>
        </View>

        {leads.length > 0 && tab !== 'campanias' && (
          <View style={[styles.searchWrap, { backgroundColor: c.card, borderColor: c.border }]}>
            <Ionicons name="search-outline" size={16} color={c.textMute} style={{ marginRight: 8 }} />
            <TextInput
              style={[styles.searchInput, { color: c.text }]}
              placeholder={movil ? 'Buscar nombre, teléfono, zona…' : 'Buscar por nombre, teléfono, zona o presupuesto…'}
              placeholderTextColor={c.textMute}
              value={busqueda}
              onChangeText={setBusqueda}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
            />
            {busqueda.length > 0 && (
              <TouchableOpacity onPress={() => setBusqueda('')} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                <Ionicons name="close-circle" size={17} color={c.textMute} />
              </TouchableOpacity>
            )}
          </View>
        )}

        {tab !== 'campanias' && conBot > 0 && (
          <TouchableOpacity onPress={() => setSoloBot(v => !v)} activeOpacity={0.8}
            style={[styles.botTodos, { backgroundColor: soloBot ? '#7c3aed' : 'rgba(124,58,237,0.12)' }]}>
            <Text style={[styles.enviarTxt, { color: soloBot ? '#fff' : '#7c3aed' }]}>
              {soloBot ? `✓ Viendo solo los que tiene el bot (${conBot}) · ver todos` : `🤖 Ver solo los que está contactando el bot (${conBot})`}
            </Text>
          </TouchableOpacity>
        )}
        {esAdmin && tab === 'activos' && ordenados.length > 0 && sinBot.length === 0 && (
          <View style={[styles.botTodos, { backgroundColor: 'rgba(124,58,237,0.12)' }]}>
            <Text style={[styles.enviarTxt, { color: '#7c3aed' }]}>🤖 Todos ya están con el bot</Text>
          </View>
        )}
        {esAdmin && !soloLectura && tab === 'activos' && elegidosVivos.length > 0 && (
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
            <TouchableOpacity style={[styles.botTodos, { flex: 1 }]} disabled={!!botEnviando}
              onPress={() => contactarConBot(elegidosVivos, `${elegidosVivos.length} lead${elegidosVivos.length === 1 ? '' : 's'} elegido${elegidosVivos.length === 1 ? '' : 's'}`)}>
              <Text style={styles.enviarTxt}>{botEnviando ? `🤖 Mandando… ${botEnviando}` : `🤖 Mandar al bot los elegidos (${elegidosVivos.length})`}</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => setElegidosBot(new Set())} style={[styles.botTodos, { backgroundColor: c.card, borderWidth: 1, borderColor: c.border }]}>
              <Text style={[styles.enviarTxt, { color: c.textSub }]}>Quitar</Text>
            </TouchableOpacity>
          </View>
        )}
        {esAdmin && tab === 'activos' && sinBot.length > 0 && elegidosVivos.length === 0 && (
          <TouchableOpacity style={styles.botTodos} disabled={!!botEnviando}
            onPress={() => contactarConBot(sinBot.map(l => l.id), `${sinBot.length} lead${sinBot.length === 1 ? '' : 's'}${busqueda ? ' (los de esta búsqueda)' : ''}`)}>
            {botEnviando
              ? <Text style={styles.enviarTxt}>🤖 Mandando… {botEnviando}</Text>
              : <Text style={styles.enviarTxt}>{movil ? `🤖 Bot a todos (${sinBot.length}) · o marca las casillas` : `🤖 Que el bot contacte a todos (${sinBot.length}) · o marca las casillas para elegir`}</Text>}
          </TouchableOpacity>
        )}
        {movil && leads.length > 0 && tab !== 'campanias' && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingTop: 10 }}>
            {([['ingreso', 'Recientes'], ['nombre', 'Nombre'], ['presupuesto', 'Presupuesto'], ['zona', 'Zona']] as [SortCol, string][]).map(([k, t]) => {
              const on = sort.col === k
              return (
                <TouchableOpacity key={k} onPress={() => toggleSort(k)}
                  style={[styles.mOrden, { borderColor: on ? '#7c3aed' : c.border, backgroundColor: on ? '#7c3aed1f' : 'transparent' }]}>
                  <Text style={{ color: on ? '#7c3aed' : c.textMute, fontWeight: '700', fontSize: 12 }}>{t}{on ? (sort.dir === 'asc' ? ' ↑' : ' ↓') : ''}</Text>
                </TouchableOpacity>
              )
            })}
          </ScrollView>
        )}
        {!movil && leads.length > 0 && tab === 'activos' && (
          <View style={styles.legend}>
            <View style={styles.legendItem}><View style={[styles.legendDot, { backgroundColor: '#22c55e' }]} /><Text style={[styles.legendTxt, { color: c.textMute }]}>{movil ? 'Nuevo' : 'Nuevo / atendido'}</Text></View>
            <View style={styles.legendItem}><View style={[styles.legendDot, { backgroundColor: '#f59e0b' }]} /><Text style={[styles.legendTxt, { color: c.textMute }]}>{movil ? '+20 min' : '+20 min sin atender'}</Text></View>
            <View style={styles.legendItem}><View style={[styles.legendDot, { backgroundColor: '#ef4444' }]} /><Text style={[styles.legendTxt, { color: c.textMute }]}>{movil ? '+1 h' : '+1 h sin atender'}</Text></View>
          </View>
        )}
      </View>

      {tab === 'campanias' ? (
        <CampaniasEmbudo verUid={verUid} />
      ) : isLoading ? (
        <ActivityIndicator size="large" color="#7c3aed" style={{ marginTop: 40 }} />
      ) : leads.length === 0 ? (
        <View style={styles.empty}>
          <Text style={{ fontSize: 34 }}>📭</Text>
          <Text style={[styles.emptyTxt, { color: c.textMute }]}>Aún no tienes leads de campaña asignados.</Text>
        </View>
      ) : (
        // Scroll VERTICAL por fuera y HORIZONTAL por dentro. Antes estaba al
        // revés (vertical anidado dentro del horizontal), y los gestos se
        // peleaban: la tabla no subía ni bajaba.
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={styles.vScrollContent}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onPull} />}
        >
          {movil ? (
            <View style={{ paddingHorizontal: 12, paddingTop: 4, gap: 12 }}>
              {visibles.length === 0 && (
                <Text style={[styles.emptyTxt, { color: c.textMute, textAlign: 'center', marginTop: 24 }]}>
                  {busqueda ? `Sin resultados para “${busqueda}”.` : tab === 'activos' ? 'No tienes leads por atender 🎉' : 'Aún no has enviado ninguno a tu CRM normal.'}
                </Text>
              )}
              {visibles.map(tarjetaMovil)}
            </View>
          ) : (
          <ScrollView horizontal showsHorizontalScrollIndicator contentContainerStyle={styles.hScrollContent}>
            <View style={[styles.tableCard, { borderColor: c.border, backgroundColor: c.card }]}>
              {/* Encabezado — orden: Nombre · Teléfono · Zona · Presupuesto */}
              <View style={styles.headRow}>
                <HeaderCell col="nombre" label="Nombre" w={200} />
                <HeaderCell col="telefono" label="Teléfono" w={128} />
                <HeaderCell col="zona" label="Zona" w={165} />
                <HeaderCell col="presupuesto" label="Presupuesto" w={120} />
                <View style={[styles.th, { width: 180 }]}><Text style={[styles.thTxt, { color: '#fff' }]}>Lo que contestó</Text></View>
                <HeaderCell col="ingreso" label="Ingresó" w={118} />
                <View style={[styles.th, { width: 92 }]}><Text style={[styles.thTxt, { color: '#fff' }]}>WhatsApp</Text></View>
                <View style={[styles.th, { width: 88 }]}><Text style={[styles.thTxt, { color: '#fff' }]}>Llamar</Text></View>
                <View style={[styles.th, { width: 136 }]}><Text style={[styles.thTxt, { color: '#fff' }]}>Ya lo contacté</Text></View>
                <View style={[styles.th, { width: 104 }]}><Text style={[styles.thTxt, { color: '#fff' }]}>¿Te contestó?</Text></View>
                <View style={[styles.th, { width: 112 }]}><Text style={[styles.thTxt, { color: '#fff' }]}>🤖 Bot</Text></View>
                <View style={[styles.th, { width: 122 }]}><Text style={[styles.thTxt, { color: '#fff' }]}>Notas</Text></View>
                <View style={[styles.th, { width: 160 }]}><Text style={[styles.thTxt, { color: '#fff' }]}>{tab === 'activos' ? 'Mandar al CRM' : 'Enviado'}</Text></View>
              </View>

              {/* Filas */}
              {visibles.length === 0 && (
                <View style={{ padding: 24, alignItems: 'center' }}>
                  <Text style={[styles.emptyTxt, { color: c.textMute }]}>
                    {busqueda ? `Sin resultados para “${busqueda}”.`
                      : tab === 'activos' ? 'No tienes leads por atender 🎉'
                      : 'Aún no has enviado ninguno a tu CRM normal.'}
                  </Text>
                </View>
              )}
              {visibles.map((l, i) => (
                <View key={l.id} style={[styles.tr, { backgroundColor: i % 2 === 0 ? c.card : c.bg2, borderColor: c.border }]}>
                  <TouchableOpacity style={[styles.td, { width: 200 }]} onPress={() => router.push(`/(prospectador)/detalle-cliente?id=${l.id}` as any)}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <View style={[styles.semDot, { backgroundColor: semaforo(l).color }]} />
                      <Text style={[styles.tdTxt, { color: c.text, fontWeight: '700', flex: 1 }]} numberOfLines={2}>{l.nombre}</Text>
                    </View>
                    {nuevosSet.has(l.id) && <View style={{ marginTop: 4, marginLeft: 16 }}><TagNuevo id={l.id} /></View>}
                    {!!convsBot[l.id] && <View style={{ marginTop: 4, marginLeft: 16 }}><ChipBot id={l.id} /></View>}
                  </TouchableOpacity>
                  <TouchableOpacity style={[styles.td, { width: 128 }]} onPress={() => router.push(`/(prospectador)/detalle-cliente?id=${l.id}` as any)}>
                    <Text style={[styles.tdTxt, { color: c.textSub }]} numberOfLines={1}>{l.telefono}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={[styles.td, { width: 165 }]} onPress={() => router.push(`/(prospectador)/detalle-cliente?id=${l.id}` as any)}>
                    <Text style={[styles.tdTxt, { color: c.textSub }]} numberOfLines={2}>{prettyZona(l.zona_busqueda)}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={[styles.td, { width: 120 }]} onPress={() => router.push(`/(prospectador)/detalle-cliente?id=${l.id}` as any)}>
                    <Text style={[styles.tdTxt, { color: c.textSub }]} numberOfLines={2}>{prettyPresu(l.presupuesto)}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={[styles.td, { width: 180 }]} onPress={() => router.push(`/(prospectador)/detalle-cliente?id=${l.id}` as any)}>
                    {otrasRespuestas(l).length === 0 ? (
                      <Text style={[styles.tdTxt, { color: c.textMute }]}>—</Text>
                    ) : otrasRespuestas(l).map(r => (
                      // La pregunta va arriba en chico y la respuesta debajo:
                      // cada campaña pregunta cosas distintas, así que sin la
                      // pregunta un "3 recámaras" suelto no se entiende.
                      <View key={r.pregunta} style={{ marginBottom: 3 }}>
                        <Text style={[styles.respPregunta, { color: c.textMute }]} numberOfLines={1}>{r.pregunta}</Text>
                        <Text style={[styles.tdTxt, { color: c.textSub }]} numberOfLines={2}>{r.valor}</Text>
                      </View>
                    ))}
                  </TouchableOpacity>
                  <TouchableOpacity style={[styles.td, { width: 118 }]} onPress={() => router.push(`/(prospectador)/detalle-cliente?id=${l.id}` as any)}>
                    <Text style={[styles.tdTxt, { color: c.textSub }]} numberOfLines={1}>{fechaIngreso(l.created_at)}</Text>
                  </TouchableOpacity>
                  <View style={[styles.td, { width: 92, alignItems: 'center' }]}>
                    <AccionBtn icon="logo-whatsapp" color="#16a34a" count={l.wa_count ?? 0} onPress={() => contactarWhatsApp(l)} />
                  </View>
                  <View style={[styles.td, { width: 88, alignItems: 'center' }]}>
                    <AccionBtn icon="call" color="#2563eb" count={l.call_count ?? 0} onPress={() => contactarLlamada(l)} />
                  </View>
                  <View style={[styles.td, { width: 136, alignItems: 'center' }]}>
                    <TouchableOpacity
                      style={[styles.yaBtn, soloLectura && { opacity: 0.4 }]}
                      onPress={() => setContactoManual(l)}
                      disabled={soloLectura}
                      activeOpacity={0.8}
                      accessibilityLabel={`Apuntar que ya contacté a ${l.nombre}, sin abrir WhatsApp`}
                    >
                      <Ionicons name="checkmark-circle" size={15} color="#fff" />
                      <Text style={styles.yaBtnTxt} numberOfLines={1}>Ya lo contacté</Text>
                    </TouchableOpacity>
                  </View>
                  <View style={[styles.td, { width: 104, alignItems: 'center' }]}>
                    <View style={styles.respuestaRow}>
                      <TouchableOpacity
                        style={[styles.respBtn, l.respuesta_cliente === true && styles.respBtnSiOn]}
                        onPress={() => marcarRespuesta(l, true)}
                        activeOpacity={0.75}
                      >
                        <Text style={[styles.respBtnTxt, l.respuesta_cliente === true && { color: '#fff' }]}>Sí</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[styles.respBtn, l.respuesta_cliente === false && styles.respBtnNoOn]}
                        onPress={() => marcarRespuesta(l, false)}
                        activeOpacity={0.75}
                      >
                        <Text style={[styles.respBtnTxt, l.respuesta_cliente === false && { color: '#fff' }]}>No</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                  <View style={[styles.td, { width: 112, alignItems: 'center' }]}>
                    {convsBot[l.id] ? (
                      <TouchableOpacity onPress={() => router.push(`/(prospectador)/platica-bot?conv=${convsBot[l.id].id}` as any)}>
                        <Text style={[styles.tdTxt, { color: '#7c3aed', fontWeight: '700', textAlign: 'center' }]}>
                          {convsBot[l.id].pausado ? '✋ Tomada' : BOT_TXT[convsBot[l.id].estado] ?? convsBot[l.id].estado}
                        </Text>
                        <Text style={{ color: c.textMute, fontSize: 10, textAlign: 'center' }}>ver plática</Text>
                      </TouchableOpacity>
                    ) : !esAdmin ? (
                      <Text style={[styles.tdTxt, { color: c.textMute }]}>—</Text>
                    ) : (
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        {!soloLectura && <Casilla id={l.id} />}
                        <TouchableOpacity style={[styles.enviarBtn, { backgroundColor: '#7c3aed', paddingHorizontal: 7 }]} disabled={!!botEnviando}
                          onPress={() => contactarConBot([l.id], l.nombre)} activeOpacity={0.85}>
                          <Text style={styles.enviarTxt} numberOfLines={1}>🤖 Ya</Text>
                        </TouchableOpacity>
                      </View>
                    )}
                  </View>
                  <View style={[styles.td, { width: 122 }]}>
                    <TouchableOpacity
                      style={[styles.notaBtn, { borderColor: c.border, backgroundColor: c.bg }]}
                      onPress={() => setNotaModal({ id: l.id, nombre: l.nombre, value: l.notas ?? '' })}
                      activeOpacity={0.7}
                    >
                      {l.notas ? (
                        <Text style={[styles.notaTxt, { color: c.textSub }]} numberOfLines={2}>{l.notas}</Text>
                      ) : (
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                          <Ionicons name="create-outline" size={15} color="#7c3aed" />
                          <Text style={styles.notaAdd}>Agregar nota</Text>
                        </View>
                      )}
                    </TouchableOpacity>
                  </View>
                  <View style={[styles.td, { width: 160, alignItems: 'center' }]}>
                    {tab === 'activos' ? (
                      <View style={{ gap: 6, alignItems: 'stretch' }}>
                        <TouchableOpacity style={styles.enviarBtn} onPress={() => enviarACrm(l)} activeOpacity={0.85}>
                          <Ionicons name="arrow-redo" size={15} color="#fff" />
                          <Text style={styles.enviarTxt}>A clientes</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[styles.enviarBtn, { backgroundColor: '#8a5a1f' }]}
                          onPress={() => setAPropietario(l)}
                          activeOpacity={0.85}
                        >
                          <Ionicons name="home" size={15} color="#fff" />
                          <Text style={styles.enviarTxt}>A propietarios</Text>
                        </TouchableOpacity>
                      </View>
                    ) : (
                      <View style={{ alignItems: 'center', gap: 3 }}>
                        <Text style={styles.enviadoTxt}>✓ En tu CRM</Text>
                        {l.enviado_crm_at ? <Text style={[styles.enviadoFecha, { color: c.textMute }]}>{fechaCorta(l.enviado_crm_at)}</Text> : null}
                        <TouchableOpacity onPress={() => regresarACampania(l)} hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}>
                          <Text style={styles.deshacerTxt}>Deshacer</Text>
                        </TouchableOpacity>
                      </View>
                    )}
                  </View>
                </View>
              ))}
            </View>
          </ScrollView>
          )}
        </ScrollView>
      )}

      {/* "Ya lo contacté": se pregunta por dónde, porque WhatsApp y llamada
          son contadores distintos y el semáforo los lee por separado. */}
      <Modal visible={!!contactoManual} transparent animationType="fade" onRequestClose={() => setContactoManual(null)}>
        <View style={styles.modalBg}>
          <View style={[styles.modalCard, { backgroundColor: c.card }]}>
            <Text style={[styles.modalTit, { color: c.text }]}>
              ¿Cómo contactaste a {contactoManual?.nombre}?
            </Text>
            <Text style={[styles.modalSub, { color: c.textMute }]}>
              Queda apuntado igual que si lo hubieras hecho desde la app. No se le
              manda nada al cliente.
            </Text>
            <TouchableOpacity
              style={[styles.medioBtn, { borderColor: '#16a34a', backgroundColor: c.bg }]}
              onPress={() => confirmarContactoManual('whatsapp')}
              activeOpacity={0.8}
            >
              <Ionicons name="logo-whatsapp" size={20} color="#16a34a" />
              <Text style={[styles.medioTxt, { color: c.text }]}>Por WhatsApp o mensaje</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.medioBtn, { borderColor: '#2563eb', backgroundColor: c.bg }]}
              onPress={() => confirmarContactoManual('llamada')}
              activeOpacity={0.8}
            >
              <Ionicons name="call" size={20} color="#2563eb" />
              <Text style={[styles.medioTxt, { color: c.text }]}>Por llamada</Text>
            </TouchableOpacity>
            {/* Deshacer. Va aquí y no como botón aparte en la tabla porque es
                el mismo sitio donde se apuntó: quien se equivocó vuelve a
                tocar el mismo botón. Y sirve siempre, no solo justo después. */}
            {((contactoManual?.wa_count ?? 0) > 0 || (contactoManual?.call_count ?? 0) > 0) ? (
              <View style={[styles.errorZona, { borderTopColor: c.border }]}>
                <Text style={[styles.errorTit, { color: c.textSub }]}>
                  ¿Le diste por error? Lleva{' '}
                  {(contactoManual?.wa_count ?? 0) > 0 ? `${contactoManual?.wa_count} por WhatsApp` : ''}
                  {(contactoManual?.wa_count ?? 0) > 0 && (contactoManual?.call_count ?? 0) > 0 ? ' y ' : ''}
                  {(contactoManual?.call_count ?? 0) > 0 ? `${contactoManual?.call_count} ${contactoManual?.call_count === 1 ? 'llamada' : 'llamadas'}` : ''}.
                </Text>
                {(contactoManual?.wa_count ?? 0) > 0 ? (
                  <TouchableOpacity style={styles.quitarBtn} onPress={() => quitarToque('whatsapp')} activeOpacity={0.7}>
                    <Ionicons name="arrow-undo" size={15} color={rojoQuitar} />
                    <Text style={[styles.quitarTxt, { color: rojoQuitar }]}>Quitar uno de WhatsApp</Text>
                  </TouchableOpacity>
                ) : null}
                {(contactoManual?.call_count ?? 0) > 0 ? (
                  <TouchableOpacity style={styles.quitarBtn} onPress={() => quitarToque('llamada')} activeOpacity={0.7}>
                    <Ionicons name="arrow-undo" size={15} color={rojoQuitar} />
                    <Text style={[styles.quitarTxt, { color: rojoQuitar }]}>Quitar una llamada</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            ) : null}
            <TouchableOpacity style={styles.medioCancelar} onPress={() => setContactoManual(null)}>
              <Text style={[styles.modalBtnTxt, { color: c.textSub }]}>Cancelar</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Modal de notas */}
      <Modal visible={!!notaModal} transparent animationType="fade" onRequestClose={() => setNotaModal(null)}>
        <View style={styles.modalBg}>
          <View style={[styles.modalCard, { backgroundColor: c.card }]}>
            <Text style={[styles.modalTit, { color: c.text }]}>Nota — {notaModal?.nombre}</Text>
            <TextInput
              style={[styles.modalInput, { color: c.text, borderColor: c.border, backgroundColor: c.bg }]}
              value={notaModal?.value ?? ''}
              onChangeText={t => setNotaModal(m => m ? { ...m, value: t } : m)}
              placeholder="Escribe una nota sobre este lead…"
              placeholderTextColor={c.textMute}
              multiline
              autoFocus
            />
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
              <TouchableOpacity style={[styles.modalBtn, { backgroundColor: c.border, flex: 1 }]} onPress={() => setNotaModal(null)}>
                <Text style={[styles.modalBtnTxt, { color: c.text }]}>Cancelar</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.modalBtn, { backgroundColor: '#7c3aed', flex: 1 }]} onPress={guardarNota} disabled={guardandoNota}>
                {guardandoNota ? <ActivityIndicator color="#fff" /> : <Text style={[styles.modalBtnTxt, { color: '#fff' }]}>Guardar</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {FormPropietario}
    </View>
  )
}

const styles = StyleSheet.create({
  botTodos: { backgroundColor: '#7c3aed', borderRadius: 999, paddingVertical: 12, alignItems: 'center', marginTop: 10 },
  // Celular
  mCard: { borderWidth: 1, borderRadius: 24, padding: 14, gap: 12, shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 10, shadowOffset: { width: 0, height: 3 }, elevation: 2 },
  mFila: { flexDirection: 'row', alignItems: 'center' },
  mAvatar: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center', marginRight: 12 },
  mSem: { position: 'absolute', right: -1, bottom: -1, width: 14, height: 14, borderRadius: 7, borderWidth: 2 },
  mNombre: { fontSize: 17, fontWeight: '800' },
  mSub: { fontSize: 13, lineHeight: 18 },
  mChip: { borderRadius: 999, paddingHorizontal: 12, paddingVertical: 5, maxWidth: '100%' },
  mChipTxt: { fontSize: 12, fontWeight: '600' },
  mResp: { borderRadius: 16, paddingHorizontal: 12, paddingVertical: 8, gap: 3 },
  mAccion: { flex: 1, borderRadius: 18, paddingVertical: 10, alignItems: 'center', gap: 2, minHeight: 68, justifyContent: 'center' },
  mAccionTxt: { fontSize: 12, fontWeight: '800', textAlign: 'center' },
  mCuenta: { fontSize: 10, fontWeight: '700', opacity: 0.8 },
  mPill: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 16, paddingVertical: 8, minHeight: 38, justifyContent: 'center' },
  mPillTxt: { fontSize: 13, fontWeight: '800' },
  mNota: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 10 },
  mMandar: { flex: 1, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', borderRadius: 999, paddingHorizontal: 10, height: 44 },
  mNotaVisible: { flexDirection: 'row', gap: 8, alignItems: 'flex-start', backgroundColor: '#fef3c7', borderRadius: 16, paddingHorizontal: 12, paddingVertical: 9 },
  mNotaTxt: { color: '#78350f', fontSize: 13, lineHeight: 18, flex: 1 },
  mMandarTxt: { color: '#fff', fontWeight: '800', fontSize: 14 },
  mOrden: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 6 },
  mBotones: { flexDirection: 'row', justifyContent: 'space-between' },
  mBtn: { alignItems: 'center', gap: 4, width: 60 },
  mCirculo: { width: 50, height: 50, borderRadius: 25, alignItems: 'center', justifyContent: 'center' },
  mBtnTxt: { fontSize: 11, fontWeight: '700' },
  mBadge: { position: 'absolute', top: -5, right: -9, borderRadius: 999, paddingHorizontal: 5, paddingVertical: 1 },
  mBadgeTxt: { color: '#fff', fontSize: 9, fontWeight: '900' },
  mPunto: { position: 'absolute', top: 1, right: 1, width: 12, height: 12, borderRadius: 6, borderWidth: 2 },
  mSegmento: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 999, padding: 3, gap: 2 },
  mSegTxt: { fontSize: 12, fontWeight: '700', paddingHorizontal: 8 },
  mSeg: { borderRadius: 999, paddingHorizontal: 12, height: 32, justifyContent: 'center' },
  mSiNo: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 14, height: 36, justifyContent: 'center' },
  mMandarIcono: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  container: { flex: 1 },
  roBanner: { backgroundColor: '#1a6470', paddingVertical: 9, paddingHorizontal: 14, alignItems: 'center' },
  roBannerTxt: { color: '#fff', fontWeight: '800', fontSize: 13 },
  headerBar: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 8, width: '100%', maxWidth: 1052, alignSelf: 'center' },
  title: { fontSize: 22, fontWeight: '900' },
  subRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 4, gap: 10, flexWrap: 'wrap' },
  sub: { fontSize: 12, flex: 1 },
  limpiarBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#f3e8ff', borderRadius: 16, paddingHorizontal: 10, paddingVertical: 6 },
  limpiarTxt: { fontSize: 12, fontWeight: '800', color: '#7c3aed' },
  tabs: { flexDirection: 'row', gap: 8, marginTop: 12 },
  tabBtn: { flex: 1, paddingVertical: 10, paddingHorizontal: 6, borderRadius: 999, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(124,58,237,0.10)' },
  tabBtnOn: { backgroundColor: '#7c3aed' },
  tabTxt: { fontSize: 13, fontWeight: '800' },
  enviarBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: '#7c3aed', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9 },
  enviarTxt: { color: '#fff', fontSize: 13, fontWeight: '800' },
  // Blanco sobre #0f766e: 5.5:1, igual en claro y en oscuro porque el botón
  // lleva su propio fondo y no depende del de la fila.
  yaBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: '#0f766e', borderRadius: 10, paddingHorizontal: 10, paddingVertical: 9 },
  yaBtnTxt: { color: '#fff', fontSize: 12.5, fontWeight: '800' },
  enviadoTxt: { fontSize: 13, fontWeight: '800', color: '#16a34a' },
  enviadoFecha: { fontSize: 11 },
  deshacerTxt: { fontSize: 12, fontWeight: '700', color: '#7c3aed', textDecorationLine: 'underline' },
  searchWrap: { flexDirection: 'row', alignItems: 'center', marginTop: 10, borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: Platform.OS === 'web' ? 10 : 8 },
  searchInput: { flex: 1, fontSize: 15, ...(Platform.OS === 'web' ? { outlineStyle: 'none' } as any : {}) },
  vScrollContent: { paddingBottom: 40 },
  hScrollContent: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: 16, paddingBottom: 24 },
  tableCard: {
    alignSelf: 'center', marginTop: 4, borderRadius: 14, overflow: 'hidden', borderWidth: 1,
    ...Platform.select({ web: { boxShadow: '0 4px 18px rgba(0,0,0,0.10)' } as any, default: { elevation: 3 } }),
  },
  headRow: { flexDirection: 'row', backgroundColor: '#7c3aed' },
  th: { paddingVertical: 15, paddingHorizontal: 11, flexDirection: 'row', alignItems: 'center' },
  thTxt: { fontSize: 13.5, fontWeight: '800' },
  tr: { flexDirection: 'row', borderBottomWidth: StyleSheet.hairlineWidth, alignItems: 'stretch', minHeight: 64 },
  td: { paddingVertical: 14, paddingHorizontal: 11, justifyContent: 'center' },
  tdTxt: { fontSize: 15, lineHeight: 20 },
  // La pregunta va más chica y en versalitas para que la respuesta resalte:
  // en la columna caben varias preguntas y conviene distinguirlas de un vistazo.
  respPregunta: { fontSize: 10, lineHeight: 13, textTransform: 'uppercase', letterSpacing: 0.3, fontWeight: '700' },
  semDot: { width: 13, height: 13, borderRadius: 7 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 14, marginTop: 10 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  legendDot: { width: 11, height: 11, borderRadius: 6 },
  legendTxt: { fontSize: 12, fontWeight: '600' },
  actBtn: { alignItems: 'center', gap: 4, paddingVertical: 4 },
  contador: { backgroundColor: '#ede9fe', borderRadius: 9, paddingHorizontal: 7, paddingVertical: 2, minWidth: 34, alignItems: 'center' },
  contadorDone: { backgroundColor: '#16a34a' },
  contadorTxt: { fontSize: 12, fontWeight: '800', color: '#7c3aed' },
  respuestaRow: { flexDirection: 'row', gap: 6 },
  respBtn: { borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6, minWidth: 36, alignItems: 'center' },
  respBtnSiOn: { backgroundColor: '#16a34a', borderColor: '#16a34a' },
  respBtnNoOn: { backgroundColor: '#ef4444', borderColor: '#ef4444' },
  respBtnTxt: { fontSize: 12.5, fontWeight: '800', color: '#64748b' },
  notaBtn: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 8, minHeight: 40, justifyContent: 'center' },
  notaTxt: { fontSize: 13, lineHeight: 17 },
  notaAdd: { fontSize: 13, fontWeight: '700', color: '#7c3aed' },
  empty: { alignItems: 'center', justifyContent: 'center', marginTop: 60, gap: 10, paddingHorizontal: 30 },
  emptyTxt: { fontSize: 14, textAlign: 'center' },
  modalBg: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'center', justifyContent: 'center', padding: 24 },
  modalCard: { width: '100%', maxWidth: 420, borderRadius: 18, padding: 20 },
  modalTit: { fontSize: 16, fontWeight: '800', marginBottom: 12 },
  modalSub: { fontSize: 13, lineHeight: 18, marginTop: -6, marginBottom: 14 },
  medioBtn: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1.5, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 13, marginBottom: 10 },
  medioTxt: { fontSize: 14.5, fontWeight: '700' },
  medioCancelar: { alignItems: 'center', paddingVertical: 10, marginTop: 2 },
  errorZona: { borderTopWidth: 1, marginTop: 6, paddingTop: 12, gap: 8 },
  errorTit: { fontSize: 12.5, lineHeight: 17 },
  quitarBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 7 },
  // El color lo pone el componente según el tema (ver rojoQuitar).
  quitarTxt: { fontSize: 13.5, fontWeight: '700' },
  modalInput: { borderWidth: 1, borderRadius: 10, padding: 12, fontSize: 15, minHeight: 110, textAlignVertical: 'top' },
  modalBtn: { borderRadius: 10, paddingVertical: 13, alignItems: 'center' },
  modalBtnTxt: { fontSize: 15, fontWeight: '800' },
})

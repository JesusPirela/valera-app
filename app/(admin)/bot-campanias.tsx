// Bot de campañas (admin/supervisor).
//
// Lista de campañas → cada campaña abre SU embudo, por etapas del bot:
//   📋 Leads        — leads de la campaña que el bot todavía no tiene: se
//                     eligen (uno, varios o todos) y el bot les escribe.
//   🤖 Sin contactar — ya están con el bot pero no les ha escrito.
//   💬 Platicando    — el bot está en plática con ellos.
//   ✅ Listos        — perfilados / con cita / pidieron asesor: se asignan a
//                     un asesor (le llegan al CRM y un aviso por WhatsApp).
//   👤 En CRM        — ya asignados.
//   ✖ Descartados   — no les interesa o no contestaron.
// Se ve como embudo en columnas (tipo tablero) o como lista por etapa.
// También se elige el asesor automático: cada lead listo le llega solo.
import { createElement, useCallback, useEffect, useMemo, useState } from 'react'
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator, Modal, Switch, Alert, Platform,
  useWindowDimensions, TextInput,
} from 'react-native'
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { supabase } from '../../lib/supabase'
import { useColors } from '../../lib/ThemeContext'
import { abrirWhatsApp } from '../../lib/abrir-whatsapp'
import { TarjetaConsumoIA } from '../../components/ConsumoIABot'
import { ESTADOS } from '../(prospectador)/crm'
import { respondioDeVerdad } from '../../lib/etapa-bot'

const TEAL = '#1a6470'
const VERDE = '#16a34a'
const MORADO = '#7c3aed'
type Camp = { id: string; nombre: string; estado: string | null; modo_bot: boolean; bot_asesor_auto: string | null; bot_pool_id: string | null }
type Pool = { id: string; nombre: string; miembros: string[] }
type Conv = {
  id: string; lead_id?: string; nombre: string | null; telefono: string | null; estado: string; motivo_listo: string | null
  perfil: Record<string, unknown>; cita: { texto?: string } | null; mensajes: { rol: string; texto: string }[]
  asignado_a: string | null; cliente_id: string | null; updated_at: string; listo_at: string | null; simulacion: boolean; bot_pausado?: boolean
}
type LeadC = { id: string; nombre: string | null; telefono: string | null; cliente_id: string | null; lead_created_at: string | null; ad_set: string | null; cli?: { estado: string | null; responsable_id: string | null } }
type Asesor = { id: string; nombre: string }
type Etapa = 'leads' | 'pendiente' | 'esperando' | 'conversando' | 'listo' | 'asignado' | 'descartado'

const ETAPAS: { k: Etapa; txt: string; icono: string; color: string; ayuda: string }[] = [
  { k: 'leads', txt: 'Leads', icono: '📋', color: '#475569', ayuda: 'Aún no los tiene el bot. Elígelos y el bot les escribe.' },
  { k: 'pendiente', txt: 'Sin contactar', icono: '🤖', color: '#64748b', ayuda: 'El bot los tiene, pero no les ha escrito.' },
  { k: 'esperando', txt: 'Esperando respuesta', icono: '⏳', color: '#d97706', ayuda: 'El bot ya les escribió pero todavía no contestan. Les llegan los recordatorios automáticos.' },
  { k: 'conversando', txt: 'Platicando', icono: '💬', color: '#0284c7', ayuda: 'Ya contestaron y el bot está platicando con ellos. Al quedar perfilados o con cita pasan solos al CRM del asesor.' },
  { k: 'asignado', txt: 'En CRM', icono: '👤', color: MORADO, ayuda: 'Ya están en el CRM de un asesor.' },
  { k: 'descartado', txt: 'Descartados', icono: '✖', color: '#dc2626', ayuda: 'No les interesa o no contestaron.' },
]
// "Listos" ya no es columna: con asesor automático pasan solos al CRM; si la
// campaña no tiene, se quedan en Platicando con su botón de Asignar.
const etapaDe = (estado: string): Etapa =>
  estado === 'no_interesa' || estado === 'sin_respuesta' ? 'descartado' : estado === 'listo' ? 'conversando' : (estado as Etapa)
// Platicando se parte en dos: los que ya contestaron alguna vez y los que el
// bot ya les escribió pero nunca han respondido.
// (El "Completé el formulario…" automático de Facebook no cuenta como respuesta.)
const etapaDeConv = (v: { estado: string; mensajes?: { rol: string; texto?: string }[] | null }): Etapa => {
  const e = etapaDe(v.estado)
  if (e === 'conversando' && !respondioDeVerdad(v.mensajes)) return 'esperando'
  return e
}
const MOTIVO: Record<string, string> = { perfilado: '🧾 Perfilado', cita: '📅 Cita por confirmar', pidio_asesor: '🙋 Pidió asesor' }

const avisar = (t: string, m: string) => Platform.OS === 'web' ? window.alert(`${t}\n\n${m}`) : Alert.alert(t, m)
const confirmar = (t: string, m: string, si = 'Sí') => Platform.OS === 'web'
  ? Promise.resolve(window.confirm(`${t}\n\n${m}`))
  : new Promise<boolean>(r => Alert.alert(t, m, [{ text: 'Cancelar', style: 'cancel', onPress: () => r(false) }, { text: si, onPress: () => r(true) }]))
const dinero = (n: unknown) => Number(n) > 0 ? `$${Number(n).toLocaleString('es-MX')}` : null
const iniciales = (n: string | null) => (n ?? '?').trim().split(/\s+/).slice(0, 2).map(x => x[0]?.toUpperCase() ?? '').join('') || '?'
const hace = (iso: string | null) => {
  if (!iso) return ''
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000)
  if (m < 60) return `hace ${Math.max(m, 1)} min`
  const h = Math.round(m / 60)
  if (h < 24) return `hace ${h} h`
  return new Date(iso).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' })
}
export default function BotCampanias() {
  const c = useColors()
  const { width } = useWindowDimensions()
  const ancho = width >= 900
  const angosto = width < 520
  const { camp: campParam } = useLocalSearchParams<{ camp?: string }>()
  const [camps, setCamps] = useState<Camp[]>([])
  const [sel, setSel] = useState<string | null>(campParam ?? null)
  const [conteos, setConteos] = useState<Record<string, Record<string, number>>>({})
  const [leadsPorCamp, setLeadsPorCamp] = useState<Record<string, number>>({})
  const [convs, setConvs] = useState<Conv[]>([])
  const [leads, setLeads] = useState<LeadC[]>([])
  const [asesores, setAsesores] = useState<Asesor[]>([])
  const [vista, setVista] = useState<'embudo' | 'lista'>(ancho ? 'embudo' : 'lista')
  const [etapa, setEtapa] = useState<Etapa>('leads')
  const [cargando, setCargando] = useState(true)
  const [config, setConfig] = useState(false)
  const [elegidos, setElegidos] = useState<Set<string>>(new Set())   // listos a asignar
  const [leadsSel, setLeadsSel] = useState<Set<string>>(new Set())   // leads a mandar al bot
  const [alCrm, setAlCrm] = useState<Set<string>>(new Set())   // pláticas a pasar ya al CRM de su asesor
  // Arrastrar y soltar (en la web, como el tablero de citas): un lead a las
  // columnas del bot = que el bot lo contacte; una plática a "En CRM" = pasarla
  // al CRM de su asesor.
  const [arrastrando, setArrastrando] = useState<{ tipo: 'lead' | 'conv'; id: string } | null>(null)
  const [sobre, setSobre] = useState<Etapa | null>(null)
  const [picker, setPicker] = useState<null | 'asignar' | 'auto'>(null)
  const [pools, setPools] = useState<Pool[]>([])
  // Editar quién está en una pool (sacar a alguien temporalmente y regresarlo).
  // Peso = cuántas veces aparece en la pool (×2 recibe el doble que ×1).
  const [editPool, setEditPool] = useState<{ pool: Pool; peso: Record<string, number> } | null>(null)
  const pesosDe = (p: Pool) => p.miembros.reduce((m, id) => ({ ...m, [id]: (m[id] ?? 0) + 1 }), {} as Record<string, number>)
  const totalPool = (e: { peso: Record<string, number> } | null) => Object.values(e?.peso ?? {}).filter(v => v > 0).length
  async function guardarPool() {
    if (!editPool) return
    const miembros = Object.entries(editPool.peso).flatMap(([id, n]) => Array(Math.max(0, n)).fill(id))
    const { error } = await supabase.from('bot_pools').update({ miembros }).eq('id', editPool.pool.id)
    if (error) return avisar('No se pudo guardar', error.message)
    setEditPool(null); cargar()
  }
  const [contactar, setContactar] = useState<Conv | null>(null)
  const [trabajando, setTrabajando] = useState(false)
  const [buscar, setBuscar] = useState('')
  const [filtroAsesor, setFiltroAsesor] = useState<string | null>(null)   // null = todos · 'sin' = sin asesor
  const [miRol, setMiRol] = useState<string | null>(null)
  useEffect(() => {
    supabase.auth.getUser().then(async ({ data }) => {
      if (!data.user) return
      const { data: pf } = await supabase.from('profiles').select('role').eq('id', data.user.id).maybeSingle()
      setMiRol(pf?.role ?? null)
    })
  }, [])
  // Admin y gerencia: "En CRM" los lleva al CRM.
  const veCrm = miRol === 'admin' || miRol === 'gerente'
  // "Abrir el CRM": un CRM armado solo con los clientes de esta campaña que ya
  // están con un asesor (los que el bot pasó y los que la pool repartió al llegar).
  const [crmAbierto, setCrmAbierto] = useState(false)
  const [crmFilas, setCrmFilas] = useState<{ conv: Conv; cli: { id: string; nombre: string; telefono: string | null; estado: string | null; responsable_id: string | null } | null }[]>([])
  const [crmCargando, setCrmCargando] = useState(false)
  async function irAlCrm() {
    setCrmAbierto(true); setCrmCargando(true)
    const conCliente = convs.filter(v => v.cliente_id)
    const ids = conCliente.map(v => v.cliente_id!) as string[]
    const cli: Record<string, any> = {}
    for (let i = 0; i < ids.length; i += 200) {
      const { data } = await supabase.from('clientes').select('id, nombre, telefono, estado, responsable_id').in('id', ids.slice(i, i + 200))
      for (const x of (data ?? []) as any[]) cli[x.id] = x
    }
    setCrmFilas(conCliente.map(v => ({ conv: v, cli: cli[v.cliente_id!] ?? null })))
    setCrmCargando(false)
  }
  const crmPorAsesor = useMemo(() => {
    const m = new Map<string, typeof crmFilas>()
    for (const f of crmFilas) {
      const a = f.cli?.responsable_id ?? f.conv.asignado_a ?? 'sin'
      m.set(a, [...(m.get(a) ?? []), f])
    }
    return [...m.entries()].sort((a, b) => b[1].length - a[1].length)
  }, [crmFilas])
  const BOT_ETQ: Record<string, string> = { pendiente: '⏳ El bot va a escribirle', conversando: '💬 Platicando con el bot', listo: '✅ Perfilado', asignado: '✅ Perfilado / con cita', no_interesa: '✖ No le interesa', sin_respuesta: '… No contestó' }

  const cargar = useCallback(async () => {
    const [{ data: cs }, { data: ps }, { data: todos }, { data: lcs }, { data: pls }] = await Promise.all([
      supabase.from('campanias').select('id, nombre, estado, modo_bot, bot_asesor_auto, bot_pool_id').order('created_at', { ascending: false }),
      supabase.from('profiles').select('id, nombre, role')
        .in('role', ['prospectador', 'prospectador_plus', 'asesor', 'supervisor', 'gerente', 'admin']).order('nombre'),
      supabase.from('bot_conversaciones').select('campania_id, estado'),
      supabase.from('leads_campania').select('campania_id').limit(5000),
      supabase.from('bot_pools').select('id, nombre, miembros').order('nombre'),
    ])
    setPools((pls ?? []) as Pool[])
    const lista = (cs ?? []) as Camp[]
    setCamps(lista)
    setAsesores(((ps ?? []) as any[]).filter(p => p.nombre?.trim()).map(p => ({ id: p.id, nombre: p.nombre })))
    const k: Record<string, Record<string, number>> = {}
    for (const x of (todos ?? []) as { campania_id: string; estado: string }[]) {
      k[x.campania_id] ??= {}; k[x.campania_id][x.estado] = (k[x.campania_id][x.estado] ?? 0) + 1
    }
    setConteos(k)
    const lp: Record<string, number> = {}
    for (const x of (lcs ?? []) as { campania_id: string }[]) lp[x.campania_id] = (lp[x.campania_id] ?? 0) + 1
    setLeadsPorCamp(lp)

    const actual = sel && lista.some(b => b.id === sel) ? sel : null
    if (sel && !actual) setSel(null)
    if (actual) {
      const { data } = await supabase.from('bot_conversaciones')
        .select('id, lead_id, nombre, telefono, estado, motivo_listo, perfil, cita, mensajes, asignado_a, cliente_id, updated_at, listo_at, simulacion, bot_pausado')
        .eq('campania_id', actual).order('updated_at', { ascending: false })
      setConvs((data ?? []) as Conv[])
      const conBotIds = new Set(((data ?? []) as Conv[]).map(x => x.lead_id))
      const { data: ls } = await supabase.from('leads_campania')
        .select('id, nombre, telefono, cliente_id, lead_created_at, ad_set')
        .eq('campania_id', actual).order('lead_created_at', { ascending: false }).limit(1000)
      // También por TELÉFONO: si escribió primero al WhatsApp desde el anuncio y
      // luego llegó su formulario, la plática quedó en el otro registro (mismo
      // número, últimos 10 dígitos) y ya lo atiende el bot.
      const t10 = (t: string | null) => (t ?? '').replace(/\D/g, '').slice(-10)
      const { data: telsBot } = await supabase.from('bot_conversaciones').select('telefono, mensajes').eq('simulacion', false)
      const conBotTel = new Set(((telsBot ?? []) as { telefono: string | null; mensajes: unknown[] | null }[]).filter(x => (x.mensajes?.length ?? 0) > 0).map(x => t10(x.telefono)))
      const sinBot = ((ls ?? []) as LeadC[]).filter(l => !conBotIds.has(l.id) && !conBotTel.has(t10(l.telefono)))
      const cids = sinBot.map(l => l.cliente_id).filter(Boolean) as string[]
      const cli: Record<string, { estado: string | null; responsable_id: string | null }> = {}
      for (let i = 0; i < cids.length; i += 200) {
        const { data: cs2 } = await supabase.from('clientes').select('id, estado, responsable_id').in('id', cids.slice(i, i + 200))
        for (const x of (cs2 ?? []) as any[]) cli[x.id] = { estado: x.estado, responsable_id: x.responsable_id }
      }
      setLeads(sinBot.map(l => ({ ...l, cli: l.cliente_id ? cli[l.cliente_id] : undefined })))
    } else { setConvs([]); setLeads([]) }
    setCargando(false)
  }, [sel])
  useFocusEffect(useCallback(() => { cargar() }, [cargar]))

  const camp = camps.find(x => x.id === sel) ?? null
  const [verArchivadas, setVerArchivadas] = useState(false)
  const tarjetaCamp = (x: Camp) => {
            const k = conteos[x.id] ?? {}
            const n = (e: string) => k[e] ?? 0
            const conBot = Object.values(k).reduce((a, b) => a + b, 0)
            const total = Math.max(leadsPorCamp[x.id] ?? 0, conBot)
            const seg = [
              { v: n('pendiente') + n('conversando') + n('listo'), color: '#0284c7' },
              { v: n('asignado'), color: MORADO }, { v: n('no_interesa') + n('sin_respuesta'), color: '#dc2626' },
            ]
            return (
              <TouchableOpacity key={x.id} activeOpacity={0.85}
                style={[s.campCard, { backgroundColor: c.card, borderColor: c.border }, ancho && { width: '32%' as any, minWidth: 300 }]}
                onPress={() => {
                  setSel(x.id); setElegidos(new Set()); setLeadsSel(new Set()); setAlCrm(new Set()); setCargando(true)
                  setEtapa(n('conversando') || n('listo') ? 'conversando' : 'leads')
                }}>
                <View style={[s.fila, { gap: 8 }]}>
                  <Text style={[s.nombre, { color: c.text, flex: 1 }]} numberOfLines={1}>{x.nombre}</Text>
                  <View style={[s.chip, { backgroundColor: x.estado === 'ACTIVE' ? VERDE + '18' : c.bg }]}>
                    <Text style={[s.chipTxt, { color: x.estado === 'ACTIVE' ? VERDE : c.textMute }]}>{x.estado === 'ACTIVE' ? '● Activa' : 'Pausada'}</Text>
                  </View>
                </View>
                <Text style={[s.sub, { color: c.textMute }]}>{total} lead{total === 1 ? '' : 's'} · {conBot} con el bot</Text>
                {/* Mini embudo: cuántos van en cada etapa */}
                <View style={[s.barra, { backgroundColor: c.bg }]}>
                  {seg.filter(z => z.v > 0).map((z, i) => <View key={i} style={{ flex: z.v, backgroundColor: z.color }} />)}
                  {total > conBot && <View style={{ flex: total - conBot, backgroundColor: c.border }} />}
                </View>
                <View style={[s.fila, { gap: 6, flexWrap: 'wrap' }]}>
                  {[['💬', n('pendiente') + n('conversando') + n('listo'), '#0284c7'], ['👤', n('asignado'), MORADO], ['✖', n('no_interesa') + n('sin_respuesta'), '#dc2626']].map(([ic, v, col]) => (
                    <View key={String(ic)} style={[s.chip, { backgroundColor: String(col) + '18' }]}>
                      <Text style={[s.chipTxt, { color: String(col) }]}>{ic} {v}</Text>
                    </View>
                  ))}
                  <View style={{ flex: 1 }} />
                  <Text style={[s.sub, { color: x.bot_pool_id || x.bot_asesor_auto ? MORADO : c.textMute, fontWeight: '700' }]} numberOfLines={1}>
                    {x.bot_pool_id ? `👥 ${poolDe[x.bot_pool_id]?.nombre ?? 'Pool'}` : x.bot_asesor_auto ? `👤 ${nombreDe[x.bot_asesor_auto] ?? 'Asesor'}` : 'Asigno a mano'} ›
                  </Text>
                </View>
              </TouchableOpacity>
            )
  }
  const nombreDe = useMemo(() => Object.fromEntries(asesores.map(a => [a.id, a.nombre])), [asesores])
  const q = buscar.trim().toLowerCase()
  const pasa = (n: string | null, t: string | null) => !q || (n ?? '').toLowerCase().includes(q) || (t ?? '').includes(q)
  // Filtro por asesor: en los leads cuenta el responsable de su ficha; en las pláticas, a quién se la asignó el bot.
  const deAsesor = (id: string | null | undefined) => !filtroAsesor || (filtroAsesor === 'sin' ? !id : id === filtroAsesor)
  const leadsF = leads.filter(l => pasa(l.nombre, l.telefono) && deAsesor(l.cli?.responsable_id))
  const porEtapa = useMemo(() => {
    const m: Record<Etapa, Conv[]> = { leads: [], pendiente: [], esperando: [], conversando: [], listo: [], asignado: [], descartado: [] }
    for (const v of convs) if (pasa(v.nombre, v.telefono) && deAsesor(v.asignado_a)) m[etapaDeConv(v as any)]?.push(v)
    return m
  }, [convs, q, filtroAsesor])
  // Asesores que tienen algo en esta campaña (para los chips del filtro), con cuántos.
  const asesoresCamp = useMemo(() => {
    const n: Record<string, number> = {}
    for (const v of convs) if (v.asignado_a) n[v.asignado_a] = (n[v.asignado_a] ?? 0) + 1
    return Object.entries(n).sort((a, b) => b[1] - a[1]).map(([id, k]) => ({ id, k }))
  }, [convs])
  const cuenta = (k: Etapa) => k === 'leads' ? leadsF.length : porEtapa[k].length
  const listos = convs.filter(v => v.estado === 'listo')

  async function cambiarModo(cp: Camp, v: boolean) {
    const { error } = await supabase.from('campanias').update({ modo_bot: v }).eq('id', cp.id)
    if (error) return avisar('No se pudo', error.message)
    cargar()
  }
  async function asignar(asesor: string, ids: string[], callado = false) {
    setPicker(null); setTrabajando(true)
    const { data, error } = await supabase.functions.invoke('bot-campania', { body: { asignar: { asesor, ids } } })
    setTrabajando(false); setElegidos(new Set())
    const err = data?.error ?? error?.message
    const ok = data?.ok ?? 0
    if (!callado || err || data?.errores?.length) {
      avisar(ok ? `✅ ${ok} lead${ok === 1 ? '' : 's'} enviado${ok === 1 ? '' : 's'} a ${nombreDe[asesor] ?? 'el asesor'}` : 'No se pudo',
        err ?? (data?.errores?.length ? data.errores[0] : 'Ya le aparecen en su CRM con el perfil y la plática del bot, y le llegó un aviso por WhatsApp.'))
    }
    cargar()
  }
  // Pasar ya al CRM de LEADS de su asesor asignado (o el que le toque de la
  // campaña): el bot se calla, al asesor le llega el popup, la pestaña roja y
  // el WhatsApp, y al cliente el contacto de su asesor.
  async function pasarCrm(ids: string[]) {
    if (!ids.length) return
    if (!(await confirmar(`¿Pasar ${ids.length === 1 ? 'este cliente' : `${ids.length} clientes`} al CRM de su asesor?`,
      'Llegan a su CRM de Leads con la etiqueta 🆕, el bot deja de contestarles y al asesor le llega el aviso en la app y por WhatsApp.', 'Pasar'))) return
    setTrabajando(true)
    const { data, error } = await supabase.functions.invoke('bot-campania', { body: { pasar_crm: ids } })
    setTrabajando(false); setAlCrm(new Set())
    const err = data?.error ?? error?.message
    if (err) return avisar('No se pudo', err)
    const partes = [
      data?.ok ? `✅ ${data.ok} pasado${data.ok === 1 ? '' : 's'}${data?.nombres?.length ? `: ${data.nombres.join(', ')}` : ''}` : null,
      data?.ya ? `${data.ya} ya estaba${data.ya === 1 ? '' : 'n'} en el CRM de su asesor` : null,
      ...(data?.errores ?? []).slice(0, 5).map((e: string) => `⚠️ ${e}`),
    ].filter(Boolean)
    avisar(data?.ok ? 'Listo' : 'Sin cambios', partes.join('\n') || 'No había nada que pasar.')
    cargar()
  }
  async function ponerAuto(asesor: string | null) {
    if (!camp) return
    setPicker(null)
    const { error } = await supabase.from('campanias').update({ bot_asesor_auto: asesor, bot_pool_id: null }).eq('id', camp.id)
    if (error) return avisar('No se pudo', error.message)
    if (asesor && listos.length) await asignar(asesor, listos.map(l => l.id), true)
    else cargar()
  }
  // Pool: cada lead perfilado le llega, por turno, al asesor de la pool que
  // lleva más tiempo sin recibir uno (lo decide bot_siguiente_de_pool).
  async function ponerPool(pool: Pool) {
    if (!camp) return
    setPicker(null)
    const { error } = await supabase.from('campanias').update({ bot_pool_id: pool.id, bot_asesor_auto: null }).eq('id', camp.id)
    if (error) return avisar('No se pudo', error.message)
    // Los que ya estaban listos se reparten igual, uno por uno.
    if (listos.length) await supabase.functions.invoke('bot-campania', { body: { asignar_pool: { pool: pool.id, ids: listos.map(l => l.id) } } })
    if (listos.length) avisar('✅ Pool asignada', `${listos.length} lead${listos.length === 1 ? '' : 's'} listo${listos.length === 1 ? '' : 's'} se repartieron entre ${pool.nombre}.`)
    cargar()
  }
  const poolDe = useMemo(() => Object.fromEntries(pools.map(p => [p.id, p])), [pools])
  const miembrosTxt = (p: Pool) => Object.entries(pesosDe(p)).map(([m, n]) => {
    const nom = (nombreDe[m] ?? '').replace(/^Asesor\s+/i, '').split(' ')[0]
    return nom ? `${nom}${n > 1 ? ` ×${n}` : ''}` : ''
  }).filter(Boolean).join(', ')
  async function mandarAlBot(ids: string[]) {
    if (!ids.length) return
    const ok = await confirmar('Mandar al bot', `El bot le va a escribir por WhatsApp a ${ids.length} lead${ids.length === 1 ? '' : 's'} (primer mensaje con la plantilla). ¿Seguro?`, 'Sí, mandar')
    if (!ok) return
    setTrabajando(true)
    const tot = { enviados: 0, yaContactados: 0, errores: [] as string[] }
    for (let i = 0; i < ids.length; i += 25) {
      const { data, error } = await supabase.functions.invoke('bot-campania', { body: { contactar_leads: ids.slice(i, i + 25) } })
      if (error || data?.error) { tot.errores.push(data?.error ?? error?.message ?? 'Error'); break }
      tot.enviados += data.enviados ?? 0; tot.yaContactados += data.yaContactados ?? 0; tot.errores.push(...(data.errores ?? []))
    }
    setTrabajando(false); setLeadsSel(new Set())
    avisar(tot.enviados ? `🤖 El bot ya les escribió a ${tot.enviados}` : 'No se mandó ninguno',
      [tot.yaContactados ? `${tot.yaContactados} ya tenían plática con el bot.` : '', tot.errores.length ? `Errores: ${tot.errores.slice(0, 3).join(' · ')}` : '', tot.enviados ? 'Ahora están en "Platicando".' : ''].filter(Boolean).join('\n'))
    if (tot.enviados) setEtapa('conversando')
    cargar()
  }
  const alternar = (set: Set<string>, fn: (s: Set<string>) => void, id: string) => { const n = new Set(set); n.has(id) ? n.delete(id) : n.add(id); fn(n) }
  const abrirPlatica = (id: string) => router.push(`/(admin)/simulador-bot?conv=${id}`)

  // ── Tarjetas ─────────────────────────────────────────────────────────────
  const Avatar = ({ n, color }: { n: string | null; color: string }) => (
    <View style={[s.avatar, { backgroundColor: color + '22' }]}>
      <Text style={{ color, fontWeight: '900', fontSize: 13 }}>{iniciales(n)}</Text>
    </View>
  )
  const Pastilla = ({ txt, color, onPress, solido }: { txt: string; color: string; onPress: () => void; solido?: boolean }) => (
    <TouchableOpacity onPress={onPress} disabled={trabajando}
      style={[s.pastilla, solido ? { backgroundColor: color } : { backgroundColor: color + '18', borderColor: color + '55', borderWidth: 1 }]}>
      <Text style={{ color: solido ? '#fff' : color, fontWeight: '800', fontSize: 12 }}>{txt}</Text>
    </TouchableOpacity>
  )
  const Check = ({ on, onPress }: { on: boolean; onPress: () => void }) => (
    <TouchableOpacity onPress={onPress} style={[s.check, { borderColor: on ? VERDE : c.border, backgroundColor: on ? VERDE : 'transparent' }]}>
      {on && <Text style={{ color: '#fff', fontSize: 12, fontWeight: '900' }}>✓</Text>}
    </TouchableOpacity>
  )

  const TarjetaLead = ({ l }: { l: LeadC }) => {
    const on = leadsSel.has(l.id)
    return (
      <View style={[s.card, { backgroundColor: c.card, borderColor: on ? VERDE : c.border }]}>
        <View style={s.fila}>
          <Check on={on} onPress={() => alternar(leadsSel, setLeadsSel, l.id)} />
          <Avatar n={l.nombre} color="#475569" />
          <TouchableOpacity style={{ flex: 1, minWidth: 0 }} onPress={() => alternar(leadsSel, setLeadsSel, l.id)}>
            <Text style={[s.nombre, { color: c.text }]} numberOfLines={1}>{l.nombre || 'Sin nombre'}</Text>
            <Text style={[s.sub, { color: c.textMute }]} numberOfLines={1}>{l.telefono}{l.lead_created_at ? ` · ${hace(l.lead_created_at)}` : ''}</Text>
          </TouchableOpacity>
        </View>
        <View style={[s.fila, { gap: 6, flexWrap: 'wrap' }]}>
          <View style={[s.chip, { backgroundColor: c.bg }]}>
            <Text style={[s.chipTxt, { color: c.textMute }]}>{l.cli?.responsable_id ? `👤 ${nombreDe[l.cli.responsable_id] ?? 'Asesor'}` : 'Sin asesor'}</Text>
          </View>
          {!!l.cli?.estado && <View style={[s.chip, { backgroundColor: c.bg }]}><Text style={[s.chipTxt, { color: c.textMute }]}>{l.cli.estado.replace(/_/g, ' ')}</Text></View>}
        </View>
        <View style={[s.fila, { gap: 6, flexWrap: 'wrap' }]}>
          <Pastilla txt="🤖 Que el bot lo contacte" color={VERDE} solido onPress={() => mandarAlBot([l.id])} />
          <Pastilla txt="📲 WhatsApp" color="#25a244" onPress={() => abrirWhatsApp(l.telefono)} />
        </View>
      </View>
    )
  }

  const TarjetaConv = ({ v }: { v: Conv }) => {
    const et = ETAPAS.find(e => e.k === etapaDeConv(v as any)) ?? ETAPAS[1]
    const p = v.perfil ?? {}
    const datos = [p.operacion === 'renta' ? 'Renta' : p.operacion ? 'Compra' : null, p.zona as string, dinero(p.presupuesto), p.pago as string, p.recamaras ? `${p.recamaras} recámaras` : null].filter(Boolean) as string[]
    const ultimo = v.mensajes?.[v.mensajes.length - 1]
    const nuevo = ultimo?.rol === 'cliente'
    const on = elegidos.has(v.id)
    // Se puede pasar al CRM del asesor si es real y el bot todavía lo tiene.
    const puedePasar = !v.simulacion && !['asignado', 'no_interesa', 'sin_respuesta'].includes(v.estado)
    const onC = alCrm.has(v.id)
    return (
      <View style={[s.card, { backgroundColor: c.card, borderColor: onC ? MORADO : on ? VERDE : c.border }]}>
        <View style={s.fila}>
          {puedePasar
            ? <Check on={onC} onPress={() => alternar(alCrm, setAlCrm, v.id)} />
            : v.estado === 'listo' && <Check on={on} onPress={() => alternar(elegidos, setElegidos, v.id)} />}
          <Avatar n={v.nombre} color={et.color} />
          <TouchableOpacity style={{ flex: 1, minWidth: 0 }} onPress={() => v.estado === 'pendiente' ? setContactar(v) : abrirPlatica(v.id)}>
            <Text style={[s.nombre, { color: c.text }]} numberOfLines={1}>{v.nombre ?? 'Lead'}</Text>
            <Text style={[s.sub, { color: c.textMute }]} numberOfLines={1}>{v.telefono} · {hace(v.updated_at)}</Text>
          </TouchableOpacity>
          {nuevo && <View style={[s.punto, { backgroundColor: '#25a244' }]} />}
        </View>
        <View style={[s.fila, { gap: 6, flexWrap: 'wrap' }]}>
          {!!v.motivo_listo && <View style={[s.chip, { backgroundColor: VERDE + '18' }]}><Text style={[s.chipTxt, { color: VERDE }]}>{MOTIVO[v.motivo_listo]}</Text></View>}
          {!!v.bot_pausado && <View style={[s.chip, { backgroundColor: MORADO + '18' }]}><Text style={[s.chipTxt, { color: MORADO }]}>✋ La atiende una persona</Text></View>}
          {v.simulacion && v.estado !== 'pendiente' && <View style={[s.chip, { backgroundColor: '#b4530918' }]}><Text style={[s.chipTxt, { color: '#b45309' }]}>🧪 Simulación</Text></View>}
          {datos.map(d => <View key={d} style={[s.chip, { backgroundColor: c.bg }]}><Text style={[s.chipTxt, { color: c.text }]}>{d}</Text></View>)}
        </View>
        {!!v.cita?.texto && (
          <View style={[s.cita]}><Text style={{ color: '#b45309', fontSize: 12, fontWeight: '700' }}>📅 {v.cita.texto} · falta confirmar</Text></View>
        )}
        {!!v.asignado_a && <Text style={[s.sub, { color: MORADO }]}>👤 {nombreDe[v.asignado_a] ?? 'Asesor'}</Text>}
        {!!ultimo && (
          <TouchableOpacity onPress={() => abrirPlatica(v.id)} style={[s.burbuja, { backgroundColor: c.bg }]}>
            <Text style={{ color: c.textMute, fontSize: 12 }} numberOfLines={2}>{ultimo.rol === 'cliente' ? '💬 ' : ultimo.rol === 'asesor' ? '🧑 ' : '🤖 '}{ultimo.texto}</Text>
          </TouchableOpacity>
        )}
        <View style={[s.fila, { gap: 6, flexWrap: 'wrap' }]}>
          {v.estado === 'pendiente'
            ? <Pastilla txt="🤖 Que el bot lo contacte" color={VERDE} solido onPress={() => setContactar(v)} />
            : <Pastilla txt={`💬 Ver plática (${v.mensajes?.length ?? 0})`} color={TEAL} solido onPress={() => abrirPlatica(v.id)} />}
          <Pastilla txt="📲 WhatsApp" color="#25a244" onPress={() => abrirWhatsApp(v.telefono)} />
          {puedePasar && <Pastilla txt="📥 Pasar al CRM" color={MORADO} onPress={() => pasarCrm([v.id])} />}
          {v.estado === 'listo' && <Pastilla txt="👤 Asignar" color={MORADO} onPress={() => { setElegidos(new Set([v.id])); setPicker('asignar') }} />}
          {v.estado !== 'pendiente' && v.simulacion && !v.asignado_a && v.estado !== 'no_interesa' &&
            <Pastilla txt="📲 Contactar de verdad" color={VERDE} onPress={() => setContactar(v)} />}
          {!!v.cliente_id && <Pastilla txt="Ver cliente" color="#475569" onPress={() => router.push(`/(prospectador)/detalle-cliente?id=${v.cliente_id}`)} />}
        </View>
      </View>
    )
  }

  const Vacio = ({ k }: { k: Etapa }) => (
    <View style={[s.vacioBox, { borderColor: c.border }]}>
      <Text style={{ color: c.textMute, fontSize: 12, textAlign: 'center' }}>{ETAPAS.find(e => e.k === k)?.ayuda}</Text>
    </View>
  )
  const puedeArrastrar = (v: Conv) => !v.simulacion && !['asignado', 'no_interesa', 'sin_respuesta'].includes(v.estado)
  const arrastrable = (tipo: 'lead' | 'conv', id: string, el: JSX.Element) => Platform.OS !== 'web' ? el : createElement('div', {
    key: id, draggable: true,
    onDragStart: (e: any) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', id); setArrastrando({ tipo, id }) },
    onDragEnd: () => { setArrastrando(null); setSobre(null) },
    style: { cursor: 'grab', opacity: arrastrando?.id === id ? 0.45 : 1 },
  }, el)
  // ¿Se puede soltar aquí lo que se está arrastrando?
  const soltable = (k: Etapa) => !!arrastrando && (
    (arrastrando.tipo === 'lead' && ['pendiente', 'esperando', 'conversando'].includes(k)) ||
    (arrastrando.tipo === 'conv' && k === 'asignado'))
  function soltar(k: Etapa) {
    const a = arrastrando
    setArrastrando(null); setSobre(null)
    if (!a || !soltable(k)) return
    // Si lo arrastrado está entre los seleccionados, se van todos los seleccionados.
    if (a.tipo === 'lead') mandarAlBot(leadsSel.has(a.id) ? [...leadsSel] : [a.id])
    else pasarCrm(alCrm.has(a.id) ? [...alCrm] : [a.id])
  }
  const tarjetasDe = (k: Etapa) => k === 'leads'
    ? (leadsF.length ? leadsF.slice(0, 300).map(l => arrastrable('lead', l.id, <TarjetaLead key={l.id} l={l} />)) : [<Vacio key="v" k={k} />])
    : (porEtapa[k].length ? porEtapa[k].map(v => puedeArrastrar(v) ? arrastrable('conv', v.id, <TarjetaConv key={v.id} v={v} />) : <TarjetaConv key={v.id} v={v} />) : [<Vacio key="v" k={k} />])

  // ── Pantalla ─────────────────────────────────────────────────────────────
  return (
    <View style={[s.page, { backgroundColor: c.bg }]}>
      <View style={s.header}>
        <TouchableOpacity style={s.redondo} onPress={() => sel ? (setSel(null), setElegidos(new Set()), setLeadsSel(new Set()), setAlCrm(new Set()), setBuscar('')) : router.canGoBack() ? router.back() : router.replace('/(admin)/leads-campanias')}>
          <Text style={s.redondoTxt}>←</Text>
        </TouchableOpacity>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={s.headerTitle} numberOfLines={1}>{camp ? camp.nombre : 'Bot de campañas'}</Text>
          <Text style={s.headerSub} numberOfLines={1}>{camp ? 'Embudo del bot de esta campaña' : 'Elige una campaña para ver su embudo'}</Text>
        </View>
        <TouchableOpacity style={s.redondo} onPress={() => router.push('/(prospectador)/chats-bot')}>
          <Text style={s.redondoTxt}>💬</Text>
        </TouchableOpacity>
        {!angosto && (
          <TouchableOpacity style={s.redondo} onPress={() => router.push('/(admin)/simulador-bot')}>
            <Text style={s.redondoTxt}>🧪</Text>
          </TouchableOpacity>
        )}
        <TouchableOpacity style={s.redondo} onPress={() => setConfig(true)}>
          <Text style={s.redondoTxt}>⚙️</Text>
        </TouchableOpacity>
      </View>

      {cargando ? <ActivityIndicator color={TEAL} style={{ marginTop: 40 }} /> : !sel ? (
        // ── Lista de campañas ──
        <ScrollView contentContainerStyle={[s.contenido, ancho && { flexDirection: 'row', flexWrap: 'wrap' }]}>
          <TarjetaConsumoIA />
          {(() => {
            const orden = [...camps].sort((a, b) => {
              const peso = (x: Camp) => (conteos[x.id] || x.modo_bot ? 0 : x.estado === 'ACTIVE' ? 1 : leadsPorCamp[x.id] ? 2 : 3)
              return peso(a) - peso(b)
            })
            // Activas arriba; las pausadas se archivan (se abren con el botón).
            const activas = orden.filter(x => x.estado === 'ACTIVE')
            const archivadas = orden.filter(x => x.estado !== 'ACTIVE')
            return <>
              {activas.map(tarjetaCamp)}
              {archivadas.length > 0 && (
                <TouchableOpacity onPress={() => setVerArchivadas(v => !v)} activeOpacity={0.8}
                  style={[s.campCard, { backgroundColor: c.bg, borderColor: c.border, borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center', paddingVertical: 14 }, ancho && { width: '100%' as any }]}>
                  <Text style={{ color: c.textSub, fontWeight: '800' }}>{verArchivadas ? '▾' : '▸'} 📦 Archivadas · campañas pausadas ({archivadas.length})</Text>
                </TouchableOpacity>
              )}
              {verArchivadas && archivadas.map(tarjetaCamp)}
            </>
          })()}

          {!camps.length && <Text style={[s.sub, { color: c.textMute, textAlign: 'center', marginTop: 30 }]}>Todavía no hay campañas.</Text>}
        </ScrollView>
      ) : (
        // ── Embudo de una campaña ──
        <View style={{ flex: 1 }}>
          <View style={[s.barraHerr, { flexWrap: 'wrap' }]}>
            <TouchableOpacity style={[s.autoPill, { backgroundColor: c.card, borderColor: c.border }, angosto && { width: '100%' }]} onPress={() => setPicker('auto')}>
              <Text style={[s.sub, { color: c.textMute }]}>Asesor automático</Text>
              <Text style={{ color: camp?.bot_asesor_auto || camp?.bot_pool_id ? MORADO : c.text, fontWeight: '800', fontSize: 13 }}>
                {camp?.bot_asesor_auto ? `👤 ${nombreDe[camp.bot_asesor_auto] ?? 'Asesor'}`
                  : camp?.bot_pool_id ? `👥 ${poolDe[camp.bot_pool_id]?.nombre ?? 'Pool'}`
                  : 'Ninguno · asigno a mano'} ›
              </Text>
            </TouchableOpacity>
            <View style={[s.buscador, { backgroundColor: c.card, borderColor: c.border }]}>
              <Text style={{ color: c.textMute }}>🔍</Text>
              <TextInput value={buscar} onChangeText={setBuscar} placeholder="Buscar nombre o teléfono" placeholderTextColor={c.textMute}
                style={{ flex: 1, color: c.text, paddingVertical: 8, outlineStyle: 'none' } as any} />
            </View>
            <View style={[s.segmento, { backgroundColor: c.card, borderColor: c.border }]}>
              {(['embudo', 'lista'] as const).map(v => (
                <TouchableOpacity key={v} onPress={() => setVista(v)} style={[s.segBtn, vista === v && { backgroundColor: TEAL }]}>
                  <Text style={{ color: vista === v ? '#fff' : c.textMute, fontWeight: '800', fontSize: 12 }}>{v === 'embudo' ? '▥ Embudo' : '☰ Lista'}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
          {asesoresCamp.length > 0 && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 12, gap: 8, paddingBottom: 4 }} style={{ flexGrow: 0 }}>
              {[{ id: null as string | null, txt: 'Todos' }, ...asesoresCamp.map(a => ({ id: a.id as string | null, txt: `👤 ${nombreDe[a.id] ?? 'Asesor'} · ${a.k}` })), { id: 'sin', txt: 'Sin asesor' }].map(o => {
                const on = filtroAsesor === o.id
                return (
                  <TouchableOpacity key={o.id ?? 'todos'} onPress={() => setFiltroAsesor(o.id)}
                    style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, borderWidth: 1, borderColor: on ? MORADO : c.border, backgroundColor: on ? MORADO : c.card }}>
                    <Text style={{ color: on ? '#fff' : c.text, fontWeight: '700', fontSize: 12 }}>{o.txt}</Text>
                  </TouchableOpacity>
                )
              })}
            </ScrollView>
          )}

          {vista === 'embudo' ? (
            // Columnas tipo tablero, una por etapa
            <ScrollView horizontal contentContainerStyle={{ padding: 12, gap: 12 }} style={{ flex: 1 }}>
              {ETAPAS.map(e => {
                const destino = soltable(e.k)
                const columna = (
                <View key={e.k} style={[s.columna, { backgroundColor: sobre === e.k && destino ? e.color + '22' : c.card + 'aa', borderColor: destino ? e.color : c.border, width: Math.min(310, width - 48) }, destino && { borderStyle: 'dashed', borderWidth: 2 }]}>
                  {destino && (
                    <View style={{ backgroundColor: e.color, borderRadius: 10, paddingVertical: 8, alignItems: 'center' }}>
                      <Text style={{ color: '#fff', fontWeight: '800', fontSize: 12 }}>{arrastrando?.tipo === 'lead' ? '🤖 Suelta aquí: el bot le escribe' : '📥 Suelta aquí: pasa al CRM de su asesor'}</Text>
                    </View>
                  )}
                  <TouchableOpacity disabled={!(e.k === 'asignado' && veCrm)} onPress={irAlCrm} activeOpacity={0.7}
                    style={[s.colHead, { backgroundColor: e.color + '18' }]}>
                    <Text style={{ color: e.color, fontWeight: '900', fontSize: 13, flex: 1 }}>{e.icono} {e.txt}{e.k === 'asignado' && veCrm ? '  ›' : ''}</Text>
                    <View style={[s.contador, { backgroundColor: e.color }]}><Text style={{ color: '#fff', fontWeight: '900', fontSize: 12 }}>{cuenta(e.k)}</Text></View>
                  </TouchableOpacity>
                  {e.k === 'asignado' && veCrm && (
                    <TouchableOpacity style={[s.pastilla, { backgroundColor: MORADO, alignSelf: 'stretch', alignItems: 'center' }]} onPress={irAlCrm}>
                      <Text style={{ color: '#fff', fontWeight: '800', fontSize: 12 }}>Abrir el CRM ›</Text>
                    </TouchableOpacity>
                  )}
                  {e.k === 'leads' && leadsF.length > 0 && (
                    <TouchableOpacity style={[s.pastilla, { backgroundColor: c.bg, alignSelf: 'stretch', alignItems: 'center' }]}
                      onPress={() => setLeadsSel(leadsSel.size === leadsF.length ? new Set() : new Set(leadsF.map(l => l.id)))}>
                      <Text style={{ color: c.text, fontWeight: '800', fontSize: 12 }}>{leadsSel.size === leadsF.length ? 'Quitar selección' : `Elegir todos (${leadsF.length})`}</Text>
                    </TouchableOpacity>
                  )}
                  {['pendiente', 'esperando', 'conversando'].includes(e.k) && (() => {
                    const ids = porEtapa[e.k].filter(v => !v.simulacion).map(v => v.id)
                    if (!ids.length) return null
                    const todos = ids.every(id => alCrm.has(id))
                    return (
                      <TouchableOpacity style={[s.pastilla, { backgroundColor: c.bg, alignSelf: 'stretch', alignItems: 'center' }]}
                        onPress={() => { const n = new Set(alCrm); ids.forEach(id => todos ? n.delete(id) : n.add(id)); setAlCrm(n) }}>
                        <Text style={{ color: c.text, fontWeight: '800', fontSize: 12 }}>{todos ? 'Quitar selección' : `📥 Elegir todos para pasar al CRM (${ids.length})`}</Text>
                      </TouchableOpacity>
                    )
                  })()}
                  <ScrollView contentContainerStyle={{ gap: 10, paddingBottom: 90 }} showsVerticalScrollIndicator={false}>
                    {tarjetasDe(e.k)}
                  </ScrollView>
                </View>
                )
                return Platform.OS !== 'web' ? columna : createElement('div', {
                  key: e.k, style: { display: 'flex', flexShrink: 0 },
                  onDragOver: (ev: any) => { if (soltable(e.k)) { ev.preventDefault(); if (sobre !== e.k) setSobre(e.k) } },
                  onDragLeave: (ev: any) => { if (!ev.currentTarget.contains(ev.relatedTarget)) setSobre(null) },
                  onDrop: (ev: any) => { ev.preventDefault(); soltar(e.k) },
                }, columna)
              })}
            </ScrollView>
          ) : (
            <>
              {/* Etapas como pastillas: tocar una filtra la lista */}
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 12, gap: 8, paddingBottom: 4 }} style={{ flexGrow: 0 }}>
                {ETAPAS.map(e => {
                  const act = etapa === e.k
                  return (
                    <TouchableOpacity key={e.k} onPress={() => setEtapa(e.k)}
                      style={[s.etapaPill, { backgroundColor: act ? e.color : c.card, borderColor: act ? e.color : c.border }]}>
                      <Text style={{ color: act ? '#fff' : c.text, fontWeight: '800', fontSize: 12 }}>{e.icono} {e.txt}</Text>
                      <View style={[s.contador, { backgroundColor: act ? 'rgba(255,255,255,0.25)' : e.color + '22' }]}>
                        <Text style={{ color: act ? '#fff' : e.color, fontWeight: '900', fontSize: 11 }}>{cuenta(e.k)}</Text>
                      </View>
                    </TouchableOpacity>
                  )
                })}
              </ScrollView>
              <ScrollView contentContainerStyle={[s.contenido, { paddingBottom: 100 }]}>
                <Text style={[s.sub, { color: c.textMute, paddingHorizontal: 4 }]}>{ETAPAS.find(e => e.k === etapa)?.ayuda}</Text>
                {etapa === 'asignado' && veCrm && (
                  <TouchableOpacity style={[s.pastilla, { backgroundColor: MORADO, alignSelf: 'flex-start' }]} onPress={irAlCrm}>
                    <Text style={{ color: '#fff', fontWeight: '800', fontSize: 12 }}>Abrir el CRM ›</Text>
                  </TouchableOpacity>
                )}
                {etapa === 'leads' && leadsF.length > 0 && (
                  <TouchableOpacity style={[s.pastilla, { backgroundColor: c.card, borderColor: c.border, borderWidth: 1, alignSelf: 'flex-start' }]}
                    onPress={() => setLeadsSel(leadsSel.size === leadsF.length ? new Set() : new Set(leadsF.map(l => l.id)))}>
                    <Text style={{ color: c.text, fontWeight: '800', fontSize: 12 }}>{leadsSel.size === leadsF.length ? 'Quitar selección' : `Elegir todos (${leadsF.length})`}</Text>
                  </TouchableOpacity>
                )}
                {tarjetasDe(etapa)}
              </ScrollView>
            </>
          )}

          {(leadsSel.size > 0 || elegidos.size > 0 || alCrm.size > 0) && (
            <View style={s.flotanteFila}>
              {alCrm.size > 0 && (
                <TouchableOpacity style={[s.flotante, { backgroundColor: MORADO }]} onPress={() => pasarCrm([...alCrm])} disabled={trabajando}>
                  {trabajando ? <ActivityIndicator color="#fff" /> : <Text style={s.flotanteTxt}>📥 Pasar {alCrm.size} al CRM de su asesor</Text>}
                </TouchableOpacity>
              )}
              {alCrm.size > 0 && (
                <TouchableOpacity style={[s.flotante, { backgroundColor: '#475569' }]} onPress={() => setAlCrm(new Set())}>
                  <Text style={s.flotanteTxt}>✕ Quitar selección</Text>
                </TouchableOpacity>
              )}
              {leadsSel.size > 0 && (
                <TouchableOpacity style={[s.flotante, { backgroundColor: VERDE }]} onPress={() => mandarAlBot([...leadsSel])} disabled={trabajando}>
                  {trabajando ? <ActivityIndicator color="#fff" /> : <Text style={s.flotanteTxt}>🤖 Que el bot contacte a {leadsSel.size}</Text>}
                </TouchableOpacity>
              )}
              {elegidos.size > 0 && (
                <TouchableOpacity style={[s.flotante, { backgroundColor: MORADO }]} onPress={() => setPicker('asignar')} disabled={trabajando}>
                  {trabajando ? <ActivityIndicator color="#fff" /> : <Text style={s.flotanteTxt}>👤 Asignar {elegidos.size} a un asesor</Text>}
                </TouchableOpacity>
              )}
            </View>
          )}
        </View>
      )}

      {/* Integrantes de una pool */}
      <Modal visible={!!editPool} transparent animationType="fade" onRequestClose={() => setEditPool(null)}>
        <View style={s.fondo}>
          <View style={[s.modal, { backgroundColor: c.card }]}>
            <Text style={[s.modalTitulo, { color: c.text }]}>👥 {editPool?.pool.nombre}</Text>
            <Text style={[s.sub, { color: c.textMute, marginBottom: 10 }]}>Marca quién recibe leads por turno y cuánto: ×2 recibe el doble que ×1. Quitar a alguien no le quita los clientes que ya tiene.</Text>
            <ScrollView style={{ maxHeight: 400 }} contentContainerStyle={{ gap: 6 }}>
              {[...asesores].sort((a, b) => (editPool?.peso[b.id] ?? 0) - (editPool?.peso[a.id] ?? 0) || a.nombre.localeCompare(b.nombre)).map(a => {
                const n = editPool?.peso[a.id] ?? 0
                const on = n > 0
                const poner = (v: number) => setEditPool(e => e ? { ...e, peso: { ...e.peso, [a.id]: Math.max(0, Math.min(5, v)) } } : e)
                return (
                  <TouchableOpacity key={a.id} style={[s.opcion, { backgroundColor: c.bg, borderWidth: 1.5, borderColor: on ? MORADO : 'transparent' }]}
                    onPress={() => poner(on ? 0 : 1)}>
                    <View style={{ width: 22, height: 22, borderRadius: 6, borderWidth: 2, borderColor: MORADO, backgroundColor: on ? MORADO : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
                      {on && <Text style={{ color: '#fff', fontWeight: '900', fontSize: 13 }}>✓</Text>}
                    </View>
                    <Text style={{ color: c.text, fontWeight: '700', flex: 1 }}>{a.nombre}</Text>
                    {on && (
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <TouchableOpacity onPress={() => poner(n - 1)} hitSlop={6} style={[s.pastilla, { backgroundColor: c.card, paddingHorizontal: 10 }]}><Text style={{ color: c.text, fontWeight: '900' }}>−</Text></TouchableOpacity>
                        <Text style={{ color: MORADO, fontWeight: '900', minWidth: 26, textAlign: 'center' }}>×{n}</Text>
                        <TouchableOpacity onPress={() => poner(n + 1)} hitSlop={6} style={[s.pastilla, { backgroundColor: c.card, paddingHorizontal: 10 }]}><Text style={{ color: c.text, fontWeight: '900' }}>+</Text></TouchableOpacity>
                      </View>
                    )}
                  </TouchableOpacity>
                )
              })}
            </ScrollView>
            <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
              <TouchableOpacity onPress={() => setEditPool(null)} style={[s.pastilla, { backgroundColor: c.bg }]}>
                <Text style={{ color: c.textMute, fontWeight: '800' }}>Cancelar</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={guardarPool} disabled={!totalPool(editPool)} style={[s.pastilla, { backgroundColor: MORADO, opacity: totalPool(editPool) ? 1 : 0.5 }]}>
                <Text style={{ color: '#fff', fontWeight: '800' }}>Guardar ({totalPool(editPool)})</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* CRM de la campaña */}
      <Modal visible={crmAbierto} animationType="slide" onRequestClose={() => setCrmAbierto(false)}>
        <View style={{ flex: 1, backgroundColor: c.bg, paddingTop: Platform.OS === 'ios' ? 50 : 16 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingBottom: 10, maxWidth: 1000, width: '100%', alignSelf: 'center' }}>
            <TouchableOpacity onPress={() => setCrmAbierto(false)} style={{ width: 36, height: 36, borderRadius: 18, borderWidth: 1, borderColor: c.border, backgroundColor: c.card, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ color: c.text, fontSize: 18 }}>←</Text>
            </TouchableOpacity>
            <View style={{ flex: 1 }}>
              <Text style={{ color: c.text, fontWeight: '900', fontSize: 16 }} numberOfLines={1}>CRM · {camp?.nombre ?? ''}</Text>
              <Text style={[s.sub, { color: c.textMute }]}>{crmFilas.length} cliente{crmFilas.length === 1 ? '' : 's'} con asesor · toca uno para abrir su ficha</Text>
            </View>
          </View>
          {crmCargando ? <ActivityIndicator color={MORADO} size="large" style={{ marginTop: 40 }} /> : (
            <ScrollView contentContainerStyle={{ padding: 14, gap: 16, maxWidth: 1000, width: '100%', alignSelf: 'center', paddingBottom: 40 }}>
              {crmFilas.length === 0 && <Text style={{ color: c.textMute, textAlign: 'center', marginTop: 30 }}>Todavía no hay clientes de esta campaña con un asesor.</Text>}
              {crmPorAsesor.map(([aid, filas]) => (
                <View key={aid} style={{ gap: 8 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Avatar n={nombreDe[aid] ?? '?'} color={MORADO} />
                    <Text style={{ color: c.text, fontWeight: '900', fontSize: 14, flex: 1 }}>{nombreDe[aid] ?? 'Sin asesor'}</Text>
                    <View style={{ backgroundColor: MORADO, borderRadius: 99, paddingHorizontal: 9, paddingVertical: 2 }}><Text style={{ color: '#fff', fontWeight: '800', fontSize: 12 }}>{filas.length}</Text></View>
                  </View>
                  {filas.map(({ conv: v, cli }) => {
                    const etapa = cli?.estado ? (ESTADOS[cli.estado]?.label ?? cli.estado) : '—'
                    const colorEtapa = (cli?.estado && (ESTADOS[cli.estado] as any)?.color) || TEAL
                    const pf: any = v.perfil ?? {}
                    const datos = [pf.operacion === 'renta' ? 'Renta' : pf.operacion ? 'Compra' : null, pf.zona, pf.presupuesto ? `$${Number(pf.presupuesto).toLocaleString('es-MX')}` : null, pf.pago].filter(Boolean).join(' · ')
                    return (
                      <TouchableOpacity key={v.id} activeOpacity={0.75} onPress={() => { setCrmAbierto(false); router.push(`/(prospectador)/detalle-cliente?id=${v.cliente_id}` as any) }}
                        style={{ backgroundColor: c.card, borderColor: c.border, borderWidth: 1, borderRadius: 12, padding: 12, gap: 6 }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                          <Text style={{ color: c.text, fontWeight: '800', fontSize: 14, flex: 1 }} numberOfLines={1}>{cli?.nombre ?? v.nombre ?? 'Cliente'}</Text>
                          <View style={{ backgroundColor: colorEtapa + '22', borderRadius: 99, paddingHorizontal: 9, paddingVertical: 3 }}>
                            <Text style={{ color: colorEtapa, fontWeight: '800', fontSize: 11 }} numberOfLines={1}>{etapa}</Text>
                          </View>
                        </View>
                        <Text style={[s.sub, { color: c.textMute }]} numberOfLines={1}>{[cli?.telefono ?? v.telefono, BOT_ETQ[v.estado] ?? v.estado].filter(Boolean).join(' · ')}</Text>
                        {!!datos && <Text style={[s.sub, { color: c.textSub }]} numberOfLines={2}>{datos}</Text>}
                        {!!v.cita?.texto && <Text style={{ color: VERDE, fontWeight: '700', fontSize: 12 }}>📅 {v.cita.texto} (por confirmar)</Text>}
                        <View style={{ flexDirection: 'row', gap: 8, marginTop: 2 }}>
                          <TouchableOpacity onPress={() => { setCrmAbierto(false); router.push(`/(prospectador)/platica-bot?conv=${v.id}` as any) }} style={[s.pastilla, { backgroundColor: c.bg }]}>
                            <Text style={{ color: MORADO, fontWeight: '800', fontSize: 12 }}>💬 Ver plática</Text>
                          </TouchableOpacity>
                        </View>
                      </TouchableOpacity>
                    )
                  })}
                </View>
              ))}
            </ScrollView>
          )}
        </View>
      </Modal>

      {/* Elegir asesor */}
      <Modal visible={!!picker} transparent animationType="fade" onRequestClose={() => setPicker(null)}>
        <View style={s.fondo}>
          <View style={[s.modal, { backgroundColor: c.card }]}>
            <Text style={[s.modalTitulo, { color: c.text }]}>
              {picker === 'auto' ? 'Asesor automático' : `Asignar ${elegidos.size} lead${elegidos.size === 1 ? '' : 's'}`}
            </Text>
            <Text style={[s.sub, { color: c.textMute, marginBottom: 10 }]}>
              {picker === 'auto' ? 'Cada lead que el bot deje perfilado le llega solo a su CRM, con aviso por WhatsApp. Con una pool se reparten por turno.' : 'Le llegan a su CRM con el perfil y la plática, y le avisamos por WhatsApp.'}
            </Text>
            <ScrollView style={{ maxHeight: 380 }} contentContainerStyle={{ gap: 6 }}>
              {picker === 'auto' && (
                <TouchableOpacity style={[s.opcion, { backgroundColor: c.bg }]} onPress={() => ponerAuto(null)}>
                  <Text style={{ color: c.text, fontWeight: '700' }}>Ninguno (los asigno yo a mano)</Text>
                </TouchableOpacity>
              )}
              {picker === 'auto' && pools.map(p => (
                <TouchableOpacity key={p.id} style={[s.opcion, { backgroundColor: c.bg, borderWidth: 1.5, borderColor: camp?.bot_pool_id === p.id ? MORADO : 'transparent' }]} onPress={() => ponerPool(p)}>
                  <Text style={{ fontSize: 20 }}>👥</Text>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: c.text, fontWeight: '800' }}>{p.nombre}</Text>
                    <Text style={[s.sub, { color: c.textMute }]} numberOfLines={2}>Por turno: {miembrosTxt(p) || 'nadie'}</Text>
                  </View>
                  <TouchableOpacity onPress={() => { setPicker(null); setEditPool({ pool: p, peso: pesosDe(p) }) }} hitSlop={8}
                    style={[s.pastilla, { backgroundColor: c.card }]}>
                    <Text style={{ color: MORADO, fontWeight: '800', fontSize: 12 }}>✏️ Integrantes</Text>
                  </TouchableOpacity>
                </TouchableOpacity>
              ))}
              {asesores.map(a => (
                <TouchableOpacity key={a.id} style={[s.opcion, { backgroundColor: c.bg }]}
                  onPress={() => picker === 'auto' ? ponerAuto(a.id) : asignar(a.id, [...elegidos])}>
                  <Avatar n={a.nombre} color={MORADO} />
                  <Text style={{ color: c.text, fontWeight: '700' }}>{a.nombre}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
            <TouchableOpacity onPress={() => setPicker(null)} style={[s.pastilla, { alignSelf: 'flex-end', marginTop: 12, backgroundColor: c.bg }]}>
              <Text style={{ color: c.textMute, fontWeight: '800' }}>Cancelar</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Cómo lo contacta el bot */}
      <Modal visible={!!contactar} transparent animationType="fade" onRequestClose={() => setContactar(null)}>
        <View style={s.fondo}>
          <View style={[s.modal, { backgroundColor: c.card }]}>
            <Text style={[s.modalTitulo, { color: c.text }]}>¿Cómo contacta el bot a {contactar?.nombre}?</Text>
            <TouchableOpacity style={[s.grande, { backgroundColor: VERDE }]} disabled={trabajando}
              onPress={async () => {
                if (!contactar) return
                setTrabajando(true)
                const { data, error } = await supabase.functions.invoke('bot-campania', { body: { conversacion_id: contactar.id, inicio: true, real: true } })
                setTrabajando(false)
                const err = data?.error ?? (error ? error.message : null)
                if (err) return avisar('No se pudo mandar', err)
                const id = contactar.id
                setContactar(null)
                abrirPlatica(id)
              }}>
              {trabajando ? <ActivityIndicator color="#fff" /> : <Text style={s.flotanteTxt}>📲 Por WhatsApp de verdad</Text>}
            </TouchableOpacity>
            <Text style={[s.sub, { color: c.textMute, textAlign: 'center' }]}>Le llega la plantilla aprobada al {contactar?.telefono} y el bot contesta lo que responda.</Text>
            <TouchableOpacity style={[s.grande, { backgroundColor: TEAL }]}
              onPress={() => { const id = contactar?.id; setContactar(null); if (id) abrirPlatica(id) }}>
              <Text style={s.flotanteTxt}>🧪 Simular aquí (no le llega nada)</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => setContactar(null)} style={[s.pastilla, { alignSelf: 'center', marginTop: 12, backgroundColor: c.bg }]}>
              <Text style={{ color: c.textMute, fontWeight: '800' }}>Cancelar</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Bot automático por campaña */}
      <Modal visible={config} transparent animationType="fade" onRequestClose={() => setConfig(false)}>
        <View style={s.fondo}>
          <View style={[s.modal, { backgroundColor: c.card }]}>
            <Text style={[s.modalTitulo, { color: c.text }]}>Bot automático</Text>
            <Text style={[s.sub, { color: c.textMute, marginBottom: 10 }]}>
              Con el bot prendido, los leads nuevos de esa campaña los atiende el bot en vez de irse directo a un asesor.
            </Text>
            <ScrollView style={{ maxHeight: 400 }} contentContainerStyle={{ gap: 6 }}>
              {camps.map(x => (
                <View key={x.id} style={[s.opcion, { backgroundColor: c.bg }]}>
                  <Text style={{ color: c.text, flex: 1, fontWeight: '600' }} numberOfLines={2}>{x.nombre}</Text>
                  <Switch value={x.modo_bot} onValueChange={v => cambiarModo(x, v)} trackColor={{ true: TEAL }} />
                </View>
              ))}
            </ScrollView>
            <View style={[s.fila, { marginTop: 12, justifyContent: 'space-between' }]}>
              <TouchableOpacity onPress={() => { setConfig(false); router.push('/(admin)/simulador-bot') }} style={[s.pastilla, { backgroundColor: c.bg }]}>
                <Text style={{ color: c.text, fontWeight: '800' }}>🧪 Probar el bot</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => setConfig(false)} style={[s.pastilla, { backgroundColor: TEAL }]}>
                <Text style={{ color: '#fff', fontWeight: '800' }}>Listo</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  )
}

const s = StyleSheet.create({
  page: { flex: 1 },
  header: {
    backgroundColor: TEAL, paddingTop: 50, paddingBottom: 18, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 10,
    borderBottomLeftRadius: 28, borderBottomRightRadius: 28,
  },
  headerTitle: { color: '#fff', fontSize: 18, fontWeight: '900' },
  headerSub: { color: 'rgba(255,255,255,0.8)', fontSize: 12, marginTop: 1 },
  redondo: { width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.18)', alignItems: 'center', justifyContent: 'center' },
  redondoTxt: { color: '#fff', fontWeight: '800', fontSize: 16 },
  contenido: { padding: 14, gap: 12 },
  campCard: {
    borderWidth: 1, borderRadius: 26, padding: 18, gap: 10,
    shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 14, shadowOffset: { width: 0, height: 4 }, elevation: 2,
  },
  barra: { height: 10, borderRadius: 5, overflow: 'hidden', flexDirection: 'row' },
  barraHerr: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingTop: 14, paddingBottom: 6 },
  autoPill: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 18, paddingVertical: 8 },
  buscador: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 999, paddingHorizontal: 16, flexGrow: 1, minWidth: 200 },
  segmento: { flexDirection: 'row', borderWidth: 1, borderRadius: 999, padding: 4 },
  segBtn: { borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 },
  columna: { width: 310, borderWidth: 1, borderRadius: 26, padding: 10, gap: 10 },
  colHead: { flexDirection: 'row', alignItems: 'center', borderRadius: 999, paddingHorizontal: 14, paddingVertical: 10 },
  contador: { minWidth: 26, height: 26, borderRadius: 13, paddingHorizontal: 7, alignItems: 'center', justifyContent: 'center' },
  etapaPill: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 999, paddingLeft: 14, paddingRight: 6, paddingVertical: 6 },
  card: {
    borderWidth: 1.5, borderRadius: 22, padding: 14, gap: 10,
    shadowColor: '#000', shadowOpacity: 0.06, shadowRadius: 10, shadowOffset: { width: 0, height: 3 }, elevation: 1,
  },
  fila: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  avatar: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  check: { width: 24, height: 24, borderRadius: 12, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  punto: { width: 10, height: 10, borderRadius: 5 },
  nombre: { fontSize: 15, fontWeight: '800' },
  sub: { fontSize: 12 },
  chip: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  chipTxt: { fontSize: 11, fontWeight: '700' },
  cita: { backgroundColor: '#b4530914', borderRadius: 16, paddingHorizontal: 12, paddingVertical: 8 },
  burbuja: { borderRadius: 18, borderTopLeftRadius: 6, paddingHorizontal: 12, paddingVertical: 8 },
  pastilla: { borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 },
  vacioBox: { borderWidth: 1.5, borderStyle: 'dashed', borderRadius: 22, padding: 18 },
  flotanteFila: { position: 'absolute', bottom: 20, left: 20, right: 20, flexDirection: 'row', gap: 10, justifyContent: 'center', flexWrap: 'wrap' },
  flotante: {
    borderRadius: 999, paddingVertical: 15, paddingHorizontal: 26, alignItems: 'center', minWidth: 240,
    shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 14, shadowOffset: { width: 0, height: 6 }, elevation: 6,
  },
  flotanteTxt: { color: '#fff', fontWeight: '900', fontSize: 14 },
  fondo: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', alignItems: 'center', padding: 20 },
  modal: { borderRadius: 30, padding: 22, width: '100%', maxWidth: 460, gap: 4 },
  modalTitulo: { fontSize: 18, fontWeight: '900', marginBottom: 2 },
  opcion: { flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 10 },
  grande: { borderRadius: 999, paddingVertical: 15, alignItems: 'center', marginTop: 14 },
})

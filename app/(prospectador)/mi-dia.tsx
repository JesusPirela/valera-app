import { useState, useCallback, useMemo, useRef, useEffect } from 'react'
import {
  View, Text, StyleSheet, ScrollView, ActivityIndicator,
  TouchableOpacity, RefreshControl, Platform, Linking,
} from 'react-native'
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { supabase } from '../../lib/supabase'
import { getUsuarioActual } from '../../lib/sesion'
import { useColors } from '../../lib/ThemeContext'
import { hoyMX, limitesDiaMX } from '../../lib/fecha-mx'
import { abrirChatWhatsApp } from '../../lib/whatsapp'
import { linkWhatsApp, mensajeSeguimiento, waNumero } from '../../lib/mensajes-cliente'
import { registrarContacto, registrarSeguimiento } from '../../lib/gamification'
import AlarmaPendientes from '../../components/AlarmaPendientes'
import ProximoContactoModal from '../../components/ProximoContactoModal'
import Bitacora, { resumenBitacora, nombreDia, type FilaBitacora } from '../../components/Bitacora'
import SemanaTira from '../../components/SemanaTira'

// "Mi día" es la COLA de trabajo: una sola lista, en orden de urgencia, con
// los botones para resolver cada cosa sin salir de aquí. Antes eran cuatro
// listas sueltas y el asesor tenía que decidir solo por dónde empezar; el
// 76% de los clientes activos acabó sin próximo contacto (9/dic/2026).
//
// Orden: 1) leads nuevos sin tocar, 2) citas y recordatorios de hoy,
// 3) seguimientos vencidos, 4) seguimientos de hoy, 5) clientes dormidos.
// "✓ Listo" registra el seguimiento (cuenta para misiones) y pide la fecha
// del próximo contacto; la fila sale de la cola.
//
// Dos pestañas: PENDIENTES (la cola de arriba) y BITÁCORA (lo que ya hizo,
// por hora, con sus notas; components/Bitacora.tsx). El encabezado lleva la
// tira de la semana para ver días anteriores y los números del día. Lo que se
// marca "Listo" sale de Pendientes y aparece en la Bitácora.

const TEAL = '#1a6470'

type Tipo = 'lead' | 'cita' | 'vencido' | 'hoy' | 'dormido'

type Item = {
  key: string
  tipo: Tipo
  clienteId: string | null
  recordatorioId?: string
  nombre: string
  telefono: string | null
  zona?: string | null
  motivo: string
  orden: number // dentro del mismo tipo (fecha)
}

const TIPO: Record<Tipo, { etiqueta: string; color: string; icono: string; prioridad: number }> = {
  lead:    { etiqueta: 'Lead nuevo',          color: '#d64545', icono: '🔥', prioridad: 1 },
  cita:    { etiqueta: 'Hoy',                 color: '#7c3aed', icono: '📅', prioridad: 2 },
  vencido: { etiqueta: 'Seguimiento vencido', color: '#c2410c', icono: '⏰', prioridad: 3 },
  hoy:     { etiqueta: 'Seguimiento de hoy',  color: TEAL,      icono: '📞', prioridad: 4 },
  dormido: { etiqueta: 'Sin contacto',        color: '#64748b', icono: '😴', prioridad: 5 },
}

type Mision = { id: string; nombre: string; progreso: number; meta: number }

const ACTIVOS_EXCLUIDOS = '("compro","compro_externo","descartado")'

function hace(iso: string): string {
  const min = Math.floor((Date.now() - new Date(iso).getTime()) / 60000)
  if (min < 60) return `hace ${Math.max(min, 1)} min`
  const h = Math.floor(min / 60)
  if (h < 24) return `hace ${h} h`
  const d = Math.floor(h / 24)
  return d === 1 ? 'hace 1 día' : `hace ${d} días`
}
const hora = (iso: string) => new Date(iso).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })

export default function MiDia() {
  const c = useColors()
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [userId, setUserId] = useState<string | null>(null)
  const [items, setItems] = useState<Item[]>([])
  const [hechos, setHechos] = useState<Set<string>>(new Set())
  const [verTodo, setVerTodo] = useState(false)
  const [misiones, setMisiones] = useState<Mision[]>([])
  const [nombreUsuario, setNombreUsuario] = useState('')
  const [role, setRole] = useState<string | null>(null)
  const [cerrando, setCerrando] = useState<Item | null>(null)
  const [recargaBit, setRecargaBit] = useState(0)
  const [tab, setTab] = useState<'pendientes' | 'bitacora'>('pendientes')
  const [diaBit, setDiaBit] = useState(hoyMX())
  const [filasBit, setFilasBit] = useState<FilaBitacora[]>([])
  const [apuntado, setApuntado] = useState<string | null>(null)
  const primeraCarga = useRef(true)
  // Valeria abre Mi día en una pestaña y un día ("ver mi bitácora de ayer").
  const params = useLocalSearchParams<{ tab?: string; dia?: string }>()
  useEffect(() => {
    if (params.tab !== 'bitacora' && params.tab !== 'pendientes') return
    primeraCarga.current = false
    const d = params.tab === 'bitacora' && params.dia && /^\d{4}-\d{2}-\d{2}$/.test(params.dia) && params.dia <= hoyMX() ? params.dia : hoyMX()
    setDiaBit(d)
    setTab(params.tab)
  }, [params.tab, params.dia])
  const esHoyBit = diaBit === hoyMX()
  function elegirDia(d: string) {
    setDiaBit(d)
    // Los pendientes son solo de hoy: un día anterior se ve en la bitácora.
    if (d !== hoyMX()) setTab('bitacora')
  }
  function elegirTab(t: 'pendientes' | 'bitacora') {
    setTab(t)
    if (t === 'pendientes') setDiaBit(hoyMX())
  }
  // Lo que se acaba de hacer tarda un instante en quedar en la base.
  const refrescarBitacora = () => setTimeout(() => setRecargaBit(n => n + 1), 1200)
  // Asesores y gerentes no usan Misiones: se ocultan de esta pantalla.
  const ocultarMisiones = role === 'asesor' || role === 'gerente'

  async function cargar(silent = false) {
    if (!silent) setLoading(true)
    const { data: { user } } = await getUsuarioActual()
    if (!user) { setLoading(false); return }
    setUserId(user.id)

    // El día va de medianoche a medianoche EN MÉXICO, no según el reloj del
    // teléfono (si no, a quien lo tuviera en otra zona se le corría el día).
    const diaMX = hoyMX()
    const { inicio, fin } = limitesDiaMX(diaMX)
    const hace14 = new Date(Date.now() - 14 * 86_400_000).toISOString()
    const hace7 = new Date(Date.now() - 7 * 86_400_000).toISOString()

    const [perfilRes, leadsRes, recsRes, vencRes, hoyRes, dormRes, misRes] = await Promise.all([
      supabase.from('profiles').select('nombre, role').eq('id', user.id).maybeSingle(),
      // Leads que nadie ha tocado: ni WhatsApp, ni llamada, ni primer contacto.
      supabase.from('clientes')
        .select('id, nombre, telefono, zona_busqueda, created_at, wa_count, call_count')
        .eq('responsable_id', user.id).is('eliminado_at', null)
        .in('estado', ['por_perfilar', 'primer_contacto'])
        .is('primer_contacto_at', null)
        .gte('created_at', hace14)
        .order('created_at', { ascending: true }).limit(40),
      supabase.from('recordatorios')
        .select('id, titulo, fecha_hora, cliente_id, clientes(nombre, telefono, zona_busqueda)')
        .eq('user_id', user.id).eq('completado', false)
        .gte('fecha_hora', inicio).lt('fecha_hora', fin)
        .order('fecha_hora', { ascending: true }),
      supabase.from('clientes')
        .select('id, nombre, telefono, zona_busqueda, proximo_contacto')
        .eq('responsable_id', user.id).is('eliminado_at', null)
        .not('estado', 'in', ACTIVOS_EXCLUIDOS)
        .lt('proximo_contacto', inicio)
        .order('proximo_contacto', { ascending: true }).limit(40),
      supabase.from('clientes')
        .select('id, nombre, telefono, zona_busqueda, proximo_contacto')
        .eq('responsable_id', user.id).is('eliminado_at', null)
        .not('estado', 'in', ACTIVOS_EXCLUIDOS)
        .gte('proximo_contacto', inicio).lt('proximo_contacto', fin)
        .order('proximo_contacto', { ascending: true }).limit(40),
      // Dormidos: sin movimiento en 7 días y SIN fecha de próximo contacto.
      supabase.from('clientes')
        .select('id, nombre, telefono, zona_busqueda, updated_at')
        .eq('responsable_id', user.id).is('eliminado_at', null)
        .not('estado', 'in', ACTIVOS_EXCLUIDOS)
        .is('proximo_contacto', null)
        .lte('updated_at', hace7)
        .order('updated_at', { ascending: true }).limit(15),
      supabase.from('user_misiones')
        .select('id, progreso, mision:misiones(nombre:titulo, meta)')
        .eq('user_id', user.id).eq('fecha_reset', diaMX).eq('completada', false),
    ])

    const lista: Item[] = []
    const vistos = new Set<string>()
    const meter = (it: Item) => {
      // Un cliente aparece una sola vez, en su motivo más urgente.
      if (it.clienteId) { if (vistos.has(it.clienteId)) return; vistos.add(it.clienteId) }
      lista.push(it)
    }
    for (const l of (leadsRes.data ?? []) as any[]) {
      if ((l.wa_count ?? 0) > 0 || (l.call_count ?? 0) > 0) continue
      meter({ key: 'l' + l.id, tipo: 'lead', clienteId: l.id, nombre: l.nombre, telefono: l.telefono, zona: l.zona_busqueda,
              motivo: `Entró ${hace(l.created_at)} y nadie lo ha contactado`, orden: +new Date(l.created_at) })
    }
    for (const r of (recsRes.data ?? []) as any[]) {
      meter({ key: 'r' + r.id, tipo: 'cita', clienteId: r.cliente_id, recordatorioId: r.id,
              nombre: r.clientes?.nombre ?? r.titulo, telefono: r.clientes?.telefono ?? null, zona: r.clientes?.zona_busqueda ?? null,
              motivo: `${hora(r.fecha_hora)} · ${r.titulo}`, orden: +new Date(r.fecha_hora) })
    }
    for (const v of (vencRes.data ?? []) as any[]) {
      meter({ key: 'v' + v.id, tipo: 'vencido', clienteId: v.id, nombre: v.nombre, telefono: v.telefono, zona: v.zona_busqueda,
              motivo: `Tocaba ${hace(v.proximo_contacto)}`, orden: +new Date(v.proximo_contacto) })
    }
    for (const h of (hoyRes.data ?? []) as any[]) {
      meter({ key: 'h' + h.id, tipo: 'hoy', clienteId: h.id, nombre: h.nombre, telefono: h.telefono, zona: h.zona_busqueda,
              motivo: `Programado a las ${hora(h.proximo_contacto)}`, orden: +new Date(h.proximo_contacto) })
    }
    for (const d of (dormRes.data ?? []) as any[]) {
      meter({ key: 'd' + d.id, tipo: 'dormido', clienteId: d.id, nombre: d.nombre, telefono: d.telefono, zona: d.zona_busqueda,
              motivo: `Sin movimiento ${hace(d.updated_at)} y sin fecha de seguimiento`, orden: +new Date(d.updated_at) })
    }
    lista.sort((a, b) => TIPO[a.tipo].prioridad - TIPO[b.tipo].prioridad || a.orden - b.orden)

    setNombreUsuario((perfilRes.data as any)?.nombre?.split(' ')[0] ?? '')
    setRole((perfilRes.data as any)?.role ?? null)
    setItems(lista)
    // Si no hay nada pendiente, se abre directo en la bitácora.
    if (primeraCarga.current) { primeraCarga.current = false; if (!lista.length) setTab('bitacora') }
    setHechos(new Set())
    setMisiones(((misRes.data ?? []) as any[]).map(um => ({
      id: um.id, progreso: um.progreso, nombre: um.mision?.nombre, meta: um.mision?.meta,
    })))
    setLoading(false)
    setRefreshing(false)
  }

  useFocusEffect(useCallback(() => { cargar() }, []))
  function onRefresh() { setRefreshing(true); setRecargaBit(n => n + 1); cargar(true) }

  const pendientes = useMemo(() => items.filter(i => !hechos.has(i.key)), [items, hechos])
  const total = items.length
  const resueltos = hechos.size
  const visibles = verTodo ? pendientes : pendientes.slice(0, 12)

  // WhatsApp / llamada: cuenta como contacto (misión de interacción) y, si era
  // el primer toque de un lead, deja la hora del primer contacto: es lo que
  // mide la velocidad de respuesta.
  function apuntarToque(it: Item, canal: 'whatsapp' | 'llamada') {
    if (!it.clienteId || !userId) return
    registrarContacto(userId, it.clienteId, canal).catch(() => {}).finally(refrescarBitacora)
    if (it.tipo === 'lead') {
      supabase.from('clientes').update({ primer_contacto_at: new Date().toISOString() })
        .eq('id', it.clienteId).is('primer_contacto_at', null).then(undefined, () => {})
    }
  }
  function whatsapp(it: Item) {
    apuntarToque(it, 'whatsapp')
    // Abre con el mensaje ya redactado para su motivo; se puede cambiar antes de mandarlo.
    if (!waNumero(it.telefono)) return
    abrirChatWhatsApp(linkWhatsApp(it.telefono, mensajeSeguimiento(it.tipo, { nombre: it.nombre, zona: it.zona, yo: nombreUsuario })))
  }
  function llamar(it: Item) {
    apuntarToque(it, 'llamada')
    if (it.telefono) Linking.openURL(`tel:${it.telefono.replace(/[^\d+]/g, '')}`).catch(() => {})
  }

  // "✓ Listo": seguimiento registrado + próximo contacto. Si es una cita o
  // recordatorio, además se completa.
  async function terminar(it: Item, proximo: Date | null) {
    setHechos(prev => new Set(prev).add(it.key))
    setCerrando(null)
    setApuntado(it.nombre)
    setTimeout(() => setApuntado(a => (a === it.nombre ? null : a)), 3000)
    if (it.recordatorioId) {
      supabase.from('recordatorios').update({ completado: true }).eq('id', it.recordatorioId).then(undefined, () => {})
    }
    if (!it.clienteId) return
    if (proximo) {
      await supabase.from('clientes').update({ proximo_contacto: proximo.toISOString() }).eq('id', it.clienteId)
    }
    if (userId) registrarSeguimiento(userId, it.clienteId).catch(() => {}).finally(refrescarBitacora)
  }

  const horaActual = new Date().getHours()
  const saludo = horaActual < 12 ? 'Buenos días' : horaActual < 19 ? 'Buenas tardes' : 'Buenas noches'

  if (loading) return (
    <View style={[st.center, { backgroundColor: c.bg }]}>
      <ActivityIndicator size="large" color={TEAL} />
    </View>
  )

  const pct = total ? Math.round((resueltos / total) * 100) : 100

  return (
    <ScrollView
      style={{ backgroundColor: c.bg }}
      contentContainerStyle={st.container}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={TEAL} />}
    >
      {/* Lo que la alarma está reclamando va primero: si el push dice
          "pospón el aviso desde la app", el botón tiene que estar a la vista. */}
      <AlarmaPendientes />

      <View style={[st.headerCard, { backgroundColor: TEAL }]}>
        <Text style={st.saludoSub}>
          {esHoyBit
            ? new Date().toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'America/Mexico_City' })
            : 'Viendo: ' + nombreDia(diaBit)}
        </Text>
        <Text style={st.saludoTxt}>{saludo}{nombreUsuario ? `, ${nombreUsuario}` : ''} 👋</Text>
        <View style={{ marginTop: 12 }}>
          {userId && <SemanaTira userId={userId} dia={diaBit} onDia={elegirDia} recarga={recargaBit} />}
        </View>
        <View style={st.numeros}>
          {resumenBitacora(filasBit).map(r => (
            <View key={r.k} style={st.numero}>
              <Text style={st.numeroVal}>{r.icono} {r.v}</Text>
              <Text style={st.numeroLbl} numberOfLines={1}>{r.k}</Text>
            </View>
          ))}
        </View>
      </View>

      {/* Pestañas */}
      <View style={[st.tabs, { backgroundColor: c.card, borderColor: c.border }]}>
        {([
          { id: 'pendientes', label: 'Pendientes', n: pendientes.length },
          { id: 'bitacora', label: '📓 Bitácora', n: 0 },
        ] as const).map(t => {
          const act = tab === t.id
          return (
            <TouchableOpacity key={t.id} onPress={() => elegirTab(t.id)} activeOpacity={0.8}
              style={[st.tab, act && { backgroundColor: TEAL }]}>
              <Text style={[st.tabTxt, { color: act ? '#fff' : c.textSub }]}>{t.label}</Text>
              {t.n > 0 && (
                <View style={[st.tabBadge, { backgroundColor: act ? '#fff' : '#d64545' }]}>
                  <Text style={[st.tabBadgeTxt, { color: act ? TEAL : '#fff' }]}>{t.n}</Text>
                </View>
              )}
            </TouchableOpacity>
          )
        })}
      </View>

      {apuntado && (
        <TouchableOpacity onPress={() => elegirTab('bitacora')} activeOpacity={0.85} style={st.apuntado}>
          <Text style={st.apuntadoTxt}>✓ {apuntado} se apuntó en tu bitácora · Ver ›</Text>
        </TouchableOpacity>
      )}

      {/* Siempre montada (solo se oculta) para que los números del encabezado
          sigan al día aunque estés en Pendientes. */}
      {userId && (
        <View style={{ display: tab === 'bitacora' ? 'flex' : 'none' }}>
          <Bitacora userId={userId} dia={diaBit} editable recarga={recargaBit} onFilas={setFilasBit} />
        </View>
      )}

      {tab === 'pendientes' && (<>
      {total > 0 && (
        <View style={st.progreso}>
          <Text style={[st.progresoTxt, { color: c.textSub }]}>
            {pendientes.length === 0 ? '¡Terminaste tu lista de hoy! 🎉' : `${resueltos} de ${total} resueltos · empieza por arriba`}
          </Text>
          <View style={[st.barra, { backgroundColor: c.border }]}><View style={[st.barraFill, { width: `${pct}%` as any }]} /></View>
        </View>
      )}

      {/* La cola */}
      <View style={{ paddingHorizontal: 12, paddingTop: 12, gap: 10 }}>
        {visibles.map((it, idx) => {
          const t = TIPO[it.tipo]
          const primero = idx === 0
          return (
            <View key={it.key} style={[st.fila, { backgroundColor: c.card, borderColor: primero ? t.color : c.border, borderLeftColor: t.color },
                                       primero && st.filaPrimera]}>
              <TouchableOpacity
                style={st.filaTop}
                activeOpacity={0.8}
                disabled={!it.clienteId}
                onPress={() => it.clienteId && router.push(`/(prospectador)/detalle-cliente?id=${it.clienteId}` as any)}
              >
                <View style={[st.avatar, { backgroundColor: t.color + '1f' }]}>
                  <Text style={{ fontSize: 17 }}>{t.icono}</Text>
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={[st.etiqueta, { color: t.color }]}>{primero ? `AHORA · ${t.etiqueta.toUpperCase()}` : t.etiqueta}</Text>
                  <Text style={[st.nombre, { color: c.text }]} numberOfLines={1}>{it.nombre}</Text>
                  <Text style={[st.motivo, { color: c.textSub }]} numberOfLines={2}>{it.motivo}</Text>
                </View>
                {it.clienteId && <Ionicons name="chevron-forward" size={18} color={c.textMute} />}
              </TouchableOpacity>
              <View style={st.botones}>
                {it.telefono ? (
                  <>
                    <TouchableOpacity style={[st.btn, { backgroundColor: '#25a244' }]} onPress={() => whatsapp(it)}>
                      <Ionicons name="logo-whatsapp" size={15} color="#fff" />
                      <Text style={st.btnTxt}>WhatsApp</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={[st.btn, { backgroundColor: '#2563eb' }]} onPress={() => llamar(it)}>
                      <Ionicons name="call" size={14} color="#fff" />
                      <Text style={st.btnTxt}>Llamar</Text>
                    </TouchableOpacity>
                  </>
                ) : null}
                <TouchableOpacity style={[st.btn, st.btnListo, { borderColor: TEAL }]}
                  onPress={() => (it.clienteId ? setCerrando(it) : terminar(it, null))}>
                  <Ionicons name="checkmark" size={15} color={TEAL} />
                  <Text style={[st.btnTxt, { color: TEAL }]}>Listo</Text>
                </TouchableOpacity>
              </View>
            </View>
          )
        })}

        {pendientes.length > visibles.length && (
          <TouchableOpacity onPress={() => setVerTodo(true)} style={st.verMas}>
            <Text style={st.verMasTxt}>Ver los {pendientes.length - visibles.length} que siguen ▼</Text>
          </TouchableOpacity>
        )}

        {pendientes.length === 0 && (
          <View style={[st.vacio, { backgroundColor: c.card, borderColor: c.border }]}>
            <Text style={{ fontSize: 34 }}>✅</Text>
            <Text style={[st.vacioTxt, { color: c.textSub }]}>
              {total ? 'Resolviste todo lo de hoy. ¡Así se hace!' : 'Nada pendiente por ahora.'}
            </Text>
          </View>
        )}
      </View>

      {/* Misiones pendientes (ocultas para asesor/gerente) */}
      {!ocultarMisiones && misiones.length > 0 && (
        <View style={[st.section, { backgroundColor: c.card, borderColor: c.border }]}>
          <View style={st.sectionHead}>
            <Text style={[st.sectionTitle, { color: c.text }]}>⚡ Misiones pendientes</Text>
            <TouchableOpacity onPress={() => router.push('/(prospectador)/misiones')}>
              <Text style={st.verTodas}>Ver todas ›</Text>
            </TouchableOpacity>
          </View>
          {misiones.map(m => {
            const p = Math.min(100, Math.round((m.progreso / Math.max(m.meta, 1)) * 100))
            return (
              <TouchableOpacity key={m.id} style={st.misionRow} onPress={() => router.push('/(prospectador)/misiones')} activeOpacity={0.8}>
                <View style={{ flex: 1 }}>
                  <Text style={[st.misionNombre, { color: c.text }]} numberOfLines={1}>{m.nombre}</Text>
                  <View style={st.progressBg}><View style={[st.progressFill, { width: `${p}%` as any }]} /></View>
                </View>
                <Text style={[st.misionPct, { color: c.textMute }]}>{m.progreso}/{m.meta}</Text>
              </TouchableOpacity>
            )
          })}
        </View>
      )}

      {/* Accesos rápidos */}
      <View style={st.quickRow}>
        {[
          { icon: '📤', label: 'Publicar', route: '/(prospectador)/propiedades' },
          { icon: '👥', label: 'Clientes', route: '/(prospectador)/crm' },
          { icon: '⏰', label: 'Recordatorios', route: '/(prospectador)/tareas' },
        ].map(q => (
          <TouchableOpacity key={q.route} style={[st.quickBtn, { backgroundColor: c.card, borderColor: c.border }]}
            onPress={() => router.push(q.route as any)} activeOpacity={0.8}>
            <Text style={st.quickIcon}>{q.icon}</Text>
            <Text style={[st.quickLabel, { color: c.textSub }]}>{q.label}</Text>
          </TouchableOpacity>
        ))}
      </View>
      </>)}

      <ProximoContactoModal
        visible={!!cerrando}
        clienteNombre={cerrando?.nombre}
        onElegir={(d) => cerrando ? terminar(cerrando, d) : undefined}
        onCerrar={() => cerrando && terminar(cerrando, null)}
      />
    </ScrollView>
  )
}

const st = StyleSheet.create({
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  container: { paddingBottom: 40 },

  headerCard: { paddingHorizontal: 16, paddingTop: 18, paddingBottom: 28 },
  saludoSub: { fontSize: 12, color: 'rgba(255,255,255,0.65)', fontWeight: '500', textTransform: 'capitalize', marginBottom: 4 },
  saludoTxt: { fontSize: 22, fontWeight: '900', color: '#fff' },
  headerMeta: { fontSize: 13.5, color: 'rgba(255,255,255,0.92)', fontWeight: '700', marginTop: 6 },
  barra: { height: 6, borderRadius: 3, marginTop: 6, overflow: 'hidden' },
  barraFill: { height: 8, borderRadius: 4, backgroundColor: '#4ade80' },
  numeros: { flexDirection: 'row', gap: 6, marginTop: 12 },
  numero: { flex: 1, minWidth: 0, backgroundColor: 'rgba(255,255,255,0.12)', borderRadius: 10, paddingVertical: 7, alignItems: 'center' },
  numeroVal: { color: '#fff', fontSize: 14, fontWeight: '900' },
  numeroLbl: { color: 'rgba(255,255,255,0.75)', fontSize: 9.5, fontWeight: '700', marginTop: 1 },
  tabs: { flexDirection: 'row', gap: 6, marginHorizontal: 12, marginTop: -14, padding: 5, borderRadius: 14, borderWidth: 1,
    ...Platform.select({ web: { boxShadow: '0 4px 14px rgba(0,0,0,0.10)' } as any, default: { elevation: 3 } }) },
  tab: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 10, borderRadius: 10 },
  tabTxt: { fontSize: 13.5, fontWeight: '800' },
  tabBadge: { minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center' },
  tabBadgeTxt: { fontSize: 11, fontWeight: '900' },
  apuntado: { marginHorizontal: 12, marginTop: 10, backgroundColor: '#e7f6ec', borderRadius: 10, paddingVertical: 9, paddingHorizontal: 12, borderWidth: 1, borderColor: '#a7dcb8' },
  apuntadoTxt: { color: '#1a5e32', fontWeight: '800', fontSize: 12.5, textAlign: 'center' },
  progreso: { marginHorizontal: 14, marginTop: 14 },
  progresoTxt: { fontSize: 12, fontWeight: '700' },

  fila: {
    borderRadius: 14, borderWidth: 1, borderLeftWidth: 4, padding: 12,
    ...Platform.select({ web: { boxShadow: '0 1px 4px rgba(0,0,0,0.06)' } as any, default: { elevation: 1 } }),
  },
  filaPrimera: {
    borderWidth: 2, borderLeftWidth: 6,
    ...Platform.select({ web: { boxShadow: '0 4px 16px rgba(0,0,0,0.12)' } as any, default: { elevation: 4 } }),
  },
  filaTop: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  avatar: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
  etiqueta: { fontSize: 10.5, fontWeight: '900', letterSpacing: 0.4 },
  nombre: { fontSize: 15, fontWeight: '800', marginTop: 1 },
  motivo: { fontSize: 12.5, marginTop: 2 },
  botones: { flexDirection: 'row', gap: 8, marginTop: 10, flexWrap: 'wrap' },
  btn: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 9 },
  btnListo: { backgroundColor: 'transparent', borderWidth: 1.5, marginLeft: 'auto' },
  btnTxt: { color: '#fff', fontWeight: '800', fontSize: 12.5 },
  verMas: { alignSelf: 'center', padding: 10 },
  verMasTxt: { color: TEAL, fontWeight: '800', fontSize: 13 },
  vacio: { borderRadius: 14, borderWidth: 1, padding: 22, alignItems: 'center', gap: 8 },
  vacioTxt: { fontSize: 14, fontWeight: '700', textAlign: 'center' },

  section: {
    marginHorizontal: 12, marginTop: 14, borderRadius: 14, borderWidth: 1, padding: 16,
    ...Platform.select({ web: { boxShadow: '0 1px 4px rgba(0,0,0,0.06)' } as any, default: { elevation: 1 } }),
  },
  sectionHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  sectionTitle: { fontSize: 14, fontWeight: '800' },
  verTodas: { fontSize: 12, color: TEAL, fontWeight: '700' },
  misionRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },
  misionNombre: { fontSize: 13, fontWeight: '700', marginBottom: 6 },
  progressBg: { height: 6, backgroundColor: '#e2e8f0', borderRadius: 3, overflow: 'hidden' },
  progressFill: { height: 6, backgroundColor: '#f59e0b', borderRadius: 3 },
  misionPct: { fontSize: 12, fontWeight: '700', minWidth: 36, textAlign: 'right' },

  quickRow: { flexDirection: 'row', gap: 10, marginHorizontal: 12, marginTop: 14, marginBottom: 12 },
  quickBtn: {
    flex: 1, alignItems: 'center', borderRadius: 12, borderWidth: 1, paddingVertical: 14, gap: 6,
    ...Platform.select({ web: { boxShadow: '0 1px 3px rgba(0,0,0,0.06)' } as any }),
  },
  quickIcon: { fontSize: 24 },
  quickLabel: { fontSize: 12, fontWeight: '700' },
})

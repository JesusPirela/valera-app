import { useState, useCallback } from 'react'
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator, Alert, Platform, Modal } from 'react-native'
import { useFocusEffect, router } from 'expo-router'
import { supabase } from '../../lib/supabase'
import { useColors } from '../../lib/ThemeContext'
import { usePullRefresh } from '../../hooks/usePullRefresh'
import CampaniasEmbudo from '../../components/CampaniasEmbudo'

type Campania = { id: string; nombre: string; estado: string | null; destino: string | null; asignado_a: string | null; leads: number; asignadoNombre: string | null }
type Lead = { id: string; nombre: string | null; telefono: string | null; email: string | null; ad_set: string | null; extra: Record<string, string> | null; cliente_id: string | null; lead_created_at: string | null; asesor: string | null }
type Asesor = { id: string; nombre: string }

// A dónde manda cada campaña, en palabras. Solo ON_AD —el formulario
// instantáneo— genera leads que se puedan descargar; con cualquier otro
// destino la persona contacta al asesor por fuera y cero leads es lo correcto.
/**
 * Cuántos leads lleva cada asesor en esta campaña, de más a menos.
 *
 * Se cuenta por el responsable ACTUAL del cliente, no por a quién está
 * asignada la campaña. Son cosas distintas en cuanto se reasigna: los leads
 * viejos pueden quedarse con el asesor anterior y los nuevos irse al nuevo, y
 * entonces el nombre de la campaña ya no dice de quién es su cartera.
 */
function repartoPorAsesor(leads: Lead[]): [string, number][] {
  const cuenta = new Map<string, number>()
  for (const l of leads) {
    const quien = l.asesor ?? 'Sin asignar'
    cuenta.set(quien, (cuenta.get(quien) ?? 0) + 1)
  }
  return [...cuenta.entries()].sort((a, b) => b[1] - a[1])
}

const DESTINOS: Record<string, string> = {
  WHATSAPP:          'Esta campaña abre WhatsApp, no un formulario.',
  MESSENGER:         'Esta campaña abre Messenger, no un formulario.',
  INSTAGRAM_DIRECT:  'Esta campaña abre un mensaje de Instagram, no un formulario.',
  PHONE_CALL:        'Esta campaña marca por teléfono, no abre un formulario.',
  WEBSITE:           'Esta campaña manda al sitio web, no a un formulario.',
}

function alerta(m: string) { if (Platform.OS === 'web') window.alert(m); else Alert.alert('', m) }
function fmtFecha(iso: string | null) { return iso ? new Date(iso).toLocaleString('es-MX', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '' }

export default function LeadsCampanias() {
  const c = useColors()
  const [camps, setCamps] = useState<Campania[]>([])
  const [asesores, setAsesores] = useState<Asesor[]>([])
  const [loading, setLoading] = useState(true)
  // 'asignar' = lo de siempre; 'resultados' = embudo por campaña (cuál rinde más).
  const [vista, setVista] = useState<'asignar' | 'resultados'>('asignar')
  const [sincronizando, setSincronizando] = useState(false)
  const [expandida, setExpandida] = useState<string | null>(null)
  const [leadsPorCamp, setLeadsPorCamp] = useState<Record<string, Lead[]>>({})
  const [asignando, setAsignando] = useState<Campania | null>(null)
  // Si además de los leads nuevos se le entrega al nuevo asesor la cartera que
  // ya tenía el anterior. Apagado por defecto: lo normal es que el trabajo ya
  // hecho se quede con quien lo hizo.
  const [moverExistentes, setMoverExistentes] = useState(false)
  // Asesor por el que se filtra la lista de leads abierta, si hay alguno.
  const [filtroAsesor, setFiltroAsesor] = useState<string | null>(null)

  const cargar = useCallback(async () => {
    const [{ data: cData }, { data: pData }] = await Promise.all([
      supabase.from('campanias').select('id, nombre, estado, destino, asignado_a, leads_campania(count)'),
      supabase.from('profiles').select('id, nombre').neq('role', 'admin').order('nombre', { ascending: true }),
    ])
    const perfiles = (pData ?? []).filter((p: any) => p.nombre?.trim())
    const nombreDe: Record<string, string> = Object.fromEntries(perfiles.map((p: any) => [p.id, p.nombre]))
    const list: Campania[] = (cData ?? []).map((x: any) => ({
      id: x.id, nombre: x.nombre, estado: x.estado, destino: x.destino, asignado_a: x.asignado_a,
      leads: x.leads_campania?.[0]?.count ?? 0,
      asignadoNombre: x.asignado_a ? (nombreDe[x.asignado_a] ?? '—') : null,
    }))
      .filter((x: Campania) => x.leads > 0 || x.estado === 'ACTIVE' || x.asignado_a)
      .sort((a: Campania, b: Campania) => b.leads - a.leads)
    setCamps(list)
    setAsesores(perfiles.map((p: any) => ({ id: p.id, nombre: p.nombre })))
    setLoading(false)
  }, [])
  useFocusEffect(useCallback(() => { setLoading(true); cargar() }, [cargar]))
  const { refreshControl } = usePullRefresh(cargar)

  async function toggle(id: string) {
    // El filtro se limpia al cambiar de campaña: si no, se abriría la
    // siguiente mostrando solo los de un asesor que quizá ni aparezca ahí, y
    // parecería que no tiene leads.
    setFiltroAsesor(null)
    if (expandida === id) { setExpandida(null); return }
    setExpandida(id)
    if (!leadsPorCamp[id]) {
      const { data } = await supabase.from('leads_campania').select('*').eq('campania_id', id).order('lead_created_at', { ascending: false })
      const filas = (data ?? []) as Lead[]

      // De quien es cada lead HOY. Se resuelve en dos consultas en vez de un
      // join porque clientes.responsable_id apunta a auth.users, no a profiles,
      // y PostgREST no puede encadenar la relacion por su cuenta.
      //
      // Importa porque al reasignar una campana los leads viejos pueden
      // quedarse con el asesor anterior: sin esto no habria forma de ver
      // cuantos son de cada quien.
      const ids = [...new Set(filas.map(l => l.cliente_id).filter(Boolean))] as string[]
      if (ids.length) {
        const { data: cls } = await supabase.from('clientes').select('id, responsable_id').in('id', ids)
        const respDe = Object.fromEntries((cls ?? []).map((c: any) => [c.id, c.responsable_id]))
        const { data: profs } = await supabase.from('profiles').select('id, nombre')
          .in('id', [...new Set(Object.values(respDe).filter(Boolean))] as string[])
        const nombrePorId = Object.fromEntries((profs ?? []).map((p: any) => [p.id, p.nombre]))
        for (const l of filas) {
          const r = l.cliente_id ? respDe[l.cliente_id] : null
          l.asesor = r ? (nombrePorId[r] ?? '—') : null
        }
      }
      setLeadsPorCamp(prev => ({ ...prev, [id]: filas }))
    }
  }

  async function sincronizar() {
    setSincronizando(true)
    try {
      const { data, error } = await supabase.functions.invoke('sync-leads-facebook', { body: {} })
      if (error) alerta('No se pudo sincronizar: ' + error.message)
      else if (data?.ok === false) alerta('Error: ' + data.error)
      else alerta(`Sincronizado ✅  ${data?.nuevos ?? 0} lead(s) nuevo(s).`)
      setLeadsPorCamp({}); await cargar()
    } finally { setSincronizando(false) }
  }

  async function confirmarAsignar(asesor: Asesor) {
    const camp = asignando
    setAsignando(null)
    if (!camp) return
    const { data, error } = await supabase.rpc('asignar_campania', {
      p_campania_id: camp.id,
      p_user_id: asesor.id,
      p_mover_existentes: moverExistentes,
    })
    if (error) { alerta('Error al asignar: ' + error.message); return }

    // Se dice exactamente qué pasó con cada grupo. Un "listo" a secas dejaría
    // la duda de si los clientes del asesor anterior se movieron o no, que es
    // justo lo que no debe quedar en el aire al reasignar.
    const nuevos = (data as any)?.nuevos ?? 0
    const movidos = (data as any)?.movidos ?? 0
    const partes = [
      `${nuevos} lead${nuevos === 1 ? '' : 's'} nuevo${nuevos === 1 ? '' : 's'} pasaron a su CRM.`,
    ]
    if (movidos > 0) partes.push(`${movidos} cliente${movidos === 1 ? '' : 's'} que ya tenía el asesor anterior cambiaron de dueño.`)
    else if (camp.asignadoNombre) partes.push(`Los clientes que ${camp.asignadoNombre} ya atendía se quedan con ${camp.asignadoNombre}.`)

    alerta(`Campaña asignada a ${asesor.nombre}.\n\n${partes.join('\n')}`)
    setMoverExistentes(false)
    cargar()
  }

  return (
    <View style={[s.page, { backgroundColor: c.bg }]}>
      <View style={s.header}>
        <TouchableOpacity onPress={() => router.canGoBack() ? router.back() : router.replace('/(admin)/propiedades')}>
          <Text style={{ color: '#fff', fontSize: 20 }}>←</Text>
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={s.headerTitle}>📢 Leads de campañas</Text>
          <Text style={s.headerSub}>Facebook · asigna una campaña a un asesor</Text>
        </View>
        <TouchableOpacity style={s.syncBtn} onPress={() => router.push('/(admin)/simulador-bot')}>
          <Text style={s.syncBtnTxt}>🤖</Text>
        </TouchableOpacity>
        <TouchableOpacity style={s.syncBtn} onPress={sincronizar} disabled={sincronizando}>
          {sincronizando ? <ActivityIndicator size="small" color="#fff" /> : <Text style={s.syncBtnTxt}>⟳ Sincronizar</Text>}
        </TouchableOpacity>
      </View>

      <View style={s.vistas}>
        {([['asignar', '📢 Campañas'], ['resultados', '📊 Resultados por campaña']] as const).map(([k, txt]) => (
          <TouchableOpacity
            key={k}
            style={[s.vistaBtn, { backgroundColor: vista === k ? '#1a6470' : c.card, borderColor: vista === k ? '#1a6470' : c.border }]}
            onPress={() => setVista(k)}
          >
            <Text style={[s.vistaTxt, { color: vista === k ? '#fff' : c.textMute }]}>{txt}</Text>
          </TouchableOpacity>
        ))}
      </View>

      {vista === 'resultados' ? (
        <CampaniasEmbudo />
      ) : loading ? (
        <ActivityIndicator size="large" color="#1a6470" style={{ marginTop: 40 }} />
      ) : (
        <ScrollView contentContainerStyle={{ padding: 14, paddingBottom: 48 }} refreshControl={refreshControl}>
          {camps.length === 0 && <Text style={[s.vacio, { color: c.textMute }]}>Sin campañas con leads todavía. Toca "Sincronizar".</Text>}
          {camps.map(camp => {
            const abierta = expandida === camp.id
            const leads = leadsPorCamp[camp.id] ?? []
            return (
              <View key={camp.id} style={[s.card, { backgroundColor: c.card, borderColor: c.border }]}>
                <TouchableOpacity style={s.cardHead} onPress={() => toggle(camp.id)} activeOpacity={0.7}>
                  <View style={{ flex: 1 }}>
                    <Text style={[s.campNombre, { color: c.text }]} numberOfLines={1}>{camp.nombre}</Text>
                    <View style={s.badges}>
                      <View style={[s.badge, { backgroundColor: camp.estado === 'ACTIVE' ? '#dcfce7' : '#f1f5f9' }]}>
                        <Text style={[s.badgeTxt, { color: camp.estado === 'ACTIVE' ? '#15803d' : '#64748b' }]}>{camp.estado === 'ACTIVE' ? 'Activa' : 'Pausada'}</Text>
                      </View>
                      <Text style={[s.leadsCount, { color: c.textSub }]}>{camp.leads} lead{camp.leads === 1 ? '' : 's'}</Text>
                      {camp.asignadoNombre && <Text style={s.asignada}>→ {camp.asignadoNombre}</Text>}
                    </View>
                    {/*
                      Sin esto, una campaña de WhatsApp aparecía con 0 leads y
                      parecía rota. Pasó de verdad: el asesor reportó 7 clientes
                      y la app marcaba cero. Las dos cosas eran ciertas — esos
                      contactos le llegaron al celular y nunca pasaron por un
                      formulario, así que no hay nada que descargar.
                    */}
                    {!!camp.destino && camp.destino !== 'ON_AD' && (
                      <View style={s.destinoAviso}>
                        <Text style={s.destinoTxt}>
                          {DESTINOS[camp.destino] ?? `Esta campaña manda a ${camp.destino}, no a un formulario.`}
                          {' '}Sus contactos le llegan directo al asesor y no aparecen aquí.
                        </Text>
                      </View>
                    )}
                  </View>
                  <Text style={{ color: c.textMute, fontSize: 16 }}>{abierta ? '▲' : '▼'}</Text>
                </TouchableOpacity>

                <TouchableOpacity style={s.asignarBtn} onPress={() => setAsignando(camp)}>
                  <Text style={s.asignarBtnTxt}>{camp.asignadoNombre ? '🔁 Reasignar a otro asesor' : '👤 Asignar a un asesor'}</Text>
                </TouchableOpacity>

                {abierta && (
                  <View style={s.leadsWrap}>
                    {/*
                      Cuántos lleva cada asesor, antes de la lista.
                      Al reasignar una campaña los leads viejos pueden quedarse
                      con el asesor anterior, así que el nombre de la campaña ya
                      no dice de quién es su cartera. Esto sí.
                    */}
                    {leads.length > 0 && repartoPorAsesor(leads).length > 1 && (
                      <View style={s.reparto}>
                        {repartoPorAsesor(leads).map(([quien, n]) => {
                          const activo = filtroAsesor === quien
                          return (
                            // Tocar una ficha deja solo los leads de esa
                            // persona; tocarla otra vez los muestra todos. Es
                            // lo natural al ver un reparto: después de saber
                            // que son 25, lo siguiente es querer ver cuáles.
                            <TouchableOpacity
                              key={quien}
                              style={[s.repartoChip, {
                                borderColor: activo ? TEAL : c.border,
                                backgroundColor: activo ? 'rgba(26,100,112,0.10)' : 'transparent',
                              }]}
                              onPress={() => setFiltroAsesor(activo ? null : quien)}
                              activeOpacity={0.7}
                            >
                              <Text style={[s.repartoTxt, { color: activo ? TEAL : c.text }]}>{quien}</Text>
                              <Text style={s.repartoNum}>{n}</Text>
                              {activo && <Text style={s.repartoQuitar}>✕</Text>}
                            </TouchableOpacity>
                          )
                        })}
                      </View>
                    )}
                    {leads.length === 0 ? (
                      <Text style={[s.vacioLead, { color: c.textMute }]}>Cargando / sin leads.</Text>
                    ) : leads
                        .filter(l => !filtroAsesor || (l.asesor ?? 'Sin asignar') === filtroAsesor)
                        .map(l => (
                      <View key={l.id} style={[s.leadRow, { borderTopColor: c.border }]}>
                        <View style={{ flex: 1 }}>
                          <Text style={[s.leadNombre, { color: c.text }]}>{l.nombre || 'Sin nombre'}{l.cliente_id ? '  ✓ en CRM' : ''}</Text>
                          <Text style={[s.leadTel, { color: c.textSub }]}>{l.telefono || 's/n'}{l.email ? ` · ${l.email}` : ''}</Text>
                          {!!l.asesor && <Text style={s.leadAsesor} numberOfLines={1}>👤 {l.asesor}</Text>}
                          {l.extra && Object.entries(l.extra).slice(0, 3).map(([k, v]) => (
                            <Text key={k} style={[s.leadExtra, { color: c.textMute }]} numberOfLines={1}>{k.replace(/[¿?_]/g, ' ').trim()}: {String(v).replace(/_/g, ' ')}</Text>
                          ))}
                        </View>
                        <Text style={[s.leadFecha, { color: c.textMute }]}>{fmtFecha(l.lead_created_at)}</Text>
                      </View>
                    ))}
                  </View>
                )}
              </View>
            )
          })}
        </ScrollView>
      )}

      {/* Modal asignar a asesor */}
      <Modal visible={!!asignando} transparent animationType="fade" onRequestClose={() => setAsignando(null)}>
        <TouchableOpacity style={s.modalBg} activeOpacity={1} onPress={() => setAsignando(null)}>
          <TouchableOpacity activeOpacity={1} style={[s.modalCard, { backgroundColor: c.card }]} onPress={e => e.stopPropagation()}>
            <Text style={[s.modalTitulo, { color: c.text }]}>Asignar "{asignando?.nombre}" a:</Text>
            <Text style={[s.modalSub, { color: c.textMute }]}>
              Los leads que lleguen de ahora en adelante irán a su CRM.
            </Text>

            {/*
              La opción solo aparece si hay un asesor anterior: sin él no hay
              nada que mover y el interruptor solo confundiría.

              Apagado por defecto a propósito. Reasignar una campaña es lo
              común; entregar la cartera entera es la excepción, y arrastrar
              clientes a los que alguien ya les dedicó trabajo no debe pasar
              por descuido.
            */}
            {!!asignando?.asignadoNombre && (
              <TouchableOpacity
                style={[s.opcionMover, { borderColor: moverExistentes ? '#b45309' : c.border }]}
                onPress={() => setMoverExistentes(v => !v)}
                activeOpacity={0.7}
              >
                <Text style={[s.opcionCaja, { color: moverExistentes ? '#b45309' : c.textMute }]}>
                  {moverExistentes ? '☑' : '☐'}
                </Text>
                <View style={{ flex: 1 }}>
                  <Text style={[s.opcionTitulo, { color: moverExistentes ? '#b45309' : c.text }]}>
                    Pasarle también los clientes que ya tiene {asignando.asignadoNombre}
                  </Text>
                  <Text style={[s.opcionNota, { color: c.textMute }]}>
                    {moverExistentes
                      ? `Toda la cartera de esta campaña cambia de dueño, incluidos los que ${asignando.asignadoNombre} ya contactó.`
                      : `Sin marcar, los clientes que ${asignando.asignadoNombre} ya atendió se quedan con él.`}
                  </Text>
                </View>
              </TouchableOpacity>
            )}

            <ScrollView style={{ maxHeight: 360, marginTop: 8 }}>
              {asesores.map(a => (
                <TouchableOpacity key={a.id} style={[s.asesorRow, { borderBottomColor: c.border }]} onPress={() => confirmarAsignar(a)}>
                  <Text style={[s.asesorNombre, { color: c.text }]}>{a.nombre}</Text>
                  <Text style={{ color: '#1a6470', fontWeight: '800' }}>Asignar →</Text>
                </TouchableOpacity>
              ))}
              {asesores.length === 0 && <Text style={[s.vacioLead, { color: c.textMute }]}>No hay asesores disponibles.</Text>}
            </ScrollView>
          </TouchableOpacity>
        </TouchableOpacity>
      </Modal>
    </View>
  )
}

const TEAL = '#1a6470'
const s = StyleSheet.create({
  vistas: { flexDirection: 'row', gap: 8, paddingHorizontal: 14, paddingTop: 12 },
  vistaBtn: { flex: 1, paddingVertical: 9, borderRadius: 10, borderWidth: 1, alignItems: 'center' },
  vistaTxt: { fontSize: 13, fontWeight: '800' },
  page: { flex: 1 },
  header: { backgroundColor: TEAL, paddingTop: 50, paddingBottom: 14, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 },
  headerTitle: { color: '#fff', fontSize: 17, fontWeight: '800' },
  headerSub: { color: 'rgba(255,255,255,0.75)', fontSize: 12 },
  syncBtn: { backgroundColor: 'rgba(255,255,255,0.18)', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, minWidth: 44, alignItems: 'center' },
  syncBtnTxt: { color: '#fff', fontSize: 12.5, fontWeight: '800' },
  vacio: { textAlign: 'center', marginTop: 40, fontSize: 14, paddingHorizontal: 30, lineHeight: 20 },

  card: { borderWidth: 1, borderRadius: 14, marginBottom: 10, overflow: 'hidden' },
  cardHead: { flexDirection: 'row', alignItems: 'center', padding: 14, gap: 10 },
  campNombre: { fontSize: 15, fontWeight: '800' },
  badges: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 5, flexWrap: 'wrap' },
  badge: { borderRadius: 8, paddingHorizontal: 8, paddingVertical: 2 },
  badgeTxt: { fontSize: 11, fontWeight: '800' },
  destinoAviso: {
    marginTop: 7,
    backgroundColor: '#fff6e5',
    borderLeftWidth: 3,
    borderLeftColor: '#e08e3c',
    borderRadius: 6,
    paddingVertical: 7,
    paddingHorizontal: 9,
  },
  destinoTxt: { fontSize: 11.5, lineHeight: 16, color: '#5c4a2a' },
  leadsCount: { fontSize: 12.5, fontWeight: '700' },
  asignada: { fontSize: 12, fontWeight: '800', color: '#1a6470' },
  asignarBtn: { backgroundColor: 'rgba(26,100,112,0.08)', paddingVertical: 10, alignItems: 'center', borderTopWidth: 1, borderTopColor: 'rgba(26,100,112,0.15)' },
  asignarBtnTxt: { color: TEAL, fontSize: 13, fontWeight: '800' },
  leadsWrap: { paddingHorizontal: 14, paddingBottom: 6 },
  vacioLead: { fontSize: 12.5, fontStyle: 'italic', paddingVertical: 10, textAlign: 'center' },
  leadRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, borderTopWidth: 1, paddingVertical: 9 },
  leadNombre: { fontSize: 13.5, fontWeight: '700' },
  leadTel: { fontSize: 12.5, marginTop: 1 },
  leadAsesor: { fontSize: 11.5, fontWeight: '700', color: '#1a6470', marginTop: 2 },
  reparto: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingBottom: 10 },
  repartoChip: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    borderWidth: 1, borderRadius: 20, paddingVertical: 5, paddingHorizontal: 10,
  },
  repartoTxt: { fontSize: 12, fontWeight: '700' },
  repartoQuitar: { fontSize: 11, fontWeight: '900', color: TEAL, marginLeft: 1 },
  repartoNum: {
    fontSize: 11.5, fontWeight: '900', color: '#fff', backgroundColor: '#1a6470',
    borderRadius: 9, minWidth: 18, textAlign: 'center', paddingHorizontal: 5, paddingVertical: 1,
  },
  leadExtra: { fontSize: 11, marginTop: 1 },
  leadFecha: { fontSize: 10.5 },

  modalBg: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', padding: 24 },
  modalCard: { borderRadius: 16, padding: 18 },
  modalTitulo: { fontSize: 16, fontWeight: '800' },
  modalSub: { fontSize: 12.5, marginTop: 3 },
  opcionMover: {
    flexDirection: 'row', alignItems: 'flex-start', gap: 9,
    borderWidth: 1.5, borderRadius: 10, padding: 11, marginTop: 11,
  },
  opcionCaja: { fontSize: 17, lineHeight: 20 },
  opcionTitulo: { fontSize: 13, fontWeight: '800', lineHeight: 18 },
  opcionNota: { fontSize: 11.5, lineHeight: 16, marginTop: 3 },
  asesorRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 13, borderBottomWidth: 1 },
  asesorNombre: { fontSize: 14.5, fontWeight: '600' },
})

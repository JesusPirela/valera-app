// Bot de campañas (admin/supervisor).
//
// Una campaña en MODO BOT no reparte sus leads al llegar: primero los platica
// el bot. Aquí se ve, por campaña:
//   · 📋 Leads      — todos los leads de la campaña que aún no tienen bot:
//                    se eligen (uno, varios o todos) y el bot los contacta.
//   · Con el bot   — leads que el bot no ha contactado o con los que platica.
//   · ✅ Listos     — perfilados / con cita propuesta / pidieron asesor: se
//                    asignan a un asesor y le llegan a su CRM.
//   · 📜 Historial  — todas las pláticas (asignadas, no interesadas, etc.).
// También se elige el asesor automático: si está puesto, cada lead listo le
// llega solo, en cuanto pasa.
import { useCallback, useMemo, useState } from 'react'
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator, Modal, Switch, Alert, Platform } from 'react-native'
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { supabase } from '../../lib/supabase'
import { useColors } from '../../lib/ThemeContext'

const TEAL = '#1a6470'
type Camp = { id: string; nombre: string; estado: string | null; modo_bot: boolean; bot_asesor_auto: string | null }
type Conv = {
  id: string; nombre: string | null; telefono: string | null; estado: string; motivo_listo: string | null
  perfil: Record<string, unknown>; cita: { texto?: string } | null; mensajes: { rol: string; texto: string }[]
  asignado_a: string | null; cliente_id: string | null; updated_at: string; listo_at: string | null; simulacion: boolean; bot_pausado?: boolean
}
type Asesor = { id: string; nombre: string }
type LeadC = { id: string; nombre: string | null; telefono: string | null; cliente_id: string | null; lead_created_at: string | null; ad_set: string | null; cli?: { estado: string | null; responsable_id: string | null } }

const ESTADO: Record<string, { txt: string; color: string }> = {
  pendiente: { txt: 'Sin contactar', color: '#64748b' },
  conversando: { txt: 'Platicando', color: '#0284c7' },
  listo: { txt: 'Listo', color: '#16a34a' },
  asignado: { txt: 'En CRM', color: '#7c3aed' },
  no_interesa: { txt: 'No le interesa', color: '#dc2626' },
  sin_respuesta: { txt: 'No contestó', color: '#b45309' },
}
const MOTIVO: Record<string, string> = { perfilado: '🧾 Perfilado', cita: '📅 Con cita propuesta', pidio_asesor: '🙋 Pidió asesor' }

const avisar = (t: string, m: string) => Platform.OS === 'web' ? window.alert(`${t}\n\n${m}`) : Alert.alert(t, m)
const dinero = (n: unknown) => Number(n) > 0 ? `$${Number(n).toLocaleString('es-MX')}` : null

export default function BotCampanias() {
  const c = useColors()
  const [camps, setCamps] = useState<Camp[]>([])
  const { camp: campParam } = useLocalSearchParams<{ camp?: string }>()
  const [sel, setSel] = useState<string | null>(campParam ?? null)
  // Conteos por campaña para la lista de campañas (cada una con SUS listas).
  const [conteos, setConteos] = useState<Record<string, Record<string, number>>>({})
  const [contactar, setContactar] = useState<Conv | null>(null)
  const [convs, setConvs] = useState<Conv[]>([])
  const [asesores, setAsesores] = useState<Asesor[]>([])
  const [tab, setTab] = useState<'leads' | 'bot' | 'listos' | 'historial'>('bot')
  const [leads, setLeads] = useState<LeadC[]>([])
  const [leadsSel, setLeadsSel] = useState<Set<string>>(new Set())
  const [mandando, setMandando] = useState(false)
  const [cargando, setCargando] = useState(true)
  const [config, setConfig] = useState(false)
  const [elegidos, setElegidos] = useState<Set<string>>(new Set())
  const [picker, setPicker] = useState<null | 'asignar' | 'auto'>(null)
  const [trabajando, setTrabajando] = useState(false)

  const cargar = useCallback(async () => {
    const [{ data: cs }, { data: ps }] = await Promise.all([
      supabase.from('campanias').select('id, nombre, estado, modo_bot, bot_asesor_auto').order('created_at', { ascending: false }),
      supabase.from('profiles').select('id, nombre, role')
        .in('role', ['prospectador', 'prospectador_plus', 'asesor', 'supervisor', 'gerente', 'admin']).order('nombre'),
    ])
    const lista = (cs ?? []) as Camp[]
    setCamps(lista)
    setAsesores(((ps ?? []) as any[]).filter(p => p.nombre?.trim()).map(p => ({ id: p.id, nombre: p.nombre })))
    const actual = sel && lista.some(b => b.id === sel) ? sel : null
    if (sel && !actual) setSel(null)
    {
      const { data: todos } = await supabase.from('bot_conversaciones').select('campania_id, estado')
      const k: Record<string, Record<string, number>> = {}
      for (const x of (todos ?? []) as { campania_id: string; estado: string }[]) {
        k[x.campania_id] ??= {}; k[x.campania_id][x.estado] = (k[x.campania_id][x.estado] ?? 0) + 1
      }
      setConteos(k)
    }
    if (actual) {
      const { data } = await supabase.from('bot_conversaciones')
        .select('id, lead_id, nombre, telefono, estado, motivo_listo, perfil, cita, mensajes, asignado_a, cliente_id, updated_at, listo_at, simulacion, bot_pausado')
        .eq('campania_id', actual).order('updated_at', { ascending: false })
      setConvs((data ?? []) as Conv[])
      // Leads de la campaña que todavía no tienen plática con el bot.
      const conBotIds = new Set(((data ?? []) as { lead_id?: string }[]).map(x => x.lead_id))
      const { data: ls } = await supabase.from('leads_campania')
        .select('id, nombre, telefono, cliente_id, lead_created_at, ad_set')
        .eq('campania_id', actual).order('lead_created_at', { ascending: false }).limit(1000)
      const sinBot = ((ls ?? []) as LeadC[]).filter(l => !conBotIds.has(l.id))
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
  const nombreDe = useMemo(() => Object.fromEntries(asesores.map(a => [a.id, a.nombre])), [asesores])
  const conBot = convs.filter(v => v.estado === 'pendiente' || v.estado === 'conversando')
  const listos = convs.filter(v => v.estado === 'listo')
  const lista = tab === 'bot' ? conBot : tab === 'listos' ? listos : convs

  async function cambiarModo(cp: Camp, v: boolean) {
    const { error } = await supabase.from('campanias').update({ modo_bot: v }).eq('id', cp.id)
    if (error) return avisar('No se pudo', error.message)
    if (v) setSel(cp.id)
    cargar()
  }
  async function ponerAuto(asesor: string | null) {
    if (!camp) return
    setPicker(null)
    const { error } = await supabase.from('campanias').update({ bot_asesor_auto: asesor }).eq('id', camp.id)
    if (error) return avisar('No se pudo', error.message)
    // Los que ya estaban listos también se le mandan.
    if (asesor && listos.length) await asignar(asesor, listos.map(l => l.id), true)
    else cargar()
  }
  async function asignar(asesor: string, ids: string[], callado = false) {
    setPicker(null); setTrabajando(true)
    let ok = 0; const errores: string[] = []
    for (const id of ids) {
      const { error } = await supabase.rpc('bot_asignar', { p_conv: id, p_asesor: asesor })
      if (error) errores.push(error.message); else ok++
    }
    setTrabajando(false); setElegidos(new Set())
    if (!callado || errores.length) {
      avisar(ok ? `✅ ${ok} lead${ok === 1 ? '' : 's'} enviado${ok === 1 ? '' : 's'} a ${nombreDe[asesor] ?? 'el asesor'}` : 'No se pudo',
        errores.length ? errores[0] : 'Ya le aparecen en su CRM con el perfil y la plática del bot.')
    }
    cargar()
  }
  async function mandarAlBot(ids: string[]) {
    if (!ids.length) return
    const msg = `El bot le va a escribir por WhatsApp a ${ids.length} lead${ids.length === 1 ? '' : 's'} (primer mensaje con la plantilla). ¿Seguro?`
    const ok = Platform.OS === 'web' ? window.confirm(msg)
      : await new Promise<boolean>(r => Alert.alert('Mandar al bot', msg, [{ text: 'Cancelar', style: 'cancel', onPress: () => r(false) }, { text: 'Sí, mandar', onPress: () => r(true) }]))
    if (!ok) return
    setMandando(true)
    const tot = { enviados: 0, yaContactados: 0, errores: [] as string[] }
    for (let i = 0; i < ids.length; i += 25) {
      const { data, error } = await supabase.functions.invoke('bot-campania', { body: { contactar_leads: ids.slice(i, i + 25) } })
      if (error || data?.error) { tot.errores.push(data?.error ?? error?.message ?? 'Error'); break }
      tot.enviados += data.enviados ?? 0; tot.yaContactados += data.yaContactados ?? 0; tot.errores.push(...(data.errores ?? []))
    }
    setMandando(false); setLeadsSel(new Set())
    avisar(tot.enviados ? `🤖 El bot ya les escribió a ${tot.enviados}` : 'No se mandó ninguno',
      [tot.yaContactados ? `${tot.yaContactados} ya tenían plática con el bot.` : '', tot.errores.length ? `Errores: ${tot.errores.slice(0, 3).join(' · ')}` : '', tot.enviados ? 'Los ves en la pestaña 🤖 Con el bot.' : ''].filter(Boolean).join('\n'))
    if (tot.enviados) setTab('bot')
    cargar()
  }
  const alternarLead = (id: string) => setLeadsSel(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n })
  const alternar = (id: string) => setElegidos(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n })

  return (
    <View style={[s.page, { backgroundColor: c.bg }]}>
      <View style={s.header}>
        <TouchableOpacity onPress={() => sel ? (setSel(null), setTab('bot'), setElegidos(new Set())) : router.canGoBack() ? router.back() : router.replace('/(admin)/leads-campanias')}>
          <Text style={{ color: '#fff', fontSize: 20 }}>←</Text>
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={s.headerTitle} numberOfLines={1}>🤖 {camp ? camp.nombre : 'Bot de campañas'}</Text>
          <Text style={s.headerSub}>{camp ? 'Sus leads con el bot, sus listos y su historial' : 'Cada campaña con sus propias listas'}</Text>
        </View>
        <TouchableOpacity style={s.btnHead} onPress={() => router.push('/(admin)/simulador-bot')}>
          <Text style={s.btnHeadTxt}>🧪</Text>
        </TouchableOpacity>
        <TouchableOpacity style={s.btnHead} onPress={() => setConfig(true)}>
          <Text style={s.btnHeadTxt}>⚙️</Text>
        </TouchableOpacity>
      </View>

      {cargando ? <ActivityIndicator color={TEAL} style={{ marginTop: 40 }} /> : (
        <>
          {/* Lista de campañas en modo bot: cada una abre SUS listas */}
          {!sel && (
            <ScrollView contentContainerStyle={{ padding: 12, gap: 10 }}>
              {!camps.length && (
                <Text style={[s.vacio, { color: c.textMute }]}>Todavía no hay campañas.</Text>
              )}
              {/* Todas las campañas: primero las que tienen leads con el bot o el bot
                  automático prendido, luego las activas y al final las demás. */}
              {[...camps].sort((a, b) => {
                const peso = (x: Camp) => (conteos[x.id] || x.modo_bot ? 0 : x.estado === 'ACTIVE' ? 1 : 2)
                return peso(a) - peso(b)
              }).map(x => {
                const k = conteos[x.id] ?? {}
                const n = (e: string) => k[e] ?? 0
                return (
                  <TouchableOpacity key={x.id} style={[s.card, { backgroundColor: c.card, borderColor: c.border }]}
                    onPress={() => { setSel(x.id); setTab(n('listo') ? 'listos' : (n('pendiente') + n('conversando')) ? 'bot' : 'leads'); setElegidos(new Set()); setLeadsSel(new Set()); setCargando(true) }}>
                    <View style={[s.fila, { gap: 6 }]}>
                      <Text style={[s.nombre, { color: c.text, flexShrink: 1 }]} numberOfLines={1}>{x.nombre}</Text>
                      {x.estado === 'ACTIVE' && <Text style={{ color: '#16a34a', fontSize: 11, fontWeight: '800' }}>● Activa</Text>}
                    </View>
                    <View style={[s.fila, { gap: 6, marginTop: 4 }]}>
                      {[['🤖 Con el bot', n('pendiente') + n('conversando'), '#0284c7'], ['✅ Listos', n('listo'), '#16a34a'], ['👤 En CRM', n('asignado'), '#7c3aed'], ['✖ No interesa', n('no_interesa'), '#dc2626']].map(([t2, v, col]) => (
                        <View key={String(t2)} style={[s.badge, { backgroundColor: String(col) + '22' }]}>
                          <Text style={{ color: String(col), fontSize: 11, fontWeight: '800' }}>{t2}: {v}</Text>
                        </View>
                      ))}
                    </View>
                    <Text style={{ color: c.textMute, fontSize: 12, marginTop: 4 }}>
                      {x.modo_bot ? '🤖 Bot automático con leads nuevos' : 'Bot automático apagado (⚙️)'} · {x.bot_asesor_auto ? `Listos van solos a 👤 ${nombreDe[x.bot_asesor_auto] ?? 'asesor'}` : 'Listos se asignan a mano'}  ›
                    </Text>
                  </TouchableOpacity>
                )
              })}
            </ScrollView>
          )}

          {!!camp && (
            <>
              <TouchableOpacity style={[s.auto, { backgroundColor: c.card, borderColor: c.border }]} onPress={() => setPicker('auto')}>
                <Text style={{ color: c.textMute, fontSize: 12 }}>Asesor automático (los listos le llegan solos)</Text>
                <Text style={{ color: camp.bot_asesor_auto ? '#7c3aed' : c.text, fontWeight: '800' }}>
                  {camp.bot_asesor_auto ? `👤 ${nombreDe[camp.bot_asesor_auto] ?? 'Asesor'}` : 'Nadie: los asigno yo a mano  ›'}
                </Text>
              </TouchableOpacity>

              <View style={s.tabs}>
                {([['leads', `📋 Leads (${leads.length})`], ['bot', `🤖 Con el bot (${conBot.length})`], ['listos', `✅ Listos (${listos.length})`], ['historial', `📜 Historial (${convs.length})`]] as const).map(([k, txt]) => (
                  <TouchableOpacity key={k} onPress={() => setTab(k)}
                    style={[s.tab, { backgroundColor: tab === k ? TEAL : c.card, borderColor: tab === k ? TEAL : c.border }]}>
                    <Text style={{ color: tab === k ? '#fff' : c.textMute, fontWeight: '800', fontSize: 12 }}>{txt}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              {tab === 'leads' && (
                <ScrollView contentContainerStyle={{ padding: 12, gap: 8, paddingBottom: 90 }}>
                  {!leads.length ? (
                    <Text style={[s.vacio, { color: c.textMute }]}>Todos los leads de esta campaña ya tienen plática con el bot (o no hay leads).</Text>
                  ) : (
                    <View style={[s.fila, { gap: 8, flexWrap: 'wrap' }]}>
                      <TouchableOpacity style={[s.btn, { backgroundColor: '#475569' }]}
                        onPress={() => setLeadsSel(leadsSel.size === leads.length ? new Set() : new Set(leads.map(l => l.id)))}>
                        <Text style={s.btnTxt}>{leadsSel.size === leads.length ? '☐ Quitar todos' : `☑ Elegir todos (${leads.length})`}</Text>
                      </TouchableOpacity>
                      <Text style={{ color: c.textMute, fontSize: 12, flex: 1 }}>Elige uno, varios o todos y el bot les escribe por WhatsApp. Si ya son clientes de un asesor, la plática se liga a su ficha y le avisa cuando quedan listos.</Text>
                    </View>
                  )}
                  {leads.map(l => {
                    const on = leadsSel.has(l.id)
                    return (
                      <View key={l.id} style={[s.card, s.fila, { backgroundColor: c.card, borderColor: on ? '#16a34a' : c.border, gap: 10 }]}>
                        <TouchableOpacity onPress={() => alternarLead(l.id)}>
                          <Text style={{ fontSize: 20, color: on ? '#16a34a' : c.textMute }}>{on ? '☑' : '☐'}</Text>
                        </TouchableOpacity>
                        <TouchableOpacity style={{ flex: 1 }} onPress={() => alternarLead(l.id)}>
                          <Text style={[s.nombre, { color: c.text }]} numberOfLines={1}>{l.nombre || 'Sin nombre'}</Text>
                          <Text style={{ color: c.textMute, fontSize: 12 }} numberOfLines={1}>
                            {[l.telefono, l.lead_created_at ? new Date(l.lead_created_at).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' }) : null,
                              l.cli?.responsable_id ? `👤 ${nombreDe[l.cli.responsable_id] ?? 'asesor'}` : 'Sin asesor', l.cli?.estado?.replace(/_/g, ' ')].filter(Boolean).join(' · ')}
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity style={[s.btn, { backgroundColor: '#188741' }]} disabled={mandando} onPress={() => mandarAlBot([l.id])}>
                          <Text style={s.btnTxt}>🤖 Contactar</Text>
                        </TouchableOpacity>
                      </View>
                    )
                  })}
                </ScrollView>
              )}

              {tab !== 'leads' && <ScrollView contentContainerStyle={{ padding: 12, gap: 10, paddingBottom: 90 }}>
                {!lista.length && (
                  <Text style={[s.vacio, { color: c.textMute }]}>
                    {tab === 'bot' ? 'No hay leads con el bot ahora.' : tab === 'listos' ? 'Todavía no hay leads listos. Aparecen aquí cuando el bot los perfila o les propone cita.' : 'Sin pláticas todavía.'}
                  </Text>
                )}
                {lista.map(v => {
                  const e = ESTADO[v.estado] ?? { txt: v.estado, color: '#64748b' }
                  const p = v.perfil ?? {}
                  const datos = [p.operacion === 'renta' ? 'Renta' : p.operacion ? 'Compra' : null, p.zona, dinero(p.presupuesto), p.pago, p.recamaras ? `${p.recamaras} rec` : null].filter(Boolean).join(' · ')
                  const ultimo = v.mensajes?.[v.mensajes.length - 1]
                  return (
                    <View key={v.id} style={[s.card, { backgroundColor: c.card, borderColor: elegidos.has(v.id) ? '#16a34a' : c.border }]}>
                      <View style={s.fila}>
                        {tab === 'listos' && (
                          <TouchableOpacity onPress={() => alternar(v.id)} style={{ paddingRight: 8 }}>
                            <Text style={{ fontSize: 20, color: elegidos.has(v.id) ? '#16a34a' : c.textMute }}>{elegidos.has(v.id) ? '☑' : '☐'}</Text>
                          </TouchableOpacity>
                        )}
                        <View style={{ flex: 1 }}>
                          <Text style={[s.nombre, { color: c.text }]}>{v.nombre ?? 'Lead'}</Text>
                          <Text style={{ color: c.textMute, fontSize: 12 }}>{v.telefono}</Text>
                        </View>
                        <View style={[s.badge, { backgroundColor: e.color + '22' }]}>
                          <Text style={{ color: e.color, fontSize: 11, fontWeight: '800' }}>{e.txt}</Text>
                        </View>
                      </View>
                      {!!v.bot_pausado && <Text style={{ color: '#7c3aed', fontSize: 12, fontWeight: '800' }}>✋ Una persona tomó la plática (el bot no contesta)</Text>}
                      {!!v.motivo_listo && <Text style={{ color: '#16a34a', fontSize: 12, fontWeight: '700' }}>{MOTIVO[v.motivo_listo]}</Text>}
                      {!!datos && <Text style={{ color: c.text, fontSize: 12 }}>🧾 {datos}</Text>}
                      {!!v.cita?.texto && <Text style={{ color: '#b45309', fontSize: 12 }}>📅 Cita propuesta (sin confirmar): {v.cita.texto}</Text>}
                      {!!v.asignado_a && <Text style={{ color: '#7c3aed', fontSize: 12 }}>👤 En el CRM de {nombreDe[v.asignado_a] ?? 'un asesor'}</Text>}
                      {!!ultimo && <Text style={{ color: c.textMute, fontSize: 12 }} numberOfLines={2}>{ultimo.rol === 'bot' ? '🤖' : '💬'} {ultimo.texto}</Text>}
                      <View style={[s.fila, { gap: 8, marginTop: 4 }]}>
                        <TouchableOpacity style={[s.btn, { backgroundColor: v.estado === 'pendiente' ? '#188741' : TEAL }]}
                          onPress={() => v.estado === 'pendiente' ? setContactar(v) : router.push(`/(admin)/simulador-bot?conv=${v.id}`)}>
                          <Text style={s.btnTxt}>{v.estado === 'pendiente' ? '🤖 Que el bot lo contacte' : `💬 ${v.simulacion ? 'Simulación' : 'Plática'} (${v.mensajes?.length ?? 0})`}</Text>
                        </TouchableOpacity>
                        {v.estado !== 'pendiente' && v.simulacion && !v.asignado_a && v.estado !== 'no_interesa' && (
                          <TouchableOpacity style={[s.btn, { backgroundColor: '#188741' }]} onPress={() => setContactar(v)}>
                            <Text style={s.btnTxt}>📲 Contactar por WhatsApp</Text>
                          </TouchableOpacity>
                        )}
                        {v.estado === 'listo' && (
                          <TouchableOpacity style={[s.btn, { backgroundColor: '#7c3aed' }]} onPress={() => { setElegidos(new Set([v.id])); setPicker('asignar') }}>
                            <Text style={s.btnTxt}>👤 Asignar</Text>
                          </TouchableOpacity>
                        )}
                        {!!v.cliente_id && (
                          <TouchableOpacity style={[s.btn, { backgroundColor: '#475569' }]} onPress={() => router.push(`/(prospectador)/detalle-cliente?id=${v.cliente_id}`)}>
                            <Text style={s.btnTxt}>Ver cliente</Text>
                          </TouchableOpacity>
                        )}
                      </View>
                    </View>
                  )
                })}
              </ScrollView>}

              {tab === 'leads' && leadsSel.size > 0 && (
                <TouchableOpacity style={[s.flotante, { backgroundColor: '#188741' }]} onPress={() => mandarAlBot([...leadsSel])} disabled={mandando}>
                  {mandando ? <ActivityIndicator color="#fff" /> : <Text style={s.btnTxt}>🤖 Que el bot contacte a {leadsSel.size}</Text>}
                </TouchableOpacity>
              )}

              {tab === 'listos' && elegidos.size > 0 && (
                <TouchableOpacity style={s.flotante} onPress={() => setPicker('asignar')} disabled={trabajando}>
                  {trabajando ? <ActivityIndicator color="#fff" /> : <Text style={s.btnTxt}>👤 Asignar {elegidos.size} a un asesor</Text>}
                </TouchableOpacity>
              )}
            </>
          )}
        </>
      )}

      {/* Elegir asesor */}
      <Modal visible={!!picker} transparent animationType="fade" onRequestClose={() => setPicker(null)}>
        <View style={s.fondo}>
          <View style={[s.modal, { backgroundColor: c.card }]}>
            <Text style={[s.nombre, { color: c.text, marginBottom: 8 }]}>
              {picker === 'auto' ? 'Asesor automático de esta campaña' : `Asignar ${elegidos.size} lead${elegidos.size === 1 ? '' : 's'} a…`}
            </Text>
            <ScrollView style={{ maxHeight: 380 }}>
              {picker === 'auto' && (
                <TouchableOpacity style={s.opcion} onPress={() => ponerAuto(null)}>
                  <Text style={{ color: c.text }}>Nadie (los asigno yo a mano)</Text>
                </TouchableOpacity>
              )}
              {asesores.map(a => (
                <TouchableOpacity key={a.id} style={s.opcion}
                  onPress={() => picker === 'auto' ? ponerAuto(a.id) : asignar(a.id, [...elegidos])}>
                  <Text style={{ color: c.text }}>{a.nombre}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
            <TouchableOpacity onPress={() => setPicker(null)} style={{ marginTop: 10, alignSelf: 'flex-end' }}>
              <Text style={{ color: c.textMute, fontWeight: '700' }}>Cancelar</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Cómo lo contacta el bot */}
      <Modal visible={!!contactar} transparent animationType="fade" onRequestClose={() => setContactar(null)}>
        <View style={s.fondo}>
          <View style={[s.modal, { backgroundColor: c.card }]}>
            <Text style={[s.nombre, { color: c.text }]}>¿Cómo contacta el bot a {contactar?.nombre}?</Text>
            <TouchableOpacity style={[s.btn, { backgroundColor: '#188741', marginTop: 12, paddingVertical: 12 }]} disabled={trabajando}
              onPress={async () => {
                if (!contactar) return
                setTrabajando(true)
                const { data, error } = await supabase.functions.invoke('bot-campania', { body: { conversacion_id: contactar.id, inicio: true, real: true } })
                setTrabajando(false)
                const err = data?.error ?? (error ? error.message : null)
                if (err) return avisar('No se pudo mandar', err)
                const id = contactar.id
                setContactar(null)
                router.push(`/(admin)/simulador-bot?conv=${id}`)
              }}>
              {trabajando ? <ActivityIndicator color="#fff" /> : <Text style={s.btnTxt}>📲 Por WhatsApp de verdad</Text>}
            </TouchableOpacity>
            <Text style={{ color: c.textMute, fontSize: 11, marginTop: 4 }}>
              Le llega la plantilla aprobada al {contactar?.telefono} y el bot contesta lo que responda.
            </Text>
            <TouchableOpacity style={[s.btn, { backgroundColor: TEAL, marginTop: 12, paddingVertical: 12 }]}
              onPress={() => { const id = contactar?.id; setContactar(null); router.push(`/(admin)/simulador-bot?conv=${id}`) }}>
              <Text style={s.btnTxt}>🧪 Simular aquí (no le llega nada)</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => setContactar(null)} style={{ marginTop: 12, alignSelf: 'flex-end' }}>
              <Text style={{ color: c.textMute, fontWeight: '700' }}>Cancelar</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Qué campañas usan el bot */}
      <Modal visible={config} transparent animationType="fade" onRequestClose={() => setConfig(false)}>
        <View style={s.fondo}>
          <View style={[s.modal, { backgroundColor: c.card }]}>
            <Text style={[s.nombre, { color: c.text }]}>Campañas en modo bot</Text>
            <Text style={{ color: c.textMute, fontSize: 12, marginBottom: 8 }}>
              Sus leads nuevos se quedan con el bot en vez de irse directo a un asesor.
            </Text>
            <ScrollView style={{ maxHeight: 400 }}>
              {camps.map(x => (
                <View key={x.id} style={[s.fila, s.opcion]}>
                  <Text style={{ color: c.text, flex: 1 }} numberOfLines={2}>{x.nombre}</Text>
                  <Switch value={x.modo_bot} onValueChange={v => cambiarModo(x, v)} />
                </View>
              ))}
            </ScrollView>
            <TouchableOpacity onPress={() => setConfig(false)} style={{ marginTop: 10, alignSelf: 'flex-end' }}>
              <Text style={{ color: TEAL, fontWeight: '800' }}>Listo</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  )
}

const s = StyleSheet.create({
  page: { flex: 1 },
  header: { backgroundColor: TEAL, paddingTop: 50, paddingBottom: 14, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 10 },
  headerTitle: { color: '#fff', fontSize: 17, fontWeight: '800' },
  headerSub: { color: 'rgba(255,255,255,0.75)', fontSize: 12 },
  btnHead: { backgroundColor: 'rgba(255,255,255,0.18)', borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8 },
  btnHeadTxt: { color: '#fff', fontWeight: '800', fontSize: 14 },
  chips: { gap: 8, paddingHorizontal: 12, paddingTop: 12 },
  chip: { borderWidth: 1, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 6, maxWidth: 240 },
  auto: { marginHorizontal: 12, marginTop: 10, borderWidth: 1, borderRadius: 12, padding: 10, gap: 2 },
  tabs: { flexDirection: 'row', gap: 6, paddingHorizontal: 12, paddingTop: 10 },
  tab: { flex: 1, borderWidth: 1, borderRadius: 10, paddingVertical: 8, alignItems: 'center' },
  vacio: { textAlign: 'center', marginTop: 30, paddingHorizontal: 20 },
  card: { borderWidth: 1.5, borderRadius: 12, padding: 12, gap: 4 },
  fila: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' },
  nombre: { fontSize: 15, fontWeight: '800' },
  badge: { borderRadius: 10, paddingHorizontal: 8, paddingVertical: 3 },
  btn: { borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 },
  btnTxt: { color: '#fff', fontWeight: '800', fontSize: 12 },
  flotante: { position: 'absolute', bottom: 20, left: 20, right: 20, backgroundColor: '#7c3aed', borderRadius: 14, paddingVertical: 14, alignItems: 'center' },
  fondo: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', padding: 20 },
  modal: { borderRadius: 16, padding: 16 },
  opcion: { paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#8884' },
})

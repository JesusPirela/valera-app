// "Mi agencia" para una cuenta de inmobiliaria aliada. Desde que se decidió
// que esta pantalla ES la pestaña "Perfil" para un rol aliado (ver
// perfil.tsx: renderiza <MiAgenciaAliadoContent> en vez de su UI normal),
// vive como un componente exportado aparte del default: perfil.tsx lo
// monta directo (sin navegar), pasándole a dónde ir para los datos de
// cuenta (nombre/teléfono/modo oscuro/cerrar sesión), que viven en
// ajustes-aliado.tsx. El default de abajo es solo por si algo todavía
// navega a esta ruta directamente.
//
// El nombre de la inmobiliaria se deja TAL CUAL de solo lectura — hay un
// trigger a propósito (20261128b_aliado_titular.sql) que solo deja tocar
// logo_url/sitio_web; cualquier otro cambio lo rechaza la base, así que no
// tiene caso ni mostrar un campo editable para eso.
import { useCallback, useState } from 'react'
import {
  View, Text, StyleSheet, ScrollView, TextInput, TouchableOpacity,
  ActivityIndicator, Platform, Alert,
} from 'react-native'
import { useFocusEffect, router } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { supabase } from '../../lib/supabase'
import { useColors } from '../../lib/ThemeContext'
import { calcularCrmMetricas, type CrmMetricas } from '../../lib/crmMetricas'
import CrmMetricasPanel from '../../components/CrmMetricasPanel'

type Estadisticas = { disponibles: number; vendidas: number; rentadas: number; publicaciones: number; vistas: number }
type Miembro = { id: string; nombre: string | null; role: string; created_at: string }

function alerta(msg: string) {
  if (Platform.OS === 'web') window.alert(msg)
  else Alert.alert('Aviso', msg)
}

export default function MiAgenciaAliado() {
  return <MiAgenciaAliadoContent onAjustes={() => router.push('/(prospectador)/ajustes-aliado' as any)} />
}

export function MiAgenciaAliadoContent({ onAjustes }: { onAjustes?: () => void }) {
  const c = useColors()
  const [cargando, setCargando] = useState(true)
  const [esTitular, setEsTitular] = useState(false)
  const [inmobiliariaId, setInmobiliariaId] = useState<string | null>(null)

  const [stats, setStats] = useState<Estadisticas | null>(null)
  const [citasCount, setCitasCount] = useState(0)
  const [crm, setCrm] = useState<CrmMetricas | null>(null)

  const [equipo, setEquipo] = useState<Miembro[]>([])
  const [limiteUsuarios, setLimiteUsuarios] = useState<number | null>(null)
  const [renombrando, setRenombrando] = useState<{ id: string; nombre: string } | null>(null)
  const [eliminandoId, setEliminandoId] = useState<string | null>(null)

  const [logoUrl, setLogoUrl] = useState('')
  const [sitioWeb, setSitioWeb] = useState('')
  const [guardando, setGuardando] = useState(false)

  const cargar = useCallback(async () => {
    const { data: { session } } = await supabase.auth.getSession()
    if (!session) { setCargando(false); return }
    const { data: perfil } = await supabase
      .from('profiles').select('role, inmobiliaria_id').eq('id', session.user.id).single()
    if (!perfil?.inmobiliaria_id) { setCargando(false); return }
    const titular = perfil.role === 'aliado_admin'
    setEsTitular(titular)
    setInmobiliariaId(perfil.inmobiliaria_id)

    const [{ data: est }, { count: citas }, crmData, { data: inm }, eqRes] = await Promise.all([
      supabase.rpc('estadisticas_aliado'),
      // RLS ya acota esto: el titular ve las de toda la agencia, un agente
      // nada más las suyas (citas_aliado_titular / citas_aliado_propio).
      supabase.from('citas_aliado').select('id', { count: 'exact', head: true }),
      titular
        ? calcularCrmMetricas(null, 'Toda la agencia')
        : calcularCrmMetricas(session.user.id, 'Tus clientes'),
      supabase.from('inmobiliarias').select('logo_url, sitio_web').eq('id', perfil.inmobiliaria_id).single(),
      titular ? supabase.rpc('mi_equipo_aliado') : Promise.resolve({ data: null }),
    ])
    setStats((est ?? null) as Estadisticas | null)
    setCitasCount(citas ?? 0)
    setCrm(crmData)
    setLogoUrl(inm?.logo_url ?? '')
    setSitioWeb(inm?.sitio_web ?? '')
    if (titular) {
      setEquipo(((eqRes as any)?.data?.equipo ?? []) as Miembro[])
      setLimiteUsuarios((eqRes as any)?.data?.limite ?? null)
    }
    setCargando(false)
  }, [])

  useFocusEffect(useCallback(() => { cargar() }, [cargar]))

  async function guardarMarca() {
    if (!inmobiliariaId) return
    setGuardando(true)
    try {
      const { error } = await supabase.from('inmobiliarias')
        .update({ logo_url: logoUrl.trim() || null, sitio_web: sitioWeb.trim() || null })
        .eq('id', inmobiliariaId)
      if (error) throw error
      alerta('✓ Guardado')
    } catch (e: any) {
      alerta('Error: ' + (e?.message ?? 'No se pudo guardar.'))
    } finally {
      setGuardando(false)
    }
  }

  async function confirmarRenombrar() {
    if (!renombrando || !renombrando.nombre.trim()) return
    const { id, nombre } = renombrando
    setEquipo(prev => prev.map(m => m.id === id ? { ...m, nombre } : m))
    setRenombrando(null)
    const { error } = await supabase.rpc('renombrar_miembro_aliado', { p_id: id, p_nombre: nombre.trim() })
    if (error) { alerta('Error: ' + error.message); cargar() }
  }

  function eliminarMiembro(m: Miembro) {
    const confirmar = async () => {
      setEliminandoId(m.id)
      const { data, error } = await supabase.functions.invoke('eliminar-aliado-agente', { body: { userId: m.id } })
      setEliminandoId(null)
      if (error || data?.error) { alerta('Error: ' + (data?.error ?? error?.message ?? 'No se pudo eliminar.')); return }
      setEquipo(prev => prev.filter(x => x.id !== m.id))
    }
    const msg = `¿Eliminar a ${m.nombre ?? 'este usuario'}? Esta acción no se puede deshacer.`
    if (Platform.OS === 'web') { if (window.confirm(msg)) confirmar() }
    else Alert.alert('Eliminar', msg, [{ text: 'Cancelar', style: 'cancel' }, { text: 'Eliminar', style: 'destructive', onPress: confirmar }])
  }

  if (cargando) {
    return <View style={s.centro}><ActivityIndicator size="large" color={c.text} /></View>
  }

  if (!stats) {
    return (
      <View style={s.centro}>
        <Text style={{ color: c.textSub }}>No se pudo cargar la información de tu agencia.</Text>
      </View>
    )
  }

  return (
    <ScrollView style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={{ padding: 16, gap: 10 }}>
      {onAjustes && (
        <TouchableOpacity style={[s.btnAjustes, { borderColor: c.border }]} onPress={onAjustes}>
          <Ionicons name="settings-outline" size={15} color={c.textSub} />
          <Text style={[s.btnAjustesTxt, { color: c.textSub }]}>Datos de mi cuenta</Text>
          <Ionicons name="chevron-forward" size={15} color={c.textSub} />
        </TouchableOpacity>
      )}
      <View style={s.statsGrid}>
        {[
          { icono: 'home' as const, color: '#1a6470', num: stats.disponibles + stats.vendidas + stats.rentadas, lbl: 'Propiedades en catálogo' },
          { icono: 'checkmark-done' as const, color: '#2e7d32', num: stats.vendidas + stats.rentadas, lbl: 'Vendidas/rentadas' },
          { icono: 'people' as const, color: '#5e35b1', num: crm?.totalLeads ?? 0, lbl: esTitular ? 'Clientes de la agencia' : 'Tus clientes' },
          { icono: 'calendar' as const, color: '#c9a84c', num: citasCount, lbl: esTitular ? 'Citas de la agencia' : 'Tus citas' },
          { icono: 'eye' as const, color: '#1a6470', num: stats.vistas, lbl: 'Vistas de su catálogo' },
          ...(esTitular ? [{ icono: 'person' as const, color: '#5e35b1', num: equipo.length, lbl: limiteUsuarios != null ? `Usuarios activos (de ${limiteUsuarios})` : 'Usuarios activos' }] : []),
        ].map((b, i) => (
          <View key={i} style={[s.statCard, { backgroundColor: c.card, borderColor: c.border }]}>
            <View style={[s.statIcono, { backgroundColor: b.color + '22' }]}>
              <Ionicons name={b.icono} size={16} color={b.color} />
            </View>
            <Text style={[s.statNum, { color: c.text }]}>{b.num}</Text>
            <Text style={[s.statLbl, { color: c.textSub }]}>{b.lbl}</Text>
          </View>
        ))}
      </View>

      {crm && (
        <View style={[s.card, { backgroundColor: c.card, borderColor: c.border }]}>
          <Text style={[s.cardTitulo, { color: c.text }]}>Estado de seguimiento</Text>
          <Text style={[s.cardSub, { color: c.textSub, marginBottom: 10 }]}>
            {esTitular ? 'En qué etapa va cada cliente, de toda tu agencia.' : 'En qué etapa van tus clientes.'}
          </Text>
          <CrmMetricasPanel metricas={crm} c={c} />
        </View>
      )}

      {esTitular && (
        <>
          <View style={[s.card, { backgroundColor: c.card, borderColor: c.border }]}>
            <Text style={[s.cardTitulo, { color: c.text }]}>Marca</Text>
            <Text style={[s.cardSub, { color: c.textSub }]}>
              Lo que ven tus agentes en la cabecera de su app. El nombre de la inmobiliaria solo lo puede cambiar Valera.
            </Text>
            <Text style={[s.label, { color: c.textSub }]}>URL del logo</Text>
            <TextInput
              style={[s.input, { backgroundColor: c.input, borderColor: c.inputBorder, color: c.inputText }]}
              value={logoUrl} onChangeText={setLogoUrl}
              placeholder="https://…" placeholderTextColor={c.placeholder} autoCapitalize="none"
            />
            <Text style={[s.label, { color: c.textSub }]}>Sitio web</Text>
            <TextInput
              style={[s.input, { backgroundColor: c.input, borderColor: c.inputBorder, color: c.inputText }]}
              value={sitioWeb} onChangeText={setSitioWeb}
              placeholder="https://…" placeholderTextColor={c.placeholder} autoCapitalize="none"
            />
            <TouchableOpacity style={[s.btn, guardando && { opacity: 0.6 }]} onPress={guardarMarca} disabled={guardando}>
              {guardando ? <ActivityIndicator color="#fff" size="small" /> : <Text style={s.btnTxt}>Guardar</Text>}
            </TouchableOpacity>
          </View>

          <View style={[s.card, { backgroundColor: c.card, borderColor: c.border }]}>
            <Text style={[s.cardTitulo, { color: c.text }]}>Tu equipo</Text>
            <Text style={[s.cardSub, { color: c.textSub }]}>
              {equipo.length} cuenta{equipo.length === 1 ? '' : 's'}{limiteUsuarios != null ? ` de ${limiteUsuarios}` : ''}
            </Text>
            {equipo.map(m => (
              <View key={m.id} style={[s.fila, { borderColor: c.border }]}>
                {renombrando?.id === m.id ? (
                  <TextInput
                    style={[s.renombrarInput, { color: c.text, borderColor: c.border }]}
                    value={renombrando.nombre}
                    onChangeText={v => setRenombrando({ id: m.id, nombre: v })}
                    autoFocus
                    onSubmitEditing={confirmarRenombrar}
                  />
                ) : (
                  <Text style={[s.filaNombre, { color: c.text }]}>{m.nombre ?? 'Sin nombre'}</Text>
                )}
                <Text style={[s.filaRol, { color: c.textSub }]}>
                  {m.role === 'aliado_admin' ? 'Titular' : 'Agente'}
                </Text>
                {m.role !== 'aliado_admin' && (
                  <View style={{ flexDirection: 'row', gap: 6 }}>
                    {renombrando?.id === m.id ? (
                      <TouchableOpacity onPress={confirmarRenombrar} style={s.filaBtn}>
                        <Ionicons name="checkmark" size={16} color="#2e7d32" />
                      </TouchableOpacity>
                    ) : (
                      <TouchableOpacity onPress={() => setRenombrando({ id: m.id, nombre: m.nombre ?? '' })} style={s.filaBtn}>
                        <Ionicons name="pencil-outline" size={15} color={c.textSub} />
                      </TouchableOpacity>
                    )}
                    <TouchableOpacity onPress={() => eliminarMiembro(m)} style={s.filaBtn} disabled={eliminandoId === m.id}>
                      {eliminandoId === m.id
                        ? <ActivityIndicator size="small" color="#c0392b" />
                        : <Ionicons name="trash-outline" size={15} color="#c0392b" />}
                    </TouchableOpacity>
                  </View>
                )}
              </View>
            ))}
          </View>
        </>
      )}
    </ScrollView>
  )
}

const s = StyleSheet.create({
  centro: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  btnAjustes: {
    flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 11,
    paddingHorizontal: 14, paddingVertical: 11,
  },
  btnAjustesTxt: { flex: 1, fontSize: 13.5, fontWeight: '700' },
  statsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 9 },
  statCard: { flexBasis: '47%', flexGrow: 1, borderWidth: 1, borderRadius: 13, padding: 12, gap: 4 },
  statIcono: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  statNum: { fontSize: 19, fontWeight: '900' },
  statLbl: { fontSize: 11 },
  card: { borderWidth: 1, borderRadius: 14, padding: 14, gap: 6 },
  cardTitulo: { fontSize: 15, fontWeight: '800' },
  cardSub: { fontSize: 12.5 },
  label: { fontSize: 12, fontWeight: '600', marginTop: 6 },
  input: { borderWidth: 1, borderRadius: 9, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14 },
  btn: { backgroundColor: '#5e35b1', borderRadius: 9, paddingVertical: 11, alignItems: 'center', marginTop: 6 },
  btnTxt: { color: '#fff', fontWeight: '800', fontSize: 14 },
  fila: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, borderTopWidth: 1 },
  filaNombre: { fontSize: 13.5, fontWeight: '700', flex: 1 },
  filaRol: { fontSize: 12 },
  filaBtn: { padding: 4 },
  renombrarInput: {
    flex: 1, fontSize: 13.5, fontWeight: '700', borderWidth: 1, borderRadius: 7,
    paddingHorizontal: 8, paddingVertical: 4,
  },
})

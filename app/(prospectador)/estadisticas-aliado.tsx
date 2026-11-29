// Estadísticas para una cuenta de inmobiliaria aliada, viviendo DENTRO de
// (prospectador) (ver nueva-propiedad-aliado.tsx: mismo motivo, no sacarlos
// de la app real). estadisticas_aliado() ya es "para titular y agente por
// igual" (20261129_estadisticas_aliado.sql) — lo único que cambia por rol es
// el embudo de CRM: el titular ve el de TODA la agencia (se lo permite la
// RLS clientes_select_aliado_titular), un agente ve nada más el suyo.
import { useCallback, useState } from 'react'
import { View, Text, StyleSheet, ScrollView, ActivityIndicator } from 'react-native'
import { useFocusEffect } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { supabase } from '../../lib/supabase'
import { useColors } from '../../lib/ThemeContext'
import { calcularCrmMetricas, type CrmMetricas } from '../../lib/crmMetricas'
import CrmMetricasPanel from '../../components/CrmMetricasPanel'

type Estadisticas = { disponibles: number; vendidas: number; rentadas: number; publicaciones: number; vistas: number }

export default function EstadisticasAliado() {
  const c = useColors()
  const [cargando, setCargando] = useState(true)
  const [esTitular, setEsTitular] = useState(false)
  const [stats, setStats] = useState<Estadisticas | null>(null)
  const [crm, setCrm] = useState<CrmMetricas | null>(null)

  const cargar = useCallback(async () => {
    const { data: { session } } = await supabase.auth.getSession()
    if (!session) { setCargando(false); return }
    const { data: perfil } = await supabase
      .from('profiles').select('role, inmobiliaria_id').eq('id', session.user.id).single()
    if (!perfil?.inmobiliaria_id) { setCargando(false); return }
    const titular = perfil.role === 'aliado_admin'
    setEsTitular(titular)

    const [{ data: est }, crmData] = await Promise.all([
      supabase.rpc('estadisticas_aliado'),
      titular
        ? calcularCrmMetricas(null, 'Toda la agencia')
        : calcularCrmMetricas(session.user.id, 'Tus clientes'),
    ])
    setStats((est ?? null) as Estadisticas | null)
    setCrm(crmData)
    setCargando(false)
  }, [])

  useFocusEffect(useCallback(() => { cargar() }, [cargar]))

  if (cargando) {
    return <View style={s.centro}><ActivityIndicator size="large" color={c.text} /></View>
  }

  if (!stats) {
    return (
      <View style={s.centro}>
        <Text style={{ color: c.textSub }}>No se pudieron cargar las estadísticas.</Text>
      </View>
    )
  }

  return (
    <ScrollView style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={{ padding: 16, gap: 10 }}>
      <View style={s.statsGrid}>
        {[
          { icono: 'home' as const, color: '#1a6470', num: stats.disponibles + stats.vendidas + stats.rentadas, lbl: 'Han publicado' },
          { icono: 'checkmark-done' as const, color: '#2e7d32', num: stats.vendidas + stats.rentadas, lbl: 'Vendidas/rentadas' },
          { icono: 'people' as const, color: '#5e35b1', num: crm?.totalLeads ?? 0, lbl: esTitular ? 'Clientes de la agencia' : 'Tus clientes' },
          { icono: 'eye' as const, color: '#c9a84c', num: stats.vistas, lbl: 'Vistas de su catálogo' },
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
    </ScrollView>
  )
}

const s = StyleSheet.create({
  centro: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  statsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 9 },
  statCard: { flexBasis: '47%', flexGrow: 1, borderWidth: 1, borderRadius: 13, padding: 12, gap: 4 },
  statIcono: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  statNum: { fontSize: 19, fontWeight: '900' },
  statLbl: { fontSize: 11 },
  card: { borderWidth: 1, borderRadius: 14, padding: 14, gap: 6 },
  cardTitulo: { fontSize: 15, fontWeight: '800' },
  cardSub: { fontSize: 12.5 },
})

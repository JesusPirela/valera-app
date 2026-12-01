import { useCallback, useState } from 'react'
import { View, Text, StyleSheet, TouchableOpacity, ScrollView } from 'react-native'
import { router, useFocusEffect } from 'expo-router'
import { supabase } from '../../lib/supabase'
import { useColors } from '../../lib/ThemeContext'
import { useVistaComo } from '../../lib/VistaComo'

const ITEMS = [
  { label: 'CRM y Pipeline comercial', desc: 'Tus clientes y prospectos, por etapa', icon: '📒', route: '/(prospectador)/crm?mios=1', color: '#D84315' },
  { label: 'Calendario', desc: 'Tus eventos + tus citas y próximos seguimientos', icon: '📅', route: '/(prospectador)/calendario', color: '#3949AB' },
  { label: 'Mis estadísticas', desc: 'Tu desempeño: leads, cierres y actividad', icon: '📊', route: '/(prospectador)/asesor-estadisticas?modo=propio', color: '#1565c0' },
  { label: 'Estadísticas de equipo', desc: 'Desempeño de todo el equipo de prospectadores', icon: '📈', route: '/(prospectador)/asesor-estadisticas?modo=equipo', color: '#00838F' },
  { label: 'Tabla de precios', desc: 'Precios por zona y desarrollo, en vivo', icon: '🏷️', route: '/(prospectador)/tabla-equipo', color: '#c9a84c' },
]

// Opciones de administración exclusivas del rol GERENTE (además de todo lo del
// asesor). El gerente pasa el guard del layout admin, así que estas rutas
// abren la versión de administración de cada pantalla.
const GERENCIA_ITEMS = [
  { label: 'Bloques', desc: 'Grupos de prospectadores y su actividad en vivo', icon: '🧱', route: '/(admin)/bloques', color: '#5E35B1' },
  { label: 'Citas de venta', desc: 'Registro (Excel) de citas de venta del equipo', icon: '📗', route: '/(admin)/citas-venta', color: '#1B5E20' },
  { label: 'Coordinación de citas', desc: 'Panel de coordinación de citas del equipo', icon: '📅', route: '/(admin)/coordinacion-citas', color: '#2E7D32' },
  { label: 'Citas de asesores', desc: 'Tablero de citas por asesor (todas las tablas)', icon: '👥', route: '/(prospectador)/citas-asesores', color: '#7B1FA2' },
  { label: 'Cierres', desc: 'Apartado de cierres del equipo', icon: '🤝', route: '/(admin)/cierres', color: '#00695C' },
  // El ?todos=1 es obligatorio: sin él la pantalla enseña el CRM PROPIO del
  // gerente, que es lo que ve en su pestaña "Clientes".
  { label: 'CRM de toda la empresa', desc: 'Los clientes de todos los prospectadores y asesores', icon: '📒', route: '/(prospectador)/crm?todos=1', color: '#D84315' },
  { label: 'Cartera de propietarios', desc: 'Tus propietarios: ubicación del inmueble, operación y ficha vinculada', icon: '🏡', route: '/(admin)/propietarios', color: '#8a5a1f' },
  { label: 'Leads de campaña', desc: 'Prospectos de campañas publicitarias pendientes de clasificación', icon: '📣', route: '/(admin)/campania-bandeja', color: '#B23A48' },
  { label: 'Constructoras', desc: 'Catálogo, contactos y desarrollos pendientes de subir', icon: '🏗️', route: '/(admin)/constructoras', color: '#0D9488' },
  { label: 'Proyectos', desc: 'Desarrollos y proyectos', icon: '🏗️', route: '/(admin)/proyectos', color: '#455A64' },
  { label: 'Tabla de precios (inventario)', desc: 'Inventario por zona con precios en vivo', icon: '🏷️', route: '/(admin)/inventario-tabla', color: '#00838F' },
  { label: 'Ranking', desc: 'Tabla de posiciones del equipo', icon: '🏆', route: '/(prospectador)/ranking', color: '#F9A825' },
  { label: 'Universidad', desc: 'Cursos y certificados', icon: '🎓', route: '/(prospectador)/university', color: '#6A4C93' },
]

export default function Asesor() {
  const c = useColors()
  const { vistaComo } = useVistaComo()
  const [pendientes, setPendientes] = useState<number | null>(null)
  const [role, setRole] = useState<string | null>(null)

  useFocusEffect(useCallback(() => {
    supabase.rpc('get_mis_citas_pendientes_retro').then(({ data }) => setPendientes((data ?? []).length))
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!session?.user?.id) return
      supabase.from('profiles').select('role').eq('id', session.user.id).maybeSingle()
        .then(({ data }) => setRole(data?.role ?? null))
    })
  }, []))

  // Rol efectivo: respeta la simulación "ver como" de un admin.
  const rolEf = vistaComo ?? role
  const esGerente = rolEf === 'gerente'

  return (
    <ScrollView style={[styles.container, { backgroundColor: c.bg }]} contentContainerStyle={{ padding: 16, paddingBottom: 48 }}>
      <Text style={[styles.titulo, { color: c.text }]}>{esGerente ? 'Gerencia' : 'Asesor'}</Text>
      <Text style={[styles.subtitulo, { color: c.textSub }]}>
        {esGerente
          ? 'Tus herramientas de asesor más el panel de administración del equipo.'
          : 'Herramientas adicionales de atención a clientes y seguimiento comercial.'}
      </Text>

      {/* Retroalimentaciones pendientes: siempre visible para que lo encuentren.
          Se resalta cuando hay citas por responder. */}
      <TouchableOpacity
        style={[
          styles.card, styles.retroCard,
          { backgroundColor: c.card, borderColor: (pendientes ?? 0) > 0 ? '#c9a84c' : c.border },
        ]}
        onPress={() => router.push('/(prospectador)/mis-retros')}
        activeOpacity={0.85}
      >
        <View style={[styles.iconWrap, { backgroundColor: (pendientes ?? 0) > 0 ? '#c9a84c' : '#8a7a3a' }]}>
          <Text style={styles.icon}>📝</Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={[styles.cardTitulo, { color: c.text }]}>Cuéntanos cómo te fue</Text>
          <Text style={[styles.cardDesc, { color: c.textSub }]}>
            {pendientes == null ? 'Retroalimentación de tus citas atendidas'
              : pendientes === 0 ? '¡Estás al día! No tienes citas por responder 🎉'
              : `Tienes ${pendientes} cita${pendientes !== 1 ? 's' : ''} por responder · 3 preguntas rápidas`}
          </Text>
        </View>
        {(pendientes ?? 0) > 0
          ? <View style={styles.badge}><Text style={styles.badgeTxt}>{pendientes}</Text></View>
          : <Text style={[styles.chevron, { color: c.textMute }]}>›</Text>}
      </TouchableOpacity>

      {ITEMS.map(item => (
        <TouchableOpacity
          key={item.route}
          style={[styles.card, { backgroundColor: c.card, borderColor: c.border }]}
          onPress={() => router.push(item.route as any)}
          activeOpacity={0.8}
        >
          <View style={[styles.iconWrap, { backgroundColor: item.color }]}>
            <Text style={styles.icon}>{item.icon}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.cardTitulo, { color: c.text }]}>{item.label}</Text>
            <Text style={[styles.cardDesc, { color: c.textSub }]}>{item.desc}</Text>
          </View>
          <Text style={[styles.chevron, { color: c.textMute }]}>›</Text>
        </TouchableOpacity>
      ))}

      {/* Panel de administración — solo para el rol gerente. */}
      {esGerente && (
        <>
          <Text style={[styles.seccion, { color: c.textSub }]}>PANEL DE ADMINISTRACIÓN</Text>
          {GERENCIA_ITEMS.map(item => (
            <TouchableOpacity
              key={item.route}
              style={[styles.card, { backgroundColor: c.card, borderColor: c.border }]}
              onPress={() => router.push(item.route as any)}
              activeOpacity={0.8}
            >
              <View style={[styles.iconWrap, { backgroundColor: item.color }]}>
                <Text style={styles.icon}>{item.icon}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.cardTitulo, { color: c.text }]}>{item.label}</Text>
                <Text style={[styles.cardDesc, { color: c.textSub }]}>{item.desc}</Text>
              </View>
              <Text style={[styles.chevron, { color: c.textMute }]}>›</Text>
            </TouchableOpacity>
          ))}
        </>
      )}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  titulo: { fontSize: 22, fontWeight: '800', marginBottom: 4 },
  subtitulo: { fontSize: 13, marginBottom: 20 },
  seccion: { fontSize: 12, fontWeight: '800', letterSpacing: 0.6, marginTop: 10, marginBottom: 10 },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 14,
    borderWidth: 1,
    padding: 14,
    marginBottom: 12,
    gap: 14,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 4,
    elevation: 1,
  },
  iconWrap: {
    width: 46, height: 46, borderRadius: 12,
    alignItems: 'center', justifyContent: 'center',
  },
  icon: { fontSize: 22 },
  cardTitulo: { fontSize: 15, fontWeight: '700', marginBottom: 2 },
  cardDesc: { fontSize: 12 },
  chevron: { fontSize: 24, fontWeight: '300' },
  retroCard: { borderWidth: 1.5 },
  badge: { backgroundColor: '#e53935', borderRadius: 13, minWidth: 26, height: 26, paddingHorizontal: 7, alignItems: 'center', justifyContent: 'center' },
  badgeTxt: { color: '#fff', fontWeight: '900', fontSize: 14 },
})

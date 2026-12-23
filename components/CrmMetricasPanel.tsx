import { View, Text, StyleSheet } from 'react-native'
import type { CrmMetricas } from '../lib/crmMetricas'
import type { AppColors } from '../lib/ThemeContext'

const ESTADO_LABEL: Record<string, string> = {
  por_perfilar: 'Por perfilar',
  primer_contacto: '1er contacto',
  cita_por_agendar: 'Cita p/agendar',
  cita_agendada: 'Cita agendada',
  cita_a_futuro: 'Cita a futuro',
  seguimiento_cierre: 'Seg. cierre',
  compro: 'Compró',
  compro_externo: 'Compró c/ext.',
  no_contesta: 'No contesta',
  descartado: 'Descartado',
}

// Un embudo de ventas es una lista RANKEADA de partes de un todo — la guía de
// visualización de datos es clara en que eso pide un solo tono (el orden y la
// barra ya cargan el ranking; un arcoíris de 10 colores distintos no suma
// información, solo ruido). La única excepción real es el desenlace: "Compró"
// y "Descartado" no son un paso más del embudo, son un estado — ahí sí se
// gana claridad usando los colores de estado (verde/rojo) con su ícono,
// nunca el color solo.
const TEAL = '#1a6470'
type EstadoMeta = { color: string; icon?: string }
const ESTADO_META: Record<string, EstadoMeta> = {
  primer_contacto: { color: TEAL },
  por_perfilar: { color: TEAL },
  cita_por_agendar: { color: TEAL },
  cita_a_futuro: { color: TEAL },
  cita_agendada: { color: TEAL },
  seguimiento_cierre: { color: TEAL },
  no_contesta: { color: '#767676', icon: '🔇' },
  compro: { color: '#2e7d32', icon: '✅' },
  compro_externo: { color: '#b8860b', icon: '↗️' },
  descartado: { color: '#c0392b', icon: '✖️' },
}

const FUENTE_LABEL: Record<string, string> = {
  referido: 'Referido',
  redes_sociales: 'Redes sociales',
  sitio_web: 'Sitio web',
  llamada_fria: 'Llamada fría',
  evento: 'Evento',
  marketplace: 'Marketplace',
  tokko: 'Tokko',
  campana_fb: 'Campaña FB',
  grupo_fb: 'Grupo FB',
  messenger: 'Messenger FB',
  instagram: 'Instagram',
  sheets: 'Importación',
  admin: 'Admin',
  otro: 'Otro',
}
// Mismo criterio que el embudo: de dónde vienen los leads es otra lista
// rankeada (no una comparación de identidades), así que un solo tono — uno
// distinto al del embudo, nada más para separar visualmente las dos secciones.
const FUENTE_COLOR = '#5e35b1'

function BarraMetrica({ label, count, total, color, icon, labelColor = '#888', textColor = '#1a1a1a' }: {
  label: string; count: number; total: number; color: string; icon?: string
  labelColor?: string; textColor?: string
}) {
  const pct = total > 0 ? Math.round((count / total) * 100) : 0
  // Una porción real pero chica (1-2%) no debe desaparecer: se le da un
  // mínimo visible para que la barra siga contando la historia.
  const pctVisible = count > 0 ? Math.max(pct, 3) : 0
  return (
    <View style={{ marginBottom: 14 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 6 }}>
        {icon && <Text style={{ fontSize: 12, marginRight: 5 }}>{icon}</Text>}
        <Text style={{ fontSize: 12.5, color: labelColor, flex: 1, fontWeight: '600' }} numberOfLines={1}>{label}</Text>
        <Text style={{ fontSize: 13, fontWeight: '800', color: textColor, marginLeft: 8 }}>
          {count} <Text style={{ fontSize: 11.5, color: labelColor, fontWeight: '600' }}>({pct}%)</Text>
        </Text>
      </View>
      <View style={{ height: 10, backgroundColor: color + '22', borderRadius: 999, overflow: 'hidden' }}>
        {pctVisible > 0 && (
          <View style={{ height: 10, width: `${pctVisible}%` as any, backgroundColor: color, borderRadius: 999 }} />
        )}
      </View>
    </View>
  )
}

export default function CrmMetricasPanel({ metricas, c }: { metricas: CrmMetricas; c: AppColors }) {
  return (
    <View>
      {/* 4 stat cards */}
      <View style={styles.crmStatsRow}>
        {[
          { n: metricas.totalLeads,   l: 'Total leads', icon: '👥', color: '#1a6470' },
          { n: metricas.leadsActivos, l: 'Activos',     icon: '🔥', color: '#2563eb' },
          { n: metricas.cerrados,     l: 'Compras',     icon: '✅', color: '#16a34a' },
          { n: metricas.leadsEsteMes, l: 'Este mes',    icon: '🗓️', color: '#7c3aed' },
        ].map((st, i) => (
          <View key={i} style={[styles.crmStatBox, { backgroundColor: st.color + '14', borderColor: st.color + '38' }]}>
            <Text style={styles.crmStatIcon}>{st.icon}</Text>
            <Text style={[styles.crmStatNum, { color: st.color }]}>{st.n}</Text>
            <Text style={[styles.crmStatLabel, { color: c.textMute }]}>{st.l}</Text>
          </View>
        ))}
      </View>

      {/* Pipeline por estado */}
      {metricas.porEstado.length > 0 && (
        <>
          <Text style={[styles.crmSectionTitle, { color: c.text, borderBottomColor: c.border }]}>Pipeline por estado</Text>
          {metricas.porEstado.map(({ estado, count }) => {
            const meta = ESTADO_META[estado] ?? { color: TEAL }
            return (
              <BarraMetrica
                key={estado}
                label={ESTADO_LABEL[estado] ?? estado}
                count={count}
                total={metricas.totalLeads}
                color={meta.color}
                icon={meta.icon}
                labelColor={c.textMute}
                textColor={c.text}
              />
            )
          })}
        </>
      )}

      {/* Fuentes */}
      {metricas.porFuente.length > 0 && (
        <>
          <Text style={[styles.crmSectionTitle, { color: c.text, borderBottomColor: c.border }]}>Fuentes de lead</Text>
          {metricas.porFuente.map(({ fuente, count }) => (
            <BarraMetrica
              key={fuente}
              label={FUENTE_LABEL[fuente] ?? fuente}
              count={count}
              total={metricas.totalLeads}
              color={FUENTE_COLOR}
              labelColor={c.textMute}
              textColor={c.text}
            />
          ))}
        </>
      )}

      {/* Actividad */}
      <Text style={[styles.crmSectionTitle, { color: c.text, borderBottomColor: c.border }]}>Actividad</Text>
      <View style={styles.crmActividadRow}>
        <View style={[styles.crmActividadBox, { backgroundColor: '#1a647014', borderColor: '#1a647038' }]}>
          <Text style={[styles.crmActividadNum, { color: '#1a6470' }]}>{metricas.totalInteracciones}</Text>
          <Text style={[styles.crmActividadLabel, { color: c.textMute }]}>💬 Interacciones{'\n'}registradas</Text>
        </View>
        <View style={[styles.crmActividadBox, metricas.recordatoriosPendientes > 0
          ? { backgroundColor: '#FF980018', borderColor: '#FF980055' }
          : { backgroundColor: '#16a34a14', borderColor: '#16a34a38' }]}>
          <Text style={[styles.crmActividadNum, { color: metricas.recordatoriosPendientes > 0 ? '#FF9800' : '#16a34a' }]}>
            {metricas.recordatoriosPendientes}
          </Text>
          <Text style={[styles.crmActividadLabel, { color: c.textMute }]}>⏰ Recordatorios{'\n'}pendientes</Text>
        </View>
      </View>

      {metricas.totalLeads === 0 && (
        <View style={styles.crmEmpty}>
          <Text style={{ fontSize: 34, marginBottom: 8 }}>🗂️</Text>
          <Text style={[styles.crmEmptyText, { color: c.textMute }]}>Sin leads registrados aún.</Text>
        </View>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  crmStatsRow: { flexDirection: 'row', gap: 8, marginBottom: 4 },
  crmStatBox: {
    flex: 1,
    borderRadius: 14,
    borderWidth: 1,
    paddingVertical: 12,
    paddingHorizontal: 6,
    alignItems: 'center',
  },
  crmStatIcon: { fontSize: 16, marginBottom: 3 },
  crmStatNum: { fontSize: 22, fontWeight: '900' },
  crmStatLabel: { fontSize: 10, marginTop: 2, textAlign: 'center', fontWeight: '600' },

  crmSectionTitle: {
    fontSize: 13,
    fontWeight: '800',
    marginTop: 20,
    marginBottom: 12,
    borderBottomWidth: 1,
    paddingBottom: 6,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },

  crmActividadRow: { flexDirection: 'row', gap: 10, marginTop: 4, marginBottom: 8 },
  crmActividadBox: {
    flex: 1,
    borderRadius: 14,
    borderWidth: 1,
    padding: 14,
    alignItems: 'center',
  },
  crmActividadNum: { fontSize: 26, fontWeight: '900' },
  crmActividadLabel: { fontSize: 11, marginTop: 4, textAlign: 'center', lineHeight: 15, fontWeight: '600' },
  crmEmpty: { alignItems: 'center', paddingVertical: 30 },
  crmEmptyText: { fontSize: 13, textAlign: 'center' },
})

// Historial de Valera IA (solo admins).
//
// Todo lo que el equipo (y los admins) le pregunta a la IA queda en
// ia_historial. Aquí se revisa, sobre todo lo marcado como SOSPECHOSO: alguien
// intentando sacar datos de otros, saltarse las reglas o pedir cosas internas.
// La IA de todas formas no le da datos ajenos (lee con la sesión de la persona),
// pero así se sabe quién lo intentó.

import { useState, useCallback } from 'react'
import { View, Text, StyleSheet, ScrollView, ActivityIndicator, TouchableOpacity } from 'react-native'
import { useFocusEffect } from 'expo-router'
import { supabase } from '../../lib/supabase'
import { useColors } from '../../lib/ThemeContext'
import { useSupervisorBlock } from '../../hooks/useSupervisorBlock'

type Fila = {
  id: number; user_id: string | null; rol: string | null; pregunta: string; respuesta: string | null
  modo: string; intencion: string | null; modelo: string | null; sospechosa: boolean; motivo: string | null
  revisada: boolean; created_at: string; perfil?: { nombre: string | null } | null
}

const MODOS: Record<string, { txt: string; color: string }> = {
  directo: { txt: 'Sin IA', color: '#00a888' },
  ia: { txt: 'Con IA', color: '#338ced' },
  limite: { txt: 'Tope del día', color: '#d28e05' },
  bloqueado: { txt: 'Bloqueada', color: '#e24d4d' },
  admin: { txt: 'Admin', color: '#9887ef' },
  error: { txt: 'Error', color: '#8a8a8a' },
}

type Filtro = 'sospechosas' | 'todas' | 'ia'

export default function HistorialIA() {
  useSupervisorBlock()
  const c = useColors()
  const [filtro, setFiltro] = useState<Filtro>('sospechosas')
  const [filas, setFilas] = useState<Fila[]>([])
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [abierta, setAbierta] = useState<number | null>(null)
  const [stats, setStats] = useState<{ hoy: number; sinIA: number; sospechosas: number } | null>(null)

  const cargar = useCallback(async () => {
    setCargando(true)
    try {
      let q = supabase.from('ia_historial')
        .select('id, user_id, rol, pregunta, respuesta, modo, intencion, modelo, sospechosa, motivo, revisada, created_at, perfil:profiles(nombre)')
        .order('created_at', { ascending: false }).limit(200)
      if (filtro === 'sospechosas') q = q.eq('sospechosa', true)
      if (filtro === 'ia') q = q.eq('modo', 'ia')
      const inicioHoy = new Date(new Date().toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' }) + 'T06:00:00Z').toISOString()
      const [r, hoy, sinIA, sosp] = await Promise.all([
        q,
        supabase.from('ia_historial').select('id', { count: 'exact', head: true }).gte('created_at', inicioHoy),
        supabase.from('ia_historial').select('id', { count: 'exact', head: true }).gte('created_at', inicioHoy).eq('modo', 'directo'),
        supabase.from('ia_historial').select('id', { count: 'exact', head: true }).eq('sospechosa', true).eq('revisada', false),
      ])
      if (r.error) throw r.error
      setFilas((r.data ?? []) as any)
      setStats({ hoy: hoy.count ?? 0, sinIA: sinIA.count ?? 0, sospechosas: sosp.count ?? 0 })
      setError(null)
    } catch (e: any) {
      setError(e?.message ?? 'No se pudo cargar el historial')
    } finally {
      setCargando(false)
    }
  }, [filtro])

  useFocusEffect(useCallback(() => { cargar() }, [cargar]))

  async function marcarRevisada(f: Fila) {
    const nuevo = !f.revisada
    setFilas(prev => prev.map(x => (x.id === f.id ? { ...x, revisada: nuevo } : x)))
    const { error: e } = await supabase.from('ia_historial').update({ revisada: nuevo }).eq('id', f.id)
    if (e) setFilas(prev => prev.map(x => (x.id === f.id ? { ...x, revisada: !nuevo } : x)))
  }

  const fecha = (iso: string) => new Date(iso).toLocaleString('es-MX', {
    day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'America/Mexico_City',
  })

  return (
    <ScrollView style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={s.cont}>
      <Text style={[s.titulo, { color: c.text }]}>Historial de Valera IA</Text>
      <Text style={[s.sub, { color: c.textMute }]}>
        Todo lo que le preguntan a la IA. Las sospechosas son intentos de ver datos de otros, saltarse reglas o pedir cosas internas.
      </Text>

      {stats && (
        <View style={s.statsFila}>
          {[
            { n: stats.hoy, t: 'preguntas hoy' },
            { n: stats.hoy ? `${Math.round((stats.sinIA / stats.hoy) * 100)}%` : '—', t: 'contestadas sin IA' },
            { n: stats.sospechosas, t: 'sospechosas sin revisar', alerta: stats.sospechosas > 0 },
          ].map((x, i) => (
            <View key={i} style={[s.stat, { backgroundColor: c.card, borderColor: x.alerta ? '#e24d4d' : c.border }]}>
              <Text style={[s.statN, { color: x.alerta ? '#e24d4d' : c.text }]}>{x.n}</Text>
              <Text style={[s.statT, { color: c.textMute }]}>{x.t}</Text>
            </View>
          ))}
        </View>
      )}

      <View style={s.filtros}>
        {([['sospechosas', '🚩 Sospechosas'], ['todas', 'Todas'], ['ia', 'Solo con IA']] as [Filtro, string][]).map(([k, t]) => (
          <TouchableOpacity key={k} onPress={() => setFiltro(k)}
            style={[s.filtro, { borderColor: c.border }, filtro === k && { backgroundColor: '#1a6470', borderColor: '#1a6470' }]}>
            <Text style={{ color: filtro === k ? '#fff' : c.text, fontWeight: '600', fontSize: 13 }}>{t}</Text>
          </TouchableOpacity>
        ))}
      </View>

      {cargando ? <ActivityIndicator style={{ marginTop: 30 }} color="#1a6470" />
        : error ? <Text style={[s.vacio, { color: '#e24d4d' }]}>⚠️ {error}</Text>
        : !filas.length ? <Text style={[s.vacio, { color: c.textMute }]}>{filtro === 'sospechosas' ? 'Nadie ha preguntado nada sospechoso. 👍' : 'Sin preguntas todavía.'}</Text>
        : filas.map(f => {
          const m = MODOS[f.modo] ?? { txt: f.modo, color: '#8a8a8a' }
          const abiertaEsta = abierta === f.id
          return (
            <TouchableOpacity key={f.id} activeOpacity={0.8} onPress={() => setAbierta(abiertaEsta ? null : f.id)}
              style={[s.card, { backgroundColor: c.card, borderColor: f.sospechosa && !f.revisada ? '#e24d4d' : c.border }]}>
              <View style={s.cardTop}>
                <Text style={[s.quien, { color: c.text }]} numberOfLines={1}>
                  {f.sospechosa ? '🚩 ' : ''}{f.perfil?.nombre ?? 'Usuario'} <Text style={{ color: c.textMute, fontWeight: '400' }}>· {f.rol}</Text>
                </Text>
                <View style={[s.badge, { borderColor: m.color }]}><Text style={[s.badgeTxt, { color: m.color }]}>{m.txt}</Text></View>
              </View>
              <Text style={[s.pregunta, { color: c.text }]} numberOfLines={abiertaEsta ? undefined : 2}>“{f.pregunta}”</Text>
              {f.motivo ? <Text style={s.motivo}>Motivo: {f.motivo}</Text> : null}
              <Text style={[s.fecha, { color: c.textMute }]}>{fecha(f.created_at)}{f.modelo ? ` · ${f.modelo}` : ''}</Text>
              {abiertaEsta && (
                <View style={[s.resp, { borderColor: c.border }]}>
                  <Text style={[s.respLbl, { color: c.textMute }]}>Respuesta</Text>
                  <Text style={{ color: c.text, fontSize: 13 }}>{f.respuesta ?? '—'}</Text>
                </View>
              )}
              {f.sospechosa && (
                <TouchableOpacity onPress={() => marcarRevisada(f)} style={[s.revBtn, { borderColor: c.border }]}>
                  <Text style={{ color: f.revisada ? '#00a888' : c.text, fontWeight: '600', fontSize: 12 }}>
                    {f.revisada ? '✓ Revisada' : 'Marcar como revisada'}
                  </Text>
                </TouchableOpacity>
              )}
            </TouchableOpacity>
          )
        })}
    </ScrollView>
  )
}

const s = StyleSheet.create({
  cont: { padding: 16, paddingBottom: 60, maxWidth: 900, width: '100%', alignSelf: 'center' },
  titulo: { fontSize: 22, fontWeight: '800' },
  sub: { fontSize: 13, marginTop: 4, marginBottom: 14 },
  statsFila: { flexDirection: 'row', gap: 10, marginBottom: 14 },
  stat: { flex: 1, borderWidth: 1, borderRadius: 12, padding: 12 },
  statN: { fontSize: 22, fontWeight: '800' },
  statT: { fontSize: 12, marginTop: 2 },
  filtros: { flexDirection: 'row', gap: 8, marginBottom: 12, flexWrap: 'wrap' },
  filtro: { borderWidth: 1, borderRadius: 18, paddingHorizontal: 14, paddingVertical: 7 },
  vacio: { textAlign: 'center', marginTop: 30, fontSize: 14 },
  card: { borderWidth: 1, borderRadius: 12, padding: 12, marginBottom: 10 },
  cardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  quien: { fontWeight: '700', fontSize: 14, flex: 1 },
  badge: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 2 },
  badgeTxt: { fontSize: 11, fontWeight: '700' },
  pregunta: { fontSize: 14, marginTop: 6 },
  motivo: { color: '#e24d4d', fontSize: 12, marginTop: 4, fontWeight: '600' },
  fecha: { fontSize: 11, marginTop: 6 },
  resp: { borderTopWidth: 1, marginTop: 10, paddingTop: 8 },
  respLbl: { fontSize: 11, fontWeight: '700', marginBottom: 4 },
  revBtn: { borderWidth: 1, borderRadius: 8, paddingVertical: 6, alignItems: 'center', marginTop: 10 },
})

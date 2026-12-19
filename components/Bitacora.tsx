import { useEffect, useMemo, useState } from 'react'
import {
  View, Text, StyleSheet, TouchableOpacity, ActivityIndicator, TextInput, Platform, Alert,
} from 'react-native'
import { router } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { supabase } from '../lib/supabase'
import { useColors } from '../lib/ThemeContext'
import { hoyMX, ayerMX } from '../lib/fecha-mx'

// Bitácora: lo que una persona HIZO en un día, por hora. La arma la base
// (bitacora_dia) juntando publicaciones, contactos, seguimientos, clientes
// nuevos, etapas, citas y las notas que escribe uno mismo.
// Se usa en "Mi día" (editable: puede escribir notas) y en la vista de admin.

const TEAL = '#1a6470'

type Fila = {
  id: string; hora: string; tipo: string; titulo: string; detalle: string | null
  cliente_id: string | null; propiedad_id: string | null
}

const TIPOS: Record<string, { icono: string; color: string }> = {
  publicacion:   { icono: '📤', color: '#1a6470' },
  whatsapp:      { icono: '💬', color: '#25a244' },
  llamada:       { icono: '📞', color: '#2563eb' },
  visita:        { icono: '🏠', color: '#0e7490' },
  seguimiento:   { icono: '✅', color: '#c9a84c' },
  recordatorio:  { icono: '⏰', color: '#c2410c' },
  cliente:       { icono: '👤', color: '#7c3aed' },
  lead:          { icono: '🔥', color: '#d64545' },
  etapa:         { icono: '🔄', color: '#64748b' },
  apartado:      { icono: '⏳', color: '#1a5e32' },
  cita_agendada: { icono: '📅', color: '#7c3aed' },
  cita:          { icono: '🤝', color: '#7c3aed' },
  nota_cliente:  { icono: '🗒️', color: '#64748b' },
  edicion:       { icono: '✏️', color: '#64748b' },
  nota:          { icono: '📝', color: '#b45309' },
}

function sumarDia(fecha: string, delta: number): string {
  const d = new Date(fecha + 'T12:00:00Z')
  d.setUTCDate(d.getUTCDate() + delta)
  return d.toISOString().slice(0, 10)
}
function nombreDia(fecha: string): string {
  if (fecha === hoyMX()) return 'Hoy'
  if (fecha === ayerMX()) return 'Ayer'
  return new Date(fecha + 'T12:00:00Z').toLocaleDateString('es-MX', {
    weekday: 'long', day: 'numeric', month: 'short', timeZone: 'UTC',
  })
}
const horaMX = (iso: string) =>
  new Date(iso).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Mexico_City' })

type Props = {
  userId: string
  /** Puede escribir y borrar sus notas (solo en su propio "Mi día"). */
  editable?: boolean
  /** Súbelo para que vuelva a cargar (p. ej. tras un "✓ Listo"). */
  recarga?: number
  /** Ruta de la ficha del cliente: la de admin o la de prospectador. */
  grupo?: '(prospectador)' | '(admin)'
  titulo?: string
}

export default function Bitacora({ userId, editable = false, recarga = 0, grupo = '(prospectador)', titulo = '📓 Bitácora' }: Props) {
  const c = useColors()
  const [dia, setDia] = useState(hoyMX())
  const [filas, setFilas] = useState<Fila[]>([])
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [nota, setNota] = useState('')
  const [guardando, setGuardando] = useState(false)
  const esHoy = dia === hoyMX()

  async function cargar() {
    setCargando(true)
    const { data, error: e } = await supabase.rpc('bitacora_dia', { p_user_id: userId, p_dia: dia })
    if (e) { setError('No se pudo cargar la bitácora.'); setFilas([]) }
    else { setError(null); setFilas((data ?? []) as Fila[]) }
    setCargando(false)
  }
  useEffect(() => { if (userId) cargar() }, [userId, dia, recarga])

  const resumen = useMemo(() => {
    const n = (...t: string[]) => filas.filter(f => t.includes(f.tipo)).length
    return [
      { k: 'Contactos', v: n('whatsapp', 'llamada', 'visita') },
      { k: 'Seguimientos', v: n('seguimiento', 'recordatorio') },
      { k: 'Clientes', v: n('cliente', 'lead') },
      { k: 'Publicaciones', v: n('publicacion') },
      { k: 'Citas', v: n('cita_agendada') },
    ]
  }, [filas])

  async function guardarNota() {
    const texto = nota.trim()
    if (!texto || guardando) return
    setGuardando(true)
    const { error: e } = await supabase.from('bitacora').insert({ user_id: userId, tipo: 'nota', texto: texto.slice(0, 1000) })
    setGuardando(false)
    if (e) {
      const msg = 'No se pudo guardar la nota. Intenta de nuevo.'
      Platform.OS === 'web' ? window.alert(msg) : Alert.alert('Ups', msg)
      return
    }
    setNota('')
    cargar()
  }

  async function borrarNota(f: Fila) {
    const ok = Platform.OS === 'web'
      ? window.confirm('¿Borrar esta nota?')
      : await new Promise<boolean>(res => Alert.alert('Borrar nota', '¿Borrar esta nota?', [
          { text: 'Cancelar', style: 'cancel', onPress: () => res(false) },
          { text: 'Borrar', style: 'destructive', onPress: () => res(true) },
        ]))
    if (!ok) return
    setFilas(prev => prev.filter(x => x.id !== f.id))
    await supabase.from('bitacora').delete().eq('id', f.id.slice(1))
  }

  function abrir(f: Fila) {
    if (f.cliente_id) router.push(`/${grupo}/detalle-cliente?id=${f.cliente_id}` as any)
    else if (f.propiedad_id) router.push(`/(prospectador)/detalle-propiedad?id=${f.propiedad_id}` as any)
  }

  return (
    <View style={[st.caja, { backgroundColor: c.card, borderColor: c.border }]}>
      <View style={st.cabeza}>
        <Text style={[st.titulo, { color: c.text }]}>{titulo}</Text>
        <View style={st.nav}>
          <TouchableOpacity onPress={() => setDia(d => sumarDia(d, -1))} style={[st.navBtn, { borderColor: c.border }]} hitSlop={8}>
            <Ionicons name="chevron-back" size={16} color={c.text} />
          </TouchableOpacity>
          <Text style={[st.navTxt, { color: c.text }]} numberOfLines={1}>{nombreDia(dia)}</Text>
          <TouchableOpacity onPress={() => !esHoy && setDia(d => sumarDia(d, 1))} disabled={esHoy}
            style={[st.navBtn, { borderColor: c.border, opacity: esHoy ? 0.35 : 1 }]} hitSlop={8}>
            <Ionicons name="chevron-forward" size={16} color={c.text} />
          </TouchableOpacity>
        </View>
      </View>

      <View style={st.resumen}>
        {resumen.map(r => (
          <View key={r.k} style={[st.resItem, { backgroundColor: c.bg }]}>
            <Text style={[st.resNum, { color: r.v ? TEAL : c.textMute }]}>{r.v}</Text>
            <Text style={[st.resLbl, { color: c.textSub }]} numberOfLines={1}>{r.k}</Text>
          </View>
        ))}
      </View>

      {editable && esHoy && (
        <View style={[st.notaCaja, { borderColor: c.inputBorder, backgroundColor: c.input }]}>
          <TextInput
            value={nota}
            onChangeText={setNota}
            placeholder="Anota algo de tu día: con quién hablaste, qué quedó pendiente…"
            placeholderTextColor={c.placeholder}
            style={[st.notaInput, { color: c.inputText }]}
            multiline
            maxLength={1000}
          />
          <TouchableOpacity onPress={guardarNota} disabled={!nota.trim() || guardando}
            style={[st.notaBtn, { opacity: !nota.trim() || guardando ? 0.5 : 1 }]}>
            {guardando ? <ActivityIndicator size="small" color="#fff" /> : <Text style={st.notaBtnTxt}>Anotar</Text>}
          </TouchableOpacity>
        </View>
      )}

      {cargando ? (
        <ActivityIndicator color={TEAL} style={{ marginVertical: 20 }} />
      ) : error ? (
        <Text style={[st.vacio, { color: c.textSub }]}>{error}</Text>
      ) : filas.length === 0 ? (
        <Text style={[st.vacio, { color: c.textSub }]}>
          {esHoy ? 'Todavía no hay nada registrado hoy. Lo que hagas en la app aparece aquí solo.' : 'Ese día no hubo actividad registrada.'}
        </Text>
      ) : (
        <View style={{ marginTop: 6 }}>
          {filas.map((f, i) => {
            const t = TIPOS[f.tipo] ?? { icono: '•', color: c.textMute }
            const ultima = i === filas.length - 1
            const tocable = !!(f.cliente_id || f.propiedad_id)
            const esNota = f.tipo === 'nota'
            return (
              <TouchableOpacity key={f.id} activeOpacity={tocable ? 0.7 : 1} disabled={!tocable} onPress={() => abrir(f)} style={st.fila}>
                <Text style={[st.hora, { color: c.textMute }]}>{horaMX(f.hora)}</Text>
                <View style={st.eje}>
                  <View style={[st.punto, { backgroundColor: t.color + '22', borderColor: t.color }]}>
                    <Text style={{ fontSize: 12 }}>{t.icono}</Text>
                  </View>
                  {!ultima && <View style={[st.linea, { backgroundColor: c.border }]} />}
                </View>
                <View style={[st.cuerpo, esNota && { backgroundColor: '#b4530914', borderRadius: 10, padding: 8, marginBottom: 10 }]}>
                  <Text style={[st.filaTit, { color: c.text }]}>{f.titulo}</Text>
                  {!!f.detalle && <Text style={[st.filaDet, { color: c.textSub }]}>{f.detalle}</Text>}
                </View>
                {esNota && editable ? (
                  <TouchableOpacity onPress={() => borrarNota(f)} hitSlop={8} style={st.borrar}>
                    <Ionicons name="close" size={15} color={c.textMute} />
                  </TouchableOpacity>
                ) : tocable ? (
                  <Ionicons name="chevron-forward" size={15} color={c.textMute} style={{ marginTop: 3 }} />
                ) : null}
              </TouchableOpacity>
            )
          })}
        </View>
      )}
    </View>
  )
}

const st = StyleSheet.create({
  caja: {
    marginHorizontal: 12, marginTop: 14, borderRadius: 14, borderWidth: 1, padding: 14,
    ...Platform.select({ web: { boxShadow: '0 1px 4px rgba(0,0,0,0.06)' } as any, default: { elevation: 1 } }),
  },
  cabeza: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' },
  titulo: { fontSize: 15, fontWeight: '900' },
  nav: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  navBtn: { width: 28, height: 28, borderRadius: 14, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  navTxt: { fontSize: 13, fontWeight: '800', minWidth: 70, textAlign: 'center', textTransform: 'capitalize' },
  resumen: { flexDirection: 'row', gap: 6, marginTop: 12 },
  resItem: { flex: 1, borderRadius: 10, paddingVertical: 8, alignItems: 'center', minWidth: 0 },
  resNum: { fontSize: 17, fontWeight: '900' },
  resLbl: { fontSize: 10, fontWeight: '700', marginTop: 1 },
  notaCaja: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, borderWidth: 1, borderRadius: 12, padding: 8, marginTop: 12 },
  notaInput: { flex: 1, minHeight: 38, maxHeight: 120, fontSize: 13.5, paddingHorizontal: 4, paddingVertical: 6, textAlignVertical: 'top' },
  notaBtn: { backgroundColor: TEAL, borderRadius: 9, paddingHorizontal: 14, paddingVertical: 9, minWidth: 74, alignItems: 'center' },
  notaBtnTxt: { color: '#fff', fontWeight: '800', fontSize: 13 },
  vacio: { fontSize: 13, textAlign: 'center', paddingVertical: 18, paddingHorizontal: 10 },
  fila: { flexDirection: 'row', gap: 8, alignItems: 'flex-start' },
  hora: { width: 44, fontSize: 11.5, fontWeight: '700', paddingTop: 5, textAlign: 'right' },
  eje: { width: 26, alignItems: 'center', alignSelf: 'stretch' },
  punto: { width: 26, height: 26, borderRadius: 13, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  linea: { width: 2, flex: 1, minHeight: 10, marginVertical: 2 },
  cuerpo: { flex: 1, minWidth: 0, paddingBottom: 14, paddingTop: 3 },
  filaTit: { fontSize: 13.5, fontWeight: '700' },
  filaDet: { fontSize: 12.5, marginTop: 2 },
  borrar: { paddingTop: 4 },
})

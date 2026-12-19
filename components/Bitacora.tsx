import { useEffect, useMemo, useState } from 'react'
import {
  View, Text, StyleSheet, TouchableOpacity, ActivityIndicator, TextInput, Platform, Alert,
} from 'react-native'
import { router } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { supabase } from '../lib/supabase'
import { useColors } from '../lib/ThemeContext'
import { hoyMX, ayerMX } from '../lib/fecha-mx'
import { pedirAValeria, escucharBitacora } from '../lib/valeria-bus'

// Bitácora: lo que una persona HIZO en un día, por hora. La arma la base
// (bitacora_dia) juntando publicaciones, contactos, seguimientos, clientes
// nuevos, etapas, citas y las notas que escribe uno mismo.
// Se usa en "Mi día" (editable: puede escribir notas) y en la vista de admin.
// El día lo decide la pantalla (con la tira de la semana, SemanaTira).

const TEAL = '#1a6470'

export type FilaBitacora = {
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

/** Los cinco números del día (los usa también el encabezado de Mi día). */
export function resumenBitacora(filas: FilaBitacora[]) {
  const n = (...t: string[]) => filas.filter(f => t.includes(f.tipo)).length
  return [
    { k: 'Contactos', icono: '💬', v: n('whatsapp', 'llamada', 'visita') },
    { k: 'Seguimientos', icono: '✅', v: n('seguimiento', 'recordatorio') },
    { k: 'Clientes', icono: '👤', v: n('cliente', 'lead') },
    { k: 'Publicaciones', icono: '📤', v: n('publicacion') },
    { k: 'Citas', icono: '📅', v: n('cita_agendada') },
  ]
}

export function nombreDia(fecha: string): string {
  if (fecha === hoyMX()) return 'Hoy'
  if (fecha === ayerMX()) return 'Ayer'
  return new Date(fecha + 'T12:00:00Z').toLocaleDateString('es-MX', {
    weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC',
  })
}

const TZ = 'America/Mexico_City'
const horaMX = (iso: string) =>
  new Date(iso).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', timeZone: TZ })
const hora24 = (iso: string) =>
  Number(new Date(iso).toLocaleString('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: TZ }))

const MOMENTOS = [
  { id: 'manana', label: '☀️ Mañana', desde: 0 },
  { id: 'tarde',  label: '🌤️ Tarde',  desde: 12 },
  { id: 'noche',  label: '🌙 Noche',  desde: 19 },
]
const momentoDe = (iso: string) => {
  const h = hora24(iso)
  return h >= 19 ? 'noche' : h >= 12 ? 'tarde' : 'manana'
}

type Props = {
  userId: string
  dia: string
  /** Puede escribir y borrar sus notas (solo en su propio "Mi día"). */
  editable?: boolean
  /** Súbelo para que vuelva a cargar (p. ej. tras un "✓ Listo"). */
  recarga?: number
  /** Ruta de la ficha del cliente: la de admin o la de prospectador. */
  grupo?: '(prospectador)' | '(admin)'
  /** Muestra los cinco números arriba (en Mi día van en el encabezado). */
  conResumen?: boolean
  onFilas?: (filas: FilaBitacora[]) => void
}

export default function Bitacora({
  userId, dia, editable = false, recarga = 0, grupo = '(prospectador)', conResumen = false, onFilas,
}: Props) {
  const c = useColors()
  const [filas, setFilas] = useState<FilaBitacora[]>([])
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [nota, setNota] = useState('')
  const [guardando, setGuardando] = useState(false)
  const esHoy = dia === hoyMX()

  function poner(f: FilaBitacora[]) { setFilas(f); onFilas?.(f) }

  async function cargar(silencioso = false) {
    if (!silencioso) setCargando(true)
    const { data, error: e } = await supabase.rpc('bitacora_dia', { p_user_id: userId, p_dia: dia })
    if (e) { setError('No se pudo cargar la bitácora.'); poner([]) }
    else { setError(null); poner((data ?? []) as FilaBitacora[]) }
    setCargando(false)
  }
  useEffect(() => { if (userId) cargar() }, [userId, dia])
  useEffect(() => { if (userId && recarga) cargar(true) }, [recarga])
  // Valeria anotó algo desde el chat.
  useEffect(() => escucharBitacora(() => { if (userId) cargar(true) }), [userId, dia])

  const grupos = useMemo(() => MOMENTOS
    .map(m => ({ ...m, filas: filas.filter(f => momentoDe(f.hora) === m.id) }))
    .filter(g => g.filas.length), [filas])
  const resumen = useMemo(() => resumenBitacora(filas), [filas])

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
    cargar(true)
  }

  async function borrarNota(f: FilaBitacora) {
    const ok = Platform.OS === 'web'
      ? window.confirm('¿Borrar esta nota?')
      : await new Promise<boolean>(res => Alert.alert('Borrar nota', '¿Borrar esta nota?', [
          { text: 'Cancelar', style: 'cancel', onPress: () => res(false) },
          { text: 'Borrar', style: 'destructive', onPress: () => res(true) },
        ]))
    if (!ok) return
    poner(filas.filter(x => x.id !== f.id))
    await supabase.from('bitacora').delete().eq('id', f.id.slice(1))
  }

  function abrir(f: FilaBitacora) {
    if (f.cliente_id) router.push(`/${grupo}/detalle-cliente?id=${f.cliente_id}` as any)
    else if (f.propiedad_id) router.push(`/(prospectador)/detalle-propiedad?id=${f.propiedad_id}` as any)
  }

  return (
    <View style={{ paddingHorizontal: 12, paddingTop: 12 }}>
      {conResumen && (
        <View style={st.resumen}>
          {resumen.map(r => (
            <View key={r.k} style={[st.resItem, { backgroundColor: c.card, borderColor: c.border }]}>
              <Text style={[st.resNum, { color: r.v ? TEAL : c.textMute }]}>{r.v}</Text>
              <Text style={[st.resLbl, { color: c.textSub }]} numberOfLines={1}>{r.k}</Text>
            </View>
          ))}
        </View>
      )}

      {editable && esHoy && (
        <View style={[st.notaCaja, { borderColor: c.inputBorder, backgroundColor: c.card }]}>
          <Text style={{ fontSize: 16, paddingBottom: 8 }}>📝</Text>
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
            style={[st.notaBtn, { opacity: !nota.trim() || guardando ? 0.45 : 1 }]}>
            {guardando ? <ActivityIndicator size="small" color="#fff" /> : <Text style={st.notaBtnTxt}>Anotar</Text>}
          </TouchableOpacity>
        </View>
      )}

      {editable && (
        <View style={st.valeria}>
          {esHoy && filas.length > 0 && (
            <TouchableOpacity style={[st.valeriaBtn, { borderColor: c.border, backgroundColor: c.card }]} activeOpacity={0.8}
              onPress={() => pedirAValeria('¿qué hice hoy?')}>
              <Text style={[st.valeriaTxt, { color: c.text }]}>✨ Resumen de mi día</Text>
            </TouchableOpacity>
          )}
          {!esHoy && filas.length > 0 && (
            <TouchableOpacity style={[st.valeriaBtn, { borderColor: c.border, backgroundColor: c.card }]} activeOpacity={0.8}
              onPress={() => pedirAValeria(`resumen del dia ${Number(dia.slice(8))}`)}>
              <Text style={[st.valeriaTxt, { color: c.text }]}>✨ Resumen de este día</Text>
            </TouchableOpacity>
          )}
          {esHoy && (
            <Text style={[st.valeriaTip, { color: c.textMute }]}>
              💡 También puedes decirle a Valeria: "anota en mi bitácora que…"
            </Text>
          )}
        </View>
      )}

      {cargando ? (
        <ActivityIndicator color={TEAL} style={{ marginVertical: 30 }} />
      ) : error ? (
        <Text style={[st.vacio, { color: c.textSub }]}>{error}</Text>
      ) : filas.length === 0 ? (
        <View style={[st.vacioCaja, { backgroundColor: c.card, borderColor: c.border }]}>
          <Text style={{ fontSize: 30 }}>📓</Text>
          <Text style={[st.vacio, { color: c.textSub }]}>
            {esHoy
              ? 'Todavía no hay nada hoy. Lo que hagas en la app (WhatsApps, llamadas, seguimientos, publicaciones) aparece aquí solo.'
              : 'Ese día no hubo actividad registrada.'}
          </Text>
          {editable && esHoy && (
            <TouchableOpacity style={st.planBtn} activeOpacity={0.85} onPress={() => pedirAValeria('¿por dónde empiezo hoy?')}>
              <Text style={st.planBtnTxt}>✨ Pídele a Valeria por dónde empezar hoy</Text>
            </TouchableOpacity>
          )}
        </View>
      ) : (
        grupos.map(g => (
          <View key={g.id} style={[st.momento, { backgroundColor: c.card, borderColor: c.border }]}>
            <View style={st.momentoHead}>
              <Text style={[st.momentoTxt, { color: c.text }]}>{g.label}</Text>
              <Text style={[st.momentoNum, { color: c.textMute }]}>{g.filas.length}</Text>
            </View>
            {g.filas.map((f, i) => {
              const t = TIPOS[f.tipo] ?? { icono: '•', color: c.textMute }
              const ultima = i === g.filas.length - 1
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
                  <View style={[st.cuerpo, esNota && st.cuerpoNota]}>
                    {!esNota && <Text style={[st.filaTit, { color: c.text }]}>{f.titulo}</Text>}
                    {!!f.detalle && (
                      <Text style={[esNota ? st.notaTxt : st.filaDet, { color: esNota ? c.text : c.textSub }]}>
                        {esNota ? `“${f.detalle}”` : f.detalle}
                      </Text>
                    )}
                  </View>
                  {esNota && editable ? (
                    <TouchableOpacity onPress={() => borrarNota(f)} hitSlop={8} style={st.borrar}>
                      <Ionicons name="close" size={15} color={c.textMute} />
                    </TouchableOpacity>
                  ) : tocable ? (
                    <Ionicons name="chevron-forward" size={15} color={c.textMute} style={{ marginTop: 5 }} />
                  ) : null}
                </TouchableOpacity>
              )
            })}
          </View>
        ))
      )}
    </View>
  )
}

const st = StyleSheet.create({
  resumen: { flexDirection: 'row', gap: 6, marginBottom: 12 },
  resItem: { flex: 1, borderRadius: 10, borderWidth: 1, paddingVertical: 8, alignItems: 'center', minWidth: 0 },
  resNum: { fontSize: 17, fontWeight: '900' },
  resLbl: { fontSize: 10, fontWeight: '700', marginTop: 1 },
  notaCaja: {
    flexDirection: 'row', alignItems: 'flex-end', gap: 8, borderWidth: 1, borderRadius: 14, padding: 8, paddingLeft: 12, marginBottom: 12,
    ...Platform.select({ web: { boxShadow: '0 1px 4px rgba(0,0,0,0.06)' } as any, default: { elevation: 1 } }),
  },
  notaInput: { flex: 1, minHeight: 38, maxHeight: 120, fontSize: 13.5, paddingHorizontal: 2, paddingVertical: 8, textAlignVertical: 'top' },
  notaBtn: { backgroundColor: TEAL, borderRadius: 9, paddingHorizontal: 14, paddingVertical: 9, minWidth: 74, alignItems: 'center' },
  notaBtnTxt: { color: '#fff', fontWeight: '800', fontSize: 13 },
  vacioCaja: { borderRadius: 14, borderWidth: 1, padding: 22, alignItems: 'center', gap: 6 },
  vacio: { fontSize: 13, textAlign: 'center', lineHeight: 19 },
  planBtn: { marginTop: 10, backgroundColor: '#7c3aed', borderRadius: 11, paddingHorizontal: 16, paddingVertical: 11 },
  planBtnTxt: { color: '#fff', fontWeight: '800', fontSize: 13.5, textAlign: 'center' },
  valeria: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginBottom: 12, marginTop: -2 },
  valeriaBtn: { borderWidth: 1, borderRadius: 18, paddingHorizontal: 12, paddingVertical: 7 },
  valeriaTxt: { fontSize: 12.5, fontWeight: '800' },
  valeriaTip: { fontSize: 11.5, flexShrink: 1 },
  momento: {
    borderRadius: 14, borderWidth: 1, paddingHorizontal: 12, paddingTop: 10, paddingBottom: 2, marginBottom: 12,
    ...Platform.select({ web: { boxShadow: '0 1px 4px rgba(0,0,0,0.06)' } as any, default: { elevation: 1 } }),
  },
  momentoHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 },
  momentoTxt: { fontSize: 13, fontWeight: '900', letterSpacing: 0.3 },
  momentoNum: { fontSize: 12, fontWeight: '800' },
  fila: { flexDirection: 'row', gap: 8, alignItems: 'flex-start' },
  hora: { width: 44, fontSize: 11.5, fontWeight: '700', paddingTop: 5, textAlign: 'right' },
  eje: { width: 26, alignItems: 'center', alignSelf: 'stretch' },
  punto: { width: 26, height: 26, borderRadius: 13, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  linea: { width: 2, flex: 1, minHeight: 10, marginVertical: 2 },
  cuerpo: { flex: 1, minWidth: 0, paddingBottom: 14, paddingTop: 3 },
  cuerpoNota: { backgroundColor: '#b4530914', borderRadius: 10, padding: 9, marginBottom: 10, borderLeftWidth: 3, borderLeftColor: '#b45309' },
  filaTit: { fontSize: 13.5, fontWeight: '700' },
  filaDet: { fontSize: 12.5, marginTop: 2 },
  notaTxt: { fontSize: 13.5, fontStyle: 'italic', lineHeight: 19 },
  borrar: { paddingTop: 6 },
})

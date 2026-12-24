// Leads de campaña POR CAMPAÑA: cuál funcionó mejor.
//
// Un bloque por campaña con leads, contactados, respuestas, perfilados, citas
// y ventas (las reglas de conteo están en la migración
// 20261217_campanias_embudo.sql). Si se le pone lo que costó la campaña
// (opcional), saca el costo por lead, por perfilado, por cita y por venta.
// Tocar un bloque abre su tabla, lead por lead, y se puede bajar en Excel (CSV).
import { useState } from 'react'
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, Modal, TextInput,
  ActivityIndicator, Platform, Alert, RefreshControl,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { router } from 'expo-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import * as FileSystem from 'expo-file-system'
import * as Sharing from 'expo-sharing'
import { supabase } from '../lib/supabase'
import { useColors } from '../lib/ThemeContext'
import { ESTADOS } from '../app/(prospectador)/crm'

type Campania = {
  id: string | null; nombre: string; estado: string | null; asignado: string | null
  captacion: boolean; costo: number | null; puede_costo: boolean
  desde: string | null; hasta: string | null
  leads: number; borrados: number; contactados: number; respondio: number
  no_respondio: number; sin_marcar: number; perfilados: number; citas: number; ventas: number
}
type FilaLead = {
  cliente_id: string; nombre: string | null; telefono: string | null; asesor: string | null
  fecha_lead: string | null; estado: string | null; borrado: boolean; contactado: boolean
  respondio: boolean; no_respondio: boolean; sin_marcar: boolean
  perfilado: boolean; cita: boolean; venta: boolean; etapa_venta: string | null
}

const MORADO = '#7c3aed'

// Filtros de la tabla: tocar un cuadro abre la tabla ya filtrada.
type Filtro = 'todos' | 'contactados' | 'perfilados' | 'citas' | 'ventas' | 'si' | 'no' | 'sin_marcar' | 'borrados'
const FILTROS: { k: Filtro; t: string; f: (x: FilaLead) => boolean }[] = [
  { k: 'todos', t: 'Todos', f: () => true },
  { k: 'contactados', t: 'Contactados', f: x => x.contactado },
  { k: 'perfilados', t: 'Perfilados', f: x => x.perfilado },
  { k: 'citas', t: 'Citas', f: x => x.cita },
  { k: 'ventas', t: 'Ventas', f: x => x.venta },
  { k: 'si', t: 'Respondió Sí', f: x => x.respondio },
  { k: 'no', t: 'Respondió No', f: x => x.no_respondio },
  { k: 'sin_marcar', t: 'Sin marcar', f: x => x.sin_marcar },
  { k: 'borrados', t: 'Borrados', f: x => x.borrado },
]
const pesos = (n: number) => `$${Math.round(n).toLocaleString('es-MX')}`
const pct = (n: number, d: number) => (d > 0 ? `${Math.round((n / d) * 100)}%` : '—')
const fechaCorta = (s: string | null) => s ? new Date(s).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' }) : ''
const etiquetaEstado = (e: string | null) => (e && ESTADOS[e]?.label) || e || ''

export default function CampaniasEmbudo({ verUid }: { verUid?: string }) {
  const c = useColors()
  const qc = useQueryClient()
  const [abierta, setAbierta] = useState<{ camp: Campania; filtro: Filtro } | null>(null)
  const [editCosto, setEditCosto] = useState<{ camp: Campania; valor: string } | null>(null)
  const [guardando, setGuardando] = useState(false)
  const [verReglas, setVerReglas] = useState(false)

  const { data: camps = [], isLoading, refetch, isRefetching, error } = useQuery<Campania[]>({
    queryKey: ['campanias-embudo', verUid ?? 'mio'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('campanias_embudo', verUid ? { p_uid: verUid } : {})
      if (error) throw error
      return (data ?? []) as Campania[]
    },
    staleTime: 1000 * 60 * 2,
  })

  async function guardarCosto() {
    if (!editCosto?.camp.id) return
    const limpio = editCosto.valor.replace(/[$,\s]/g, '')
    const valor = limpio === '' ? null : Number(limpio)
    if (valor !== null && (!isFinite(valor) || valor < 0)) {
      Alert.alert('Costo', 'Escribe solo el número, por ejemplo 12000.')
      return
    }
    setGuardando(true)
    const { error: e } = await supabase.rpc('campania_poner_costo', { p_campania: editCosto.camp.id, p_costo: valor })
    setGuardando(false)
    if (e) { Alert.alert('No se pudo guardar', e.message.includes('Access denied') ? 'Solo el asesor de la campaña o un admin puede poner el costo.' : e.message); return }
    setEditCosto(null)
    qc.invalidateQueries({ queryKey: ['campanias-embudo'] })
  }

  if (isLoading) return <ActivityIndicator size="large" color={MORADO} style={{ marginTop: 40 }} />
  if (error) return <Text style={[s.vacio, { color: c.textSub }]}>No se pudieron cargar las campañas: {(error as any).message}</Text>

  return (
    <ScrollView
      contentContainerStyle={s.lista}
      refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={refetch} />}
    >
      {camps.length === 0 && <Text style={[s.vacio, { color: c.textSub }]}>Todavía no tienes leads de campaña.</Text>}

      {camps.length > 0 && (
        <TouchableOpacity onPress={() => setVerReglas(v => !v)} style={s.reglasBtn} activeOpacity={0.7}>
          <Ionicons name={verReglas ? 'chevron-up' : 'information-circle-outline'} size={15} color={c.textSub} />
          <Text style={[s.reglasBtnTxt, { color: c.textSub }]}>¿Cómo se cuenta cada número?</Text>
        </TouchableOpacity>
      )}
      {verReglas && (
        <View style={[s.reglas, { backgroundColor: c.card, borderColor: c.border }]}>
          {[
            ['Contactados', 'se le mandó WhatsApp o se le llamó desde la bandeja.'],
            ['Respondió / No respondió', 'el botón Sí / No de la bandeja; "No contesta" también cuenta como no. "Sin marcar" es que nadie lo marcó.'],
            ['Perfilados', 'ya pasó de Por perfilar, Primer contacto y No contesta (sin estar descartado), o ya tuvo cita o venta.'],
            ['Citas', 'tiene cita agendada en la app o aparece en el Excel de citas.'],
            ['Ventas', 'Compró, o está en cierres como Apartado, Trámite o Escriturado.'],
            ['Borrados', 'se cuentan como leads de la campaña, aunque ya no estén en el CRM.'],
          ].map(([t, d]) => (
            <Text key={t} style={[s.reglaTxt, { color: c.textSub }]}><Text style={{ fontWeight: '700', color: c.text }}>{t}: </Text>{d}</Text>
          ))}
        </View>
      )}

      {camps.map((k, i) => {
        const activa = k.estado === 'ACTIVE'
        return (
          <TouchableOpacity
            key={k.id ?? 'sin'}
            activeOpacity={0.85}
            onPress={() => setAbierta({ camp: k, filtro: 'todos' })}
            style={[s.card, { backgroundColor: c.card, borderColor: i === 0 && k.ventas + k.citas > 0 ? MORADO : c.border }]}
          >
            <View style={s.cabecera}>
              <View style={{ flex: 1 }}>
                <Text style={[s.nombre, { color: c.text }]} numberOfLines={2}>{k.nombre}</Text>
                <Text style={[s.meta, { color: c.textSub }]}>
                  {[k.asignado, k.desde && `${fechaCorta(k.desde)} – ${fechaCorta(k.hasta)}`, k.captacion && 'Captación de propiedades'].filter(Boolean).join(' · ')}
                </Text>
              </View>
              {!!k.estado && (
                <View style={[s.chip, { backgroundColor: activa ? '#dcfce7' : '#e5e7eb' }]}>
                  <Text style={[s.chipTxt, { color: activa ? '#166534' : '#4b5563' }]}>{activa ? 'Activa' : 'Pausada'}</Text>
                </View>
              )}
            </View>

            {/* El embudo: cada número con su % sobre los leads */}
            <View style={s.embudo}>
              {([
                ['Leads', k.leads, null, 'todos'],
                ['Contactados', k.contactados, k.leads, 'contactados'],
                ['Perfilados', k.perfilados, k.leads, 'perfilados'],
                ['Citas', k.citas, k.leads, 'citas'],
                [k.captacion ? 'Ventas*' : 'Ventas', k.ventas, k.leads, 'ventas'],
              ] as [string, number, number | null, Filtro][]).map(([t, n, d, fil]) => (
                <TouchableOpacity key={t} activeOpacity={0.6} onPress={() => setAbierta({ camp: k, filtro: fil })} style={[s.celda, { backgroundColor: c.bg }]}>
                  <Text style={[s.num, { color: t.startsWith('Ventas') && n > 0 ? '#15803d' : c.text }]}>{n}</Text>
                  <Text style={[s.celdaTxt, { color: c.textSub }]}>{t}</Text>
                  {d !== null && <Text style={[s.pct, { color: c.textMute }]}>{pct(n, d)}</Text>}
                </TouchableOpacity>
              ))}
            </View>

            <View style={s.respuestasFila}>
              <Text style={[s.respuestas, { color: c.textSub }]}>Respondieron:</Text>
              {([
                ['si', `Sí ${k.respondio}`, '#15803d', true],
                ['no', `No ${k.no_respondio}`, '#b91c1c', true],
                ['sin_marcar', `Sin marcar ${k.sin_marcar}`, c.textSub, true],
                ['borrados', `Borrados ${k.borrados}`, c.textSub, k.borrados > 0],
              ] as [Filtro, string, string, boolean][]).filter(x => x[3]).map(([fil, t, col]) => (
                <TouchableOpacity key={fil} onPress={() => setAbierta({ camp: k, filtro: fil })} hitSlop={6} activeOpacity={0.6} style={[s.respChip, { borderColor: c.border }]}>
                  <Text style={[s.respuestas, { color: col, fontWeight: '700' }]}>{t}</Text>
                </TouchableOpacity>
              ))}
            </View>
            {k.captacion && <Text style={[s.nota, { color: c.textMute }]}>* Campaña de propietarios: las ventas de compradores no aplican.</Text>}

            {/* Lo que costó (opcional) */}
            {k.costo != null ? (
              <View style={[s.costo, { borderColor: c.border }]}>
                <View style={{ flex: 1 }}>
                  <Text style={[s.costoTit, { color: c.text }]}>💰 Costó {pesos(k.costo)}</Text>
                  <Text style={[s.costoTxt, { color: c.textSub }]}>
                    {[
                      `${k.leads ? pesos(k.costo / k.leads) : '—'} por lead`,
                      `${k.perfilados ? pesos(k.costo / k.perfilados) : '—'} por perfilado`,
                      `${k.citas ? pesos(k.costo / k.citas) : '—'} por cita`,
                      !k.captacion && `${k.ventas ? pesos(k.costo / k.ventas) : '—'} por venta`,
                    ].filter(Boolean).join('  ·  ')}
                  </Text>
                </View>
                {k.puede_costo && (
                  <TouchableOpacity onPress={() => setEditCosto({ camp: k, valor: String(k.costo) })} hitSlop={8}>
                    <Ionicons name="create-outline" size={18} color={MORADO} />
                  </TouchableOpacity>
                )}
              </View>
            ) : k.puede_costo ? (
              <TouchableOpacity onPress={() => setEditCosto({ camp: k, valor: '' })} style={s.ponerCosto} activeOpacity={0.7}>
                <Ionicons name="add-circle-outline" size={16} color={MORADO} />
                <Text style={s.ponerCostoTxt}>Poner cuánto costó (opcional)</Text>
              </TouchableOpacity>
            ) : null}

            <Text style={[s.verTabla, { color: MORADO }]}>Ver sus leads →</Text>
          </TouchableOpacity>
        )
      })}

      {/* Poner / cambiar el costo */}
      <Modal visible={!!editCosto} transparent animationType="fade" onRequestClose={() => setEditCosto(null)}>
        <View style={s.overlay}>
          <View style={[s.dialogo, { backgroundColor: c.card }]}>
            <Text style={[s.dialogoTit, { color: c.text }]}>¿Cuánto costó la campaña?</Text>
            <Text style={[s.dialogoSub, { color: c.textSub }]}>{editCosto?.camp.nombre}. Lo que se pagó en total en Facebook, en pesos. Déjalo vacío para quitarlo.</Text>
            <TextInput
              value={editCosto?.valor ?? ''}
              onChangeText={v => setEditCosto(e => e ? { ...e, valor: v } : e)}
              placeholder="Ej. 12000"
              placeholderTextColor={c.textMute}
              keyboardType="numeric"
              autoFocus
              style={[s.input, { color: c.text, borderColor: c.border, backgroundColor: c.bg }]}
            />
            <View style={s.dialogoBtns}>
              <TouchableOpacity onPress={() => setEditCosto(null)} style={s.btnSec}><Text style={{ color: c.textSub, fontWeight: '600' }}>Cancelar</Text></TouchableOpacity>
              <TouchableOpacity onPress={guardarCosto} disabled={guardando} style={s.btnPri}>
                {guardando ? <ActivityIndicator color="#fff" size="small" /> : <Text style={{ color: '#fff', fontWeight: '700' }}>Guardar</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {!!abierta && <TablaCampania camp={abierta.camp} filtroInicial={abierta.filtro} verUid={verUid} onCerrar={() => setAbierta(null)} />}
    </ScrollView>
  )
}

// ── La "hoja de Excel" de una campaña ───────────────────────────────────────
const COLS: { t: string; w: number; v: (f: FilaLead) => string }[] = [
  { t: 'Nombre', w: 170, v: f => f.nombre ?? '' },
  { t: 'Teléfono', w: 115, v: f => f.telefono ?? '' },
  { t: 'Llegó', w: 80, v: f => fechaCorta(f.fecha_lead) },
  { t: 'Asesor', w: 130, v: f => f.asesor ?? '' },
  { t: 'Estado', w: 140, v: f => f.borrado ? 'Borrado' : etiquetaEstado(f.estado) },
  { t: 'Contactado', w: 90, v: f => f.contactado ? 'Sí' : 'No' },
  { t: 'Respondió', w: 90, v: f => f.respondio ? 'Sí' : f.no_respondio ? 'No' : 'Sin marcar' },
  { t: 'Perfilado', w: 80, v: f => f.perfilado ? 'Sí' : 'No' },
  { t: 'Cita', w: 60, v: f => f.cita ? 'Sí' : 'No' },
  { t: 'Venta', w: 100, v: f => f.etapa_venta ?? (f.venta ? 'Sí' : 'No') },
]

function TablaCampania({ camp, filtroInicial, verUid, onCerrar }: { camp: Campania; filtroInicial: Filtro; verUid?: string; onCerrar: () => void }) {
  const c = useColors()
  const [filtro, setFiltro] = useState<Filtro>(filtroInicial)
  const { data: todas = [], isLoading } = useQuery<FilaLead[]>({
    queryKey: ['campania-detalle', camp.id ?? 'sin', verUid ?? 'mio'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('campania_detalle', { p_campania: camp.id, ...(verUid ? { p_uid: verUid } : {}) })
      if (error) throw error
      return (data ?? []) as FilaLead[]
    },
  })

  const filas = todas.filter(FILTROS.find(x => x.k === filtro)!.f)
    .sort((a, b) => Number(a.borrado) - Number(b.borrado) || (b.fecha_lead ?? '').localeCompare(a.fecha_lead ?? ''))

  async function exportar() {
    const csv = '﻿' + [COLS.map(k => k.t), ...filas.map(f => COLS.map(k => k.v(f)))]
      .map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n')
    const nombre = `${camp.nombre.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') || 'campania'}${filtro !== 'todos' ? '-' + filtro : ''}-${new Date().toISOString().slice(0, 10)}.csv`
    try {
      if (Platform.OS === 'web') {
        const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }))
        const a = document.createElement('a'); a.href = url; a.download = nombre; a.click()
        URL.revokeObjectURL(url)
      } else {
        const uri = FileSystem.cacheDirectory + nombre
        await FileSystem.writeAsStringAsync(uri, csv, { encoding: FileSystem.EncodingType.UTF8 })
        await Sharing.shareAsync(uri, { mimeType: 'text/csv', dialogTitle: nombre, UTI: 'public.comma-separated-values-text' })
      }
    } catch (e: any) {
      Alert.alert('No se pudo exportar', e?.message ?? 'Intenta de nuevo')
    }
  }

  const filtroAct = FILTROS.find(x => x.k === filtro)!
  const total = todas.length
  const verCliente = (f: FilaLead) => {
    if (f.borrado) { Alert.alert('Lead borrado', 'Este lead ya no está en el CRM.'); return }
    onCerrar()
    router.push(`/(prospectador)/detalle-cliente?id=${f.cliente_id}` as any)
  }

  return (
    <Modal visible animationType="slide" onRequestClose={onCerrar}>
      <View style={[s.tablaWrap, { backgroundColor: c.bg }]}>
       <View style={s.centro}>
        {/* Cabecera */}
        <View style={s.tablaHeader}>
          <TouchableOpacity onPress={onCerrar} hitSlop={10} style={[s.backBtn, { backgroundColor: c.card, borderColor: c.border }]}>
            <Ionicons name="arrow-back" size={20} color={c.text} />
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text style={[s.nombre, { color: c.text }]} numberOfLines={1}>{camp.nombre}</Text>
            <Text style={[s.meta, { color: c.textSub }]} numberOfLines={1}>{[camp.asignado, camp.desde && `${fechaCorta(camp.desde)} – ${fechaCorta(camp.hasta)}`].filter(Boolean).join(' · ')}</Text>
          </View>
          <TouchableOpacity onPress={exportar} disabled={!filas.length} style={[s.btnExcel, { opacity: filas.length ? 1 : 0.5 }]}>
            <Ionicons name="download-outline" size={16} color="#fff" />
            <Text style={{ color: '#fff', fontWeight: '700', fontSize: 13 }}>Excel</Text>
          </TouchableOpacity>
        </View>

        {/* Resumen del filtro */}
        <View style={[s.resumen, { backgroundColor: MORADO }]}>
          <View style={{ flex: 1 }}>
            <Text style={s.resumenTit}>{filtroAct.t}</Text>
            <Text style={s.resumenSub}>{filtro === 'todos' ? 'Todos los leads de la campaña' : `de ${total} leads de la campaña`}</Text>
          </View>
          <Text style={s.resumenNum}>{isLoading ? '…' : filas.length}</Text>
          {filtro !== 'todos' && !isLoading && <Text style={s.resumenPct}>{pct(filas.length, total)}</Text>}
        </View>

        {/* Filtros */}
        <View style={s.filtros}>
          {FILTROS.map(x => {
            const on = x.k === filtro
            const n = todas.filter(x.f).length
            if (!on && x.k === 'borrados' && n === 0) return null
            return (
              <TouchableOpacity key={x.k} onPress={() => setFiltro(x.k)} style={[s.filtro, { borderColor: on ? MORADO : c.border, backgroundColor: on ? MORADO : c.card }]}>
                <Text style={{ color: on ? '#fff' : c.text, fontSize: 12.5, fontWeight: '600' }}>{x.t}</Text>
                {!isLoading && (
                  <View style={[s.filtroNum, { backgroundColor: on ? 'rgba(255,255,255,0.25)' : c.bg }]}>
                    <Text style={{ color: on ? '#fff' : c.textSub, fontSize: 11, fontWeight: '700' }}>{n}</Text>
                  </View>
                )}
              </TouchableOpacity>
            )
          })}
        </View>

        {/* Lista de leads */}
        {isLoading ? <ActivityIndicator size="large" color={MORADO} style={{ marginTop: 40 }} /> : (
          <ScrollView contentContainerStyle={s.leadsLista}>
            {filas.length === 0 && (
              <View style={s.vacioBox}>
                <Ionicons name="file-tray-outline" size={36} color={c.textMute} />
                <Text style={[s.vacio, { color: c.textSub, marginTop: 8 }]}>No hay leads en "{filtroAct.t}".</Text>
              </View>
            )}
            {filas.map(f => {
              const resp = f.respondio ? { t: 'Respondió', col: '#15803d', bg: '#dcfce7' } : f.no_respondio ? { t: 'No respondió', col: '#b91c1c', bg: '#fee2e2' } : null
              const pasos: [string, boolean][] = [['Contactado', f.contactado], ['Perfilado', f.perfilado], ['Cita', f.cita], ['Venta', f.venta]]
              return (
                <TouchableOpacity key={f.cliente_id} activeOpacity={0.75} onPress={() => verCliente(f)}
                  style={[s.leadCard, { backgroundColor: c.card, borderColor: f.venta ? '#15803d' : c.border, opacity: f.borrado ? 0.7 : 1 }]}>
                  <View style={s.leadTop}>
                    <View style={[s.avatar, { backgroundColor: MORADO + '22' }]}>
                      <Text style={{ color: MORADO, fontWeight: '800', fontSize: 15 }}>{(f.nombre ?? '?').trim().charAt(0).toUpperCase()}</Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={[s.leadNombre, { color: c.text }]} numberOfLines={1}>{f.nombre || 'Sin nombre'}</Text>
                      <Text style={[s.leadSub, { color: c.textSub }]} numberOfLines={1}>
                        {[f.telefono, f.fecha_lead && `llegó ${fechaCorta(f.fecha_lead)}`].filter(Boolean).join(' · ')}
                      </Text>
                    </View>
                    <View style={[s.estadoChip, { backgroundColor: f.borrado ? '#e5e7eb' : c.bg, borderColor: c.border }]}>
                      <Text style={{ color: f.borrado ? '#4b5563' : c.text, fontSize: 11, fontWeight: '700' }} numberOfLines={1}>
                        {f.borrado ? 'Borrado' : etiquetaEstado(f.estado) || '—'}
                      </Text>
                    </View>
                  </View>

                  {/* Avance: contactado → perfilado → cita → venta */}
                  <View style={s.pasos}>
                    {pasos.map(([t, ok], idx) => (
                      <View key={t} style={s.paso}>
                        <View style={[s.pasoDot, ok ? { backgroundColor: t === 'Venta' ? '#15803d' : MORADO } : { borderWidth: 1.5, borderColor: c.textMute }]}>
                          {ok && <Ionicons name="checkmark" size={10} color="#fff" />}
                        </View>
                        <Text style={{ fontSize: 11, fontWeight: ok ? '700' : '500', color: ok ? c.text : c.textMute }}>
                          {t === 'Venta' && f.etapa_venta ? f.etapa_venta : t}
                        </Text>
                        {idx < pasos.length - 1 && <View style={[s.pasoLinea, { backgroundColor: c.border }]} />}
                      </View>
                    ))}
                  </View>

                  <View style={s.leadPie}>
                    {!!f.asesor && (
                      <View style={s.pieItem}>
                        <Ionicons name="person-outline" size={12} color={c.textSub} />
                        <Text style={[s.leadSub, { color: c.textSub }]} numberOfLines={1}>{f.asesor}</Text>
                      </View>
                    )}
                    {resp ? (
                      <View style={[s.respTag, { backgroundColor: resp.bg }]}><Text style={{ color: resp.col, fontSize: 11, fontWeight: '700' }}>{resp.t}</Text></View>
                    ) : (
                      <Text style={[s.leadSub, { color: c.textMute }]}>Sin marcar</Text>
                    )}
                    {!f.borrado && <Ionicons name="chevron-forward" size={16} color={c.textMute} style={{ marginLeft: 'auto' }} />}
                  </View>
                </TouchableOpacity>
              )
            })}
          </ScrollView>
        )}
       </View>
      </View>
    </Modal>
  )
}

const s = StyleSheet.create({
  lista: { padding: 14, gap: 12, paddingBottom: 60 },
  vacio: { textAlign: 'center', marginTop: 40, fontSize: 14 },
  reglasBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start' },
  reglasBtnTxt: { fontSize: 12.5, fontWeight: '600' },
  reglas: { borderWidth: 1, borderRadius: 12, padding: 12, gap: 6 },
  reglaTxt: { fontSize: 12.5, lineHeight: 18 },
  card: { borderWidth: 1.5, borderRadius: 14, padding: 14, gap: 10 },
  cabecera: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  nombre: { fontSize: 15.5, fontWeight: '800' },
  meta: { fontSize: 12, marginTop: 2 },
  chip: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: 99 },
  chipTxt: { fontSize: 11, fontWeight: '700' },
  embudo: { flexDirection: 'row', gap: 6 },
  celda: { flex: 1, borderRadius: 10, paddingVertical: 8, alignItems: 'center' },
  num: { fontSize: 19, fontWeight: '800' },
  celdaTxt: { fontSize: 10.5, fontWeight: '600', marginTop: 1 },
  pct: { fontSize: 10.5, marginTop: 1 },
  respuestas: { fontSize: 12.5 },
  respuestasFila: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  respChip: { borderWidth: 1, borderRadius: 99, paddingHorizontal: 8, paddingVertical: 2 },
  filtros: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 14, paddingBottom: 12, gap: 6 },
  centro: { flex: 1, width: '100%', maxWidth: 900, alignSelf: 'center' },
  filtro: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderRadius: 99, paddingHorizontal: 11, paddingVertical: 6 },
  nota: { fontSize: 11, fontStyle: 'italic' },
  costo: { flexDirection: 'row', alignItems: 'center', gap: 8, borderTopWidth: 1, paddingTop: 10 },
  costoTit: { fontSize: 13.5, fontWeight: '700' },
  costoTxt: { fontSize: 12, marginTop: 2, lineHeight: 17 },
  ponerCosto: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  ponerCostoTxt: { color: MORADO, fontSize: 13, fontWeight: '600' },
  verTabla: { fontSize: 12.5, fontWeight: '700', textAlign: 'right' },
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', padding: 24 },
  dialogo: { borderRadius: 16, padding: 18, gap: 10, maxWidth: 420, width: '100%', alignSelf: 'center' },
  dialogoTit: { fontSize: 16, fontWeight: '800' },
  dialogoSub: { fontSize: 12.5, lineHeight: 18 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16 },
  dialogoBtns: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 4 },
  btnSec: { paddingHorizontal: 14, paddingVertical: 10 },
  btnPri: { backgroundColor: MORADO, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 10, alignItems: 'center' },
  tablaWrap: { flex: 1, paddingTop: Platform.OS === 'ios' ? 50 : 16 },
  tablaHeader: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingBottom: 12 },
  backBtn: { width: 36, height: 36, borderRadius: 18, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  btnExcel: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: '#15803d', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10 },
  resumen: { marginHorizontal: 14, marginBottom: 12, borderRadius: 14, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 10 },
  resumenTit: { color: '#fff', fontSize: 16, fontWeight: '800' },
  resumenSub: { color: 'rgba(255,255,255,0.8)', fontSize: 12, marginTop: 2 },
  resumenNum: { color: '#fff', fontSize: 30, fontWeight: '800' },
  resumenPct: { color: '#fff', fontSize: 13, fontWeight: '700', backgroundColor: 'rgba(255,255,255,0.2)', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 99, overflow: 'hidden' },
  filtroNum: { borderRadius: 99, paddingHorizontal: 6, paddingVertical: 1, minWidth: 20, alignItems: 'center' },
  leadsLista: { paddingHorizontal: 14, paddingBottom: 40, gap: 10 },
  vacioBox: { alignItems: 'center', marginTop: 40 },
  leadCard: { borderWidth: 1, borderRadius: 14, padding: 12, gap: 10 },
  leadTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  avatar: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  leadNombre: { fontSize: 14.5, fontWeight: '700' },
  leadSub: { fontSize: 12 },
  estadoChip: { borderWidth: 1, borderRadius: 99, paddingHorizontal: 9, paddingVertical: 3, maxWidth: 140 },
  pasos: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', rowGap: 6 },
  paso: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  pasoDot: { width: 16, height: 16, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  pasoLinea: { width: 14, height: 2, marginHorizontal: 4, borderRadius: 1 },
  leadPie: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  pieItem: { flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1 },
  respTag: { borderRadius: 99, paddingHorizontal: 8, paddingVertical: 2 },
  fila: { flexDirection: 'row' },
  th: { color: '#fff', fontWeight: '700', fontSize: 12, paddingVertical: 9, paddingHorizontal: 8 },
  td: { fontSize: 12.5, paddingVertical: 9, paddingHorizontal: 8 },
})

import React, { useState, useCallback, useEffect, useMemo, memo } from 'react'
import {
  View, Text, StyleSheet, TextInput, Platform, Linking, Alert,
  ActivityIndicator, TouchableOpacity, ScrollView, FlatList, Modal, useWindowDimensions, RefreshControl, Keyboard,
} from 'react-native'
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { supabase } from '../../lib/supabase'
import PropietarioForm, { type DatosPropietario } from '../../components/PropietarioForm'
import { getUsuarioActual } from '../../lib/sesion'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { normalizar } from '../../lib/texto'
import { legibleSobre, mezclar } from '../../lib/color'
import { registrarAccion , registrarSeguimiento, registrarContacto } from '../../lib/gamification'
import { registrarLlamada } from '../../lib/llamada-pendiente'

const VISTA_CRM_KEY = '@valera_crm_vista'
const EMPTY_SET = new Set<string>()
import { useColors, useTheme } from '../../lib/ThemeContext'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { OfflineBanner } from '../../components/OfflineBanner'
import ImportCSVModal, { parsearCSV, type ImportedRow } from '../../components/ImportCSVModal'
import { useOfflineSync } from '../../hooks/useOfflineSync'
import { enqueueClienteUpdate } from '../../lib/offline-queue'
import { conTimeout } from '../../lib/redIntentos'
import { puedeEnviarClienteAChatbot, esAliado } from '../../lib/permisos'
import { ZonasInteresField } from '../../components/ZonasInteresField'
import { Tooltip } from '../../components/Tooltip'
// Si el CRM lanza un error al renderizar, mostrar pantalla recuperable + log
// en vez de quedarse en blanco/negro (expo-router usa este export por ruta).
export { ErrorBoundary } from '../../components/PantallaError'
import { parseZonasGuardadas } from '../../lib/zonas-interes'
import { abrirChatWhatsApp } from '../../lib/whatsapp'
import { interesSugerido, VERSION_CALIFICACION } from '../../lib/calificacion'
import { hoyMX } from '../../lib/fecha-mx'
import ProximoContactoModal from '../../components/ProximoContactoModal'
import { useLeadsNuevos } from '../../lib/leads-nuevos'

type Cliente = {
  id: string
  nombre: string
  telefono: string
  email: string | null
  empresa: string | null
  fuente_lead: string
  estado: string
  tipo_operacion: string | null
  proximo_contacto: string | null
  created_at: string
  updated_at: string
  nivel_interes: 'alto' | 'medio' | 'bajo' | null
  notas: string | null
  zona_busqueda: string | null
  presupuesto: string | null
  tipo_credito: string | null
  fecha_mudanza?: string | null
  es_lead_campania?: boolean
  enviado_crm?: boolean
  responsable_id?: string | null
  donado_por_nombre?: string | null
  // Pidió "Apartó / Compró" y espera que un admin lo confirme.
  apartado_pendiente_at?: string | null
  /** De quién venía, si llegó al mover una cartera completa. */
  recibido_de_nombre?: string | null
  recordatorios: { id: string; titulo: string; fecha_hora: string; completado: boolean }[]
}

const NIVEL_INTERES_LABEL: Record<string, string> = {
  alto: '🔥 Alto', medio: '🌡️ Medio', bajo: '❄️ Bajo',
}

const TIPO_CREDITO_LABEL: Record<string, string> = {
  infonavit: 'Infonavit',
  fovisste: 'Fovisste',
  bancario: 'Bancario',
  contado: 'Contado',
  otro: 'Otro',
}

export const ESTADOS: Record<string, { label: string; color: string; bg: string }> = {
  primer_contacto:    { label: 'Primer contacto',        color: '#9a7018', bg: '#fdf8e6' }, // trigo dorado
  por_perfilar:       { label: 'Por perfilar',           color: '#7a5230', bg: '#f8ede0' }, // caoba
  buscando_opciones:  { label: 'Buscando opciones',     color: '#1e5a8a', bg: '#e8f1f8' }, // azul
  no_contesta:        { label: 'No contesta',            color: '#6b7280', bg: '#f2f3f5' }, // pizarra
  cita_por_agendar:   { label: 'Cita por agendar',      color: '#bf4e1a', bg: '#fef2e8' }, // teja
  cita_a_futuro:      { label: 'Cita a futuro',         color: '#a07020', bg: '#fefae6' }, // ámbar
  cita_agendada:      { label: 'Cita agendada',         color: '#1a6855', bg: '#e4f5ef' }, // esmeralda
  seguimiento_cierre: { label: 'Seg. de cierre',        color: '#8b2252', bg: '#fdf0f7' }, // burdeos
  compro:             { label: 'Apartó / Compró',       color: '#1a5e32', bg: '#e5f5ea' }, // verde bosque
  compro_externo:     { label: 'Compró/Apartó c/ext.',  color: '#8b5e2a', bg: '#fef6ec' }, // bronce
  descartado:         { label: 'Descartado',            color: '#9b2020', bg: '#fff1f2' }, // rojo opaco
}

/**
 * Los estados en los que el cliente ya no se trabaja. NO es una etapa final de
 * un proceso ni el último paso de nada: es simplemente si la ficha sigue viva
 * o ya se cerró, y sirve para agrupar la lista del selector en dos bloques en
 * vez de soltar once opciones seguidas.
 */
export const ESTADOS_CERRADOS = new Set(['compro', 'compro_externo', 'descartado'])

export const ORDEN_ESTADOS = [
  'primer_contacto', 'por_perfilar', 'buscando_opciones', 'no_contesta', 'cita_por_agendar',
  'cita_a_futuro', 'cita_agendada', 'seguimiento_cierre', 'compro', 'compro_externo', 'descartado',
]

const FUENTE_LEAD_LABELS: Record<string, string> = {
  sheets:           'Sheets',
  meta_ads:         'Meta Ads',
  google_ads:       'Google Ads',
  referido:         'Referido',
  web:              'Web',
  llamada_en_frio:  'Llamada fría',
  whatsapp:         'WhatsApp',
  portal:           'Portal',
  tiktok:           'TikTok',
  otro:             'Otro',
}

const RAZONES_DESCARTE = [
  { value: 'precio',          label: 'Precio fuera de rango' },
  { value: 'sin_respuesta',   label: 'Sin respuesta' },
  { value: 'competencia',     label: 'Eligió otra agencia' },
  { value: 'cambio_opinion',  label: 'Cambió de opinión' },
  { value: 'sin_interes',     label: 'Sin interés real' },
  { value: 'timing',          label: 'No es el momento' },
  { value: 'otro',            label: 'Otro' },
]

// Los estados de seguimiento de un cliente. Es la lista canónica que usan el
// formulario y la pantalla de detalle.
//
// El orden es solo para que la lista salga siempre igual: NO es un proceso ni
// una numeración. Un cliente no "avanza del 2 al 3" — está en uno, y ya. Por
// eso ni el selector ni la ficha muestran números (ver SelectorEtapa).
// Los estados que se pueden ELEGIR. "Compró/Apartó c/ext." ya no se ofrece
// (decisión del dueño, 15/dic/2026); los clientes que ya lo tienen lo conservan
// y se siguen viendo y filtrando con su etiqueta.
export const ETAPAS_CLIENTE = ORDEN_ESTADOS.filter(e => e !== 'compro_externo')

function estadoInfo(e: string) {
  return ESTADOS[e] ?? { label: e, color: '#64748b', bg: '#f1f5f9' }
}

// -- Contraste ---------------------------------------------------------------
// Los colores de ESTADOS (arriba) se eligieron para fondo blanco. En modo
// oscuro se usaban tal cual como TEXTO sobre un fondo casi negro: medido, las
// 11 pildoras quedaban entre 1.76:1 y 2.91:1, donde WCAG AA pide 4.5:1 para
// texto ("Seg. de cierre" era la peor, 1.76:1). Lo mismo pasaba con los
// numeros de los KPIs y con el teal de la marca usado como icono o texto
// sobre la tarjeta (2.46:1).
// Lo que sigue conserva el TONO -el color significa un estado de seguimiento, no es
// decoracion- y solo le sube el brillo lo justo. En modo claro casi nada
// cambia: 5 de 11 pildoras, un 2-4% mas oscuras.
// Se cachea porque se llama una vez por fila y la aritmetica en HSL puede
// recorrer hasta 100 pasos.
const TEAL = '#1a6470'
const _cacheTinta = new Map<string, string>()
/** `color`, aclarado u oscurecido lo justo para leerse sobre `fondo`. */
function tinta(color: string, fondo: string) {
  const k = color + '|' + fondo
  let v = _cacheTinta.get(k)
  if (v === undefined) { v = legibleSobre(color, fondo, 4.5); _cacheTinta.set(k, v) }
  return v
}
const _cacheTenue = new Map<string, { fondo: string; tinta: string }>()
/** Fondo tenue del propio color + una tinta que se lea encima. Sirve en los dos modos. */
function tenue(color: string, sobre: string, alfa: number) {
  const k = color + '|' + sobre + '|' + alfa
  let v = _cacheTenue.get(k)
  if (!v) {
    const fondo = mezclar(color, sobre, alfa)
    v = { fondo, tinta: tinta(color, fondo) }
    _cacheTenue.set(k, v)
  }
  return v
}
const _cacheIcono = new Map<string, string>()
/** Igual que `tinta`, pero con el 3:1 que WCAG pide a iconos y bordes (no a texto). */
function tintaIcono(color: string, fondo: string) {
  const k = color + '|' + fondo
  let v = _cacheIcono.get(k)
  if (v === undefined) { v = legibleSobre(color, fondo, 3); _cacheIcono.set(k, v) }
  return v
}
/** La pildora de estado: en claro usa el `bg` disenado; en oscuro, el color atenuado. */
function pildora(info: { color: string; bg: string }, card: string, oscuro: boolean, alfa: number) {
  return oscuro ? tenue(info.color, card, alfa) : { fondo: info.bg, tinta: tinta(info.color, info.bg) }
}

function tiempoRelativo(iso: string) {
  const diff = Date.now() - new Date(iso).getTime()
  const m = Math.floor(diff / 60000)
  if (m < 2) return 'Ahora'
  if (m < 60) return `${m}m`
  const h = Math.floor(diff / 3600000)
  if (h < 24) return `${h}h`
  const d = Math.floor(diff / 86400000)
  if (d === 1) return 'Ayer'
  if (d < 7) return `${d}d`
  return new Date(iso).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' })
}

function proximoRec(recs: Cliente['recordatorios']) {
  return recs
    .filter(r => !r.completado)
    .sort((a, b) => new Date(a.fecha_hora).getTime() - new Date(b.fecha_hora).getTime())[0] ?? null
}

// (diasVencido se retiro con el aviso de "en riesgo": era lo unico que lo usaba)

// Etiqueta "Repetido": el mismo teléfono está en otro cliente (es la misma persona).
function PillRepetido({ n, darkMode, onPress }: { n: number; darkMode: boolean; onPress?: () => void }) {
  return (
    <TouchableOpacity onPress={onPress} disabled={!onPress} activeOpacity={0.7} accessibilityRole="button"
      accessibilityLabel={`Cliente repetido: hay ${n} con el mismo teléfono. Toca para revisarlos`}
      style={{ paddingHorizontal: 6, paddingVertical: 2, borderRadius: 999, backgroundColor: darkMode ? 'rgba(251,191,36,0.16)' : '#fef3c7', marginLeft: 4 }}>
      <Text style={{ fontSize: 11, fontWeight: '700', color: darkMode ? '#fbbf24' : '#92400e' }} numberOfLines={1}>🔁 Repetido ×{n}</Text>
    </TouchableOpacity>
  )
}

// Normaliza un teléfono para comparar duplicados (quita no-dígitos y el prefijo MX).
function normalizarTel(tel: string): string {
  const d = (tel ?? '').replace(/\D/g, '')
  if (d.length === 12 && d.startsWith('52')) return d.slice(2)
  if (d.length === 13 && d.startsWith('521')) return d.slice(3)
  return d
}

// Un cliente "necesita seguimiento" (vencido) cuando tiene un contacto pendiente
// que ya pasó de su fecha y sigue sin resolverse. Se considera vencido si:
//  · su próximo contacto (proximo_contacto) ya pasó, o
//  · tiene un recordatorio abierto cuya fecha ya pasó.
// Se considera resuelto (NO vencido) cuando:
//  · el cliente está descartado o comprado (ya no hay que seguirlo), o
//  · fue reagendado a futuro (proximo_contacto en el futuro = el asesor ya
//    definió cuándo lo vuelve a contactar).
// Antes solo contaba el recordatorio abierto, así que un cliente con el próximo
// contacto vencido (⚠ en la columna de fecha) no aparecía al filtrar VENCIDOS.
function fechaHoyLocal(): string {
  const h = new Date()
  return `${h.getFullYear()}-${String(h.getMonth() + 1).padStart(2, '0')}-${String(h.getDate()).padStart(2, '0')}`
}

function necesitaSeguimiento(c: Cliente): boolean {
  if (c.estado === 'descartado' || c.estado === 'compro' || c.estado === 'compro_externo') return false
  const now = Date.now()
  // Recordatorio pendiente vencido → siempre urgente, incluso si proximo_contacto
  // apunta al futuro (puede ocurrir si el trigger aún no sincronizó).
  if ((c.recordatorios ?? []).some(r => !r.completado && new Date(r.fecha_hora).getTime() < now)) return true
  if (c.proximo_contacto) {
    // Usar la misma comparación exacta de timestamp que la columna ⚠ de la tabla.
    // Antes usábamos slice(0,10) + string, lo que causaba que fechas con hora
    // vespertina (>= ~7pm México → UTC del día siguiente) no aparecieran en el
    // filtro aunque la tabla ya mostraba ⚠.
    if (new Date(c.proximo_contacto).getTime() > now) return false  // futuro → no vencido
    return true                                                       // pasado o presente → vencido
  }
  return false
}

// Parsea un presupuesto en texto libre a un número aproximado (para filtrar por rango).
function parsePresu(txt: string | null | undefined): number | null {
  if (!txt) return null
  const s = String(txt).toLowerCase().replace(/[, $]/g, '')
  const m = s.match(/(\d+(\.\d+)?)\s*(m|k)?/)
  if (!m) return null
  let n = parseFloat(m[1])
  if (isNaN(n)) return null
  const suf = m[3]
  if (suf === 'm') n *= 1_000_000
  else if (suf === 'k') n *= 1_000
  else if (n < 100) n *= 1_000_000   // "1.6", "2.5" → millones (heurística)
  return n
}
// Formato compacto de dinero para el total del pipeline: $28.5M, $850k, $500.
function formatDineroCompacto(n: number): string {
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1)}M`
  if (n >= 1_000) return `$${Math.round(n / 1_000)}k`
  return `$${Math.round(n)}`
}
const FUENTE_LABEL_CRM: Record<string, string> = {
  marketplace: 'Marketplace', tokko: 'Tokko', campana_fb: 'Campaña FB', grupo_fb: 'Grupo FB', messenger: 'Messenger FB', instagram: 'Instagram',
  ficha_compartida: 'Ficha compartida', coleccion_compartida: 'Colección', sheets: 'Sheets',
  otro: 'Otro', referido: 'Referido', admin: 'Admin', constructora: 'Constructora',
}
const fuenteLabel = (f: string) => FUENTE_LABEL_CRM[f] ?? f

function iniciales(nombre: string) {
  return nombre.split(' ').slice(0, 2).map(w => w[0]?.toUpperCase() ?? '').join('')
}

// Un campo del selector de fecha (Día/Mes/Año/Hora/Min): flechas + valor, orden fijo.
function FechaSpin({ label, value, onUp, onDown, c }: {
  label: string; value: string | number; onUp: () => void; onDown: () => void; c: ColoresCard
}) {
  const teal = tinta(TEAL, c.card)
  return (
    <View style={{ alignItems: 'center', minWidth: 60 }}>
      <Text style={{ fontSize: 10, color: c.textMute, marginBottom: 4, fontWeight: '600' }}>{label}</Text>
      <TouchableOpacity onPress={onUp} style={{ padding: 8 }}><Text style={{ fontSize: 16, color: teal }}>▲</Text></TouchableOpacity>
      <Text style={{ fontSize: 20, fontWeight: '700', color: c.text, marginVertical: 2 }}>{value}</Text>
      <TouchableOpacity onPress={onDown} style={{ padding: 8 }}><Text style={{ fontSize: 16, color: teal }}>▼</Text></TouchableOpacity>
    </View>
  )
}

// Calendario mensual compacto para elegir el DÍA del próximo contacto (la hora
// se sigue ajustando con los spinners). Deshabilita días anteriores a `min`.
function MiniCalendario({ value, min, onSelect, c }: {
  value: Date; min: Date; onSelect: (d: Date) => void; c: ColoresCard
}) {
  const [vista, setVista] = useState(() => new Date(value.getFullYear(), value.getMonth(), 1))
  const year = vista.getFullYear()
  const month = vista.getMonth()
  const offset = (new Date(year, month, 1).getDay() + 6) % 7   // L=0 … D=6
  const diasEnMes = new Date(year, month + 1, 0).getDate()
  const celdas: (number | null)[] = []
  for (let i = 0; i < offset; i++) celdas.push(null)
  for (let d = 1; d <= diasEnMes; d++) celdas.push(d)
  const minDia = new Date(min.getFullYear(), min.getMonth(), min.getDate())
  const selY = value.getFullYear(), selM = value.getMonth(), selD = value.getDate()
  const puedeRetroceder = year > minDia.getFullYear() || (year === minDia.getFullYear() && month > minDia.getMonth())
  const teal = tinta(TEAL, c.card)
  return (
    <View>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
        <TouchableOpacity disabled={!puedeRetroceder} onPress={() => setVista(new Date(year, month - 1, 1))} style={{ padding: 6, opacity: puedeRetroceder ? 1 : 0.3 }}>
          <Text style={{ fontSize: 22, color: teal }}>‹</Text>
        </TouchableOpacity>
        <Text style={{ fontSize: 14, fontWeight: '800', color: c.text, textTransform: 'capitalize' }}>
          {vista.toLocaleString('es-MX', { month: 'long' })} {year}
        </Text>
        <TouchableOpacity onPress={() => setVista(new Date(year, month + 1, 1))} style={{ padding: 6 }}>
          <Text style={{ fontSize: 22, color: teal }}>›</Text>
        </TouchableOpacity>
      </View>
      <View style={{ flexDirection: 'row', marginBottom: 4 }}>
        {['L', 'M', 'M', 'J', 'V', 'S', 'D'].map((w, i) => (
          <Text key={i} style={{ flex: 1, textAlign: 'center', fontSize: 10, fontWeight: '700', color: c.textMute }}>{w}</Text>
        ))}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        {celdas.map((d, i) => {
          if (d === null) return <View key={i} style={{ width: `${100 / 7}%`, height: 36 }} />
          const pasado = new Date(year, month, d) < minDia
          const sel = d === selD && month === selM && year === selY
          return (
            <TouchableOpacity
              key={i}
              disabled={pasado}
              onPress={() => onSelect(new Date(year, month, d, value.getHours(), value.getMinutes()))}
              style={{ width: `${100 / 7}%`, height: 36, alignItems: 'center', justifyContent: 'center' }}
            >
              <View style={{ width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: sel ? '#1a6470' : 'transparent' }}>
                <Text style={{ fontSize: 13, fontWeight: sel ? '800' : '500', color: sel ? '#fff' : c.text, opacity: pasado ? 0.3 : 1 }}>{d}</Text>
              </View>
            </TouchableOpacity>
          )
        })}
      </View>
    </View>
  )
}

export function abrirWhatsApp(telefono: string, nombre: string) {
  let phone = telefono.replace(/\D/g, '')
  // Normalizar número mexicano para WhatsApp (formato nuevo: 52 + 10 dígitos = 12 total)
  if (phone.startsWith('5252')) phone = phone.slice(2)           // doble código de país
  if (phone.startsWith('521') && phone.length === 13) phone = '52' + phone.slice(3) // formato viejo con 1
  const num = phone.length === 10 ? `52${phone}` : phone
  const msg = encodeURIComponent(`Hola ${nombre}, te contacto de Valera Real Estate. ¿Cómo estás?`)
  abrirChatWhatsApp(`https://wa.me/${num}?text=${msg}`)
}

function llamar(tel: string) { Linking.openURL(`tel:${tel}`) }

// Semáforo de urgencia para leads que llegan de formulario o de recompensas
// (ruleta/tienda/cofre): un punto de color junto al nombre para atenderlos
// rápido. Verde = atendido o recién llegado; amarillo = +20 min; rojo = +1 h.
// "Atendido" = ya tiene próximo contacto agendado o cambió de estado inicial.
const FUENTES_SEMAFORO = new Set([
  'ficha_compartida', 'coleccion_compartida',
  'tienda_lead_premium', 'cofre_lead_premium', 'tienda_lead_meta', 'cofre_lead_meta',
])
function semaforoCrm(item: { fuente_lead: string; estado: string; proximo_contacto: string | null; created_at: string }): string | null {
  if (!FUENTES_SEMAFORO.has(item.fuente_lead)) return null
  const atendido = !!item.proximo_contacto || (!!item.estado && item.estado !== 'por_perfilar' && item.estado !== 'nuevo')
  if (atendido) return '#16a34a'
  const mins = (Date.now() - new Date(item.created_at).getTime()) / 60000
  if (mins < 20) return '#22c55e'
  if (mins < 60) return '#f59e0b'
  return '#ef4444'
}

type SortBy = 'reciente' | 'nombre' | 'contacto'
const SORT_LABELS: Record<SortBy, string> = {
  reciente: 'Más reciente',
  nombre:   'Nombre A–Z',
  contacto: 'Próximo contacto',
}

type ColoresCard = ReturnType<typeof import('../../lib/ThemeContext').useColors>
const ClienteCard = memo(function ClienteCard({ item, c, darkMode, userRole, onChatbot, onEditar, soloLectura, enChatbot, onMoverPropietarios, onMoverLeads, ultimoContacto, repetido, onVerRepetidos }: {
  item: Cliente
  /** Cuántos clientes comparten su teléfono (≥ 2 = repetido). */
  repetido?: number
  onVerRepetidos?: () => void
  /** Última llamada, WhatsApp o visita. null = ninguna; undefined = aún no se sabe. */
  ultimoContacto?: string | null
  c: ColoresCard
  darkMode: boolean
  userRole: string | null
  /** Mover la ficha a la cartera de propietarios. Solo gerente y admin. */
  onMoverPropietarios?: (cliente: any) => void
  /** Devolverla a la bandeja de campaña, si de ahi vino. */
  onMoverLeads?: (cliente: any) => void
  onChatbot: (item: Cliente) => void
  /** Abre el popup del campo indicado sin salir del CRM. */
  onEditar: (item: Cliente, col: string) => void
  soloLectura?: boolean
  /** Ya tiene un registro en chatbot_leads (se le mandó antes, de aquí o de otra pantalla). */
  enChatbot?: boolean
}) {
  // Una nota de más de ~3 renglones se corta: solo entonces se ofrece abrirla.
  const [notaAbierta, setNotaAbierta] = useState(false)
  const notaLarga = (item.notas ?? '').length > 110 || (item.notas ?? '').split(/\r?\n/).length > 3
  const info    = estadoInfo(item.estado)
  const rec     = proximoRec(item.recordatorios ?? [])
  const recVenc = rec && new Date(rec.fecha_hora) < new Date()
  const recHoy  = rec && !recVenc && new Date(rec.fecha_hora).toDateString() === new Date().toDateString()
  const inits   = iniciales(item.nombre)
  // Pildora de estado y avatar, legibles en los dos modos (ver `pildora`).
  const pill    = pildora(info, c.card, darkMode, 0.25)
  const av      = tenue(info.color, c.card, 0.1333)
  // El recordatorio ya tenia fondo oscuro propio, pero el texto seguia siendo
  // el de modo claro. La tinta se mide contra el fondo que de verdad usa.
  const recFondo = recVenc ? (darkMode ? '#2a0e0e' : '#fef2f2')
    : recHoy ? (darkMode ? '#27190a' : '#fffbeb')
    : (darkMode ? '#091e20' : '#f0fdfa')
  const recTinta = tinta(recVenc ? '#ef4444' : recHoy ? '#92400e' : TEAL, recFondo)
  // Nivel de interes: el fondo ya tenia variante oscura; la tinta se mide
  // contra ese fondo ("Alto" daba 4.29:1 y "Medio" 4.14:1 en modo claro).
  // Sin nivel puesto por el asesor: la app sugiere uno (lib/calificacion.ts),
  // solo si es alto o medio — "bajo" en cientos de tarjetas sería ruido.
  // Manda siempre el del asesor; la sugerencia se confirma con un toque.
  const sugerido = !item.nivel_interes ? interesSugerido(item, ultimoContacto) : null
  const nivelSug = sugerido && sugerido.nivel !== 'bajo' ? sugerido.nivel : null
  const nivel = item.nivel_interes ?? nivelSug
  const interesFondo = nivel === 'alto' ? (darkMode ? '#2d1208' : '#fdeee6')
    : nivel === 'medio' ? (darkMode ? '#27200a' : '#fdf6e3')
    : (darkMode ? '#0d1e18' : '#eaf4ef')
  const interes = {
    fondo: interesFondo,
    tinta: tinta(nivel === 'alto' ? (darkMode ? '#f4956a' : '#bf4e1a')
      : nivel === 'medio' ? (darkMode ? '#e8c84a' : '#9a7018')
      : (darkMode ? '#6dbf9a' : '#2d7a56'), interesFondo),
  }
  return (
    <TouchableOpacity
      style={[s.card, { backgroundColor: c.card, borderColor: c.border }]}
      onPress={() => router.push(`/(prospectador)/detalle-cliente?id=${item.id}${soloLectura ? '&ro=1' : ''}`)}
      activeOpacity={0.8}
    >
      <View style={[s.cardBar, { backgroundColor: info.color }]} />
      <View style={s.cardBody}>
        <View style={s.cardHead}>
          <View style={[s.avatar, { backgroundColor: av.fondo }]}>
            <Text style={[s.avatarTxt, { color: av.tinta }]}>{inits}</Text>
          </View>
          <View style={s.cardHeadInfo}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
              {semaforoCrm(item) ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: semaforoCrm(item)! }} /> : null}
              {/* Tocar el NOMBRE lo corrige aqui mismo. Tocar el resto de la
                  tarjeta sigue abriendo el perfil, que es lo que se espera. */}
              <TouchableOpacity
                style={{ flex: 1 }}
                disabled={soloLectura}
                onPress={() => onEditar(item, 'nombre')}
                activeOpacity={0.6}
              >
                <Text style={[s.cardNombre, { color: c.text }]} numberOfLines={1}>{item.nombre}</Text>
              </TouchableOpacity>
              {repetido ? <PillRepetido n={repetido} darkMode={darkMode} onPress={onVerRepetidos} /> : null}
            </View>
            <View style={s.cardSubRow}>
              {item.nivel_interes ? (
                <TouchableOpacity
                  style={[s.fuenteTag, { backgroundColor: interes.fondo }]}
                  disabled={soloLectura}
                  onPress={() => onEditar(item, 'interes')}
                  activeOpacity={0.7}
                >
                  <Text style={[s.fuenteTagTxt, { color: interes.tinta }]}>
                    {NIVEL_INTERES_LABEL[item.nivel_interes]}
                  </Text>
                </TouchableOpacity>
              ) : nivelSug ? (
                <TouchableOpacity
                  style={[s.fuenteTag, s.tagVacio, { borderColor: interes.tinta }]}
                  disabled={soloLectura}
                  onPress={() => onEditar(item, 'interes')}
                  activeOpacity={0.7}
                  accessibilityLabel={`Interés sugerido: ${nivelSug}, porque ${sugerido?.porque.join(', ')}. Toca para confirmarlo o cambiarlo.`}
                >
                  <Text style={[s.fuenteTagTxt, { color: interes.tinta }]}>
                    {NIVEL_INTERES_LABEL[nivelSug]}? · sugerido
                  </Text>
                </TouchableOpacity>
              ) : !soloLectura ? (
                <TouchableOpacity
                  style={[s.fuenteTag, s.tagVacio, { borderColor: c.border }]}
                  onPress={() => onEditar(item, 'interes')}
                  activeOpacity={0.7}
                >
                  <Text style={[s.fuenteTagTxt, { color: c.textMute }]}>+ interés</Text>
                </TouchableOpacity>
              ) : null}
              {item.fuente_lead ? (
                <View style={[s.fuenteTag, { backgroundColor: darkMode ? c.bg : '#f1f5f9' }]}>
                  <Text style={[s.fuenteTagTxt, { color: c.textSub }]}>
                    {FUENTE_LEAD_LABELS[item.fuente_lead] ?? item.fuente_lead}
                  </Text>
                </View>
              ) : null}
              {item.apartado_pendiente_at ? (
                <View style={[s.fuenteTag, { backgroundColor: darkMode ? '#2a1e05' : '#fff7e0', borderWidth: 1, borderColor: darkMode ? '#7a5a10' : '#f0c95a' }]}>
                  <Text style={[s.fuenteTagTxt, { color: darkMode ? '#f0c95a' : '#8a5a00' }]} numberOfLines={1}>
                    ⏳ Apartado por confirmar
                  </Text>
                </View>
              ) : null}
              {item.recibido_de_nombre ? (
                <View style={[s.fuenteTag, { backgroundColor: darkMode ? '#2a1e05' : '#fef6e7', borderWidth: 1, borderColor: darkMode ? '#6b5110' : '#f0d79a' }]}>
                  <Text style={[s.fuenteTagTxt, { color: darkMode ? '#e0b354' : '#8a6410' }]} numberOfLines={1}>
                    📥 Era de {item.recibido_de_nombre}
                  </Text>
                </View>
              ) : null}
              {item.donado_por_nombre ? (
                <View style={[s.fuenteTag, { backgroundColor: darkMode ? '#0d2018' : '#eefaf5', borderWidth: 1, borderColor: darkMode ? '#1e5c47' : '#b6e3d3' }]}>
                  <Text style={[s.fuenteTagTxt, { color: darkMode ? '#5cc79f' : '#0f6b52' }]} numberOfLines={1}>
                    🎁 Donado por {item.donado_por_nombre}
                  </Text>
                </View>
              ) : null}
            </View>
          </View>
          {/* La etapa es lo que más se cambia: tocarla abre el selector aquí
              mismo, sin entrar al cliente. */}
          <TouchableOpacity
            style={[s.estadoBadge, { backgroundColor: pill.fondo }]}
            disabled={soloLectura}
            onPress={() => onEditar(item, 'estado')}
            activeOpacity={0.7}
          >
            <View style={[s.estadoDot, { backgroundColor: pill.tinta }]} />
            <Text style={[s.estadoTxt, { color: pill.tinta }]} numberOfLines={1}>{info.label}</Text>
            {!soloLectura && <Ionicons name="chevron-down" size={11} color={pill.tinta} />}
          </TouchableOpacity>
        </View>
        {/* El porqué de la sugerencia, para que el asesor pueda confiar o corregirla. */}
        {nivelSug && sugerido!.porque.length > 0 && (
          <Text style={[s.metaTxt, { color: c.textSub, marginBottom: 6 }]} numberOfLines={2}>
            💡 Por qué: {sugerido!.porque.join(' · ')}
          </Text>
        )}
        <View style={s.metaRow}>
          <TouchableOpacity
            style={s.metaItem}
            disabled={soloLectura}
            onPress={() => onEditar(item, 'telefono')}
            activeOpacity={0.6}
          >
            <Ionicons name="call-outline" size={11} color={tintaIcono(c.textMute, c.card)} />
            <Text style={[s.metaTxt, { color: c.textSub }]}>{item.telefono}</Text>
          </TouchableOpacity>
          {item.tipo_operacion ? (
            <TouchableOpacity
              style={s.metaItem}
              disabled={soloLectura}
              onPress={() => onEditar(item, 'operacion')}
              activeOpacity={0.6}
            >
              <Ionicons name="home-outline" size={11} color={tintaIcono(c.textMute, c.card)} />
              <Text style={[s.metaTxt, { color: c.textSub, textTransform: 'capitalize' }]}>{item.tipo_operacion}</Text>
            </TouchableOpacity>
          ) : !soloLectura ? (
            <TouchableOpacity style={s.metaItem} onPress={() => onEditar(item, 'operacion')} activeOpacity={0.6}>
              <Ionicons name="home-outline" size={11} color={tintaIcono(c.textMute, c.card)} />
              <Text style={[s.metaTxt, { color: c.textMute }]}>+ operación</Text>
            </TouchableOpacity>
          ) : null}
          <View style={s.metaTime}>
            <Ionicons name="time-outline" size={11} color={tintaIcono(c.textMute, c.card)} />
            <Text style={[s.metaTxt, { color: c.textMute }]}>{tiempoRelativo(item.created_at)}</Text>
          </View>
        </View>
        {rec && (
          <View style={[s.recRow, { backgroundColor: recFondo }]}>
            <Ionicons
              name={recVenc ? 'warning-outline' : recHoy ? 'alarm-outline' : 'calendar-outline'}
              size={12}
              color={recTinta}
            />
            <Text style={[s.recTxt, { color: recTinta }]} numberOfLines={1}>
              {/* El icono de al lado ya es un ⚠: ponerlo tambien en el texto daba "⚠ ⚠ Vencido". */}
              {recVenc ? 'Vencido · ' : recHoy ? 'Hoy · ' : ''}
              {new Date(rec.fecha_hora).toLocaleDateString('es-MX', {
                day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
              })} — {rec.titulo}
            </Text>
          </View>
        )}
        {/* La NOTA, visible sin tocar nada.
            Era la queja principal: "ni siquiera se pueden leer las notas a
            menos que le piques editar". La nota es lo que te recuerda de qué
            iba este cliente, así que es lo último que debería estar escondido.
            Tres renglones de entrada y "Ver más" si hay más, sin salir de la
            lista ni abrir el editor. */}
        {item.notas ? (
          <TouchableOpacity
            style={[s.notaCard, { backgroundColor: darkMode ? '#0d1b2a' : '#f8fafc', borderLeftColor: darkMode ? '#2a4257' : '#cbd5e1' }]}
            activeOpacity={0.75}
            onPress={() => setNotaAbierta(v => !v)}
          >
            {/* El lápiz va AL LADO del texto, no en un renglón propio: así una
                nota de dos letras ocupa un renglón y no una caja alta medio
                vacía. Tocar la nota la despliega; el lápiz la edita. */}
            <View style={s.notaCardFila}>
              <Text
                style={[s.notaCardTxt, { color: c.textSub, flex: 1 }]}
                numberOfLines={notaAbierta ? undefined : 3}
              >
                {item.notas}
              </Text>
              {!soloLectura && (
                <TouchableOpacity
                  onPress={() => onEditar(item, 'notas')}
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                  style={{ paddingLeft: 6 }}
                >
                  <Ionicons name="create-outline" size={15} color="#1a9aaa" />
                </TouchableOpacity>
              )}
            </View>
            {notaLarga && (
              <Text style={s.notaCardMas}>{notaAbierta ? 'Ver menos' : 'Ver más'}</Text>
            )}
          </TouchableOpacity>
        ) : !soloLectura ? (
          <TouchableOpacity
            style={[s.notaCardVacia, { borderColor: c.border }]}
            onPress={() => onEditar(item, 'notas')}
            activeOpacity={0.7}
          >
            <Text style={[s.notaCardVaciaTxt, { color: c.textMute }]}>+ Agregar nota</Text>
          </TouchableOpacity>
        ) : null}
        <View style={s.actions}>
          <TouchableOpacity
            style={[s.actionWa, darkMode && { backgroundColor: '#0b2016', borderColor: '#1a6b38' }]}
            onPress={() => {
              abrirWhatsApp(item.telefono, item.nombre)
              // Una cuenta aliada no juega: nada de XP/racha por contactar a SU cliente.
              if (!esAliado(userRole)) {
                getUsuarioActual().then(({ data: { user } }) => { if (user) registrarContacto(user.id, item.id, 'whatsapp').catch(() => {}) })
              }
            }}
          >
            <Ionicons name="logo-whatsapp" size={14} color={darkMode ? '#22c55e' : '#16a34a'} />
            <Text style={[s.actionWaTxt, darkMode && { color: '#22c55e' }]}>WhatsApp</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[s.actionCall, darkMode && { backgroundColor: '#091929', borderColor: '#0e5282' }]}
            onPress={() => {
              llamar(item.telefono)
              if (!esAliado(userRole)) {
                getUsuarioActual().then(({ data: { user } }) => { if (user) registrarContacto(user.id, item.id, 'llamada').catch(() => {}) })
              }
              // Al volver de la llamada se pregunta cómo fue (PopupTrasLlamada) —
              // le sirve igual a un aliado, solo el premio de arriba no aplica.
              registrarLlamada(item.id, item.nombre, item.telefono)
            }}
          >
            <Ionicons name="call-outline" size={14} color={darkMode ? '#38bdf8' : '#0369a1'} />
            <Text style={[s.actionCallTxt, darkMode && { color: '#38bdf8' }]}>Llamar</Text>
          </TouchableOpacity>
          {/* Editar directo, sin pasar por el detalle: tocar la tarjeta sigue
              abriendo los datos del cliente, y este botón va derecho al form. */}
          <TouchableOpacity
            style={[s.actionEdit, darkMode && { backgroundColor: '#2a2410', borderColor: '#8a6d1f' }]}
            onPress={() => router.push(`/(prospectador)/cliente-form?id=${item.id}`)}
            accessibilityLabel={`Editar ${item.nombre}`}
          >
            <Ionicons name="create-outline" size={14} color={darkMode ? '#fbbf24' : '#a16207'} />
            <Text style={[s.actionEditTxt, darkMode && { color: '#fbbf24' }]}>Editar</Text>
          </TouchableOpacity>
          {/* Mover a otro CRM. Los tres son la misma tabla con banderas
              distintas, asi que la ficha conserva notas e historial. */}
          {onMoverPropietarios && item.tipo_operacion !== 'captacion' && !soloLectura && (
            <TouchableOpacity
              style={[s.actionEdit, { backgroundColor: '#f6efe4', borderColor: '#d9c3a0' },
                      darkMode && { backgroundColor: '#2a2114', borderColor: '#8a5a1f' }]}
              onPress={() => onMoverPropietarios(item)}
              accessibilityLabel={`Mover ${item.nombre} a la cartera de propietarios`}
            >
              <Ionicons name="home-outline" size={14} color={darkMode ? '#d9a441' : '#8a5a1f'} />
              <Text style={[s.actionEditTxt, { color: '#8a5a1f' }, darkMode && { color: '#d9a441' }]}>
                A propietarios
              </Text>
            </TouchableOpacity>
          )}
          {onMoverLeads && !soloLectura && (
            <TouchableOpacity
              style={[s.actionEdit, { backgroundColor: '#f3eefb', borderColor: '#c9b6e8' },
                      darkMode && { backgroundColor: '#241a33', borderColor: '#6a3fa0' }]}
              onPress={() => onMoverLeads(item)}
              accessibilityLabel={`Devolver ${item.nombre} a la bandeja de campaña`}
            >
              <Ionicons name="megaphone-outline" size={14} color={darkMode ? '#c084fc' : '#6d28d9'} />
              <Text style={[s.actionEditTxt, { color: '#6d28d9' }, darkMode && { color: '#c084fc' }]}>
                A leads
              </Text>
            </TouchableOpacity>
          )}
          {puedeEnviarClienteAChatbot(userRole) && (
            enChatbot ? (
              // Ya se mandó: gris y sin acción, para no mandarlo dos veces por
              // accidente (el backend lo rechazaría, pero mejor que se vea a
              // simple vista desde la tarjeta).
              <View style={[s.actionChatbot, s.actionChatbotDone, darkMode && { backgroundColor: '#1b2330', borderColor: '#3a4556' }]}>
                <Ionicons name="checkmark-circle-outline" size={14} color={darkMode ? '#8291a3' : '#64748b'} />
                <Text style={[s.actionChatbotTxt, s.actionChatbotDoneTxt, darkMode && { color: '#8291a3' }]}>Ya en el chatbot</Text>
              </View>
            ) : (
              <TouchableOpacity
                style={[s.actionChatbot, darkMode && { backgroundColor: '#241a33', borderColor: '#6a3fa0' }]}
                onPress={() => onChatbot(item)}
              >
                <Ionicons name="chatbubbles-outline" size={14} color={darkMode ? '#c084fc' : '#7c3aed'} />
                <Text style={[s.actionChatbotTxt, darkMode && { color: '#c084fc' }]}>Chatbot</Text>
              </TouchableOpacity>
            )
          )}
        </View>
      </View>
    </TouchableOpacity>
  )
})

export default function CRM() {
  // ?mios=1 → "Mi CRM": solo los clientes de los que el usuario es responsable.
  // (Para supervisores, que por RLS ven los de todo el equipo.)
  // ?verUid=<id> → ver el CRM de OTRO usuario en SOLO LECTURA (para quien puede
  // ver el CRM de los demás: admin/supervisor). Muestra tal cual lo ve esa
  // persona (incluida la pestaña de campaña) pero sin poder editar nada.
  // ?todos=1 → "CRM de todo el equipo". Hay que pedirlo A PROPÓSITO, y la
  // pantalla solo se lo concede a admin y gerente.
  //
  // El gerente entraba por la pestaña "Clientes" (sin parámetros) y le caían
  // los 2,641 clientes de la empresa encima de sus 37 propios: su CRM era
  // inservible. Ahora por omisión ve el suyo y el de todos vive en el panel
  // de Gerencia, que es donde se va a buscar a propósito.
  const { mios, verUid, todos } = useLocalSearchParams<{ mios?: string; verUid?: string; todos?: string }>()
  const soloMios = mios === '1'
  const quiereTodos = todos === '1'
  const soloLectura = !!verUid
  const claveCrm = verUid ? `ver:${verUid}` : (soloMios ? 'mios' : (quiereTodos ? 'todos' : 'all'))
  const [nombreVer, setNombreVer] = useState('')
  const c = useColors()
  const { darkMode, primaryColor } = useTheme()
  // El teal de la marca sobre la tarjeta: 2.46:1 en oscuro. Solo se usa en los
  // sitios cuyo fondo ES la tarjeta; donde el fondo es claro fijo se deja el
  // original (ver nota en el parche).
  const teal = tinta(TEAL, c.card)
  const queryClient = useQueryClient()
  const { data: leadsNuevos } = useLeadsNuevos()
  const { isOnline, refreshPending, syncNow, pendingCount, isSyncing } = useOfflineSync()
  const [userRole, setUserRole]           = useState<string | null>(null)
  const [busqueda, setBusqueda]           = useState('')
  const [estadoFiltro, setEstadoFiltro]   = useState<string | null>(null)
  const [filtroVencidos, setFiltroVencidos] = useState(false)
  const [bannerDupCerrado, setBannerDupCerrado] = useState(false)
  const [showDuplicadosModal, setShowDuplicadosModal] = useState(false)
  const [opFiltro, setOpFiltro]           = useState<'venta' | 'renta' | 'captacion' | null>(null)
  const [sortBy, setSortBy]               = useState<SortBy>('reciente')
  const [showSort, setShowSort]           = useState(false)
  const [vistaExcel, setVistaExcel]       = useState(false)

  // Tick que avanza cada minuto para que el memo de "vencidos" recalcule
  // aunque los datos del servidor no hayan cambiado (un recordatorio que
  // vence mientras la app está abierta no implica un nuevo fetch).
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const id = setInterval(() => setTick(t => t + 1), 60_000)
    return () => clearInterval(id)
  }, [])

  // Recordar la vista elegida (tabla/lista) hasta que el usuario la cambie
  useEffect(() => {
    AsyncStorage.getItem(VISTA_CRM_KEY).then(v => { if (v === 'tabla') setVistaExcel(true) }).catch(() => {})
    supabase.auth.getSession().then(({ data: s }) => {
      const uid = s.session?.user?.id
      if (uid) {
        supabase.from('profiles').select('role').eq('id', uid).maybeSingle().then(({ data: p }) => {
          if (p?.role) setUserRole(p.role)
        })
      }
    })
  }, [])
  // ── Mover una ficha a otro CRM ──────────────────────────────────────────
  //
  // Los tres CRM del gerente son la MISMA tabla con banderas distintas:
  //   leads de campaña -> es_lead_campania y enviado_crm = false
  //   clientes         -> lo demas
  //   propietarios     -> tipo_operacion = 'captacion'
  // Mover es cambiar esos campos; la ficha conserva notas, recordatorios e
  // historial, que es justo lo que se perderia si fueran tablas separadas.
  const [aPropietario, setAPropietario] = useState<any | null>(null)
  const puedeMover = userRole === 'gerente' || userRole === 'admin'

  function avisar(mensaje: string) {
    if (Platform.OS === 'web') window.alert(mensaje)
    else Alert.alert('', mensaje)
  }

  // `select('id')` no es adorno: si la ficha no es tuya, la regla de la base
  // filtra la actualización y Supabase NO devuelve error — devuelve cero
  // filas. Sin esto, mover a un cliente ajeno no hacía nada y no avisaba.
  async function moverAPropietarios(cliente: any, datos: DatosPropietario) {
    const { data, error } = await supabase.from('clientes').update({
      tipo_operacion: 'captacion',
      prop_ubicacion: datos.prop_ubicacion,
      prop_operacion: datos.prop_operacion,
      propiedad_id: datos.propiedad_id,
    }).eq('id', cliente.id).select('id')
    setAPropietario(null)
    if (error) { avisar('No fue posible mover la ficha: ' + error.message); return }
    if (!data || data.length === 0) {
      avisar('No se movió nada. Esta ficha es de otra persona y solo quien la lleva puede moverla.')
      return
    }
    queryClient.invalidateQueries({ queryKey: ['clientes'] })
    avisar(`${cliente.nombre || 'La ficha'} pasó a tu cartera de propietarios.`)
  }

  // Solo para fichas que SI vinieron de una campaña: a un cliente capturado a
  // mano no se le puede inventar un origen que nunca tuvo.
  // `en_bandeja_leads` y no `es_lead_campania`: esa segunda dice de donde
  // VINO la ficha, la cuenta el cockpit y la usa el popup de leads
  // pendientes. Marcarla aqui inflaria ese numero con gente que nunca vino
  // de una campaña.
  async function moverALeads(cliente: any) {
    const { data, error } = await supabase.from('clientes')
      .update({ en_bandeja_leads: true, enviado_crm: false, enviado_crm_at: null })
      .eq('id', cliente.id).select('id')
    if (error) { avisar('No fue posible mover la ficha: ' + error.message); return }
    if (!data || data.length === 0) {
      avisar('No se movió nada. Esta ficha es de otra persona y solo quien la lleva puede moverla.')
      return
    }
    queryClient.invalidateQueries({ queryKey: ['clientes'] })
    avisar(`${cliente.nombre || 'La ficha'} pasó a la bandeja de leads de campaña.`)
  }

  function toggleVista() {
    setVistaExcel(prev => {
      const next = !prev
      AsyncStorage.setItem(VISTA_CRM_KEY, next ? 'tabla' : 'lista').catch(() => {})
      return next
    })
  }

  // Botón "Enviar al chatbot" (solo Plus/Asesor/Supervisor). Solo clientes de
  // venta con presupuesto > $1.8M, tope de 10 por mes — validado en el form y
  // de nuevo en el backend (agregar-cliente-chatbot).
  const [clienteChatbot, setClienteChatbot] = useState<Cliente | null>(null)
  const [chatbotTelefono, setChatbotTelefono] = useState('')
  const [chatbotPresupuesto, setChatbotPresupuesto] = useState('')
  const [chatbotError, setChatbotError] = useState<string | null>(null)
  const [chatbotEnviando, setChatbotEnviando] = useState(false)
  function abrirModalChatbot(item: Cliente) {
    setChatbotTelefono(item.telefono ?? '')
    setChatbotPresupuesto((item.presupuesto ?? '').replace(/\D/g, ''))
    setChatbotError(null)
    setClienteChatbot(item)
  }
  function cerrarModalChatbot() {
    if (chatbotEnviando) return
    setClienteChatbot(null)
  }
  async function enviarClienteAChatbot() {
    if (soloLectura) return
    if (!clienteChatbot) return
    setChatbotError(null)
    const presupuestoNum = Number(chatbotPresupuesto)
    if (!Number.isFinite(presupuestoNum) || presupuestoNum <= 1_800_000) {
      setChatbotError('El presupuesto debe ser mayor a $1,800,000.')
      return
    }
    setChatbotEnviando(true)
    try {
      const { data, error } = await supabase.functions.invoke('agregar-cliente-chatbot', {
        body: {
          clienteId: clienteChatbot.id,
          nombre: clienteChatbot.nombre,
          telefono: chatbotTelefono,
          tipoOperacion: clienteChatbot.tipo_operacion,
          presupuesto: presupuestoNum,
        },
      })
      if (error || data?.error) {
        let msg = data?.error || 'No se pudo enviar al chatbot.'
        if (!data?.error && error) {
          try {
            // FunctionsHttpError esconde el body real en error.context
            const body = await (error as any).context?.json?.()
            msg = body?.error || error.message || msg
          } catch { msg = error.message || msg }
        }
        setChatbotError(msg)
        return
      }
      setClienteChatbot(null)
      queryClient.invalidateQueries({ queryKey: ['chatbot_leads', 'telefonos'] })
      const msg = `${clienteChatbot.nombre} fue enviado al chatbot.`
      if (Platform.OS === 'web') window.alert(msg)
      else Alert.alert('Listo', msg)
    } catch (e) {
      setChatbotError(e instanceof Error ? e.message : 'No se pudo enviar al chatbot.')
    } finally {
      setChatbotEnviando(false)
    }
  }
  const [interesFilter, setInteresFilter] = useState<string | null>(null)
  const [zonaFilter, setZonaFilter]       = useState<string | null>(null)
  const [fuenteFilter, setFuenteFilter]   = useState<string | null>(null)
  const [creditoFilter, setCreditoFilter] = useState<string | null>(null)
  const [presMin, setPresMin]             = useState('')
  const [presMax, setPresMax]             = useState('')
  const [excelSort, setExcelSort]         = useState<{ col: string; dir: 'asc' | 'desc' } | null>(null)
  const [excelFilterModal, setExcelFilterModal] = useState<{
    col: string; label: string
    tipo?: 'opciones' | 'rango'
    options?: { value: string | null; label: string; color?: string }[]
  } | null>(null)
  // Edición inline en la tabla Excel
  // Editor de texto en POPUP (nombre, teléfono, presupuesto, nota).
  //
  // Antes se editaba DENTRO de la celda. En el celular la celda de notas mide
  // 230px: escribir ahí era pelear con un renglón diminuto, no se veía lo que
  // ya había escrito, y para LEER una nota completa había que entrar a
  // editarla. Ahora se abre un cuadro grande con su botón de guardar.
  const [textoModal, setTextoModal] = useState<{ id: string; col: string; nombre: string } | null>(null)
  const [editValue, setEditValue] = useState('')
  const [savingCell, setSavingCell] = useState(false)
  // Tras cambiar el estado: "¿cuándo lo vuelves a contactar?" (76% de los
  // clientes activos no tenía próximo contacto y se perdían).
  const [pedirProximo, setPedirProximo] = useState<{ id: string; nombre: string } | null>(null)
  // Confirmación visible tras guardar una celda: 'ok' (guardado) o 'pendiente'
  // (no llegó al servidor, quedó en cola y se reintenta solo).
  const [savedToast, setSavedToast] = useState<'ok' | 'pendiente' | null>(null)
  const [cellPicker, setCellPicker] = useState<{
    id: string; col: string; label: string
    options: { value: string | null; label: string; color?: string }[]
  } | null>(null)
  // Selector de Zonas de interés (multi-selección + "Otra"). `draft` es el valor
  // en edición hasta que se guarda.
  const [zonaPicker, setZonaPicker] = useState<{ id: string; draft: string } | null>(null)
  const [descarteModal, setDescarteModal] = useState<{ id: string } | null>(null)
  // Selector de "Próximo contacto": Día/Mes/Año fijo (no usa <input type="datetime-local">
  // porque su formato de despliegue depende del idioma del navegador/SO — en algunos
  // quedaba en mes/día/año en vez de día/mes/año). Mismo patrón que detalle-cliente.tsx.
  const [fechaModal, setFechaModal] = useState<{ id: string } | null>(null)
  const [fechaTemp, setFechaTemp] = useState<Date>(new Date())
  // De quien son los leads que enseña la pantalla de campaña.
  //
  // Hace falta porque las dos pantallas no miran lo mismo: la de campaña SIEMPRE
  // filtra por responsable, mientras que el CRM de un gerente o un admin trae
  // los clientes de todos. Sin esto, el botón decía "21 por atender · 147 en
  // total" y al entrar mostraba 4. El botón tiene que contar lo mismo que la
  // pantalla a la que lleva.
  const [miUid, setMiUid] = useState<string | null>(null)
  useEffect(() => { getUsuarioActual().then(({ data: { user } }) => setMiUid(user?.id ?? null)) }, [])
  const uidCampania = verUid ?? miUid
  const { width: screenWidth } = useWindowDimensions()
  const isWeb = Platform.OS === 'web'
  /**
   * ¿Hay que dibujar la versión de pantalla ANGOSTA?
   *
   * La pregunta correcta es el ANCHO, no la plataforma. Varias personas abren
   * la app desde el navegador del celular (es la misma dirección), y ahí
   * `Platform.OS` dice 'web': con la condición vieja se llevaban la tabla de
   * escritorio apretada en 390px. El umbral de 820 deja intacta cualquier
   * pantalla de laptop y recoge tanto el celular nativo como el navegador del
   * celular y la mitad de una pantalla partida.
   *
   * Ojo: NO sustituye a `isWeb` donde la pregunta sí es la plataforma, como el
   * <textarea> de verdad que se usa para editar notas en el navegador.
   */
  const anchoAmplio = isWeb && screenWidth >= 820

  const { data: clientesRaw = [], isLoading, refetch } = useQuery<Cliente[]>({
    // Sufijo de versión: invalida el caché persistido en disco. Se subió a 'v3'
    // (30/jun/2026) porque algunos usuarios quedaron con una lista VACÍA cacheada
    // que no se reemplazaba, viendo su CRM en blanco pese a tener sus clientes
    // intactos en el servidor. Cambiar la clave fuerza una recarga fresca.
    //
    // Subida a 'v6' (2/nov/2026): para el gerente la clave 'all' ya no significa
    // lo mismo —ahora es SU CRM, no el de la empresa—, así que el caché viejo de
    // su teléfono tenía que quedar inservible o seguiría enseñando los 2,641.
    queryKey: ['clientes', claveCrm, 'v6'],
    queryFn: async () => {
      // A nombre de quién se filtra la lista. null = lo que la RLS deje ver.
      let soloDe: string | null = null
      if (verUid) {
        soloDe = verUid                      // CRM de otra persona (solo lectura)
      } else {
        const { data: { user } } = await getUsuarioActual()
        if (user) {
          // El rol se consulta AQUÍ y no se toma del estado de la pantalla: la
          // query arranca antes de que el efecto que carga el perfil termine, y
          // con el rol todavía en null el gerente volvería a ver todo.
          const { data: perfil } = await supabase
            .from('profiles').select('role').eq('id', user.id).maybeSingle()
          const rol = perfil?.role ?? ''
          // Ver el CRM de TODOS es de admin y gerente. Para cualquier otro rol
          // el parámetro no hace nada (y la RLS tampoco se lo permitiría).
          const pidioTodo = quiereTodos && (rol === 'admin' || rol === 'gerente')
          // El gerente ve SU CRM por omisión; el admin sigue entrando al de
          // todos, que es su pantalla de siempre.
          if (soloMios || (rol === 'gerente' && !pidioTodo)) soloDe = user.id
        }
      }

      // Paginar: PostgREST corta en 1000 filas por petición. Sin esto, el CRM
      // de toda la empresa enseñaba 1,000 de 2,641 clientes sin avisar de nada
      // —ni la búsqueda ni los totales veían a los 1,641 restantes—.
      const PAGE = 1000
      const filas: Cliente[] = []
      for (let desde = 0; ; desde += PAGE) {
        let q = supabase
          .from('clientes')
          .select('id, nombre, telefono, email, empresa, fuente_lead, estado, tipo_operacion, proximo_contacto, created_at, updated_at, nivel_interes, notas, zona_busqueda, presupuesto, tipo_credito, fecha_mudanza, es_lead_campania, enviado_crm, responsable_id, donado_por_nombre, recibido_de_nombre, apartado_pendiente_at, recordatorios(id, titulo, fecha_hora, completado)')
          .is('eliminado_at', null)
          // Los tres CRM del gerente son conjuntos SEPARADOS: una ficha está
          // en uno o en otro, nunca en dos. Un propietario vive en su cartera
          // y un lead sin clasificar vive en su bandeja; si salieran también
          // aquí, moverlos no se notaría y parecería que no pasó nada.
          .or('tipo_operacion.is.null,tipo_operacion.neq.captacion')
          .or('es_lead_campania.is.null,es_lead_campania.eq.false,enviado_crm.eq.true')
          .or('en_bandeja_leads.is.null,en_bandeja_leads.eq.false')
          // El 'id' como desempate hace el orden TOTAL: sin él, dos clientes con
          // el mismo updated_at pueden caer en dos páginas a la vez (duplicados
          // en la lista) o en ninguna (clientes que desaparecen).
          .order('updated_at', { ascending: false })
          .order('id', { ascending: true })
          .range(desde, desde + PAGE - 1)
        if (soloDe) q = q.eq('responsable_id', soloDe)
        const { data, error } = await q
        if (error) throw error
        filas.push(...((data ?? []) as Cliente[]))
        if (!data || data.length < PAGE) break
      }
      return filas
    },
    networkMode: 'offlineFirst',
    staleTime: 1000 * 60 * 5,
  })

  // Teléfonos ya registrados en chatbot_leads (RLS: cada quien ve los suyos;
  // admin/supervisor/gerente los ve todos) — para pintar el botón "Chatbot"
  // en gris cuando el cliente ya se mandó, en vez de dejar que se mande dos veces.
  const { data: telefonosChatbot = EMPTY_SET } = useQuery<Set<string>>({
    queryKey: ['chatbot_leads', 'telefonos'],
    queryFn: async () => {
      const set = new Set<string>()
      const PAGE = 1000
      for (let desde = 0; ; desde += PAGE) {
        const { data, error } = await supabase.from('chatbot_leads').select('telefono').range(desde, desde + PAGE - 1)
        if (error || !data) break
        data.forEach(r => { const d = (r.telefono ?? '').replace(/\D/g, '').slice(-10); if (d) set.add(d) })
        if (data.length < PAGE) break
      }
      return set
    },
    staleTime: 1000 * 60 * 2,
  })

  // El caché persistido en disco puede volver con huecos: si la escritura se
  // trunca (se llena la cuota de localStorage, se cierra la pestaña a medias)
  // el array se rehidrata con algún null dentro. Un solo hueco tumbaba TODA la
  // pantalla — "Cannot read properties of null (reading 'tipo_operacion')" en
  // el monitoreo — y seguía tumbándola en cada visita hasta limpiar el caché,
  // dejando al usuario sin CRM. Se sanea aquí una vez y quedan protegidos
  // todos los derivados (KPIs, chips, filtros y la lista).
  const clientes = useMemo(() => clientesRaw.filter((c): c is Cliente => !!c), [clientesRaw])

  // Último contacto real de cada cliente, para el nivel de interés sugerido. Si
  // la consulta falla, la sugerencia sale igual, sin contar lo reciente.
  const { data: contactos } = useQuery({
    queryKey: ['ultimo-contacto', claveCrm, miUid],
    enabled: !!miUid,
    staleTime: 1000 * 60 * 5,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('ultimo_contacto_clientes', {
        // null = todos los que le toca ver; el servidor lo limita por rol.
        p_responsable: verUid ?? null,
      })
      if (error) throw error
      const mapa = (data ?? {}) as Record<string, string>
      // Viendo el CRM de otro sin permiso para sus contactos llega vacío: es
      // "no se sabe", no "nadie lo ha contactado".
      return verUid && !Object.keys(mapa).length ? null : mapa
    },
  })

  // Una vez al día se guarda qué se sugirió de MIS clientes (el servidor solo
  // escribe lo que cambió): es lo que permite medir si la regla acierta.
  useEffect(() => {
    if (!miUid || !contactos || verUid) return
    const mios = clientes.filter(x => x.responsable_id === miUid)
    if (!mios.length) return
    const llave = `@valera_calif_v${VERSION_CALIFICACION}_${miUid}`
    const hoy = hoyMX()
    let vigente = true
    ;(async () => {
      if (await AsyncStorage.getItem(llave) === hoy || !vigente) return
      const filas = mios.flatMap(x => {
        const r = interesSugerido(x, contactos[x.id] ?? null)
        return r ? [{ id: x.id, nivel: r.nivel, puntos: r.puntos, porque: r.porque }] : []
      }).slice(0, 2000)
      if (!filas.length) return
      const { error } = await supabase.rpc('registrar_calificaciones', { p_version: VERSION_CALIFICACION, p_filas: filas })
      if (!error) await AsyncStorage.setItem(llave, hoy)
    })().catch(() => {})
    return () => { vigente = false }
  }, [miUid, contactos, clientes, verUid])

  // Jalar para actualizar
  const [refreshing, setRefreshing] = useState(false)
  const onPull = useCallback(async () => {
    setRefreshing(true)
    try { await refetch() } catch {} finally { setRefreshing(false) }
  }, [refetch])

  // Refrescar al enfocar SOLO si el cache ya está viejo (respeta staleTime).
  // Antes hacía refetch() en cada visita: como expo-router mantiene el tab
  // montado, recargaba el CRM del servidor cada vez que volvías, sintiéndose
  // lento sin necesidad. Ahora la lista cacheada aparece al instante y solo se
  // vuelve a pedir si pasaron >5 min.
  useFocusEffect(useCallback(() => {
    const st = queryClient.getQueryState(['clientes', claveCrm, 'v6'])
    // Refetch si pasaron >5 min O si detalle-cliente invalidó el caché
    // (ej. el usuario actualizó proximo_contacto y el banner debe quitarlo).
    const viejo = !st?.dataUpdatedAt || (Date.now() - st.dataUpdatedAt) > 1000 * 60 * 5
    if (viejo || st?.isInvalidated) refetch()
  }, [refetch, soloMios, queryClient]))

  useEffect(() => {
    if (!clientes.length) return
    for (const c of clientes) {
      queryClient.setQueryData(
        ['detalle-cliente', c.id, 'v2'],
        (old: unknown) => old ?? { cliente: c, interacciones: [], recordatorios: c.recordatorios ?? [] }
      )
    }
  }, [clientes])

  // Nombre de la persona cuyo CRM se está viendo (para el banner de solo lectura).
  useEffect(() => {
    if (!verUid) return
    supabase.from('profiles').select('nombre').eq('id', verUid).maybeSingle()
      .then(({ data }) => setNombreVer(data?.nombre ?? ''))
  }, [verUid])

  // ── Leads de campaña ──────────────────────────────────────────
  // Los clientes de origen "Campaña FB" viven en su PROPIA tabla-apartado y se
  // sacan del CRM normal. El asesor puede "mandar" un lead a su CRM normal: al
  // hacerlo se marca enviado_crm=true y entonces SÍ aparece en el CRM normal
  // (además de quedar en el Historial del apartado de campaña).
  // Chats del bot que le tocan (sus campañas o sus leads). El botón sale
  // solo si tiene alguno (o es admin/supervisor/gerente).
  const { data: chatsBot } = useQuery({
    queryKey: ['chats-bot-resumen'],
    enabled: !esAliado(userRole),
    staleTime: 60_000,
    refetchInterval: 60_000,
    queryFn: async () => {
      const { data } = await supabase.functions.invoke('bot-campania', { body: { listar: true } })
      const chats = ((data?.chats ?? []) as { sinLeer?: boolean; simulacion?: boolean }[]).filter(x => !x.simulacion)
      return { total: chats.length, sinLeer: chats.filter(x => x.sinLeer).length }
    },
  })
  // ¿Tiene campañas a su nombre? (para el botón flotante de Chats del bot)
  const { data: tieneCampania = false } = useQuery({
    queryKey: ['tiene-campania', miUid],
    enabled: !!miUid && !esAliado(userRole),
    staleTime: 300_000,
    queryFn: async () => {
      const { count } = await supabase.from('campanias').select('id', { count: 'exact', head: true }).eq('asignado_a', miUid!)
      return (count ?? 0) > 0
    },
  })
  // El botón flotante a Chats se quitó: ahora es una pestaña de la barra de abajo.
  const fabChats = false && !esAliado(userRole) && !soloLectura
    && ((chatsBot?.total ?? 0) > 0 || tieneCampania || ['admin', 'supervisor', 'gerente'].includes(userRole ?? ''))
  const leadsCampania = useMemo(
    () => clientes.filter(c => c.es_lead_campania && !c.enviado_crm
      && (!uidCampania || c.responsable_id === uidCampania)),
    [clientes, uidCampania]
  )
  const clientesCrm = useMemo(
    () => clientes.filter(c => !c.es_lead_campania || c.enviado_crm),
    [clientes]
  )
  // TODOS los de campaña, mandados al CRM o no.
  //
  // El botón de entrada se dibujaba solo si quedaban leads SIN mandar, y eso
  // castigaba justo a quien trabajaba todo: Martin mandó sus 134 al CRM, el
  // contador quedó en cero y el botón desapareció. Sus leads seguían ahí, en
  // la pestaña "Enviados al CRM", pero ya no existía forma de llegar a esa
  // pantalla. Quien más trabaja es quien se queda sin puerta.
  const totalCampania = useMemo(
    () => clientes.filter(c => c.es_lead_campania
      && (!uidCampania || c.responsable_id === uidCampania)).length,
    [clientes, uidCampania]
  )

  // Lotes de clientes viejos que le asignaron para re-contactar (ver
  // "Armar lotes" en citas-venta, admin). Solo cuenta los pendientes (sin
  // trabajar) para la insignia del acceso directo.
  const { data: lotesPendientes = 0 } = useQuery({
    queryKey: ['mis-lotes-citas-pendientes'],
    queryFn: async () => {
      const { data } = await supabase.rpc('mis_lotes_citas')
      return ((data ?? []) as { trabajado: boolean }[]).filter(l => !l.trabajado).length
    },
    staleTime: 5 * 60 * 1000,
  })

  // ── KPIs ──────────────────────────────────────────────────────
  // Base filtrada por operación para que KPIs y chips sean consistentes con la lista
  const clientesBase = useMemo(
    () => opFiltro ? clientesCrm.filter(c => c.tipo_operacion === opFiltro) : clientesCrm,
    [clientesCrm, opFiltro]
  )

  const { total, activos, citas, vencidos, cerrados, conteos, presupuestoActivo, presupuestoConteo } = useMemo(() => {
    const activosArr = clientesBase.filter(c => c.estado !== 'descartado' && c.estado !== 'compro' && c.estado !== 'compro_externo')
    // Suma aproximada del presupuesto (texto libre) de los clientes activos.
    let presupuestoActivo = 0, presupuestoConteo = 0
    for (const c of activosArr) {
      const v = parsePresu(c.presupuesto)
      if (v != null && v > 0) { presupuestoActivo += v; presupuestoConteo++ }
    }
    return {
      total:    clientesBase.length,
      activos:  activosArr.length,
      citas:    clientesBase.filter(c => c.estado === 'cita_agendada').length,
      vencidos: clientesBase.filter(necesitaSeguimiento).length,
      cerrados: clientesBase.filter(c => c.estado === 'compro' || c.estado === 'compro_externo').length,
      conteos:  ORDEN_ESTADOS.reduce<Record<string, number>>((acc, e) => {
        acc[e] = clientesBase.filter(c => c.estado === e).length
        return acc
      }, {}),
      presupuestoActivo, presupuestoConteo,
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientesBase, tick])

  // Grupos de clientes con el mismo teléfono (duplicados). Cada grupo ≥ 2 clientes.
  // El primero de cada grupo es el más reciente (sugerido para conservar).
  const gruposDuplicados = useMemo(() => {
    const mapa = new Map<string, Cliente[]>()
    for (const cl of clientesCrm) {
      const tel = normalizarTel(cl.telefono)
      if (!tel || tel.length < 7) continue
      if (!mapa.has(tel)) mapa.set(tel, [])
      mapa.get(tel)!.push(cl)
    }
    const grupos: Cliente[][] = []
    for (const [, arr] of mapa) {
      if (arr.length > 1) {
        grupos.push([...arr].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()))
      }
    }
    return grupos
  }, [clientesCrm])

  // id → cuántos comparten su teléfono (para la etiqueta "Repetido" en cada fila).
  const repetidos = useMemo(() => {
    const m = new Map<string, number>()
    for (const g of gruposDuplicados) for (const cl of g) m.set(cl.id, g.length)
    return m
  }, [gruposDuplicados])

  // ── Filtros ───────────────────────────────────────────────────
  const filtrados = useMemo(() => {
    let result = clientesCrm
    if (busqueda.trim()) {
      const q = normalizar(busqueda)
      result = result.filter(c =>
        normalizar(c.nombre).includes(q) || c.telefono.includes(q) ||
        normalizar(c.email).includes(q) ||
        normalizar(c.empresa).includes(q)
      )
    }
    if (estadoFiltro === '__cerrados__') {
      result = result.filter(c => c.estado === 'compro' || c.estado === 'compro_externo')
    } else if (estadoFiltro) {
      result = result.filter(c => c.estado === estadoFiltro)
    }
    if (filtroVencidos) {
      result = result.filter(necesitaSeguimiento)
    }
    if (opFiltro)      result = result.filter(c => c.tipo_operacion === opFiltro)
    if (interesFilter) result = result.filter(c => c.nivel_interes === interesFilter)
    if (zonaFilter)    result = result.filter(c => {
      const { zonas, otra } = parseZonasGuardadas(c.zona_busqueda)
      return zonas.includes(zonaFilter) || (otra !== '' && zonaFilter === '__otra__')
    })
    if (fuenteFilter)  result = result.filter(c => (c.fuente_lead ?? 'otro') === fuenteFilter)
    if (creditoFilter) result = result.filter(c => c.tipo_credito === creditoFilter)
    if (presMin || presMax) {
      const min = parsePresu(presMin) ?? 0
      const max = parsePresu(presMax) ?? Infinity
      result = result.filter(c => { const v = parsePresu(c.presupuesto); return v != null && v >= min && v <= max })
    }
    if (sortBy === 'nombre') {
      result = [...result].sort((a, b) => a.nombre.localeCompare(b.nombre))
    } else if (sortBy === 'contacto') {
      result = [...result].sort((a, b) => {
        const aT = a.proximo_contacto ? new Date(a.proximo_contacto).getTime() : Infinity
        const bT = b.proximo_contacto ? new Date(b.proximo_contacto).getTime() : Infinity
        return aT - bT
      })
    }
    return result
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientesCrm, busqueda, estadoFiltro, filtroVencidos, opFiltro, interesFilter, zonaFilter, fuenteFilter, creditoFilter, presMin, presMax, sortBy, tick])

  // ── Excel table helpers ───────────────────────────────────────
  const filtradosExcel = useMemo(() => {
    if (!excelSort) return filtrados
    return [...filtrados].sort((a, b) => {
      let cmp = 0
      if (excelSort.col === 'nombre') cmp = a.nombre.localeCompare(b.nombre)
      else if (excelSort.col === 'estado') cmp = a.estado.localeCompare(b.estado)
      else if (excelSort.col === 'fecha') {
        const aT = a.proximo_contacto ? new Date(a.proximo_contacto).getTime() : Infinity
        const bT = b.proximo_contacto ? new Date(b.proximo_contacto).getTime() : Infinity
        cmp = aT === bT ? 0 : aT < bT ? -1 : 1
      }
      return excelSort.dir === 'asc' ? cmp : -cmp
    })
  }, [filtrados, excelSort])

  // ── Render por lotes de la tabla ──────────────────────────────
  // La vista LISTA va en un FlatList, que solo monta lo que se ve. La vista
  // EXCEL no: pintaba las filas con un .map(), así que con 2,000 clientes
  // montaba 2,000 filas de golpe (y cada una con sus celdas). Eso es lo que
  // hacía que la tabla tardara en abrir y que scrollear fuera pesado.
  //
  // No se cambia a FlatList a propósito: la tabla vive dentro de un ScrollView
  // horizontal y anidar listas virtualizadas dentro de ScrollViews trae
  // problemas. En vez de eso se pinta de LOTE_EXCEL en LOTE_EXCEL y se pide
  // más al acercarse al final, que para el usuario se siente igual.
  const LOTE_EXCEL = 60
  const [visiblesExcel, setVisiblesExcel] = useState(LOTE_EXCEL)
  useEffect(() => { setVisiblesExcel(LOTE_EXCEL) }, [filtradosExcel.length])
  const excelVisibles = useMemo(
    () => filtradosExcel.slice(0, visiblesExcel),
    [filtradosExcel, visiblesExcel],
  )
  const faltanExcel = filtradosExcel.length - excelVisibles.length
  const onScrollExcel = useCallback((e: any) => {
    if (faltanExcel <= 0) return
    const { layoutMeasurement, contentOffset, contentSize } = e.nativeEvent
    // 600px antes del final, para que el siguiente lote ya esté puesto al llegar.
    if (contentOffset.y + layoutMeasurement.height >= contentSize.height - 600) {
      setVisiblesExcel(v => v + LOTE_EXCEL)
    }
  }, [faltanExcel])

  function handleColSort(colId: string) {
    setExcelSort(prev => {
      if (prev?.col === colId) {
        if (prev.dir === 'asc') return { col: colId, dir: 'desc' as const }
        return null
      }
      return { col: colId, dir: 'asc' as const }
    })
  }

  function isColFiltered(colId: string): boolean {
    if (colId === 'estado') return estadoFiltro !== null
    if (colId === 'operacion') return opFiltro !== null
    if (colId === 'interes') return interesFilter !== null
    if (colId === 'zona') return zonaFilter !== null
    if (colId === 'fuente') return fuenteFilter !== null
    if (colId === 'tipo_credito') return creditoFilter !== null
    if (colId === 'presupuesto') return !!presMin || !!presMax
    return false
  }

  function getColFilterValue(colId: string): string | null {
    if (colId === 'estado') return estadoFiltro
    if (colId === 'operacion') return opFiltro
    if (colId === 'fuente') return fuenteFilter
    if (colId === 'tipo_credito') return creditoFilter
    if (colId === 'interes') return interesFilter
    if (colId === 'zona') return zonaFilter
    return null
  }

  function applyColFilter(col: string, value: string | null) {
    if (col === 'estado') setEstadoFiltro(value)
    else if (col === 'operacion') setOpFiltro(value as any)
    else if (col === 'interes') setInteresFilter(value)
    else if (col === 'zona') setZonaFilter(value)
    else if (col === 'fuente') setFuenteFilter(value)
    else if (col === 'tipo_credito') setCreditoFilter(value)
    setExcelFilterModal(null)
  }

  function handleOpenColFilter(colId: string) {
    if (colId === 'estado') {
      setExcelFilterModal({
        col: 'estado', label: 'Filtrar por Estado',
        options: [
          { value: null, label: 'Todos los estados' },
          ...ORDEN_ESTADOS.map(e => ({ value: e, label: estadoInfo(e).label, color: estadoInfo(e).color })),
        ],
      })
    } else if (colId === 'operacion') {
      setExcelFilterModal({
        col: 'operacion', label: 'Filtrar por Operación',
        options: [
          { value: null, label: 'Todos' },
          { value: 'venta', label: '🏠 Venta' },
          { value: 'renta', label: '🔑 Renta' },
          { value: 'captacion', label: '🔍 Captación' },
        ],
      })
    } else if (colId === 'interes') {
      setExcelFilterModal({
        col: 'interes', label: 'Filtrar por Interés',
        options: [
          { value: null, label: 'Todos' },
          { value: 'alto', label: '🔥 Alto' },
          { value: 'medio', label: '🌡️ Medio' },
          { value: 'bajo', label: '❄️ Bajo' },
        ],
      })
    } else if (colId === 'zona') {
      // Zonas canónicas presentes en la cartera (según el catálogo), + "Otra".
      const presentes = new Set<string>()
      let hayOtra = false
      for (const cl of clientes) {
        const { zonas, otra } = parseZonasGuardadas(cl.zona_busqueda)
        zonas.forEach(z => presentes.add(z))
        if (otra) hayOtra = true
      }
      const zonasUnicas = [...presentes].sort()
      setExcelFilterModal({
        col: 'zona', label: 'Filtrar por Zona',
        options: [
          { value: null, label: 'Todas las zonas' },
          ...zonasUnicas.map(z => ({ value: z, label: z })),
          ...(hayOtra ? [{ value: '__otra__', label: 'Otra (texto libre)' }] : []),
        ],
      })
    } else if (colId === 'tipo_credito') {
      const set = new Set<string>()
      for (const cl of clientes) if (cl.tipo_credito) set.add(cl.tipo_credito)
      setExcelFilterModal({
        col: 'tipo_credito', label: 'Filtrar por Método de pago',
        options: [{ value: null, label: 'Todos' }, ...[...set].sort().map(v => ({ value: v, label: v.charAt(0).toUpperCase() + v.slice(1) }))],
      })
    } else if (colId === 'presupuesto') {
      setExcelFilterModal({ col: 'presupuesto', label: 'Filtrar por Presupuesto', tipo: 'rango' })
    }
  }

  // ── Edición inline en la tabla Excel ──────────────────────────
  // Mapea el id de columna al campo real de la tabla `clientes`
  const COL_FIELD: Record<string, string> = {
    nombre: 'nombre', telefono: 'telefono', estado: 'estado',
    operacion: 'tipo_operacion', interes: 'nivel_interes', fecha: 'proximo_contacto',
    notas: 'notas', zona: 'zona_busqueda', presupuesto: 'presupuesto',
    tipo_credito: 'tipo_credito',
  }

  function mostrarGuardado(t: 'ok' | 'pendiente') {
    setSavedToast(t)
    setTimeout(() => setSavedToast(null), 2500)
  }

  async function guardarCelda(id: string, col: string, value: string | null) {
    if (soloLectura) return  // viendo el CRM de otro: no se edita nada
    const campo = COL_FIELD[col]
    if (!campo) return
    const clientePrev = clientes.find(cl => cl.id === id)
    const estadoPrevio = clientePrev?.estado
    const proximoPrevio = clientePrev?.proximo_contacto ?? null
    setSavingCell(true)
    // Actualización optimista inmediata en la cache activa (v3).
    // Se incluye updated_at para que necesitaSeguimiento() lo saque del banner.
    const ahoraInline = new Date().toISOString()
    queryClient.setQueryData<Cliente[]>(['clientes', claveCrm, 'v6'], (old) =>
      (old ?? []).map(cl => cl.id === id ? { ...cl, [campo]: value, updated_at: ahoraInline } as Cliente : cl)
    )

    const encolar = async () => {
      await enqueueClienteUpdate(id, { [campo]: value })
      await refreshPending()
    }

    if (!isOnline) {
      await encolar()
      setSavingCell(false)
      mostrarGuardado('pendiente')
      return
    }

    // Escritura con timeout + 1 reintento. Sin timeout, en la app nativa el
    // lock de sesión puede colgar el update indefinidamente y el cambio se
    // perdía en silencio (se veía guardado por el optimista pero al recargar
    // revertía). Si aun así no llega, se ENCOLA para reintentarlo solo —
    // nunca se pierde.
    let ok = false
    let errServidor = ''
    for (let intento = 1; intento <= 2; intento++) {
      try {
        const { error } = await conTimeout(
          supabase.from('clientes').update({ [campo]: value }).eq('id', id),
          12_000,
        )
        if (!error) { ok = true; break }
        errServidor = error.message  // error real del servidor: no reintentar
        break
      } catch { /* timeout / caída de red: reintentar una vez */ }
    }

    if (ok) {
      if (campo === 'estado' && value !== estadoPrevio) {
        // Una cuenta aliada no juega (nada de XP/racha), y el aviso de "el
        // equipo lo revisará" es nuestro proceso interno de confirmar un
        // apartado — no le aplica: el cliente es suyo, no nuestro.
        if (!esAliado(userRole)) {
          const { data: { user } } = await getUsuarioActual()
          if (user) {
            // El premio de venta cerrada lo da la base al CONFIRMARSE el
            // apartado (20261217_apartado_por_confirmar), no al pedirlo.
            if (value === 'cita_agendada') registrarAccion(user.id, 'agendar_cita').catch(() => {})
          }
          if (value === 'compro' && userRole !== 'admin') {
            const msg = '✅ Solicitud de apartado enviada. Tu cliente se queda en su etapa como "⏳ Apartado por confirmar" hasta que un admin lo confirme.'
            Platform.OS === 'web' ? window.alert(msg) : Alert.alert('Solicitud enviada', msg)
            // La base lo dejó en su etapa anterior: se vuelve a traer para no
            // seguir enseñándolo como apartado.
            queryClient.invalidateQueries({ queryKey: ['clientes'] })
          }
        }
        // Si sigue activo, que no se quede sin siguiente paso.
        if (value && !['compro', 'compro_externo', 'descartado'].includes(value)) {
          setPedirProximo({ id, nombre: clientePrev?.nombre ?? '' })
        }
      }
      // Editar cualquier dato de un cliente ya existente ES dar seguimiento.
      // Ya no hace falta la regla del "próximo contacto vencido" para evitar
      // farmeo: el servidor solo lo cuenta una vez por cliente al día.
      if (!esAliado(userRole)) {
        const { data: { user } } = await getUsuarioActual()
        if (user) registrarSeguimiento(user.id, id).catch(() => {})
      }
      mostrarGuardado('ok')
    } else if (errServidor) {
      // Error real del servidor (validación/permisos): avisar y revertir.
      const m = `No se pudo guardar: ${errServidor}`
      Platform.OS === 'web' ? window.alert(m) : Alert.alert('Error', m)
      await refetch()
    } else {
      // Timeout / red inestable: no perder el cambio → dejarlo en cola.
      await encolar()
      mostrarGuardado('pendiente')
    }
    setSavingCell(false)
  }

  // useCallback para poder pasarla a ClienteCard sin romper su memo: solo
  // llama setters, que son estables, así que no necesita dependencias.
  const abrirEdicion = useCallback(function abrirEdicion(item: Cliente, col: string) {
    // Columnas de enumeración → selector; texto/fecha → input inline
    if (col === 'estado') {
      setCellPicker({
        id: item.id, col, label: 'Cambiar estado',
        options: ETAPAS_CLIENTE.map(e => ({ value: e, label: estadoInfo(e).label, color: estadoInfo(e).color })),
      })
    } else if (col === 'operacion') {
      setCellPicker({
        id: item.id, col, label: 'Cambiar operación',
        options: [
          { value: null, label: '— Sin operación' },
          { value: 'venta', label: '🏠 Venta' },
          { value: 'renta', label: '🔑 Renta' },
          { value: 'captacion', label: '🔍 Captación' },
        ],
      })
    } else if (col === 'tipo_credito') {
      setCellPicker({
        id: item.id, col, label: 'Método de pago',
        options: [
          { value: null,         label: '— Sin definir' },
          { value: 'infonavit',  label: '🏦 Infonavit' },
          { value: 'fovisste',   label: '🏛️ Fovisste' },
          { value: 'bancario',   label: '💳 Bancario' },
          { value: 'contado',    label: '💵 Contado' },
          { value: 'otro',       label: '🔖 Otro' },
        ],
      })
    } else if (col === 'interes') {
      setCellPicker({
        id: item.id, col, label: 'Cambiar nivel de interés',
        options: [
          { value: null, label: '— Sin definir' },
          { value: 'alto', label: '🔥 Alto' },
          { value: 'medio', label: '🌡️ Medio' },
          { value: 'bajo', label: '❄️ Bajo' },
        ],
      })
    } else if (col === 'zona') {
      // Zonas de interés → selector multi-selección + "Otra"
      setZonaPicker({ id: item.id, draft: item.zona_busqueda ?? '' })
    } else if (col === 'fecha') {
      let b: Date
      if (item.proximo_contacto) {
        b = new Date(item.proximo_contacto)
      } else {
        // Sin fecha previa: arrancar a las 7:00 am (mañana si las 7 de hoy ya pasaron).
        b = new Date(); b.setHours(7, 0, 0, 0)
        if (b.getTime() < Date.now()) b.setDate(b.getDate() + 1)
      }
      setFechaTemp(b)
      setFechaModal({ id: item.id })
    } else {
      // nombre, telefono, notas, presupuesto → edición de texto inline
      const inicial = col === 'nombre' ? item.nombre
        : col === 'telefono' ? item.telefono
        : col === 'notas' ? (item.notas ?? '')
        : col === 'presupuesto' ? (item.presupuesto ?? '') : ''
      setEditValue(inicial)
      setTextoModal({ id: item.id, col, nombre: item.nombre })
    }
  }, [])

  function guardarTexto() {
    if (!textoModal) return
    const { id, col } = textoModal
    setTextoModal(null)
    guardarCelda(id, col, editValue.trim() || null)
  }

  // Spinner del selector de fecha (Día/Mes/Año/Hora/Min) — mismo criterio que
  // detalle-cliente.tsx: nunca antes de ahora.
  function ajustarFechaTemp(campo: 'date' | 'month' | 'year' | 'hour' | 'minute', delta: number) {
    setFechaTemp((prev) => {
      const d = new Date(prev)
      if (campo === 'date')   d.setDate(d.getDate() + delta)
      if (campo === 'month')  d.setMonth(d.getMonth() + delta)
      if (campo === 'year')   d.setFullYear(d.getFullYear() + delta)
      if (campo === 'hour')   d.setHours((d.getHours() + delta + 24) % 24)
      if (campo === 'minute') d.setMinutes((d.getMinutes() + delta + 60) % 60)
      const ahora = new Date()
      if (d.getTime() < ahora.getTime()) return ahora
      return d
    })
  }

  function guardarFechaModal() {
    if (!fechaModal) return
    guardarCelda(fechaModal.id, 'fecha', fechaTemp.toISOString())
    setFechaModal(null)
  }

  function quitarFechaModal() {
    if (!fechaModal) return
    guardarCelda(fechaModal.id, 'fecha', null)
    setFechaModal(null)
  }

  // ── Importar CSV ──────────────────────────────────────────────
  const [importModal, setImportModal]   = useState(false)
  const [csvHeaders, setCsvHeaders]     = useState<string[]>([])
  const [csvData, setCsvData]           = useState<string[][]>([])
  const [exportando, setExportando]     = useState(false)

  async function exportarCSV() {
    if (exportando || !clientes.length) return
    setExportando(true)
    try {
      const cab = ['Nombre', 'Teléfono', 'Email', 'Empresa', 'Estado', 'Tipo Operación', 'Nivel Interés', 'Zona Búsqueda', 'Presupuesto', 'Próximo Contacto', 'Notas', 'Creado']
      const filas = clientes.map(cl => [
        cl.nombre, cl.telefono, cl.email ?? '', cl.empresa ?? '',
        ESTADOS[cl.estado]?.label ?? cl.estado, cl.tipo_operacion ?? '',
        cl.nivel_interes ?? '', cl.zona_busqueda ?? '', cl.presupuesto ?? '',
        cl.proximo_contacto ? new Date(cl.proximo_contacto).toLocaleDateString('es-MX') : '',
        (cl.notas ?? '').replace(/[\r\n]+/g, ' '),
        new Date(cl.created_at).toLocaleDateString('es-MX'),
      ])
      const csv = '﻿' + [cab, ...filas].map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n')
      if (Platform.OS === 'web') {
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = `mis-clientes-${new Date().toISOString().split('T')[0]}.csv`
        a.click()
        URL.revokeObjectURL(url)
      } else {
        Alert.alert('Exportar CSV', 'La descarga de CSV solo está disponible en la versión web.')
      }
    } catch (e: any) {
      Alert.alert('Error', 'Error al exportar: ' + e.message)
    } finally {
      setExportando(false)
    }
  }

  async function abrirImport() {
    if (soloLectura) return
    const procesar = (texto: string) => {
      const matriz = parsearCSV(texto)
      if (matriz.length < 2) return
      setCsvHeaders(matriz[0])
      setCsvData(matriz.slice(1))
      setImportModal(true)
    }
    if (Platform.OS === 'web') {
      const input = document.createElement('input')
      input.type = 'file'
      input.accept = '.csv,text/csv'
      input.onchange = async (e: any) => {
        const file = e.target.files?.[0]
        if (!file) return
        procesar(await file.text())
      }
      input.click()
    } else {
      try {
        const DocumentPicker = await import('expo-document-picker')
        const result = await DocumentPicker.getDocumentAsync({ type: ['text/csv', '*/*'] })
        if (result.canceled) return
        const { default: FileSystem } = await import('expo-file-system')
        procesar(await FileSystem.readAsStringAsync(result.assets[0].uri))
      } catch {
        // módulo nativo no disponible en este build
      }
    }
  }

  async function eliminarClienteTabla(item: Cliente) {
    if (soloLectura) return
    const confirmar = Platform.OS === 'web'
      ? window.confirm(`¿Eliminar a "${item.nombre}"? Esta acción no se puede deshacer.`)
      : await new Promise<boolean>(resolve =>
          Alert.alert('Eliminar cliente', `¿Eliminar a "${item.nombre}"? Esta acción no se puede deshacer.`, [
            { text: 'Cancelar', style: 'cancel', onPress: () => resolve(false) },
            { text: 'Eliminar', style: 'destructive', onPress: () => resolve(true) },
          ])
        )
    if (!confirmar) return
    // Actualización optimista
    queryClient.setQueryData<Cliente[]>(['clientes', claveCrm, 'v6'], (old) =>
      (old ?? []).filter(cl => cl.id !== item.id)
    )
    const { error } = await supabase
      .from('clientes')
      .update({ eliminado_at: new Date().toISOString() })
      .eq('id', item.id)
    if (error) {
      queryClient.invalidateQueries({ queryKey: ['clientes'] })
      if (Platform.OS === 'web') window.alert('No se pudo eliminar el cliente.')
      else Alert.alert('Error', 'No se pudo eliminar el cliente.')
    }
  }

  async function handleImportConfirm(rows: ImportedRow[]) {
    if (soloLectura) return
    const { data: { user } } = await getUsuarioActual()
    if (!user) throw new Error('Sesión expirada')
    const { error } = await supabase.from('clientes').insert(rows.map(r => ({
      nombre: r.nombre, telefono: r.telefono,
      email: r.email, empresa: r.empresa,
      tipo_operacion: r.tipo_operacion, estado: r.estado ?? 'por_perfilar',
      zona_busqueda: r.zona_busqueda, presupuesto: r.presupuesto,
      fuente_lead: r.fuente_lead ?? 'sheets', notas: r.notas,
      responsable_id: user.id,
    })))
    if (error) throw error
    queryClient.invalidateQueries({ queryKey: ['clientes'] })
  }

  async function eliminarDuplicado(item: Cliente) {
    if (soloLectura) return
    // Actualización optimista — el grupo desaparece de inmediato en el modal
    queryClient.setQueryData<Cliente[]>(['clientes', claveCrm, 'v6'], (old) =>
      (old ?? []).filter(cl => cl.id !== item.id)
    )
    const { error } = await supabase
      .from('clientes')
      .update({ eliminado_at: new Date().toISOString() })
      .eq('id', item.id)
    if (error) {
      queryClient.invalidateQueries({ queryKey: ['clientes'] })
      if (Platform.OS === 'web') window.alert('No se pudo eliminar el cliente.')
      else Alert.alert('Error', 'No se pudo eliminar el cliente.')
    }
  }

  // ── Excel table columns ───────────────────────────────────────
  type TCol = { id: string; label: string; flex: number; mw: number; sortable?: boolean; filterable?: boolean }
  const TABLE_COLS: TCol[] = anchoAmplio ? [
    { id: 'nombre',       label: 'Nombre',         flex: 2.2, mw: 0, sortable: true },
    { id: 'telefono',    label: 'Teléfono',       flex: 1.2, mw: 0 },
    { id: 'estado',      label: 'Estado',         flex: 1.3, mw: 0, sortable: true, filterable: true },
    { id: 'operacion',   label: 'Op.',            flex: 0.8, mw: 0, filterable: true },
    { id: 'tipo_credito', label: 'Método pago',   flex: 0.9, mw: 0, filterable: true },
    { id: 'zona',        label: 'Zona',           flex: 1.4, mw: 0, filterable: true },
    { id: 'presupuesto', label: 'Presupuesto',    flex: 1.2, mw: 0, filterable: true },
    { id: 'fecha',       label: 'Prox. seguim.',  flex: 1.5, mw: 0, sortable: true },
    { id: 'notas',       label: 'Notas',          flex: 2.5, mw: 0 },
    { id: 'acciones',    label: '',               flex: 0.6, mw: 96 },
  ] : [
    { id: 'nombre',       label: 'Nombre',        flex: 0, mw: 130 },
    { id: 'telefono',    label: 'Teléfono',       flex: 0, mw: 124 },
    { id: 'estado',      label: 'Estado',         flex: 0, mw: 142, sortable: true, filterable: true },
    { id: 'operacion',   label: 'Op.',            flex: 0, mw: 84,  filterable: true },
    { id: 'tipo_credito', label: 'Método pago',   flex: 0, mw: 104, filterable: true },
    { id: 'zona',        label: 'Zona',           flex: 0, mw: 110, filterable: true },
    { id: 'presupuesto', label: 'Presupuesto',    flex: 0, mw: 105, filterable: true },
    { id: 'fecha',       label: 'Prox. seguim.',  flex: 0, mw: 105, sortable: true },
    { id: 'notas',       label: 'Notas',          flex: 0, mw: 230 },
    { id: 'acciones',    label: '',               flex: 0, mw: 100 },
  ]

  function cStyle(col: TCol) {
    // ANCHO EXACTO, no mínimo.
    //
    // Con `minWidth` cada celda crecía con su contenido: medido en la app, la
    // celda de notas de una fila ocupaba 1521px donde la cabecera decía 230, y
    // "Método pago" iba de 80 a 131 según la fila. Resultado: cada fila ponía
    // sus columnas en un sitio distinto y la tabla se leía como un amontonado
    // —ningún dato quedaba debajo de su título—. `numberOfLines` solo recorta
    // lo que se PINTA; no impide que la celda se ensanche.
    //
    // Con width fijo y sin crecer ni encoger, la columna N empieza en el mismo
    // punto en todas las filas, que es lo único que hace que una tabla se lea.
    // `overflow: hidden` es el seguro: aunque un dato crezca más de lo previsto
    // (una etiqueta de estado nueva, un nombre larguísimo), se recorta en su
    // columna en vez de meterse en la de al lado.
    return anchoAmplio
      ? { flex: col.flex }
      : { width: col.mw, flexGrow: 0, flexShrink: 0, overflow: 'hidden' as const }
  }

  // ⚠️ ESTO ES LO QUE MANTIENE LAS FILAS ALINEADAS EN CELULAR.
  //
  // La tabla de celular son DOS tablas pegadas: la columna "Nombre" fija a la
  // izquierda y el resto en un carrusel horizontal. Cada mitad se dibuja por
  // su cuenta, así que cada una se mide por su cuenta. Con `minHeight: 44` una
  // fila cuyas notas ocupan dos renglones crecía SOLO del lado que hace scroll
  // y las dos mitades se despegaban: el nombre dejaba de corresponder con su
  // fila, y el desfase se acumulaba hacia abajo (por eso "se ve todo
  // sobrepuesto" empeoraba conforme bajabas).
  //
  // Con una altura EXACTA e idéntica en ambas mitades, el desfase no puede
  // existir: no depende del contenido. Los 62px dan dos renglones de nota
  // (17px de interlínea + 16 de respiro), que es lo que se puede leer sin
  // abrir nada.
  const FILA_H = 62
  const CABEZA_H = 44

  // renderItem HOISTEADO. Antes estaba como `renderItem={useCallback(...)}`
  // DENTRO del <FlatList>, que solo se renderiza en la vista LISTA. Al alternar
  // a la vista TABLA ese hook dejaba de llamarse → "Rendered more hooks than
  // during the previous render" → la pantalla se quedaba en blanco/negro. Un
  // hook debe llamarse siempre, al nivel del componente, sin condicionales.
  const renderCliente = useCallback(({ item }: { item: Cliente }) => (
    <ClienteCard
      item={item} c={c} darkMode={darkMode} userRole={userRole} onChatbot={abrirModalChatbot} soloLectura={soloLectura}
      onMoverPropietarios={puedeMover ? setAPropietario : undefined}
      onMoverLeads={puedeMover ? moverALeads : undefined}
      onEditar={abrirEdicion}
      ultimoContacto={contactos ? contactos[item.id] ?? null : undefined}
      enChatbot={telefonosChatbot.has((item.telefono ?? '').replace(/\D/g, '').slice(-10))}
      repetido={repetidos.get(item.id)}
      onVerRepetidos={() => setShowDuplicadosModal(true)}
    />
  ), [c, darkMode, userRole, abrirModalChatbot, abrirEdicion, soloLectura, telefonosChatbot, puedeMover, contactos, repetidos])

  // Header que se desplaza con el scroll en vista lista.
  // Se usa View en lugar de Fragment porque ListHeaderComponent necesita un único nodo raíz.
  const crmListHeader = (
    <View>
      {/* ── Vencidos + Presupuesto (fila compacta) ── */}
      <View style={s.topInfoRow}>
        <TouchableOpacity
          style={[s.vencidosPill, vencidos > 0 && s.vencidosPillActivo]}
          onPress={() => {
            setEstadoFiltro(null); setOpFiltro(null)
            setBusqueda(''); setInteresFilter(null); setZonaFilter(null)
            setFuenteFilter(null); setCreditoFilter(null); setPresMin(''); setPresMax('')
            setFiltroVencidos(v => !v)
          }}
          activeOpacity={0.8}
        >
          <Text style={[s.vencidosPillNum, vencidos > 0 && { color: tinta('#ef4444', '#fff5f5') }]}>{vencidos}</Text>
          <Text style={[s.vencidosPillLbl, vencidos > 0 && { color: tinta('#ef4444', '#fff5f5') }]}>⚠ SEGUIMIENTOS VENCIDOS</Text>
        </TouchableOpacity>
        {presupuestoConteo > 0 && (
          <View style={s.presuPill}>
            <Text style={s.presuPillIco}>💰</Text>
            <View>
              <Text style={s.presuPillNum}>${(presupuestoActivo / 1_000_000).toFixed(1)}M</Text>
              <Text style={s.presuPillLbl}>presupuesto activo</Text>
            </View>
          </View>
        )}
      </View>

      {/* La tira de KPIs se retiro: decia LO MISMO que la leyenda del embudo
          -conteos por etapa, y las dos filtraban al tocarlas-, solo que con
          4 etapas en vez de 9. Entre las dos se comian ~165px antes del
          primer cliente. "Cerrados", que era lo unico que la leyenda no
          cubria, se agrego como un chip mas, al final. */}

      {/* ── Funnel bar ── */}
      <View style={[s.funnelWrap, { backgroundColor: c.card }]}>
        <View style={[s.funnelBar, { backgroundColor: c.card }]}>
          {total === 0 ? (
            <View style={[s.funnelSeg, { flex: 1, backgroundColor: c.border }]} />
          ) : (
            ORDEN_ESTADOS.filter(e => e !== 'compro' && e !== 'compro_externo').map(e => {
              const n = conteos[e]
              if (n === 0) return null
              const info = estadoInfo(e)
              return (
                <TouchableOpacity
                  key={e}
                  style={[s.funnelSeg, { flex: n, backgroundColor: info.color }]}
                  onPress={() => setEstadoFiltro(estadoFiltro === e ? null : e)}
                  activeOpacity={0.75}
                />
              )
            })
          )}
        </View>
        {total === 0 && !isLoading ? (
          <Text style={s.funnelEmpty}>Agrega tu primer lead para ver el embudo de ventas</Text>
        ) : (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={s.funnelLegend}
            keyboardShouldPersistTaps="handled"
          >
            {ORDEN_ESTADOS.filter(e => e !== 'compro' && e !== 'compro_externo' && conteos[e] > 0).map(e => {
              const info = estadoInfo(e)
              const activo = estadoFiltro === e
              return (
                <TouchableOpacity
                  key={e}
                  style={[s.legendItem, activo && { backgroundColor: tenue(info.color, c.card, 0.1333).fondo, borderRadius: 12, paddingHorizontal: 6 }]}
                  onPress={() => { setFiltroVencidos(false); setEstadoFiltro(activo ? null : e) }}
                  activeOpacity={0.7}
                >
                  <View style={[s.legendDot, { backgroundColor: info.color }]} />
                  <Text style={[s.legendTxt, { color: activo ? tenue(info.color, c.card, 0.1333).tinta : c.textSub }, activo && { fontWeight: '700' }]}>{info.label} ({conteos[e]})</Text>
                </TouchableOpacity>
              )
            })}
            {/* Los cerrados no van en la barra del embudo -son el resultado,
                no una etapa del recorrido- pero si hacen falta de un vistazo. */}
            {cerrados > 0 && (() => {
              const cerr = tenue('#1a5e32', c.card, 0.1333)
              const activo = estadoFiltro === '__cerrados__'
              return (
                <TouchableOpacity
                  style={[s.legendItem, activo && { backgroundColor: cerr.fondo, borderRadius: 12, paddingHorizontal: 6 }]}
                  onPress={() => { setFiltroVencidos(false); setEstadoFiltro(activo ? null : '__cerrados__') }}
                  activeOpacity={0.7}
                >
                  <View style={[s.legendDot, { backgroundColor: '#1a5e32' }]} />
                  <Text style={[s.legendTxt, { color: activo ? cerr.tinta : c.textSub }, activo && { fontWeight: '700' }]}>
                    Cerrados ({cerrados})
                  </Text>
                </TouchableOpacity>
              )
            })()}
          </ScrollView>
        )}
      </View>

      {/* El aviso de "en riesgo de enfriarse" se retiró: era LO MISMO que la
          pastilla de "SEGUIMIENTOS VENCIDOS" de arriba. Las dos salían del
          mismo filtro —necesitaSeguimiento()— y las dos encendían el mismo
          filtro al tocarlas; el mismo cliente se contaba dos veces en la misma
          pantalla. Se quedó la pastilla porque además respeta la pestaña de
          operación (Venta/Renta/Captación) y el aviso no: con "Venta" puesto,
          el aviso seguía contando los de renta. */}

      {/* ── Clientes duplicados ── */}
      {gruposDuplicados.length > 0 && !bannerDupCerrado && (
        <View style={s.dupBanner}>
          <TouchableOpacity
            style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 }}
            onPress={() => setShowDuplicadosModal(true)}
            activeOpacity={0.85}
          >
            <Text style={{ fontSize: 18 }}>🔁</Text>
            <View style={{ flex: 1 }}>
              <Text style={s.dupBannerTitulo}>
                {gruposDuplicados.reduce((sum, g) => sum + g.length, 0)} clientes con número repetido
              </Text>
              <Text style={s.dupBannerSub}>Toca para revisar y limpiar duplicados</Text>
            </View>
            <Text style={s.dupBannerCta}>Ver →</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => setBannerDupCerrado(true)} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }} style={{ paddingLeft: 8 }}>
            <Ionicons name="close" size={18} color="#d97706" />
          </TouchableOpacity>
        </View>
      )}

      {/* ── Accesos: chats, colecciones y leads de campaña ──
          Antes eran tres bloques apilados —dos botones de ancho completo y el
          bloque morado de leads—: 126px de botones antes de ver al primer
          cliente. Ahora son un renglón de pastillas que se desliza; se llega a
          lo mismo con el mismo toque. Nada de esto le toca a una cuenta
          aliada: Chats y Colecciones son del equipo, y los lotes son leads
          viejos NUESTROS que se reparten para re-contactar. */}
      {!esAliado(userRole) && (
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={s.accesosRow}
        keyboardShouldPersistTaps="handled"
      >
        <TouchableOpacity style={[s.acceso, { backgroundColor: '#188741' }]} onPress={() => router.push('/(prospectador)/chats')}>
          <Text style={s.accesoTxt} numberOfLines={1}>💬 Chats</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[s.acceso, { backgroundColor: '#1a6470' }]} onPress={() => router.push('/(prospectador)/colecciones')}>
          <Text style={s.accesoTxt} numberOfLines={1}>📁 Colecciones</Text>
        </TouchableOpacity>
        {lotesPendientes > 0 && (
          <TouchableOpacity style={[s.acceso, { backgroundColor: '#7c3aed' }]} onPress={() => router.push('/(prospectador)/mis-lotes')}>
            <Text style={s.accesoTxt} numberOfLines={1}>📦 Lotes</Text>
            <View style={s.accesoBadge}><Text style={s.accesoBadgeTxt}>{lotesPendientes}</Text></View>
          </TouchableOpacity>
        )}
        {/* La cartera de propietarios: gente que TIENE un inmueble y lo
            quiere vender o rentar, al reves del resto de este CRM. Vive
            aparte porque es otra conversacion, y es privada de cada quien. */}
        {(userRole === 'gerente' || userRole === 'admin') && !soloLectura && (
          <TouchableOpacity
            style={[s.acceso, { backgroundColor: '#8a5a1f' }]}
            onPress={() => router.push('/(admin)/propietarios')}
          >
            <Text style={s.accesoTxt} numberOfLines={1}>🏡 Propietarios</Text>
          </TouchableOpacity>
        )}
        {!esAliado(userRole) && ((chatsBot?.total ?? 0) > 0 || ['admin', 'supervisor', 'gerente'].includes(userRole ?? '')) && (
          <TouchableOpacity
            style={[s.acceso, { backgroundColor: '#00a884' }]}
            onPress={() => router.push('/(prospectador)/chats-bot')}
          >
            <Text style={s.accesoTxt} numberOfLines={1}>💬 Chats bot</Text>
            {(chatsBot?.sinLeer ?? 0) > 0 && (
              <View style={s.accesoBadge}><Text style={s.accesoBadgeTxt}>{chatsBot!.sinLeer}</Text></View>
            )}
          </TouchableOpacity>
        )}
        {/* Siempre visible: aunque hoy no tenga leads, ahí ve sus campañas y sus
            resultados (cada quien las suyas; admin/supervisor todas). */}
        {!esAliado(userRole) && (
          <TouchableOpacity
            style={[s.acceso, { backgroundColor: !verUid && (leadsNuevos?.count ?? 0) > 0 ? '#dc2626' : '#7c3aed' }]}
            onPress={() => router.push(`/(prospectador)/leads-campania${verUid ? `?verUid=${verUid}` : ''}`)}
          >
            <Text style={s.accesoTxt} numberOfLines={1}>{!verUid && (leadsNuevos?.count ?? 0) > 0 ? `🆕 Leads · ${leadsNuevos!.count} nuevo${leadsNuevos!.count === 1 ? '' : 's'}` : '📣 Leads'}</Text>
            {/* La insignia solo cuando hay algo que atender: un "0" parece un
                problema, y no lo es — es haber terminado. */}
            {leadsCampania.length > 0 && (
              <View style={s.accesoBadge}><Text style={s.accesoBadgeTxt}>{leadsCampania.length}</Text></View>
            )}
          </TouchableOpacity>
        )}
      </ScrollView>
      )}

      {/* ── Banner de solo lectura (viendo el CRM de otra persona) ── */}
      {soloLectura && (
        <View style={s.roBanner}>
          <Text style={s.roBannerTxt}>👁 Viendo el CRM de {nombreVer || 'este usuario'} — solo lectura</Text>
        </View>
      )}

      {/* ── Aviso: este NO es tu CRM, es el de toda la empresa ──
          Sin esto no hay forma de distinguir una lista de 37 clientes de una
          de 2,641 más que contándolas. */}
      {!soloLectura && quiereTodos && (userRole === 'gerente' || userRole === 'admin') && (
        <View style={s.todosBanner}>
          <Text style={s.todosBannerTxt}>🏢 CRM de toda la empresa — no solo tus clientes</Text>
        </View>
      )}

      {/* El acceso a Leads de campaña se movió al renglón de accesos, arriba. */}

      {/* ── Buscador, herramientas y pestañas ──
          En CELULAR van en tres renglones y no en uno. Antes el buscador
          compartía renglón con cinco botones y quedaba de unos 90 px: se leía
          "iela" en vez del nombre que estabas escribiendo. Ahora la lupa tiene
          su renglón entero, las herramientas el suyo, y las pestañas el suyo. */}
      {(() => {
        const buscador = (
          <View style={[s.searchWrap, { backgroundColor: c.card, borderColor: c.border }]}>
            <Ionicons name="search-outline" size={15} color={c.textMute} style={{ marginRight: 8 }} />
            <TextInput
              style={[s.searchInput, { color: c.text }]}
              placeholder="Buscar nombre, teléfono, empresa..."
              placeholderTextColor={c.textMute}
              value={busqueda}
              onChangeText={setBusqueda}
              autoCapitalize="none"
              autoCorrect={false}
              clearButtonMode="while-editing"
              returnKeyType="search"
              onSubmitEditing={() => Keyboard.dismiss()}
            />
            {/* En celular no hay clearButtonMode de iOS en todos lados: una X
                propia para vaciar la búsqueda sin borrar letra por letra. */}
            {!anchoAmplio && busqueda.length > 0 && (
              <TouchableOpacity onPress={() => setBusqueda('')} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
                <Ionicons name="close-circle" size={17} color={c.textMute} />
              </TouchableOpacity>
            )}
          </View>
        )
        const herramientas = (
          <>
            <Tooltip label="Ordenar clientes">
              <TouchableOpacity style={[s.sortBtn, { backgroundColor: c.card, borderColor: c.border }]} onPress={() => setShowSort(true)}>
                <Ionicons name="funnel-outline" size={15} color={teal} />
                {sortBy !== 'reciente' && <View style={s.sortDot} />}
              </TouchableOpacity>
            </Tooltip>
            <Tooltip label={vistaExcel ? 'Ver como lista' : 'Ver como tabla'}>
              <TouchableOpacity style={[s.sortBtn, { backgroundColor: c.card, borderColor: c.border }]} onPress={toggleVista}>
                <Ionicons name={vistaExcel ? 'grid-outline' : 'list-outline'} size={15} color={teal} />
              </TouchableOpacity>
            </Tooltip>
            {!soloLectura && (
            <Tooltip label="Importar clientes (CSV)">
              <TouchableOpacity style={[s.sortBtn, { backgroundColor: c.card, borderColor: c.border }]} onPress={abrirImport}>
                <Ionicons name="cloud-upload-outline" size={15} color={teal} />
              </TouchableOpacity>
            </Tooltip>
            )}
            <Tooltip label="Exportar clientes (CSV)">
              <TouchableOpacity style={[s.sortBtn, { backgroundColor: c.card, borderColor: c.border }]} onPress={exportarCSV} disabled={exportando}>
                {exportando
                  ? <ActivityIndicator size="small" color={teal} />
                  : <Ionicons name="download-outline" size={15} color={teal} />
                }
              </TouchableOpacity>
            </Tooltip>
            {!soloLectura && (
            <Tooltip label="Nuevo cliente">
              {/* Estilo COMPLETO, no mezclado: `addBtn` fija width/height a 42
                  y al fusionarlo con el de celular el texto se salía de la
                  caja (el "+" quedaba fuera, encima del botón de al lado). */}
              <TouchableOpacity style={anchoAmplio ? s.addBtn : s.addBtnMovil} onPress={() => router.push('/(prospectador)/cliente-form')}>
                <Ionicons name="add" size={20} color="#fff" />
                {!anchoAmplio && <Text style={s.addBtnMovilTxt}>Nuevo</Text>}
              </TouchableOpacity>
            </Tooltip>
            )}
          </>
        )
        return anchoAmplio ? (
          <View style={s.searchRow}>{buscador}{herramientas}</View>
        ) : (
          <>
            <View style={s.searchRow}>{buscador}</View>
            <View style={s.toolRow}>{herramientas}</View>
          </>
        )
      })()}

      {/* ── Pestañas de operación ──
          En celular van en un carrusel horizontal y cada una mide lo que mide
          su texto. Antes tenían flex:1 — a 4 pestañas en una pantalla de 360px
          les tocaban ~90px cada una y "🔍 Captación" con su contador necesita
          ~120: el texto se salía y se encimaba con el de al lado. */}
      {(() => {
        const pestanas = ([null, 'venta', 'renta', 'captacion'] as const).map(op => {
          const label = op === null ? 'Todos' : op === 'venta' ? '🏠 Venta' : op === 'renta' ? '🔑 Renta' : '🔍 Captación'
          const cnt   = op === null ? clientes.length : clientes.filter(c => c.tipo_operacion === op).length
          const activo = opFiltro === op
          return (
            <TouchableOpacity
              key={String(op)}
              style={[anchoAmplio ? s.opTab : s.opTabMovil, activo && s.opTabActivo, activo && { borderBottomColor: teal }]}
              onPress={() => setOpFiltro(op)}
            >
              <Text style={[s.opTabTxt, { color: c.textMute }, activo && s.opTabTxtActivo, activo && { color: teal }]} numberOfLines={1}>{label}</Text>
              <View style={[s.opTabBadge, { backgroundColor: c.border }, activo && s.opTabBadgeActivo]}>
                <Text style={[s.opTabBadgeTxt, { color: tinta(c.textMute, c.border) }, activo && { color: '#1a6470' }]}>{cnt}</Text>
              </View>
            </TouchableOpacity>
          )
        })
        return anchoAmplio ? (
          <View style={[s.opRow, { backgroundColor: c.card, borderBottomColor: c.border }]}>{pestanas}</View>
        ) : (
          <View style={[s.opRow, { backgroundColor: c.card, borderBottomColor: c.border }]}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={s.opRowMovilContenido}
              keyboardShouldPersistTaps="handled"
            >
              {pestanas}
            </ScrollView>
          </View>
        )
      })()}

      {/* ── Sort label ── */}
      {sortBy !== 'reciente' && (
        <View style={s.sortActiveBar}>
          <Ionicons name="funnel" size={11} color="#1a6470" />
          <Text style={s.sortActiveTxt}>Ordenado por: {SORT_LABELS[sortBy]}</Text>
          <TouchableOpacity onPress={() => setSortBy('reciente')}>
            <Ionicons name="close-circle" size={14} color="#94a3b8" />
          </TouchableOpacity>
        </View>
      )}
    </View>
  )

  return (
    <>
      <OfflineBanner />
      <ProximoContactoModal
        visible={!!pedirProximo}
        clienteNombre={pedirProximo?.nombre}
        onCerrar={() => setPedirProximo(null)}
        onElegir={async (d) => {
          const p = pedirProximo
          setPedirProximo(null)
          if (p) await guardarCelda(p.id, 'fecha', d.toISOString())
        }}
      />
      <View style={[s.container, { backgroundColor: c.bg }]}>
        {savedToast && (
          <View style={[s.savedToast, savedToast === 'ok' ? s.savedToastOk : s.savedToastPend]} pointerEvents="none">
            <Text style={s.savedToastTxt}>
              {savedToast === 'ok' ? '✓ Guardado' : '⏳ Guardado — se sincronizará al reconectar'}
            </Text>
          </View>
        )}

        {/* Botón flotante "Guardar": aparece SOLO cuando hay cambios sin
            sincronizar (guardados en cola porque falló el envío o no había
            red), y desaparece en cuanto todo queda guardado en el servidor. */}
        {pendingCount > 0 && (
          <TouchableOpacity
            style={s.saveFab}
            activeOpacity={0.85}
            disabled={isSyncing}
            onPress={async () => { await syncNow(); await refetch() }}
          >
            {isSyncing
              ? <ActivityIndicator size="small" color="#fff" />
              : <Ionicons name="save" size={18} color="#fff" />}
            <Text style={s.saveFabTxt}>
              {isSyncing ? 'Guardando…' : `Guardar${pendingCount > 1 ? ` (${pendingCount})` : ''}`}
            </Text>
          </TouchableOpacity>
        )}

        {/* Botón flotante: directo a los Chats del bot (quien tiene campañas). */}
        {fabChats && (
          <TouchableOpacity
            style={[s.chatsFab, { bottom: pendingCount > 0 ? 88 : 24 }]}
            activeOpacity={0.85}
            onPress={() => router.push('/(prospectador)/chats-bot')}
          >
            <Ionicons name="chatbubbles" size={26} color="#fff" />
            {(chatsBot?.sinLeer ?? 0) > 0 && (
              <View style={s.chatsFabBadge}><Text style={s.chatsFabBadgeTxt}>{chatsBot!.sinLeer > 99 ? '99+' : chatsBot!.sinLeer}</Text></View>
            )}
          </TouchableOpacity>
        )}

        {/* ── List ── */}
        {vistaExcel ? (() => {
          function renderHeaderCols(cols: TCol[]) {
            return cols.map(col => {
              const isSorted = excelSort?.col === col.id
              const filtered = isColFiltered(col.id)
              return (
                <View key={col.id} style={[s.excelTh, cStyle(col)]}>
                  <TouchableOpacity
                    style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 3, minWidth: 0 }}
                    onPress={col.sortable ? () => handleColSort(col.id) : undefined}
                    disabled={!col.sortable}
                  >
                    <Text style={s.excelThTxt} numberOfLines={1}>{col.label}</Text>
                    {col.sortable && (
                      <Ionicons
                        name={!isSorted ? 'swap-vertical-outline' : excelSort!.dir === 'asc' ? 'arrow-up-outline' : 'arrow-down-outline'}
                        size={11} color={isSorted ? '#fbbf24' : 'rgba(255,255,255,0.45)'}
                      />
                    )}
                  </TouchableOpacity>
                  {col.filterable && (
                    <TouchableOpacity style={[s.excelThFilter, filtered && s.excelThFilterOn]} onPress={() => handleOpenColFilter(col.id)}>
                      <Ionicons name="funnel" size={10} color={filtered ? '#fbbf24' : 'rgba(255,255,255,0.4)'} />
                    </TouchableOpacity>
                  )}
                </View>
              )
            })
          }
          const tableHeader = (
            <View style={s.excelTrHead}>
              {renderHeaderCols(TABLE_COLS)}
            </View>
          )

          function renderExcelRow(item: Cliente, idx: number, cols: TCol[] = TABLE_COLS) {
            const info = estadoInfo(item.estado)
            const interesRowBg = item.nivel_interes === 'alto'
              ? (darkMode ? '#2d1208' : '#fdeee6')
              : item.nivel_interes === 'medio'
              ? (darkMode ? '#27200a' : '#fdf6e3')
              : item.nivel_interes === 'bajo'
              ? (darkMode ? '#0d1e18' : '#eaf4ef')
              : null
            // El fondo que de verdad tiene esta fila: el tinte por nivel de
            // interes, la banda alterna, o la tarjeta. Las tintas se miden
            // contra EL, no contra la tarjeta: midiendolas contra la tarjeta
            // las filas con tinte quedaban en 4.0-4.42:1 en vez de 4.5:1.
            const fondoFila = interesRowBg ?? (idx % 2 !== 0 ? (darkMode ? '#0a1827' : '#f8fafc') : c.card)
            const pillTabla = pildora(info, fondoFila, darkMode, 0.28)
            // La etiqueta de operacion: fondo tenue + tinta legible, calculados
            // del mismo color base en los dos modos.
            const opTag = tenue(
              item.tipo_operacion === 'venta' ? '#1a9aaa' : item.tipo_operacion === 'renta' ? '#7c3aed' : '#a16207',
              fondoFila, darkMode ? 0.22 : 0.12,
            )
            return (
              <View
                key={item.id}
                style={[
                  s.excelTr,
                  { borderBottomColor: c.border },
                  // Las dos mitades usan la MISMA altura exacta, así que la
                  // columna fija del nombre nunca se despega de su fila. Ya no
                  // hay un caso especial por edición: el editor es un popup y
                  // no crece dentro de la celda.
                  !anchoAmplio && { height: FILA_H },
                  interesRowBg
                    ? { backgroundColor: interesRowBg }
                    : (idx % 2 !== 0 && { backgroundColor: darkMode ? '#0a1827' : '#f8fafc' }),
                ]}
              >
                {cols.map(col => {
                  const cs = cStyle(col)
                  // Celdas (click → editar; el editor es un popup, más abajo)
                  switch (col.id) {
                    case 'nombre': {
                      const sem = semaforoCrm(item)
                      return (
                        <View key={col.id} style={[s.excelTdCell, cs, { flexDirection: 'row', alignItems: 'center', gap: 4 }]}>
                          {sem ? <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: sem }} /> : null}
                          <TouchableOpacity
                            onPress={() => router.push(`/(prospectador)/detalle-cliente?id=${item.id}` as any)}
                            hitSlop={{ top: 6, bottom: 6, left: 6, right: 4 }}
                            style={{ padding: 2 }}
                          >
                            <Ionicons name="person-circle-outline" size={17} color="#1a9aaa" />
                          </TouchableOpacity>
                          <TouchableOpacity style={{ flex: 1 }} onPress={() => abrirEdicion(item, 'nombre')} activeOpacity={0.6}>
                            <Text style={[s.excelTd, s.excelTdBold, s.cellTxtNoPad, { color: c.text }]} numberOfLines={1}>{item.nombre}</Text>
                          </TouchableOpacity>
                          {repetidos.has(item.id) && <PillRepetido n={repetidos.get(item.id)!} darkMode={darkMode} onPress={() => setShowDuplicadosModal(true)} />}
                        </View>
                      )
                    }
                    case 'telefono':
                      return (
                        <TouchableOpacity key={col.id} style={[s.excelTdCell, cs]} onPress={() => abrirEdicion(item, 'telefono')} activeOpacity={0.6}>
                          <Text style={[s.excelTd, s.cellTxtNoPad, { color: c.textSub }]} numberOfLines={1}>{item.telefono}</Text>
                        </TouchableOpacity>
                      )
                    case 'estado':
                      return (
                        <TouchableOpacity key={col.id} style={[s.excelTdCell, cs]} onPress={() => abrirEdicion(item, 'estado')} activeOpacity={0.6}>
                          <View style={[s.excelEstadoPill, { backgroundColor: pillTabla.fondo }]}>
                            <View style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: pillTabla.tinta }} />
                            <Text style={{ fontSize: 11, color: pillTabla.tinta, fontWeight: '700' }} numberOfLines={1}>{info.label}</Text>
                          </View>
                        </TouchableOpacity>
                      )
                    case 'operacion':
                      return (
                        <TouchableOpacity key={col.id} style={[s.excelTdCell, cs]} onPress={() => abrirEdicion(item, 'operacion')} activeOpacity={0.6}>
                          {item.tipo_operacion
                            ? <View style={[s.excelOpTag, { backgroundColor: opTag.fondo }]}>
                                <Text numberOfLines={1} style={[s.excelOpTxt, { color: opTag.tinta }]}>
                                  {item.tipo_operacion === 'venta' ? '🏠 Venta' : item.tipo_operacion === 'renta' ? '🔑 Renta' : '🔍 Captación'}
                                </Text>
                              </View>
                            : <Text style={[s.excelNull, { color: tinta(darkMode ? '#6b7280' : '#9ca3af', fondoFila) }]}>—</Text>
                          }
                        </TouchableOpacity>
                      )
                    case 'tipo_credito':
                      return (
                        <TouchableOpacity key={col.id} style={[s.excelTdCell, cs]} onPress={() => abrirEdicion(item, 'tipo_credito')} activeOpacity={0.6}>
                          {item.tipo_credito
                            ? <Text style={[s.excelTd, s.cellTxtNoPad, { color: c.textSub }]} numberOfLines={1}>
                                {TIPO_CREDITO_LABEL[item.tipo_credito] ?? item.tipo_credito}
                              </Text>
                            : <Text style={[s.excelNull, s.cellTxtNoPad, { color: tinta(darkMode ? '#6b7280' : '#9ca3af', fondoFila) }]}>+ pago</Text>
                          }
                        </TouchableOpacity>
                      )
                    case 'fecha': {
                      const ts = item.proximo_contacto ? new Date(item.proximo_contacto) : null
                      const vencido = ts ? ts.getTime() < Date.now() : false
                      const hoy = ts ? ts.toDateString() === new Date().toDateString() : false
                      return (
                        <TouchableOpacity key={col.id} style={[s.excelTdCell, cs]} onPress={() => abrirEdicion(item, 'fecha')} activeOpacity={0.6}>
                          {ts
                            ? <Text style={[s.excelTd, s.excelTdDate, s.cellTxtNoPad, { color: vencido ? tinta('#ef4444', fondoFila) : hoy ? tinta('#d97706', fondoFila) : c.textSub }]} numberOfLines={1}>
                                {vencido ? '⚠ ' : hoy ? '📌 ' : ''}{ts.toLocaleDateString('es-MX', { day: 'numeric', month: 'short' })} {ts.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}
                              </Text>
                            : <Text style={[s.excelNull, s.cellTxtNoPad, { color: tinta(darkMode ? '#6b7280' : '#9ca3af', fondoFila) }]}>+ agregar</Text>
                          }
                        </TouchableOpacity>
                      )
                    }
                    case 'zona':
                      return (
                        <TouchableOpacity key={col.id} style={[s.excelTdCell, cs]} onPress={() => abrirEdicion(item, 'zona')} activeOpacity={0.6}>
                          {item.zona_busqueda
                            ? <Text style={[s.excelTd, s.cellTxtNoPad, { color: c.textSub }]} numberOfLines={1}>{item.zona_busqueda}</Text>
                            : <Text style={[s.excelNull, s.cellTxtNoPad, { color: tinta(darkMode ? '#6b7280' : '#9ca3af', fondoFila) }]}>+ zona</Text>
                          }
                        </TouchableOpacity>
                      )
                    case 'presupuesto':
                      return (
                        <TouchableOpacity key={col.id} style={[s.excelTdCell, cs]} onPress={() => abrirEdicion(item, 'presupuesto')} activeOpacity={0.6}>
                          {item.presupuesto
                            ? <Text style={[s.excelTd, s.cellTxtNoPad, { color: tinta('#2e7d32', fondoFila), fontWeight: '700' }]} numberOfLines={1}>{item.presupuesto}</Text>
                            : <Text style={[s.excelNull, s.cellTxtNoPad, { color: tinta(darkMode ? '#6b7280' : '#9ca3af', fondoFila) }]}>+ presup.</Text>
                          }
                        </TouchableOpacity>
                      )
                    case 'notas':
                      return (
                        <TouchableOpacity key={col.id} style={[s.excelTdCell, cs, { alignSelf: 'stretch', justifyContent: 'flex-start', paddingTop: 8 }]} onPress={() => abrirEdicion(item, 'notas')} activeOpacity={0.6}>
                          {item.notas
                            ? <Text style={[s.excelTd, s.cellTxtNoPad, { color: c.textSub, fontSize: 12, lineHeight: 17 }]} numberOfLines={anchoAmplio ? 3 : 2}>{item.notas}</Text>
                            : <Text style={[s.excelNull, s.cellTxtNoPad, { color: tinta(darkMode ? '#6b7280' : '#9ca3af', fondoFila) }]}>+ agregar</Text>
                          }
                        </TouchableOpacity>
                      )
                    case 'acciones':
                      return (
                        <View key={col.id} style={[s.excelTdCell, cs, { justifyContent: 'center', alignItems: 'center', flexDirection: 'row', gap: 10 }]}>
                          {/* Mover a la cartera de propietarios, también desde
                              la tabla: quien trabaja en vista de Excel no
                              deberia tener que cambiarse a la de tarjetas. */}
                          {puedeMover && !soloLectura && (
                            <TouchableOpacity
                              onPress={() => setAPropietario(item)}
                              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                              activeOpacity={0.6}
                              accessibilityLabel={`Mover ${item.nombre} a la cartera de propietarios`}
                            >
                              <Ionicons name="home-outline" size={17} color="#8a5a1f" />
                            </TouchableOpacity>
                          )}
                          {puedeMover && !soloLectura && (
                            <TouchableOpacity
                              onPress={() => moverALeads(item)}
                              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                              activeOpacity={0.6}
                              accessibilityLabel={`Mover ${item.nombre} a la bandeja de leads`}
                            >
                              <Ionicons name="megaphone-outline" size={17} color="#7c3aed" />
                            </TouchableOpacity>
                          )}
                          <TouchableOpacity
                            onPress={() => eliminarClienteTabla(item)}
                            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                            activeOpacity={0.6}
                          >
                            <Ionicons name="trash-outline" size={18} color="#ef4444" />
                          </TouchableOpacity>
                        </View>
                      )
                    default: return null
                  }
                })}
              </View>
            )
          }

          if (anchoAmplio) {
            const table = (
              <View style={[s.excelTable, { minWidth: screenWidth - 32 }]}>
                {tableHeader}
                {excelVisibles.map((item, idx) => renderExcelRow(item, idx))}
                {faltanExcel > 0 && (
                  <Text style={s.excelFaltan}>Cargando {faltanExcel} más…</Text>
                )}
                <View style={{ height: 100 }} />
              </View>
            )
            return (
              <ScrollView style={{ flex: 1 }} showsVerticalScrollIndicator={false} contentContainerStyle={{ padding: 12 }}
                onScroll={onScrollExcel} scrollEventThrottle={16}>
                {crmListHeader}
                <View style={[s.excelTableWrap, { backgroundColor: c.card }]}>{table}</View>
              </ScrollView>
            )
          }

          // En celular la primera columna (Nombre) queda fija a la izquierda y
          // solo el resto hace scroll horizontal — si no, al desplazarte para
          // ver Presupuesto/Notas perdías de vista de quién era cada fila.
          const colFija = TABLE_COLS[0]
          const colsScroll = TABLE_COLS.slice(1)
          const scrollTableWidth = colsScroll.reduce((sum, col) => sum + col.mw, 0)
          return (
            <ScrollView style={{ flex: 1 }} showsVerticalScrollIndicator={false} keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled"
              onScroll={onScrollExcel} scrollEventThrottle={16}>
              {crmListHeader}
              <View style={[s.excelTableWrap, { backgroundColor: c.card, flexDirection: 'row' }]}>
                <View style={[s.excelColFija, { width: colFija.mw, borderRightColor: c.border }]}>
                  <View style={[s.excelTrHead, { height: CABEZA_H }]}>{renderHeaderCols([colFija])}</View>
                  {excelVisibles.map((item, idx) => renderExcelRow(item, idx, [colFija]))}
                </View>
                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                  <View style={{ width: scrollTableWidth }}>
                    <View style={[s.excelTrHead, { height: CABEZA_H }]}>{renderHeaderCols(colsScroll)}</View>
                    {excelVisibles.map((item, idx) => renderExcelRow(item, idx, colsScroll))}
                  </View>
                </ScrollView>
              </View>
              {faltanExcel > 0 && (
                <Text style={s.excelFaltan}>Cargando {faltanExcel} más…</Text>
              )}
              <View style={{ height: 100 }} />
            </ScrollView>
          )
        })() : (
          <FlatList
            data={isLoading ? [] : filtrados}
            keyExtractor={item => item.id}
            style={{ flex: 1 }}
            contentContainerStyle={{ paddingHorizontal: 14, paddingBottom: 100, paddingTop: 6 }}
            showsVerticalScrollIndicator={false}
            keyboardDismissMode="on-drag"
            keyboardShouldPersistTaps="handled"
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onPull} tintColor={teal} colors={[teal]} />}
            removeClippedSubviews
            maxToRenderPerBatch={10}
            windowSize={7}
            initialNumToRender={15}
            renderItem={renderCliente}
            ListHeaderComponent={crmListHeader}
            ListEmptyComponent={
              isLoading
                ? <ActivityIndicator size="large" color={teal} style={{ marginTop: 48 }} />
                : (
                  <View style={s.empty}>
                    <View style={s.emptyIcon}>
                      <Ionicons name="people-outline" size={32} color="#94a3b8" />
                    </View>
                    <Text style={s.emptyTitle}>{busqueda || estadoFiltro ? 'Sin resultados' : 'Sin leads aún'}</Text>
                    {!busqueda && !estadoFiltro && (
                      <Text style={s.emptySub}>Agrega tu primer lead con el botón "Nuevo lead"</Text>
                    )}
                  </View>
                )
            }
          />
        )}
      </View>

      {/* ── Enviar al chatbot ── */}
      <Modal visible={!!clienteChatbot} transparent animationType="fade" onRequestClose={cerrarModalChatbot}>
        <TouchableOpacity style={s.modalBg} activeOpacity={1} onPress={cerrarModalChatbot}>
          <TouchableOpacity activeOpacity={1} style={[s.chatbotModalBox, { backgroundColor: c.card }]} onPress={e => e.stopPropagation()}>
            <Ionicons name="chatbubbles-outline" size={28} color="#7c3aed" style={{ marginBottom: 8 }} />
            <Text style={[s.chatbotModalTitle, { color: c.text }]}>Enviar al chatbot</Text>
            <Text style={[s.chatbotModalSub, { color: c.textMute }]}>
              {clienteChatbot?.nombre}
            </Text>

            {clienteChatbot?.tipo_operacion?.toLowerCase() !== 'venta' ? (
              <Text style={[s.chatbotModalInfo, { color: c.textMute }]}>
                Solo se pueden enviar al chatbot clientes cuya operación sea de
                venta. Este cliente está marcado como{' '}
                {clienteChatbot?.tipo_operacion || 'sin operación'}.
              </Text>
            ) : (
              <>
                <Text style={[s.chatbotModalInfo, { color: c.textMute, marginBottom: 8, textAlign: 'left' }]}>
                  Solo clientes de venta con presupuesto mayor a $1,800,000.
                  Confirma o corrige los datos antes de enviar.
                </Text>

                <Text style={[s.chatbotFieldLabel, { color: c.textMute }]}>Teléfono</Text>
                <TextInput
                  style={[s.chatbotInput, { color: c.text, borderColor: c.border }]}
                  value={chatbotTelefono}
                  onChangeText={setChatbotTelefono}
                  placeholder="10 dígitos"
                  placeholderTextColor={c.textMute}
                  keyboardType="phone-pad"
                />

                <Text style={[s.chatbotFieldLabel, { color: c.textMute }]}>Presupuesto (MXN)</Text>
                <TextInput
                  style={[s.chatbotInput, { color: c.text, borderColor: c.border }]}
                  value={chatbotPresupuesto ? Number(chatbotPresupuesto).toLocaleString('es-MX') : ''}
                  onChangeText={(t) => setChatbotPresupuesto(t.replace(/\D/g, ''))}
                  placeholder="Ej. 2500000"
                  placeholderTextColor={c.textMute}
                  keyboardType="number-pad"
                />

                {chatbotError && (
                  <Text style={s.chatbotErrorTxt}>{chatbotError}</Text>
                )}

                <TouchableOpacity
                  style={[s.chatbotModalEnviar, chatbotEnviando && { opacity: 0.6 }]}
                  onPress={enviarClienteAChatbot}
                  disabled={chatbotEnviando}
                >
                  {chatbotEnviando
                    ? <ActivityIndicator color="#fff" size="small" />
                    : <Text style={s.chatbotModalCerrarTxt}>Enviar al chatbot</Text>}
                </TouchableOpacity>
              </>
            )}

            <TouchableOpacity style={s.chatbotModalCerrar} onPress={cerrarModalChatbot} disabled={chatbotEnviando}>
              <Text style={s.chatbotModalCerrarTxt}>Cerrar</Text>
            </TouchableOpacity>
          </TouchableOpacity>
        </TouchableOpacity>
      </Modal>

      {/* ── Sort bottom sheet ── */}
      <Modal visible={showSort} transparent animationType="slide" onRequestClose={() => setShowSort(false)}>
        <TouchableOpacity style={s.modalBg} activeOpacity={1} onPress={() => setShowSort(false)}>
          <View style={[s.sortSheet, { backgroundColor: c.card }]}>
            <View style={[s.sortHandle, { backgroundColor: c.border }]} />
            <Text style={[s.sortTitle, { color: c.text }]}>Ordenar leads</Text>
            {(['reciente', 'nombre', 'contacto'] as SortBy[]).map(opt => (
              <TouchableOpacity
                key={opt}
                style={[s.sortOpt, { borderBottomColor: c.border }]}
                onPress={() => { setSortBy(opt); setShowSort(false) }}
              >
                <View style={s.sortOptLeft}>
                  <Ionicons
                    name={opt === 'reciente' ? 'time-outline' : opt === 'nombre' ? 'text-outline' : 'calendar-outline'}
                    size={16}
                    color={sortBy === opt ? teal : c.textMute}
                  />
                  <Text style={[s.sortOptTxt, { color: c.textSub }, sortBy === opt && { color: '#1a9aaa', fontWeight: '700' }]}>
                    {SORT_LABELS[opt]}
                  </Text>
                </View>
                {sortBy === opt && <Ionicons name="checkmark-circle" size={18} color={teal} />}
              </TouchableOpacity>
            ))}
          </View>
        </TouchableOpacity>
      </Modal>

      {/* ── Column filter modal ── */}
      <Modal visible={excelFilterModal !== null} transparent animationType="slide" onRequestClose={() => setExcelFilterModal(null)}>
        <TouchableOpacity style={s.modalBg} activeOpacity={1} onPress={() => setExcelFilterModal(null)}>
          <View style={[s.sortSheet, { backgroundColor: c.card }]}>
            <View style={[s.sortHandle, { backgroundColor: c.border }]} />
            <Text style={[s.sortTitle, { color: c.text }]}>{excelFilterModal?.label ?? ''}</Text>
            {excelFilterModal?.tipo === 'rango' ? (
              <View style={{ paddingHorizontal: 4, paddingTop: 4 }}>
                <Text style={{ color: c.textSub, fontSize: 12, marginBottom: 8 }}>Filtra por monto aproximado (ej. 1.5M, 2000000, 8000).</Text>
                <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center', marginBottom: 14 }}>
                  <TextInput style={[s.presInput, { color: c.text, borderColor: c.border }]} value={presMin} onChangeText={setPresMin} placeholder="Mínimo" placeholderTextColor={c.textMute} />
                  <Text style={{ color: c.textMute }}>—</Text>
                  <TextInput style={[s.presInput, { color: c.text, borderColor: c.border }]} value={presMax} onChangeText={setPresMax} placeholder="Máximo" placeholderTextColor={c.textMute} />
                </View>
                <View style={{ flexDirection: 'row', gap: 10 }}>
                  <TouchableOpacity style={[s.presBtn, { borderColor: c.border }]} onPress={() => { setPresMin(''); setPresMax('') }}>
                    <Text style={{ color: c.textSub, fontWeight: '700' }}>Limpiar</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={[s.presBtn, { backgroundColor: '#1a6470' }]} onPress={() => setExcelFilterModal(null)}>
                    <Text style={{ color: '#fff', fontWeight: '800' }}>Aplicar</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : excelFilterModal?.options?.map(opt => {
              const active = getColFilterValue(excelFilterModal!.col) === opt.value
              return (
                <TouchableOpacity
                  key={String(opt.value)}
                  style={[s.sortOpt, { borderBottomColor: c.border }]}
                  onPress={() => applyColFilter(excelFilterModal!.col, opt.value)}
                >
                  <View style={s.sortOptLeft}>
                    {opt.color && <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: opt.color }} />}
                    <Text style={[s.sortOptTxt, { color: c.textSub }, active && { color: '#1a9aaa', fontWeight: '700' }]}>{opt.label}</Text>
                  </View>
                  {active && <Ionicons name="checkmark-circle" size={18} color={teal} />}
                </TouchableOpacity>
              )
            })}
          </View>
        </TouchableOpacity>
      </Modal>

      {/* ── Selector inline para celdas de estado/operación/interés ── */}
      <Modal visible={cellPicker !== null} transparent animationType="slide" onRequestClose={() => setCellPicker(null)}>
        <TouchableOpacity style={s.modalBg} activeOpacity={1} onPress={() => setCellPicker(null)}>
          <View style={[s.sortSheet, { backgroundColor: c.card }]}>
            <View style={[s.sortHandle, { backgroundColor: c.border }]} />
            <Text style={[s.sortTitle, { color: c.text }]}>{cellPicker?.label ?? ''}</Text>
            <ScrollView style={{ maxHeight: 380 }}>
              {cellPicker?.options.map(opt => {
                const cl = clientes.find(x => x.id === cellPicker.id)
                const actualVal = cl
                  ? (cellPicker.col === 'estado'       ? cl.estado
                    : cellPicker.col === 'operacion'   ? cl.tipo_operacion
                    : cellPicker.col === 'tipo_credito' ? cl.tipo_credito
                    : cl.nivel_interes)
                  : null
                const active = actualVal === opt.value
                return (
                  <TouchableOpacity
                    key={String(opt.value)}
                    style={[s.sortOpt, { borderBottomColor: c.border }]}
                    onPress={() => {
                      const p = cellPicker
                      setCellPicker(null)
                      if (p.col === 'estado' && opt.value === 'compro' && userRole !== 'admin') {
                        const msg = '¿El cliente ya apartó? Esta acción notificará al administrador para que verifique y apruebe el apartado.'
                        const confirmar = Platform.OS === 'web'
                          ? window.confirm(msg)
                          : undefined
                        if (Platform.OS === 'web') {
                          if (confirmar) guardarCelda(p.id, p.col, opt.value)
                        } else {
                          Alert.alert('Confirmar apartado', msg, [
                            { text: 'Cancelar', style: 'cancel' },
                            { text: 'Sí, enviar', onPress: () => guardarCelda(p.id, p.col, opt.value) },
                          ])
                        }
                      } else if (p.col === 'estado' && opt.value === 'descartado') {
                        setDescarteModal({ id: p.id })
                      } else {
                        guardarCelda(p.id, p.col, opt.value)
                      }
                    }}
                    disabled={savingCell}
                  >
                    <View style={s.sortOptLeft}>
                      {opt.color && <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: opt.color }} />}
                      <Text style={[s.sortOptTxt, { color: c.textSub }, active && { color: '#1a9aaa', fontWeight: '700' }]}>{opt.label}</Text>
                    </View>
                    {active && <Ionicons name="checkmark-circle" size={18} color={teal} />}
                  </TouchableOpacity>
                )
              })}
            </ScrollView>
          </View>
        </TouchableOpacity>
      </Modal>

      {/* ── Modal: Próximo contacto (Día/Mes/Año/Hora/Min) ── */}
      <Modal visible={fechaModal !== null} transparent animationType="fade" onRequestClose={() => setFechaModal(null)}>
        <View style={s.dpOverlay}>
          <View style={[s.dpModal, { backgroundColor: c.card }]}>
            <Text style={[s.dpTitle, { color: c.text }]}>Próximo contacto</Text>
            <Text style={[s.dpSecLabel, { color: c.textMute }]}>Fecha</Text>
            <View style={{ marginBottom: 14 }}>
              <MiniCalendario value={fechaTemp} min={new Date()} onSelect={setFechaTemp} c={c} />
            </View>
            <Text style={[s.dpSecLabel, { color: c.textMute }]}>Hora</Text>
            <View style={s.dpRow}>
              <FechaSpin label="Hora" value={String(fechaTemp.getHours()).padStart(2, '0')} onUp={() => ajustarFechaTemp('hour', 1)} onDown={() => ajustarFechaTemp('hour', -1)} c={c} />
              <FechaSpin label="Min" value={String(fechaTemp.getMinutes()).padStart(2, '0')} onUp={() => ajustarFechaTemp('minute', 5)} onDown={() => ajustarFechaTemp('minute', -5)} c={c} />
            </View>
            <View style={s.dpActions}>
              <TouchableOpacity style={s.dpBtnQuitar} onPress={quitarFechaModal}>
                <Text style={s.dpBtnQuitarText}>Quitar fecha</Text>
              </TouchableOpacity>
              <View style={{ flex: 1 }} />
              <TouchableOpacity style={s.dpBtnCancel} onPress={() => setFechaModal(null)}>
                <Text style={[s.dpBtnCancelText, { color: c.textSub }]}>Cancelar</Text>
              </TouchableOpacity>
              <TouchableOpacity style={s.dpBtnConfirm} onPress={guardarFechaModal}>
                <Text style={s.dpBtnConfirmText}>Guardar</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ── Popup: editar un campo de texto ── */}
      <Modal visible={textoModal !== null} transparent animationType="fade" onRequestClose={() => setTextoModal(null)}>
        <View style={s.dpOverlay}>
          <View style={[s.dpModal, { backgroundColor: c.card }]}>
            <Text style={[s.dpTitle, { color: c.text }]}>
              {textoModal?.col === 'nombre' ? 'Nombre'
                : textoModal?.col === 'telefono' ? 'Teléfono'
                : textoModal?.col === 'presupuesto' ? 'Presupuesto'
                : 'Nota'}
            </Text>
            {textoModal?.col !== 'nombre' && (
              <Text style={[s.dpSecLabel, { color: c.textMute }]} numberOfLines={1}>{textoModal?.nombre}</Text>
            )}
            <TextInput
              autoFocus
              value={editValue}
              onChangeText={setEditValue}
              multiline={textoModal?.col === 'notas'}
              numberOfLines={textoModal?.col === 'notas' ? 7 : 1}
              keyboardType={textoModal?.col === 'telefono' ? 'phone-pad' : 'default'}
              placeholder={textoModal?.col === 'notas' ? 'De qué habló, qué busca, qué quedó pendiente…' : ''}
              placeholderTextColor={c.textMute}
              onSubmitEditing={textoModal?.col !== 'notas' ? guardarTexto : undefined}
              style={[
                s.textoModalInput,
                { color: c.text, backgroundColor: c.bg, borderColor: c.border },
                textoModal?.col === 'notas' && { minHeight: 150, textAlignVertical: 'top' },
              ]}
            />
            <View style={s.dpActions}>
              <View style={{ flex: 1 }} />
              <TouchableOpacity style={s.dpBtnCancel} onPress={() => setTextoModal(null)}>
                <Text style={[s.dpBtnCancelText, { color: c.textSub }]}>Cancelar</Text>
              </TouchableOpacity>
              <TouchableOpacity style={s.dpBtnConfirm} onPress={guardarTexto}>
                <Text style={s.dpBtnConfirmText}>Guardar</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ── Modal: razón de descarte ── */}
      <Modal visible={descarteModal !== null} transparent animationType="slide" onRequestClose={() => setDescarteModal(null)}>
        <TouchableOpacity style={s.modalBg} activeOpacity={1} onPress={() => setDescarteModal(null)}>
          <TouchableOpacity activeOpacity={1} style={[s.sortSheet, { backgroundColor: c.card }]} onPress={e => e.stopPropagation()}>
            <View style={[s.sortHandle, { backgroundColor: c.border }]} />
            <Text style={[s.sortTitle, { color: c.text }]}>¿Por qué se descarta este lead?</Text>
            <Text style={{ fontSize: 12, color: c.textSub, marginBottom: 14 }}>Opcional — ayuda a entender qué mejorar</Text>
            <ScrollView style={{ maxHeight: 360 }}>
              {RAZONES_DESCARTE.map(r => (
                <TouchableOpacity
                  key={r.value}
                  style={[s.sortOpt, { borderBottomColor: c.border }]}
                  onPress={async () => {
                    const dm = descarteModal!
                    setDescarteModal(null)
                    await guardarCelda(dm.id, 'estado', 'descartado')
                    supabase.from('clientes').update({ razon_descarte: r.value }).eq('id', dm.id).then()
                  }}
                >
                  <Text style={[s.sortOptTxt, { color: c.textSub }]}>{r.label}</Text>
                </TouchableOpacity>
              ))}
              <TouchableOpacity
                style={[s.sortOpt, { borderBottomColor: 'transparent' }]}
                onPress={() => {
                  const dm = descarteModal!
                  setDescarteModal(null)
                  guardarCelda(dm.id, 'estado', 'descartado')
                }}
              >
                <Text style={{ fontSize: 13, color: c.textMute, paddingVertical: 4 }}>Saltar — no especificar</Text>
              </TouchableOpacity>
            </ScrollView>
          </TouchableOpacity>
        </TouchableOpacity>
      </Modal>

      {/* ── Selector de Zonas de interés (multi-selección + "Otra") ── */}
      <Modal visible={zonaPicker !== null} transparent animationType="slide" onRequestClose={() => setZonaPicker(null)}>
        <View style={s.modalBg}>
          <View style={[s.sortSheet, { backgroundColor: c.card }]}>
            <View style={[s.sortHandle, { backgroundColor: c.border }]} />
            <Text style={[s.sortTitle, { color: c.text }]}>Zonas de interés</Text>
            <ScrollView style={{ maxHeight: 420 }} keyboardShouldPersistTaps="handled">
              {zonaPicker && (
                <ZonasInteresField
                  value={zonaPicker.draft}
                  onChange={(next) => setZonaPicker(zp => zp ? { ...zp, draft: next } : zp)}
                />
              )}
            </ScrollView>
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 16 }}>
              <TouchableOpacity
                style={[s.zonaBtn, { borderColor: c.border }]}
                onPress={() => setZonaPicker(null)}
                disabled={savingCell}
              >
                <Text style={[s.zonaBtnTxt, { color: c.textSub }]}>Cancelar</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[s.zonaBtn, { backgroundColor: primaryColor, borderColor: primaryColor }]}
                onPress={() => {
                  if (!zonaPicker) return
                  const p = zonaPicker
                  setZonaPicker(null)
                  guardarCelda(p.id, 'zona', p.draft.trim() || null)
                }}
                disabled={savingCell}
              >
                <Text style={[s.zonaBtnTxt, { color: '#fff' }]}>Guardar</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <ImportCSVModal
        visible={importModal}
        csvHeaders={csvHeaders}
        csvData={csvData}
        onClose={() => setImportModal(false)}
        onConfirm={handleImportConfirm}
      />

      {/* ── Modal: clientes duplicados ── */}
      <Modal visible={showDuplicadosModal} transparent animationType="slide" onRequestClose={() => setShowDuplicadosModal(false)}>
        <View style={s.dupModalBg}>
          <View style={[s.dupModalSheet, { backgroundColor: c.bg }]}>
            {/* Header */}
            <View style={[s.dupModalHeader, { borderBottomColor: c.border }]}>
              <View style={{ flex: 1 }}>
                <Text style={[s.dupModalTitulo, { color: c.text }]}>🔁 Clientes duplicados</Text>
                <Text style={[s.dupModalSub, { color: c.textMute }]}>
                  {gruposDuplicados.length} grupo{gruposDuplicados.length !== 1 ? 's' : ''} con número repetido
                </Text>
              </View>
              <TouchableOpacity onPress={() => setShowDuplicadosModal(false)} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
                <Ionicons name="close" size={24} color={c.textMute} />
              </TouchableOpacity>
            </View>

            {gruposDuplicados.length === 0 ? (
              <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 }}>
                <Text style={{ fontSize: 40 }}>✅</Text>
                <Text style={{ fontSize: 16, fontWeight: '700', color: c.text }}>¡Sin duplicados!</Text>
                <TouchableOpacity style={s.dupBtnCerrar} onPress={() => setShowDuplicadosModal(false)}>
                  <Text style={{ color: '#fff', fontWeight: '700' }}>Cerrar</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <ScrollView contentContainerStyle={{ padding: 14, gap: 14, paddingBottom: 40 }}>
                {gruposDuplicados.map((grupo, gi) => (
                  <View key={gi} style={[s.dupGrupo, { backgroundColor: c.card, borderColor: c.border }]}>
                    <Text style={[s.dupGrupoTel, { color: c.textMute }]}>📱 {grupo[0].telefono}</Text>
                    {grupo.map((cl, idx) => (
                      <View key={cl.id} style={[s.dupClienteRow, { borderTopColor: c.border }]}>
                        <View style={{ flex: 1 }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                            <Text style={[s.dupClienteNombre, { color: c.text }]} numberOfLines={1}>{cl.nombre}</Text>
                            {idx === 0 && (
                              <View style={s.dupBadgeReciente}>
                                <Text style={s.dupBadgeRecienteTxt}>Más reciente</Text>
                              </View>
                            )}
                          </View>
                          <Text style={[s.dupClienteInfo, { color: c.textMute }]}>
                            {ESTADOS[cl.estado]?.label ?? cl.estado} · {new Date(cl.created_at).toLocaleDateString('es-MX', { day: '2-digit', month: 'short', year: 'numeric' })}
                          </Text>
                        </View>
                        <TouchableOpacity
                          style={s.dupBtnElim}
                          onPress={() => {
                            const confirmar = Platform.OS === 'web'
                              ? window.confirm(`¿Eliminar a "${cl.nombre}"? Esta acción no se puede deshacer.`)
                              : undefined
                            if (Platform.OS === 'web') {
                              if (confirmar) eliminarDuplicado(cl)
                            } else {
                              Alert.alert('Eliminar duplicado', `¿Eliminar a "${cl.nombre}"?`, [
                                { text: 'Cancelar', style: 'cancel' },
                                { text: 'Eliminar', style: 'destructive', onPress: () => eliminarDuplicado(cl) },
                              ])
                            }
                          }}
                        >
                          <Ionicons name="trash-outline" size={13} color="#fff" />
                          <Text style={s.dupBtnElimTxt}>Eliminar</Text>
                        </TouchableOpacity>
                      </View>
                    ))}
                  </View>
                ))}
              </ScrollView>
            )}
          </View>
        </View>
      </Modal>

      {/* Mover esta ficha a la cartera de propietarios. */}
      {aPropietario ? (
        <PropietarioForm
          titulo="Mover a la cartera de propietarios"
          inicial={{ nombre: aPropietario.nombre ?? '', telefono: aPropietario.telefono ?? '' }}
          /* El nombre y el teléfono ya están en la ficha: si hay que
             corregirlos, se hace editando al cliente. */
          bloquearPersona
          onCerrar={() => setAPropietario(null)}
          onGuardar={(datos) => moverAPropietarios(aPropietario, datos)}
        />
      ) : null}
    </>
  )
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f1f5f9' },

  // Banner duplicados
  dupBanner: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: '#fffbeb', borderLeftWidth: 4, borderLeftColor: '#f59e0b',
    marginHorizontal: 12, marginTop: 8, borderRadius: 10,
    paddingHorizontal: 12, paddingVertical: 10,
  },
  dupBannerTitulo: { fontSize: 13, fontWeight: '700', color: '#92400e' },
  dupBannerSub:    { fontSize: 11, color: '#b45309', marginTop: 1 },
  dupBannerCta:    { fontSize: 12, fontWeight: '700', color: '#d97706', marginRight: 4 },

  // Modal duplicados
  dupModalBg:     { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' },
  dupModalSheet:  { borderTopLeftRadius: 20, borderTopRightRadius: 20, height: '85%' },
  dupModalHeader: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingHorizontal: 18, paddingVertical: 14,
    borderBottomWidth: 1,
  },
  dupModalTitulo: { fontSize: 16, fontWeight: '800' },
  dupModalSub:    { fontSize: 12, marginTop: 2 },

  // Grupos
  dupGrupo:       { borderRadius: 12, borderWidth: 1, overflow: 'hidden' },
  dupGrupoTel:    { fontSize: 12, fontWeight: '600', paddingHorizontal: 14, paddingVertical: 8 },
  dupClienteRow:  {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    paddingHorizontal: 14, paddingVertical: 10, borderTopWidth: 1,
  },
  dupClienteNombre: { fontSize: 13, fontWeight: '700' },
  dupClienteInfo:   { fontSize: 11, marginTop: 2 },
  dupBadgeReciente: { backgroundColor: '#d1fae5', borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 },
  dupBadgeRecienteTxt: { fontSize: 9, fontWeight: '800', color: '#065f46' },
  dupBtnElim:     {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    backgroundColor: '#ef4444', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 7,
  },
  dupBtnElimTxt:  { fontSize: 11, fontWeight: '700', color: '#fff' },
  dupBtnCerrar:   { backgroundColor: '#1a6470', borderRadius: 10, paddingHorizontal: 24, paddingVertical: 10 },
  dpOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', alignItems: 'center' },
  dpModal: {
    borderRadius: 20, padding: 24, width: '88%', maxWidth: 360,
    shadowColor: '#000', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.15, shadowRadius: 12, elevation: 8,
  },
  dpTitle: { fontSize: 16, fontWeight: '700', marginBottom: 16, textAlign: 'center' },
  dpSecLabel: { fontSize: 11, fontWeight: '700', letterSpacing: 0.5, marginBottom: 8 },
  dpRow: { flexDirection: 'row', justifyContent: 'center', gap: 16, marginBottom: 16 },
  dpActions: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 },
  dpBtnQuitar: { paddingHorizontal: 10, paddingVertical: 9 },
  dpBtnQuitarText: { color: '#c0392b', fontWeight: '600', fontSize: 13 },
  dpBtnCancel: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 8, backgroundColor: '#f0f0f0' },
  dpBtnCancelText: { fontWeight: '600', fontSize: 13 },
  dpBtnConfirm: { paddingHorizontal: 16, paddingVertical: 9, borderRadius: 8, backgroundColor: '#1a6470' },
  dpBtnConfirmText: { color: '#fff', fontWeight: '700', fontSize: 13 },
  savedToast: {
    position: 'absolute', bottom: 28, alignSelf: 'center', zIndex: 999,
    paddingHorizontal: 18, paddingVertical: 10, borderRadius: 24,
    shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 8,
    maxWidth: '90%',
  },
  savedToastOk: { backgroundColor: '#1a6470' },
  savedToastPend: { backgroundColor: '#b9770a' },
  savedToastTxt: { color: '#fff', fontWeight: '700', fontSize: 13, textAlign: 'center' },
  saveFab: {
    position: 'absolute', bottom: 24, right: 20, zIndex: 1000,
    flexDirection: 'row', alignItems: 'center', gap: 7,
    backgroundColor: '#e67e22', borderRadius: 26,
    paddingHorizontal: 18, paddingVertical: 13,
    shadowColor: '#000', shadowOpacity: 0.28, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 9,
    // @ts-ignore — cursor solo aplica en web
    cursor: 'pointer',
  },
  saveFabTxt: { color: '#fff', fontWeight: '800', fontSize: 14 },
  chatsFab: {
    position: 'absolute', right: 20, zIndex: 1000, width: 60, height: 60, borderRadius: 30,
    backgroundColor: '#00a884', alignItems: 'center', justifyContent: 'center',
    shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 10,
    // @ts-ignore — cursor solo aplica en web
    cursor: 'pointer',
  },
  chatsFabBadge: {
    position: 'absolute', top: -4, right: -4, minWidth: 22, height: 22, borderRadius: 11, paddingHorizontal: 5,
    backgroundColor: '#ef4444', alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: '#fff',
  },
  chatsFabBadgeTxt: { color: '#fff', fontWeight: '900', fontSize: 11 },

  addBtn: {
    width: 42, height: 42, backgroundColor: '#1a6470',
    borderRadius: 12, alignItems: 'center', justifyContent: 'center',
  },
  // En celular el botón de alta se gana la palabra: era el único con color en
  // una fila de iconos grises y aun así nadie sabía que ahí se daba de alta.
  // Ocupa el espacio que sobra del renglón, que ya no lo pelea el buscador.
  addBtnMovil: {
    flex: 1, height: 42, backgroundColor: '#1a6470', borderRadius: 12,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: 6, paddingHorizontal: 12,
  },
  addBtnMovilTxt: { color: '#fff', fontSize: 14, fontWeight: '800' },

  // ── KPI strip ───────────────────────────────────────────────────
  // (kpiStrip y sus hijos se retiraron con la tira de KPIs)

  topInfoRow: {
    flexDirection: 'row', alignItems: 'stretch', gap: 8,
    marginHorizontal: 12, marginTop: 10, marginBottom: 2,
  },
  vencidosPill: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    borderRadius: 12, borderWidth: 1.5, borderColor: '#e2e8f0',
    paddingVertical: 6, paddingHorizontal: 12, backgroundColor: '#f8fafc',
  },
  vencidosPillActivo: { borderColor: '#fca5a5', backgroundColor: '#fff5f5' },
  // #94a3b8 daba 2.45:1 sobre el #f8fafc de la pildora. Medido, no a ojo.
  vencidosPillNum: { fontSize: 19, fontWeight: '900', color: '#607490' },
  vencidosPillLbl: { fontSize: 11, fontWeight: '700', color: '#607490' },
  presuPill: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    borderRadius: 12, borderWidth: 1, borderColor: '#e2e8f0',
    paddingVertical: 8, paddingHorizontal: 12, backgroundColor: '#f0fdf4',
  },
  presuPillIco: { fontSize: 16 },
  presuPillNum: { fontSize: 15, fontWeight: '800', color: '#1a6470' },
  presuPillLbl: { fontSize: 10, color: '#6b7280', fontWeight: '600' },
  presuBanner: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    marginHorizontal: 12, marginTop: 10, borderRadius: 14,
    paddingHorizontal: 16, paddingVertical: 12,
    backgroundColor: '#1a6470',
  },
  presuBannerLbl: { color: 'rgba(255,255,255,0.85)', fontSize: 12, fontWeight: '700' },
  presuBannerNum: { color: '#fff', fontSize: 24, fontWeight: '900', marginTop: 1 },
  presuBannerSub: { color: 'rgba(255,255,255,0.9)', fontSize: 12.5, fontWeight: '700', textAlign: 'right', maxWidth: 90 },

  // ── Funnel ──────────────────────────────────────────────────────
  funnelWrap: { backgroundColor: '#fff', paddingHorizontal: 16, paddingBottom: 8 },
  funnelBar: {
    height: 12, flexDirection: 'row', gap: 2, borderRadius: 6, overflow: 'hidden',
    backgroundColor: '#e2e8f0',
  },
  funnelSeg: { height: '100%' },
  // Un solo renglón que se desliza: con 9 etapas, envolver costaba dos y tres
  // renglones de alto y empujaba a los clientes fuera de la pantalla.
  funnelLegend: {
    flexDirection: 'row', alignItems: 'center', gap: 14, marginTop: 9, paddingRight: 14,
  },
  legendItem:   { flexDirection: 'row', alignItems: 'center', gap: 5, paddingVertical: 2 },
  legendDot:    { width: 10, height: 10, borderRadius: 5 },
  legendTxt:    { fontSize: 12.5, color: '#64748b', fontWeight: '600' },
  funnelEmpty:  { fontSize: 11, color: '#94a3b8', marginTop: 6, fontStyle: 'italic' },

  // ── Stage chips ─────────────────────────────────────────────────
  stagePipe:        { flexGrow: 0, backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: '#e2e8f0' },
  stagePipeContent: { paddingHorizontal: 12, paddingVertical: 10, gap: 6, flexDirection: 'row' },
  stageChip: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    paddingHorizontal: 11, paddingVertical: 6,
    borderRadius: 20, borderWidth: 1, borderColor: '#e2e8f0', backgroundColor: '#f8fafc',
  },
  stageChipAll: { backgroundColor: '#1a6470', borderColor: '#1a6470' },
  stageDot:     { width: 6, height: 6, borderRadius: 3 },
  stageChipTxt: { fontSize: 12, color: '#64748b', fontWeight: '500' },
  stageCnt:     { fontSize: 11, color: '#94a3b8', fontWeight: '700' },

  // ── Botón chats ─────────────────────────────────────────────────
  btnCampana: {
    marginHorizontal: 12, marginTop: 7,
    backgroundColor: '#188741', borderRadius: 10,   // #25D366 dejaba el texto blanco en 1.98:1
    paddingVertical: 8, alignItems: 'center',
    flexShrink: 0,
  },
  btnCampanaTxt: { fontSize: 14, fontWeight: '700', color: '#fff' },
  badgeCampania: { backgroundColor: 'rgba(255,255,255,0.9)', minWidth: 22, height: 20, borderRadius: 10, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center' },
  badgeCampaniaTxt: { fontSize: 12, fontWeight: '800', color: '#7c3aed' },
  roBanner: { backgroundColor: '#1a6470', paddingVertical: 9, paddingHorizontal: 14, marginHorizontal: 12, marginTop: 8, borderRadius: 10, alignItems: 'center' },
  roBannerTxt: { color: '#fff', fontWeight: '800', fontSize: 13 },
  todosBanner: { backgroundColor: '#5E35B1', paddingVertical: 9, paddingHorizontal: 14, marginHorizontal: 12, marginTop: 8, borderRadius: 10, alignItems: 'center' },
  todosBannerTxt: { color: '#fff', fontWeight: '800', fontSize: 13 },
  accesosRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingTop: 8 },
  acceso: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    borderRadius: 10, paddingHorizontal: 13, paddingVertical: 8,
  },
  accesoTxt: { color: '#fff', fontSize: 13, fontWeight: '800' },
  accesoBadge: {
    backgroundColor: '#fff', minWidth: 20, height: 20, borderRadius: 10,
    paddingHorizontal: 5, alignItems: 'center', justifyContent: 'center',
  },
  accesoBadgeTxt: { fontSize: 11.5, fontWeight: '900', color: '#7c3aed' },

  btnLeadsCamp: {
    marginHorizontal: 12, marginTop: 8, backgroundColor: '#7c3aed', borderRadius: 14,
    paddingVertical: 10, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center',
    ...Platform.select({ web: { boxShadow: '0 4px 14px rgba(124,58,237,0.35)' } as any, default: { elevation: 4 } }),
  },
  btnLeadsCampTit: { color: '#fff', fontSize: 15, fontWeight: '900' },
  btnLeadsCampSub: { color: 'rgba(255,255,255,0.85)', fontSize: 12.5, fontWeight: '600', marginTop: 1 },
  badgeCampaniaBig: { backgroundColor: '#fff', minWidth: 26, height: 26, borderRadius: 13, paddingHorizontal: 7, alignItems: 'center', justifyContent: 'center' },
  badgeCampaniaBigTxt: { fontSize: 15, fontWeight: '900', color: '#7c3aed' },
  // (opCliente/opDias*/opMas se retiraron con las filas de clientes del aviso)

  // ── Search ──────────────────────────────────────────────────────
  searchRow: {
    flexDirection: 'row', gap: 8, paddingHorizontal: 12, paddingTop: 10, paddingBottom: 6,
    alignItems: 'center',
  },
  searchWrap: {
    flex: 1, flexDirection: 'row', alignItems: 'center',
    backgroundColor: '#fff', borderRadius: 12,
    borderWidth: 1, borderColor: '#e2e8f0', paddingHorizontal: 12, height: 42,
  },
  searchInput: { flex: 1, fontSize: 14, color: '#1e293b' },
  sortBtn: {
    width: 42, height: 42, backgroundColor: '#fff',
    borderRadius: 12, borderWidth: 1, borderColor: '#e2e8f0',
    alignItems: 'center', justifyContent: 'center',
  },
  sortDot: {
    position: 'absolute', top: 8, right: 8,
    width: 7, height: 7, borderRadius: 4, backgroundColor: '#ef4444',
  },

  // ── Operation tabs ──────────────────────────────────────────────
  opRow: {
    flexDirection: 'row', backgroundColor: '#fff',
    borderBottomWidth: 1, borderBottomColor: '#e2e8f0',
  },
  opTab: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    paddingVertical: 10, borderBottomWidth: 2, borderBottomColor: 'transparent',
  },
  // La de celular NO lleva flex: mide lo que mide su texto y el carrusel se
  // encarga del resto. Así "🔍 Captación" nunca se encima con la de al lado.
  opTabMovil: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingVertical: 10, paddingHorizontal: 14,
    borderBottomWidth: 2, borderBottomColor: 'transparent',
  },
  opRowMovilContenido: { paddingHorizontal: 4, alignItems: 'center' },
  // Renglón propio para las herramientas, debajo del buscador.
  toolRow: {
    flexDirection: 'row', gap: 8, paddingHorizontal: 12, paddingBottom: 8,
    alignItems: 'center',
  },
  opTabActivo:   { borderBottomColor: '#1a6470' },
  opTabTxt:      { fontSize: 13, fontWeight: '600', color: '#94a3b8' },
  opTabTxtActivo:{ color: '#1a6470' },
  opTabBadge:    { backgroundColor: '#f1f5f9', borderRadius: 10, paddingHorizontal: 6, paddingVertical: 1, minWidth: 20, alignItems: 'center' },
  opTabBadgeActivo: { backgroundColor: '#e0f4f5' },
  opTabBadgeTxt: { fontSize: 11, fontWeight: '700', color: '#94a3b8' },

  // ── Sort active bar ─────────────────────────────────────────────
  sortActiveBar: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingHorizontal: 14, paddingVertical: 6,
    backgroundColor: '#e0f4f5',
  },
  sortActiveTxt: { flex: 1, fontSize: 12, color: '#1a6470', fontWeight: '600' },

  // ── Empty ────────────────────────────────────────────────────────
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, padding: 40 },
  emptyIcon: {
    width: 72, height: 72, borderRadius: 36,
    backgroundColor: '#f1f5f9', alignItems: 'center', justifyContent: 'center', marginBottom: 4,
  },
  emptyTitle: { fontSize: 16, fontWeight: '700', color: '#334155' },
  emptySub:   { fontSize: 13, color: '#94a3b8', textAlign: 'center', lineHeight: 20 },

  // ── Card ────────────────────────────────────────────────────────
  card: {
    backgroundColor: '#fff', borderRadius: 14,
    marginBottom: 10, flexDirection: 'row', overflow: 'hidden',
    shadowColor: '#0f172a', shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.07, shadowRadius: 8, elevation: 2,
  },
  cardBar:  { width: 4 },
  // La nota dentro de la tarjeta: un bloque citado, para que se distinga de
  // los datos duros del cliente y se lea como lo que es, algo escrito a mano.
  // El margen de ABAJO no sobra: en esta tarjeta cada bloque se separa del
  // siguiente con su propio marginBottom (metaRow 6, recRow 8). La nota no lo
  // tenia y quedaba pegada a los botones de WhatsApp/Llamar/Editar, como si
  // los estuviera tapando.
  notaCard: {
    marginTop: 8, marginBottom: 10, paddingVertical: 7, paddingHorizontal: 10,
    borderRadius: 8, borderLeftWidth: 3,
  },
  notaCardTxt: { fontSize: 12.5, lineHeight: 18 },
  notaCardMas: { fontSize: 11.5, fontWeight: '800', color: '#1a9aaa', marginTop: 4 },
  textoModalInput: {
    borderWidth: 1.5, borderRadius: 10,
    paddingHorizontal: 12, paddingVertical: 10,
    fontSize: 15, lineHeight: 21, marginTop: 10,
  },
  notaCardFila: { flexDirection: 'row', alignItems: 'flex-start' },
  tagVacio: { borderWidth: 1, borderStyle: 'dashed', backgroundColor: 'transparent' },
  notaCardVacia: {
    marginTop: 8, marginBottom: 10, borderWidth: 1, borderStyle: 'dashed', borderRadius: 8,
    paddingVertical: 7, paddingHorizontal: 10, alignItems: 'center',
  },
  notaCardVaciaTxt: { fontSize: 11.5, fontWeight: '700' },
  cardBody: { flex: 1, padding: 14 },

  cardHead: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, marginBottom: 10 },
  avatar: {
    width: 42, height: 42, borderRadius: 21,
    alignItems: 'center', justifyContent: 'center', flexShrink: 0,
  },
  avatarTxt:    { fontSize: 15, fontWeight: '800' },
  cardHeadInfo: { flex: 1, minWidth: 0 },
  cardNombre:   { fontSize: 15, fontWeight: '700', color: '#0f172a', marginBottom: 3 },
  cardSubRow:   { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  cardEmpresa:  { fontSize: 12, color: '#64748b' },
  fuenteTag:    { backgroundColor: '#f1f5f9', borderRadius: 4, paddingHorizontal: 5, paddingVertical: 1 },
  fuenteTagTxt: { fontSize: 10, color: '#64748b', fontWeight: '600', textTransform: 'capitalize' },

  estadoBadge: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    borderRadius: 8, paddingHorizontal: 7, paddingVertical: 4, flexShrink: 0, maxWidth: 130,
  },
  estadoDot: { width: 5, height: 5, borderRadius: 3 },
  estadoTxt: { fontSize: 11, fontWeight: '700' },

  metaRow:  { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 6, alignItems: 'center' },
  metaTime: { flexDirection: 'row', alignItems: 'center', gap: 4, marginLeft: 'auto' as any },
  metaItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  metaTxt:  { fontSize: 12, color: '#64748b' },

  recRow:  { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6, marginBottom: 8 },
  recVenc: { backgroundColor: '#fef2f2' },
  recHoy:  { backgroundColor: '#fffbeb' },
  recProx: { backgroundColor: '#f0fdfa' },
  recTxt:  { fontSize: 12, flex: 1, fontWeight: '500' },

  actions:      { flexDirection: 'row', gap: 8 },
  actionWa: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5,
    backgroundColor: '#f0fdf4', borderRadius: 10, paddingVertical: 8,
    borderWidth: 1, borderColor: '#bbf7d0',
  },
  actionWaTxt:  { fontSize: 13, fontWeight: '600', color: '#12843c' },   // #16a34a daba 3.15:1 sobre el #f0fdf4 del boton
  actionCall: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5,
    backgroundColor: '#f0f9ff', borderRadius: 10, paddingVertical: 8,
    borderWidth: 1, borderColor: '#bae6fd',
  },
  actionCallTxt: { fontSize: 13, fontWeight: '600', color: '#0369a1' },
  actionEdit: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5,
    backgroundColor: '#fefce8', borderRadius: 10, paddingVertical: 8,
    borderWidth: 1, borderColor: '#fde68a',
  },
  actionEditTxt: { fontSize: 13, fontWeight: '600', color: '#a16207' },
  actionChatbot: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5,
    backgroundColor: '#f5f3ff', borderRadius: 10, paddingVertical: 8,
    borderWidth: 1, borderColor: '#ddd6fe',
  },
  actionChatbotTxt: { fontSize: 13, fontWeight: '600', color: '#7c3aed' },
  actionChatbotDone: { backgroundColor: '#f1f5f9', borderColor: '#cbd5e1' },
  actionChatbotDoneTxt: { color: '#64748b' },

  // ── Modal "Enviar al chatbot" ───────────────────────────────────
  chatbotModalBox: {
    borderTopLeftRadius: 24, borderTopRightRadius: 24,
    padding: 24, alignItems: 'center',
  },
  chatbotModalTitle: { fontSize: 17, fontWeight: '800', marginBottom: 4 },
  chatbotModalSub: { fontSize: 14, fontWeight: '600', marginBottom: 12 },
  chatbotModalInfo: { fontSize: 13, textAlign: 'center', lineHeight: 19, marginBottom: 20 },
  chatbotFieldLabel: { fontSize: 12, fontWeight: '600', alignSelf: 'flex-start', marginBottom: 4 },
  chatbotInput: {
    width: '100%', borderWidth: 1, borderRadius: 8,
    paddingHorizontal: 10, paddingVertical: 8, fontSize: 14, marginBottom: 10,
  },
  chatbotErrorTxt: { color: '#dc2626', fontSize: 12, marginBottom: 8, alignSelf: 'flex-start' },
  chatbotModalEnviar: {
    backgroundColor: '#7c3aed', borderRadius: 10, paddingVertical: 11, paddingHorizontal: 32,
    width: '100%', alignItems: 'center', marginBottom: 8,
  },
  chatbotModalCerrar: {
    backgroundColor: '#94a3b8', borderRadius: 10, paddingVertical: 9, paddingHorizontal: 32,
  },
  chatbotModalCerrarTxt: { color: '#fff', fontWeight: '700', fontSize: 14 },

  // ── Sort bottom sheet ────────────────────────────────────────────
  modalBg: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end' },
  sortSheet: {
    backgroundColor: '#fff', borderTopLeftRadius: 24, borderTopRightRadius: 24,
    padding: 24, paddingBottom: 40,
  },
  sortHandle: {
    width: 40, height: 4, borderRadius: 2, backgroundColor: '#e2e8f0',
    alignSelf: 'center', marginBottom: 20,
  },
  sortTitle:   { fontSize: 17, fontWeight: '800', color: '#0f172a', marginBottom: 16 },
  zonaBtn:     { flex: 1, borderWidth: 1, borderRadius: 12, paddingVertical: 13, alignItems: 'center' },
  zonaBtnTxt:  { fontSize: 15, fontWeight: '700' },
  sortOpt:     {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: '#f1f5f9',
  },
  sortOptLeft: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  sortOptTxt:  { fontSize: 15, color: '#334155', fontWeight: '500' },
  presInput:   { flex: 1, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15 },
  presBtn:     { flex: 1, borderWidth: 1, borderColor: 'transparent', borderRadius: 10, paddingVertical: 12, alignItems: 'center' },

  // ── Vista Tabla Monday.com ───────────────────────────────────────
  excelFaltan: { textAlign: 'center', paddingVertical: 14, fontSize: 12.5, color: '#94a3b8', fontWeight: '600' },
  excelTableWrap: {
    backgroundColor: '#fff',
    borderRadius: 14,
    overflow: 'hidden',
    shadowColor: '#0f172a',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.08,
    shadowRadius: 16,
    elevation: 4,
  },
  excelTable: { flex: 1 },
  excelColFija: {
    borderRightWidth: 2,
    zIndex: 2,
    elevation: 3,
    shadowColor: '#0f172a',
    shadowOffset: { width: 2, height: 0 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
  },
  excelTrHead: {
    flexDirection: 'row',
    backgroundColor: '#1a3547',
    minHeight: 44,
    alignItems: 'stretch',
  },
  excelTh: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRightWidth: 1,
    borderRightColor: 'rgba(255,255,255,0.08)',
  },
  excelThTxt: { color: '#fff', fontSize: 12, fontWeight: '700', letterSpacing: 0.3, flex: 1 },
  excelThFilter: {
    width: 22, height: 22, borderRadius: 6,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.08)',
    marginLeft: 4,
  },
  excelThFilterOn: { backgroundColor: 'rgba(251,191,36,0.2)' },
  excelTr: {
    flexDirection: 'row',
    minHeight: 44,
    alignItems: 'stretch',
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9',
  },
  excelTrAlt: { backgroundColor: '#f8fafc' },
  excelTd: {
    fontSize: 13,
    color: '#334155',
    paddingHorizontal: 12,
    paddingVertical: 10,
    alignSelf: 'center',
  },
  excelTdBold: { fontWeight: '700', color: '#0f172a' },
  excelTdDate: { fontSize: 12, color: '#64748b' },
  excelTdCell: {
    paddingHorizontal: 8,
    paddingVertical: 8,
    justifyContent: 'center',
    alignItems: 'flex-start',
  },
  excelEstadoPill: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4,
    alignSelf: 'flex-start',
  },
  excelOpTag: {
    borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4,
    alignSelf: 'flex-start',
  },
  excelOpVenta: { backgroundColor: '#e0f4f5' },
  excelOpRenta: { backgroundColor: '#f3e8ff' },
  excelOpTxt: { fontSize: 12, fontWeight: '600' },
  excelNull: { fontSize: 13, color: '#cbd5e1', paddingHorizontal: 12, paddingVertical: 10 },
  cellTxtNoPad: { paddingHorizontal: 0, paddingVertical: 0 },
  _cellInputRetirado: {
    width: '100%',
    borderWidth: 1.5,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 4,
    fontSize: 13,
  },
})

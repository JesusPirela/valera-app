import { useState, useCallback, useEffect, useMemo, useRef } from 'react'
import {
  View, Text, StyleSheet, TouchableOpacity, ActivityIndicator, Platform, Linking, Share, TextInput,
  ScrollView,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { router } from 'expo-router'
import { supabase } from '../lib/supabase'
import { getUsuarioActual } from '../lib/sesion'
import { useColors, useTheme } from '../lib/ThemeContext'
import { parsePresupuesto, parseZonas, formatPrecioCorto } from '../lib/match-propiedades'
import { avisar } from '../lib/db'
import { ThumbImage } from './ThumbImage'
import { usePideTelefono } from './PideTelefono'
import { abrirChatWhatsApp } from '../lib/whatsapp'
import { coleccionEnUnToque, crearColeccionCon, pedirSugerencias, terminosDeZona, type Sugerencia } from '../lib/coleccion-rapida'

// Propiedades que le quedan a este cliente, dentro de su propia ficha.
//
// El asesor ya tenía el presupuesto y la zona escritos aquí, y el inventario en
// otra pantalla; cruzarlos era trabajo a mano. Esto lo resuelve en el sitio y
// enlaza con lo que ya existía: de aquí salen directo a la colección del
// cliente, que es como se le mandan.
//
// Se presentan como tarjetas con foto en un carrusel horizontal, al estilo de
// los portales inmobiliarios: la foto es lo que hace que una propiedad se
// reconozca de un vistazo, y en una lista de texto había que abrir cada una
// para saber de qué se trataba.
//
// Los resultados vienen en tres niveles (ver la migración
// 20260927_sugerencias_propiedades_cliente.sql), cada uno en su propia fila con
// su motivo escrito. Si no se avisa, el asesor puede pensar que todo está en la
// zona que pidió el cliente y enseñarle algo que no le sirve.

type Props = {
  clienteId: string
  clienteNombre: string
  clienteTelefono?: string | null
  presupuesto: string | null | undefined
  zonaBusqueda: string | null | undefined
  tipoOperacion: string | null | undefined
  /** Ruta base según quién mira, para abrir la ficha de la propiedad. */
  rutaDetalle?: string
}

const NIVELES: Record<number, { etiqueta: string; sub: string; color: string }> = {
  1: { etiqueta: 'En su zona y en su presupuesto', sub: 'Lo que mejor le queda', color: '#0f9d58' },
  2: { etiqueta: 'En su zona, un poco arriba',     sub: 'Hasta 15% sobre su presupuesto', color: '#e8a33d' },
  3: { etiqueta: 'En su presupuesto, otra zona',   sub: 'Fuera de las zonas que pidió', color: '#5b8def' },
}

const CARD_W = 232
const CARD_GAP = 12

// A quién se le piden opciones cuando el inventario no tiene nada para el
// cliente. Con el 52 delante, que es lo que espera wa.me.
const WA_SOPORTE = '524428679083'

function waNumero(tel: string | null | undefined): string | null {
  if (!tel) return null
  let p = tel.replace(/\D/g, '')
  if (p.startsWith('5252')) p = p.slice(2)
  if (p.startsWith('521') && p.length === 13) p = '52' + p.slice(3)
  if (p.length === 10) p = '52' + p
  return p.length >= 12 ? p : null
}

const precioLargo = (n: number) => `$${Number(n).toLocaleString('es-MX')} MXN`

export default function PropiedadesSugeridas({
  clienteId, clienteNombre, clienteTelefono, presupuesto, zonaBusqueda, tipoOperacion,
  rutaDetalle = '/(prospectador)/detalle-propiedad',
}: Props) {
  const c = useColors()
  const operacion: 'venta' | 'renta' = tipoOperacion === 'renta' ? 'renta' : 'venta'

  const rangoFicha = useMemo(() => parsePresupuesto(presupuesto, operacion), [presupuesto, operacion])
  const zonasFicha = useMemo(() => parseZonas(zonaBusqueda), [zonaBusqueda])

  const [abierto, setAbierto] = useState(false)
  const [cargando, setCargando] = useState(false)
  const [sugerencias, setSugerencias] = useState<Sugerencia[]>([])
  const [error, setError] = useState<string | null>(null)
  const [seleccion, setSeleccion] = useState<Set<string>>(new Set())
  const [creando, setCreando] = useState(false)
  const [armando, setArmando] = useState(false)

  // Filtro ajustable: arranca con lo que dice la ficha del cliente y se puede
  // mover aquí mismo para explorar, sin tener que editar al cliente.
  const [ajustando, setAjustando] = useState(false)
  const [min, setMin] = useState('')
  const [max, setMax] = useState('')
  const [zonasTxt, setZonasTxt] = useState('')
  const tel = usePideTelefono()

  useEffect(() => {
    if (rangoFicha) { setMin(String(rangoFicha.min)); setMax(String(rangoFicha.max)) }
    setZonasTxt(zonasFicha.join(', '))
  }, [rangoFicha, zonasFicha])

  const cargar = useCallback(async () => {
    const nMin = Number(min), nMax = Number(max)
    if (!isFinite(nMin) || !isFinite(nMax) || nMax <= 0) { setError('Falta el presupuesto.'); return }
    setCargando(true); setError(null)
    // Si no se movió la zona, se usa la de la ficha con el mapa de zonas
    // ("zona_sur_(milenio,_mirador)" → sus colonias).
    const zonas = zonasTxt === zonasFicha.join(', ')
      ? terminosDeZona(zonaBusqueda)
      : zonasTxt.split(',').map(z => z.trim()).filter(z => z.length >= 4)
    try {
      setSugerencias(await pedirSugerencias({ clienteId, min: nMin, max: nMax, zonas, operacion }))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo buscar.'); setSugerencias([])
    }
    setCargando(false)
  }, [clienteId, min, max, zonasTxt, zonasFicha, zonaBusqueda, operacion])

  // Solo se consulta al abrir la sección: si no, cada visita a la ficha pagaría
  // una consulta (y la descarga de sus fotos) que casi nadie mira. La lista de
  // dependencias es a propósito solo `abierto`: con las demás se volvería a
  // consultar sola al cambiar el filtro, y ese disparo lo hace el botón.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (abierto && !sugerencias.length && !cargando && !error) cargar() }, [abierto])

  async function descartar(p: Sugerencia) {
    setSugerencias(prev => prev.filter(s => s.id !== p.id))
    setSeleccion(prev => { const s = new Set(prev); s.delete(p.id); return s })
    const { data: { user } } = await getUsuarioActual()
    const { error: err } = await supabase.from('sugerencias_descartadas')
      .upsert({ cliente_id: clienteId, propiedad_id: p.id, descartado_por: user?.id ?? null })
    if (err) { avisar('No se pudo descartar: ' + err.message); cargar() }
  }

  // Cuando el inventario no tiene nada para este cliente, el asesor no se queda
  // con las manos vacías: escribe a la casa y ahí le buscan. El mensaje va con
  // los datos del cliente puestos, para que quien lo reciba no tenga que
  // preguntar qué busca ni con cuánto.
  function pedirOpciones() {
    const partes = [
      'Hola, no encontré opciones en la app para este cliente:',
      '',
      `Cliente: ${clienteNombre}`,
      `Busca: ${operacion === 'renta' ? 'Renta' : 'Venta'}`,
      presupuesto ? `Presupuesto: ${presupuesto}` : null,
      zonaBusqueda ? `Zona: ${zonaBusqueda}` : null,
      '',
      '¿Me pueden ayudar a buscarle opciones?',
    ].filter(v => v !== null)
    abrirChatWhatsApp(`https://wa.me/${WA_SOPORTE}?text=${encodeURIComponent(partes.join('\n'))}`)
  }

  function mandarAlCliente(p: Sugerencia) {
    const link = `https://valeraapp.valerarealestate.com/ficha/${p.codigo}`
    const msg = `${p.titulo ?? 'Propiedad'}\n${precioLargo(p.precio)}\n\n${link}`
    const num = waNumero(clienteTelefono)
    abrirChatWhatsApp(
      num
        ? `https://wa.me/${num}?text=${encodeURIComponent(msg)}`
        : `https://wa.me/?text=${encodeURIComponent(msg)}`,
      // Sin ninguna app de WhatsApp en el telefono, el menu de compartir del
      // sistema sigue siendo una salida: es lo que ya hacia antes.
      () => { Share.share({ message: msg, url: link }).catch(() => {}) },
    )
  }

  // Manda las seleccionadas a una colección nueva del cliente, que es el
  // camino que ya existía para enseñarle varias propiedades de una vez.
  async function armarColeccion() {
    if (!seleccion.size) return
    setCreando(true)
    try {
      const r = await crearColeccionCon({
        clienteId, nombre: clienteNombre, titulo: `Opciones para ${clienteNombre}`, mensaje: null,
        propiedades: [...seleccion],
      })
      if ('error' in r) { avisar('No se pudo crear la colección: ' + r.error); return }
      setSeleccion(new Set())
      router.push(`/(prospectador)/coleccion-detalle?id=${r.id}`)
    } finally {
      setCreando(false)
    }
  }

  // La app elige hasta 5 y abre la colección para revisarla antes de mandarla.
  async function unToque() {
    if (armando) return
    setArmando(true)
    try {
      const r = await coleccionEnUnToque(clienteId)
      if ('error' in r) { avisar(r.error); return }
      router.push(`/(prospectador)/coleccion-detalle?id=${r.id}&auto=${r.otraZona ? 'otra' : '1'}`)
    } finally {
      setArmando(false)
    }
  }

  const sinDatos = !rangoFicha

  const porNivel = useMemo(() => {
    const g: Record<number, Sugerencia[]> = { 1: [], 2: [], 3: [] }
    for (const s of sugerencias) (g[s.nivel] ??= []).push(s)
    return g
  }, [sugerencias])

  return (
    <View style={[st.caja, { backgroundColor: c.card, borderColor: c.border }]}>
      {tel.enModal}
      {/* El título, el contador y la flecha van juntos en el primer renglón:
          con la flecha pegada a la esquina derecha y media pantalla de por
          medio, dejaba de leerse como parte del mismo control. El subtítulo va
          debajo, que es donde no estorba. */}
      <TouchableOpacity
        style={st.cabecera}
        onPress={() => setAbierto(v => !v)}
        activeOpacity={0.8}
        accessibilityRole="button"
        accessibilityState={{ expanded: abierto }}
      >
        <View style={st.cabFila}>
          <Text style={[st.titulo, { color: c.text }]}>Opciones para este cliente</Text>
          {!!sugerencias.length && (
            <View style={st.contador}><Text style={st.contadorTxt}>{sugerencias.length}</Text></View>
          )}
          <Ionicons name={abierto ? 'chevron-up' : 'chevron-down'} size={18} color={c.textMute} />
          <View style={{ flex: 1 }} />
        </View>
        <Text style={[st.sub, { color: c.textMute }]}>
          {sinDatos
            ? 'Sin presupuesto en su ficha — tócalo para buscar a mano'
            : `${operacion === 'renta' ? 'Renta' : 'Venta'} · ${formatPrecioCorto(rangoFicha!.min)} a ${formatPrecioCorto(rangoFicha!.max)}${zonasFicha.length ? ` · ${zonasFicha.slice(0, 2).join(', ')}` : ' · sin zona'}`}
        </Text>
      </TouchableOpacity>

      <TouchableOpacity style={[st.btnToque, armando && { opacity: 0.6 }]} onPress={() => tel.antesDe(unToque)} disabled={armando} activeOpacity={0.85}>
        {armando
          ? <ActivityIndicator color="#fff" size="small" />
          : <Text style={st.btnColeccionTxt}>✨ Colección en un toque</Text>}
      </TouchableOpacity>

      {abierto && (
        <View style={{ paddingBottom: 12 }}>
          <TouchableOpacity onPress={() => setAjustando(v => !v)} style={st.ajustarLink}>
            <Ionicons name="options-outline" size={14} color="#1a6470" />
            <Text style={st.ajustarTxt}>{ajustando ? 'Ocultar ajustes' : 'Ajustar búsqueda'}</Text>
          </TouchableOpacity>

          {ajustando && (
            <View style={[st.ajustes, { borderColor: c.border }]}>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <View style={{ flex: 1 }}>
                  <Text style={[st.lbl, { color: c.textMute }]}>Desde</Text>
                  <TextInput value={min} onChangeText={setMin} keyboardType="numeric"
                    style={[st.input, { color: c.text, borderColor: c.border }]} placeholder="0" placeholderTextColor={c.textMute} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[st.lbl, { color: c.textMute }]}>Hasta</Text>
                  <TextInput value={max} onChangeText={setMax} keyboardType="numeric"
                    style={[st.input, { color: c.text, borderColor: c.border }]} placeholder="0" placeholderTextColor={c.textMute} />
                </View>
              </View>
              <Text style={[st.lbl, { color: c.textMute, marginTop: 8 }]}>Zonas (separadas por coma)</Text>
              <TextInput value={zonasTxt} onChangeText={setZonasTxt}
                style={[st.input, { color: c.text, borderColor: c.border }]}
                placeholder="Real Solare, Juriquilla" placeholderTextColor={c.textMute} />
              <TouchableOpacity style={st.btnBuscar} onPress={cargar}>
                <Text style={st.btnBuscarTxt}>Buscar con estos datos</Text>
              </TouchableOpacity>
            </View>
          )}

          {cargando ? (
            <ActivityIndicator color="#1a6470" style={{ marginVertical: 28 }} />
          ) : error ? (
            <View style={st.vacio}>
              <Text style={[st.vacioTxt, { color: '#c0392b' }]}>{error}</Text>
              <TouchableOpacity onPress={cargar}><Text style={st.reintentar}>Reintentar</Text></TouchableOpacity>
              {/* Si el cliente no tiene presupuesto capturado tampoco hay nada
                  que buscarle, así que desde aquí también se puede pedir. */}
              {sinDatos && (
                <TouchableOpacity style={st.pedirBtn} onPress={pedirOpciones}>
                  <Ionicons name="logo-whatsapp" size={16} color="#fff" />
                  <Text style={st.pedirTxt}>Pedir opciones por WhatsApp</Text>
                </TouchableOpacity>
              )}
            </View>
          ) : !sugerencias.length ? (
            <View style={st.vacio}>
              <Text style={{ fontSize: 30 }}>🤷</Text>
              <Text style={[st.vacioTxt, { color: c.text, fontWeight: '700' }]}>
                No hay opciones en la app para este cliente
              </Text>
              <Text style={[st.vacioTxt, { color: c.textMute }]}>
                Puedes ampliar el presupuesto o quitar la zona en "Ajustar búsqueda",
                o mandarnos un mensaje y le buscamos opciones.
              </Text>
              <TouchableOpacity style={st.pedirBtn} onPress={pedirOpciones}>
                <Ionicons name="logo-whatsapp" size={16} color="#fff" />
                <Text style={st.pedirTxt}>Pedir opciones por WhatsApp</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <>
              {[1, 2, 3].map(nivel => {
                const lista = porNivel[nivel] ?? []
                if (!lista.length) return null
                return (
                  <Carrusel
                    key={nivel}
                    nivel={nivel}
                    lista={lista}
                    seleccion={seleccion}
                    onToggle={(id) => setSeleccion(prev => {
                      const s = new Set(prev); s.has(id) ? s.delete(id) : s.add(id); return s
                    })}
                    onAbrir={(p) => router.push({ pathname: rutaDetalle as any, params: { id: p.id } })}
                    onMandar={mandarAlCliente}
                    onDescartar={descartar}
                  />
                )
              })}

              {seleccion.size > 0 && (
                <TouchableOpacity style={st.btnColeccion} onPress={() => tel.antesDe(armarColeccion)} disabled={creando}>
                  {creando
                    ? <ActivityIndicator color="#fff" size="small" />
                    : <>
                        <Ionicons name="albums-outline" size={16} color="#fff" />
                        <Text style={st.btnColeccionTxt}>
                          Armar colección con {seleccion.size} {seleccion.size === 1 ? 'propiedad' : 'propiedades'}
                        </Text>
                      </>}
                </TouchableOpacity>
              )}
            </>
          )}
        </View>
      )}
    </View>
  )
}

// ── Una fila: su motivo + las tarjetas deslizables ──────────────────────────
function Carrusel({ nivel, lista, seleccion, onToggle, onAbrir, onMandar, onDescartar }: {
  nivel: number
  lista: Sugerencia[]
  seleccion: Set<string>
  onToggle: (id: string) => void
  onAbrir: (p: Sugerencia) => void
  onMandar: (p: Sugerencia) => void
  onDescartar: (p: Sugerencia) => void
}) {
  const c = useColors()
  // El teal de la marca casi no se distingue del fondo oscuro de la tarjeta, así
  // que en modo oscuro los botones del pie usan una versión más luminosa.
  const { darkMode } = useTheme()
  const tealBtn = darkMode ? '#5fc6d8' : '#1a6470'
  const info = NIVELES[nivel]
  const ref = useRef<ScrollView>(null)
  const pos = useRef(0)

  // Flechas solo en web: en móvil se desliza con el dedo y estorbarían.
  const puedeFlechas = Platform.OS === 'web' && lista.length > 2
  const mover = (dir: 1 | -1) => {
    pos.current = Math.max(0, pos.current + dir * (CARD_W + CARD_GAP) * 2)
    ref.current?.scrollTo({ x: pos.current, animated: true })
  }

  return (
    <View style={{ marginTop: 14 }}>
      <View style={st.nivelCab}>
        <View style={[st.nivelPunto, { backgroundColor: info.color }]} />
        <View style={{ flex: 1 }}>
          <Text style={[st.nivelLbl, { color: c.text }]}>{info.etiqueta}  ({lista.length})</Text>
          <Text style={[st.nivelSub, { color: c.textMute }]}>{info.sub}</Text>
        </View>
        {puedeFlechas && (
          <View style={{ flexDirection: 'row', gap: 6 }}>
            <TouchableOpacity style={[st.flecha, { borderColor: c.border }]} onPress={() => mover(-1)}>
              <Ionicons name="chevron-back" size={15} color={c.textSub} />
            </TouchableOpacity>
            <TouchableOpacity style={[st.flecha, { borderColor: c.border }]} onPress={() => mover(1)}>
              <Ionicons name="chevron-forward" size={15} color={c.textSub} />
            </TouchableOpacity>
          </View>
        )}
      </View>

      <ScrollView
        ref={ref}
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: 14, gap: CARD_GAP, paddingVertical: 4 }}
        onScroll={(e) => { pos.current = e.nativeEvent.contentOffset.x }}
        scrollEventThrottle={64}
      >
        {lista.map(p => {
          const elegida = seleccion.has(p.id)
          return (
            <View key={p.id} style={[st.card, { backgroundColor: c.card, borderColor: elegida ? '#1a6470' : c.border }, elegida && st.cardOn]}>
              <TouchableOpacity activeOpacity={0.85} onPress={() => onAbrir(p)}>
                <View style={st.fotoCaja}>
                  {p.imagen_url
                    ? <ThumbImage url={p.imagen_url} opts={{ width: 480 }} style={st.foto} resizeMode="cover" />
                    : <View style={[st.foto, st.fotoVacia, { backgroundColor: c.bg }]}><Ionicons name="home-outline" size={26} color="#c3cfd1" /></View>}

                  {/* Descartar: encima de la foto, como la X de los portales.
                      Es la única que va flotando porque ahí ya se entiende. */}
                  <TouchableOpacity style={st.cerrar} onPress={() => onDescartar(p)}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                    <Ionicons name="close" size={15} color="#fff" />
                  </TouchableOpacity>

                  {elegida && (
                    <View style={st.elegidaCinta}>
                      <Ionicons name="checkmark-circle" size={13} color="#fff" />
                      <Text style={st.elegidaCintaTxt}>Agregada</Text>
                    </View>
                  )}
                </View>

                <View style={st.cardCuerpo}>
                  <Text style={[st.cardTitulo, { color: c.text }]} numberOfLines={2}>{p.titulo ?? 'Sin título'}</Text>
                  <Text style={st.cardPrecio}>{precioLargo(p.precio)}</Text>
                  <Text style={[st.cardMeta, { color: c.textMute }]} numberOfLines={1}>
                    {[p.recamaras ? `${p.recamaras} rec` : null,
                      p.banos ? `${p.banos} baños` : null,
                      p.m2 ? `${p.m2} m²` : null].filter(Boolean).join(' · ') || (p.codigo ?? '')}
                  </Text>
                </View>
              </TouchableOpacity>

              {/* Las dos acciones, con su nombre escrito. Antes "agregar" era
                  un + flotando sobre la foto: no se entendía qué hacía y sobre
                  las fotos claras se perdía. */}
              <View style={[st.pie, { borderTopColor: c.border }]}>
                <TouchableOpacity
                  style={[st.pieBtn, elegida && st.pieBtnOn]}
                  onPress={() => onToggle(p.id)}
                >
                  <Ionicons name={elegida ? 'checkmark' : 'add'} size={15} color={elegida ? '#fff' : tealBtn} />
                  <Text style={[st.pieTxt, { color: tealBtn }, elegida && st.pieTxtOn]}>{elegida ? 'Agregada' : 'Agregar'}</Text>
                </TouchableOpacity>
                <View style={[st.pieSep, { backgroundColor: c.border }]} />
                <TouchableOpacity style={st.pieBtn} onPress={() => onMandar(p)}>
                  <Ionicons name="logo-whatsapp" size={15} color="#25D366" />
                  <Text style={[st.pieTxt, { color: tealBtn }]}>Mandar</Text>
                </TouchableOpacity>
              </View>
            </View>
          )
        })}
      </ScrollView>
    </View>
  )
}

const st = StyleSheet.create({
  caja: { borderWidth: 1, borderRadius: 14, marginHorizontal: 16, marginTop: 12, overflow: 'hidden' },
  cabecera: { padding: 14, gap: 3 },
  cabFila: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  titulo: { fontSize: 16, fontWeight: '800' },
  sub: { fontSize: 12, marginTop: 3 },
  contador: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: 10, backgroundColor: '#1a647015' },
  contadorTxt: { color: '#1a6470', fontWeight: '800', fontSize: 12 },

  ajustarLink: { flexDirection: 'row', alignItems: 'center', gap: 5, alignSelf: 'flex-start', paddingVertical: 4, paddingHorizontal: 14 },
  ajustarTxt: { color: '#1a6470', fontSize: 12.5, fontWeight: '700' },
  ajustes: { borderWidth: 1, borderRadius: 10, padding: 10, marginTop: 6, marginHorizontal: 14 },
  lbl: { fontSize: 11, fontWeight: '700', marginBottom: 4 },
  input: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, fontSize: 13.5 },
  btnBuscar: { backgroundColor: '#1a6470', borderRadius: 9, paddingVertical: 10, alignItems: 'center', marginTop: 10 },
  btnBuscarTxt: { color: '#fff', fontWeight: '800', fontSize: 13 },

  nivelCab: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, marginBottom: 8 },
  nivelPunto: { width: 8, height: 8, borderRadius: 4 },
  nivelLbl: { fontSize: 13.5, fontWeight: '800' },
  nivelSub: { fontSize: 11, marginTop: 1 },
  flecha: { width: 26, height: 26, borderRadius: 13, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },

  card: { width: CARD_W, borderWidth: 1, borderRadius: 12, overflow: 'hidden' },
  cardOn: { borderWidth: 2 },
  fotoCaja: { position: 'relative' },
  foto: { width: '100%', height: 140 },
  fotoVacia: { alignItems: 'center', justifyContent: 'center' },
  // Más opaca que antes: sobre una foto clara, el gris translúcido se perdía.
  cerrar: { position: 'absolute', top: 7, right: 7, width: 26, height: 26, borderRadius: 13, backgroundColor: '#000000a6', alignItems: 'center', justifyContent: 'center' },
  elegidaCinta: { position: 'absolute', top: 7, left: 7, flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#1a6470', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 11 },
  elegidaCintaTxt: { color: '#fff', fontSize: 10.5, fontWeight: '800' },

  cardCuerpo: { padding: 10, gap: 3 },
  cardTitulo: { fontSize: 12.5, fontWeight: '800', lineHeight: 16, minHeight: 32 },
  cardPrecio: { fontSize: 15, fontWeight: '800', color: '#0f9d58' },
  cardMeta: { fontSize: 11 },

  // El color del borde y del hueco de la foto los pone el tema: en modo oscuro
  // un gris claro fijo dejaba una raya luminosa cruzando la tarjeta.
  pie: { flexDirection: 'row', alignItems: 'stretch', borderTopWidth: 1 },
  pieBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, paddingVertical: 9 },
  pieBtnOn: { backgroundColor: '#1a6470' },
  pieSep: { width: 1 },
  pieTxt: { color: '#1a6470', fontSize: 11.5, fontWeight: '800' },
  pieTxtOn: { color: '#fff' },

  btnColeccion: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: '#1a6470', borderRadius: 11, paddingVertical: 12, marginTop: 14, marginHorizontal: 14 },
  btnToque: { alignItems: 'center', justifyContent: 'center', backgroundColor: '#1a6470', borderRadius: 11, minHeight: 44, marginHorizontal: 14, marginBottom: 14 },
  btnColeccionTxt: { color: '#fff', fontWeight: '800', fontSize: 14 },

  vacio: { alignItems: 'center', gap: 8, paddingVertical: 22, paddingHorizontal: 20 },
  pedirBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7,
    backgroundColor: '#25D366', borderRadius: 11, paddingVertical: 11, paddingHorizontal: 18, marginTop: 6,
  },
  pedirTxt: { color: '#fff', fontWeight: '800', fontSize: 13.5 },
  vacioTxt: { fontSize: 12.5, textAlign: 'center', lineHeight: 18 },
  reintentar: { color: '#1a6470', fontWeight: '800', fontSize: 13 },
})

// CRM de PROPIETARIOS (rol gerente).
//
// Un propietario es alguien que TIENE una propiedad y la quiere vender o
// rentar — al revés que el CRM de siempre, donde la gente busca comprar.
//
// No es otra tabla: es un cliente con tipo_operacion = 'captacion'. Así reusa
// las notas, los recordatorios, el historial y el detalle que ya existen, en
// vez de tener media ficha aquí y media allá.
//
// Lo suyo vive en tres columnas que se agregaron para esto:
//   prop_ubicacion — dónde tiene la propiedad.
//   prop_operacion — si la vende o la renta.
//   propiedad_id   — el enlace a la ficha de la Valera App.
//
// El enlace guarda el id de la propiedad y NO una URL pegada a mano: así nunca
// queda roto, y si la propiedad se borra el vínculo se limpia solo (la llave
// foránea es ON DELETE SET NULL).
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  View, Text, StyleSheet, TouchableOpacity, TextInput, ScrollView,
  ActivityIndicator, Platform, Alert, FlatList, Linking, Modal,
} from 'react-native'
import { useFocusEffect, useLocalSearchParams, router } from 'expo-router'
import { getUsuarioActual } from '../../lib/sesion'
import { supabase } from '../../lib/supabase'
import { useColors } from '../../lib/ThemeContext'

type Propiedad = {
  id: string
  codigo: string | null
  titulo: string | null
  precio: number | null
  direccion: string | null
}

type Propietario = {
  id: string
  nombre: string | null
  telefono: string | null
  email: string | null
  estado: string | null
  notas: string | null
  updated_at: string | null
  prop_ubicacion: string | null
  prop_operacion: string | null
  propiedad_id: string | null
  responsable_id: string | null
  propiedades: Propiedad | Propiedad[] | null
}

const BASE_APP = 'https://valeraapp.valerarealestate.com'

function alerta(msg: string) {
  if (Platform.OS === 'web') window.alert(msg)
  else Alert.alert('', msg)
}

function propDe(p: Propietario): Propiedad | null {
  const v = Array.isArray(p.propiedades) ? p.propiedades[0] : p.propiedades
  return v ?? null
}

function precioBonito(n: number | null): string {
  if (n == null) return ''
  return '$' + n.toLocaleString('es-MX')
}

export default function Propietarios() {
  const c = useColors()
  const s = useMemo(() => makeStyles(c), [c])
  const { nuevo } = useLocalSearchParams<{ nuevo?: string }>()

  const [lista, setLista] = useState<Propietario[]>([])
  const [busca, setBusca] = useState('')
  const [cargando, setCargando] = useState(true)
  const [editando, setEditando] = useState<Propietario | null>(null)
  const [miId, setMiId] = useState<string | null>(null)
  // Por omision el gerente ve LO SUYO. Lo del equipo se pide a proposito, y
  // mientras esta puesto se avisa en pantalla. Esto ya se habia aprendido en
  // el CRM: al gerente le caian los 2,641 clientes de la empresa encima de
  // sus 37 propios y la pantalla quedaba inservible.
  const [verTodos, setVerTodos] = useState(false)
  // Quien lleva cada propietario. Va aparte y no embebido: la llave
  // responsable_id apunta a auth.users, NO a profiles, asi que PostgREST no
  // tiene por donde cruzarlas.
  const [nombres, setNombres] = useState<Record<string, string>>({})

  useEffect(() => {
    let vivo = true
    getUsuarioActual().then(({ data: { user } }) => { if (vivo && user) setMiId(user.id) })
    return () => { vivo = false }
  }, [])

  const cargar = useCallback(async () => {
    if (!miId) return
    let q = supabase
      .from('clientes')
      // La llave va nombrada: hay mas de un camino entre clientes y
      // propiedades y sin nombrarla PostgREST no sabe cual usar.
      .select('id, nombre, telefono, email, estado, notas, updated_at, prop_ubicacion, prop_operacion, propiedad_id, responsable_id, propiedades!clientes_propiedad_id_fkey(id, codigo, titulo, precio, direccion)')
      .eq('tipo_operacion', 'captacion')
      .is('eliminado_at', null)
    if (!verTodos) q = q.eq('responsable_id', miId)
    const { data, error } = await q
      .order('updated_at', { ascending: false, nullsFirst: false })
      .limit(500)
    if (error) alerta('No se pudieron cargar los propietarios: ' + error.message)
    const filas = (data ?? []) as unknown as Propietario[]
    setLista(filas)
    setCargando(false)

    // Los nombres de quienes los llevan, solo de los que no son mios.
    const ajenos = Array.from(new Set(
      filas.map(f => f.responsable_id).filter((x): x is string => !!x && x !== miId),
    ))
    if (ajenos.length) {
      const { data: perfiles } = await supabase
        .from('profiles').select('id, nombre').in('id', ajenos)
      const mapa: Record<string, string> = {}
      for (const pf of perfiles ?? []) mapa[(pf as any).id] = (pf as any).nombre ?? 'otra persona'
      setNombres(prev => ({ ...prev, ...mapa }))
    }
  }, [miId, verTodos])

  useFocusEffect(useCallback(() => { cargar() }, [cargar]))

  // Si se llega desde la bandeja de campaña recién pasado uno, se abre solo
  // para terminar de llenarle lo suyo: de nada sirve crearlo y que se pierda.
  useEffect(() => {
    if (!nuevo || cargando) return
    const encontrado = lista.find(x => x.id === nuevo)
    if (encontrado) setEditando(encontrado)
  }, [nuevo, cargando, lista])

  const visibles = useMemo(() => {
    const q = busca.trim().toLowerCase()
    if (!q) return lista
    return lista.filter(p =>
      (p.nombre ?? '').toLowerCase().includes(q)
      || (p.telefono ?? '').includes(q)
      || (p.prop_ubicacion ?? '').toLowerCase().includes(q)
      || (propDe(p)?.codigo ?? '').toLowerCase().includes(q))
  }, [lista, busca])

  function abrirEnLaApp(prop: Propiedad) {
    const url = `${BASE_APP}/detalle-propiedad?id=${prop.id}`
    if (Platform.OS === 'web') window.open(url, '_blank')
    else Linking.openURL(url).catch(() => alerta('No se pudo abrir el enlace.'))
  }

  return (
    <View style={[s.pantalla, { backgroundColor: c.bg }]}>
      <View style={s.encabezado}>
        <Text style={[s.titulo, { color: c.text }]}>🏷️ CRM de propietarios</Text>
        <Text style={[s.sub, { color: c.textSub }]}>
          Quién tiene qué, dónde, y si la vende o la renta.
        </Text>
      </View>

      <View style={s.acciones}>
        <TouchableOpacity
          style={[s.btn, s.btnPlano, { borderColor: verTodos ? c.border : '#8a5a1f' }]}
          onPress={() => { setCargando(true); setVerTodos(false) }}
        >
          <Text style={[s.btnTxt, { color: verTodos ? c.textSub : '#8a5a1f' }]}>Los míos</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[s.btn, s.btnPlano, { borderColor: verTodos ? '#b45309' : c.border }]}
          onPress={() => { setCargando(true); setVerTodos(true) }}
        >
          <Text style={[s.btnTxt, { color: verTodos ? '#b45309' : c.textSub }]}>Todo el equipo</Text>
        </TouchableOpacity>
      </View>

      {verTodos ? (
        <View style={s.aviso}>
          <Text style={s.avisoTxt}>
            Estás viendo propietarios de otras personas. Lo que edites aquí le cambia la ficha a quien lo lleva.
          </Text>
        </View>
      ) : null}

      <TextInput
        style={[s.busca, { backgroundColor: c.card, borderColor: c.border, color: c.text }]}
        placeholder="Buscar por nombre, teléfono, zona o código"
        placeholderTextColor={c.textMute}
        value={busca}
        onChangeText={setBusca}
      />

      {cargando ? (
        <ActivityIndicator style={{ marginTop: 30 }} color="#8a5a1f" />
      ) : (
        <FlatList
          data={visibles}
          keyExtractor={p => p.id}
          contentContainerStyle={{ padding: 12, paddingBottom: 40 }}
          ListEmptyComponent={
            <Text style={[s.vacio, { color: c.textMute }]}>
              {busca
                ? 'Nada que coincida con esa búsqueda.'
                : verTodos
                  ? 'Nadie en el equipo tiene propietarios todavía.'
                  : 'Todavía no tienes propietarios. Llegan desde la bandeja de campaña o dando de alta un cliente de tipo Captación. Para ver los del equipo, toca "Todo el equipo".'}
            </Text>
          }
          renderItem={({ item }) => {
            const prop = propDe(item)
            return (
              <View style={[s.tarjeta, { backgroundColor: c.card, borderColor: c.border }]}>
                <View style={s.filaTitulo}>
                  <Text style={[s.nombre, { color: c.text }]} numberOfLines={1}>
                    {item.nombre || 'Sin nombre'}
                  </Text>
                  {item.prop_operacion ? (
                    <View style={[s.pastilla, { backgroundColor: item.prop_operacion === 'renta' ? '#e0f2f1' : '#fdf3d7' }]}>
                      <Text style={[s.pastillaTxt, { color: item.prop_operacion === 'renta' ? '#00695c' : '#7a5d10' }]}>
                        {item.prop_operacion === 'renta' ? 'Renta' : 'Venta'}
                      </Text>
                    </View>
                  ) : null}
                </View>

                <Text style={[s.dato, { color: c.textSub }]}>
                  {item.telefono || 'Sin teléfono'}
                </Text>
                {miId && item.responsable_id !== miId ? (
                  <Text style={[s.ajeno, { color: '#b45309' }]}>
                    👤 Lo lleva {nombres[item.responsable_id ?? ''] ?? 'otra persona'}
                  </Text>
                ) : null}
                <Text style={[s.dato, { color: c.textSub }]}>
                  📍 {item.prop_ubicacion || 'Falta dónde tiene la propiedad'}
                </Text>

                {prop ? (
                  <TouchableOpacity style={[s.enlace, { borderColor: c.border }]} onPress={() => abrirEnLaApp(prop)}>
                    <Text style={[s.enlaceTxt, { color: c.text }]} numberOfLines={1}>
                      🔗 {prop.codigo ?? 'Propiedad'} · {prop.titulo ?? ''} {precioBonito(prop.precio)}
                    </Text>
                    <Text style={[s.enlaceAbrir, { color: '#1a6470' }]}>Abrir →</Text>
                  </TouchableOpacity>
                ) : (
                  <Text style={[s.sinEnlace, { color: c.textMute }]}>Sin propiedad ligada</Text>
                )}

                <View style={s.acciones}>
                  <TouchableOpacity style={[s.btn, { backgroundColor: '#8a5a1f' }]} onPress={() => setEditando(item)}>
                    <Text style={[s.btnTxt, { color: '#fff' }]}>Editar lo de la propiedad</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[s.btn, s.btnPlano, { borderColor: c.border }]}
                    onPress={() => router.push(`/(prospectador)/detalle-cliente?id=${item.id}` as any)}
                  >
                    <Text style={[s.btnTxt, { color: c.textSub }]}>Ficha completa →</Text>
                  </TouchableOpacity>
                </View>
              </View>
            )
          }}
        />
      )}

      {editando ? (
        <EditorPropietario
          propietario={editando}
          miId={miId}
          quienLoLleva={nombres[editando.responsable_id ?? ''] ?? 'otra persona'}
          onCerrar={() => setEditando(null)}
          onGuardado={() => { setEditando(null); cargar() }}
        />
      ) : null}
    </View>
  )
}

// ── El editor ───────────────────────────────────────────────────────────────
//
// Solo toca lo de la propiedad. El resto de la ficha (notas, recordatorios,
// etapa) se sigue editando donde siempre, para no tener dos sitios que
// guarden lo mismo y se pisen.
function EditorPropietario({ propietario, miId, quienLoLleva, onCerrar, onGuardado }: {
  propietario: Propietario
  miId: string | null
  quienLoLleva: string
  onCerrar: () => void
  onGuardado: () => void
}) {
  const esAjeno = !!miId && propietario.responsable_id !== miId
  const c = useColors()
  const s = useMemo(() => makeStyles(c), [c])
  const [ubicacion, setUbicacion] = useState(propietario.prop_ubicacion ?? '')
  const [operacion, setOperacion] = useState<string | null>(propietario.prop_operacion ?? null)
  const [ligada, setLigada] = useState<Propiedad | null>(propDe(propietario))
  const [buscaProp, setBuscaProp] = useState('')
  const [resultados, setResultados] = useState<Propiedad[]>([])
  const [buscando, setBuscando] = useState(false)
  const [guardando, setGuardando] = useState(false)

  // Buscador del catálogo. Se espera a que dejen de teclear: si no, cada letra
  // es una consulta a la base.
  useEffect(() => {
    const q = buscaProp.trim()
    if (q.length < 2) { setResultados([]); return }
    let vivo = true
    const t = setTimeout(async () => {
      setBuscando(true)
      const { data } = await supabase
        .from('propiedades')
        .select('id, codigo, titulo, precio, direccion')
        .or(`codigo.ilike.%${q}%,titulo.ilike.%${q}%,direccion.ilike.%${q}%`)
        .limit(8)
      if (vivo) { setResultados((data ?? []) as Propiedad[]); setBuscando(false) }
    }, 350)
    return () => { vivo = false; clearTimeout(t) }
  }, [buscaProp])

  async function guardar() {
    setGuardando(true)
    const { error } = await supabase
      .from('clientes')
      .update({
        prop_ubicacion: ubicacion.trim() || null,
        prop_operacion: operacion,
        propiedad_id: ligada?.id ?? null,
      })
      .eq('id', propietario.id)
    setGuardando(false)
    if (error) { alerta('No se pudo guardar: ' + error.message); return }
    onGuardado()
  }

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onCerrar}>
      <View style={s.fondoModal}>
        <View style={[s.hoja, { backgroundColor: c.card }]}>
          <View style={s.filaTitulo}>
            <Text style={[s.tituloModal, { color: c.text }]} numberOfLines={1}>
              {propietario.nombre || 'Propietario'}
            </Text>
            <TouchableOpacity onPress={onCerrar}><Text style={[s.cerrar, { color: c.textMute }]}>✕</Text></TouchableOpacity>
          </View>

          {esAjeno ? (
            <View style={s.aviso}>
              <Text style={s.avisoTxt}>
                Este propietario no es tuyo: lo lleva {quienLoLleva}. Lo que guardes aquí
                le cambia la ficha a esa persona.
              </Text>
            </View>
          ) : null}

          <ScrollView style={{ maxHeight: 460 }} keyboardShouldPersistTaps="handled">
            <Text style={[s.etiqueta, { color: c.textSub }]}>¿DÓNDE TIENE LA PROPIEDAD?</Text>
            <TextInput
              style={[s.campo, { backgroundColor: c.bg, borderColor: c.border, color: c.text }]}
              placeholder="Colonia, fraccionamiento o dirección"
              placeholderTextColor={c.textMute}
              value={ubicacion}
              onChangeText={setUbicacion}
            />

            <Text style={[s.etiqueta, { color: c.textSub }]}>¿LA VENDE O LA RENTA?</Text>
            <View style={s.acciones}>
              {[['venta', '🏠 Venta'], ['renta', '🔑 Renta']].map(([v, txt]) => (
                <TouchableOpacity
                  key={v}
                  style={[s.btn, s.btnPlano, { borderColor: operacion === v ? '#8a5a1f' : c.border }]}
                  onPress={() => setOperacion(operacion === v ? null : v)}
                >
                  <Text style={[s.btnTxt, { color: operacion === v ? '#8a5a1f' : c.textSub }]}>{txt}</Text>
                </TouchableOpacity>
              ))}
            </View>

            <Text style={[s.etiqueta, { color: c.textSub }]}>ENLACE A LA VALERA APP</Text>
            {ligada ? (
              <View style={[s.enlace, { borderColor: c.border }]}>
                <Text style={[s.enlaceTxt, { color: c.text }]} numberOfLines={2}>
                  🔗 {ligada.codigo ?? ''} · {ligada.titulo ?? ''}
                </Text>
                <TouchableOpacity onPress={() => setLigada(null)}>
                  <Text style={[s.enlaceAbrir, { color: '#c0392b' }]}>Quitar</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <>
                <TextInput
                  style={[s.campo, { backgroundColor: c.bg, borderColor: c.border, color: c.text }]}
                  placeholder="Buscar en el catálogo: código, título o dirección"
                  placeholderTextColor={c.textMute}
                  value={buscaProp}
                  onChangeText={setBuscaProp}
                />
                {buscando ? <ActivityIndicator style={{ marginTop: 8 }} color="#8a5a1f" /> : null}
                {resultados.map(r => (
                  <TouchableOpacity
                    key={r.id}
                    style={[s.resultado, { borderColor: c.border }]}
                    onPress={() => { setLigada(r); setBuscaProp(''); setResultados([]) }}
                  >
                    <Text style={[s.resultadoTitulo, { color: c.text }]} numberOfLines={1}>
                      {r.codigo ?? ''} · {r.titulo ?? 'Sin título'}
                    </Text>
                    <Text style={[s.resultadoSub, { color: c.textSub }]} numberOfLines={1}>
                      {precioBonito(r.precio)} {r.direccion ? '· ' + r.direccion : ''}
                    </Text>
                  </TouchableOpacity>
                ))}
                {buscaProp.trim().length >= 2 && !buscando && resultados.length === 0 ? (
                  <Text style={[s.sinEnlace, { color: c.textMute }]}>Ninguna propiedad coincide.</Text>
                ) : null}
              </>
            )}
          </ScrollView>

          <TouchableOpacity
            style={[s.btnGuardar, { backgroundColor: guardando ? c.border : '#8a5a1f' }]}
            onPress={guardar}
            disabled={guardando}
          >
            <Text style={[s.btnTxt, { color: '#fff', fontSize: 14 }]}>
              {guardando ? 'Guardando…' : 'Guardar'}
            </Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  )
}

function makeStyles(c: ReturnType<typeof useColors>) {
  return StyleSheet.create({
    pantalla: { flex: 1 },
    encabezado: { paddingHorizontal: 16, paddingTop: 16 },
    titulo: { fontSize: 22, fontWeight: '800' },
    sub: { fontSize: 13, marginTop: 2 },
    busca: {
      marginHorizontal: 16, marginTop: 12, borderWidth: 1, borderRadius: 10,
      paddingHorizontal: 12, paddingVertical: 10, fontSize: 14,
    },
    vacio: { textAlign: 'center', marginTop: 40, fontSize: 14, paddingHorizontal: 24, lineHeight: 20 },
    tarjeta: { borderWidth: 1, borderRadius: 12, padding: 14, marginBottom: 10 },
    filaTitulo: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    nombre: { flex: 1, fontSize: 15.5, fontWeight: '800' },
    pastilla: { borderRadius: 20, paddingHorizontal: 10, paddingVertical: 3 },
    pastillaTxt: { fontSize: 11, fontWeight: '800' },
    dato: { fontSize: 13, marginTop: 3 },
    enlace: {
      flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1,
      borderRadius: 9, paddingHorizontal: 10, paddingVertical: 9, marginTop: 9,
    },
    enlaceTxt: { flex: 1, fontSize: 12.5, fontWeight: '600' },
    enlaceAbrir: { fontSize: 12.5, fontWeight: '800' },
    sinEnlace: { fontSize: 12.5, marginTop: 9, fontStyle: 'italic' },
    acciones: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
    btn: { borderRadius: 9, paddingHorizontal: 12, paddingVertical: 9 },
    btnPlano: { borderWidth: 1 },
    btnTxt: { fontSize: 12.5, fontWeight: '700' },
    ajeno: { fontSize: 12.5, fontWeight: '700', marginTop: 4 },
    aviso: {
      marginHorizontal: 16, marginTop: 12, backgroundColor: '#fdf3d7',
      borderLeftWidth: 4, borderLeftColor: '#b45309', borderRadius: 8,
      paddingHorizontal: 12, paddingVertical: 10,
    },
    // Medido sobre #fdf3d7: 6.7:1.
    avisoTxt: { fontSize: 12.5, color: '#7a4a08', lineHeight: 17, fontWeight: '600' },
    fondoModal: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' },
    hoja: { borderTopLeftRadius: 18, borderTopRightRadius: 18, padding: 18, paddingBottom: 28 },
    tituloModal: { flex: 1, fontSize: 17, fontWeight: '800' },
    cerrar: { fontSize: 20, paddingHorizontal: 6 },
    etiqueta: { fontSize: 11, fontWeight: '800', letterSpacing: 0.6, marginTop: 16, marginBottom: 6 },
    campo: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14 },
    resultado: { borderWidth: 1, borderRadius: 9, padding: 10, marginTop: 8 },
    resultadoTitulo: { fontSize: 13, fontWeight: '700' },
    resultadoSub: { fontSize: 12, marginTop: 2 },
    btnGuardar: { borderRadius: 10, paddingVertical: 13, alignItems: 'center', marginTop: 18 },
  })
}

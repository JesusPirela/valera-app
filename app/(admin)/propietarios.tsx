// CRM de PROPIETARIOS (rol gerente).
//
// Un propietario es alguien que TIENE un inmueble y lo quiere vender o rentar
// — al revés del CRM de siempre, donde la persona busca comprar.
//
// No es otra tabla: es un cliente con tipo_operacion = 'captacion'. Así reusa
// las notas, los recordatorios, el historial y la ficha completa que ya
// existen, en vez de tener media ficha aquí y media allá.
//
// ES PRIVADO DE CADA QUIEN. Solo se listan los propietarios de los que uno es
// responsable; no hay manera de asomarse a los de otra persona. Por eso aquí
// no existe el selector de "todo el equipo" que sí tiene el CRM de clientes.
//
// Lo suyo vive en tres columnas:
//   prop_ubicacion — dónde está el inmueble.
//   prop_operacion — si lo vende o lo renta.
//   propiedad_id   — la ficha en Valera App. Se guarda el id y no una URL
//                    escrita a mano: así el enlace nunca queda roto, y si la
//                    propiedad se elimina el vínculo se limpia solo.
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  View, Text, StyleSheet, TouchableOpacity, TextInput,
  ActivityIndicator, Platform, Alert, FlatList, Linking,
} from 'react-native'
import { useFocusEffect, useLocalSearchParams, router } from 'expo-router'
import { supabase } from '../../lib/supabase'
import { useColors } from '../../lib/ThemeContext'
import { getUsuarioActual } from '../../lib/sesion'
import AsyncStorage from '@react-native-async-storage/async-storage'
import PropietarioForm, {
  type DatosPropietario, type PropiedadLigada, precioBonito,
} from '../../components/PropietarioForm'
import TablaDirectorio, {
  SelectorVista, CeldaTexto, CeldaPastilla, CeldaBoton,
  type ColTabla, type CtxCelda, type RenglonTabla,
} from '../../components/TablaDirectorio'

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
  propiedades: PropiedadLigada | PropiedadLigada[] | null
}

const BASE_APP = 'https://valeraapp.valerarealestate.com'

/** La vista elegida se recuerda hasta que el usuario la cambie. */
const VISTA_KEY = '@valera_propietarios_vista'

// El orden de las columnas sigue el de la conversación con un propietario:
// quién es, cómo se le localiza, qué tiene y dónde, qué quiere hacer con
// ello, y si ya está publicado.
const COLS: ColTabla[] = [
  { id: 'nombre',    label: 'Nombre',     ancho: 170, flex: 2.0, ordenable: true },
  { id: 'telefono',  label: 'Teléfono',   ancho: 130, flex: 1.2 },
  { id: 'ubicacion', label: 'Ubicación',  ancho: 190, flex: 2.0, ordenable: true },
  { id: 'operacion', label: 'Operación',  ancho: 104, flex: 0.9, centrada: true },
  { id: 'ficha',     label: 'Ficha',      ancho: 150, flex: 1.5 },
  { id: 'editar',    label: 'Editar',     ancho: 70,  flex: 0.5, centrada: true },
  { id: 'expediente', label: 'Expediente', ancho: 86, flex: 0.6, centrada: true },
]

function alerta(msg: string) {
  if (Platform.OS === 'web') window.alert(msg)
  else Alert.alert('', msg)
}

function propDe(p: Propietario): PropiedadLigada | null {
  const v = Array.isArray(p.propiedades) ? p.propiedades[0] : p.propiedades
  return v ?? null
}

export default function Propietarios() {
  const c = useColors()
  const s = useMemo(() => makeStyles(c), [c])
  const { nuevo } = useLocalSearchParams<{ nuevo?: string }>()

  const [lista, setLista] = useState<Propietario[]>([])
  const [busca, setBusca] = useState('')
  const [cargando, setCargando] = useState(true)
  const [miId, setMiId] = useState<string | null>(null)
  const [editando, setEditando] = useState<Propietario | null>(null)
  const [creando, setCreando] = useState(false)
  const [guardando, setGuardando] = useState(false)
  const [vista, setVista] = useState<'lista' | 'tabla'>('tabla')
  const [orden, setOrden] = useState<{ col: string; dir: 'asc' | 'desc' } | null>(null)

  useEffect(() => {
    AsyncStorage.getItem(VISTA_KEY)
      .then(v => { if (v === 'lista' || v === 'tabla') setVista(v) })
      .catch(() => {})
  }, [])

  function cambiarVista(v: 'lista' | 'tabla') {
    setVista(v)
    AsyncStorage.setItem(VISTA_KEY, v).catch(() => {})
  }

  useEffect(() => {
    let vivo = true
    getUsuarioActual().then(({ data: { user } }) => { if (vivo && user) setMiId(user.id) })
    return () => { vivo = false }
  }, [])

  const cargar = useCallback(async () => {
    if (!miId) return
    const { data, error } = await supabase
      .from('clientes')
      // La llave va nombrada: hay más de un camino entre clientes y
      // propiedades y sin nombrarla PostgREST no sabe cuál usar.
      .select('id, nombre, telefono, email, estado, notas, updated_at, prop_ubicacion, prop_operacion, propiedad_id, responsable_id, propiedades!clientes_propiedad_id_fkey(id, codigo, titulo, precio, direccion)')
      .eq('tipo_operacion', 'captacion')
      .eq('responsable_id', miId)
      .is('eliminado_at', null)
      .order('updated_at', { ascending: false, nullsFirst: false })
      .limit(500)
    if (error) alerta('No fue posible cargar la cartera: ' + error.message)
    setLista((data ?? []) as unknown as Propietario[])
    setCargando(false)
  }, [miId])

  useFocusEffect(useCallback(() => { cargar() }, [cargar]))

  // Al llegar desde la bandeja de campaña con un propietario recién
  // registrado, su ficha se abre para completar la información faltante.
  useEffect(() => {
    if (!nuevo || cargando) return
    const encontrado = lista.find(x => x.id === nuevo)
    if (encontrado) setEditando(encontrado)
  }, [nuevo, cargando, lista])

  const visibles = useMemo(() => {
    const q = busca.trim().toLowerCase()
    const filtrada = !q ? lista : lista.filter(p =>
      (p.nombre ?? '').toLowerCase().includes(q)
      || (p.telefono ?? '').includes(q)
      || (p.prop_ubicacion ?? '').toLowerCase().includes(q)
      || (propDe(p)?.codigo ?? '').toLowerCase().includes(q))
    if (!orden) return filtrada
    const valor = (x: Propietario) => (
      orden.col === 'ubicacion' ? (x.prop_ubicacion ?? '') : (x.nombre ?? '')
    ).toLowerCase()
    // Copia antes de ordenar: `lista` es el estado y sort muta el arreglo.
    return [...filtrada].sort((a, b) => {
      const r = valor(a).localeCompare(valor(b), 'es')
      return orden.dir === 'asc' ? r : -r
    })
  }, [lista, busca, orden])

  // Los renglones de la tabla. Cada celda se arma aparte para que la columna
  // vacía se vea vacía y no con un guion inventado.
  const renglones: RenglonTabla[] = useMemo(() => visibles.map(item => {
    const prop = propDe(item)
    return {
      tipo: 'fila' as const,
      clave: item.id,
      acento: item.prop_operacion === 'renta' ? '#00695c'
        : item.prop_operacion === 'venta' ? '#8a5a1f' : null,
      etiqueta: item.nombre ?? 'Propietario',
      onPress: () => setEditando(item),
      celda: (colId: string, ctx: CtxCelda) => {
        switch (colId) {
          case 'nombre':
            return <CeldaTexto ctx={ctx} negrita>{item.nombre || 'Sin nombre'}</CeldaTexto>
          case 'telefono':
            return <CeldaTexto ctx={ctx}>{item.telefono || ''}</CeldaTexto>
          case 'ubicacion':
            return <CeldaTexto ctx={ctx} lineas={2}>{item.prop_ubicacion || ''}</CeldaTexto>
          case 'operacion':
            return item.prop_operacion
              ? <CeldaPastilla ctx={ctx} texto={item.prop_operacion === 'renta' ? 'Renta' : 'Venta'}
                  color={item.prop_operacion === 'renta' ? '#00695c' : '#8a5a1f'} />
              : null
          case 'ficha':
            return prop
              ? <CeldaBoton ctx={ctx} icono="open-outline" color="#1a6470"
                  etiqueta={`Abrir la ficha ${prop.codigo ?? ''}`} onPress={() => abrirFicha(prop)} />
              : null
          case 'editar':
            return <CeldaBoton ctx={ctx} icono="create-outline" color="#8a5a1f"
              etiqueta={`Editar ${item.nombre ?? ''}`} onPress={() => setEditando(item)} />
          case 'expediente':
            return <CeldaBoton ctx={ctx} icono="folder-open-outline" color="#45636f"
              etiqueta={`Ver el expediente de ${item.nombre ?? ''}`}
              onPress={() => router.push(`/(prospectador)/detalle-cliente?id=${item.id}` as any)} />
          default:
            return null
        }
      },
    }
  }), [visibles])

  function abrirFicha(prop: PropiedadLigada) {
    const url = `${BASE_APP}/detalle-propiedad?id=${prop.id}`
    if (Platform.OS === 'web') window.open(url, '_blank')
    else Linking.openURL(url).catch(() => alerta('No fue posible abrir la ficha.'))
  }

  async function registrar(datos: DatosPropietario) {
    if (!miId) return
    setGuardando(true)
    const { error } = await supabase.from('clientes').insert({
      ...datos,
      // Esto es lo que lo convierte en propietario. Y queda a nombre de quien
      // lo registra: esta cartera es privada de cada usuario.
      tipo_operacion: 'captacion',
      responsable_id: miId,
      estado: 'por_perfilar',
      fuente_lead: 'Registro manual',
    })
    setGuardando(false)
    if (error) { alerta('No fue posible registrar al propietario: ' + error.message); return }
    setCreando(false)
    setCargando(true)
    cargar()
  }

  async function actualizar(datos: DatosPropietario) {
    if (!editando) return
    setGuardando(true)
    const { error } = await supabase.from('clientes').update(datos).eq('id', editando.id)
    setGuardando(false)
    if (error) { alerta('No fue posible guardar los cambios: ' + error.message); return }
    setEditando(null)
    setCargando(true)
    cargar()
  }

  return (
    <View style={[s.pantalla, { backgroundColor: c.bg }]}>
      <View style={s.encabezado}>
        <Text style={[s.titulo, { color: c.text }]}>Cartera de propietarios</Text>
        <Text style={[s.sub, { color: c.textSub }]}>
          Propietarios bajo tu responsabilidad: ubicación del inmueble, tipo de operación y ficha vinculada.
        </Text>
      </View>

      <TouchableOpacity style={s.btnAlta} onPress={() => setCreando(true)}>
        <Text style={s.btnAltaTxt}>Registrar propietario</Text>
      </TouchableOpacity>

      <View style={s.selectorFila}>
        <SelectorVista vista={vista} onCambiar={cambiarVista} acento="#8a5a1f" />
      </View>

      <TextInput
        style={[s.busca, { backgroundColor: c.card, borderColor: c.border, color: c.text }]}
        placeholder="Buscar por nombre, teléfono, zona o código"
        placeholderTextColor={c.textMute}
        value={busca}
        onChangeText={setBusca}
      />

      {cargando ? (
        <ActivityIndicator style={{ marginTop: 30 }} color="#8a5a1f" />
      ) : vista === 'tabla' ? (
        renglones.length === 0 ? (
          <Text style={[s.vacio, { color: c.textMute }]}>
            {busca
              ? 'Sin resultados para esa búsqueda.'
              : 'Tu cartera está vacía. Registra un propietario con el botón superior o envía un lead desde la bandeja de campaña.'}
          </Text>
        ) : (
          <TablaDirectorio
            columnas={COLS}
            renglones={renglones}
            orden={orden}
            onOrdenar={colId => setOrden(prev =>
              prev?.col === colId
                ? { col: colId, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
                : { col: colId, dir: 'asc' })}
            acentoCabeza="#5c3d13"
          />
        )
      ) : (
        <FlatList
          data={visibles}
          keyExtractor={p => p.id}
          contentContainerStyle={{ padding: 12, paddingBottom: 40 }}
          ListEmptyComponent={
            <Text style={[s.vacio, { color: c.textMute }]}>
              {busca
                ? 'Sin resultados para esa búsqueda.'
                : 'Tu cartera está vacía. Registra un propietario con el botón superior o envía un lead desde la bandeja de campaña.'}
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

                <Text style={[s.dato, { color: c.textSub }]}>{item.telefono || 'Teléfono no registrado'}</Text>
                <Text style={[s.dato, { color: c.textSub }]}>
                  {item.prop_ubicacion || 'Ubicación no registrada'}
                </Text>

                {prop ? (
                  <TouchableOpacity style={[s.enlace, { borderColor: c.border }]} onPress={() => abrirFicha(prop)}>
                    <Text style={[s.enlaceTxt, { color: c.text }]} numberOfLines={1}>
                      {prop.codigo ?? 'Ficha'} · {prop.titulo ?? ''} {precioBonito(prop.precio)}
                    </Text>
                    <Text style={[s.enlaceAccion, { color: '#1a6470' }]}>Abrir ficha</Text>
                  </TouchableOpacity>
                ) : (
                  <Text style={[s.nota, { color: c.textMute }]}>Sin ficha vinculada</Text>
                )}

                <View style={s.acciones}>
                  <TouchableOpacity style={[s.btn, { backgroundColor: '#8a5a1f' }]} onPress={() => setEditando(item)}>
                    <Text style={[s.btnTxt, { color: '#fff' }]}>Editar</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[s.btn, s.btnPlano, { borderColor: c.border }]}
                    onPress={() => router.push(`/(prospectador)/detalle-cliente?id=${item.id}` as any)}
                  >
                    <Text style={[s.btnTxt, { color: c.textSub }]}>Ver expediente</Text>
                  </TouchableOpacity>
                </View>
              </View>
            )
          }}
        />
      )}

      {creando ? (
        <PropietarioForm
          titulo="Registrar propietario"
          inicial={{}}
          guardando={guardando}
          onCerrar={() => setCreando(false)}
          onGuardar={registrar}
        />
      ) : null}

      {editando ? (
        <PropietarioForm
          titulo={editando.nombre || 'Propietario'}
          inicial={{
            nombre: editando.nombre ?? '',
            telefono: editando.telefono ?? '',
            prop_ubicacion: editando.prop_ubicacion,
            prop_operacion: editando.prop_operacion,
            propiedad_id: editando.propiedad_id,
          }}
          propiedadInicial={propDe(editando)}
          guardando={guardando}
          onCerrar={() => setEditando(null)}
          onGuardar={actualizar}
        />
      ) : null}
    </View>
  )
}

function makeStyles(c: ReturnType<typeof useColors>) {
  return StyleSheet.create({
    pantalla: { flex: 1 },
    encabezado: { paddingHorizontal: 16, paddingTop: 16 },
    titulo: { fontSize: 22, fontWeight: '800' },
    sub: { fontSize: 13, marginTop: 3, lineHeight: 18 },
    btnAlta: {
      marginHorizontal: 16, marginTop: 14, borderRadius: 10,
      paddingVertical: 12, alignItems: 'center', backgroundColor: '#8a5a1f',
    },
    btnAltaTxt: { color: '#fff', fontSize: 14, fontWeight: '800' },
    busca: {
      marginHorizontal: 16, marginTop: 10, borderWidth: 1, borderRadius: 10,
      paddingHorizontal: 12, paddingVertical: 10, fontSize: 14,
    },
    selectorFila: { paddingHorizontal: 16, marginTop: 12, alignItems: 'flex-start' },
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
    enlaceAccion: { fontSize: 12.5, fontWeight: '800' },
    nota: { fontSize: 12.5, marginTop: 9, fontStyle: 'italic' },
    acciones: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
    btn: { borderRadius: 9, paddingHorizontal: 12, paddingVertical: 9 },
    btnPlano: { borderWidth: 1 },
    btnTxt: { fontSize: 12.5, fontWeight: '700' },
  })
}

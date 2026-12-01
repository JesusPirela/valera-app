// Alta de propiedad para una cuenta de inmobiliaria aliada, viviendo DENTRO
// de (prospectador) para no sacarlos de la app real: antes mandaba a
// /(aliado)/nueva-propiedad, que es otro layout completo (su propio header y
// tab bar) — entrar ahí los dejaba "atrapados" en la app vieja en cuanto
// tocaban algo del menú de abajo. Esta es la MISMA pantalla (mismo formulario,
// misma lógica de guardado), solo que usa el header/back de este Tabs
// navigator en vez de dibujar uno propio (ver (prospectador)/_layout.tsx).
import { useEffect, useState } from 'react'
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet, ScrollView,
  Alert, ActivityIndicator, Platform, Image, FlatList,
} from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import * as ImagePicker from 'expo-image-picker'
import { supabase } from '../../lib/supabase'
import { useColors } from '../../lib/ThemeContext'
import PillSelector from '../../components/ui/PillSelector'
import DropdownModal from '../../components/ui/DropdownModal'
import { opcionesConteo } from '../../lib/conteos'
import { extraerLinkMaps } from '../../lib/maps-link'
import { ubicacionDesdeLink } from '../../lib/maps-resolver'
import { COLONIAS } from '../../lib/colonias'
import { refrescarPropiedades } from '../../lib/queryClient'

const RECAMARAS_RANGO = [0, 10] as const
const BANOS_RANGO = [0, 10] as const
const ESTACIONAMIENTOS_RANGO = [0, 10] as const

function generarUUID(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16)
  })
}

// De la respuesta de Nominatim (con addressdetails=1) saca el nombre de
// ciudad que mejor sirve para el campo "Ciudad": no toda ubicación de
// México trae `city` (pueblos chicos solo traen `town`/`village`), así que
// se va bajando por especificidad hasta encontrar algo.
function extraerCiudad(address: any): string | null {
  if (!address) return null
  return address.city ?? address.town ?? address.village ?? address.municipality
    ?? address.county ?? address.state ?? null
}

const TIPOS = [
  { value: 'casa', label: 'Casa' },
  { value: 'departamento', label: 'Depa' },
  { value: 'local', label: 'Local' },
  { value: 'terreno', label: 'Terreno' },
] as const

export default function AliadoNuevaPropiedadProspectador() {
  const c = useColors()
  const { id: editId } = useLocalSearchParams<{ id?: string }>()
  const esEdicion = !!editId
  const [cargandoEdicion, setCargandoEdicion] = useState(esEdicion)
  // Fotos que YA estaban guardadas (al editar). Las nuevas que se agreguen
  // van en `imagenes`, igual que al publicar por primera vez.
  const [fotosExistentes, setFotosExistentes] = useState<{ url: string; orden: number }[]>([])
  const [fotosABorrar, setFotosABorrar] = useState<string[]>([])
  const [titulo, setTitulo] = useState('')
  const [descripcion, setDescripcion] = useState('')
  const [precio, setPrecio] = useState('')
  const [direccion, setDireccion] = useState('')
  const [zona, setZona] = useState('')
  const [operacion, setOperacion] = useState<'venta' | 'renta'>('venta')
  const [tipo, setTipo] = useState<typeof TIPOS[number]['value']>('casa')
  const [recamaras, setRecamaras] = useState<number | null>(null)
  const [banos, setBanos] = useState<number | null>(null)
  const [m2, setM2] = useState('')
  const [m2Terreno, setM2Terreno] = useState('')
  const [estacionamientos, setEstacionamientos] = useState<number | null>(null)
  const [imagenes, setImagenes] = useState<string[]>([])
  const [guardando, setGuardando] = useState(false)

  const [lat, setLat] = useState<number | null>(null)
  const [lng, setLng] = useState<number | null>(null)
  const [maps, setMaps] = useState<{ estado: 'no' | 'leyendo' | 'ok' | 'error'; msg: string }>({ estado: 'no', msg: '' })

  const [geoResults, setGeoResults] = useState<any[]>([])
  const [geoLoading, setGeoLoading] = useState(false)
  const coloniasSugeridas = direccion.trim().length >= 2
    ? COLONIAS.filter(col => col.label.toLowerCase().includes(direccion.trim().toLowerCase()))
    : []

  useEffect(() => {
    const hallado = extraerLinkMaps(direccion)
    if (!hallado) return
    let vivo = true
    setMaps({ estado: 'leyendo', msg: 'Leyendo el link de Maps…' })
    ;(async () => {
      const r = await ubicacionDesdeLink(hallado.link)
      if (!vivo) return
      if (!r.ok) { setMaps({ estado: 'error', msg: r.motivo }); return }
      setLat(r.ubicacion.lat); setLng(r.ubicacion.lng)
      const nombre = hallado.resto || r.ubicacion.nombre || ''
      setDireccion(nombre)
      setMaps({
        estado: 'ok',
        msg: nombre ? 'Ubicación fijada con el link. Puedes corregir el nombre.' : 'Ubicación fijada con el link. Escribe el nombre que quieres que se vea.',
      })
      // Un link de Maps solo trae coordenadas, no el nombre de la ciudad —
      // se consigue con un reverse-geocode (mismo servicio que la búsqueda).
      try {
        const res = await fetch(
          `https://nominatim.openstreetmap.org/reverse?lat=${r.ubicacion.lat}&lon=${r.ubicacion.lng}&format=json&addressdetails=1`
        )
        const data = await res.json()
        if (!vivo) return
        const ciudad = extraerCiudad(data?.address)
        if (ciudad) setZona(ciudad)
      } catch { /* sin ciudad automática, se escribe a mano */ }
    })()
    return () => { vivo = false }
  }, [direccion])

  useEffect(() => {
    if (extraerLinkMaps(direccion)) { setGeoResults([]); return }
    if (maps.estado === 'ok') { setGeoResults([]); return }
    if (!direccion.trim() || direccion.trim().length < 3) { setGeoResults([]); return }
    const t = setTimeout(async () => {
      setGeoLoading(true)
      try {
        const res = await fetch(
          `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(direccion.trim() + ' Mexico')}&format=json&limit=5&countrycodes=mx&addressdetails=1`
        )
        const data = await res.json()
        setGeoResults(Array.isArray(data) ? data : [])
      } catch { setGeoResults([]) }
      finally { setGeoLoading(false) }
    }, 400)
    return () => clearTimeout(t)
  }, [direccion, maps.estado])

  function limpiarFormulario() {
    setTitulo(''); setDescripcion(''); setPrecio(''); setDireccion(''); setZona('')
    setOperacion('venta'); setTipo('casa'); setRecamaras(null); setBanos(null)
    setM2(''); setM2Terreno(''); setEstacionamientos(null)
    setImagenes([]); setFotosExistentes([]); setFotosABorrar([])
    setLat(null); setLng(null); setMaps({ estado: 'no', msg: '' }); setGeoResults([])
  }

  useEffect(() => {
    // Esta pantalla sirve tanto para editar (?id=) como para publicar nueva,
    // y expo-router reutiliza la MISMA instancia al navegar entre ambas rutas
    // (Editar → Publicar), así que sin esto quedaban los datos de la
    // propiedad que se estaba editando pegados en el formulario "nuevo".
    if (!editId) { limpiarFormulario(); setCargandoEdicion(false); return }
    setCargandoEdicion(true)
    let vivo = true
    ;(async () => {
      const [{ data: p, error }, { data: fotos }] = await Promise.all([
        supabase.from('propiedades').select(
          'titulo, descripcion, precio, direccion, zona, operacion, tipo, recamaras, banos, m2, m2_terreno, estacionamientos, lat, lng'
        ).eq('id', editId).single(),
        supabase.from('propiedad_imagenes').select('url, orden').eq('propiedad_id', editId).order('orden'),
      ])
      if (!vivo) return
      if (error || !p) {
        alerta('No se pudo cargar la propiedad para editar.')
        router.back()
        return
      }
      setTitulo(p.titulo ?? '')
      setDescripcion(p.descripcion ?? '')
      setPrecio(p.precio != null ? String(p.precio) : '')
      setDireccion(p.direccion ?? '')
      setZona(p.zona ?? '')
      setOperacion((p.operacion as 'venta' | 'renta') ?? 'venta')
      setTipo((p.tipo as typeof TIPOS[number]['value']) ?? 'casa')
      setRecamaras(p.recamaras ?? null)
      setBanos(p.banos ?? null)
      setM2(p.m2 != null ? String(p.m2) : '')
      setM2Terreno(p.m2_terreno != null ? String(p.m2_terreno) : '')
      setEstacionamientos(p.estacionamientos ?? null)
      setLat(p.lat ?? null)
      setLng(p.lng ?? null)
      if (p.lat != null) setMaps({ estado: 'ok', msg: 'Ubicación ya guardada.' })
      setFotosExistentes((fotos ?? []) as { url: string; orden: number }[])
      setCargandoEdicion(false)
    })()
    return () => { vivo = false }
  }, [editId])

  function quitarFotoExistente(url: string) {
    setFotosExistentes(prev => prev.filter(f => f.url !== url))
    setFotosABorrar(prev => [...prev, url])
  }

  function seleccionarColoniaPredefinida(col: typeof COLONIAS[0]) {
    const texto = `${col.label}, ${col.ciudad}, México`
    setDireccion(texto)
    setLat(col.lat); setLng(col.lng)
    setZona(col.ciudad)
    setGeoResults([])
  }

  function seleccionarUbicacion(r: any) {
    const partes = r.display_name.split(',').slice(0, 4).join(', ').trim()
    setDireccion(partes)
    setLat(parseFloat(r.lat)); setLng(parseFloat(r.lon))
    const ciudad = extraerCiudad(r.address)
    if (ciudad) setZona(ciudad)
    setGeoResults([])
  }

  function alerta(msg: string) {
    if (Platform.OS === 'web') window.alert(msg)
    else Alert.alert('Aviso', msg)
  }

  async function seleccionarImagenes() {
    if (Platform.OS !== 'web') {
      const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync()
      if (status !== 'granted') { alerta('Necesitamos acceso a tu galería.'); return }
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'], allowsMultipleSelection: true, quality: 0.7,
    })
    if (!result.canceled) setImagenes(prev => [...prev, ...result.assets.map(a => a.uri)])
  }

  function quitarImagen(uri: string) {
    setImagenes(prev => prev.filter(u => u !== uri))
  }

  async function subirImagen(uri: string, propiedadId: string, orden: number): Promise<string> {
    const response = await fetch(uri)
    let cuerpo: Blob | ArrayBuffer
    let mimeType: string
    if (Platform.OS === 'web') {
      const blob = await response.blob()
      cuerpo = blob
      mimeType = blob.type || 'image/jpeg'
      if (blob.size === 0) throw new Error('Una de las fotos llegó vacía. Vuelve a elegirla.')
    } else {
      // En el celular un Blob se sube con 0 bytes; hay que mandar el ArrayBuffer.
      const buffer = await response.arrayBuffer()
      cuerpo = buffer
      const extUri = uri.split('?')[0].split('.').pop()?.toLowerCase() ?? ''
      mimeType = ({ png: 'image/png', webp: 'image/webp', heic: 'image/heic' } as Record<string, string>)[extUri] ?? 'image/jpeg'
      if (buffer.byteLength === 0) throw new Error('Una de las fotos llegó vacía. Vuelve a elegirla.')
    }
    const ext = mimeType.split('/')[1]?.split(';')[0] ?? 'jpg'
    // Nombre único: el aliado no puede sobrescribir archivos ya subidos.
    const filePath = `${propiedadId}/${Date.now()}-${orden}.${ext}`
    const { error } = await supabase.storage.from('propiedades').upload(filePath, cuerpo, { contentType: mimeType })
    if (error) throw error
    const { data } = supabase.storage.from('propiedades').getPublicUrl(filePath)
    return data.publicUrl
  }

  async function guardar() {
    if (!titulo.trim() || !direccion.trim()) { alerta('El título y la dirección son obligatorios.'); return }
    const precioNum = precio ? parseFloat(precio) : null
    if (precio && isNaN(precioNum!)) { alerta('El precio debe ser un número válido.'); return }

    setGuardando(true)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) throw new Error('Sesión no válida. Vuelve a iniciar sesión.')

      const camposComunes = {
        titulo: titulo.trim(),
        descripcion: descripcion.trim() || null,
        precio: precioNum,
        direccion: direccion.trim(),
        zona: zona.trim() || null,
        operacion,
        tipo,
        recamaras,
        banos,
        m2: m2 ? parseFloat(m2) : null,
        m2_terreno: m2Terreno ? parseFloat(m2Terreno) : null,
        estacionamientos,
        lat, lng,
      }

      if (esEdicion && editId) {
        // Editar: RLS exige que `inmobiliaria_id` siga siendo la de uno mismo
        // (propiedades_update_aliado), así que ese campo ni se toca.
        const { error } = await supabase.from('propiedades').update(camposComunes).eq('id', editId)
        if (error) throw new Error(error.message)

        if (fotosABorrar.length > 0) {
          await supabase.from('propiedad_imagenes').delete().eq('propiedad_id', editId).in('url', fotosABorrar)
        }
        if (imagenes.length > 0) {
          const ordenInicial = fotosExistentes.reduce((max, f) => Math.max(max, f.orden ?? 0), -1) + 1
          const registros = await Promise.all(
            imagenes.map(async (uri, index) => ({
              propiedad_id: editId, url: await subirImagen(uri, editId, ordenInicial + index), orden: ordenInicial + index,
            }))
          )
          const { error: errFotos } = await supabase.from('propiedad_imagenes').insert(registros)
          if (errFotos) throw errFotos
          setFotosExistentes(prev => [...prev, ...registros.map(r => ({ url: r.url, orden: r.orden }))])
        }
        setImagenes([]); setFotosABorrar([])

        // Editar puede cambiar precio, fotos o estado: la tarjeta del
        // catalogo tiene que volver a pedirse.
        refrescarPropiedades()
        alerta('✓ Cambios guardados')
        router.back()
        return
      }

      const { data: perfil } = await supabase
        .from('profiles').select('inmobiliaria_id').eq('id', session.user.id).single()
      if (!perfil?.inmobiliaria_id) throw new Error('Tu cuenta no tiene una inmobiliaria asignada.')

      let siguienteNum = 0
      const { data: rpcNum } = await supabase.rpc('siguiente_codigo_propiedad')
      if (typeof rpcNum === 'number') siguienteNum = rpcNum

      const propiedadId = generarUUID()
      const datos = {
        id: propiedadId,
        ...camposComunes,
        estado: 'disponible',
        inmobiliaria_id: perfil.inmobiliaria_id,
        es_inventario: false,
        created_by: session.user.id,
      }

      const registros = await Promise.all(
        imagenes.map(async (uri, index) => ({
          propiedad_id: propiedadId, url: await subirImagen(uri, propiedadId, index), orden: index,
        }))
      )

      let errorPropiedad: any = null
      for (let intento = 0; intento < 10; intento++) {
        const codigo = `VR-${String(siguienteNum).padStart(3, '0')}`
        const { error } = await supabase.from('propiedades').insert({ ...datos, codigo })
        if (!error) { errorPropiedad = null; break }
        errorPropiedad = error
        if (error.code === '23505') { siguienteNum++; continue }
        break
      }
      if (errorPropiedad) throw new Error(errorPropiedad.message)

      let errFotos = null
      if (registros.length > 0) {
        ;({ error: errFotos } = await supabase.from('propiedad_imagenes').insert(registros))
      }

      limpiarFormulario()
      alerta(errFotos
        ? 'La propiedad se publicó, pero no se pudieron guardar sus fotos. Ábrela y agrégalas con Editar.'
        : '✓ Propiedad publicada')
      // Sin esto se regresa al catalogo y la propiedad recien publicada
      // no esta: lo que se ve es la lista cacheada de hace un rato.
      refrescarPropiedades()
      router.replace('/(prospectador)/propiedades')
    } catch (e: any) {
      alerta('Error: ' + (e?.message ?? 'No se pudo guardar.'))
    } finally {
      setGuardando(false)
    }
  }

  if (cargandoEdicion) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: c.bg }}>
        <ActivityIndicator size="large" color={c.text} />
      </View>
    )
  }

  return (
    <ScrollView style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={{ padding: 16, gap: 10, paddingBottom: 40 }}>

      <Text style={[s.label, { color: c.textSub }]}>Título *</Text>
      <TextInput style={[s.input, { backgroundColor: c.input, borderColor: c.inputBorder, color: c.inputText }]}
        value={titulo} onChangeText={setTitulo} placeholder="Ej. Casa en privada, 3 recámaras" placeholderTextColor={c.placeholder} />

      <Text style={[s.label, { color: c.textSub }]}>Descripción</Text>
      <TextInput style={[s.input, s.textArea, { backgroundColor: c.input, borderColor: c.inputBorder, color: c.inputText }]}
        value={descripcion} onChangeText={setDescripcion} placeholder="Detalles de la propiedad…" placeholderTextColor={c.placeholder}
        multiline numberOfLines={4} textAlignVertical="top" />

      <Text style={[s.label, { color: c.textSub }]}>Dirección *</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <TextInput
          style={[s.input, { flex: 1, backgroundColor: c.input, borderColor: lat ? '#22a35e' : c.inputBorder, color: c.inputText }]}
          value={direccion}
          onChangeText={v => {
            setDireccion(v)
            if (maps.estado !== 'ok' && !extraerLinkMaps(v)) { setLat(null); setLng(null) }
            if (!v.trim()) { setLat(null); setLng(null); setMaps({ estado: 'no', msg: '' }) }
            else if (maps.estado === 'error' && !extraerLinkMaps(v)) setMaps({ estado: 'no', msg: '' })
          }}
          placeholder="Ej. Juriquilla — o pega un link de Google Maps"
          placeholderTextColor={c.placeholder}
        />
        {geoLoading && <ActivityIndicator size="small" color={c.textSub} style={{ marginLeft: 8 }} />}
      </View>
      {geoLoading && <Text style={{ fontSize: 11, color: '#1976D2' }}>🔍 Buscando…</Text>}
      {lat !== null && maps.estado !== 'ok' && <Text style={{ fontSize: 11, color: '#22a35e' }}>✓ Ubicación confirmada en el mapa</Text>}
      {maps.estado !== 'no' && (
        <Text style={{
          fontSize: 11.5, lineHeight: 16, fontWeight: '700',
          color: maps.estado === 'ok' ? '#22a35e' : maps.estado === 'error' ? '#e5a50a' : c.textMute,
        }}>
          {maps.estado === 'leyendo' ? '📍 ' : maps.estado === 'ok' ? '✓ ' : '⚠ '}{maps.msg}
        </Text>
      )}

      {coloniasSugeridas.length > 0 && (
        <View style={{ borderRadius: 8, borderWidth: 1, borderColor: '#22a35e', overflow: 'hidden' }}>
          <Text style={{ fontSize: 11, color: '#22a35e', fontWeight: '700', paddingHorizontal: 10, paddingTop: 8, paddingBottom: 4 }}>
            📌 Colonias conocidas:
          </Text>
          {coloniasSugeridas.slice(0, 5).map((col, i) => (
            <TouchableOpacity
              key={col.label}
              style={{ padding: 10, backgroundColor: i % 2 === 0 ? c.input : c.bg, borderTopWidth: 1, borderTopColor: c.inputBorder }}
              onPress={() => seleccionarColoniaPredefinida(col)}
            >
              <Text style={{ fontSize: 13, color: c.inputText }}>📌 {col.label} — {col.ciudad}</Text>
            </TouchableOpacity>
          ))}
        </View>
      )}

      {geoResults.length > 0 && (
        <View style={{ borderRadius: 8, borderWidth: 1, borderColor: '#1976D2', overflow: 'hidden' }}>
          <Text style={{ fontSize: 11, color: '#1976D2', fontWeight: '700', paddingHorizontal: 10, paddingTop: 8, paddingBottom: 4 }}>
            🔍 Resultados de búsqueda:
          </Text>
          {geoResults.map((r: any, i: number) => (
            <TouchableOpacity
              key={i}
              style={{ padding: 10, backgroundColor: i % 2 === 0 ? c.input : c.bg, borderTopWidth: 1, borderTopColor: c.inputBorder }}
              onPress={() => seleccionarUbicacion(r)}
            >
              <Text style={{ fontSize: 13, color: c.inputText }} numberOfLines={2}>📍 {r.display_name}</Text>
            </TouchableOpacity>
          ))}
        </View>
      )}

      <Text style={[s.label, { color: c.textSub }]}>Ciudad</Text>
      <TextInput style={[s.input, { backgroundColor: c.input, borderColor: c.inputBorder, color: c.inputText }]}
        value={zona} onChangeText={setZona} placeholder="Ej. Querétaro" placeholderTextColor={c.placeholder} />

      <Text style={[s.label, { color: c.textSub }]}>Precio</Text>
      <TextInput style={[s.input, { backgroundColor: c.input, borderColor: c.inputBorder, color: c.inputText }]}
        value={precio} onChangeText={setPrecio} placeholder="0" placeholderTextColor={c.placeholder} keyboardType="numeric" />

      <Text style={[s.label, { color: c.textSub }]}>Operación</Text>
      <PillSelector options={[{ value: 'venta', label: 'Venta' }, { value: 'renta', label: 'Renta' }]} value={operacion} onChange={setOperacion} />

      <Text style={[s.label, { color: c.textSub }]}>Tipo</Text>
      <PillSelector options={TIPOS as any} value={tipo} onChange={setTipo as any} />

      <View style={{ flexDirection: 'row', gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Text style={[s.label, { color: c.textSub }]}>Recámaras</Text>
          <DropdownModal options={opcionesConteo(RECAMARAS_RANGO[0], RECAMARAS_RANGO[1], recamaras)} value={recamaras} onChange={setRecamaras} placeholder="—" />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={[s.label, { color: c.textSub }]}>Baños</Text>
          <DropdownModal options={opcionesConteo(BANOS_RANGO[0], BANOS_RANGO[1], banos)} value={banos} onChange={setBanos} placeholder="—" />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={[s.label, { color: c.textSub }]}>Estac.</Text>
          <DropdownModal options={opcionesConteo(ESTACIONAMIENTOS_RANGO[0], ESTACIONAMIENTOS_RANGO[1], estacionamientos)} value={estacionamientos} onChange={setEstacionamientos} placeholder="—" />
        </View>
      </View>

      <View style={{ flexDirection: 'row', gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Text style={[s.label, { color: c.textSub }]}>m² construcción</Text>
          <TextInput style={[s.input, { backgroundColor: c.input, borderColor: c.inputBorder, color: c.inputText }]}
            value={m2} onChangeText={setM2} keyboardType="numeric" />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={[s.label, { color: c.textSub }]}>m² terreno</Text>
          <TextInput style={[s.input, { backgroundColor: c.input, borderColor: c.inputBorder, color: c.inputText }]}
            value={m2Terreno} onChangeText={setM2Terreno} keyboardType="numeric" />
        </View>
      </View>

      <Text style={[s.label, { color: c.textSub }]}>Fotos</Text>
      <TouchableOpacity style={[s.btnFotos, { borderColor: c.border }]} onPress={seleccionarImagenes}>
        <Text style={{ color: c.textSub }}>+ Agregar fotos</Text>
      </TouchableOpacity>
      {fotosExistentes.length > 0 && (
        <FlatList
          data={fotosExistentes} horizontal keyExtractor={f => f.url}
          contentContainerStyle={{ gap: 8, paddingVertical: 4 }}
          renderItem={({ item }) => (
            <View>
              <Image source={{ uri: item.url }} style={s.foto} />
              <TouchableOpacity style={s.fotoX} onPress={() => quitarFotoExistente(item.url)}>
                <Text style={{ color: '#fff', fontWeight: '800', fontSize: 12 }}>✕</Text>
              </TouchableOpacity>
            </View>
          )}
        />
      )}
      {imagenes.length > 0 && (
        <FlatList
          data={imagenes} horizontal keyExtractor={u => u}
          contentContainerStyle={{ gap: 8, paddingVertical: 4 }}
          renderItem={({ item }) => (
            <View>
              <Image source={{ uri: item }} style={s.foto} />
              <TouchableOpacity style={s.fotoX} onPress={() => quitarImagen(item)}>
                <Text style={{ color: '#fff', fontWeight: '800', fontSize: 12 }}>✕</Text>
              </TouchableOpacity>
            </View>
          )}
        />
      )}

      <TouchableOpacity style={[s.btnGuardar, guardando && { opacity: 0.6 }]} onPress={guardar} disabled={guardando}>
        {guardando ? <ActivityIndicator color="#fff" /> : <Text style={s.btnGuardarTxt}>{esEdicion ? 'Guardar cambios' : 'Publicar propiedad'}</Text>}
      </TouchableOpacity>
    </ScrollView>
  )
}

const s = StyleSheet.create({
  label: { fontSize: 12, fontWeight: '600', marginTop: 2 },
  input: { borderWidth: 1, borderRadius: 9, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14 },
  textArea: { minHeight: 90 },
  btnFotos: { borderWidth: 1, borderStyle: 'dashed', borderRadius: 10, paddingVertical: 14, alignItems: 'center' },
  foto: { width: 90, height: 72, borderRadius: 9 },
  fotoX: {
    position: 'absolute', top: -6, right: -6, width: 22, height: 22, borderRadius: 11,
    backgroundColor: '#c0392b', alignItems: 'center', justifyContent: 'center',
  },
  btnGuardar: { backgroundColor: '#5e35b1', borderRadius: 10, paddingVertical: 14, alignItems: 'center', marginTop: 12 },
  btnGuardarTxt: { color: '#fff', fontWeight: '800', fontSize: 15 },
})

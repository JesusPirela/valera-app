import { useState, useEffect, useRef } from 'react'
import {
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  Alert,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Image,
  View,
  FlatList,
  Modal,
  Linking,
} from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import * as ImagePicker from 'expo-image-picker'
import * as DocumentPicker from 'expo-document-picker'
import * as ImageManipulator from 'expo-image-manipulator'
import { Ionicons } from '@expo/vector-icons'
import { videoDentroDelLimite } from '../../lib/limite-video'
import { comprimirVideo } from '../../lib/comprimir-video'
import { useSoltarArchivo, archivoComoAsset } from '../../lib/useSoltarArchivo'
import { supabase } from '../../lib/supabase'
import { completarDireccionConPin } from '../../lib/direccion-desde-pin'
import EditorTextoGrande from '../../components/EditorTextoGrande'
import { leerPrecio } from '../../lib/precio'
import { leerArchivo } from '../../lib/leer-archivo'
import { mensajeDeEdge } from '../../lib/edge'
import { thumb } from '../../lib/img'
import { useColors } from '../../lib/ThemeContext'
import PillSelector from '../../components/ui/PillSelector'
import DropdownModal from '../../components/ui/DropdownModal'
import { opcionesConteo } from '../../lib/conteos'
import { parsearFicha } from '../../lib/parsear-ficha'
import AsesorPicker from '../../components/ui/AsesorPicker'
import ToggleSwitch from '../../components/ToggleSwitch'
import { COLONIAS } from '../../lib/colonias'
import { extraerLinkMaps } from '../../lib/maps-link'
import { ubicacionDesdeLink } from '../../lib/maps-resolver'
import { detectarEstadoMexico } from '../../lib/estados-mexico'
import { useSupervisorBlock } from '../../hooks/useSupervisorBlock'
import CensorEditorModal from '../../components/CensorEditorModal'
import * as Clipboard from 'expo-clipboard'
import { EstadoPropiedad } from '../../lib/estado-propiedad'
import { olvidarPropiedad } from '../../lib/queryClient'

type ImagenExistente = { id: string; url: string; orden: number }
// Lista unificada de imágenes (existentes + nuevas) en su orden final de visualización.
type ImgItem = { key: string; uri: string; esExistente: boolean; id: string; ordenOriginal: number; modificada?: boolean }

// Las listas se arman con el valor guardado adentro (ver opcionesConteo): una
// casa de 8 recamaras ensena 8, no se queda en blanco ni se recorta a "5+".
const RECAMARAS_RANGO = [0, 10] as const
const BANOS_RANGO = [0, 10] as const
const MEDIOS_BANOS_RANGO = [0, 4] as const
const ESTACIONAMIENTOS_RANGO = [0, 10] as const

// A partir de un texto de ubicación/dirección, devuelve el valor de `zona`:
// las 3 ciudades con opción propia usan su enum; cualquier otro estado se
// guarda con su nombre (ej. "Quintana Roo"). null si no se reconoce nada.
function zonaDesdeTexto(texto: string): string | null {
  const est = detectarEstadoMexico(texto)
  if (!est) return null
  if (est === 'Querétaro') return 'queretaro'
  if (est === 'Nuevo León') return 'monterrey'
  if (est === 'Puebla') return 'puebla'
  return est
}

export default function EditarPropiedad() {
  useSupervisorBlock()
  const c = useColors()
  const { id } = useLocalSearchParams<{ id: string }>()

  const [titulo, setTitulo] = useState('')
  const [descripcion, setDescripcion] = useState('')
  const [precio, setPrecio] = useState('')
  const [direccion, setDireccion] = useState('')
  const [modeloDesarrollo, setModeloDesarrollo] = useState('')  // modelo detectado al importar (ej. "Lisboa VI")
  const [operacion, setOperacion] = useState<'venta' | 'renta'>('venta')
  // Solo aplica a renta; NULL en la base = no se ha capturado (ver el alta).
  const [amueblada, setAmueblada] = useState<'si' | 'no' | null>(null)
  const [tipo, setTipo] = useState<'casa' | 'departamento' | 'local' | 'terreno'>('casa')
  const [estado, setEstado] = useState<EstadoPropiedad>('disponible')
  const [recamaras, setRecamaras] = useState<number | null>(null)
  const [banos, setBanos] = useState<number | null>(null)
  const [mediosBanos, setMediosBanos] = useState<number | null>(null)
  const [m2, setM2] = useState('')
  const [m2Terreno, setM2Terreno] = useState('')
  const [estacionamientos, setEstacionamientos] = useState<number | null>(null)
  const [zona, setZona] = useState<string | null>(null)
  // "Otra…" en el picker: cualquier valor de zona que no sea una de las 3
  // ciudades conocidas se trata como zona libre (incluye '' recién elegida).
  const zonaEsOtra = zona !== null && zona !== 'queretaro' && zona !== 'monterrey' && zona !== 'puebla'
  // Pegar un link de Google Maps fija el punto. Ver lib/maps-link.ts.
  const [maps, setMaps] = useState<{ estado: 'no' | 'leyendo' | 'ok' | 'error'; msg: string }>({ estado: 'no', msg: '' })
  const [lat, setLat] = useState<number | null>(null)
  const [lng, setLng] = useState<number | null>(null)
  const [geoQuery, setGeoQuery] = useState('')
  const [geoResults, setGeoResults] = useState<any[]>([])
  const [geoLoading, setGeoLoading] = useState(false)
  const [asesorId, setAsesorId] = useState<string | null>(null)
  const [exclusiva, setExclusiva] = useState(false)
  const [directa, setDirecta] = useState(false)
  const [lonaContactada, setLonaContactada] = useState(false)
  const [esConstructora, setEsConstructora] = useState(false)
  const [nombreConstructora, setNombreConstructora] = useState('')
  const [constructorasExistentes, setConstructorasExistentes] = useState<string[]>([])
  const [modoNuevaConstructora, setModoNuevaConstructora] = useState(false)
  const [esInventario, setEsInventario] = useState(false)
  const [inventarioSeccion, setInventarioSeccion] = useState('')
  const [seccionesExistentes, setSeccionesExistentes] = useState<string[]>([])
  const [imagenes, setImagenes] = useState<ImgItem[]>([])
  const [imagenesEliminar, setImagenesEliminar] = useState<string[]>([])
  const [videoUrl, setVideoUrl] = useState<string | null>(null)
  const [videoFile, setVideoFile] = useState<{ uri: string; name: string; mimeType: string } | null>(null)
  const [comprimiendo, setComprimiendo] = useState<number | null>(null)
  // Web: también se puede arrastrar el video sobre el botón.
  const zonaVideo = useSoltarArchivo(f => { usarVideo(archivoComoAsset(f)) }, 'video/', comprimiendo == null)
  const [subiendoVideo, setSubiendoVideo] = useState(false)
  const [isDragging, setIsDragging] = useState(false)
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null)
  const imagenesRef = useRef<ImgItem[]>([])
  const dragIdxRef = useRef<number | null>(null)
  const [ficha, setFicha] = useState('')
  const [mostrarFicha, setMostrarFicha] = useState(false)
  const [fichaMsg, setFichaMsg] = useState('')
  const [urlImport, setUrlImport] = useState('')
  const [mostrarPegar, setMostrarPegar] = useState(false)
  const [htmlPegado, setHtmlPegado] = useState('')
  const [urlOrigen, setUrlOrigen] = useState('')  // link de donde se importó
  const [importando, setImportando] = useState(false)
  const [importMsg, setImportMsg] = useState('')
  const [modelosVinte, setModelosVinte] = useState<any[] | null>(null)
  const [modeloVinteSeleccionado, setModeloVinteSeleccionado] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [guardando, setGuardando] = useState(false)
  const [guardadoOk, setGuardadoOk] = useState(false)
  const [mejorando, setMejorando] = useState(false)
  const [mejorandoMsg, setMejorandoMsg] = useState('')
  // El texto que el asesor tenia antes de pedir la IA. La funcion ahora
  // BORRA las lineas que la IA no puede respaldar con este texto, asi que
  // tiene que haber camino de regreso si se llevo algo que si era cierto.
  const [textoAntesDeIA, setTextoAntesDeIA] = useState<string | null>(null)
  // El recuadro de la descripcion es chico a proposito (el formulario es
  // largo), pero una descripcion normal tiene catorce renglones y ahi no se
  // puede trabajar. Este boton la abre a pantalla completa.
  const [ampliado, setAmpliado] = useState(false)
  const [verImagen, setVerImagen] = useState<string | null>(null)
  const [borrando, setBorrando] = useState(false)
  const [publicandoEb, setPublicandoEb] = useState(false)
  const [ebMsg, setEbMsg] = useState('')
  const [publicandoMl, setPublicandoMl] = useState(false)
  const [mlMsg, setMlMsg] = useState('')
  const [esAdmin, setEsAdmin] = useState(false)
  // Botón de Mercado Libre bloqueado temporalmente (por petición). Poner en true
  // para reactivarlo cuando el usuario lo indique.
  const ML_HABILITADO = false

  useEffect(() => {
    (async () => {
      const { data: { session } } = await supabase.auth.getSession()
      const uid = session?.user?.id
      if (!uid) return
      const { data } = await supabase.from('profiles').select('role').eq('id', uid).maybeSingle()
      setEsAdmin(data?.role === 'admin')
    })()
  }, [])

  // Publica (o actualiza) la propiedad directamente en Mercado Libre.
  async function publicarMercadoLibre() {
    setPublicandoMl(true); setMlMsg('')
    try {
      const { data, error } = await supabase.functions.invoke('mercadolibre-publicar', { body: { propiedad_id: id } })
      if (error) { setMlMsg('⚠️ ' + (error.message ?? 'No se pudo publicar.')); return }
      if (data?.ok === false) { setMlMsg('⚠️ ' + data.error); return }
      if (data?.estado === 'payment_required') {
        setMlMsg('✅ Creada en Mercado Libre. Falta activarla/pagar el plan de inmuebles en tu cuenta de ML para que salga publicada.')
      } else {
        setMlMsg(data?.actualizado ? '✅ Actualizada en Mercado Libre.' : '✅ Publicada en Mercado Libre.')
      }
    } catch (e: any) {
      setMlMsg('⚠️ ' + (e?.message ?? 'Error de conexión.'))
    } finally {
      setPublicandoMl(false)
    }
  }

  // Publica (o actualiza) la propiedad en EasyBroker vía edge function. EasyBroker
  // la replica a los portales conectados. La key vive en el servidor, no aquí.
  async function publicarEasyBroker() {
    setPublicandoEb(true); setEbMsg('')
    try {
      const { data, error } = await supabase.functions.invoke('easybroker-publicar', { body: { propiedad_id: id } })
      // El motivo de verdad viaja en el cuerpo de la respuesta, no en
      // error.message. Sin leerlo, "falta la descripción", "la colonia no
      // está en el catálogo" y "la llave de EasyBroker caducó" se veían todos
      // como "Edge Function returned a non-2xx status code".
      if (error) { setEbMsg('⚠️ ' + await mensajeDeEdge(error, 'No se pudo publicar.')); return }
      if (data?.ok === false) { setEbMsg('⚠️ ' + data.error); return }
      setEbMsg(data?.actualizado ? '✅ Actualizada en EasyBroker.' : '✅ Publicada en EasyBroker.')
    } catch (e: any) {
      setEbMsg('⚠️ ' + (e?.message ?? 'Error de conexión.'))
    } finally {
      setPublicandoEb(false)
    }
  }
  const [censurando, setCensurando] = useState<ImgItem | null>(null)
  const [mejorandoKey, setMejorandoKey] = useState<string | null>(null)

  useEffect(() => { cargarPropiedad() }, [id])

  async function cargarPropiedad() {
    setLoading(true)
    const [{ data, error }, { data: constrData }] = await Promise.all([
      supabase
        .from('propiedades')
        .select('titulo, descripcion, precio, direccion, operacion, amueblada, tipo, estado, zona, lat, lng, recamaras, banos, medios_banos, m2, m2_terreno, estacionamientos, asesor_id, inmobiliaria_id, exclusiva, directa, lona_contactada, es_constructora, nombre_constructora, es_inventario, inventario_seccion, video_url, url_origen, propiedad_imagenes(id, url, orden)')
        .eq('id', id)
        .single(),
      supabase
        .from('propiedades')
        .select('nombre_constructora')
        .eq('es_constructora', true)
        .not('nombre_constructora', 'is', null),
    ])

    // Lista única de constructoras existentes en la DB
    const nombresExistentes = ([...new Set(
      (constrData ?? []).map((p: any) => p.nombre_constructora as string).filter(Boolean)
    )] as string[]).sort((a, b) => a.localeCompare(b, 'es', { sensitivity: 'base', numeric: true }))
    setConstructorasExistentes(nombresExistentes)

    if (error || !data) {
      Alert.alert('Error', 'No se pudo cargar la propiedad.')
      router.canGoBack() ? router.back() : router.replace('/(admin)/propiedades')
      return
    }

    setTitulo(data.titulo ?? '')
    setDescripcion(data.descripcion ?? '')
    setPrecio(data.precio != null ? String(data.precio) : '')
    setDireccion(data.direccion ?? '')
    setGeoQuery(data.direccion ?? '')
    setLat((data as any).lat ?? null)
    setLng((data as any).lng ?? null)
    setOperacion((data.operacion as 'venta' | 'renta') ?? 'venta')
    setAmueblada(data.amueblada === true ? 'si' : data.amueblada === false ? 'no' : null)
    setTipo((data.tipo as 'casa' | 'departamento' | 'local' | 'terreno') ?? 'casa')
    setEstado((data.estado as EstadoPropiedad) ?? 'disponible')
    setZona((data.zona as 'queretaro' | 'monterrey' | 'puebla') ?? null)
    setRecamaras(data.recamaras ?? null)
    setBanos(data.banos ?? null)
    setMediosBanos((data as any).medios_banos ?? null)
    setM2(data.m2 != null ? String(data.m2) : '')
    setM2Terreno(data.m2_terreno != null ? String(data.m2_terreno) : '')
    setEstacionamientos(data.estacionamientos ?? null)
    setAsesorId(data.asesor_id ?? null)
    setExclusiva(data.exclusiva ?? false)
    setDirecta((data as any).directa ?? false)
    setLonaContactada((data as any).lona_contactada ?? false)
    setEsConstructora(data.es_constructora ?? false)
    const actualNombre = data.nombre_constructora ?? ''
    setNombreConstructora(actualNombre)
    if (actualNombre && !nombresExistentes.includes(actualNombre)) {
      setModoNuevaConstructora(true)
    } else if (!actualNombre && nombresExistentes.length === 0) {
      setModoNuevaConstructora(true)
    }
    setEsInventario((data as any).es_inventario ?? false)
    setInventarioSeccion((data as any).inventario_seccion ?? '')
    setVideoUrl((data as any).video_url ?? null)
    setUrlOrigen((data as any).url_origen ?? '')
    setImagenes(
      ((data.propiedad_imagenes as ImagenExistente[]) ?? [])
        .sort((a, b) => a.orden - b.orden)
        .map((img) => ({ key: img.id, uri: img.url, esExistente: true, id: img.id, ordenOriginal: img.orden }))
    )
    setLoading(false)
  }

  // Carga las secciones de inventario ya creadas para poder elegirlas.
  useEffect(() => {
    if (!esInventario) return
    let activo = true
    ;(async () => {
      const { data } = await supabase
        .from('propiedades')
        .select('inventario_seccion')
        .eq('es_inventario', true)
        .not('inventario_seccion', 'is', null)
        .limit(2000)
      if (!activo) return
      const set = new Map<string, string>()
      for (const r of (data ?? [])) {
        const s = (r as any).inventario_seccion?.trim()
        if (s) set.set(s.toLowerCase(), s)
      }
      setSeccionesExistentes(Array.from(set.values()).sort((a, b) => a.localeCompare(b)))
    })()
    return () => { activo = false }
  }, [esInventario])

  function quitarImagen(item: ImgItem) {
    if (item.esExistente) setImagenesEliminar((prev) => [...prev, item.id])
    setImagenes((prev) => prev.filter((i) => i.key !== item.key))
  }

  function aplicarCensura(itemKey: string, uriCensurada: string) {
    setImagenes((prev) => prev.map((i) => (i.key === itemKey ? { ...i, uri: uriCensurada, modificada: true } : i)))
    setCensurando(null)
  }

  // Mejora la imagen con IA (edge function segura): misma fachada, realista, de
  // día, nitida. Solo sobre imagenes ya guardadas (URL publica), no locales.
  async function mejorarImagen(item: ImgItem) {
    if (!/^https?:\/\//.test(item.uri)) {
      Alert.alert('Guarda primero', 'Solo se pueden mejorar imágenes ya guardadas. Guarda la propiedad, entra a editar y ahí mejórala.')
      return
    }
    if (mejorandoKey) return
    setMejorandoKey(item.key)
    try {
      const { data, error } = await supabase.functions.invoke('mejorar-imagen', { body: { imagenUrl: item.uri } })
      const url = (data as any)?.url
      if (error || !url) throw new Error((data as any)?.error || 'No se pudo mejorar la imagen')
      setImagenes((prev) => prev.map((i) => (i.key === item.key ? { ...i, uri: url, modificada: true } : i)))
    } catch (e: any) {
      Alert.alert('No se pudo mejorar', e?.message ?? 'Intenta de nuevo en un momento.')
    } finally {
      setMejorandoKey(null)
    }
  }

  function agregarUris(uris: string[]) {
    if (uris.length === 0) return
    setImagenes((prev) => [
      ...prev,
      ...uris.map((u) => ({ key: u, uri: u, esExistente: false as const, id: '', ordenOriginal: -1 })),
    ])
  }

  const coloniasSugeridas = geoQuery.length >= 2
    ? COLONIAS.filter(col => col.label.toLowerCase().includes(geoQuery.toLowerCase()))
    : []

  // Un link de Google Maps pegado en el campo de la direccion: se sacan
  // SOLO las coordenadas y el nombre lo escribe la persona. Misma logica
  // que en nueva-propiedad; el lector vive en lib/maps-link.ts.
  useEffect(() => {
    const hallado = extraerLinkMaps(geoQuery)
    if (!hallado) return
    let vivo = true
    setMaps({ estado: 'leyendo', msg: 'Leyendo el link de Maps…' })
    ;(async () => {
      const r = await ubicacionDesdeLink(hallado.link)
      if (!vivo) return
      if (!r.ok) { setMaps({ estado: 'error', msg: r.motivo }); return }
      setLat(r.ubicacion.lat); setLng(r.ubicacion.lng)
      const nombre = hallado.resto || r.ubicacion.nombre || ''
      setGeoQuery(nombre); setDireccion(nombre)
      const z = zonaDesdeTexto(nombre || (r.ubicacion.nombre ?? ''))
      if (z) setZona(z)
      setGeoResults([])
      setMaps({
        estado: 'ok',
        msg: nombre
          ? 'Ubicación fijada con el link. Puedes corregir el nombre.'
          : 'Ubicación fijada con el link. Escribe el nombre que quieres que se vea.',
      })
    })()
    return () => { vivo = false }
  }, [geoQuery])

  useEffect(() => {
    if (extraerLinkMaps(geoQuery)) { setGeoResults([]); return }
    // Con el punto ya fijado por un link, el buscador NO ofrece otras
    // ubicaciones: acabamos de decir que la ubicacion esta fijada y una
    // lista debajo invitando a cambiarla dice lo contrario. Para volver
    // a buscar basta con vaciar el campo.
    if (maps.estado === 'ok') { setGeoResults([]); return }
    if (!geoQuery.trim() || geoQuery.length < 3) { setGeoResults([]); return }
    const cityHint = zona === 'queretaro' ? 'Querétaro' : zona === 'monterrey' ? 'Monterrey' : zona === 'puebla' ? 'Puebla' : ''
    const q = `${geoQuery}${cityHint ? ' ' + cityHint : ''} Mexico`
    const t = setTimeout(async () => {
      setGeoLoading(true)
      try {
        const res = await fetch(
          `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q)}&format=json&limit=5&countrycodes=mx`
        )
        const data = await res.json()
        setGeoResults(Array.isArray(data) ? data : [])
      } catch { setGeoResults([]) }
      finally { setGeoLoading(false) }
    }, 400)
    return () => clearTimeout(t)
  }, [geoQuery, zona, maps.estado])

  function seleccionarColoniaPredefinida(col: typeof COLONIAS[0]) {
    const texto = `${col.label}, ${col.ciudad}, México`
    setDireccion(texto); setGeoQuery(texto)
    setLat(col.lat); setLng(col.lng)
    setZona(col.zona); setGeoResults([])
  }

  function seleccionarUbicacion(r: any) {
    const partes = r.display_name.split(',').slice(0, 4).join(', ').trim()
    setDireccion(partes); setGeoQuery(partes)
    setLat(parseFloat(r.lat)); setLng(parseFloat(r.lon))
    setGeoResults([])
    const z = zonaDesdeTexto(r.display_name)
    if (z) setZona(z)
  }

  function aplicarFicha() {
    if (!ficha.trim()) return
    const r = parsearFicha(ficha)
    if (r.titulo) setTitulo(r.titulo)
    if (r.direccion) { setDireccion(r.direccion); setGeoQuery(r.direccion) }
    if (r.precio) setPrecio(r.precio)
    if (r.m2) setM2(r.m2)
    if (r.m2Terreno) setM2Terreno(r.m2Terreno)
    if (r.recamaras !== null) setRecamaras(r.recamaras)
    if (r.banos !== null) setBanos(r.banos)
    if (r.mediosBanos !== null) setMediosBanos(r.mediosBanos)
    if (r.estacionamientos !== null) setEstacionamientos(r.estacionamientos)
    if (r.tipo) setTipo(r.tipo)
    if (r.operacion) setOperacion(r.operacion)
    setDescripcion(ficha)

    const partes: string[] = []
    if (r.titulo) partes.push(r.titulo)
    if (r.precio) partes.push(`$${parseInt(r.precio).toLocaleString('es-MX')}`)
    if (r.recamaras) partes.push(`${r.recamaras} rec.`)
    if (r.banos) partes.push(`${r.banos} baños`)
    if (r.mediosBanos) partes.push(`${r.mediosBanos} medio baño`)
    if (r.estacionamientos != null) partes.push(`${r.estacionamientos} est.`)
    setFichaMsg(partes.length > 0 ? `✓ Detectado: ${partes.join(' · ')}` : '⚠ No se detectaron campos. Revisa el formato.')
    setMostrarFicha(false)
  }

  function aplicarDatosImportados(d: any) {
    if (!d._soloEspecificaciones) {
      const op = (d.operacion ?? operacion) === 'renta' ? 'Renta' : 'Venta'
      const TIPOS_T: Record<string, string> = { casa: 'Casa', departamento: 'Departamento', terreno: 'Terreno', local: 'Local' }
      const tp = TIPOS_T[d.tipo ?? tipo] ?? 'Propiedad'
      const addr = ((d.direccion ?? direccion) || '').trim()
      if (addr) {
        const partes = addr.split(',').map((p: string) => p.trim()).filter(Boolean)
        const PREFIJOS = /^(fraccionamiento|fracc\.?|colonia|col\.?|barrio|residencial|privada|priv\.?)\s+/i
        const lugar = partes[0].replace(PREFIJOS, '').trim()
        const estado = partes.length > 1 ? partes[partes.length - 1] : ''
        const ubic = estado && estado.toLowerCase() !== lugar.toLowerCase() ? `${lugar}, ${estado}` : lugar
        setTitulo(`${op} de ${tp} en ${ubic}`)
      } else {
        setTitulo(`${op} de ${tp}`)
      }
    }
    if (d.descripcion)  setDescripcion(d.descripcion)
    if (d.precio)       setPrecio(d.precio)
    if (d.direccion && !d._soloEspecificaciones) { setDireccion(d.direccion); setGeoQuery(d.direccion) }
    // Coordenadas del mapa que trae la propia ficha (EasyBroker y otros) — más
    // precisas que geocodificar el texto de la dirección, que solo ubica la
    // colonia. Si no vienen, se deja el flujo de siempre (buscar en el mapa).
    if (d.lat != null && d.lng != null) { setLat(d.lat); setLng(d.lng) }
    if (d.recamaras  != null) setRecamaras(d.recamaras)
    if (d.banos      != null) setBanos(d.banos)
    if (d.mediosBanos != null) setMediosBanos(d.mediosBanos)
    if (d.estacionamientos != null) setEstacionamientos(d.estacionamientos)
    if (d.m2)        setM2(d.m2)
    if (d.m2Terreno) setM2Terreno(d.m2Terreno)
    if (d.tipo)      setTipo(d.tipo)
    if (d.operacion) setOperacion(d.operacion)
    if (d.zona)      setZona(d.zona)
    if (d.modelo)    setModeloDesarrollo(d.modelo)
    if (d.imagenes?.length > 0) agregarUris(d.imagenes)
  }

  function aplicarModeloVinte(modelo: any) {
    setModeloVinteSeleccionado(modelo.nombre)
    aplicarDatosImportados({
      _soloEspecificaciones: true,
      precio: modelo.precio > 0 ? String(modelo.precio) : '',
      recamaras: modelo.recamaras,
      banos: modelo.banos,
      estacionamientos: modelo.estacionamientos,
      m2: modelo.m2 ?? '',
      modelo: modelo.nombre,
      imagenes: modelo.imagenes,
    })
    const partes: string[] = [modelo.nombre]
    if (modelo.precio) partes.push(`$${parseInt(modelo.precio).toLocaleString('es-MX')}`)
    if (modelo.recamaras) partes.push(`${modelo.recamaras} rec.`)
    if (modelo.banos) partes.push(`${modelo.banos} baños`)
    if (modelo.m2) partes.push(`${modelo.m2} m²`)
    if (modelo.imagenes?.length) partes.push(`${modelo.imagenes.length} fotos`)
    setImportMsg(`✓ Modelo ${partes.join(' · ')}`)
  }

  async function importarDesdeUrl(pastedHtml?: string) {
    const url = urlImport.trim()
    if (!pastedHtml && (!url || !/^https?:\/\//.test(url))) {
      setImportMsg('⚠ Pega un URL válido (empieza con https://)')
      return
    }
    setImportando(true)
    setImportMsg(pastedHtml ? 'Procesando el código pegado…' : 'Descargando información…')
    setModelosVinte(null)
    setModeloVinteSeleccionado(null)
    try {
      const { data, error } = await supabase.functions.invoke('importar-propiedad', {
        body: pastedHtml ? { url, html: pastedHtml } : { url },
      })
      if (error) throw error
      if ((data as any)?.error) throw new Error((data as any).error)
      setMostrarPegar(false)

      // Dos cosas aquí:
      //
      //  · Sólo si es un link de VERDAD. Antes se guardaba el campo tal cual,
      //    y por el flujo de "pegar el código" llegó a quedar la página entera
      //    donde va el link (en nueva-propiedad pasó con dos propiedades, de
      //    56,000 y 82,000 caracteres).
      //  · Si se importó pegando el código, el campo del link va vacío;
      //    entonces se usa el que venga dentro del propio anuncio.
      const linkEscrito = /^https?:\/\//i.test(url) && url.length <= 500 ? url : ''
      setUrlOrigen(linkEscrito || (data as any)?.urlOriginal || '')
      // Fichas que solo dicen "El Marqués, Querétaro": el pin sabe la colonia.
      const d = await completarDireccionConPin(data as any)

      // Vinte: múltiples modelos — mostrar picker, aplicar el primero por defecto
      if (Array.isArray(d._modelos) && d._modelos.length > 1) {
        setModelosVinte(d._modelos)
        aplicarDatosImportados(d)
        aplicarModeloVinte(d._modelos[0])
        setImportMsg(`✓ ${d._desarrollo ?? 'Vinte'} · Selecciona el modelo:`)
        return
      }

      aplicarDatosImportados(d)

      const partes: string[] = []
      if (d.titulo)    partes.push(d.titulo)
      if (d.precio)    partes.push(`$${parseInt(d.precio).toLocaleString('es-MX')}`)
      if (d.recamaras) partes.push(`${d.recamaras} rec.`)
      if (d.banos)     partes.push(`${d.banos} baños`)
      if (d.m2)        partes.push(`${d.m2} m²`)
      if (d.lat != null && d.lng != null) partes.push('📍 ubicación exacta')
      if (d.imagenes?.length) partes.push(`${d.imagenes.length} fotos`)
      setImportMsg(partes.length > 0
        ? `✓ ${partes.join(' · ')}`
        : '⚠ No se detectaron campos. Verifica que el URL sea de una propiedad.')

      if (d.descripcion) {
        setImportMsg(prev => `${prev} · Mejorando con IA…`)
        try {
          await mejorarConDatos(d)
          setImportMsg(prev => prev.replace(' · Mejorando con IA…', ' · Desc. mejorada'))
        } catch {
          setImportMsg(prev => prev.replace(' · Mejorando con IA…', ''))
        }
      }
    } catch (err: any) {
      setImportMsg('✗ Error: ' + (err.message ?? 'No se pudo importar'))
      if (/easybroker\.com/i.test(url) && !pastedHtml) setMostrarPegar(true)
    } finally {
      setImportando(false)
    }
  }

  // Mantener ref sincronizado para evitar closures estancadas
  useEffect(() => { imagenesRef.current = imagenes }, [imagenes])

  // Marcar miniaturas como draggable (web)
  useEffect(() => {
    if (Platform.OS !== 'web') return
    const tid = setTimeout(() => {
      imagenes.forEach((_, index) => {
        const el = document.getElementById(`drag-img-editar-${index}`)
        if (el) {
          el.draggable = true
          el.setAttribute('data-idx', String(index))
          el.querySelectorAll('img').forEach(img => {
            img.draggable = false
            img.style.pointerEvents = 'none'
            img.style.userSelect = 'none'
          })
        }
      })
    }, 300)
    return () => clearTimeout(tid)
  }, [imagenes])

  // Web: pegar imágenes del portapapeles (Ctrl/Cmd+V) las agrega directo.
  useEffect(() => {
    if (Platform.OS !== 'web') return
    const onPaste = (e: ClipboardEvent) => {
      const items = Array.from(e.clipboardData?.items ?? [])
      const files = items
        .filter(it => it.kind === 'file' && it.type.startsWith('image/'))
        .map(it => it.getAsFile())
        .filter((f): f is File => !!f)
      if (files.length === 0) return
      e.preventDefault()
      agregarUris(files.map(f => URL.createObjectURL(f)))
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  }, [])

  // Zona para soltar archivos nuevos
  useEffect(() => {
    if (Platform.OS !== 'web') return
    let cleanup: (() => void) | undefined
    const onDrop = (e: DragEvent) => {
      e.preventDefault()
      setIsDragging(false)
      const files = Array.from(e.dataTransfer?.files ?? []) as File[]
      const urls = files.filter(f => f.type.startsWith('image/')).map(f => URL.createObjectURL(f))
      agregarUris(urls)
    }
    const onDragOver = (e: DragEvent) => { e.preventDefault(); setIsDragging(true) }
    const onDragLeave = () => setIsDragging(false)
    function tryAttach() {
      const el = document.getElementById('dropzone-editar')
      if (!el) { setTimeout(tryAttach, 100); return }
      el.addEventListener('drop', onDrop)
      el.addEventListener('dragover', onDragOver)
      el.addEventListener('dragleave', onDragLeave)
      cleanup = () => {
        el.removeEventListener('drop', onDrop)
        el.removeEventListener('dragover', onDragOver)
        el.removeEventListener('dragleave', onDragLeave)
      }
    }
    tryAttach()
    return () => cleanup?.()
  }, [])

  // Reordenamiento por arrastre entre miniaturas
  useEffect(() => {
    if (Platform.OS !== 'web') return
    const onDragStart = (e: DragEvent) => {
      const target = (e.target as HTMLElement).closest('[data-idx]') as HTMLElement | null
      if (target) dragIdxRef.current = parseInt(target.dataset.idx ?? '-1')
    }
    const onDragOver = (e: DragEvent) => {
      e.preventDefault()
      const target = (e.target as HTMLElement).closest('[data-idx]') as HTMLElement | null
      if (target) setDragOverIdx(parseInt(target.dataset.idx ?? '-1'))
    }
    const onDragEnd = () => { dragIdxRef.current = null; setDragOverIdx(null) }
    const onDrop = (e: DragEvent) => {
      e.preventDefault()
      if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
        const files = Array.from(e.dataTransfer.files) as File[]
        const urls = files.filter(f => f.type.startsWith('image/')).map(f => URL.createObjectURL(f))
        agregarUris(urls)
        dragIdxRef.current = null; setDragOverIdx(null)
        return
      }
      const target = (e.target as HTMLElement).closest('[data-idx]') as HTMLElement | null
      if (!target) return
      const toIdx = parseInt(target.dataset.idx ?? '-1')
      const fromIdx = dragIdxRef.current
      if (fromIdx === null || fromIdx === toIdx || toIdx < 0) return
      const arr = [...imagenesRef.current]
      const [moved] = arr.splice(fromIdx, 1)
      arr.splice(toIdx, 0, moved)
      setImagenes(arr)
      dragIdxRef.current = null; setDragOverIdx(null)
    }
    let container: HTMLElement | null = null
    let timerId: ReturnType<typeof setTimeout> | null = null
    function tryAttachGrid() {
      container = document.getElementById('drag-grid-editar')
      if (!container) { timerId = setTimeout(tryAttachGrid, 100); return }
      container.addEventListener('dragstart', onDragStart)
      container.addEventListener('dragover', onDragOver)
      container.addEventListener('dragend', onDragEnd)
      container.addEventListener('drop', onDrop)
    }
    tryAttachGrid()
    return () => {
      if (timerId) clearTimeout(timerId)
      if (container) {
        container.removeEventListener('dragstart', onDragStart)
        container.removeEventListener('dragover', onDragOver)
        container.removeEventListener('dragend', onDragEnd)
        container.removeEventListener('drop', onDrop)
      }
    }
  }, [imagenes.length])

  function handleFileInput(e: any) {
    const files: File[] = Array.from(e.target?.files ?? [])
    const urls = files.filter((f: File) => f.type.startsWith('image/')).map((f: File) => URL.createObjectURL(f))
    agregarUris(urls)
    if (e.target) e.target.value = '' // permite volver a elegir el mismo archivo
  }

  async function seleccionarImagenes() {
    if (Platform.OS !== 'web') {
      const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync()
      if (status !== 'granted') {
        Alert.alert('Permiso requerido', 'Necesitamos acceso a tu galería.')
        return
      }
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: true,
      quality: 0.7,
    })
    if (!result.canceled) {
      agregarUris(result.assets.map((a) => a.uri))
    }
  }

  async function mejorarConDatos(d?: {
    titulo?: string; descripcion?: string; precio?: string; direccion?: string
    tipo?: string; operacion?: string; recamaras?: number | null; banos?: number | null
    mediosBanos?: number | null; m2?: string; m2Terreno?: string; estacionamientos?: number | null; modelo?: string
  }): Promise<void> {
    setMejorando(true)
    setMejorandoMsg('')
    try {
      const body = {
        titulo:           d?.titulo           != null ? d.titulo           : titulo,
        direccion:        d?.direccion        != null ? d.direccion        : direccion,
        precio:           d?.precio           != null ? d.precio           : precio,
        descripcion:      d?.descripcion      != null ? d.descripcion      : descripcion,
        tipo:             d?.tipo             != null ? d.tipo             : tipo,
        operacion:        d?.operacion        != null ? d.operacion        : operacion,
        recamaras:        d?.recamaras        != null ? d.recamaras        : recamaras,
        banos:            d?.banos            != null ? d.banos            : banos,
        mediosBanos:      d?.mediosBanos      != null ? d.mediosBanos      : mediosBanos,
        m2:               d?.m2               != null ? d.m2               : m2,
        m2Terreno:        d?.m2Terreno        != null ? d.m2Terreno        : m2Terreno,
        estacionamientos: d?.estacionamientos != null ? d.estacionamientos : estacionamientos,
        modelo:           d?.modelo           != null ? d.modelo           : modeloDesarrollo,
      }
      const { data, error } = await supabase.functions.invoke('mejorar-descripcion', { body })
      if (error) {
        let msg = error.message ?? String(error)
        try {
          const ctx = (error as any).context
          if (ctx?.json) {
            const b = await ctx.json()
            if (b?.error) msg = b.error
          }
        } catch {}
        throw new Error(msg)
      }
      if ((data as any)?.error) throw new Error((data as any).error)
      if (!data?.texto) throw new Error('La IA no devolvió texto. Intenta de nuevo.')
      const quitadas: string[] = Array.isArray((data as any)?.quitadas) ? (data as any).quitadas : []
      setTextoAntesDeIA(body.descripcion ?? '')
      setDescripcion(data.texto)
      setMejorandoMsg(quitadas.length
        ? `✓ Descripción mejorada. Se quitaron ${quitadas.length} línea${quitadas.length > 1 ? 's' : ''} que la IA agregó sin que estuvieran en tu texto.`
        : '✓ Descripción mejorada')
    } catch (err: any) {
      const msg: string = err.message || 'Error al mejorar con IA'
      setMejorandoMsg('✗ ' + msg)
      throw err
    } finally {
      setMejorando(false)
    }
  }

  async function handleMejorarDescripcion() {
    try { await mejorarConDatos() } catch { /* error ya visible en mejorandoMsg */ }
  }

  async function pickVideo() {
    const result = await DocumentPicker.getDocumentAsync({ type: 'video/*', copyToCacheDirectory: true })
    if (result.canceled || !result.assets?.[0]) return
    await usarVideo(result.assets[0] as any)
  }

  async function usarVideo(a: { uri: string; name: string; mimeType?: string; size?: number; file?: File }) {
    let elegido = { uri: a.uri, name: a.name, mimeType: a.mimeType ?? 'video/mp4' }
    let peso = a.size ?? 0
    // En web se comprime a 720p antes de subir (lib/comprimir-video.web.ts).
    const archivo: File | undefined = a.file
    if (archivo) {
      setComprimiendo(0)
      const r = await comprimirVideo(archivo, setComprimiendo)
      setComprimiendo(null)
      if (r) {
        elegido = { uri: r.uri, name: a.name.replace(/\.[^.]+$/, '') + '.mp4', mimeType: 'video/mp4' }
        peso = r.peso
      }
    }
    if (!videoDentroDelLimite(peso)) return
    setVideoFile(elegido)
  }

  async function subirVideoPropiedad(): Promise<string | null> {
    if (!videoFile) return null
    setSubiendoVideo(true)
    try {
      const ext = videoFile.name.split('.').pop() ?? 'mp4'
      const filePath = `${id}/video.${ext}`
      const { cuerpo } = await leerArchivo(videoFile.uri)
      const { error } = await supabase.storage
        .from('propiedades-videos')
        .upload(filePath, cuerpo, { contentType: videoFile.mimeType, upsert: true })
      if (error) throw error
      const { data } = supabase.storage.from('propiedades-videos').getPublicUrl(filePath)
      return data.publicUrl
    } finally {
      setSubiendoVideo(false)
    }
  }

  async function subirImagen(
    uri: string, propiedadId: string, orden: number,
  ): Promise<{ url: string; thumbUrl: string | null }> {
    // URLs externas (importadas desde portal): guardar directo, sin re-subir.
    if (/^https?:\/\//.test(uri)) return { url: uri, thumbUrl: null }

    const ts = Date.now()
    const { cuerpo, mimeType } = await leerArchivo(uri)
    const ext = mimeType.split('/')[1]?.split(';')[0] ?? 'jpg'

    // Subir original
    const filePath = `${propiedadId}/${ts}_${orden}.${ext}`
    const { error } = await supabase.storage
      .from('propiedades')
      .upload(filePath, cuerpo, { contentType: mimeType, upsert: true })
    if (error) throw error
    const { data: pub } = supabase.storage.from('propiedades').getPublicUrl(filePath)

    // Generar y subir thumbnail (400px ancho, 70% calidad)
    let thumbUrl: string | null = null
    try {
      const manipResult = await ImageManipulator.manipulateAsync(
        uri,
        [{ resize: { width: 400 } }],
        { compress: 0.7, format: ImageManipulator.SaveFormat.JPEG },
      )
      const { cuerpo: thumbCuerpo } = await leerArchivo(manipResult.uri)
      const thumbPath = `thumbs/${propiedadId}/${ts}_${orden}.jpg`
      const { error: thumbError } = await supabase.storage
        .from('propiedades')
        .upload(thumbPath, thumbCuerpo, { contentType: 'image/jpeg', upsert: true })
      if (!thumbError) {
        const { data: thumbPub } = supabase.storage.from('propiedades').getPublicUrl(thumbPath)
        thumbUrl = thumbPub.publicUrl
      }
    } catch {
      // Si falla el thumb no bloqueamos el guardado — la imagen original funciona de fallback
    }

    // La foto de portada (orden 0) también se sube como JPG a wa/<id>.jpg:
    // es la que usa el carrusel de WhatsApp de la campaña mensual, que no
    // acepta WebP. Si falla, no bloquea el guardado de la propiedad.
    if (orden === 0) {
      subirCopiaWa(uri, propiedadId).catch(() => {})
    }

    return { url: pub.publicUrl, thumbUrl }
  }

  async function subirCopiaWa(uri: string, propiedadId: string): Promise<void> {
    const manip = await ImageManipulator.manipulateAsync(
      uri,
      [{ resize: { width: 1600 } }],
      { compress: 0.8, format: ImageManipulator.SaveFormat.JPEG },
    )
    const { cuerpo } = await leerArchivo(manip.uri)
    const { error } = await supabase.storage
      .from('propiedades')
      .upload(`wa/${propiedadId}.jpg`, cuerpo, { contentType: 'image/jpeg', upsert: true })
    if (error) throw error
  }

  async function handleGuardar() {
    if (!titulo.trim() || !direccion.trim()) {
      Alert.alert('Error', 'El título y la dirección son obligatorios.')
      return
    }
    const precioNum = leerPrecio(precio)
    if (precio && isNaN(precioNum!)) {
      Alert.alert('Error', 'El precio debe ser un número válido.')
      return
    }
    const m2Num = m2 ? parseFloat(m2) : null
    if (m2 && isNaN(m2Num!)) {
      Alert.alert('Error', 'Los m² deben ser un número válido.')
      return
    }
    const m2TerrenoNum = m2Terreno ? parseFloat(m2Terreno) : null
    if (m2Terreno && isNaN(m2TerrenoNum!)) {
      Alert.alert('Error', 'Los m² de terreno deben ser un número válido.')
      return
    }

    setGuardando(true)
    try {
      const { data: filaActualizada, error: errorUpdate } = await supabase
        .from('propiedades')
        .update({
          titulo: titulo.trim(),
          descripcion: descripcion.trim() || null,
          precio: precioNum,
          direccion: direccion.trim(),
          operacion,
          amueblada: operacion === 'renta' && amueblada != null ? amueblada === 'si' : null,
          tipo,
          estado,
          zona: zona ?? null,
          recamaras,
          banos,
          medios_banos: mediosBanos ?? 0,
          m2: m2Num,
          m2_terreno: m2TerrenoNum,
          estacionamientos,
          asesor_id: asesorId,
          exclusiva,
          directa,
          lona_contactada: lonaContactada,
          es_constructora: esConstructora,
          nombre_constructora: esConstructora ? nombreConstructora.trim() || null : null,
          es_inventario: esInventario,
          inventario_seccion: esInventario ? (inventarioSeccion.trim() || null) : null,
          url_origen: urlOrigen.trim() || null,
          lat: lat ?? null,
          lng: lng ?? null,
          video_url: videoFile ? await subirVideoPropiedad() : videoUrl,
        })
        .eq('id', id)
        .select('id')
      if (errorUpdate) throw errorUpdate
      if (!filaActualizada || filaActualizada.length === 0) {
        throw new Error('No se guardó la propiedad. Verifica los permisos de edición en Supabase (RLS UPDATE en tabla propiedades).')
      }

      // Si es una constructora nueva (no estaba en el selector), se registra
      // también en la tabla `constructoras` para poder configurarle el
      // teléfono de contacto después.
      if (esConstructora && nombreConstructora.trim()) {
        await supabase.from('constructoras')
          .upsert({ nombre: nombreConstructora.trim() }, { onConflict: 'nombre', ignoreDuplicates: true })
      }

      if (imagenesEliminar.length > 0) {
        const { data: borradas, error } = await supabase
          .from('propiedad_imagenes')
          .delete()
          .in('id', imagenesEliminar)
          .select('id')
        if (error) throw error
        if ((borradas?.length ?? 0) < imagenesEliminar.length) {
          throw new Error('No se pudieron eliminar las imágenes. Verifica los permisos (RLS DELETE en propiedad_imagenes).')
        }
      }

      const opsImagenes: Promise<void>[] = []
      for (let i = 0; i < imagenes.length; i++) {
        const item = imagenes[i]
        const orden = i
        if (item.esExistente) {
          if (item.modificada) {
            opsImagenes.push((async () => {
              const { url, thumbUrl } = await subirImagen(item.uri, id, orden)
              const { error } = await supabase.from('propiedad_imagenes')
                .update({ url, thumb_url: thumbUrl, orden }).eq('id', item.id)
              if (error) throw error
            })())
          } else if (item.ordenOriginal !== orden) {
            opsImagenes.push((async () => {
              const { error } = await supabase.from('propiedad_imagenes').update({ orden }).eq('id', item.id)
              if (error) throw error
            })())
          }
        } else {
          opsImagenes.push((async () => {
            const { url, thumbUrl } = await subirImagen(item.uri, id, orden)
            const { error } = await supabase.from('propiedad_imagenes')
              .insert({ propiedad_id: id, url, thumb_url: thumbUrl, orden })
            if (error) throw error
          })())
        }
      }
      if (opsImagenes.length > 0) await Promise.all(opsImagenes)

      setGuardadoOk(true)
      setTimeout(() => {
        router.canGoBack() ? router.back() : router.replace('/(admin)/propiedades')
      }, 1500)
    } catch (err: any) {
      Alert.alert('Error', err.message || 'No se pudo actualizar la propiedad.')
    } finally {
      setGuardando(false)
    }
  }

  async function eliminarPropiedad() {
    const run = async () => {
      setBorrando(true)
      // Primero las imágenes (FK), luego la propiedad
      const { error: errImgs } = await supabase.from('propiedad_imagenes').delete().eq('propiedad_id', id)
      if (errImgs) {
        setBorrando(false)
        const m = `No se pudieron borrar las imágenes: ${errImgs.message}`
        Platform.OS === 'web' ? window.alert(m) : Alert.alert('Error', m)
        return
      }
      const { error } = await supabase.from('propiedades').delete().eq('id', id)
      setBorrando(false)
      if (error) {
        const m = `No se pudo borrar la propiedad: ${error.message}`
        Platform.OS === 'web' ? window.alert(m) : Alert.alert('Error', m)
        return
      }
      // Si no, al regresar el catalogo la sigue enseñando: la lista que
      // hay en pantalla viene del cache, no del servidor.
      olvidarPropiedad(id)
      const volver = () => router.canGoBack() ? router.back() : router.replace('/(admin)/propiedades')
      if (Platform.OS === 'web') { window.alert('✓ Propiedad eliminada'); volver() }
      else Alert.alert('✓ Eliminada', 'La propiedad se eliminó correctamente.', [{ text: 'OK', onPress: volver }])
    }
    const msg = `¿Eliminar "${titulo || 'esta propiedad'}"? Esta acción no se puede deshacer.`
    if (Platform.OS === 'web') { if (window.confirm(msg)) run() }
    else Alert.alert('Eliminar propiedad', msg, [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Eliminar', style: 'destructive', onPress: run },
    ])
  }

  if (loading) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: c.bg }}>
        <ActivityIndicator size="large" color="#1a6470" />
      </View>
    )
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView style={[styles.container, { backgroundColor: c.bg }]} keyboardShouldPersistTaps="handled">
        <Text style={styles.screenTitle}>Editar propiedad</Text>

        {/* Anuncio original (de dónde se importó) — link directo, bien visible */}
        {urlOrigen ? (
          <TouchableOpacity
            style={styles.origenBanner}
            activeOpacity={0.7}
            onPress={() => { Platform.OS === 'web' ? window.open(urlOrigen, '_blank') : Linking.openURL(urlOrigen) }}
          >
            <Text style={{ fontSize: 18 }}>🔗</Text>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.origenBannerLbl}>Anuncio original · de dónde se importó</Text>
              <Text style={styles.origenBannerLink} numberOfLines={1}>{urlOrigen}</Text>
            </View>
            <Text style={styles.origenBannerCta}>Abrir ›</Text>
          </TouchableOpacity>
        ) : null}

        {/* Importar desde URL */}
        <View style={[styles.fichaBox, { borderColor: '#c9a84c44', backgroundColor: '#1c1600' }]}>
          <View style={styles.fichaToggle}>
            <Text style={[styles.fichaToggleText, { color: '#c9a84c' }]}>🔗 Importar desde URL</Text>
            <Text style={{ fontSize: 10, color: '#7a5200', fontWeight: '600' }}>EasyBroker · Lamudi · cualquier portal</Text>
          </View>
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
            <TextInput
              style={[styles.input, { flex: 1, marginBottom: 0, backgroundColor: c.input, borderColor: c.inputBorder, color: c.inputText }]}
              placeholder="https://www.easybroker.com/mx/listing/..."
              placeholderTextColor={c.placeholder}
              value={urlImport}
              onChangeText={v => { setUrlImport(v); setImportMsg('') }}
              autoCapitalize="none"
              keyboardType="url"
            />
            <TouchableOpacity
              style={[styles.btnIA, { marginBottom: 0, paddingHorizontal: 14, opacity: importando ? 0.6 : 1, backgroundColor: '#7a4f00' }]}
              onPress={() => importarDesdeUrl()}
              disabled={importando}
            >
              {importando
                ? <ActivityIndicator size="small" color="#fff" />
                : <Text style={styles.btnIAText}>Importar</Text>
              }
            </TouchableOpacity>
          </View>
          {importMsg ? (
            <Text style={[styles.fichaMsg, { color: importMsg.startsWith('✓') ? '#c9a84c' : importMsg.startsWith('✗') ? '#e53935' : '#aaa' }]}>
              {importMsg}
            </Text>
          ) : null}

          {/* Alternativa SIEMPRE disponible: importar pegando el código del anuncio. */}
          <TouchableOpacity onPress={() => setMostrarPegar(v => !v)} style={{ marginTop: 8 }}>
            <Text style={{ fontSize: 12, color: '#c9a84c', fontWeight: '700' }}>
              {mostrarPegar ? '▲ Ocultar' : '📋 ¿El link no jala? Importar pegando el código del anuncio'}
            </Text>
          </TouchableOpacity>
          {mostrarPegar && (
            <View style={{ marginTop: 10, borderTopWidth: 1, borderTopColor: '#c9a84c33', paddingTop: 10 }}>
              <Text style={{ fontSize: 11.5, color: '#c9c9c9', lineHeight: 17, marginBottom: 8 }}>
                1) Abre el anuncio en tu navegador.  2) <Text style={{ fontWeight: '800', color: '#fff' }}>Ctrl+U</Text> (ver código).  3) <Text style={{ fontWeight: '800', color: '#fff' }}>Ctrl+A</Text> y <Text style={{ fontWeight: '800', color: '#fff' }}>Ctrl+C</Text>.  4) Pégalo aquí:
              </Text>
              <TextInput
                style={[styles.input, { backgroundColor: c.input, borderColor: c.inputBorder, color: c.inputText, minHeight: 70, textAlignVertical: 'top' }]}
                placeholder="Pega aquí el código del anuncio…"
                placeholderTextColor={c.placeholder}
                value={htmlPegado}
                onChangeText={setHtmlPegado}
                multiline
              />
              <TouchableOpacity
                style={[styles.btnIA, { marginTop: 8, marginBottom: 0, opacity: (importando || htmlPegado.trim().length < 500) ? 0.5 : 1, backgroundColor: '#1a6470' }]}
                onPress={() => importarDesdeUrl(htmlPegado)}
                disabled={importando || htmlPegado.trim().length < 500}
              >
                {importando ? <ActivityIndicator size="small" color="#fff" /> : <Text style={styles.btnIAText}>Importar del código pegado</Text>}
              </TouchableOpacity>
            </View>
          )}
          {modelosVinte && modelosVinte.length > 1 && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 8 }}>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                {modelosVinte.map((m: any) => {
                  const seleccionado = modeloVinteSeleccionado === m.nombre
                  return (
                    <TouchableOpacity
                      key={m.nombre}
                      onPress={() => aplicarModeloVinte(m)}
                      style={{
                        paddingHorizontal: 12,
                        paddingVertical: 7,
                        borderRadius: 20,
                        backgroundColor: seleccionado ? '#c9a84c' : '#2a2000',
                        borderWidth: 1,
                        borderColor: seleccionado ? '#c9a84c' : '#5a4200',
                      }}
                    >
                      <Text style={{ color: seleccionado ? '#1a1000' : '#c9a84c', fontWeight: '600', fontSize: 13 }}>
                        {m.nombre}
                      </Text>
                      {m.precio > 0 && (
                        <Text style={{ color: seleccionado ? '#3a2800' : '#7a6030', fontSize: 10, marginTop: 1 }}>
                          ${parseInt(m.precio).toLocaleString('es-MX')}
                        </Text>
                      )}
                    </TouchableOpacity>
                  )
                })}
              </View>
            </ScrollView>
          )}
          {urlOrigen ? (
            <View style={{ marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <Text style={{ fontSize: 11, color: '#7a5200', fontWeight: '700' }}>FUENTE:</Text>
              <TouchableOpacity
                style={{ flex: 1, minWidth: 0 }}
                onPress={() => { Platform.OS === 'web' ? window.open(urlOrigen, '_blank') : Linking.openURL(urlOrigen) }}
              >
                <Text style={{ fontSize: 12, color: '#c9a84c', textDecorationLine: 'underline' }} numberOfLines={1}>
                  {urlOrigen}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => setUrlOrigen('')} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                <Text style={{ fontSize: 12, color: '#e53935', fontWeight: '700' }}>Quitar</Text>
              </TouchableOpacity>
            </View>
          ) : null}
        </View>

        {/* Importar desde ficha */}
        <View style={styles.fichaBox}>
          <TouchableOpacity style={styles.fichaToggle} onPress={() => setMostrarFicha(v => !v)}>
            <Text style={styles.fichaToggleText}>📋 Importar desde ficha</Text>
            <Text style={styles.fichaChevron}>{mostrarFicha ? '▲' : '▼'}</Text>
          </TouchableOpacity>
          {fichaMsg ? <Text style={styles.fichaMsg}>{fichaMsg}</Text> : null}
          {mostrarFicha && (
            <View style={{ marginTop: 8 }}>
              <TextInput
                style={[styles.input, { height: 130, paddingTop: 10, backgroundColor: c.input, borderColor: c.inputBorder, color: c.inputText }]}
                placeholder={'Pega aquí la ficha completa de la propiedad y detectaremos automáticamente:\ntítulo, precio, m², recámaras, baños, estacionamientos...'}
                placeholderTextColor={c.placeholder}
                value={ficha}
                onChangeText={setFicha}
                multiline
                textAlignVertical="top"
              />
              <TouchableOpacity style={[styles.btnIA, { marginTop: 8, alignSelf: 'flex-start', paddingHorizontal: 14, paddingVertical: 8 }]} onPress={aplicarFicha}>
                <Text style={styles.btnIAText}>✦ Detectar y rellenar campos</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>

        <Text style={styles.label}>Imágenes {Platform.OS === 'web' && imagenes.length > 1 ? <Text style={{ fontSize: 11, color: '#aaa', fontWeight: '400' }}> · arrastra para reordenar</Text> : null}</Text>
        {imagenes.length > 0 && (
          Platform.OS === 'web' ? (
            <View nativeID="drag-grid-editar" style={styles.miniaturasGrid}>
              {imagenes.map((item, index) => (
                <View
                  key={item.key}
                  nativeID={`drag-img-editar-${index}`}
                  style={[styles.miniatura, dragOverIdx === index && { opacity: 0.5, borderWidth: 2, borderColor: '#1a6470', borderRadius: 10 }]}
                >
                  <Image source={{ uri: thumb(item.uri, { width: 200, quality: 60 }) }} style={{ width: 100, height: 100, borderRadius: 10 }} />
                  <TouchableOpacity style={styles.miniaturaQuitar} onPress={() => quitarImagen(item)}>
                    <Text style={styles.miniaturaQuitarText}>✕</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.miniaturaZoom} onPress={() => setVerImagen(item.uri)}>
                    <Text style={styles.miniaturaZoomText}>🔍</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={[styles.miniaturaCensura, { left: 26 }]} onPress={() => setCensurando(item)}>
                    <Text style={styles.miniaturaCensuraText}>🔲</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.miniaturaIA} onPress={() => mejorarImagen(item)} disabled={!!mejorandoKey}>
                    <Text style={styles.miniaturaIAText}>✨</Text>
                  </TouchableOpacity>
                  {mejorandoKey === item.key && (
                    <View style={styles.miniaturaCargando}><ActivityIndicator color="#fff" /></View>
                  )}
                  <View style={styles.miniaturaDragHandle}>
                    <Text style={{ color: '#fff', fontSize: 12 }}>⠿</Text>
                  </View>
                  <View style={styles.miniaturaNro}>
                    <Text style={{ color: '#fff', fontSize: 10, fontWeight: '700' }}>{index + 1}</Text>
                  </View>
                </View>
              ))}
            </View>
          ) : (
            <FlatList
              data={imagenes}
              horizontal
              keyExtractor={(item) => item.key}
              showsHorizontalScrollIndicator={false}
              style={{ marginBottom: 10 }}
              renderItem={({ item }) => (
                <TouchableOpacity style={styles.miniatura} activeOpacity={0.85} onPress={() => setVerImagen(item.uri)}>
                  <Image source={{ uri: thumb(item.uri, { width: 200, quality: 60 }) }} style={styles.miniaturaImg} />
                  <TouchableOpacity style={styles.miniaturaQuitar} onPress={() => quitarImagen(item)}>
                    <Text style={styles.miniaturaQuitarText}>✕</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.miniaturaCensura} onPress={() => setCensurando(item)}>
                    <Text style={styles.miniaturaCensuraText}>🔲</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.miniaturaIA} onPress={() => mejorarImagen(item)} disabled={!!mejorandoKey}>
                    <Text style={styles.miniaturaIAText}>✨</Text>
                  </TouchableOpacity>
                  {mejorandoKey === item.key && (
                    <View style={styles.miniaturaCargando}><ActivityIndicator color="#fff" /></View>
                  )}
                  <View style={styles.miniaturaZoom}>
                    <Text style={styles.miniaturaZoomText}>🔍</Text>
                  </View>
                </TouchableOpacity>
              )}
            />
          )
        )}
        {/* Video de la propiedad */}
        <Text style={[styles.label, { marginTop: 8 }]}>Video de la propiedad</Text>
        {videoUrl && !videoFile && (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 8 }}>
            <Text style={{ fontSize: 13, color: '#1a6470', flex: 1 }} numberOfLines={1}>🎬 Video actual guardado</Text>
            <TouchableOpacity onPress={() => setVideoUrl(null)}>
              <Text style={{ fontSize: 12, color: '#ef4444' }}>✕ Quitar</Text>
            </TouchableOpacity>
          </View>
        )}
        <TouchableOpacity
          style={[styles.imagenPicker, { backgroundColor: c.card, borderColor: videoFile ? '#1a6470' : c.border, minHeight: 52 }]}
          onPress={pickVideo}
          disabled={subiendoVideo || comprimiendo != null}
          ref={zonaVideo.ref as any}
        >
          <Text style={[styles.imagenPickerText, { color: videoFile ? '#1a6470' : c.textMute }]}>
            {zonaVideo.encima ? '⬇️ Suelta el video aquí' : comprimiendo != null ? `⏳ Comprimiendo video… ${Math.round(comprimiendo * 100)}%` : subiendoVideo ? '⏳ Subiendo video…' : videoFile ? `🎬 ${videoFile.name}` : videoUrl ? '🎬 Reemplazar video (o arrastra uno aquí)' : Platform.OS === 'web' ? '🎬 Agregar video (o arrástralo aquí)' : '🎬 Agregar video (opcional)'}
          </Text>
        </TouchableOpacity>
        {videoFile && (
          <TouchableOpacity onPress={() => setVideoFile(null)} style={{ alignSelf: 'flex-end', marginTop: 4, marginBottom: 4 }}>
            <Text style={{ fontSize: 12, color: '#ef4444' }}>✕ Quitar video nuevo</Text>
          </TouchableOpacity>
        )}

        {Platform.OS === 'web' ? (
          <View nativeID="dropzone-editar" style={[styles.imagenPicker, { backgroundColor: c.card, borderColor: isDragging ? '#1a6470' : c.border }, isDragging && styles.imagenPickerDragging]}>
            {/* @ts-ignore */}
            <input
              type="file"
              accept="image/*"
              multiple
              onChange={handleFileInput}
              style={{ position: 'absolute', width: '100%', height: '100%', opacity: 0, cursor: 'pointer' }}
            />
            <Text style={[styles.imagenPickerText, { color: c.textMute }]}>
              {isDragging ? '📂 Suelta las fotos aquí' : '📁 Arrastra, haz clic o pega (Ctrl+V) para agregar fotos'}
            </Text>
          </View>
        ) : (
          <TouchableOpacity style={[styles.imagenPicker, { backgroundColor: c.card, borderColor: c.border }]} onPress={seleccionarImagenes}>
            <Text style={[styles.imagenPickerText, { color: c.textMute }]}>+ Agregar fotos</Text>
          </TouchableOpacity>
        )}

        <Text style={styles.label}>Título *</Text>
        <TextInput
          style={[styles.input, { backgroundColor: c.input, borderColor: c.inputBorder, color: c.inputText }]}
          placeholder="Ej. Casa en Venta en Juriquilla"
          value={titulo}
          onChangeText={setTitulo}
          maxLength={100}
        />

        <Text style={styles.label}>Dirección *</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 4 }}>
          <TextInput
            style={[styles.input, { flex: 1, marginBottom: 0, backgroundColor: c.input, borderColor: lat ? '#22a35e' : c.inputBorder, color: c.inputText }]}
            placeholder="Ej. Corregidora, Querétaro — o pega un link de Google Maps"
            value={geoQuery}
            onChangeText={v => {
              setGeoQuery(v); setDireccion(v)
              // El punto que vino de un link no se pierde al escribirle el
              // nombre (ver nueva-propiedad para el porque).
              if (maps.estado !== 'ok' && !extraerLinkMaps(v)) { setLat(null); setLng(null) }
              if (!v.trim()) { setLat(null); setLng(null); setMaps({ estado: 'no', msg: '' }) }
              else if (maps.estado === 'error' && !extraerLinkMaps(v)) setMaps({ estado: 'no', msg: '' })
              const z = zonaDesdeTexto(v); if (z) setZona(z)
            }}
            maxLength={200}
          />
          {geoLoading && <ActivityIndicator size="small" color="#1976D2" style={{ marginLeft: 8 }} />}
        </View>
        {geoLoading && <Text style={{ fontSize: 11, color: '#1976D2', marginBottom: 4 }}>🔍 Buscando...</Text>}
        {lat !== null && maps.estado !== 'ok' && <Text style={{ fontSize: 11, color: '#22a35e', marginBottom: 8 }}>✓ Ubicación confirmada en el mapa</Text>}
        {maps.estado !== 'no' && (
          <Text style={{ fontSize: 11.5, lineHeight: 16, marginBottom: 8, fontWeight: '700',
                         color: maps.estado === 'ok' ? '#22a35e' : maps.estado === 'error' ? '#e5a50a' : c.textMute }}>
            {maps.estado === 'leyendo' ? '📍 ' : maps.estado === 'ok' ? '✓ ' : '⚠ '}{maps.msg}
          </Text>
        )}

        {coloniasSugeridas.length > 0 && (
          <View style={{ borderRadius: 8, borderWidth: 1, borderColor: '#22a35e', marginBottom: 8, overflow: 'hidden' }}>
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
          <View style={{ borderRadius: 8, borderWidth: 1, borderColor: '#1976D2', marginBottom: 12, overflow: 'hidden' }}>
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

        <Text style={styles.label}>Operación</Text>
        <PillSelector
          options={[{ value: 'venta', label: 'Venta' }, { value: 'renta', label: 'Renta' }]}
          value={operacion}
          onChange={setOperacion}
        />

        {operacion === 'renta' && (
          <>
            <Text style={styles.label}>¿Amueblada?</Text>
            <PillSelector
              options={[{ value: 'si', label: '🛋️ Amueblada' }, { value: 'no', label: 'Sin amueblar' }]}
              value={amueblada}
              onChange={setAmueblada}
            />
          </>
        )}

        <Text style={styles.label}>Tipo</Text>
        <PillSelector
          options={[
            { value: 'casa', label: 'Casa' },
            { value: 'departamento', label: 'Departamento' },
            { value: 'local', label: 'Local' },
            { value: 'terreno', label: 'Terreno' },
          ]}
          value={tipo}
          onChange={setTipo}
        />

        <Text style={styles.label}>Estado</Text>
        <PillSelector
          options={[
            { value: 'disponible', label: 'Disponible' },
            { value: 'vendida', label: 'Vendida' },
            { value: 'rentada', label: 'Rentada' },
            { value: 'borrador', label: '📝 Borrador (sin precio)' },
          ]}
          value={estado}
          onChange={setEstado}
        />
        {estado === 'borrador' && (
          <Text style={styles.hint}>
            No va a aparecer en el feed de los prospectadores hasta que le pongas precio — en cuanto lo captures y guardes, se pasa sola a "Disponible".
          </Text>
        )}

        <Text style={styles.label}>Zona</Text>
        <PillSelector
          options={[
            { value: 'queretaro', label: 'Querétaro' },
            { value: 'monterrey', label: 'Monterrey' },
            { value: 'puebla', label: 'Puebla' },
            { value: 'otra', label: 'Otra…' },
          ]}
          value={zonaEsOtra ? 'otra' : zona}
          onChange={(v) => {
            if (v === 'otra') setZona('')
            else setZona(zona === v ? null : v)
          }}
        />
        {zonaEsOtra && (
          <TextInput
            style={[styles.input, { backgroundColor: c.input, borderColor: c.inputBorder, color: c.inputText }]}
            value={zona ?? ''}
            onChangeText={setZona}
            placeholder="Escribe la zona (ej. Guadalajara, CDMX...)"
            placeholderTextColor={c.placeholder}
            autoCapitalize="words"
          />
        )}

        <View style={styles.dosColumnas}>
          <View style={{ flex: 1 }}>
            <Text style={styles.label}>Recámaras</Text>
            <DropdownModal options={opcionesConteo(...RECAMARAS_RANGO, recamaras)} value={recamaras} onChange={setRecamaras} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.label}>Baños completos</Text>
            <DropdownModal options={opcionesConteo(...BANOS_RANGO, banos)} value={banos} onChange={setBanos} />
          </View>
        </View>
        <View style={styles.dosColumnas}>
          <View style={{ flex: 1 }}>
            <Text style={styles.label}>Medios baños</Text>
            <DropdownModal options={opcionesConteo(...MEDIOS_BANOS_RANGO, mediosBanos)} value={mediosBanos} onChange={setMediosBanos} />
          </View>
          <View style={{ flex: 1 }} />
        </View>

        <View style={styles.dosColumnas}>
          <View style={{ flex: 1 }}>
            <Text style={styles.label}>M² construcción</Text>
            <TextInput
              style={[styles.input, { backgroundColor: c.input, borderColor: c.inputBorder, color: c.inputText }]}
              placeholder="Ej. 120"
              value={m2}
              onChangeText={setM2}
              keyboardType="decimal-pad"
              maxLength={10}
            />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.label}>M² terreno</Text>
            <TextInput
              style={[styles.input, { backgroundColor: c.input, borderColor: c.inputBorder, color: c.inputText }]}
              placeholder="Ej. 200"
              value={m2Terreno}
              onChangeText={setM2Terreno}
              keyboardType="decimal-pad"
              maxLength={10}
            />
          </View>
        </View>
        <View style={styles.dosColumnas}>
          <View style={{ flex: 1 }}>
            <Text style={styles.label}>Estacionamientos</Text>
            <DropdownModal options={opcionesConteo(...ESTACIONAMIENTOS_RANGO, estacionamientos)} value={estacionamientos} onChange={setEstacionamientos} />
          </View>
          <View style={{ flex: 1 }} />
        </View>

        <Text style={styles.label}>Precio (MXN)</Text>
        <TextInput
          style={[styles.input, { backgroundColor: c.input, borderColor: c.inputBorder, color: c.inputText }]}
          placeholder="Ej. 2500000"
          value={precio}
          onChangeText={setPrecio}
          keyboardType="numeric"
          maxLength={15}
        />

        <View style={styles.labelRow}>
          <Text style={[styles.label, { marginTop: 0, marginBottom: 0 }]}>Descripción</Text>
          <View style={{ flex: 1 }} />
          <TouchableOpacity
            style={styles.btnAmpliar}
            onPress={() => setAmpliado(true)}
            accessibilityLabel="Ampliar la descripción para editarla cómodamente"
          >
            <Ionicons name="expand-outline" size={14} color="#fff" />
            <Text style={styles.btnAmpliarTxt}>Ampliar</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.btnIA} onPress={handleMejorarDescripcion} disabled={mejorando}>
            {mejorando
              ? <ActivityIndicator size="small" color="#fff" />
              : <Text style={styles.btnIAText}>✦ Mejorar con IA</Text>
            }
          </TouchableOpacity>
        </View>
        <TextInput
          style={[styles.input, styles.textArea, { backgroundColor: c.input, borderColor: c.inputBorder, color: c.inputText }]}
          placeholder="Detalles de la propiedad..."
          placeholderTextColor={c.placeholder}
          value={descripcion}
          onChangeText={v => { setDescripcion(v); setMejorandoMsg(''); setTextoAntesDeIA(null) }}
          multiline
          numberOfLines={4}
          maxLength={5000}
          textAlignVertical="top"
        />
        <EditorTextoGrande
          visible={ampliado}
          titulo="Descripción de la propiedad"
          valor={descripcion}
          onCambiar={v => { setDescripcion(v); setMejorandoMsg(''); setTextoAntesDeIA(null) }}
          onCerrar={() => setAmpliado(false)}
          placeholder="Detalles de la propiedad..."
          maxLength={5000}
        />

        {mejorandoMsg ? (
          <Text style={{ fontSize: 12, marginTop: 4, marginBottom: 4, color: mejorandoMsg.startsWith('✓') ? '#4caf50' : '#ef5350' }}>
            {mejorandoMsg}
          </Text>
        ) : null}
        {textoAntesDeIA !== null ? (
          <TouchableOpacity
            style={{ alignSelf: 'flex-start', marginBottom: 6, paddingVertical: 4 }}
            onPress={() => {
              setDescripcion(textoAntesDeIA)
              setTextoAntesDeIA(null)
              setMejorandoMsg('')
            }}
          >
            {/* `c.text` a proposito: es el color de texto del tema, el mismo que
                ya se mide contra este fondo en claro y en oscuro. */}
            <Text style={{ fontSize: 12, fontWeight: '700', color: c.text, textDecorationLine: 'underline' }}>
              Deshacer y volver a mi texto
            </Text>
          </TouchableOpacity>
        ) : null}

        <Text style={styles.label}>Asesor de contacto</Text>
        <AsesorPicker value={asesorId} onChange={setAsesorId} />


        <View style={styles.exclusivaRow}>
          <View>
            <Text style={styles.exclusivaLabel}>Propiedad exclusiva</Text>
            <Text style={styles.exclusivaDesc}>Solo visible para Prospectadores Plus</Text>
          </View>
          <ToggleSwitch
            value={exclusiva}
            onValueChange={setExclusiva}
            trackColor={{ false: '#ddd', true: '#c0392b' }}
            thumbColor="#fff"
          />
        </View>

        <View style={styles.exclusivaRow}>
          <View>
            <Text style={styles.exclusivaLabel}>🎯 Propiedad directa</Text>
            <Text style={styles.exclusivaDesc}>Trato directo con el propietario o desarrollador</Text>
          </View>
          <ToggleSwitch
            value={directa}
            onValueChange={setDirecta}
            trackColor={{ false: '#ddd', true: '#1a6470' }}
            thumbColor="#fff"
          />
        </View>

        <View style={styles.exclusivaRow}>
          <View>
            <Text style={styles.exclusivaLabel}>Lona contactada</Text>
            <Text style={styles.exclusivaDesc}>La propiedad ya fue contactada para colocar lona</Text>
          </View>
          <ToggleSwitch
            value={lonaContactada}
            onValueChange={setLonaContactada}
            trackColor={{ false: '#ddd', true: '#22a35e' }}
            thumbColor="#fff"
          />
        </View>

        <View style={styles.exclusivaRow}>
          <View>
            <Text style={styles.exclusivaLabel}>Propiedad de constructora</Text>
            <Text style={styles.exclusivaDesc}>Desarrollo en construcción o con unidades nuevas</Text>
          </View>
          <ToggleSwitch
            value={esConstructora}
            onValueChange={setEsConstructora}
            trackColor={{ false: '#ddd', true: '#1a6470' }}
            thumbColor="#fff"
          />
        </View>
        {esConstructora && (
          <View style={{ marginTop: 10 }}>
            {constructorasExistentes.length > 0 && (
              <View style={styles.constrChipsRow}>
                {constructorasExistentes.map((nombre) => {
                  const activa = !modoNuevaConstructora && nombreConstructora === nombre
                  return (
                    <TouchableOpacity
                      key={nombre}
                      style={[styles.constrChip, activa && styles.constrChipActive]}
                      onPress={() => { setNombreConstructora(nombre); setModoNuevaConstructora(false) }}
                    >
                      <Text style={[styles.constrChipTxt, activa && styles.constrChipTxtActive]}>{nombre}</Text>
                    </TouchableOpacity>
                  )
                })}
                <TouchableOpacity
                  style={[styles.constrChip, styles.constrChipNueva, modoNuevaConstructora && styles.constrChipActive]}
                  onPress={() => { setModoNuevaConstructora(true); setNombreConstructora('') }}
                >
                  <Text style={[styles.constrChipTxt, modoNuevaConstructora && styles.constrChipTxtActive]}>+ Nueva</Text>
                </TouchableOpacity>
              </View>
            )}
            {(modoNuevaConstructora || constructorasExistentes.length === 0) && (
              <TextInput
                style={[styles.input, { backgroundColor: c.input, borderColor: c.inputBorder, color: c.inputText, marginTop: constructorasExistentes.length > 0 ? 8 : 0 }]}
                placeholder="Nombre de la constructora"
                value={nombreConstructora}
                onChangeText={setNombreConstructora}
                autoCapitalize="words"
              />
            )}
            <TouchableOpacity style={{ marginTop: 8 }} onPress={() => router.push({ pathname: '/(admin)/constructoras', params: { vista: 'contactos' } })}>
              <Text style={{ fontSize: 12, color: '#1a6470', fontWeight: '600' }}>📞 Administrar teléfonos de constructoras →</Text>
            </TouchableOpacity>
          </View>
        )}

        <View style={[styles.exclusivaRow, { borderColor: '#c9a84c', borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, backgroundColor: '#fffbf0' }]}>
          <View style={{ flex: 1, paddingRight: 8 }}>
            <Text style={styles.exclusivaLabel}>📦 Guardar en Inventario</Text>
            <Text style={styles.exclusivaDesc}>No se publica al catálogo. Es una opción en seguimiento (no visible para prospectadores).</Text>
          </View>
          <ToggleSwitch
            value={esInventario}
            onValueChange={setEsInventario}
            trackColor={{ false: '#ddd', true: '#c9a84c' }}
            thumbColor="#fff"
          />
        </View>
        {esInventario && (
          <View>
            {seccionesExistentes.length > 0 && (
              <>
                <Text style={[styles.exclusivaDesc, { marginTop: 8, marginBottom: 6 }]}>Elige una sección existente o escribe una nueva abajo:</Text>
                <View style={styles.seccionChips}>
                  {seccionesExistentes.map((sec) => {
                    const activa = inventarioSeccion.trim().toLowerCase() === sec.toLowerCase()
                    return (
                      <TouchableOpacity
                        key={sec}
                        style={[styles.seccionChip, activa && styles.seccionChipActiva]}
                        onPress={() => setInventarioSeccion(activa ? '' : sec)}
                      >
                        <Text style={[styles.seccionChipTxt, activa && styles.seccionChipTxtActiva]}>{sec}</Text>
                      </TouchableOpacity>
                    )
                  })}
                </View>
              </>
            )}
            <TextInput
              style={[styles.input, { backgroundColor: c.input, borderColor: c.inputBorder, color: c.inputText, marginTop: 8 }]}
              placeholder="Sección del inventario (ej. Lonas Taray Club)"
              value={inventarioSeccion}
              onChangeText={setInventarioSeccion}
              autoCapitalize="words"
            />
          </View>
        )}

        {guardadoOk && (
          <View style={styles.successBanner}>
            <Text style={styles.successText}>✓ Cambios guardados correctamente</Text>
          </View>
        )}

        <TouchableOpacity
          style={[styles.button, (guardando || guardadoOk) && styles.buttonDisabled]}
          onPress={handleGuardar}
          disabled={guardando || guardadoOk}
        >
          {guardando ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>Guardar cambios</Text>}
        </TouchableOpacity>

        {/* Publicar en portales (solo admin). Guarda tus cambios primero. */}
        {esAdmin && (
          <>
            <TouchableOpacity
              style={[styles.ebButton, publicandoEb && styles.buttonDisabled]}
              onPress={publicarEasyBroker}
              disabled={publicandoEb || guardando}
            >
              {publicandoEb ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>📢  Publicar en EasyBroker</Text>}
            </TouchableOpacity>
            {ebMsg ? <Text style={styles.ebMsg}>{ebMsg}</Text> : null}

            {ML_HABILITADO && (
              <>
                <TouchableOpacity
                  style={[styles.mlButton, publicandoMl && styles.buttonDisabled]}
                  onPress={publicarMercadoLibre}
                  disabled={publicandoMl || guardando}
                >
                  {publicandoMl ? <ActivityIndicator color="#333" /> : <Text style={styles.mlButtonText}>🛒  Publicar en Mercado Libre</Text>}
                </TouchableOpacity>
                {mlMsg ? <Text style={styles.ebMsg}>{mlMsg}</Text> : null}
              </>
            )}
            <Text style={styles.ebHint}>Guarda tus cambios primero. Publica/actualiza esta propiedad en EasyBroker y sus portales conectados.</Text>
          </>
        )}

        <TouchableOpacity
          style={styles.cancelButton}
          onPress={() => router.canGoBack() ? router.back() : router.replace('/(admin)/propiedades')}
          disabled={guardando}
        >
          <Text style={styles.cancelText}>Cancelar</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.deleteButton}
          onPress={eliminarPropiedad}
          disabled={guardando || borrando}
        >
          {borrando ? <ActivityIndicator color="#c0392b" /> : <Text style={styles.deleteText}>🗑  Eliminar propiedad</Text>}
        </TouchableOpacity>
      </ScrollView>

      {/* Visor de imagen ampliada */}
      <Modal visible={verImagen !== null} transparent animationType="fade" onRequestClose={() => setVerImagen(null)}>
        <TouchableOpacity style={imgViewerStyles.overlay} activeOpacity={1} onPress={() => setVerImagen(null)}>
          {verImagen && <Image source={{ uri: verImagen }} style={imgViewerStyles.img} resizeMode="contain" />}
          <View style={imgViewerStyles.cerrar}><Text style={imgViewerStyles.cerrarTxt}>✕  Cerrar</Text></View>
        </TouchableOpacity>
      </Modal>

      <CensorEditorModal
        visible={censurando !== null}
        uri={censurando?.uri ?? null}
        onCancelar={() => setCensurando(null)}
        onAplicar={(nuevaUri) => censurando && aplicarCensura(censurando.key, nuevaUri)}
      />
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 24 },
  screenTitle: { fontSize: 24, fontWeight: 'bold', color: '#1a6470', marginTop: 16, marginBottom: 8 },
  origenBanner: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#1a647014', borderWidth: 1, borderColor: '#1a647055', borderRadius: 12, paddingVertical: 11, paddingHorizontal: 12, marginBottom: 10 },
  origenBannerLbl: { fontSize: 11, fontWeight: '800', color: '#1a6470', marginBottom: 1 },
  origenBannerLink: { fontSize: 12.5, color: '#1a6470', textDecorationLine: 'underline' },
  origenBannerCta: { fontSize: 13, fontWeight: '800', color: '#fff', backgroundColor: '#1a6470', borderRadius: 8, paddingVertical: 6, paddingHorizontal: 12, overflow: 'hidden' },
  label: { fontSize: 14, fontWeight: '600', color: '#1a6470', marginBottom: 6, marginTop: 16 },
  hint: { fontSize: 12, color: '#9333ea', marginTop: 4, fontStyle: 'italic' },
  input: {
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
  },
  // 160 y no 100: con 100 px se veian tres renglones de una descripcion
  // que normalmente tiene catorce. Para mas que eso esta "Ampliar".
  textArea: { height: 160, paddingTop: 12 },
  imagenPicker: {
    borderRadius: 10,
    borderWidth: 2,
    borderStyle: 'dashed',
    paddingVertical: 40,
    alignItems: 'center',
    marginBottom: 4,
  },
  imagenPickerText: { fontSize: 15 },
  imagenPickerDragging: { borderColor: '#1a6470', backgroundColor: '#e8f4f5', borderStyle: 'solid' },
  miniatura: { position: 'relative', marginRight: 10 },
  miniaturaImg: { width: 100, height: 100, borderRadius: 10 },
  miniaturaZoom: {
    position: 'absolute', bottom: 4, right: 4,
    backgroundColor: 'rgba(0,0,0,0.6)', borderRadius: 12,
    width: 22, height: 22, alignItems: 'center', justifyContent: 'center',
  },
  miniaturaZoomText: { fontSize: 11 },
  miniaturaCensura: {
    position: 'absolute', bottom: 4, left: 4,
    backgroundColor: 'rgba(0,0,0,0.6)', borderRadius: 12,
    width: 22, height: 22, alignItems: 'center', justifyContent: 'center',
  },
  miniaturaCensuraText: { fontSize: 11 },
  miniaturaIA: {
    position: 'absolute', bottom: 4, right: 30,
    backgroundColor: 'rgba(124,58,237,0.95)', borderRadius: 12,
    width: 22, height: 22, alignItems: 'center', justifyContent: 'center',
  },
  miniaturaIAText: { fontSize: 11 },
  miniaturaCargando: {
    position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.5)', borderRadius: 10,
    alignItems: 'center', justifyContent: 'center',
  },
  miniaturaQuitar: {
    position: 'absolute',
    top: 4,
    right: 4,
    backgroundColor: 'rgba(0,0,0,0.6)',
    borderRadius: 12,
    width: 22,
    height: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniaturaQuitarText: { color: '#fff', fontSize: 11, fontWeight: 'bold' },
  miniaturasGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 10 },
  miniaturaDragHandle: { position: 'absolute', bottom: 4, left: 4, backgroundColor: 'rgba(0,0,0,0.5)', borderRadius: 4, paddingHorizontal: 4, paddingVertical: 2 },
  miniaturaNro: { position: 'absolute', top: 4, left: 4, backgroundColor: 'rgba(26,100,112,0.85)', borderRadius: 4, paddingHorizontal: 5, paddingVertical: 2 },
  dosColumnas: { flexDirection: 'row', gap: 12 },
  labelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 16,
    marginBottom: 6,
  },
  btnIA: {
    backgroundColor: '#4a4a8a',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 4,
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 36,
  },
  btnIAText: { color: '#fff', fontSize: 12, fontWeight: '600' },
  // Blanco sobre #1a6470, el teal de la marca: 6.1:1.
  btnAmpliar: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    backgroundColor: '#1a6470', borderRadius: 8,
    paddingHorizontal: 10, paddingVertical: 4, marginRight: 6,
  },
  btnAmpliarTxt: { color: '#fff', fontSize: 12, fontWeight: '700' },
  button: {
    backgroundColor: '#1a6470',
    borderRadius: 12,
    paddingVertical: 16,
    alignItems: 'center',
    marginTop: 32,
  },
  buttonDisabled: { opacity: 0.6 },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  ebButton: { backgroundColor: '#2e7d32', borderRadius: 12, paddingVertical: 16, alignItems: 'center', marginTop: 12 },
  mlButton: { backgroundColor: '#ffe600', borderRadius: 12, paddingVertical: 16, alignItems: 'center', marginTop: 12 },
  mlButtonText: { color: '#2d3277', fontSize: 16, fontWeight: '700' },
  ebMsg: { fontSize: 13.5, fontWeight: '700', textAlign: 'center', marginTop: 10, color: '#1a6470' },
  ebHint: { fontSize: 11.5, color: '#8a8a8a', textAlign: 'center', marginTop: 6, paddingHorizontal: 10, lineHeight: 16 },
  cancelButton: {
    borderWidth: 1,
    borderColor: '#ccc',
    borderRadius: 12,
    paddingVertical: 16,
    alignItems: 'center',
    marginTop: 12,
    marginBottom: 40,
  },
  cancelText: { color: '#666', fontSize: 16 },
  deleteButton: {
    borderWidth: 1.5,
    borderColor: '#c0392b',
    borderRadius: 12,
    paddingVertical: 15,
    alignItems: 'center',
    marginTop: 10,
    marginBottom: 40,
  },
  deleteText: { color: '#c0392b', fontSize: 15, fontWeight: '700' },
  exclusivaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#fff',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#ddd',
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginTop: 16,
  },
  exclusivaLabel: { fontSize: 14, fontWeight: '600', color: '#1a6470' },
  exclusivaDesc: { fontSize: 12, color: '#888', marginTop: 2 },
  constrChipsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 4 },
  constrChip: { borderWidth: 1.5, borderColor: '#1a6470', borderRadius: 20, paddingHorizontal: 14, paddingVertical: 7 },
  constrChipActive: { backgroundColor: '#1a6470' },
  constrChipNueva: { borderStyle: 'dashed' },
  constrChipTxt: { fontSize: 13, fontWeight: '700', color: '#1a6470' },
  constrChipTxtActive: { color: '#fff' },
  seccionChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  seccionChip: {
    borderWidth: 1, borderColor: '#c9a84c', borderRadius: 16,
    paddingHorizontal: 12, paddingVertical: 6, backgroundColor: '#fffbf0',
  },
  seccionChipActiva: { backgroundColor: '#c9a84c', borderColor: '#c9a84c' },
  seccionChipTxt: { fontSize: 13, color: '#8a6d1a', fontWeight: '600' },
  seccionChipTxtActiva: { color: '#fff', fontWeight: '800' },
  successBanner: {
    backgroundColor: '#e8f5e9', borderRadius: 10, borderWidth: 1,
    borderColor: '#a5d6a7', paddingHorizontal: 16, paddingVertical: 12,
    alignItems: 'center', marginTop: 24,
  },
  successText: { color: '#2e7d32', fontSize: 15, fontWeight: '700' },
  fichaBox: {
    backgroundColor: '#fff', borderRadius: 12, borderWidth: 1,
    borderColor: '#d4e8ea', padding: 14, marginBottom: 8,
  },
  fichaToggle: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  fichaToggleText: { fontSize: 14, fontWeight: '700', color: '#1a6470' },
  fichaChevron: { fontSize: 12, color: '#1a6470' },
  fichaMsg: { fontSize: 12, color: '#2e7d32', marginTop: 6, fontWeight: '600' },
})

const imgViewerStyles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.92)', alignItems: 'center', justifyContent: 'center', padding: 16 },
  img: { width: '100%', height: '82%' },
  cerrar: { position: 'absolute', top: 40, right: 20, backgroundColor: 'rgba(255,255,255,0.15)', borderRadius: 20, paddingHorizontal: 16, paddingVertical: 8 },
  cerrarTxt: { color: '#fff', fontSize: 15, fontWeight: '700' },
})

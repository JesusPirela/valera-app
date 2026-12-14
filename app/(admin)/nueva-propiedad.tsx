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
} from 'react-native'
import { router } from 'expo-router'
import * as ImagePicker from 'expo-image-picker'
import * as DocumentPicker from 'expo-document-picker'
import * as ImageManipulator from 'expo-image-manipulator'
import { Ionicons } from '@expo/vector-icons'
import { videoDentroDelLimite } from '../../lib/limite-video'
import { comprimirVideo } from '../../lib/comprimir-video'
import { useSoltarArchivo, archivoComoAsset } from '../../lib/useSoltarArchivo'
import { supabase } from '../../lib/supabase'
import EditorTextoGrande from '../../components/EditorTextoGrande'
import { leerPrecio } from '../../lib/precio'
import { leerArchivo } from '../../lib/leer-archivo'
import { getUsuarioActual } from '../../lib/sesion'
import { useColors } from '../../lib/ThemeContext'
import PillSelector from '../../components/ui/PillSelector'
import DropdownModal from '../../components/ui/DropdownModal'
import { opcionesConteo } from '../../lib/conteos'
import { parsearFicha } from '../../lib/parsear-ficha'
import AsesorPicker from '../../components/ui/AsesorPicker'
import { reconocerAsesor, etiquetaAsesor } from '../../lib/asesor-anuncio'
import { legibleSobre } from '../../lib/color'
import { COLONIAS } from '../../lib/colonias'
import { completarDireccionConPin } from '../../lib/direccion-desde-pin'
import { extraerLinkMaps } from '../../lib/maps-link'
import { ubicacionDesdeLink } from '../../lib/maps-resolver'
import { detectarEstadoMexico } from '../../lib/estados-mexico'
import ToggleSwitch from '../../components/ToggleSwitch'
import { useSupervisorBlock } from '../../hooks/useSupervisorBlock'
import CensorEditorModal from '../../components/CensorEditorModal'
import { EstadoPropiedad } from '../../lib/estado-propiedad'
import { refrescarPropiedades } from '../../lib/queryClient'

function generarUUID(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16)
  })
}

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

export default function NuevaPropiedad() {
  useSupervisorBlock()
  const c = useColors()
  const [titulo, setTitulo] = useState('')
  const [tituloEditado, setTituloEditado] = useState(false)
  const [descripcion, setDescripcion] = useState('')
  const [precio, setPrecio] = useState('')
  const [direccion, setDireccion] = useState('')
  const [modeloDesarrollo, setModeloDesarrollo] = useState('')  // modelo detectado al importar (ej. "Lisboa VI")
  const [operacion, setOperacion] = useState<'venta' | 'renta'>('venta')
  // Solo aplica a renta. Arranca SIN respuesta a proposito: si se dejara en
  // "sin amueblar" por defecto, se estaria afirmando algo que nadie capturo.
  // En la base, NULL = no se sabe.
  const [amueblada, setAmueblada] = useState<'si' | 'no' | null>(null)
  const [tipo, setTipo] = useState<'casa' | 'departamento' | 'local' | 'terreno'>('casa')
  const [estado, setEstado] = useState<EstadoPropiedad>('disponible')
  const [recamaras, setRecamaras] = useState<number | null>(null)
  const [banos, setBanos] = useState<number | null>(null)
  const [m2, setM2] = useState('')
  const [m2Terreno, setM2Terreno] = useState('')
  const [estacionamientos, setEstacionamientos] = useState<number | null>(null)
  const [zona, setZona] = useState<string | null>(null)
  // "Otra…" en el picker: cualquier valor de zona que no sea una de las 3
  // ciudades conocidas se trata como zona libre (incluye '' recién elegida).
  const zonaEsOtra = zona !== null && zona !== 'queretaro' && zona !== 'monterrey' && zona !== 'puebla'
  // Pegar un link de Google Maps fija el punto sin tener que encontrar la
  // direccion en el buscador. Ver lib/maps-link.ts.
  const [maps, setMaps] = useState<{ estado: 'no' | 'leyendo' | 'ok' | 'error'; msg: string }>({ estado: 'no', msg: '' })
  const [lat, setLat] = useState<number | null>(null)
  const [lng, setLng] = useState<number | null>(null)
  // Posibles propiedades duplicadas detectadas al intentar guardar.
  const [duplicados, setDuplicados] = useState<
    { id: string; codigo: string; titulo: string; precio: number | null; direccion: string | null; dist_m: number | null; creado_por: string | null }[] | null
  >(null)
  const [geoQuery, setGeoQuery] = useState('')
  const [geoResults, setGeoResults] = useState<any[]>([])
  const [geoLoading, setGeoLoading] = useState(false)
  const [asesorId, setAsesorId] = useState<string | null>(null)
  // De quién es el anuncio que se acaba de importar, y por qué se cree eso.
  // `aplicado` dice si se llenó el campo o si es solo una sospecha que tiene
  // que confirmar quien da de alta. Ver lib/asesor-anuncio.ts.
  const [asesorAviso, setAsesorAviso] = useState<{ texto: string; aplicado: boolean } | null>(null)
  const [exclusiva, setExclusiva] = useState(false)
  const [directa, setDirecta] = useState(false)
  const [esConstructora, setEsConstructora] = useState(false)
  const [nombreConstructora, setNombreConstructora] = useState('')
  // Empresa matriz detectada al importar (ej. 'Sadasi', 'BPC Casa') → se guarda
  // en la tabla constructoras para que salga el badge 🏢 automáticamente.
  const [matrizImport, setMatrizImport] = useState<string | null>(null)
  const [constructorasExistentes, setConstructorasExistentes] = useState<string[]>([])
  const [modoNuevaConstructora, setModoNuevaConstructora] = useState(false)
  const [esInventario, setEsInventario] = useState(false)
  const [inventarioSeccion, setInventarioSeccion] = useState('')
  const [seccionesExistentes, setSeccionesExistentes] = useState<string[]>([])
  const [imagenes, setImagenes] = useState<string[]>([])
  const [videoFile, setVideoFile] = useState<{ uri: string; name: string; mimeType: string } | null>(null)
  const [comprimiendo, setComprimiendo] = useState<number | null>(null)
  // Web: también se puede arrastrar el video sobre el botón.
  const zonaVideo = useSoltarArchivo(f => { usarVideo(archivoComoAsset(f)) }, 'video/', comprimiendo == null)
  const [subiendoVideo, setSubiendoVideo] = useState(false)
  const [isDragging, setIsDragging] = useState(false)
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null)
  const dragIdxRef = useRef<number | null>(null)
  const imagenesRef = useRef<string[]>([])
  const [mediosBanos, setMediosBanos] = useState<number | null>(null)
  const [ficha, setFicha] = useState('')
  const [mostrarFicha, setMostrarFicha] = useState(true)
  const [fichaMsg, setFichaMsg] = useState('')
  const [urlImport, setUrlImport] = useState('')
  const [mostrarPegar, setMostrarPegar] = useState(false)  // recuadro para pegar el código del anuncio
  const [htmlPegado, setHtmlPegado] = useState('')
  // Por qué la importación no trajo fotos. Va aparte del mensaje corto
  // porque es una frase larga y hay que leerla entera.
  const [avisoFotos, setAvisoFotos] = useState('')
  const [urlOrigen, setUrlOrigen] = useState('')  // link de donde se importó (se guarda en la propiedad)
  // Se importó pegando el código. Solo entonces se exige el link antes de
  // guardar: una propiedad escrita a mano no viene de ningún anuncio.
  const [importadoPegando, setImportadoPegando] = useState(false)
  const [importando, setImportando] = useState(false)
  const [importMsg, setImportMsg] = useState('')
  // Propiedades que YA usan este mismo link.
  //
  // Avisa, no bloquea, y a proposito: medido, de 254 propiedades con link 43
  // lo repiten, pero casi todas son paginas de desarrollos (vinte, terrasoles)
  // donde un link tiene varios prototipos y repetirlo es lo correcto. En los
  // portales de anuncio individual (sadasi, easybroker, tuficha) no se repite
  // ni uno, y ahi un repetido si es un error. Con los codigos a la vista,
  // quien da de alta decide en dos segundos cual de los dos casos es.
  // Fichas que la extensión todavía tiene en cola (envío masivo). El ref es
  // para leer el valor al día desde el setTimeout de después de guardar.
  const [colaPendientes, setColaPendientes] = useState<number | null>(null)
  const colaRef = useRef<number | null>(null)
  // Formulario limpio y la siguiente ficha: se recarga la pantalla, que al
  // arrancar le pide a la extensión el próximo anuncio.
  function siguienteDeLaCola() {
    if (Platform.OS === 'web') window.location.assign(`${window.location.origin}/nueva-propiedad`)
  }
  const [urlRepetida, setUrlRepetida] =useState<{ codigo: string; titulo: string | null; creada: string; quien: string }[]>([])
  const [modelosVinte, setModelosVinte] = useState<any[] | null>(null)
  const [modeloVinteSeleccionado, setModeloVinteSeleccionado] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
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
  const [guardado, setGuardado] = useState(false)
  const [creadaId, setCreadaId] = useState<string | null>(null)   // id de la propiedad recién creada
  const [publicandoEb, setPublicandoEb] = useState(false)
  const [ebMsg, setEbMsg] = useState('')
  const [verImagen, setVerImagen] = useState<string | null>(null)
  const [censurando, setCensurando] = useState<string | null>(null)

  // Auto-generar título cuando cambian tipo / operación / dirección
  useEffect(() => {
    if (tituloEditado) return
    const tipoLabel: Record<string, string> = {
      casa: 'Casa', departamento: 'Departamento', local: 'Local', terreno: 'Terreno',
    }
    const opLabel: Record<string, string> = { venta: 'Venta', renta: 'Renta' }
    const base = `${tipoLabel[tipo] ?? tipo} en ${opLabel[operacion] ?? operacion}`
    setTitulo(direccion.trim() ? `${base} en ${direccion.trim()}` : base)
  }, [tipo, operacion, direccion, tituloEditado])

  const coloniasSugeridas = geoQuery.length >= 2
    ? COLONIAS.filter(c => c.label.toLowerCase().includes(geoQuery.toLowerCase()))
    : []

  // UN LINK DE GOOGLE MAPS PEGADO EN EL CAMPO DE LA DIRECCION.
  //
  // Es el camino corto cuando el buscador no encuentra el lugar: un
  // fraccionamiento nuevo, una calle sin nombre, un desarrollo que todavia
  // no esta en el mapa. El punto SI lo tiene quien fue a verla, en el link
  // que le da su telefono.
  //
  // Del link se sacan SOLO las coordenadas. El nombre lo escribe la
  // persona: si el link traia uno se propone, y si no, el campo queda
  // libre para que lo escriba. Nunca se guarda la direccion de internet
  // como si fuera el nombre de la propiedad.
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
      // El texto que quede: lo que la persona ya habia escrito, o el
      // nombre que traia el link. El link se quita del campo: no es una
      // direccion.
      const nombre = hallado.resto || r.ubicacion.nombre || ''
      setGeoQuery(nombre); setDireccion(nombre); setTituloEditado(false)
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
    // Con un link pegado no se busca nada: no es una direccion que
    // Nominatim pueda encontrar, y mandarsela gasta una consulta de balde.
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

  function seleccionarColoniaPredefinida(c: typeof COLONIAS[0]) {
    const texto = `${c.label}, ${c.ciudad}, México`
    setDireccion(texto); setGeoQuery(texto)
    setLat(c.lat); setLng(c.lng)
    setZona(c.zona); setGeoResults([])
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
    if (r.direccion) setDireccion(r.direccion)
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
    setTituloEditado(false)
  }

  // Carga las constructoras ya registradas para poder elegirlas (o crear una nueva).
  // Eager: lista lista antes de activar el toggle.
  useEffect(() => {
    let activo = true
    ;(async () => {
      const { data, error } = await supabase
        .from('propiedades')
        .select('nombre_constructora')
        .eq('es_constructora', true)
        .not('nombre_constructora', 'is', null)
        .limit(2000)
      if (!activo || error) return
      const nombres = ([...new Set(
        (data ?? []).map((p: any) => (p.nombre_constructora as string)?.trim()).filter(Boolean)
      )] as string[]).sort((a, b) => a.localeCompare(b, 'es', { sensitivity: 'base', numeric: true }))
      setConstructorasExistentes(nombres)
    })()
    return () => { activo = false }
  }, [])

  // Carga las secciones de inventario ya creadas para poder elegirlas.
  // Se carga al montar (eager) para que los chips estén listos en cuanto se
  // active el toggle, sin depender de un fetch posterior que pueda fallar/tardar.
  useEffect(() => {
    let activo = true
    ;(async () => {
      const { data, error } = await supabase
        .from('propiedades')
        .select('inventario_seccion')
        .eq('es_inventario', true)
        .not('inventario_seccion', 'is', null)
        .limit(2000)
      if (!activo || error) return
      const set = new Map<string, string>()
      for (const r of (data ?? [])) {
        const s = (r as any).inventario_seccion?.trim()
        if (s) set.set(s.toLowerCase(), s)
      }
      setSeccionesExistentes(Array.from(set.values()).sort((a, b) => a.localeCompare(b)))
    })()
    return () => { activo = false }
  }, [])

  function aplicarDatosImportados(d: any) {
    const op = (d.operacion ?? operacion) === 'renta' ? 'Renta' : 'Venta'
    const TIPOS_T: Record<string, string> = { casa: 'Casa', departamento: 'Departamento', terreno: 'Terreno', local: 'Local' }
    const tp = TIPOS_T[d.tipo ?? tipo] ?? 'Propiedad'
    const addr = ((d.direccion ?? direccion) || '').trim()
    if (addr && !d._soloEspecificaciones) {
      const partes = addr.split(',').map((p: string) => p.trim()).filter(Boolean)
      const PREFIJOS = /^(fraccionamiento|fracc\.?|colonia|col\.?|barrio|residencial|privada|priv\.?)\s+/i
      const lugar = partes[0].replace(PREFIJOS, '').trim()
      const estado = partes.length > 1 ? partes[partes.length - 1] : ''
      const ubic = estado && estado.toLowerCase() !== lugar.toLowerCase() ? `${lugar}, ${estado}` : lugar
      setTitulo(`${op} de ${tp} en ${ubic}`)
      setTituloEditado(true)
    } else if (!d._soloEspecificaciones) {
      setTitulo(`${op} de ${tp}`)
      setTituloEditado(true)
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
    // Amueblada: solo si el anuncio lo dice con todas sus letras. Cuando no
    // habla de muebles llega null y el campo se queda como estaba, para que
    // lo ponga quien publica en vez de heredar un "no" inventado.
    if (d.amueblada != null) setAmueblada(d.amueblada ? 'si' : 'no')
    if (d.zona)      setZona(d.zona)
    if (d.modelo)    setModeloDesarrollo(d.modelo)
    if (d.imagenes?.length > 0) setImagenes(d.imagenes)
    // Constructora: si el importador reconoció el desarrollo (Sadasi, BPC Casa,
    // Vinte…), marca la propiedad como de constructora y precarga su nombre; si
    // además trae empresa matriz, se guardará para que salga el badge 🏢.
    if (d._desarrollo) {
      setEsConstructora(true)
      setNombreConstructora(d._desarrollo)
      setMatrizImport(d._empresa_matriz ?? null)
    }
  }

  function aplicarModeloVinte(modelo: any) {
    setModeloVinteSeleccionado(modelo.nombre)
    aplicarDatosImportados({
      _soloEspecificaciones: true,
      precio: modelo.precio > 0 ? String(modelo.precio) : '',
      recamaras: modelo.recamaras,
      banos: modelo.banos,
      mediosBanos: modelo.mediosBanos ?? null,
      estacionamientos: modelo.estacionamientos,
      m2: modelo.m2 ?? '',
      m2Terreno: modelo.m2Terreno ?? '',
      modelo: modelo.nombre,
      imagenes: modelo.imagenes,
      tipo: modelo.tipo,
    })
    // Hay desarrollos con casas y departamentos en el mismo selector (La Vista
    // Alta): el título generado se ajusta al tipo del modelo elegido.
    if (modelo.tipo) {
      const nuevo = modelo.tipo === 'departamento' ? 'Departamento' : 'Casa'
      setTitulo(t => t.replace(/\b(Casa|Departamento)\b/, nuevo))
    }
    const partes: string[] = [modelo.nombre]
    if (modelo.precio) partes.push(`$${parseInt(modelo.precio).toLocaleString('es-MX')}`)
    if (modelo.recamaras) partes.push(`${modelo.recamaras} rec.`)
    if (modelo.banos) partes.push(`${modelo.banos} baños`)
    if (modelo.m2) partes.push(`${modelo.m2} m²`)
    if (modelo.imagenes?.length) partes.push(`${modelo.imagenes.length} fotos`)
    setImportMsg(`✓ Modelo ${partes.join(' · ')}`)
  }

  // Se revisa sola al pegar el link, no al darle a Importar: la idea es
  // enterarte ANTES de gastar la llamada a la IA y llenar el formulario.
  useEffect(() => {
    const url = urlImport.trim()
    if (!/^https?:\/\//i.test(url)) { setUrlRepetida([]); return }
    const t = setTimeout(() => {
      supabase.rpc('propiedades_con_esta_url', { p_url: url })
        .then(({ data }) => setUrlRepetida((data as any[]) ?? []))
    }, 600)
    return () => clearTimeout(t)
  }, [urlImport])

  // La extensión "Enviar a Valera" (extension-easybroker/) entrega aquí el
  // código del anuncio que se abrió en EasyBroker; se importa igual que si se
  // hubiera pegado.
  const importarRef = useRef<(html?: string, urlAnuncio?: string, inmobiliaria?: string) => Promise<void>>()
  useEffect(() => {
    if (Platform.OS !== 'web') return
    const recibir = (e: MessageEvent) => {
      if (e.source !== window) return
      if (e.data?.tipo === 'valera-hay-anuncio') {
        window.postMessage({ tipo: 'valera-lista-para-importar' }, window.location.origin)
        return
      }
      if (e.data?.tipo === 'valera-cola') {
        if (typeof e.data.pendientes === 'number') { colaRef.current = e.data.pendientes; setColaPendientes(e.data.pendientes) }
        return
      }
      if (e.data?.tipo !== 'valera-importar-anuncio') return
      if (typeof e.data.pendientes === 'number') { colaRef.current = e.data.pendientes; setColaPendientes(e.data.pendientes) }
      // La extensión manda también la dirección de la página que estaba
      // abierta: es el link real del anuncio, mejor que deducirlo del código.
      const urlAnuncio = typeof e.data.url === 'string' ? e.data.url.split(/[?#]/)[0] : ''
      const linkValido = /^https?:\/\//i.test(urlAnuncio) ? urlAnuncio : undefined
      // TuHabi: llega solo el link público (tuficha.mx/inmueble/…), que se
      // importa como si se hubiera escrito, más el nombre de la inmobiliaria
      // para poner a su asesor.
      if (e.data.porLink === true) {
        if (!linkValido) return
        importarRef.current?.(undefined, linkValido, typeof e.data.inmobiliaria === 'string' ? e.data.inmobiliaria : undefined)
        return
      }
      if (typeof e.data.html !== 'string' || e.data.html.length < 500) return
      importarRef.current?.(e.data.html, linkValido)
    }
    window.addEventListener('message', recibir)
    window.postMessage({ tipo: 'valera-lista-para-importar' }, window.location.origin)
    return () => window.removeEventListener('message', recibir)
  }, [])

  /**
   * De quién es el anuncio que se acaba de importar.
   *
   * La relación inmobiliaria → asesor ya existe en la app (lo de 7R es con
   * ARTURO, lo de Brigo con Sebastián); lo que faltaba era leerla del propio
   * anuncio en vez de escogerla a mano cada vez. Solo se puede cuando llega el
   * código de la página —extensión o pegado—, porque la ficha de la MLS de
   * EasyBroker no se deja leer desde un servidor.
   */
  async function ponerAsesorDelAnuncio(html: string) {
    const { data, error } = await supabase
      .from('asesores')
      .select('id, nombre, inmobiliaria, telefono')
    if (error || !data?.length) return

    const r = reconocerAsesor(html, data)
    if (!r) return

    if (r.tipo === 'varios') {
      setAsesorAviso({
        aplicado: false,
        texto: `El anuncio coincide con ${r.asesores.length} asesores dados de alta `
          + `(${r.asesores.map(etiquetaAsesor).join(', ')}). Elige tú de quién es.`,
      })
      return
    }
    if (!r.seguro) {
      setAsesorAviso({
        aplicado: false,
        texto: `Parece que el anuncio es de ${etiquetaAsesor(r.asesor)}, pero el nombre de `
          + `la inmobiliaria por sí solo no basta para darlo por hecho. Confírmalo.`,
      })
      return
    }
    // Si quien da de alta ya había escogido un asesor, se respeta: lo que se
    // reconoce del anuncio informa, no corrige a una persona.
    if (asesorId) {
      if (asesorId !== r.asesor.id) {
        setAsesorAviso({
          aplicado: false,
          texto: `El anuncio parece de ${etiquetaAsesor(r.asesor)}, pero ya habías elegido `
            + `otro asesor. No se cambió nada.`,
        })
      }
      return
    }
    setAsesorId(r.asesor.id)
    setAsesorAviso({
      aplicado: true,
      texto: `${etiquetaAsesor(r.asesor)}, reconocido por ${
        r.senal === 'telefono' ? 'su teléfono en el anuncio'
        : r.senal === 'nombre' ? 'su nombre en el anuncio'
        : r.senal === 'agencia' ? 'el link de su inmobiliaria en el anuncio'
        : 'el nombre de su inmobiliaria en el anuncio'
      }.`,
    })
  }

  /**
   * Asesor a partir del nombre de la inmobiliaria, cuando el anuncio llega de
   * un portal que es todo de una sola (TuHabi): ahí no hace falta leer el
   * anuncio, el portal ya dice de quién es.
   */
  async function ponerAsesorPorInmobiliaria(inmobiliaria: string) {
    const clave = (t: string | null) => (t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '')
    const buscada = clave(inmobiliaria)
    if (!buscada) return
    const { data, error } = await supabase
      .from('asesores')
      .select('id, nombre, inmobiliaria, telefono')
    if (error || !data) return
    const suyos = data.filter(a => clave(a.inmobiliaria) === buscada || clave(a.nombre) === buscada)
    if (suyos.length === 0) {
      setAsesorAviso({ aplicado: false, texto: `No hay ningún asesor de ${inmobiliaria} dado de alta. Elige uno o dalo de alta.` })
      return
    }
    if (suyos.length > 1) {
      setAsesorAviso({
        aplicado: false,
        texto: `Hay ${suyos.length} asesores de ${inmobiliaria} (${suyos.map(etiquetaAsesor).join(', ')}). Elige tú de quién es.`,
      })
      return
    }
    const asesor = suyos[0]
    if (asesorId) {
      if (asesorId !== asesor.id) {
        setAsesorAviso({ aplicado: false, texto: `El anuncio es de ${etiquetaAsesor(asesor)}, pero ya habías elegido otro asesor. No se cambió nada.` })
      }
      return
    }
    setAsesorId(asesor.id)
    setAsesorAviso({ aplicado: true, texto: `${etiquetaAsesor(asesor)}, porque el anuncio viene del portal de ${inmobiliaria}.` })
  }

  async function importarDesdeUrl(pastedHtml?: string, urlAnuncio?: string, inmobiliaria?: string) {
    // La ficha del portal de brokers de TuHabi pide iniciar sesión; su link
    // público (tuficha.mx) trae los mismos datos y fotos y sí se importa.
    const aPublico = (u: string) => u.replace(/^https?:\/\/brokers\.tuhabi\.mx\/propiedad\/(\d+).*$/i, 'https://tuficha.mx/inmueble/$1')
    const url = aPublico(urlAnuncio ?? urlImport.trim())
    if (urlAnuncio || url !== urlImport.trim()) setUrlImport(url)
    if (!pastedHtml && (!url || !/^https?:\/\//i.test(url))) {
      setImportMsg('⚠ Pega un URL válido (empieza con https://)')
      return
    }
    setImportando(true)
    setAvisoFotos('')
    setAsesorAviso(null)
    setImportMsg(pastedHtml ? 'Procesando el código pegado…' : 'Descargando información…')
    setModelosVinte(null)
    setModeloVinteSeleccionado(null)
    setMatrizImport(null)
    try {
      const { data, error } = await supabase.functions.invoke('importar-propiedad', {
        body: pastedHtml ? { url, html: pastedHtml } : { url },
      })
      if (error) throw error
      if ((data as any)?.error) throw new Error((data as any).error)
      setMostrarPegar(false)

      // Solo si es un link de VERDAD. El flujo de "pegar el codigo" se salta
      // la validacion de arriba, asi que aqui podia llegar la pagina entera:
      // fue como dos propiedades acabaron con 56,000 y 82,000 caracteres de
      // HTML guardados donde va el link.
      // Si se importó pegando el código, el campo del link va vacío; entonces
      // se usa el que venga dentro del propio anuncio.
      const linkEscrito = /^https?:\/\//i.test(url) && url.length <= 500 ? url : ''
      const linkDelCodigo = String((data as any)?.urlOriginal ?? '')
      setUrlOrigen(linkEscrito || linkDelCodigo)
      // Si el link salió del propio código pegado, se escribe en el campo de
      // arriba: así se ve, se puede corregir a mano, y de paso dispara el
      // aviso de "este link ya se usó en N propiedades".
      if (!linkEscrito && linkDelCodigo) setUrlImport(linkDelCodigo)
      if (pastedHtml) setImportadoPegando(true)
      // El código de la página es lo único que dice de quién es el anuncio, y
      // solo llega por aquí. No se espera a que termine: no debe retrasar el
      // llenado del formulario ni tumbar la importación si falla.
      if (pastedHtml) void ponerAsesorDelAnuncio(pastedHtml).catch(() => {})
      else if (inmobiliaria) void ponerAsesorPorInmobiliaria(inmobiliaria).catch(() => {})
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
      // Las fotos se dicen SIEMPRE, haya o no. Antes solo se mencionaban
      // cuando venían, así que una importación sin una sola foto contestaba
      // "título · precio · 3 rec." y parecía que todo había salido bien.
      partes.push(d.imagenes?.length ? `${d.imagenes.length} fotos` : '⚠ SIN FOTOS')
      setImportMsg(partes.length > 0
        ? `✓ ${partes.join(' · ')}`
        : '⚠ No se detectaron campos. Verifica que el URL sea de una propiedad.')
      // El aviso sale TAMBIEN cuando vinieron fotos pero faltan: EasyBroker
      // publica 10 en el codigo de la pagina y carga el resto al abrir la
      // galeria, asi que una ficha de 16 se importaba con 10 y nadie se
      // enteraba. Antes solo se ensenaba si no venia ninguna.
      setAvisoFotos(String(d.avisoFotos ?? ''))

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
      // EasyBroker bloquea el scraping desde servidor: ofrecer pegar el código.
      if (/easybroker\.com/i.test(url) && !pastedHtml) setMostrarPegar(true)
    } finally {
      setImportando(false)
    }
  }

  importarRef.current = importarDesdeUrl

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
      setImagenes((prev) => [...prev, ...result.assets.map((a) => a.uri)])
    }
  }

  function quitarImagen(uri: string) {
    setImagenes((prev) => prev.filter((u) => u !== uri))
  }

  function aplicarCensura(uriOriginal: string, uriCensurada: string) {
    setImagenes((prev) => prev.map((u) => (u === uriOriginal ? uriCensurada : u)))
    setCensurando(null)
  }

  // Mantener ref sincronizado para evitar closures estancadas
  useEffect(() => { imagenesRef.current = imagenes }, [imagenes])

  // Marcar imágenes como draggable via DOM usando nativeID
  useEffect(() => {
    if (Platform.OS !== 'web') return
    const id = setTimeout(() => {
      imagenes.forEach((_, index) => {
        const el = document.getElementById(`drag-img-nueva-${index}`)
        if (el) {
          el.draggable = true
          el.setAttribute('data-idx', String(index))
          // Evitar que el <img> interno intercepte el drag (especialmente para URLs externas)
          el.querySelectorAll('img').forEach(img => {
            img.draggable = false
            img.style.pointerEvents = 'none'
            img.style.userSelect = 'none'
          })
        }
      })
    }, 300)
    return () => clearTimeout(id)
  }, [imagenes])

  // Web: pegar imágenes del portapapeles (Ctrl/Cmd+V) las agrega directo,
  // sin tener que guardarlas y arrastrarlas. Escucha en todo el documento,
  // así funciona aunque el foco esté en un campo de texto.
  useEffect(() => {
    if (Platform.OS !== 'web') return
    const onPaste = (e: ClipboardEvent) => {
      const items = Array.from(e.clipboardData?.items ?? [])
      const files = items
        .filter(it => it.kind === 'file' && it.type.startsWith('image/'))
        .map(it => it.getAsFile())
        .filter((f): f is File => !!f)
      if (files.length === 0) return   // sin imágenes: dejar el pegado normal (texto)
      e.preventDefault()
      const urls = files.map(f => URL.createObjectURL(f))
      setImagenes(prev => [...prev, ...urls])
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  }, [])

  useEffect(() => {
    if (Platform.OS !== 'web') return
    let cleanup: (() => void) | undefined

    const onDrop = (e: DragEvent) => {
      e.preventDefault()
      setIsDragging(false)
      const files = Array.from(e.dataTransfer?.files ?? []) as File[]
      const urls = files.filter(f => f.type.startsWith('image/')).map(f => URL.createObjectURL(f))
      if (urls.length > 0) setImagenes(prev => [...prev, ...urls])
    }
    const onDragOver = (e: DragEvent) => { e.preventDefault(); setIsDragging(true) }
    const onDragLeave = () => setIsDragging(false)

    function tryAttach() {
      const el = document.getElementById('dropzone-nueva')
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

  // Reordenamiento por arrastre — se re-adjunta cuando cambian las imágenes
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
        if (urls.length > 0) setImagenes(prev => [...prev, ...urls])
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
      container = document.getElementById('drag-grid-nueva')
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
    if (urls.length > 0) setImagenes(prev => [...prev, ...urls])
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
        // El SDK devuelve "Edge Function returned a non-2xx status code" como mensaje genérico.
        // El error real está en el cuerpo de la respuesta (error.context es el Response crudo).
        let msg = error.message ?? String(error)
        try {
          const ctx = (error as any).context
          if (ctx?.json) {
            const body = await ctx.json()
            if (body?.error) msg = body.error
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
    try {
      await mejorarConDatos()
    } catch { /* error ya visible en mejorandoMsg */ }
  }

  async function subirImagen(uri: string, propiedadId: string, orden: number): Promise<string> {
    if (/^https?:\/\//i.test(uri)) return uri

    // Reintenta la descarga local + subida a Storage: en web una caída de red
    // momentánea lanza "Failed to fetch" y tumbaba todo el guardado.
    let ultimoError: any = null
    for (let intento = 1; intento <= 3; intento++) {
      try {
        const { cuerpo, mimeType } = await leerArchivo(uri)
        const ext = mimeType.split('/')[1]?.split(';')[0] ?? 'jpg'
        const filePath = `${propiedadId}/${orden}.${ext}`
        const { error } = await supabase.storage
          .from('propiedades')
          .upload(filePath, cuerpo, { contentType: mimeType, upsert: true })
        if (error) throw error
        const { data } = supabase.storage.from('propiedades').getPublicUrl(filePath)
        // La foto de portada (orden 0) también se sube como JPG a wa/<id>.jpg:
        // es la que usa el carrusel de WhatsApp de la campaña mensual, que no
        // acepta WebP. Si falla, no bloquea el guardado de la propiedad.
        if (orden === 0) subirCopiaWa(uri, propiedadId).catch(() => {})
        return data.publicUrl
      } catch (e) {
        ultimoError = e
        if (intento < 3) await new Promise(r => setTimeout(r, 900 * intento))
      }
    }
    throw ultimoError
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

  async function subirVideoPropiedad(propiedadId: string): Promise<string | null> {
    if (!videoFile) return null
    setSubiendoVideo(true)
    try {
      const ext = videoFile.name.split('.').pop() ?? 'mp4'
      const filePath = `${propiedadId}/video.${ext}`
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

  // Publica en EasyBroker la propiedad recién creada (se replica a los portales).
  async function publicarEasyBroker() {
    if (!creadaId) return
    setPublicandoEb(true); setEbMsg('')
    try {
      const { data, error } = await supabase.functions.invoke('easybroker-publicar', { body: { propiedad_id: creadaId } })
      if (error) { setEbMsg('⚠️ ' + (error.message ?? 'No se pudo publicar.')); return }
      if (data?.ok === false) { setEbMsg('⚠️ ' + data.error); return }
      setEbMsg(data?.actualizado ? '✅ Actualizada en EasyBroker.' : '✅ Publicada en EasyBroker.')
    } catch (e: any) {
      setEbMsg('⚠️ ' + (e?.message ?? 'Error de conexión.'))
    } finally {
      setPublicandoEb(false)
    }
  }

  async function handleGuardar(ignorarDup = false) {
    if (!titulo.trim() || !direccion.trim()) {
      Alert.alert('Error', 'El título y la dirección son obligatorios.')
      return
    }
    // Si se importó pegando el código y no se encontró el link, se avisa en
    // pantalla pero NO se bloquea el guardado: pegar el código tiene que
    // bastar. Antes el link se exigía antes de importar y había que pegar dos
    // veces; eso es justo lo que se vino a quitar.
    const precioNum = leerPrecio(precio)
    if (precio && isNaN(precioNum!)) {
      Alert.alert('Error', 'El precio debe ser un número válido.')
      return
    }

    // Detector de duplicados: si ya existe una propiedad parecida/igual
    // (misma zona + tipo + precio o recámaras), avisar antes de publicar.
    if (!ignorarDup) {
      try {
        const { data: dups } = await supabase.rpc('detectar_duplicados_propiedad', {
          p_lat: lat, p_lng: lng, p_precio: precioNum, p_tipo: tipo,
          p_recamaras: recamaras, p_direccion: direccion.trim(),
        })
        if (dups && (dups as any[]).length > 0) {
          setDuplicados(dups as any)
          return
        }
      } catch { /* si la verificación falla, no bloquear el guardado */ }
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

    setLoading(true)
    try {
      const { data: { user } } = await getUsuarioActual()
      if (!user) throw new Error('Sesión no válida. Vuelve a iniciar sesión.')

      // Siguiente número de código. Preferimos la función SQL (rápida y sin límite
      // de filas); si no existe aún, calculamos el máximo paginando todos los códigos
      // (supera el límite de ~1000 filas por request).
      let siguienteNum = 0
      const { data: rpcNum, error: rpcErr } = await supabase.rpc('siguiente_codigo_propiedad')
      if (!rpcErr && typeof rpcNum === 'number') {
        siguienteNum = rpcNum
      } else {
        let maxNum = 0
        const PAGE = 1000
        for (let from = 0; ; from += PAGE) {
          const { data: codigos, error: errorCodigos } = await supabase
            .from('propiedades').select('codigo').range(from, from + PAGE - 1)
          if (errorCodigos) throw new Error(`Error leyendo códigos: ${errorCodigos.message}`)
          for (const p of codigos ?? []) {
            const match = p.codigo?.match(/VR-(\d+)/)
            if (match) { const n = parseInt(match[1], 10); if (n > maxNum) maxNum = n }
          }
          if (!codigos || codigos.length < PAGE) break
        }
        siguienteNum = maxNum + 1
      }

      const propiedadId = generarUUID()
      const datosPropiedad = {
        id: propiedadId,
        titulo: titulo.trim(),
        descripcion: descripcion.trim() || null,
        precio: precioNum,
        direccion: direccion.trim(),
        operacion,
        // Si es venta no se guarda nada: el dato solo significa algo en renta.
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
        es_constructora: esConstructora,
        nombre_constructora: esConstructora ? nombreConstructora.trim() || null : null,
        es_inventario: esInventario,
        inventario_seccion: esInventario ? (inventarioSeccion.trim() || null) : null,
        created_by: user.id,
        lat: lat ?? null,
        lng: lng ?? null,
        url_origen: urlOrigenFinal || null,
        video_url: null as string | null,
      }

      // Subir video si el admin seleccionó uno
      if (videoFile) {
        const url = await subirVideoPropiedad(propiedadId)
        if (url) datosPropiedad.video_url = url
      }

      console.log('[nueva-propiedad] insertando con asesor_id:', asesorId)

      // Inserta reintentando si el código ya está ocupado (carrera o hueco),
      // y también reintenta ante caídas de red ("Failed to fetch").
      let errorPropiedad: any = null
      let netRetries = 0
      for (let intento = 0; intento < 25; intento++) {
        const codigo = `VR-${String(siguienteNum).padStart(3, '0')}`
        try {
          const { error } = await supabase.from('propiedades').insert({ ...datosPropiedad, codigo })
          if (!error) { errorPropiedad = null; break }
          errorPropiedad = error
          if (error.code === '23505') { siguienteNum++; continue } // código ocupado → siguiente
          break
        } catch (e: any) {
          // Rechazo por red (ej. "Failed to fetch"): reintentar unas veces.
          errorPropiedad = e
          if (netRetries++ < 3) { await new Promise(r => setTimeout(r, 1000 * netRetries)); continue }
          break
        }
      }

      console.log('[nueva-propiedad] resultado insert — error:', errorPropiedad)

      if (errorPropiedad) throw new Error(`${errorPropiedad.message} (code: ${errorPropiedad.code}, details: ${errorPropiedad.details}, hint: ${errorPropiedad.hint})`)

      // Si es una constructora nueva (no estaba en el selector), se registra
      // también en la tabla `constructoras` para poder configurarle el
      // teléfono de contacto después — sin esto, solo viviría en el nombre
      // de texto libre de la propiedad y no aparecería en esa pantalla.
      if (esConstructora && nombreConstructora.trim()) {
        const filaConstructora: { nombre: string; empresa_matriz?: string } = { nombre: nombreConstructora.trim() }
        if (matrizImport) filaConstructora.empresa_matriz = matrizImport
        // Con empresa matriz (import Sadasi/BPC Casa) SÍ actualizamos el registro
        // existente para fijar la matriz; sin ella solo garantizamos que exista.
        await supabase.from('constructoras')
          .upsert(filaConstructora, { onConflict: 'nombre', ignoreDuplicates: !matrizImport })
      }

      if (imagenes.length > 0) {
        const registros = await Promise.all(
          imagenes.map(async (uri, index) => {
            const url = await subirImagen(uri, propiedadId, index)
            return { propiedad_id: propiedadId, url, orden: index }
          })
        )
        const { error: errorImagenes } = await supabase.from('propiedad_imagenes').insert(registros)
        if (errorImagenes) throw errorImagenes
      }

      setGuardado(true)
      setCreadaId(propiedadId)
      // Regresar solo a la lista tras guardar (como pidió el usuario).
      setTimeout(() => {
        // El catalogo al que se regresa es la lista cacheada: sin esto la
        // propiedad recien publicada no sale hasta pasados 5 minutos.
        refrescarPropiedades()
        // Con fichas en cola, en vez de regresar se abre la siguiente.
        if ((colaRef.current ?? 0) > 0) { siguienteDeLaCola(); return }
        router.canGoBack() ? router.back() : router.replace('/(admin)/propiedades')
      }, 1500)
    } catch (err: any) {
      console.error('[nueva-propiedad] error completo:', err)
      const raw = err?.message || ''
      // "Failed to fetch" = caída de red del navegador: mensaje claro.
      const msg = /failed to fetch|network|fetch/i.test(raw)
        ? 'Error de conexión al guardar. Revisa tu internet e intenta de nuevo — si ya se había creado, apareceré en la lista.'
        : `Error al guardar: ${raw || 'No se pudo guardar la propiedad.'}`
      if (Platform.OS === 'web') window.alert(msg)
      else Alert.alert('Error al guardar', msg)
    } finally {
      setLoading(false)
    }
  }

  // El link del anuncio sigue siendo obligatorio cuando se importa pegando el
  // código —es lo único que deja rastro de dónde salió la propiedad—, pero ya
  // no hay que teclearlo: la función lo deduce del propio código pegado (el
  // panel de EasyBroker repite su ruta 15 veces en la página). Así se pega una
  // sola vez. Solo si no aparece se pide a mano, y recién al guardar.
  const linkOrigen = urlImport.trim()
  const linkOrigenListo = /^https?:\/\//i.test(linkOrigen) && linkOrigen.length <= 500
  const htmlListoParaImportar = htmlPegado.trim().length >= 500
  // Manda lo que haya en el campo de arriba (pudo corregirlo a mano); si no es
  // un link válido, el que se dedujo al importar.
  const urlOrigenFinal = linkOrigenListo ? linkOrigen : urlOrigen.trim()
  const faltaLinkDelAnuncio = importadoPegando && !urlOrigenFinal

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView style={[styles.container, { backgroundColor: c.bg }]} keyboardShouldPersistTaps="handled">
        {/* Cola de la extensión: fichas de EasyBroker enviadas varias a la vez */}
        {colaPendientes != null && colaPendientes > 0 && (
          <View style={styles.colaBox}>
            <Text style={styles.colaTexto}>
              📥 Cola de EasyBroker: {colaPendientes === 1 ? 'queda 1 más' : `quedan ${colaPendientes} más`}. Al guardar esta se abre la siguiente.
            </Text>
            <TouchableOpacity onPress={siguienteDeLaCola} style={styles.colaBoton}>
              <Text style={styles.colaBotonTexto}>Saltar esta →</Text>
            </TouchableOpacity>
          </View>
        )}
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

          {/* Por qué no vino ni una foto. Va en su propio recuadro y no en el
              mensaje de una línea porque dice qué hacer, y eso hay que leerlo
              entero. La importación NO se bloquea: los demás datos sirven y
              las fotos se pueden subir a mano. */}
          {avisoFotos ? (
            <View style={{
              marginTop: 8, padding: 10, borderRadius: 9,
              borderWidth: 1, borderColor: '#e5a50a55', backgroundColor: '#3a2d0033',
            }}>
              <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#e5a50a', marginBottom: 3 }}>
                {imagenes.length === 0 ? '⚠ No se importó ninguna foto' : '⚠ Faltan fotos por importar'}
              </Text>
              <Text style={{ fontSize: 11.5, lineHeight: 17, color: '#ddc9a0' }}>{avisoFotos}</Text>
            </View>
          ) : null}

          {/* El código se pegó pero no traía la ruta del anuncio por ningún
              lado. Es raro (en EasyBroker aparece 15 veces). Se avisa, pero no
              se estorba: la propiedad se puede guardar igual. */}
          {faltaLinkDelAnuncio && (
            <View style={{ marginTop: 8, padding: 10, borderRadius: 8, backgroundColor: '#3a2a00', borderLeftWidth: 3, borderLeftColor: '#e0a400' }}>
              <Text style={{ fontSize: 12, fontWeight: '700', color: '#e0a400', marginBottom: 3 }}>
                ⚠ No venía el link dentro del código
              </Text>
              <Text style={{ fontSize: 11.5, color: '#d9cbab', lineHeight: 16 }}>
                Puedes guardar así. Pero si pegas el link aquí arriba, la propiedad
                queda sabiendo de dónde salió y después se puede volver al anuncio.
              </Text>
            </View>
          )}

          {/* En páginas con selector de modelo (La Vista Alta, Vinte, BPC…) cada
              modelo se sube con el MISMO link, así que el aviso no aplica. */}
          {urlRepetida.length > 0 && !((modelosVinte?.length ?? 0) > 1 || /lavistaalta\.com/i.test(urlImport)) && (
            <View style={styles.urlRepetidaBox}>
              <Text style={styles.urlRepetidaTitulo}>
                ⚠️ Este link ya se usó en {urlRepetida.length}{' '}
                {urlRepetida.length === 1 ? 'propiedad' : 'propiedades'}
              </Text>
              {urlRepetida.slice(0, 6).map(r => (
                <Text key={r.codigo} style={styles.urlRepetidaFila} numberOfLines={1}>
                  · {r.codigo} — {r.titulo ?? 'sin título'} ({r.quien})
                </Text>
              ))}
              {urlRepetida.length > 6 && (
                <Text style={styles.urlRepetidaFila}>· y {urlRepetida.length - 6} más</Text>
              )}
              <Text style={styles.urlRepetidaNota}>
                Si es otro modelo del mismo desarrollo, sigue adelante. Si es la misma
                propiedad, ya está dada de alta.
              </Text>
            </View>
          )}

          {/* Alternativa SIEMPRE disponible: importar pegando el código del anuncio
              (útil cuando el portal bloquea la lectura por URL, como EasyBroker). */}
          <TouchableOpacity onPress={() => setMostrarPegar(v => !v)} style={{ marginTop: 8 }}>
            <Text style={{ fontSize: 12, color: '#c9a84c', fontWeight: '700' }}>
              {mostrarPegar ? '▲ Ocultar' : '📋 ¿El link no jala? Importar pegando el código del anuncio'}
            </Text>
          </TouchableOpacity>

          {/* Fallback confiable para EasyBroker (bloquea el scraping desde servidor):
              el usuario abre el anuncio en SU navegador, copia el código y lo pega. */}
          {mostrarPegar && (
            <View style={{ marginTop: 10, borderTopWidth: 1, borderTopColor: '#c9a84c33', paddingTop: 10 }}>
              <Text style={{ fontSize: 12, color: '#c9a84c', fontWeight: '700', marginBottom: 4 }}>
                Importar pegando el código (rápido y seguro, funciona con cualquier anuncio):
              </Text>
              <Text style={{ fontSize: 11.5, color: '#c9c9c9', lineHeight: 17, marginBottom: 8 }}>
                1) Abre el anuncio en tu navegador.  2) Presiona <Text style={{ fontWeight: '800', color: '#fff' }}>Ctrl+U</Text> (ver código fuente).  3) <Text style={{ fontWeight: '800', color: '#fff' }}>Ctrl+A</Text> y <Text style={{ fontWeight: '800', color: '#fff' }}>Ctrl+C</Text> (copiar todo).  4) Pégalo aquí:
              </Text>
              <Text style={{ fontSize: 11.5, fontWeight: '700', lineHeight: 16, marginBottom: 8, color: linkOrigenListo ? '#6abf69' : '#8a8a8a' }}>
                {linkOrigenListo
                  ? '✓ Link del anuncio listo — se guardará en la propiedad'
                  : 'El link del anuncio sale solo del código pegado. No hace falta copiarlo aparte.'}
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
                style={[styles.btnIA, { marginTop: 8, marginBottom: 0, opacity: (importando || !htmlListoParaImportar) ? 0.5 : 1, backgroundColor: '#1a6470' }]}
                onPress={() => importarDesdeUrl(htmlPegado)}
                disabled={importando || !htmlListoParaImportar}
              >
                {importando
                  ? <ActivityIndicator size="small" color="#fff" />
                  : <Text style={styles.btnIAText}>
                      {!htmlListoParaImportar ? '↑ Pega aquí el código del anuncio' : 'Importar del código pegado'}
                    </Text>}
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
            <View nativeID="drag-grid-nueva" style={styles.miniaturasGrid}>
              {imagenes.map((uri, index) => (
                <View
                  key={uri}
                  nativeID={`drag-img-nueva-${index}`}
                  style={[styles.miniatura, dragOverIdx === index && { opacity: 0.5, borderWidth: 2, borderColor: '#1a6470', borderRadius: 10 }]}
                >
                  <Image source={{ uri }} style={{ width: 100, height: 100, borderRadius: 10 }} />
                  <TouchableOpacity style={styles.miniaturaQuitar} onPress={() => quitarImagen(uri)}>
                    <Text style={styles.miniaturaQuitarText}>✕</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.miniaturaZoom} onPress={() => setVerImagen(uri)}>
                    <Text style={styles.miniaturaZoomText}>🔍</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={[styles.miniaturaCensura, { left: 26 }]} onPress={() => setCensurando(uri)}>
                    <Text style={styles.miniaturaCensuraText}>🔲</Text>
                  </TouchableOpacity>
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
              keyExtractor={(uri) => uri}
              showsHorizontalScrollIndicator={false}
              style={{ marginBottom: 10 }}
              renderItem={({ item }) => (
                <TouchableOpacity style={styles.miniatura} activeOpacity={0.85} onPress={() => setVerImagen(item)}>
                  <Image source={{ uri: item }} style={styles.miniaturaImg} />
                  <TouchableOpacity style={styles.miniaturaQuitar} onPress={() => quitarImagen(item)}>
                    <Text style={styles.miniaturaQuitarText}>✕</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.miniaturaCensura} onPress={() => setCensurando(item)}>
                    <Text style={styles.miniaturaCensuraText}>🔲</Text>
                  </TouchableOpacity>
                  <View style={styles.miniaturaZoom}>
                    <Text style={styles.miniaturaZoomText}>🔍</Text>
                  </View>
                </TouchableOpacity>
              )}
            />
          )
        )}
        {Platform.OS === 'web' ? (
          <View nativeID="dropzone-nueva" style={[styles.imagenPicker, { backgroundColor: c.card, borderColor: isDragging ? '#1a6470' : c.border }, isDragging && styles.imagenPickerDragging]}>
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

        {/* Video de la propiedad */}
        <Text style={[styles.label, { marginTop: 8 }]}>Video de la propiedad</Text>
        <TouchableOpacity
          style={[styles.imagenPicker, { backgroundColor: c.card, borderColor: videoFile ? '#1a6470' : c.border, minHeight: 52 }]}
          onPress={pickVideo}
          disabled={subiendoVideo || comprimiendo != null}
          ref={zonaVideo.ref as any}
        >
          <Text style={[styles.imagenPickerText, { color: videoFile ? '#1a6470' : c.textMute }]}>
            {zonaVideo.encima ? '⬇️ Suelta el video aquí' : comprimiendo != null ? `⏳ Comprimiendo video… ${Math.round(comprimiendo * 100)}%` : subiendoVideo ? '⏳ Subiendo video…' : videoFile ? `🎬 ${videoFile.name}` : Platform.OS === 'web' ? '🎬 Agregar video (o arrástralo aquí)' : '🎬 Agregar video (opcional)'}
          </Text>
        </TouchableOpacity>
        {videoFile && (
          <TouchableOpacity onPress={() => setVideoFile(null)} style={{ alignSelf: 'flex-end', marginTop: 4, marginBottom: 4 }}>
            <Text style={{ fontSize: 12, color: '#ef4444' }}>✕ Quitar video</Text>
          </TouchableOpacity>
        )}

        <Text style={styles.label}>Título *</Text>
        <TextInput
          style={[styles.input, { backgroundColor: c.input, borderColor: c.inputBorder, color: c.inputText }]}
          placeholder="Ej. Casa en Venta en Juriquilla"
          value={titulo}
          onChangeText={v => { setTitulo(v); setTituloEditado(true) }}
        />

        <Text style={styles.label}>Dirección *</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 4 }}>
          <TextInput
            style={[styles.input, { flex: 1, marginBottom: 0, backgroundColor: c.input, borderColor: lat ? '#22a35e' : c.inputBorder, color: c.inputText }]}
            placeholder="Ej. Corregidora, Querétaro — o pega un link de Google Maps"
            value={geoQuery}
            onChangeText={v => {
              setGeoQuery(v); setDireccion(v); setTituloEditado(false)
              // EL PUNTO QUE VINO DE UN LINK NO SE PIERDE al escribirle el
              // nombre. Antes cada tecla borraba las coordenadas (tenia
              // sentido cuando la unica forma de fijarlas era el buscador:
              // si cambias la direccion, el punto ya no corresponde). Con un
              // link es al reves: el punto es lo seguro y el nombre es lo que
              // la persona escribe encima.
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
          textAlignVertical="top"
        />
        <EditorTextoGrande
          visible={ampliado}
          titulo="Descripción de la propiedad"
          valor={descripcion}
          onCambiar={v => { setDescripcion(v); setMejorandoMsg(''); setTextoAntesDeIA(null) }}
          onCerrar={() => setAmpliado(false)}
          placeholder="Detalles de la propiedad..."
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

        {/* De quién es el anuncio. Va pegado al campo y no en el mensaje de la
            importación: es lo que explica por qué este campo se llenó solo, y
            allá arriba se perdía entre el título, el precio y las fotos. */}
        {asesorAviso ? (
          <View style={{
            marginTop: 8, paddingLeft: 10, paddingVertical: 4,
            borderLeftWidth: 3,
            borderLeftColor: legibleSobre(asesorAviso.aplicado ? '#1a6470' : '#a07020', c.bg, 3),
          }}>
            <Text style={{ fontSize: 12.5, lineHeight: 18, color: c.text }}>
              <Text style={{
                fontWeight: '800',
                color: legibleSobre(asesorAviso.aplicado ? '#1a6470' : '#a07020', c.bg, 4.5),
              }}>
                {asesorAviso.aplicado ? 'Del anuncio: ' : 'Revisa: '}
              </Text>
              {asesorAviso.texto}
            </Text>
          </View>
        ) : null}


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


        {guardado && (
          <View style={styles.successBanner}>
            <Text style={styles.successText}>✓ Propiedad guardada correctamente</Text>
          </View>
        )}

        {creadaId ? (
          <>
            {/* Ya creada: publicar en EasyBroker (solo admin) y volver */}
            <TouchableOpacity
              style={[styles.ebButton, publicandoEb && styles.buttonDisabled]}
              onPress={publicarEasyBroker}
              disabled={publicandoEb}
            >
              {publicandoEb ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>📢  Publicar en EasyBroker</Text>}
            </TouchableOpacity>
            {ebMsg ? <Text style={styles.ebMsg}>{ebMsg}</Text> : null}
            <Text style={styles.ebHint}>Publica esta propiedad en EasyBroker y sus portales conectados.</Text>

            <TouchableOpacity
              style={styles.cancelButton}
              onPress={() => router.canGoBack() ? router.back() : router.replace('/(admin)/propiedades')}
            >
              <Text style={styles.cancelText}>Volver a propiedades</Text>
            </TouchableOpacity>
          </>
        ) : (
          <>
            <TouchableOpacity
              style={[styles.button, loading && styles.buttonDisabled]}
              onPress={() => handleGuardar()}
              disabled={loading}
            >
              {loading ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>Guardar propiedad</Text>}
            </TouchableOpacity>

            <TouchableOpacity style={styles.cancelButton} onPress={() => router.back()} disabled={loading}>
              <Text style={styles.cancelText}>Cancelar</Text>
            </TouchableOpacity>
          </>
        )}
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
        uri={censurando}
        onCancelar={() => setCensurando(null)}
        onAplicar={(nuevaUri) => censurando && aplicarCensura(censurando, nuevaUri)}
      />

      {/* Aviso de posibles duplicados antes de publicar */}
      <Modal visible={duplicados !== null} transparent animationType="fade" onRequestClose={() => setDuplicados(null)}>
        <View style={dupStyles.overlay}>
          <View style={dupStyles.card}>
            <Text style={dupStyles.titulo}>⚠️ Posible propiedad duplicada</Text>
            <Text style={dupStyles.sub}>
              Encontramos {duplicados?.length === 1 ? 'una propiedad parecida' : `${duplicados?.length} propiedades parecidas`} en la misma zona. Revisa que no sea la misma antes de publicar:
            </Text>
            <ScrollView style={{ maxHeight: 260 }}>
              {(duplicados ?? []).map(d => (
                <View key={d.id} style={dupStyles.item}>
                  <Text style={dupStyles.itemCodigo}>{d.codigo}{d.dist_m != null ? `  ·  a ${d.dist_m} m` : ''}</Text>
                  <Text style={dupStyles.itemTitulo} numberOfLines={2}>{d.titulo}</Text>
                  <Text style={dupStyles.itemMeta}>
                    {d.precio != null ? `$${d.precio.toLocaleString('es-MX')}` : 'Sin precio'}
                    {d.creado_por ? `  ·  Subida por ${d.creado_por}` : ''}
                  </Text>
                </View>
              ))}
            </ScrollView>
            <TouchableOpacity
              style={dupStyles.btnPrimary}
              onPress={() => { setDuplicados(null) }}
            >
              <Text style={dupStyles.btnPrimaryTxt}>Revisar / Cancelar</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={dupStyles.btnSecondary}
              onPress={() => { setDuplicados(null); handleGuardar(true) }}
            >
              <Text style={dupStyles.btnSecondaryTxt}>Publicar de todos modos</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </KeyboardAvoidingView>
  )
}

const dupStyles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'center', alignItems: 'center', padding: 24 },
  card: { backgroundColor: '#fff', borderRadius: 18, padding: 22, width: '100%', maxWidth: 420 },
  titulo: { fontSize: 18, fontWeight: '800', color: '#b71c1c', marginBottom: 6 },
  sub: { fontSize: 13, color: '#555', lineHeight: 18, marginBottom: 14 },
  item: { borderWidth: 1, borderColor: '#eee', borderRadius: 10, padding: 10, marginBottom: 8, backgroundColor: '#fafafa' },
  itemCodigo: { fontSize: 11, fontWeight: '800', color: '#b71c1c', marginBottom: 2 },
  itemTitulo: { fontSize: 13, fontWeight: '700', color: '#1a1a2e', marginBottom: 2 },
  itemMeta: { fontSize: 12, color: '#777' },
  btnPrimary: { backgroundColor: '#1a6470', borderRadius: 12, paddingVertical: 13, alignItems: 'center', marginTop: 6 },
  btnPrimaryTxt: { color: '#fff', fontSize: 15, fontWeight: '700' },
  btnSecondary: { paddingVertical: 12, alignItems: 'center', marginTop: 4 },
  btnSecondaryTxt: { color: '#999', fontSize: 13, fontWeight: '600' },
})

const styles = StyleSheet.create({
  container: { flex: 1, padding: 24 },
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
  colaBox: {
    flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap',
    marginBottom: 12, padding: 12, borderRadius: 12,
    backgroundColor: '#0f2b30', borderWidth: 1, borderColor: '#1a647088',
  },
  colaTexto: { flex: 1, minWidth: 200, color: '#bfe3e8', fontSize: 13, fontWeight: '700', lineHeight: 18 },
  colaBoton: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 16, backgroundColor: '#1a6470' },
  colaBotonTexto: { color: '#fff', fontSize: 12.5, fontWeight: '800' },
  urlRepetidaBox: {
    marginTop: 10, borderWidth: 1.5, borderColor: '#b45309',
    backgroundColor: '#b4530918', borderRadius: 10, padding: 11,
  },
  urlRepetidaTitulo: { color: '#f59e0b', fontSize: 13, fontWeight: '800', marginBottom: 6 },
  urlRepetidaFila: { color: '#d4a157', fontSize: 11.5, fontWeight: '600', marginTop: 2 },
  urlRepetidaNota: { color: '#9a7030', fontSize: 11, marginTop: 8, lineHeight: 15 },
  fichaMsg: { fontSize: 12, color: '#2e7d32', marginTop: 6, fontWeight: '600' },
})

const imgViewerStyles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.92)', alignItems: 'center', justifyContent: 'center', padding: 16 },
  img: { width: '100%', height: '82%' },
  cerrar: { position: 'absolute', top: 40, right: 20, backgroundColor: 'rgba(255,255,255,0.15)', borderRadius: 20, paddingHorizontal: 16, paddingVertical: 8 },
  cerrarTxt: { color: '#fff', fontSize: 15, fontWeight: '700' },
})

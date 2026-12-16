// Reels de Valera University: videos cortos verticales, opcionales.
//
// Los archivos viven en Supabase Storage (bucket privado vu-reels, máx. 50 MB,
// fuera de la base de datos); la app pide URLs firmadas que caducan. Se
// reproducen dentro de la app: en web con <video> y en el celular con un
// WebView (la app no trae reproductor nativo y así no hace falta una build
// nueva de tiendas). Solo se monta el reel que está en pantalla, así no se
// descargan todos a la vez. Cada reel se puede descargar.

import { useState, useCallback, useRef, useEffect, createElement } from 'react'
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity, ActivityIndicator, Alert,
  Platform, Modal, TextInput, ViewToken, KeyboardAvoidingView, ScrollView,
} from 'react-native'
import { useFocusEffect, useLocalSearchParams, useNavigation } from 'expo-router'
import HeaderBack from '../../components/HeaderBack'
import { Ionicons } from '@expo/vector-icons'
import { WebView } from 'react-native-webview'
import * as FileSystem from 'expo-file-system'
import * as MediaLibrary from 'expo-media-library'
import * as ImagePicker from 'expo-image-picker'
import { comprimirVideo } from '../../lib/comprimir-video'
import { useSoltarArchivo, archivoComoAsset } from '../../lib/useSoltarArchivo'
import { portadaDeVideo } from '../../lib/portada-video'
import { abrirChatWhatsApp } from '../../lib/whatsapp'
import { normalizarTelefono } from '../../lib/telefono'
import { supabase } from '../../lib/supabase'

type Reel = { id: string; titulo: string; descripcion: string | null; archivo: string; created_at: string; compartible: boolean; portada: string | null }
type Urls = Record<string, { ver: string; descargar: string }>
// Tope mensual (función reels_estado): sin cupo se apagan descargas y luego los reels.
type Cupo = { ver: boolean; descargas: boolean; gb_mes: number; total_gb: number; descargas_gb: number; reanuda: string }

const ORO = '#c9a84c'
const BUCKET = 'vu-reels'
const PESO_MAX_MB = 100
const EXT: Record<string, string> = { 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm', 'video/x-m4v': 'm4v' }
const nombreArchivo = (titulo: string) =>
  (titulo.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 60) || 'reel') + '.mp4'

function diaReanuda(iso?: string) {
  if (!iso) return 'día 1'
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString('es-MX', { day: 'numeric', month: 'long', timeZone: 'UTC' })
}

function htmlVideo(src: string) {
  return `<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
<style>html,body{margin:0;height:100%;background:#000;overflow:hidden}video{width:100%;height:100%;object-fit:contain;background:#000}</style></head>
<body><video src="${src.replace(/"/g, '&quot;')}" playsinline autoplay loop controls controlslist="nodownload"></video></body></html>`
}

function Reproductor({ url }: { url: string }) {
  if (Platform.OS === 'web') {
    return createElement('video', {
      src: url, autoPlay: true, loop: true, controls: true, playsInline: true,
      style: { width: '100%', height: '100%', objectFit: 'contain', backgroundColor: '#000' },
    })
  }
  return (
    <WebView
      source={{ html: htmlVideo(url) }}
      style={{ flex: 1, backgroundColor: '#000' }}
      allowsInlineMediaPlayback
      mediaPlaybackRequiresUserAction={false}
      allowsFullscreenVideo
      originWhitelist={['*']}
      scrollEnabled={false}
    />
  )
}

export default function Reels() {
  const [reels, setReels] = useState<Reel[]>([])
  const [urls, setUrls] = useState<Urls>({})
  const [vistos, setVistos] = useState<Set<string>>(new Set())
  const [esAdmin, setEsAdmin] = useState(false)
  const [statsAbierto, setStatsAbierto] = useState(false)
  const [cupo, setCupo] = useState<Cupo | null>(null)
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [activo, setActivo] = useState(0)
  const [alto, setAlto] = useState(0)
  const [descargando, setDescargando] = useState<string | null>(null)
  const [subirAbierto, setSubirAbierto] = useState(false)
  const [ordenarAbierto, setOrdenarAbierto] = useState(false)
  const yo = useRef<string | null>(null)
  // Al salir de la pantalla se apaga el video: las pestañas dejan la pantalla
  // viva y el reel seguía sonando de fondo.
  const [enFoco, setEnFoco] = useState(true)
  useFocusEffect(useCallback(() => { setEnFoco(true); return () => setEnFoco(false) }, []))
  // Desde el menú de admin, "Atrás" regresa al menú (no a la University del equipo).
  const { desde } = useLocalSearchParams<{ desde?: string }>()
  const navigation = useNavigation()
  useEffect(() => {
    if (desde === 'admin') navigation.setOptions({ headerLeft: () => <HeaderBack to="/(admin)/propiedades" alwaysReplace /> })
  }, [desde, navigation])

  const cargar = useCallback(async () => {
    setCargando(true)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      yo.current = session?.user.id ?? null
      const [lista, perfil, vis] = await Promise.all([
        supabase.from('vu_reels').select('id, titulo, descripcion, archivo, created_at, compartible, portada').eq('publicado', true)
          .order('orden', { ascending: false }).order('created_at', { ascending: false }).limit(60),
        yo.current ? supabase.from('profiles').select('role').eq('id', yo.current).maybeSingle() : Promise.resolve({ data: null }),
        supabase.from('vu_reels_vistos').select('reel_id'),
      ])
      if (lista.error) throw lista.error
      const rs = (lista.data ?? []) as Reel[]
      setReels(rs)
      const admin = (perfil as any).data?.role === 'admin'
      setEsAdmin(admin)
      const { data: est } = await supabase.rpc('reels_estado')
      const c = (est ?? null) as Cupo | null
      setCupo(c)
      // En pausa: la base ya no firma URLs para el equipo; no se piden.
      if (c && !c.ver && !admin) { setUrls({}); setError(null); return }
      setVistos(new Set(((vis as any).data ?? []).map((v: any) => v.reel_id)))
      // URLs firmadas (6 h): una para ver y otra que fuerza la descarga con su nombre.
      const todas: Urls = {}
      if (rs.length) {
        const st = supabase.storage.from(BUCKET)
        const { data: ver, error: e1 } = await st.createSignedUrls(rs.map(r => r.archivo), 21600)
        if (e1) throw e1
        const porRuta = new Map((ver ?? []).map(v => [v.path, v.signedUrl]))
        const descargas = await Promise.all(rs.map(r => st.createSignedUrl(r.archivo, 21600, { download: nombreArchivo(r.titulo) })))
        rs.forEach((r, i) => {
          const v = porRuta.get(r.archivo)
          if (v) todas[r.id] = { ver: v, descargar: descargas[i].data?.signedUrl ?? v }
        })
      }
      setUrls(todas)
      setError(null)
    } catch (e: any) {
      setError(e?.message ?? 'No se pudieron cargar los reels')
    } finally {
      setCargando(false)
    }
  }, [])

  useFocusEffect(useCallback(() => { cargar() }, [cargar]))

  const marcarVisto = useCallback((id: string) => {
    if (!yo.current) return
    setVistos(prev => {
      if (prev.has(id)) return prev
      supabase.from('vu_reels_vistos').upsert({ user_id: yo.current, reel_id: id }).then(() => {})
      const n = new Set(prev); n.add(id); return n
    })
  }, [])

  // Se marca visto tras 2 s en pantalla (para quitar la etiqueta NUEVO).
  useEffect(() => {
    const r = reels[activo]
    if (!r) return
    const t = setTimeout(() => marcarVisto(r.id), 2000)
    return () => clearTimeout(t)
  }, [activo, reels, marcarVisto])

  // Web: la rueda del mouse / trackpad y las flechas avanzan UN reel por gesto.
  const listaRef = useRef<FlatList<Reel>>(null)
  const activoRef = useRef(0)
  activoRef.current = activo
  const totalRef = useRef(0)
  totalRef.current = reels.length
  useEffect(() => {
    if (Platform.OS !== 'web' || !enFoco || alto <= 0) return
    const nodo: HTMLElement | undefined = (listaRef.current as any)?.getScrollableNode?.()
    if (!nodo) return
    let bloqueado = false
    const ir = (paso: number) => {
      if (bloqueado) return
      const i = Math.max(0, Math.min(totalRef.current - 1, activoRef.current + paso))
      if (i === activoRef.current) return
      bloqueado = true
      listaRef.current?.scrollToIndex({ index: i, animated: true })
      setActivo(i)
      setTimeout(() => { bloqueado = false }, 650)
    }
    const rueda = (e: WheelEvent) => {
      e.preventDefault()
      if (Math.abs(e.deltaY) < 8) return
      ir(e.deltaY > 0 ? 1 : -1)
    }
    const tecla = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT' || (e.target as HTMLElement)?.tagName === 'TEXTAREA') return
      if (e.key === 'ArrowDown' || e.key === 'PageDown') { e.preventDefault(); ir(1) }
      if (e.key === 'ArrowUp' || e.key === 'PageUp') { e.preventDefault(); ir(-1) }
    }
    nodo.addEventListener('wheel', rueda, { passive: false })
    window.addEventListener('keydown', tecla)
    return () => { nodo.removeEventListener('wheel', rueda); window.removeEventListener('keydown', tecla) }
  }, [enFoco, alto, reels.length])

  const alCambiar = useRef(({ viewableItems }: { viewableItems: ViewToken[] }) => {
    const v = viewableItems.find(x => x.isViewable)
    if (v?.index != null) setActivo(v.index)
  }).current

  async function descargar(r: Reel) {
    const url = urls[r.id]?.descargar
    if (!url) return
    if (Platform.OS === 'web') {
      const a = document.createElement('a')
      a.href = url
      a.download = ''
      document.body.appendChild(a); a.click(); document.body.removeChild(a)
      return
    }
    const { status } = await MediaLibrary.requestPermissionsAsync()
    if (status !== 'granted') { Alert.alert('Sin permiso', 'Activa el acceso a la galería en ajustes.'); return }
    setDescargando(r.id)
    const local = `${FileSystem.cacheDirectory}reel_${r.id}.mp4`
    try {
      const res = await FileSystem.downloadAsync(url, local)
      if (res.status !== 200) throw new Error('No se pudo descargar')
      await MediaLibrary.saveToLibraryAsync(res.uri)
      Alert.alert('¡Guardado!', `"${r.titulo}" se guardó en tu galería.`)
    } catch (e: any) {
      Alert.alert('Error', e?.message ?? 'No se pudo guardar el video.')
    } finally {
      FileSystem.deleteAsync(local, { idempotent: true }).catch(() => {})
      setDescargando(null)
    }
  }

  // Compartir con clientes: enlace personal (con o sin datos de contacto).
  // Si se escoge un cliente del CRM, el enlace queda ligado a él: se anota en
  // su historial y al asesor le llega un aviso cuando lo abre.
  const [compartiendo, setCompartiendo] = useState<Reel | null>(null)
  const [clienteComp, setClienteComp] = useState<ClienteMini | null>(null)
  async function compartir(r: Reel, conContacto: boolean) {
    const cli = clienteComp
    setCompartiendo(null); setClienteComp(null)
    const { data: token, error: e } = await supabase.rpc('reel_compartir', { p_reel: r.id, p_con_contacto: conContacto, p_cliente: cli?.id ?? null })
    if (e || !token) { Alert.alert('No se pudo compartir', e?.message ?? ''); if (Platform.OS === 'web') window.alert(e?.message ?? 'No se pudo compartir'); return }
    const enlace = `https://valeraapp.valerarealestate.com/reel/${token}`
    const tel = cli?.telefono ? normalizarTelefono(cli.telefono) : ''
    const saludo = cli?.nombre ? `Hola ${cli.nombre.trim().split(/\s+/)[0]}, te comparto este video:\n` : ''
    abrirChatWhatsApp(`https://wa.me/${tel.length >= 12 ? tel : ''}?text=${encodeURIComponent(`${saludo}${r.titulo}\n${enlace}`)}`)
  }

  async function alternarCompartible(r: Reel) {
    const nuevo = !r.compartible
    setReels(prev => prev.map(x => (x.id === r.id ? { ...x, compartible: nuevo } : x)))
    const { error: e } = await supabase.from('vu_reels').update({ compartible: nuevo }).eq('id', r.id)
    if (e) setReels(prev => prev.map(x => (x.id === r.id ? { ...x, compartible: !nuevo } : x)))
  }

  function borrar(r: Reel) {
    const hacer = async () => {
      const { error: e1 } = await supabase.storage.from(BUCKET).remove([r.archivo])
      const { error: e2 } = await supabase.from('vu_reels').delete().eq('id', r.id)
      if (e1 || e2) { Alert.alert('Error', (e1 ?? e2)!.message); return }
      setReels(prev => prev.filter(x => x.id !== r.id))
    }
    if (Platform.OS === 'web') { if (window.confirm(`¿Borrar "${r.titulo}"?`)) hacer(); return }
    Alert.alert('Borrar reel', `¿Borrar "${r.titulo}"? No se puede deshacer.`, [
      { text: 'Cancelar', style: 'cancel' }, { text: 'Borrar', style: 'destructive', onPress: hacer },
    ])
  }

  const renderReel = ({ item, index }: { item: Reel; index: number }) => {
    const enPantalla = index === activo
    const url = urls[item.id]?.ver
    return (
      <View style={[{ height: alto, backgroundColor: '#000' }, Platform.OS === 'web' && ({ scrollSnapAlign: 'start', scrollSnapStop: 'always' } as any)]}>
        {enPantalla && enFoco && url ? <Reproductor url={url} /> : (
          <View style={s.placeholder}><Ionicons name="play-circle-outline" size={64} color="#ffffff55" /></View>
        )}
        <View style={s.info} pointerEvents="box-none">
          {!vistos.has(item.id) && <Text style={s.nuevo}>NUEVO</Text>}
          <Text style={s.titulo} numberOfLines={2}>{item.titulo}</Text>
          {item.descripcion ? <Text style={s.desc} numberOfLines={3}>{item.descripcion}</Text> : null}
        </View>
        <View style={s.acciones}>
          {(esAdmin || cupo?.descargas !== false) ? (
            <TouchableOpacity style={s.accion} onPress={() => descargar(item)} disabled={descargando === item.id} accessibilityLabel="Descargar">
              {descargando === item.id ? <ActivityIndicator color="#fff" /> : <Ionicons name="download-outline" size={26} color="#fff" />}
              <Text style={s.accionTxt}>Descargar</Text>
            </TouchableOpacity>
          ) : (
            <View style={[s.accion, { opacity: 0.6 }]}>
              <Ionicons name="cloud-offline-outline" size={24} color="#fff" />
              <Text style={s.accionTxt}>{`Descargas\nhasta el ${diaReanuda(cupo?.reanuda)}`}</Text>
            </View>
          )}
          {item.compartible && (
            <TouchableOpacity style={s.accion} onPress={() => setCompartiendo(item)} accessibilityLabel="Compartir con un cliente">
              <Ionicons name="paper-plane-outline" size={24} color="#fff" />
              <Text style={s.accionTxt}>Compartir</Text>
            </TouchableOpacity>
          )}
          {esAdmin && (
            <TouchableOpacity style={s.accion} onPress={() => alternarCompartible(item)} accessibilityLabel="Permitir compartir con clientes">
              <Ionicons name={item.compartible ? 'people' : 'lock-closed-outline'} size={22} color={item.compartible ? '#7fd8a8' : '#fff'} />
              <Text style={s.accionTxt}>{item.compartible ? 'Para\nclientes' : 'Solo\nequipo'}</Text>
            </TouchableOpacity>
          )}
          {esAdmin && (
            <TouchableOpacity style={s.accion} onPress={() => borrar(item)} accessibilityLabel="Borrar">
              <Ionicons name="trash-outline" size={24} color="#fff" />
              <Text style={s.accionTxt}>Borrar</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>
    )
  }

  return (
    <View style={s.cont} onLayout={e => setAlto(e.nativeEvent.layout.height)}>
      {cargando && !reels.length ? <ActivityIndicator style={{ flex: 1 }} color={ORO} />
        : (cupo && !cupo.ver && !esAdmin) ? (
          <View style={s.centro}>
            <Ionicons name="pause-circle-outline" size={56} color={ORO} />
            <Text style={s.vacioTxt}>Los reels están en pausa este mes para cuidar el consumo.{'\n'}Vuelven el {diaReanuda(cupo.reanuda)}.</Text>
          </View>
        ) : error ? (
          <View style={s.centro}>
            <Text style={s.vacioTxt}>{error}</Text>
            <TouchableOpacity onPress={cargar} style={s.btnOro}><Text style={s.btnOroTxt}>Reintentar</Text></TouchableOpacity>
          </View>
        ) : !reels.length ? (
          <View style={s.centro}>
            <Ionicons name="film-outline" size={56} color={ORO} />
            <Text style={s.vacioTxt}>Todavía no hay reels.</Text>
          </View>
        ) : alto > 0 && (
          <FlatList
            ref={listaRef}
            data={reels}
            keyExtractor={r => r.id}
            renderItem={renderReel}
            // Un reel por deslizón (como Instagram): sin esto un deslizón
            // fuerte se saltaba varios.
            snapToInterval={alto}
            snapToAlignment="start"
            decelerationRate="fast"
            disableIntervalMomentum
            style={Platform.OS === 'web' ? ({ scrollSnapType: 'y mandatory' } as any) : undefined}
            showsVerticalScrollIndicator={false}
            onViewableItemsChanged={alCambiar}
            viewabilityConfig={{ itemVisiblePercentThreshold: 60 }}
            getItemLayout={(_, i) => ({ length: alto, offset: alto * i, index: i })}
            windowSize={3}
            extraData={{ activo, urls, vistos, descargando }}
          />
        )}

      {esAdmin && (
        <View style={s.adminBarra}>
          <TouchableOpacity style={[s.fabSubir, s.btnOrdenar]} onPress={() => setStatsAbierto(true)} accessibilityLabel="Estadísticas de reels">
            <Ionicons name="stats-chart" size={16} color="#fff" />
            <Text style={[s.fabSubirTxt, { color: '#fff' }]}>Estadísticas</Text>
          </TouchableOpacity>
          {reels.length > 1 && (
            <TouchableOpacity style={[s.fabSubir, s.btnOrdenar]} onPress={() => setOrdenarAbierto(true)} accessibilityLabel="Ordenar reels">
              <Ionicons name="swap-vertical" size={18} color="#fff" />
              <Text style={[s.fabSubirTxt, { color: '#fff' }]}>Ordenar</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity style={s.fabSubir} onPress={() => setSubirAbierto(true)} accessibilityLabel="Subir reel">
            <Ionicons name="add" size={22} color="#0d1b2a" />
            <Text style={s.fabSubirTxt}>Subir reel</Text>
          </TouchableOpacity>
        </View>
      )}
      {statsAbierto && <EstadisticasReels onCerrar={() => setStatsAbierto(false)} />}
      {ordenarAbierto && (
        <OrdenarReels reels={reels} onCerrar={() => setOrdenarAbierto(false)}
          onGuardado={nuevos => { setReels(nuevos); setActivo(0); setOrdenarAbierto(false) }} />
      )}
      {compartiendo && (
        <Modal visible transparent animationType="fade" onRequestClose={() => { setCompartiendo(null); setClienteComp(null) }}>
          <View style={s.modalFondo}>
            <View style={s.modal}>
              <Text style={s.modalTitulo}>Compartir con un cliente</Text>
              <Text style={{ color: '#9fb3c4', fontSize: 13 }}>Se abre WhatsApp con el enlace de “{compartiendo.titulo}”. El cliente lo ve sin cuenta.</Text>
              <ElegirCliente elegido={clienteComp} onElegir={setClienteComp} />
              <TouchableOpacity style={s.opcion} onPress={() => compartir(compartiendo, true)}>
                <Ionicons name="person-circle-outline" size={26} color={ORO} />
                <View style={{ flex: 1 }}>
                  <Text style={s.opcionTit}>Con mis datos de contacto</Text>
                  <Text style={s.opcionSub}>Abajo del video sale tu nombre, tu foto y un botón para que te escriba por WhatsApp.</Text>
                </View>
              </TouchableOpacity>
              <TouchableOpacity style={s.opcion} onPress={() => compartir(compartiendo, false)}>
                <Ionicons name="eye-off-outline" size={26} color={ORO} />
                <View style={{ flex: 1 }}>
                  <Text style={s.opcionTit}>Sin contacto</Text>
                  <Text style={s.opcionSub}>Solo el video con la marca de Valera.</Text>
                </View>
              </TouchableOpacity>
              <View style={s.modalBotones}>
                <TouchableOpacity onPress={() => { setCompartiendo(null); setClienteComp(null) }} style={s.btnGris}><Text style={s.btnGrisTxt}>Cancelar</Text></TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>
      )}
      {subirAbierto && <SubirReel onCerrar={() => setSubirAbierto(false)} onListo={() => { setSubirAbierto(false); cargar() }} />}
    </View>
  )
}

// ── Ordenar (solo admin) ─────────────────────────────────────────────────────
// El primero de la lista es el primero que ve el equipo. Se guarda como
// "orden" descendente (el de arriba lleva el número más alto).

function OrdenarReels({ reels, onCerrar, onGuardado }: { reels: Reel[]; onCerrar: () => void; onGuardado: (r: Reel[]) => void }) {
  const [lista, setLista] = useState(reels)
  const [guardando, setGuardando] = useState(false)
  const mover = (i: number, a: number) => setLista(prev => {
    if (a < 0 || a >= prev.length) return prev
    const n = [...prev]; const [x] = n.splice(i, 1); n.splice(a, 0, x); return n
  })
  async function guardar() {
    setGuardando(true)
    const total = lista.length
    const resultados = await Promise.all(lista.map((r, i) => supabase.from('vu_reels').update({ orden: total - i }).eq('id', r.id)))
    setGuardando(false)
    const err = resultados.find(r => r.error)?.error
    if (err) { Alert.alert('No se pudo guardar el orden', err.message); return }
    onGuardado(lista)
  }
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onCerrar}>
      <View style={s.modalFondo}>
        <View style={[s.modal, { maxHeight: '85%' }]}>
          <Text style={s.modalTitulo}>Ordenar reels</Text>
          <Text style={{ color: '#9fb3c4', fontSize: 12 }}>El de arriba es el primero que ve el equipo.</Text>
          <ScrollView style={{ flexGrow: 0 }}>
            {lista.map((r, i) => (
              <View key={r.id} style={s.filaOrden}>
                <Text style={s.filaNum}>{i + 1}</Text>
                <Text style={s.filaTitulo} numberOfLines={2}>{r.titulo}</Text>
                <TouchableOpacity onPress={() => mover(i, 0)} disabled={i === 0} style={[s.filaBtn, i === 0 && { opacity: 0.3 }]} accessibilityLabel="Poner primero">
                  <Text style={s.filaBtnTxt}>Primero</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => mover(i, i - 1)} disabled={i === 0} style={[s.filaIcono, i === 0 && { opacity: 0.3 }]} accessibilityLabel="Subir">
                  <Ionicons name="arrow-up" size={18} color="#fff" />
                </TouchableOpacity>
                <TouchableOpacity onPress={() => mover(i, i + 1)} disabled={i === lista.length - 1} style={[s.filaIcono, i === lista.length - 1 && { opacity: 0.3 }]} accessibilityLabel="Bajar">
                  <Ionicons name="arrow-down" size={18} color="#fff" />
                </TouchableOpacity>
              </View>
            ))}
          </ScrollView>
          <View style={s.modalBotones}>
            <TouchableOpacity onPress={onCerrar} disabled={guardando} style={s.btnGris}><Text style={s.btnGrisTxt}>Cancelar</Text></TouchableOpacity>
            <TouchableOpacity onPress={guardar} disabled={guardando} style={[s.btnOro, guardando && { opacity: 0.5 }]}>
              <Text style={s.btnOroTxt}>{guardando ? 'Guardando…' : 'Guardar orden'}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  )
}

// ── Subir (solo admin) ───────────────────────────────────────────────────────

type Elegido = { uri: string; tipo: string; peso: number; archivo?: File }

function SubirReel({ onCerrar, onListo }: { onCerrar: () => void; onListo: () => void }) {
  const [video, setVideo] = useState<Elegido | null>(null)
  const [titulo, setTitulo] = useState('')
  const [descripcion, setDescripcion] = useState('')
  const [compartible, setCompartible] = useState(false)
  const [progreso, setProgreso] = useState<number | null>(null)
  const [comprimiendo, setComprimiendo] = useState<number | null>(null)
  // Web: también se puede arrastrar el video sobre el recuadro.
  const zona = useSoltarArchivo(f => { usarVideo({ ...archivoComoAsset(f), fileSize: f.size }) }, 'video/', comprimiendo == null && progreso == null)

  async function elegir() {
    const r = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['videos'] as any,
      // iPhone: lo baja a 720p al elegirlo (en Android no existe esta opción).
      videoExportPreset: ImagePicker.VideoExportPreset.H264_1280x720,
      quality: 1,
    })
    if (r.canceled || !r.assets[0]) return
    await usarVideo(r.assets[0] as any)
  }

  async function usarVideo(a: any) {
    let peso = a.fileSize ?? 0
    if (!peso && Platform.OS !== 'web') {
      const info: any = await FileSystem.getInfoAsync(a.uri)
      peso = info.size ?? 0
    }
    const archivo: File | undefined = a.file
    // En web se comprime a 720p antes de subir (lib/comprimir-video.web.ts).
    if (archivo) {
      setComprimiendo(0)
      const c = await comprimirVideo(archivo, setComprimiendo)
      setComprimiendo(null)
      if (c) {
        const f = new File([c.blob], 'reel.mp4', { type: 'video/mp4' })
        setVideo({ uri: c.uri, tipo: 'video/mp4', peso: c.peso, archivo: f })
        return
      }
    }
    setVideo({ uri: a.uri, tipo: a.mimeType ?? archivo?.type ?? 'video/mp4', peso: peso || archivo?.size || 0, archivo })
  }

  async function subir() {
    if (!video || !titulo.trim()) return
    setProgreso(0)
    try {
      const ext = EXT[video.tipo]
      if (!ext) throw new Error('Solo se aceptan videos MP4, MOV o WEBM.')
      const ruta = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${ext}`
      const { data: firma, error: e1 } = await supabase.storage.from(BUCKET).createSignedUploadUrl(ruta)
      if (e1 || !firma) throw new Error(e1?.message ?? 'No se pudo preparar la subida')
      const urlSubida = firma.signedUrl

      if (Platform.OS === 'web') {
        const cuerpo: Blob = video.archivo ?? await (await fetch(video.uri)).blob()
        await new Promise<void>((ok, mal) => {
          const x = new XMLHttpRequest()
          x.open('PUT', urlSubida)
          x.setRequestHeader('Content-Type', video.tipo)
          x.upload.onprogress = ev => { if (ev.lengthComputable) setProgreso(ev.loaded / ev.total) }
          x.onload = () => (x.status < 300 ? ok() : mal(new Error(`El servidor respondió ${x.status}${x.status === 413 ? ' (video muy pesado)' : ''}`)))
          x.onerror = () => mal(new Error('Falló la subida (revisa tu conexión)'))
          x.send(cuerpo)
        })
      } else {
        const tarea = FileSystem.createUploadTask(urlSubida, video.uri, {
          httpMethod: 'PUT', uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
          headers: { 'Content-Type': video.tipo },
        }, ev => setProgreso(ev.totalBytesSent / Math.max(1, ev.totalBytesExpectedToSend)))
        const res = await tarea.uploadAsync()
        if (!res || res.status >= 300) throw new Error(`El servidor respondió ${res?.status}${res?.status === 413 ? ' (video muy pesado)' : ''}`)
      }

      // Portada para la vista previa de WhatsApp (solo web; en el celular se omite).
      let portada: string | null = null
      try {
        const img = await portadaDeVideo(video.archivo ?? video.uri)
        if (img) {
          const rp = ruta.replace(/\.[^.]+$/, '.jpg')
          const { error: ep } = await supabase.storage.from('vu-reels-portadas').upload(rp, img, { contentType: 'image/jpeg', upsert: true })
          if (!ep) portada = rp
        }
      } catch { /* sin portada: la vista previa usa el logo */ }

      const { data: ses } = await supabase.auth.getSession()
      const { error: e2 } = await supabase.from('vu_reels').insert({
        titulo: titulo.trim(), descripcion: descripcion.trim() || null, archivo: ruta,
        peso_bytes: video.peso || null, created_by: ses.session?.user.id ?? null,
        compartible, portada,
      })
      if (e2) {
        supabase.storage.from(BUCKET).remove([ruta]).then(() => {})
        throw new Error(e2.message)
      }
      onListo()
    } catch (e: any) {
      setProgreso(null)
      Alert.alert('No se pudo subir', e?.message ?? 'Error desconocido')
      if (Platform.OS === 'web') window.alert(e?.message ?? 'No se pudo subir')
    }
  }

  const mb = video ? video.peso / 1048576 : 0
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onCerrar}>
      <KeyboardAvoidingView style={s.modalFondo} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={s.modal} keyboardShouldPersistTaps="handled">
          <Text style={s.modalTitulo}>Subir reel</Text>
          <TouchableOpacity style={[s.elegir, zona.encima && { borderColor: ORO, backgroundColor: '#c9a84c22' }]} onPress={elegir} disabled={progreso != null || comprimiendo != null} ref={zona.ref as any}>
            <Ionicons name={video ? 'checkmark-circle' : 'videocam-outline'} size={28} color={ORO} />
            <Text style={s.elegirTxt}>{zona.encima ? 'Suelta el video aquí' : comprimiendo != null ? `Comprimiendo… ${Math.round(comprimiendo * 100)}%` : video ? `Video elegido · ${mb.toFixed(1)} MB` : Platform.OS === 'web' ? 'Elegir o arrastrar video vertical' : 'Elegir video vertical'}</Text>
          </TouchableOpacity>
          {mb > PESO_MAX_MB && <Text style={s.aviso}>Pesa más de {PESO_MAX_MB} MB. Expórtalo en 720p (CapCut: Exportar → Resolución 720p) y vuelve a elegirlo.</Text>}
          {mb > 50 && mb <= PESO_MAX_MB && <Text style={s.avisoSuave}>Pesa {mb.toFixed(0)} MB. Si lo exportas en 720p carga más rápido para el equipo.</Text>}
          <TextInput style={s.input} placeholder="Título" placeholderTextColor="#7a8a99" value={titulo} onChangeText={setTitulo} maxLength={120} />
          <TextInput style={[s.input, { height: 80 }]} placeholder="Descripción (opcional)" placeholderTextColor="#7a8a99"
            value={descripcion} onChangeText={setDescripcion} maxLength={600} multiline />
          <TouchableOpacity style={s.casilla} onPress={() => setCompartible(v => !v)} accessibilityRole="checkbox" accessibilityState={{ checked: compartible }}>
            <Ionicons name={compartible ? 'checkbox' : 'square-outline'} size={22} color={ORO} />
            <Text style={s.casillaTxt}>Se puede compartir con clientes{'\n'}<Text style={{ color: '#9fb3c4', fontSize: 12 }}>Déjalo sin marcar si es capacitación interna.</Text></Text>
          </TouchableOpacity>
          {progreso != null && (
            <View style={s.barra}><View style={[s.barraLlena, { width: `${Math.round(progreso * 100)}%` }]} /></View>
          )}
          <View style={s.modalBotones}>
            <TouchableOpacity onPress={onCerrar} disabled={progreso != null} style={s.btnGris}><Text style={s.btnGrisTxt}>Cancelar</Text></TouchableOpacity>
            <TouchableOpacity onPress={subir} disabled={!video || !titulo.trim() || mb > PESO_MAX_MB || progreso != null}
              style={[s.btnOro, (!video || !titulo.trim() || mb > PESO_MAX_MB || progreso != null) && { opacity: 0.5 }]}>
              <Text style={s.btnOroTxt}>{progreso != null ? `Subiendo ${Math.round(progreso * 100)}%` : 'Subir'}</Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  )
}

type StatReel = { id: string; titulo: string; publicado: boolean; compartible: boolean; vistos_equipo: number; enlaces: number; a_clientes: number; aperturas: number; enlaces_abiertos: number }
type StatPersona = { nombre: string | null; enlaces: number; a_clientes: number; aperturas: number }

// Tablero para admins: qué reels ve el equipo y cuáles funcionan con clientes.
function EstadisticasReels({ onCerrar }: { onCerrar: () => void }) {
  const [datos, setDatos] = useState<{ equipo: number; reels: StatReel[]; personas: StatPersona[] } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [detalle, setDetalle] = useState<string | null>(null)
  useEffect(() => {
    supabase.rpc('reels_estadisticas').then(({ data, error: e }) => {
      if (e) setError(e.message); else setDatos(data as any)
    })
  }, [])
  const tot = (k: keyof StatReel) => (datos?.reels ?? []).reduce((a, r) => a + Number(r[k] ?? 0), 0)
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onCerrar}>
      <View style={s.modalFondo}>
        <View style={[s.modal, { maxHeight: '88%' }]}>
          <Text style={s.modalTitulo}>Estadísticas de reels</Text>
          {error ? <Text style={{ color: '#ff8a80' }}>{error}</Text>
          : !datos ? <ActivityIndicator color={ORO} style={{ marginVertical: 30 }} />
          : (
            <ScrollView contentContainerStyle={{ gap: 14, paddingBottom: 6 }}>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                {[
                  { n: tot('enlaces'), l: 'enlaces creados' },
                  { n: tot('a_clientes'), l: 'a clientes del CRM' },
                  { n: tot('aperturas'), l: 'veces abiertos' },
                ].map(x => (
                  <View key={x.l} style={s.statTile}>
                    <Text style={s.statNum}>{x.n}</Text>
                    <Text style={s.statLbl}>{x.l}</Text>
                  </View>
                ))}
              </View>

              <Text style={s.cliTitulo}>Por reel</Text>
              {datos.reels.map(r => {
                const pct = datos.equipo ? Math.min(1, r.vistos_equipo / datos.equipo) : 0
                const abierto = detalle === r.id
                return (
                  <TouchableOpacity key={r.id} style={s.statFila} activeOpacity={0.8} onPress={() => setDetalle(abierto ? null : r.id)}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <Ionicons name={abierto ? 'chevron-down' : 'chevron-forward'} size={16} color="#9fb3c4" />
                      <Text style={[s.opcionTit, { flex: 1, fontSize: 14 }]} numberOfLines={1}>{r.titulo}</Text>
                      {!r.publicado && <Text style={s.statEtq}>Oculto</Text>}
                      <Text style={s.statEtq}>{r.compartible ? 'Para clientes' : 'Solo equipo'}</Text>
                    </View>
                    <View style={s.statBarra}><View style={[s.statBarraLlena, { width: `${Math.round(pct * 100)}%` }]} /></View>
                    <Text style={s.opcionSub}>
                      Lo vieron {r.vistos_equipo} de {datos.equipo} del equipo
                      {r.compartible ? `  ·  ${r.enlaces} enlaces (${r.a_clientes} a clientes)  ·  abierto ${r.aperturas} ${r.aperturas === 1 ? 'vez' : 'veces'}` : ''}
                    </Text>
                    {abierto && <DetalleReel reelId={r.id} />}
                  </TouchableOpacity>
                )
              })}

              <Text style={s.cliTitulo}>Quién comparte más</Text>
              {datos.personas.length === 0
                ? <Text style={s.opcionSub}>Nadie ha compartido todavía.</Text>
                : datos.personas.map((p, i) => (
                  <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Text style={{ color: '#9fb3c4', width: 18, fontSize: 13 }}>{i + 1}.</Text>
                    <Text style={{ color: '#fff', flex: 1, fontSize: 14 }} numberOfLines={1}>{p.nombre || 'Sin nombre'}</Text>
                    <Text style={s.opcionSub}>{p.enlaces} enlaces · {p.aperturas} abiertos</Text>
                  </View>
                ))}
            </ScrollView>
          )}
          <View style={s.modalBotones}>
            <TouchableOpacity onPress={onCerrar} style={s.btnGris}><Text style={s.btnGrisTxt}>Cerrar</Text></TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  )
}

type Detalle = {
  vieron: { nombre: string; fecha: string }[]
  faltan: string[]
  clientes: { cliente: string; asesor: string; vistas: number; ultima: string | null }[]
  enlaces_sin_cliente: { asesor: string; vistas: number; ultima: string | null }[]
}
const fechaCorta = (iso: string | null) => iso
  ? new Date(iso).toLocaleString('es-MX', { timeZone: 'America/Mexico_City', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
  : ''

// Al tocar un reel en Estadísticas: quién lo vio, quién falta y a qué clientes se mandó.
function DetalleReel({ reelId }: { reelId: string }) {
  const [d, setD] = useState<Detalle | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [verFaltan, setVerFaltan] = useState(false)
  useEffect(() => {
    supabase.rpc('reels_quien_vio', { p_reel: reelId }).then(({ data, error: e }) => {
      if (e) setErr(e.message); else setD(data as any)
    })
  }, [reelId])
  if (err) return <Text style={{ color: '#ff8a80', fontSize: 12 }}>{err}</Text>
  if (!d) return <ActivityIndicator color={ORO} style={{ marginVertical: 8 }} />
  const fila = (izq: string, der: string, k: string | number) => (
    <View key={k} style={{ flexDirection: 'row', gap: 8, paddingVertical: 2 }}>
      <Text style={{ color: '#fff', fontSize: 13, flex: 1 }} numberOfLines={1}>{izq}</Text>
      <Text style={{ color: '#9fb3c4', fontSize: 12 }}>{der}</Text>
    </View>
  )
  return (
    <View style={s.detalle}>
      <Text style={s.detTit}>Lo vieron ({d.vieron.length})</Text>
      {d.vieron.length === 0 ? <Text style={s.opcionSub}>Nadie todavía.</Text>
        : d.vieron.map((v, i) => fila(v.nombre, fechaCorta(v.fecha), i))}

      {d.faltan.length > 0 && (
        <>
          <TouchableOpacity onPress={() => setVerFaltan(x => !x)} style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 8 }}>
            <Text style={s.detTit}>Les falta verlo ({d.faltan.length})</Text>
            <Ionicons name={verFaltan ? 'chevron-up' : 'chevron-down'} size={14} color="#9fb3c4" />
          </TouchableOpacity>
          {verFaltan && <Text style={{ color: '#c8d3dd', fontSize: 13, lineHeight: 19 }}>{d.faltan.join(', ')}</Text>}
        </>
      )}

      {(d.clientes.length > 0 || d.enlaces_sin_cliente.length > 0) && (
        <>
          <Text style={[s.detTit, { marginTop: 8 }]}>Clientes</Text>
          {d.clientes.map((c, i) => fila(`${c.cliente} · de ${c.asesor}`,
            c.vistas > 0 ? `abierto ${c.vistas}× · ${fechaCorta(c.ultima)}` : 'no lo ha abierto', `c${i}`))}
          {d.enlaces_sin_cliente.map((c, i) => fila(`Enlace general de ${c.asesor}`,
            c.vistas > 0 ? `abierto ${c.vistas}× · ${fechaCorta(c.ultima)}` : 'sin abrir', `e${i}`))}
        </>
      )}
    </View>
  )
}

type ClienteMini = { id: string; nombre: string | null; telefono: string | null }

// Buscador de SUS clientes (opcional). Sin escoger, el enlace es genérico.
function ElegirCliente({ elegido, onElegir }: { elegido: ClienteMini | null; onElegir: (c: ClienteMini | null) => void }) {
  const [q, setQ] = useState('')
  const [lista, setLista] = useState<ClienteMini[]>([])
  useEffect(() => {
    if (elegido) return
    let vivo = true
    const t = setTimeout(async () => {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) return
      let consulta = supabase.from('clientes').select('id, nombre, telefono')
        .eq('responsable_id', user.id).is('eliminado_at', null)
        .order('updated_at', { ascending: false }).limit(5)
      const txt = q.trim()
      if (txt) consulta = consulta.ilike('nombre', `%${txt.replace(/[%_,()]/g, ' ')}%`)
      const { data } = await consulta
      if (vivo) setLista((data ?? []) as ClienteMini[])
    }, q ? 300 : 0)
    return () => { vivo = false; clearTimeout(t) }
  }, [q, elegido])

  if (elegido) {
    return (
      <View style={s.cliElegido}>
        <Ionicons name="person" size={18} color={ORO} />
        <View style={{ flex: 1 }}>
          <Text style={s.opcionTit} numberOfLines={1}>{elegido.nombre || 'Sin nombre'}</Text>
          <Text style={s.opcionSub}>Te aviso cuando lo abra y queda en su historial.</Text>
        </View>
        <TouchableOpacity onPress={() => onElegir(null)} accessibilityLabel="Quitar cliente" hitSlop={10}>
          <Ionicons name="close-circle" size={22} color="#9fb3c4" />
        </TouchableOpacity>
      </View>
    )
  }
  return (
    <View style={{ gap: 6 }}>
      <Text style={s.cliTitulo}>¿A cuál de tus clientes? <Text style={{ color: '#7a8a99', fontWeight: '400' }}>(opcional)</Text></Text>
      <TextInput style={s.input} placeholder="Buscar cliente…" placeholderTextColor="#7a8a99" value={q} onChangeText={setQ} />
      {lista.map(c => (
        <TouchableOpacity key={c.id} style={s.cliFila} onPress={() => onElegir(c)}>
          <Ionicons name="person-outline" size={16} color="#9fb3c4" />
          <Text style={{ color: '#fff', fontSize: 14, flex: 1 }} numberOfLines={1}>{c.nombre || 'Sin nombre'}</Text>
          {!!c.telefono && <Ionicons name="logo-whatsapp" size={14} color="#25D366" />}
        </TouchableOpacity>
      ))}
    </View>
  )
}

const s = StyleSheet.create({
  opcion: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderColor: '#2a475e', borderRadius: 12, padding: 12 },
  opcionTit: { color: '#fff', fontSize: 15, fontWeight: '700' },
  opcionSub: { color: '#9fb3c4', fontSize: 12, marginTop: 2 },
  cliTitulo: { color: '#fff', fontSize: 13, fontWeight: '700' },
  statTile: { flex: 1, backgroundColor: '#0d1b2a', borderRadius: 12, padding: 10, alignItems: 'center' },
  statNum: { color: '#fff', fontSize: 22, fontWeight: '800' },
  statLbl: { color: '#9fb3c4', fontSize: 11, textAlign: 'center', marginTop: 2 },
  statFila: { gap: 6, backgroundColor: '#0d1b2a', borderRadius: 10, padding: 10 },
  detalle: { borderTopWidth: 1, borderTopColor: '#2a475e', marginTop: 4, paddingTop: 8, gap: 2 },
  detTit: { color: ORO, fontSize: 12, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5 },
  statEtq: { color: '#9fb3c4', fontSize: 10, borderWidth: 1, borderColor: '#2a475e', borderRadius: 8, paddingHorizontal: 6, paddingVertical: 1 },
  statBarra: { height: 6, borderRadius: 3, backgroundColor: '#2a475e', overflow: 'hidden' },
  statBarraLlena: { height: '100%', borderRadius: 3, backgroundColor: ORO },
  cliFila: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, paddingHorizontal: 10, borderRadius: 8, backgroundColor: '#0d1b2a' },
  cliElegido: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderColor: ORO, borderRadius: 12, padding: 10 },
  casilla: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  casillaTxt: { color: '#fff', fontSize: 14, flex: 1 },
  cont: { flex: 1, backgroundColor: '#000' },
  centro: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14, padding: 24 },
  vacioTxt: { color: '#ddd', fontSize: 15, textAlign: 'center' },
  placeholder: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  info: { position: 'absolute', left: 14, right: 90, bottom: 28 },
  nuevo: { alignSelf: 'flex-start', backgroundColor: ORO, color: '#0d1b2a', fontWeight: '800', fontSize: 11, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 6, marginBottom: 6, overflow: 'hidden' },
  titulo: { color: '#fff', fontSize: 17, fontWeight: '800', textShadowColor: '#000', textShadowRadius: 6 },
  desc: { color: '#eee', fontSize: 13, marginTop: 4, textShadowColor: '#000', textShadowRadius: 6 },
  acciones: { position: 'absolute', right: 10, bottom: 90, gap: 18, alignItems: 'center' },
  accion: { alignItems: 'center', backgroundColor: '#00000066', borderRadius: 30, padding: 10, minWidth: 64 },
  accionTxt: { color: '#fff', fontSize: 11, marginTop: 2, fontWeight: '600' },
  adminBarra: { position: 'absolute', top: 12, right: 12, flexDirection: 'row', gap: 8 },
  btnOrdenar: { backgroundColor: '#00000099', borderWidth: 1, borderColor: '#ffffff55' },
  filaOrden: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: '#2a475e' },
  filaNum: { color: ORO, fontWeight: '800', width: 22, textAlign: 'center' },
  filaTitulo: { color: '#fff', flex: 1, fontSize: 14 },
  filaBtn: { borderWidth: 1, borderColor: ORO, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 5 },
  filaBtnTxt: { color: ORO, fontSize: 12, fontWeight: '700' },
  filaIcono: { backgroundColor: '#0d1b2a', borderRadius: 8, padding: 6 },
  fabSubir: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: ORO, borderRadius: 20, paddingHorizontal: 14, paddingVertical: 8 },
  fabSubirTxt: { color: '#0d1b2a', fontWeight: '800', fontSize: 13 },
  modalFondo: { flex: 1, backgroundColor: '#000000aa', justifyContent: 'flex-end' },
  modal: { backgroundColor: '#1a2d3e', borderTopLeftRadius: 18, borderTopRightRadius: 18, padding: 18, gap: 12 },
  modalTitulo: { color: '#fff', fontSize: 18, fontWeight: '800' },
  elegir: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderColor: '#2a475e', borderStyle: 'dashed', borderRadius: 12, padding: 16 },
  elegirTxt: { color: '#fff', fontSize: 14, fontWeight: '600' },
  aviso: { color: '#ff8a80', fontSize: 12 },
  avisoSuave: { color: '#d8c38a', fontSize: 12 },
  input: { backgroundColor: '#0d1b2a', color: '#fff', borderRadius: 10, borderWidth: 1, borderColor: '#2a475e', paddingHorizontal: 12, paddingVertical: 10, fontSize: 14 },
  barra: { height: 8, backgroundColor: '#0d1b2a', borderRadius: 4, overflow: 'hidden' },
  barraLlena: { height: 8, backgroundColor: ORO },
  modalBotones: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 4 },
  btnOro: { backgroundColor: ORO, borderRadius: 10, paddingHorizontal: 18, paddingVertical: 10 },
  btnOroTxt: { color: '#0d1b2a', fontWeight: '800' },
  btnGris: { borderRadius: 10, paddingHorizontal: 18, paddingVertical: 10, borderWidth: 1, borderColor: '#2a475e' },
  btnGrisTxt: { color: '#ddd', fontWeight: '600' },
})

import { useState, useCallback, useRef, useEffect, memo } from 'react'
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  TextInput, ActivityIndicator, Platform, Alert, Image,
} from 'react-native'
import { useFocusEffect, router } from 'expo-router'
import * as ImagePicker from 'expo-image-picker'
import * as Notifications from 'expo-notifications'
import Constants from 'expo-constants'
import { supabase } from '../../lib/supabase'
import { getUsuarioActual } from '../../lib/sesion'
import { cerrarSesionUsuario } from '../../lib/cuentas'
import { esAliado } from '../../lib/permisos'
import { MiAgenciaAliadoContent } from './mi-agencia-aliado'
import { useTheme, useColors } from '../../lib/ThemeContext'
import { useVistaComo } from '../../lib/VistaComo'
import {
  PATRONES_ANIMADOS, FIGURAS_NIVEL, baseColorDeAcento, AnimatedGradientView, AccentBackground, precioPatron,
} from '../../lib/patrones'
import ToggleSwitch from '../../components/ToggleSwitch'
import CambiarCuenta from '../../components/CambiarCuenta'
import ConfigAlarma from '../../components/ConfigAlarma'
import MisLinksPublicos from '../../components/MisLinksPublicos'
import { getUserStats, calcularNivel, infoNivel, tituloPorNivel, type UserStats } from '../../lib/gamification'
import { marcoPorNivel } from '../../lib/marcos'
import { AVATARES_PREMIUM, GIF_AVATAR } from '../../lib/avatares'
import { usePullRefresh } from '../../hooks/usePullRefresh'
import { useCargaDatos } from '../../lib/CargaDatos'
import { queryClient } from '../../lib/queryClient'
import { useUsaBotCampanias } from '../../lib/usaBotCampanias'

const COLORES_LIBRES = [
  '#1a6470', '#c9a84c', '#1e3a5f', '#7b1e3a',
  '#2d6a4f', '#4a4a4a', '#5c3d99', '#c45c1a',
]

// Nota: no repetir aquí emojis que existan como avatar ANIMADO (🦁, 🐺…), para
// que no aparezca el mismo ícono en "prediseñados" y en "animados".
const AVATARES_LIBRES  = ['👤','🏠','⭐','🐻','🐯','🦊','🦅','🌟','💼','🚀','🎯','💎']

// Catálogo de avatares premium: fuente única en lib/avatares.ts (antes duplicado).
const GIF_MAP = GIF_AVATAR

function _parsePresu(txt: string | null | undefined): number | null {
  if (!txt) return null
  const s = String(txt).toLowerCase().replace(/[, $]/g, '')
  const m = s.match(/(\d+(\.\d+)?)\s*(m|k)?/)
  if (!m) return null
  let n = parseFloat(m[1])
  if (isNaN(n)) return null
  const suf = m[3]
  if (suf === 'm') n *= 1_000_000
  else if (suf === 'k') n *= 1_000
  else if (n < 100) n *= 1_000_000
  return n
}
function _formatPresu(n: number): string {
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1)}M`
  if (n >= 1_000) return `$${Math.round(n / 1_000)}k`
  return `$${Math.round(n)}`
}

function mostrarAlerta(msg: string) {
  if (Platform.OS === 'web') window.alert(msg)
  else Alert.alert('Aviso', msg)
}

type AvatarGridProps = {
  // Los aliados no tienen monedas: para ellos no hay nada que comprar y todo
  // está disponible. Es un candado de pantalla, no de datos: el avatar se
  // guarda en `profiles.avatar_url`, que ya pueden escribir.
  todoLibre: boolean
  avatarsDesbloqueados: string[]
  avatarEmoji: string
  avatarMostrado: string | null
  comprando: string | null
  gifsFallidos: Set<string>
  seleccionarEmoji: (e: string) => void
  comprarItem: (tipo: 'color' | 'avatar', valor: string) => void
  onGifError: (e: string) => void
}
const AvatarGrid = memo(function AvatarGrid({
  todoLibre, avatarsDesbloqueados, avatarEmoji, avatarMostrado, comprando,
  gifsFallidos, seleccionarEmoji, comprarItem, onGifError,
}: AvatarGridProps) {
  return (
    <View style={s.emojiGrid}>
      {AVATARES_PREMIUM.map(({ emoji: e, gif, nombre }) => {
        const desbloqueado = todoLibre || avatarsDesbloqueados.includes(e)
        const seleccionado = avatarEmoji === e && !avatarMostrado
        const enCompra = comprando === e
        return (
          <TouchableOpacity
            key={e}
            style={[
              s.emojiBtn,
              desbloqueado
                ? { backgroundColor: '#1a1200', borderColor: '#c9a84c88' }
                : { backgroundColor: '#f5f5f5', borderColor: '#ddd', opacity: 0.6 },
              seleccionado && desbloqueado && { borderColor: '#c9a84c', borderWidth: 3 },
            ]}
            onPress={() => {
              if (desbloqueado) { seleccionarEmoji(e); return }
              comprarItem('avatar', e)
            }}
            disabled={enCompra}
          >
            {desbloqueado && !gifsFallidos.has(e) ? (
              <Image
                // Solo el avatar seleccionado corre el GIF animado; los demás
                // muestran el PNG estático del MISMO emoji Noto. Evita decodificar
                // 16 GIFs a la vez, que es lo que hace lento el perfil con todo
                // desbloqueado. Mismo ícono, solo que quieto hasta elegirlo.
                source={{ uri: seleccionado ? gif : gif.replace('512.gif', '512.png') }}
                style={{ width: 38, height: 38 }}
                resizeMode="contain"
                onError={() => onGifError(e)}
              />
            ) : (
              <Text style={s.emojiBtnText}>{e}</Text>
            )}
            {enCompra && (
              <View style={s.lockOverlay}>
                <ActivityIndicator size="small" color="#c9a84c" />
              </View>
            )}
            {!desbloqueado && !enCompra && (
              <View style={s.lockOverlay}>
                <Text style={s.lockIcon}>🔒</Text>
              </View>
            )}
          </TouchableOpacity>
        )
      })}
    </View>
  )
})

export default function Perfil() {
  const { setPrimaryColor, setAcentoId, setFiguraAcento, darkMode, toggleDarkMode, fontScaleCap, toggleFontScaleCap } = useTheme()
  const { modo: modoCarga, setModo: setModoCarga, conexionLenta } = useCargaDatos()
  const c = useColors()
  const { vistaComo } = useVistaComo()

  const [loading, setLoading] = useState(true)
  const [guardando, setGuardando] = useState(false)
  const [comprando, setComprando] = useState<string | null>(null)
  const [coloresDesbloqueados, setColoresDesbloqueados] = useState<string[]>([])
  const [avatarsDesbloqueados, setAvatarsDesbloqueados] = useState<string[]>([])
  const [gifsFallidos, setGifsFallidos] = useState<Set<string>>(new Set())
  const [userId, setUserId] = useState('')
  const [role, setRole] = useState<string | null>(null)
  // asesor/gerente no tienen Universidad ni Misiones en la barra; se ofrecen en Perfil.
  const rolEf = vistaComo ?? role
  const esAsesorOGerente = rolEf === 'asesor' || rolEf === 'gerente'
  const misionesEnPerfil = useUsaBotCampanias(rolEf)
  // Una inmobiliaria aliada paga por la herramienta; no juega. Nada de niveles,
  // XP ni Valera Coins en SU personalización: lo que hay, lo tiene.
  const soyAliado = esAliado(rolEf)
  const [nombre, setNombre] = useState('')
  const [stats, setStats] = useState<UserStats | null>(null)
  const [presupuestoActivo, setPresupuestoActivo] = useState(0)
  const [telefono, setTelefono] = useState('')
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null)
  const [avatarEmoji, setAvatarEmoji] = useState('👤')
  const [colorAcento, setColorAcento] = useState('#1a6470')
  const [figuraAcentoLocal, setFiguraAcentoLocal] = useState<string | null>(null)
  const [email, setEmail] = useState('')
  const fileRef = useRef<any>(null)

  // Inyectar keyframes CSS para animaciones de avatares premium en web
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return
    if (document.getElementById('perfil-premium-anim')) return
    const s = document.createElement('style')
    s.id = 'perfil-premium-anim'
    s.textContent = `
      @keyframes av-bounce  {0%,100%{transform:translateY(0)}50%{transform:translateY(-8px)}}
      @keyframes av-flash   {0%,90%,100%{opacity:1}45%{opacity:0.2}}
      @keyframes av-spin    {0%{transform:rotate(0deg)}100%{transform:rotate(360deg)}}
      @keyframes av-flutter {0%,100%{transform:rotate(0deg) scaleX(1)}25%{transform:rotate(-15deg) scaleX(0.7)}75%{transform:rotate(15deg) scaleX(0.7)}}
      @keyframes av-roar    {0%,100%{transform:scale(1)}30%{transform:scale(1.3) rotate(-5deg)}60%{transform:scale(1.3) rotate(5deg)}}
      @keyframes av-jump    {0%,100%{transform:translateY(0) scaleY(1)}40%{transform:translateY(-12px) scaleY(1.1)}90%{transform:translateY(0) scaleY(0.85)}}
      @keyframes av-shimmer {0%,100%{filter:brightness(1)}50%{filter:brightness(1.5) drop-shadow(0 0 6px gold)}}
      @keyframes av-orbit   {0%{transform:rotate(0deg) translateX(4px) rotate(0deg)}100%{transform:rotate(360deg) translateX(4px) rotate(-360deg)}}
      @keyframes av-wobble  {0%,100%{transform:rotate(0deg)}20%{transform:rotate(-15deg)}40%{transform:rotate(10deg)}60%{transform:rotate(-8deg)}80%{transform:rotate(5deg)}}
      @keyframes av-sway    {0%,100%{transform:rotate(0deg) translateY(0)}50%{transform:rotate(10deg) translateY(-4px)}}
      @keyframes av-pulse   {0%,100%{transform:scale(1)}50%{transform:scale(1.25)}}
      @keyframes av-wave    {0%,100%{transform:skewX(0deg)}25%{transform:skewX(-10deg)}75%{transform:skewX(10deg)}}
      @keyframes av-float   {0%,100%{transform:translateY(0)}50%{transform:translateY(-6px)}}
      @keyframes av-twinkle {0%,100%{transform:scale(1) rotate(0deg)}50%{transform:scale(1.3) rotate(180deg)}}
      @keyframes av-shake   {0%,100%{transform:translateX(0)}20%{transform:translateX(-6px)}40%{transform:translateX(6px)}60%{transform:translateX(-4px)}80%{transform:translateX(4px)}}
    `
    document.head.appendChild(s)
  }, [])


  // Primera carga con spinner; re-enfoques posteriores refrescan en silencio
  // (los datos del perfil ya visibles permanecen, sin spinner en cada visita).
  const yaCargoRef = useRef(false)
  useFocusEffect(useCallback(() => { cargar() }, []))
  const { refreshControl } = usePullRefresh(cargar)

  async function cargar() {
    if (!yaCargoRef.current) setLoading(true)
    const { data: { user } } = await getUsuarioActual()
    if (!user) { setLoading(false); return }
    setUserId(user.id)
    setEmail(user.email ?? '')

    const [{ data }, statsData, { data: clientesData }] = await Promise.all([
      supabase.from('profiles').select('nombre, telefono, avatar_url, color_acento, figura_acento, colores_desbloqueados, avatares_desbloqueados, role').eq('id', user.id).single(),
      getUserStats(user.id),
      supabase.from('clientes').select('presupuesto, estado').eq('responsable_id', user.id).is('eliminado_at', null),
    ])
    setStats(statsData)
    if (clientesData) {
      let total = 0
      for (const c of clientesData) {
        if (c.estado === 'descartado' || c.estado === 'compro' || c.estado === 'compro_externo') continue
        const v = _parsePresu(c.presupuesto)
        if (v != null && v > 0) total += v
      }
      setPresupuestoActivo(total)
    }

    if (data) {
      setNombre(data.nombre ?? '')
      setTelefono(data.telefono ?? '')
      setColorAcento(data.color_acento ?? '#1a6470')
      setFiguraAcentoLocal((data as any).figura_acento ?? null)
      setColoresDesbloqueados((data as any).colores_desbloqueados ?? [])
      setAvatarsDesbloqueados((data as any).avatares_desbloqueados ?? [])
      setRole((data as any).role ?? null)
      if (data.avatar_url?.startsWith('emoji:')) {
        setAvatarEmoji(data.avatar_url.replace('emoji:', ''))
        setAvatarUrl(null)
      } else {
        setAvatarUrl(data.avatar_url ?? null)
      }
    }
    yaCargoRef.current = true
    setLoading(false)
  }

  async function comprarItem(tipo: 'color' | 'avatar', valor: string) {
    if (comprando) return
    const label = tipo === 'color' ? `el color ${valor}` : `el avatar ${valor}`
    // El precio depende del item (p. ej. el patrón Valera cuesta 100). El cobro
    // real lo valida el servidor; esto es solo el texto de confirmación.
    const costo = tipo === 'color' ? precioPatron(valor) : 300
    const confirmar = Platform.OS === 'web'
      ? window.confirm(`¿Desbloquear ${label} por ${costo} Valera Coins?`)
      : await new Promise<boolean>(r => Alert.alert('Desbloquear', `¿Desbloquear ${label} por ${costo} Valera Coins?`,
          [{ text: 'Cancelar', style: 'cancel', onPress: () => r(false) }, { text: 'Comprar', onPress: () => r(true) }]))
    if (!confirmar) return
    setComprando(valor)
    const { data, error } = await supabase.rpc('desbloquear_item_perfil', { p_tipo: tipo, p_valor: valor })
    setComprando(null)
    if (error || !data?.ok) {
      mostrarAlerta(data?.error ?? error?.message ?? 'Error al desbloquear')
      return
    }
    if (tipo === 'color') setColoresDesbloqueados(prev => [...prev, valor])
    else setAvatarsDesbloqueados(prev => [...prev, valor])
    mostrarAlerta(`¡Desbloqueado! Te quedan ${data.coins_restantes} Valera Coins 🎉`)
  }

  async function subirArchivo(payload: ArrayBuffer | File, mimeType: string, ext: string): Promise<string | null> {
    const path = `${userId}/avatar.${ext}`
    const { data, error } = await supabase.storage
      .from('avatares')
      .upload(path, payload, { upsert: true, contentType: mimeType })
    if (error) { mostrarAlerta('Error al subir foto: ' + error.message); return null }
    const { data: { publicUrl } } = supabase.storage.from('avatares').getPublicUrl(data.path)
    return publicUrl
  }

  async function subirFotoNativa(uri: string, mimeType: string): Promise<string | null> {
    try {
      const ext = mimeType.split('/')[1]?.split(';')[0] ?? 'jpg'
      const arraybuffer = await fetch(uri).then(r => r.arrayBuffer())
      return subirArchivo(arraybuffer, mimeType, ext)
    } catch (e: any) {
      mostrarAlerta('Error al procesar la imagen: ' + e.message)
      return null
    }
  }

  async function subirFotoWeb(file: File): Promise<string | null> {
    const ext = file.name.split('.').pop() ?? 'jpg'
    return subirArchivo(file, file.type, ext)
  }

  async function guardar(nuevoAvatarUrl?: string | null) {
    if (!nombre.trim()) { mostrarAlerta('El nombre es obligatorio'); return }
    setGuardando(true)
    try {
      const avatarFinal = nuevoAvatarUrl !== undefined
        ? nuevoAvatarUrl
        : (avatarUrl ?? `emoji:${avatarEmoji}`)

      const { error } = await supabase
        .from('profiles')
        .update({
          nombre: nombre.trim(),
          telefono: telefono.trim() || null,
          avatar_url: avatarFinal,
          color_acento: colorAcento,
          figura_acento: figuraAcentoLocal,
        })
        .eq('id', userId)

      if (error) throw error
      setAcentoId(colorAcento)
      setPrimaryColor(baseColorDeAcento(colorAcento))
      setFiguraAcento(figuraAcentoLocal)
      // El saludo del inicio ("Hola, X") y el ranking leen el nombre de sus
      // propios caches; sin invalidarlos, seguian mostrando el nombre viejo tras
      // cambiarlo aquí.
      queryClient.invalidateQueries({ queryKey: ['prospectador-propiedades'] })
      queryClient.invalidateQueries({ queryKey: ['ranking'] })
      mostrarAlerta('¡Perfil actualizado!')
      cargar()
    } catch (e: any) {
      mostrarAlerta('Error: ' + e.message)
    } finally {
      setGuardando(false)
    }
  }

  async function seleccionarFoto() {
    if (Platform.OS !== 'web') {
      const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync()
      // 'limited' = acceso a fotos seleccionadas (iOS 14+) — también válido.
      // El enum PermissionStatus no incluye 'limited' (vive en accessPrivileges),
      // por eso se compara como string.
      if (status !== 'granted' && String(status) !== 'limited') {
        mostrarAlerta('Necesitamos permiso para acceder a tu galería. Ve a Configuración → Valera → Fotos y permite el acceso.')
        return
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.7,
      })
      if (!result.canceled) {
        const asset = result.assets[0]
        setGuardando(true)
        const mimeType = asset.mimeType ?? 'image/jpeg'
        const url = await subirFotoNativa(asset.uri, mimeType)
        if (url) {
          setAvatarUrl(url)
          await guardar(url)
        }
        setGuardando(false)
      }
    } else {
      fileRef.current?.click()
    }
  }

  function seleccionarEmoji(emoji: string) {
    setAvatarEmoji(emoji)
    setAvatarUrl(null)
  }

  const handleGifError = useCallback((e: string) => {
    setGifsFallidos(prev => new Set([...prev, e]))
  }, [])

  const avatarMostrado = avatarUrl ?? null
  const colorBase = baseColorDeAcento(colorAcento)

  if (loading) return <ActivityIndicator size="large" color="#1a6470" style={{ marginTop: 80 }} />

  // Para una cuenta aliada esta pestaña ("Perfil" en el tab bar, renombrada
  // "Mi agencia" arriba en _layout.tsx) pinta la agencia, no el perfil
  // gamificado de nuestro equipo. Sus propios datos de cuenta (nombre,
  // teléfono, modo oscuro, cerrar sesión) viven aparte, en
  // ajustes-aliado.tsx, enlazados desde un botón ahí dentro.
  if (soyAliado) {
    return <MiAgenciaAliadoContent onAjustes={() => router.push('/(prospectador)/ajustes-aliado' as any)} />
  }

  // Marco por nivel: solo cambia el borde del avatar (misma estructura de antes).
  const nivelActual = stats ? calcularNivel(stats.xp) : 1
  // El marco anuncia un nivel. Un aliado no tiene nivel, así que el borde usa su
  // propio color de acento: sigue siendo decoración, pero no promete un premio.
  const marco = soyAliado
    ? { ...marcoPorNivel(1), nombre: '', color: colorBase }
    : marcoPorNivel(nivelActual)

  // Un patrón está disponible si: (recompensa) llegaste a su nivel o te lo
  // concedieron manualmente; (tienda) lo compraste.
  const patronDisponible = (p: (typeof PATRONES_ANIMADOS)[number]) =>
    soyAliado ? true
    : p.nivel != null
      ? (nivelActual >= p.nivel || coloresDesbloqueados.includes(p.id))
      : coloresDesbloqueados.includes(p.id)

  // Un swatch de patrón (se usa en las dos secciones: nivel y tienda).
  const renderSwatch = (patron: (typeof PATRONES_ANIMADOS)[number]) => {
    const id = `animated:${patron.id}`
    const esNivel = patron.nivel != null
    const desbloqueado = patronDisponible(patron)
    const enCompra = comprando === patron.id
    const seleccionado = colorAcento === id && desbloqueado
    return (
      <View key={patron.id} style={s.patronItem}>
        <TouchableOpacity
          style={[s.colorBtn, { overflow: 'hidden' }, !desbloqueado && { opacity: 0.55 }, seleccionado && s.colorBtnActivo]}
          onPress={() => {
            if (desbloqueado) { setColorAcento(id); setPrimaryColor(patron.base); setAcentoId(id); return }
            if (esNivel) { mostrarAlerta(`🔒 "${patron.nombre}" se desbloquea al llegar al nivel ${patron.nivel}.`); return }
            comprarItem('color', patron.id)
          }}
          disabled={enCompra}
        >
          <AnimatedGradientView patron={patron} animate={seleccionado} style={StyleSheet.absoluteFillObject} />
          {seleccionado && <Text style={s.colorCheck}>✓</Text>}
          {enCompra && (
            <View style={s.lockOverlay}><ActivityIndicator size="small" color="#fff" /></View>
          )}
          {!desbloqueado && !enCompra && (
            <View style={s.lockOverlay}>
              <Text style={[s.lockIcon, { fontSize: 13 }]}>🔒</Text>
              {esNivel && <Text style={s.lockNivel}>Nv.{patron.nivel}</Text>}
            </View>
          )}
        </TouchableOpacity>
        <Text style={s.patronNombre}>
          {patron.nombre}{!desbloqueado ? (esNivel ? ` · Nv.${patron.nivel}` : ` · ${precioPatron(patron.id)}💰`) : ''}
        </Text>
      </View>
    )
  }

  // Swatch de una FIGURA por nivel. Se previsualiza sobre el fondo actual, para
  // que se vea la combinación real; solo la seleccionada se anima.
  const renderFigura = (f: (typeof FIGURAS_NIVEL)[number]) => {
    const desbloqueada = soyAliado || nivelActual >= f.nivel || coloresDesbloqueados.includes(f.id)
    const seleccionada = figuraAcentoLocal === f.id
    return (
      <View key={f.id} style={s.patronItem}>
        <TouchableOpacity
          style={[s.colorBtn, { overflow: 'hidden' }, !desbloqueada && { opacity: 0.55 }, seleccionada && s.colorBtnActivo]}
          onPress={() => {
            if (desbloqueada) { setFiguraAcentoLocal(f.id); setFiguraAcento(f.id); return }
            mostrarAlerta(`🔒 "${f.nombre}" se desbloquea al llegar al nivel ${f.nivel}.`)
          }}
        >
          <AccentBackground acentoId={colorAcento} figura={f.id} animarFigura={seleccionada} style={StyleSheet.absoluteFillObject} />
          {seleccionada && <Text style={s.colorCheck}>✓</Text>}
          {!desbloqueada && (
            <View style={s.lockOverlay}>
              <Text style={[s.lockIcon, { fontSize: 13 }]}>🔒</Text>
              <Text style={s.lockNivel}>Nv.{f.nivel}</Text>
            </View>
          )}
        </TouchableOpacity>
        <Text style={s.patronNombre}>
          {f.nombre}{!desbloqueada ? ` · Nv.${f.nivel}` : ''}
        </Text>
      </View>
    )
  }
  const bordeMarco = {
    borderColor: marco.color,
    ...(marco.brillo
      ? { shadowColor: marco.color, shadowOpacity: 0.9, shadowRadius: 12, shadowOffset: { width: 0, height: 0 }, elevation: 10 }
      : null),
  }

  return (
    <ScrollView style={[s.container, darkMode && { backgroundColor: '#0d1b2a' }]} contentContainerStyle={{ paddingBottom: 60 }} refreshControl={refreshControl}>
      {/* Avatar */}
      <AccentBackground acentoId={colorAcento} figura={figuraAcentoLocal} style={s.headerBg}>
        <View style={s.avatarWrap}>
          {avatarMostrado ? (
            <Image source={{ uri: avatarMostrado }} style={[s.avatarImg, bordeMarco]} />
          ) : GIF_MAP[avatarEmoji] && avatarsDesbloqueados.includes(avatarEmoji) && !gifsFallidos.has(avatarEmoji) ? (
            <View style={[s.avatarEmoji, { backgroundColor: '#1a1200' }, bordeMarco]}>
              <Image
                source={{ uri: GIF_MAP[avatarEmoji] }}
                style={{ width: 66, height: 66 }}
                resizeMode="contain"
                onError={() => setGifsFallidos(prev => new Set([...prev, avatarEmoji]))}
              />
            </View>
          ) : (
            <AccentBackground acentoId={colorAcento} style={[s.avatarEmoji, bordeMarco]}>
              <Text style={s.avatarEmojiText}>{avatarEmoji}</Text>
            </AccentBackground>
          )}
        </View>
        {!soyAliado && (
          <Text style={[s.marcoNombre, { color: marco.color }]}>🎖 Marco {marco.nombre}</Text>
        )}
        <Text style={s.emailText}>{email}</Text>
      </AccentBackground>

      {/* Gamification stats.
          Una cuenta de inmobiliaria aliada no los ve: el XP, las monedas, la
          racha y los marcos son de NUESTRO equipo, y se pidió la
          gamificación apagada para ellas. */}
      {stats && !esAliado(rolEf) && (() => {
        const nivel = calcularNivel(stats.xp)
        const info = infoNivel(stats.xp)
        const titulo = tituloPorNivel(nivel)
        return (
          <View style={[s.statsCard, { backgroundColor: c.card, borderColor: colorBase + '44' }]}>
            <View style={s.statsTop}>
              <View style={[s.nivelBadge, { backgroundColor: colorBase }]}>
                <Text style={s.nivelNum}>{nivel}</Text>
                <Text style={s.nivelLbl}>Nv.</Text>
              </View>
              <View style={{ flex: 1, marginLeft: 12 }}>
                <Text style={[s.statsTitle, { color: colorBase }]}>{titulo}</Text>
                <Text style={s.statsXP}>{stats.xp.toLocaleString()} XP totales</Text>
                <View style={s.barTrack}>
                  <View style={[s.barFill, { width: `${info.porcentaje}%` as any, backgroundColor: colorBase }]} />
                </View>
                <Text style={s.barLabel}>{info.xpActual} / {info.xpNecesario} XP para nivel {nivel + 1}</Text>
              </View>
            </View>
            <View style={[s.statsRow, { borderTopColor: c.border }]}>
              <View style={s.statItem}>
                <Text style={[s.statVal, { color: c.text }]}>💰 {stats.valera_coins.toLocaleString()}</Text>
                <Text style={[s.statLbl, { color: c.textMute }]}>Valera Coins</Text>
              </View>
              <View style={[s.statDivider, { backgroundColor: c.border }]} />
              <View style={s.statItem}>
                <Text style={[s.statVal, { color: c.text }]}>🔥 {stats.streak_dias}</Text>
                <Text style={[s.statLbl, { color: c.textMute }]}>Días seguidos</Text>
              </View>
              <View style={[s.statDivider, { backgroundColor: c.border }]} />
              <View style={s.statItem}>
                <Text style={[s.statVal, { color: c.text }]}>🏠 {stats.total_propiedades}</Text>
                <Text style={[s.statLbl, { color: c.textMute }]}>Propiedades</Text>
              </View>
            </View>
            {presupuestoActivo > 0 && (
              <View style={[s.statsRow, { borderTopColor: c.border }]}>
                <View style={{ flex: 1, alignItems: 'center', paddingVertical: 8 }}>
                  <Text style={[s.statVal, { color: '#10b981', fontSize: 17 }]}>
                    💵 {_formatPresu(presupuestoActivo)}
                  </Text>
                  <Text style={[s.statLbl, { color: c.textMute }]}>Presupuesto activo en pipeline</Text>
                </View>
              </View>
            )}
          </View>
        )
      })()}

      <View style={s.body}>
        {/* Info básica */}
        <Text style={s.seccion}>INFORMACIÓN BÁSICA</Text>

        <Text style={[s.label, { color: c.textSub }]}>Nombre completo</Text>
        <TextInput
          style={[s.input, { backgroundColor: c.card, borderColor: c.border, color: c.text }]}
          value={nombre}
          onChangeText={setNombre}
          placeholder="Tu nombre"
          placeholderTextColor={c.textMute}
        />

        <Text style={[s.label, { color: c.textSub }]}>Teléfono</Text>
        <TextInput
          style={[s.input, { backgroundColor: c.card, borderColor: c.border, color: c.text }]}
          value={telefono}
          onChangeText={setTelefono}
          placeholder="+52 000 000 0000"
          placeholderTextColor={c.textMute}
          keyboardType="phone-pad"
        />

        {/* Avatar */}
        <Text style={s.seccion}>AVATAR</Text>

        <Text style={s.label}>Avatares prediseñados</Text>
        <View style={s.emojiGrid}>
          {AVATARES_LIBRES.map(e => (
            <TouchableOpacity
              key={e}
              style={[s.emojiBtn, { backgroundColor: c.card, borderColor: c.border }, avatarEmoji === e && !avatarMostrado && { borderColor: colorBase, borderWidth: 3 }]}
              onPress={() => seleccionarEmoji(e)}
            >
              <Text style={s.emojiBtnText}>{e}</Text>
            </TouchableOpacity>
          ))}
        </View>

        <View style={s.premiumHeader}>
          <Text style={s.premiumLabel}>✨ Avatares animados</Text>
          {!soyAliado && <Text style={s.premiumTag}>300 💰 c/u</Text>}
        </View>
        <AvatarGrid
          todoLibre={soyAliado}
          avatarsDesbloqueados={avatarsDesbloqueados}
          avatarEmoji={avatarEmoji}
          avatarMostrado={avatarMostrado}
          comprando={comprando}
          gifsFallidos={gifsFallidos}
          seleccionarEmoji={seleccionarEmoji}
          comprarItem={comprarItem}
          onGifError={handleGifError}
        />

        {/* Subir foto — funciona en web y nativo */}
        <Text style={s.label}>O sube tu foto de perfil</Text>

        {Platform.OS === 'web' && (
          // @ts-ignore
          <input
            type="file"
            accept="image/*"
            ref={fileRef}
            style={{ display: 'none' }}
            onChange={async (e: any) => {
              const file = e.target.files?.[0]
              if (!file) return
              setGuardando(true)
              const url = await subirFotoWeb(file)
              if (url) {
                setAvatarUrl(url)
                await guardar(url)
              }
              setGuardando(false)
            }}
          />
        )}

        <TouchableOpacity
          style={[s.btnFoto, { borderColor: colorBase }]}
          onPress={seleccionarFoto}
          disabled={guardando}
        >
          {guardando ? (
            <ActivityIndicator color={colorBase} />
          ) : (
            <Text style={[s.btnFotoText, { color: colorBase }]}>
              {avatarMostrado ? '🔄 Cambiar foto' : '📷 Subir foto'}
            </Text>
          )}
        </TouchableOpacity>

        {/* Aprendizaje y metas — Universidad (asesor/gerente; los demás la
            tienen en la barra) y Misiones (asesor y roles de arriba; los
            prospectadores la tienen en la barra) */}
        {!soyAliado && misionesEnPerfil && (
          <>
            <Text style={s.seccion}>{esAsesorOGerente ? 'APRENDIZAJE Y METAS' : 'METAS'}</Text>
            {esAsesorOGerente && <TouchableOpacity style={[s.modoRow, darkMode && { backgroundColor: '#111f2e', borderColor: '#1e3448' }]} onPress={() => router.push('/(prospectador)/university')} activeOpacity={0.8}>
              <Text style={{ fontSize: 22, marginRight: 12 }}>🎓</Text>
              <View style={{ flex: 1 }}>
                <Text style={[s.modoTitulo, darkMode && { color: '#fff' }]}>Universidad</Text>
                <Text style={[s.modoSub, darkMode && { color: '#7a9ab5' }]}>Cursos y certificados</Text>
              </View>
              <Text style={{ fontSize: 22, color: c.textMute }}>›</Text>
            </TouchableOpacity>}
            <TouchableOpacity style={[s.modoRow, darkMode && { backgroundColor: '#111f2e', borderColor: '#1e3448' }]} onPress={() => router.push('/(prospectador)/misiones')} activeOpacity={0.8}>
              <Text style={{ fontSize: 22, marginRight: 12 }}>🎯</Text>
              <View style={{ flex: 1 }}>
                <Text style={[s.modoTitulo, darkMode && { color: '#fff' }]}>Misiones</Text>
                <Text style={[s.modoSub, darkMode && { color: '#7a9ab5' }]}>Retos y recompensas</Text>
              </View>
              <Text style={{ fontSize: 22, color: c.textMute }}>›</Text>
            </TouchableOpacity>
          </>
        )}

        {/* Apariencia */}
        <Text style={s.seccion}>APARIENCIA</Text>
        <View style={[s.modoRow, darkMode && { backgroundColor: '#111f2e', borderColor: '#1e3448' }]}>
          <View style={{ flex: 1 }}>
            <Text style={[s.modoTitulo, darkMode && { color: '#fff' }]}>
              {darkMode ? '🌙 Modo oscuro' : '☀️ Modo claro'}
            </Text>
            <Text style={[s.modoSub, darkMode && { color: '#7a9ab5' }]}>
              {darkMode ? 'La app usa fondos oscuros' : 'La app usa fondos claros'}
            </Text>
          </View>
          <ToggleSwitch
            value={darkMode}
            onValueChange={toggleDarkMode}
            trackColor={{ false: '#dde8e9', true: colorBase + '88' }}
            thumbColor={darkMode ? colorBase : '#aaa'}
          />
        </View>

        <View style={[s.modoRow, darkMode && { backgroundColor: '#111f2e', borderColor: '#1e3448' }]}>
          <View style={{ flex: 1 }}>
            <Text style={[s.modoTitulo, darkMode && { color: '#fff' }]}>
              📐 Ajustar tamaño de letra
            </Text>
            <Text style={[s.modoSub, darkMode && { color: '#7a9ab5' }]}>
              Si en tu celular el tamaño de letra grande hace que los botones y textos de la app se amontonen, activa esto para corregirlo.
            </Text>
          </View>
          <ToggleSwitch
            value={fontScaleCap}
            onValueChange={toggleFontScaleCap}
            trackColor={{ false: '#dde8e9', true: colorBase + '88' }}
            thumbColor={fontScaleCap ? colorBase : '#aaa'}
          />
        </View>

        {/* Carga de propiedades (adaptable a la conexión) */}
        <Text style={s.seccion}>CARGA DE PROPIEDADES</Text>
        <Text style={[s.label, darkMode && { color: '#7a9ab5' }]}>
          En internet lento la app puede cargar menos propiedades y con imágenes más ligeras, para que vaya más fluida.
        </Text>
        <View style={s.cargaOpciones}>
          {([
            { v: 'auto' as const,     t: '⚙️ Automático',    d: 'Se ajusta solo según tu conexión' },
            { v: 'completo' as const, t: '🚀 Cargar todo',    d: 'Siempre calidad completa' },
            { v: 'ahorro' as const,   t: '🪶 Ahorro de datos', d: 'Siempre ligero, gasta menos datos' },
          ]).map(op => {
            const activo = modoCarga === op.v
            return (
              <TouchableOpacity
                key={op.v}
                style={[
                  s.cargaOpcion,
                  { borderColor: darkMode ? '#1e3448' : '#dde8e9', backgroundColor: darkMode ? '#111f2e' : '#fff' },
                  activo && { borderColor: colorBase, backgroundColor: colorBase + '14' },
                ]}
                onPress={() => setModoCarga(op.v)}
                activeOpacity={0.85}
              >
                <View style={{ flex: 1 }}>
                  <Text style={[s.cargaOpcionTitulo, darkMode && { color: '#fff' }, activo && { color: colorBase }]}>{op.t}</Text>
                  <Text style={[s.cargaOpcionSub, darkMode && { color: '#7a9ab5' }]}>{op.d}</Text>
                </View>
                {activo && <Text style={[s.cargaCheck, { color: colorBase }]}>✓</Text>}
              </TouchableOpacity>
            )
          })}
        </View>
        {modoCarga === 'auto' && (
          <Text style={[s.cargaEstado, darkMode && { color: '#7a9ab5' }]}>
            {conexionLenta
              ? '🐢 Detectamos conexión lenta: modo ahorro activo.'
              : '⚡ Detectamos buena conexión: cargando todo.'}
          </Text>
        )}

        {/* Color de acento */}
        <Text style={s.seccion}>COLOR DE LA APLICACIÓN</Text>
        <Text style={s.label}>Elige tu color principal</Text>
        <View style={s.coloresGrid}>
          {COLORES_LIBRES.map(valor => (
            <TouchableOpacity
              key={valor}
              style={[s.colorBtn, { backgroundColor: valor }, colorAcento === valor && s.colorBtnActivo]}
              onPress={() => { setColorAcento(valor); setPrimaryColor(valor); setAcentoId(valor) }}
            >
              {colorAcento === valor && <Text style={s.colorCheck}>✓</Text>}
            </TouchableOpacity>
          ))}
        </View>

        {/* Patrones de tienda: solo color animado de fondo. Se compran. */}
        <View style={s.premiumHeader}>
          <Text style={s.premiumLabel}>{soyAliado ? '✨ Fondos animados' : '✨ Fondos de tienda'}</Text>
          {!soyAliado && <Text style={s.premiumTag}>300 💰 c/u</Text>}
        </View>
        <View style={s.coloresGrid}>
          {PATRONES_ANIMADOS.map(renderSwatch)}
        </View>

        {/* Figuras cayendo: CAPA aparte que va encima del fondo elegido. Se
            desbloquean por nivel. */}
        <View style={s.premiumHeader}>
          <Text style={s.premiumLabel}>{soyAliado ? '✨ Figuras de fondo' : '🏆 Figuras por nivel'}</Text>
          {!soyAliado && <Text style={s.premiumTag}>Nivel {nivelActual}</Text>}
        </View>
        <Text style={s.label}>
          {soyAliado
            ? 'Caen encima del fondo que elijas.'
            : 'Caen encima del fondo que elijas. Cada una se desbloquea a su nivel.'}
        </Text>
        <View style={s.coloresGrid}>
          {/* "Ninguna" */}
          <View style={s.patronItem}>
            <TouchableOpacity
              style={[s.colorBtn, { backgroundColor: '#26323c', alignItems: 'center', justifyContent: 'center' }, !figuraAcentoLocal && s.colorBtnActivo]}
              onPress={() => { setFiguraAcentoLocal(null); setFiguraAcento(null) }}
            >
              <Text style={{ color: '#9fb3bd', fontSize: 16 }}>∅</Text>
              {!figuraAcentoLocal && <Text style={s.colorCheck}>✓</Text>}
            </TouchableOpacity>
            <Text style={s.patronNombre}>Ninguna</Text>
          </View>
          {FIGURAS_NIVEL.map(renderFigura)}
        </View>

        <AccentBackground acentoId={colorAcento} figura={figuraAcentoLocal} style={s.colorPreview}>
          <Text style={s.colorPreviewText}>Vista previa (fondo + figura)</Text>
        </AccentBackground>

        {/* Guardar */}
        <TouchableOpacity
          style={[s.btnGuardar, { backgroundColor: colorBase }, guardando && { opacity: 0.6 }]}
          onPress={() => guardar()}
          disabled={guardando}
        >
          {guardando
            ? <ActivityIndicator color="#fff" />
            : <Text style={s.btnGuardarText}>💾 Guardar perfil</Text>
          }
        </TouchableOpacity>

        {/* Mis Publicaciones */}
        <TouchableOpacity
          style={[s.btnActividad, { backgroundColor: colorBase + '18', borderColor: colorBase }]}
          onPress={() => router.push('/(prospectador)/mi-publicaciones' as any)}
        >
          <Text style={[s.btnActividadText, { color: colorBase }]}>📤 Mis publicaciones — historial de propiedades publicadas</Text>
        </TouchableOpacity>

        {/* Mi Actividad */}
        <TouchableOpacity
          style={[s.btnActividad, { marginTop: 10 }]}
          onPress={() => router.push('/(prospectador)/mi-actividad' as any)}
        >
          <Text style={s.btnActividadText}>📊 Mi actividad — gráficas de conexión</Text>
        </TouchableOpacity>

        {/* Mi Historial. Es XP, monedas y nivel de punta a punta: fuera para los
            aliados, que no tienen ninguna de las tres cosas. */}
        {!soyAliado && (
          <TouchableOpacity
            style={[s.btnActividad, { marginTop: 10, backgroundColor: '#1a1500', borderColor: '#c9a84c' }]}
            onPress={() => router.push('/(prospectador)/mi-historial' as any)}
          >
            <Text style={[s.btnActividadText, { color: '#c9a84c' }]}>🏆 Mi historial — estadísticas de toda la vida</Text>
          </TouchableOpacity>
        )}

        {/* Links públicos del asesor: página de enlaces y buscador con sus datos. */}
        {!soyAliado ? <MisLinksPublicos userId={userId} /> : null}

        {/* Configurar la alarma. Se dibuja sola solo a quien tiene campana. */}
        <ConfigAlarma />

        {/* Cambiar de cuenta (solo si hay 2+ guardadas) */}
        <CambiarCuenta />

        {/* Debug push token — solo visible para el usuario de prueba */}
        {userId === '5dbfde2a-be3c-4c8b-a7e6-4654e3feb127' && (
          <TouchableOpacity
            style={[s.btnSalir, { backgroundColor: '#1a6470', marginBottom: 8 }]}
            onPress={async () => {
              try {
                const { status } = await Notifications.getPermissionsAsync()
                Alert.alert('Paso 1', `Permiso: ${status}`)
                if (status !== 'granted') {
                  const { status: s2 } = await Notifications.requestPermissionsAsync()
                  if (s2 !== 'granted') { Alert.alert('Error', `Permiso denegado: ${s2}`); return }
                }
                const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? 'c8a64954-8c24-4d51-829d-55ede1f5fb6d'
                Alert.alert('Paso 2', `projectId: ${projectId}`)
                const token = (await Notifications.getExpoPushTokenAsync({ projectId })).data
                Alert.alert('Paso 3', `Token: ${token}`)
                const { error } = await supabase.from('profiles').update({ push_token: token }).eq('id', userId)
                Alert.alert('Paso 4', error ? `Error DB: ${error.message}` : '✅ Token guardado correctamente')
              } catch (e: any) {
                Alert.alert('Error', e?.message ?? String(e))
              }
            }}
          >
            <Text style={[s.btnSalirText, { color: '#fff' }]}>🔔 Debug push token</Text>
          </TouchableOpacity>
        )}

        {/* Cerrar sesión */}
        <TouchableOpacity
          style={s.btnSalir}
          onPress={() => cerrarSesionUsuario()}
        >
          <Text style={s.btnSalirText}>Cerrar sesión</Text>
        </TouchableOpacity>
      </View>
    </ScrollView>
  )
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f0f4f5' },
  headerBg: { alignItems: 'center', paddingTop: 30, paddingBottom: 24 },
  avatarWrap: { marginBottom: 10 },
  avatarImg: { width: 90, height: 90, borderRadius: 45, borderWidth: 3, borderColor: '#fff' },
  avatarEmoji: { width: 90, height: 90, borderRadius: 45, alignItems: 'center', justifyContent: 'center', borderWidth: 3, borderColor: '#fff' },
  avatarEmojiText: { fontSize: 44 },
  marcoNombre: { fontSize: 11.5, fontWeight: '800', marginBottom: 4, textShadowColor: 'rgba(0,0,0,0.5)', textShadowRadius: 3 },
  cargaOpciones: { gap: 8, marginTop: 4 },
  cargaOpcion: { flexDirection: 'row', alignItems: 'center', borderWidth: 1.5, borderRadius: 12, padding: 12 },
  cargaOpcionTitulo: { fontSize: 14.5, fontWeight: '800', color: '#1a1a2e' },
  cargaOpcionSub: { fontSize: 12, color: '#888', marginTop: 2 },
  cargaCheck: { fontSize: 18, fontWeight: '900', marginLeft: 8 },
  cargaEstado: { fontSize: 12, marginTop: 8, color: '#666', fontStyle: 'italic' },
  emailText: { color: 'rgba(255,255,255,0.85)', fontSize: 13 },
  body: { padding: 20 },
  seccion: { fontSize: 11, fontWeight: '800', color: '#888', letterSpacing: 1, marginTop: 24, marginBottom: 12 },
  label: { fontSize: 13, fontWeight: '600', color: '#555', marginBottom: 6 },
  input: {
    backgroundColor: '#fff', borderRadius: 10, borderWidth: 1,
    borderColor: '#dde8e9', padding: 12, fontSize: 15, color: '#1a1a2e', marginBottom: 14,
  },
  emojiGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 16 },
  emojiBtn: {
    width: 52, height: 52, borderRadius: 26, backgroundColor: '#fff',
    alignItems: 'center', justifyContent: 'center',
    borderWidth: 2, borderColor: '#dde8e9',
  },
  emojiBtnText: { fontSize: 26 },
  premiumHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10, marginTop: 4 },
  premiumLabel: { fontSize: 13, fontWeight: '700', color: '#c9a84c' },
  premiumTag: { fontSize: 11, fontWeight: '700', color: '#fff', backgroundColor: '#c9a84c', borderRadius: 10, paddingHorizontal: 8, paddingVertical: 2 },
  lockOverlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.18)', borderRadius: 26 },
  lockIcon: { fontSize: 18 },
  lockNivel: { fontSize: 8.5, fontWeight: '800', color: '#fff', marginTop: 1 },
  btnFoto: {
    borderWidth: 2, borderStyle: 'dashed', borderRadius: 10,
    paddingVertical: 14, alignItems: 'center', marginBottom: 16,
  },
  btnFotoText: { fontSize: 14, fontWeight: '700' },
  modoRow: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    backgroundColor: '#fff', borderRadius: 12, padding: 14,
    borderWidth: 1, borderColor: '#dde8e9', marginBottom: 8,
    // darkMode override se aplica inline
  },
  modoTitulo: { fontSize: 14, fontWeight: '700', color: '#1a1a2e', marginBottom: 2 },
  modoSub:    { fontSize: 12, color: '#888' },

  coloresGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginBottom: 14 },
  colorBtn: {
    width: 44, height: 44, borderRadius: 22,
    alignItems: 'center', justifyContent: 'center',
  },
  colorBtnActivo: { transform: [{ scale: 1.2 }], elevation: 4 },
  colorCheck: { color: '#fff', fontSize: 18, fontWeight: '900' },
  colorPreview: { borderRadius: 10, padding: 14, alignItems: 'center', marginBottom: 24, overflow: 'hidden' },
  patronItem: { alignItems: 'center', gap: 4 },
  patronNombre: { fontSize: 9, color: '#888', fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5 },
  colorPreviewText: { color: '#fff', fontWeight: '700', fontSize: 13 },
  btnGuardar: { borderRadius: 12, paddingVertical: 16, alignItems: 'center' },
  btnGuardarText: { color: '#fff', fontWeight: '800', fontSize: 15 },
  btnActividad: {
    marginTop: 16, borderRadius: 12, paddingVertical: 14, alignItems: 'center',
    borderWidth: 1.5, borderColor: '#1a6470', backgroundColor: '#e8f5f6',
  },
  btnActividadText: { color: '#1a6470', fontWeight: '700', fontSize: 14 },
  btnSalir: { marginTop: 12, marginBottom: 32, borderRadius: 12, paddingVertical: 14, alignItems: 'center', borderWidth: 1.5, borderColor: '#e0e0e0' },
  btnSalirText: { color: '#e74c3c', fontWeight: '700', fontSize: 15 },

  statsCard: {
    margin: 16, marginTop: -8,
    backgroundColor: '#fff', borderRadius: 16, padding: 16,
    borderWidth: 1,
    shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.06, shadowRadius: 4, elevation: 2,
  },
  statsTop: { flexDirection: 'row', alignItems: 'center', marginBottom: 14 },
  nivelBadge: {
    width: 52, height: 52, borderRadius: 26,
    alignItems: 'center', justifyContent: 'center',
  },
  nivelNum: { fontSize: 20, fontWeight: '900', color: '#fff', lineHeight: 22 },
  nivelLbl: { fontSize: 9, color: 'rgba(255,255,255,0.8)', fontWeight: '700' },
  statsTitle: { fontSize: 14, fontWeight: '800', marginBottom: 1 },
  statsXP: { fontSize: 11, color: '#888', marginBottom: 6 },
  barTrack: { height: 6, backgroundColor: '#e8eef0', borderRadius: 3, overflow: 'hidden', marginBottom: 3 },
  barFill: { height: 6, borderRadius: 3 },
  barLabel: { fontSize: 10, color: '#aaa' },
  statsRow: { flexDirection: 'row', alignItems: 'center', borderTopWidth: 1, borderTopColor: '#f0f0f0', paddingTop: 12 },
  statItem: { flex: 1, alignItems: 'center' },
  statVal: { fontSize: 13, fontWeight: '800', color: '#1a1a2e', marginBottom: 2 },
  statLbl: { fontSize: 10, color: '#aaa' },
  statDivider: { width: 1, height: 32, backgroundColor: '#f0f0f0' },
})

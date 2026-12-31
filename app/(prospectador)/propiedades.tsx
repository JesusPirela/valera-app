import { useState, useCallback, useEffect, useRef, useMemo, memo, createElement } from 'react'
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TextInput,
  ActivityIndicator,
  Image,
  ScrollView,
  TouchableOpacity,
  Modal,
  Alert,
  Linking,
  Platform,
  useWindowDimensions,
  StatusBar,
  Share,
  ToastAndroid,
  RefreshControl,
} from 'react-native'
import * as Clipboard from 'expo-clipboard'
import { useFocusEffect, router } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { supabase } from '../../lib/supabase'
import { legibleSobre, mezclar as mezclarColor } from '../../lib/color'
import { esPlusOMejor, esAliado } from '../../lib/permisos'
import { listarCuentas } from '../../lib/cuentas'
import { getUsuarioActual } from '../../lib/sesion'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNetworkStatus } from '../../hooks/useNetworkStatus'
import { OfflineBanner } from '../../components/OfflineBanner'
import { BadgeUbicacion } from '../../components/BadgeUbicacion'
import { infoEstadoPropiedad } from '../../lib/estados-mexico'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { conReintentoData, generarIdemKey, conTimeout } from '../../lib/redIntentos'
import { enqueuePublicacion } from '../../lib/offline-queue'
import {
  leerHistorial, guardarBusqueda, borrarBusqueda,
  esBusquedaSignificativa, etiquetaBusqueda, type BusquedaGuardada,
} from '../../lib/busqueda-historial'

// Versión recortada: el logo.png original es 1024x1024 con un margen enorme
// alrededor del dibujo, así que al escalarlo el logo real quedaba diminuto.
const LOGO = require('../../assets/logo-recortado.png')
import { useTheme, useColors } from '../../lib/ThemeContext'
import { AccentBackground } from '../../lib/patrones'
import { actualizarMisionesPorCategoria } from '../../lib/gamification'
import { track } from '../../lib/monitor'
import { SkeletonListaPropiedades } from '../../components/Skeleton'
import { thumb, type ThumbOpts } from '../../lib/img'
import { ThumbImage } from '../../components/ThumbImage'
import { useCargaDatos, opcionesImagenTarjeta, tarjetasIniciales, tarjetasPorTanda } from '../../lib/CargaDatos'
import RachaHeader from '../../components/RachaHeader'
import { useVistaComo } from '../../lib/VistaComo'
import { normalizar, parsearPrecioBusqueda } from '../../lib/texto'
import MiniMapa from '../../components/MiniMapa'
import { getDesbloqueadas } from '../../lib/publicarUnlock'
import { fetchPublicacionesUsuario, explicarBloqueo, type PublicacionesData } from '../../lib/publicaciones'
import { actualizarWidgetMiDia } from '../../lib/widgetUpdate'
import { esCerrada, etiquetaEstado, colorEstado } from '../../lib/estado-propiedad'
import { abrirChatWhatsApp } from '../../lib/whatsapp'
import MenuCopiarFicha from '../../components/MenuCopiarFicha'
import { matchZonasInteres } from '../../lib/zonas-interes'
import BotonVoz from '../../components/BotonVoz'
import { cumpleMedidas, sugerirBusqueda, type Sugerencia } from '../../lib/sugerencias-busqueda'
import { combinarFrase, etiquetaExtras, lugaresDe, terminosBusqueda, type FiltrosFrase } from '../../lib/busqueda-frase'

type Propiedad = {
  id: string
  codigo: string
  titulo: string
  precio: number | null
  direccion: string
  operacion: string | null
  tipo: string | null
  estado: string | null
  estado_mx: string | null
  zona: 'queretaro' | 'monterrey' | 'puebla' | null
  lat: number | null
  lng: number | null
  destacada: boolean
  destacada_mensaje: string | null
  destacada_hasta: string | null
  exclusiva: boolean
  directa: boolean | null
  es_constructora: boolean | null
  nombre_constructora: string | null
  recamaras: number | null
  banos: number | null
  medios_banos: number | null
  m2: number | null
  m2_terreno: number | null
  estacionamientos: number | null
  descripcion: string | null
  created_at: string
  precio_anterior: number | null
  amueblada: boolean | null
  precio_actualizado_at: string | null
  inmobiliaria_id: string | null
  inmobiliarias: { nombre: string; logo_url: string | null; exclusiva: boolean } | null
  propiedad_imagenes: { url: string; thumb_url: string | null; orden: number }[]
  total_publicadores: number
}

type FiltroOperacion = 'venta' | 'renta' | null
type FiltroTipo = 'casa' | 'departamento' | 'local' | 'terreno' | null
type OrdenPrecio = 'asc' | 'desc' | null
type FiltroPublicadas = 'publicadas' | 'sin_publicar' | null

/** El tope personal del servidor: una publicación por propiedad cada 30 días. */
const MS_TOPE_PERSONAL = 30 * 86_400_000
type FiltroNueva = 3 | 7 | 15 | 30 | null
type FiltroOrden = 'normal' | 'mas_publicadas' | 'menos_publicadas' | 'mix'

// Scroll offset persistente entre mounts (vive mientras el bundle JS esté cargado).
// Permite restaurar la posición al volver del detalle sin necesidad de AsyncStorage.
let _scrollOffset = 0

type PropiedadesData = {
  rol: string | null
  /** La inmobiliaria de quien mira (vacío = equipo Valera). */
  inmobiliariaId: string | null
  /** Su marca, para pintarla en vez de la nuestra. Null = equipo Valera. */
  marcaAliado: { nombre: string; logo_url: string | null } | null
  nombreUsuario: string | null
  userId: string
  telefono: string | null
  propiedades: Propiedad[]
}

// El tipo vive junto a la query compartida (lib/publicaciones.ts).

const ZONAS_CONFIG = [
  { key: 'queretaro' as const, label: 'Querétaro', coords: [20.5888, -100.3899] as [number, number], color: '#1976D2' },
  { key: 'monterrey' as const, label: 'Monterrey', coords: [25.6866, -100.3161] as [number, number], color: '#D84315' },
  { key: 'puebla'    as const, label: 'Puebla',    coords: [19.0414, -98.2063]  as [number, number], color: '#2E7D32' },
]

function FiltroChip({ label, active, onPress, color }: { label: string; active: boolean; onPress: () => void; color: string }) {
  return (
    <TouchableOpacity
      style={[styles.chip, active && { backgroundColor: color, borderColor: color }]}
      onPress={onPress}
    >
      <Text style={[styles.chipText, active && styles.chipTextActive]}>{label}</Text>
    </TouchableOpacity>
  )
}

function formatPrecio(precio: number | null) {
  if (precio == null) return 'Precio a consultar'
  return `$${precio.toLocaleString('es-MX')} MXN`
}


function formatearInputPrecio(texto: string): string {
  const digitos = texto.replace(/\D/g, '')
  if (!digitos) return ''
  return parseInt(digitos, 10).toLocaleString('es-MX')
}

// Código, dirección, título o desarrollo (sin la descripción).
function coincidePorNombre(p: Propiedad, q: string): boolean {
  const qDigits = q.replace(/\D/g, '')
  const cod = normalizar(p.codigo)
  // Código tolerante a ceros: "4", "004" y "vr-004" encuentran VR-004
  return cod.includes(q) || (qDigits !== '' && cod.replace(/\D/g, '').includes(qDigits)) ||
    normalizar(p.direccion).includes(q) ||
    normalizar(p.titulo).includes(q) ||
    // Por desarrollo/constructora: escribir "balkan" trae sus modelos.
    normalizar(p.nombre_constructora).includes(q)
}

type Medidas = Pick<FiltrosFrase, 'banos' | 'estac' | 'm2Min' | 'm2Max' | 'terrenoMin' | 'terrenoMax'>
const SIN_MEDIDAS: Medidas = { banos: null, estac: null, m2Min: null, m2Max: null, terrenoMin: null, terrenoMax: null }

function mezclar<T>(arr: T[]): T[] {
  const out = [...arr]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}


/**
 * Una propiedad es exclusiva por DOS caminos: marcada ella misma, o venir de
 * una inmobiliaria exclusiva (hoy 54 propiedades están en ese segundo caso).
 *
 * El filtro "Exclusivas", el bloqueo por rol, constructoras y la pantalla de
 * detalle ya miraban los dos. Solo la TARJETA miraba `exclusiva` a secas: esas
 * 54 salían en el filtro "Exclusivas" sin borde dorado y sin el cartel, como
 * si estuvieran ahí por error. Un único sitio donde se decide, para que no
 * vuelva a separarse.
 */
const esExclusiva = (p: {
  exclusiva?: boolean | null
  inmobiliarias?: { exclusiva?: boolean | null } | null
}) => p.exclusiva === true || p.inmobiliarias?.exclusiva === true

// Tarjeta de propiedad memoizada: solo se re-renderiza si cambian SUS datos
// (veces publicada, estado de toggle, etc.), no en cada tecla de búsqueda.
const PropiedadCard = memo(function PropiedadCard({
  item, width, veces, isToggling, destacada, esAdmin, esAliadoCard, puedeVerBadgeDirecta, primaryColor, acento,
  cardBg, cardBorder, isOnline, imgOpts, empresaMatriz, totalPublicadores,
  isNuevaParaTi, isUnlocked, saturada, miLibreDesde, avisoLibre, onAvisarme,
  onOpen, onShare, onPublish, onZoom,
}: {
  item: Propiedad; width?: number; veces: number; isToggling: boolean
  destacada: boolean; esAdmin: boolean
  /** Una cuenta aliada no publica en nuestras redes: nada de XP/monedas ni del botón. */
  esAliadoCard: boolean
  puedeVerBadgeDirecta: boolean; primaryColor: string
  /**
   * El mismo acento, pero aclarado lo justo para LEERSE sobre el fondo de la
   * tarjeta. `primaryColor` sigue siendo el color de relleno (píldora del
   * código, botón ya publicado), que lleva texto blanco encima y por eso tiene
   * que quedarse oscuro. Ver lib/color.ts.
   */
  acento: string
  cardBg: string; cardBorder: string; isOnline: boolean; imgOpts: ThumbOpts
  empresaMatriz?: string | null
  totalPublicadores: number
  isNuevaParaTi: boolean
  isUnlocked: boolean
  /** Si la propiedad topó el tope del mes, con el detalle para explicarlo. */
  saturada?: { veces: number; personas: number; libre_desde: string } | null
  /**
   * Si YO ya publiqué esta propiedad dentro de los últimos 30 días: la fecha
   * (ISO) en que me vuelve a quedar libre. null = la puedo publicar hoy.
   *
   * El servidor ya lo frenaba, pero la tarjeta no lo sabía: el botón se veía
   * igual de disponible y al tocarlo rebotaba. Con el catálogo ya trabajado,
   * un tercio de los toques caían ahí y se leía como "no me registra nada".
   */
  miLibreDesde?: string | null
  /**
   * Si ya pedí que me avisen cuando esta propiedad salga de pausa.
   *
   * Hasta ahora, al tocar "⏸ Muy publicada" salía la explicación con la
   * fecha y ahí se acababa: había que acordarse solo de volver ese día.
   * Nadie se acuerda, y la propiedad se libera sin que nadie la aproveche.
   */
  avisoLibre: boolean
  /** Prende o apaga ese aviso. */
  onAvisarme: (id: string, prender: boolean) => void
  onOpen: (id: string) => void; onShare: (codigo: string) => void
  onPublish: (id: string) => void; onZoom: (url: string | null) => void
}) {
  const primera = (item.propiedad_imagenes ?? [])[0]
  const tieneMeta = item.recamaras != null || item.banos != null || item.medios_banos != null || item.m2 != null || item.estacionamientos != null
  const precioBajo = item.precio != null && item.precio_anterior != null
    && item.precio < item.precio_anterior
    && item.precio_actualizado_at != null
    && Date.now() - new Date(item.precio_actualizado_at).getTime() < 30 * 86400000

  // La misma explicación para el sello, el aviso y el botón. Si cada uno
  // dijera lo suyo, parecerían tres frenos distintos en vez de uno.
  const fechaLibreSaturada = saturada
    ? new Date(saturada.libre_desde).toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' })
    : ''
  const explicarSaturada = () => {
    if (!saturada) return
    const msg =
      `Esta propiedad ya se publicó ${saturada.veces} veces este mes, por ${saturada.personas} personas distintas.\n\n` +
      'Cuando varios publicamos la misma propiedad en el mismo mes, Facebook lo toma como spam y empieza a rechazar los anuncios de TODOS, no solo el de esa propiedad.\n\n' +
      `Se vuelve a habilitar el ${fechaLibreSaturada}.\n\n` +
      'Mientras tanto sí puedes entrar a verla, copiar la ficha y descargar las fotos. Lo único que no se puede todavía es publicarla.'

    // La fecha se dice, pero NO se promete: si alguien más la publica antes,
    // el desbloqueo se corre 30 días. Por eso el aviso no se dispara en la
    // fecha, se dispara cuando la propiedad de verdad sale de pausa.
    const yaAvisando = '\n\n🔔 Ya te voy a avisar en cuanto se libere.'
    const ofrecer = '\n\n¿Quieres que te avise en cuanto se libere?'

    if (Platform.OS === 'web') {
      // window.alert no tiene botones: para preguntar hace falta confirm.
      if (avisoLibre) {
        if (window.confirm(`${msg}${yaAvisando}\n\n¿Quitar el aviso?`)) onAvisarme(item.id, false)
      } else if (window.confirm(`${msg}${ofrecer}`)) {
        onAvisarme(item.id, true)
      }
      return
    }

    if (avisoLibre) {
      Alert.alert('Mejor no publiques esta todavía', msg + yaAvisando, [
        { text: 'Quitar el aviso', style: 'destructive', onPress: () => onAvisarme(item.id, false) },
        { text: 'Dejarlo así', style: 'cancel' },
      ])
    } else {
      Alert.alert('Mejor no publiques esta todavía', msg + ofrecer, [
        { text: '🔔 Avísame', onPress: () => onAvisarme(item.id, true) },
        { text: 'No, gracias', style: 'cancel' },
      ])
    }
  }

  return (
    <TouchableOpacity
      style={[
        styles.card,
        { backgroundColor: cardBg, borderColor: cardBorder },
        esExclusiva(item) && styles.cardExclusiva,
        destacada && styles.cardDestacada,
        width != null && { width },
      ]}
      activeOpacity={0.85}
      onPress={() => onOpen(item.id)}
    >
      {primera?.url && (
        // Móvil (una columna): la foto adopta su PROPORCIÓN REAL (autoAspect), así
        // se ve COMPLETA llenando el ancho, sin barras ni recorte —vertical alta,
        // horizontal ancha—. Web (rejilla): proporción fija 4:3 para alturas
        // parejas, con la foto completa (contain) sobre el fondo de la tarjeta.
        <View style={[Platform.OS === 'web' ? styles.cardImagenWrap : styles.cardImagenWrapMovil, { backgroundColor: cardBg }]}>
          {Platform.OS === 'web' ? (
            <ThumbImage
              url={primera.thumb_url ?? primera.url}
              style={[styles.cardImagen, esCerrada(item.estado) && styles.fotoCerrada]}
              resizeMode="cover"
            />
          ) : (
            <ThumbImage
              url={primera.thumb_url ?? primera.url}
              style={[styles.cardImagenMovil, esCerrada(item.estado) && styles.fotoCerrada]}
              resizeMode="cover"
            />
          )}
          <TouchableOpacity
            style={styles.lupitaBtn}
            onPress={(e) => { e.stopPropagation(); onZoom(thumb(primera.url, { width: 1080, quality: 72 }) ?? null) }}
            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
          >
            <Text style={styles.lupitaText}>🔍</Text>
          </TouchableOpacity>
          {totalPublicadores === 0 && !esCerrada(item.estado) && (
            <View style={styles.nuncaPublicadaBadge}>
              <Text style={styles.nuncaPublicadaText}>🔥 NADIE LO HA PUBLICADO</Text>
            </View>
          )}

          {/* Sello de cerrada SOBRE la foto. Antes era una franja gris debajo
              de la imagen, con letra del tamaño del resto: se confundía con un
              dato más de la ficha y se seguía ofreciendo lo ya vendido. Encima
              de la foto y con la foto apagada no hay forma de pasarlo por alto. */}
          {esCerrada(item.estado) && (
            // pointerEvents none: el sello es un letrero, no una tapa. Sin
            // esto se comía el toque de la lupita y el de la propia tarjeta.
            <View style={styles.selloCapa} pointerEvents="none">
              <View style={[styles.selloCaja, { borderColor: colorEstado(item.estado) }]}>
                <Text style={[styles.selloTxt, { color: colorEstado(item.estado) }]}>
                  {etiquetaEstado(item.estado).toUpperCase()}
                </Text>
                <Text style={styles.selloSub}>YA NO ESTÁ DISPONIBLE</Text>
              </View>
            </View>
          )}

          {/* Pausada por saturación: mismo peso visual que el sello de
              "vendida", porque el freno también hay que verlo de lejos. Pero
              dice lo CONTRARIO: esta propiedad sí se trabaja, solo no se
              puede publicar todavía. Por eso la foto no se apaga como en las
              cerradas, el velo es mucho más tenue y el sello lo dice con
              todas sus letras: se puede entrar y bajar las fotos. */}
          {!esCerrada(item.estado) && saturada && (
            <View style={styles.selloCapaPausa} pointerEvents="none">
              <View style={[styles.selloCaja, { borderColor: '#d97706' }]}>
                <Text style={[styles.selloTxt, { color: '#b45309' }]}>EN PAUSA</Text>
                <Text style={styles.selloSub}>PUEDES VERLA Y BAJAR FOTOS</Text>
              </View>
            </View>
          )}
        </View>
      )}
      {esExclusiva(item) && (
        <View style={styles.exclusivaBanner}>
          <Text style={styles.exclusivaBannerText}>★ Propiedad exclusiva</Text>
        </View>
      )}
      {destacada && (
        <View style={styles.destacadaBanner}>
          <Text style={styles.destacadaBannerText}>
            ★ Propiedad destacada
            {esAdmin && item.destacada_hasta
              ? `  ·  hasta el ${new Date(item.destacada_hasta).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' })}`
              : ''}
          </Text>
        </View>
      )}
      {!primera?.url && totalPublicadores === 0 && !esCerrada(item.estado) && (
        <View style={styles.nuncaPublicadaBadgeSinImagen}>
          <Text style={styles.nuncaPublicadaText}>🔥 NADIE LO HA PUBLICADO</Text>
        </View>
      )}
      <View style={styles.cardBody}>
        {esAdmin && destacada && item.destacada_mensaje ? (
          <Text style={styles.destacadaMensaje}>{item.destacada_mensaje}</Text>
        ) : null}
        {/* Todas las etiquetas en un mismo renglón (con wrap): así se ahorra
            espacio vertical y la descripción/medidas tienen más lugar. */}
        <View style={styles.cardHeaderRow}>
          <Text style={[styles.codigo, { backgroundColor: primaryColor }]}>{item.codigo ?? '—'}</Text>
          {item.tipo && (
            <Text style={styles.tipoBadge}>
              {item.tipo.charAt(0).toUpperCase() + item.tipo.slice(1)}
              {item.operacion ? ` · ${item.operacion}` : ''}
            </Text>
          )}
          {item.es_constructora && (
            <Text style={styles.constructoraBadge} numberOfLines={1}>
              🏗️ {item.nombre_constructora ? item.nombre_constructora : 'Constructora'}
            </Text>
          )}
          {item.es_constructora && empresaMatriz ? (
            <Text style={styles.empresaMatrizBadge} numberOfLines={1}>🏢 {empresaMatriz}</Text>
          ) : null}
          {item.directa && puedeVerBadgeDirecta && (
            <Text style={styles.directaBadge}>🎯 Directa</Text>
          )}
        </View>
        <Text style={[styles.cardTitulo, { color: acento }]}>{item.titulo}</Text>
        <View style={{ alignSelf: 'flex-start', marginBottom: 4 }}>
          <BadgeUbicacion estado_mx={item.estado_mx} direccion={item.direccion} titulo={item.titulo} size="sm" />
        </View>
        <Text style={styles.cardDireccion} numberOfLines={1}>{item.direccion}</Text>
        {item.descripcion ? (
          <Text style={styles.cardDescripcion} numberOfLines={3}>{item.descripcion}</Text>
        ) : null}
        {tieneMeta && (
          <View style={styles.metaRow}>
            {item.recamaras != null && <Text style={styles.metaItem}>Rec {item.recamaras}</Text>}
            {item.banos != null && <Text style={styles.metaItem}>Ba {item.banos}</Text>}
            {item.medios_banos != null && item.medios_banos > 0 && <Text style={styles.metaItem}>{item.medios_banos} 1/2 Ba</Text>}
            {item.m2 != null && <Text style={styles.metaItem}>{item.m2}m² const.</Text>}
            {item.m2_terreno != null && <Text style={styles.metaItem}>{item.m2_terreno}m² terr.</Text>}
            {item.estacionamientos != null && <Text style={styles.metaItem}>Est {item.estacionamientos}</Text>}
          </View>
        )}
        {isNuevaParaTi && !esCerrada(item.estado) && (
          <View style={styles.nuevaBadge}>
            <Text style={styles.nuevaText}>✨ Nueva para ti</Text>
          </View>
        )}
        {/* Aviso en la propia tarjeta: el motivo tiene que verse SIN tener que
            tocar el botón. Si solo saliera al tocarlo, parecería que la app
            está fallando. */}
        {saturada && (
          // Antes decía "toca para ver cuándo se libera" y el aviso no era
          // tocable: el toque se iba a la tarjeta y parecía que no pasaba
          // nada. Ahora la fecha se lee sin tocar nada, y el aviso sí
          // responde si quieres la explicación completa.
          <TouchableOpacity
            style={styles.saturadaAviso}
            activeOpacity={0.7}
            onPress={(e) => { e.stopPropagation(); explicarSaturada() }}
          >
            <Text style={styles.saturadaAvisoText}>
              ⏸ Ya la publicaron {saturada.personas} personas este mes ({saturada.veces} veces).
              Si varios subimos la misma, Facebook rechaza los anuncios de todos.
            </Text>
            <Text style={styles.saturadaAvisoLibre}>
              Se libera el {fechaLibreSaturada}. Mientras tanto puedes entrar, copiar la ficha y bajar las fotos.
            </Text>
            {/* Que el aviso puesto se VEA en la tarjeta, no solo dentro del
                cuadro de diálogo: si no, no hay forma de saber si quedó. */}
            <Text style={avisoLibre ? styles.saturadaAvisoTimbre : styles.saturadaAvisoOferta}>
              {avisoLibre
                ? '🔔 Te aviso en cuanto se libere.'
                : 'Toca aquí si quieres que te avise cuando se libere.'}
            </Text>
          </TouchableOpacity>
        )}
        {/* El tope personal, también en la tarjeta. Mismo criterio que arriba:
            si el motivo solo saliera al tocar, parecería que el botón falla. */}
        {!saturada && miLibreDesde && (
          <View style={styles.miLockAviso}>
            <Text style={styles.miLockAvisoText}>
              🔒 Ya la publicaste este mes. Se te libera el{' '}
              {new Date(miLibreDesde).toLocaleDateString('es-MX', { day: 'numeric', month: 'long' })}.
              {' '}Puedes entrar y bajar las fotos cuando quieras.
            </Text>
          </View>
        )}
        {precioBajo && (
          <View style={styles.precioBajoBadge}>
            <Text style={styles.precioBajoText}>
              ↓ Precio reducido desde ${item.precio_anterior!.toLocaleString('es-MX')}
            </Text>
          </View>
        )}
        {!esAliadoCard && totalPublicadores < 3 && veces === 0 && !esCerrada(item.estado) && (
          <View style={styles.primeraVezBadge}>
            <Text style={styles.primeraVezText}>
              {totalPublicadores === 0
                ? '⭐ ¡Nadie la ha publicado aún!'
                : `⭐ Solo ${totalPublicadores} la ${totalPublicadores === 1 ? 'ha' : 'han'} publicado — ¡sé de los primeros!`}
            </Text>
          </View>
        )}
        <View style={styles.cardFooter}>
          <Text style={[styles.precio, { color: acento }]} maxFontSizeMultiplier={1.2}>{formatPrecio(item.precio)}</Text>
          <TouchableOpacity
            style={styles.shareBtn}
            onPress={(e) => { e.stopPropagation(); onShare(item.codigo) }}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Text style={styles.shareBtnText} maxFontSizeMultiplier={1.2} numberOfLines={1}>🔗 Copiar ficha</Text>
          </TouchableOpacity>
          {!esAliadoCard && (
          <TouchableOpacity
            style={[
              styles.publicadaBtn,
              { borderColor: acento },
              veces > 0 && { backgroundColor: primaryColor, borderColor: primaryColor },
              (isToggling || veces >= 10) && styles.publicadaBtnDisabled,
              // Estilo propio en vez de la opacidad de "deshabilitado": ese
              // botón SÍ responde (explica el motivo), así que tiene que
              // leerse bien. Con opacity 0.4 el texto casi no se veía.
              !!saturada && styles.publicadaBtnSaturada,
              !saturada && !!miLibreDesde && styles.publicadaBtnMia,
            ]}
            onPress={(e) => {
              e.stopPropagation()
              // Esta propiedad ya la publicó mucha gente este mes. No se
              // bloquea en silencio: se explica POR QUÉ, porque desde fuera
              // parece que el botón está roto.
              if (saturada) { explicarSaturada(); return }
              // Tope personal: se explica aquí mismo, sin ir al servidor a
              // que lo rechace. El texto es el mismo que daría el servidor
              // (explicarBloqueo), así nadie recibe dos versiones distintas.
              if (miLibreDesde) {
                const { titulo, mensaje } = explicarBloqueo({ error: 'una_por_semana', libre_mia: miLibreDesde })
                if (Platform.OS === 'web') window.alert(`${titulo}\n\n${mensaje}`)
                else Alert.alert(titulo, mensaje, [{ text: 'Entendido' }])
                return
              }
              if (!isUnlocked) {
                const msg = 'Para marcarla como publicada, entra al detalle de la propiedad y copia la descripción o descarga las imágenes.'
                if (Platform.OS === 'web') window.alert(msg)
                else Alert.alert('Primero prepara la propiedad', msg, [{ text: 'Entendido' }])
                return
              }
              onPublish(item.id)
            }}
            // "saturada" NO va aquí a propósito: si el botón quedara
            // deshabilitado, el toque no dispararía nada y el prospectador se
            // quedaría sin saber por qué. Se ve apagado, pero responde.
            disabled={isToggling || veces >= 10}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            {isToggling ? (
              <ActivityIndicator size="small" color={veces > 0 ? '#fff' : acento} />
            ) : (
              <Text
                // Sobre el ámbar va texto café oscuro, no el color del tema:
                // el morado sobre amarillo claro no se leía.
                style={[styles.publicadaBtnText, {
                  color: saturada ? '#92400e' : (miLibreDesde ? '#334155' : veces > 0 ? '#fff' : acento),
                }]}
                maxFontSizeMultiplier={1.2}
                numberOfLines={1}
              >
                {saturada ? '⏸ Muy publicada'
                  : veces >= 10 ? '10/10 ✅'
                  : miLibreDesde ? `🔒 ${veces}/10 este mes`
                  : veces > 0 ? `${veces}/10`
                  : 'Marcar como publicada'}
              </Text>
            )}
          </TouchableOpacity>
          )}
        </View>
      </View>
    </TouchableOpacity>
  )
})

export default function ProspectadorPropiedades() {
  const queryClient = useQueryClient()
  const isOnline = useNetworkStatus()
  const { primaryColor, acentoId, figuraAcento, darkMode } = useTheme()
  const c = useColors()
  // El acento del usuario, ajustado para que se LEA sobre el fondo que toque.
  //
  // El acento se elige libremente y varios de los patrones son oscuros. Medido
  // sobre el fondo del modo oscuro: galaxy daba 1.17:1, aurora 1.70:1 y el
  // color de fábrica 2.04:1 — por debajo hasta del 3:1 que pide la norma para
  // un icono. Por eso la fila de filtros "ni se veía". Se usa para TEXTO,
  // ICONOS y BORDES; los rellenos (chip activo, píldora del código) siguen con
  // `primaryColor`, porque encima llevan letra blanca y deben quedar oscuros.
  // Se mide contra la superficie más CLARA sobre la que se pinta el acento —el
  // chip de filtro, que lleva un velo blanco al 7% encima del fondo de la fila,
  // y la tarjeta blanca en modo claro—, porque ese es el peor caso: ahí es
  // donde menos contraste queda. El mismo color sobra en las superficies más
  // oscuras, así que uno solo sirve para toda la pantalla.
  const fondoPeor = darkMode ? mezclarColor('#ffffff', '#0f1e2d', 0.07) : '#ffffff'
  const acento = useMemo(() => legibleSobre(primaryColor, fondoPeor, 4.5), [primaryColor, fondoPeor])
  const { ahorroActivo } = useCargaDatos()
  const imgOpts = opcionesImagenTarjeta(ahorroActivo)
  const statusBarHeight = Platform.OS === 'android' ? (StatusBar.currentHeight ?? 28) : 44

  const [busqueda, setBusqueda] = useState('')
  const buscadorRef = useRef<TextInput>(null)
  // Línea bajo el buscador: lo que escuchó el micrófono, o por qué no pudo.
  const [avisoVoz, setAvisoVoz] = useState<string | null>(null)
  // La última frase se sumó a los filtros que ya había: se ofrece empezar de nuevo.
  const [vozSumada, setVozSumada] = useState(false)
  // La frase se aplicó: junto a lo que entendió va cuántas encontró.
  const [vozLista, setVozLista] = useState(false)
  const textoFrase = useRef('')
  // Ver también las que solo mencionan la zona en su descripción.
  const [verMenciones, setVerMenciones] = useState(false)
  useEffect(() => { setVerMenciones(false) }, [busqueda])
  const [mostrarFiltros, setMostrarFiltros] = useState(false)
  const [toggling, setToggling] = useState<Set<string>>(new Set())
  const flatListRef = useRef<FlatList>(null)
  const togglingRef = useRef<Set<string>>(new Set())
  togglingRef.current = toggling
  const [filtroOperacion, setFiltroOperacion] = useState<FiltroOperacion>(null)
  const [filtroTipo, setFiltroTipo] = useState<FiltroTipo>(null)
  const [filtroRecamaras, setFiltroRecamaras] = useState<number | null>(null)  // mínimo de recámaras
  // Amueblada: solo tiene sentido en renta, así que al elegirlo se fuerza la
  // operación a renta (si no, filtraría ventas que nunca tienen el dato y la
  // lista saldría vacía sin explicación).
  const [filtroAmueblada, setFiltroAmueblada] = useState<boolean | null>(null)
  // Zonas de Querétaro (Zibatá, Juriquilla…) sacadas de la dirección/título; varias a la vez.
  const [filtroZonas, setFiltroZonas] = useState<string[]>([])
  // Desarrollos: null = todas, 'solo' = solo desarrollos, 'sin' = sin desarrollos, o el nombre de uno.
  const [filtroDesarrollo, setFiltroDesarrollo] = useState<string | null>(null)
  // Baños, estacionamientos y metros (mínimos; los metros también con máximo).
  const [medidas, setMedidas] = useState<Medidas>(SIN_MEDIDAS)
  const hayMetros = medidas.m2Min != null || medidas.m2Max != null || medidas.terrenoMin != null || medidas.terrenoMax != null
  const [ordenPrecio, setOrdenPrecio] = useState<OrdenPrecio>(null)
  const [precioMin, setPrecioMin] = useState('')
  const [precioMax, setPrecioMax] = useState('')
  const [filtroPublicadas, setFiltroPublicadas] = useState<FiltroPublicadas>(null)
  // IDs publicados en esta sesión: se quedan visibles en el filtro "sin publicar"
  // hasta que el usuario quite el filtro, evitando que desaparezcan al instante.
  const recienPublicadosRef = useRef<Set<string>>(new Set())
  const [filtroNueva, setFiltroNueva] = useState<FiltroNueva>(null)
  const [filtroExclusiva, setFiltroExclusiva] = useState(false)
  // Solo para cuentas de inmobiliaria aliada: su apartado propio, las
  // propiedades que subieron ellos. No es una pantalla aparte porque es
  // el MISMO catálogo con un filtro; así heredan buscador, mapa y fichas.
  const [filtroMias, setFiltroMias] = useState(false)
  const [filtroOrden, setFiltroOrden] = useState<FiltroOrden>('normal')
  // Filtro por estado: arranca en Querétaro (el mercado principal) para que por
  // defecto NO se mezclen foráneas. Se recuerda la última elección de cada quien.
  const [filtroEstado, setFiltroEstado] = useState<'queretaro' | 'otros' | 'todas'>('queretaro')
  useEffect(() => {
    AsyncStorage.getItem('filtroEstadoProps').then(v => {
      if (v === 'queretaro' || v === 'otros' || v === 'todas') setFiltroEstado(v)
    }).catch(() => {})
  }, [])
  const cambiarFiltroEstado = useCallback((v: 'queretaro' | 'otros' | 'todas') => {
    setFiltroEstado(v)
    AsyncStorage.setItem('filtroEstadoProps', v).catch(() => {})
  }, [])
  const [filtroDestacada, setFiltroDestacada] = useState(false)
  const [filtroDirecta, setFiltroDirecta] = useState(false)
  const [filtroFechaPreset, setFiltroFechaPreset] = useState<7 | 30 | 90 | 180 | null>(null)
  const [fechaDesdeCustom, setFechaDesdeCustom] = useState('')
  const [fechaHastaCustom, setFechaHastaCustom] = useState('')
  const [vistaZonas, setVistaZonas] = useState(false)
  const [retrosPend, setRetrosPend] = useState(0)   // citas del asesor por retroalimentar
  useFocusEffect(useCallback(() => {
    supabase.rpc('get_mis_citas_pendientes_retro').then(({ data }) => setRetrosPend((data ?? []).length))
  }, []))
  // Historial de búsquedas (tipo EasyBroker): últimas combinaciones de filtros.
  const [recientes, setRecientes] = useState<BusquedaGuardada[]>([])
  useEffect(() => { leerHistorial().then(setRecientes) }, [])
  // Orden aleatorio estable por sesión para usuarios no-admin
  const shuffleMapRef = useRef<Map<string, number>>(new Map())
  const [shuffleTick, setShuffleTick] = useState(0)
  const [, setZonasExpandidas] = useState<Set<string>>(new Set())
  // Propiedades desbloqueadas para publicar (copiaron desc. o descargaron fotos)
  const [desbloqueadas, setDesbloqueadas] = useState<Set<string>>(new Set())
  useFocusEffect(useCallback(() => {
    const ids = getDesbloqueadas()
    if (ids.size > 0) setDesbloqueadas(new Set(ids))
  }, []))

  // Web: renderizado incremental para no montar 1000+ tarjetas/imágenes de golpe
  const PAGE_WEB = 24
  const [visibleCount, setVisibleCount] = useState(PAGE_WEB)
  const [showHelp, setShowHelp] = useState(false)
  const [mensajeAyuda, setMensajeAyuda] = useState('')
  const [imagenModal, setImagenModal] = useState<string | null>(null)
  const [empresaMatrizMap, setEmpresaMatrizMap] = useState<Map<string, string>>(new Map())
  const { vistaComo } = useVistaComo()
  // El id va en la llave para que cada cuenta tenga su caché. Sin `enabled` a
  // propósito: si la sesión tardara en leerse, el feed se quedaría vacío.
  const [sesionUserId, setSesionUserId] = useState<string | null>(null)
  useEffect(() => {
    let vivo = true
    getUsuarioActual().then(({ data: { user } }) => {
      if (vivo && user?.id) setSesionUserId(user.id)
    })
    // Un evento sin sesión se ignora: en Android hay SIGNED_OUT falsos y volver
    // a null vaciaría el feed de alguien que sigue dentro.
    const { data: sub } = supabase.auth.onAuthStateChange((_evt, session) => {
      if (session?.user?.id) setSesionUserId(session.user.id)
    })
    return () => { vivo = false; sub.subscription.unsubscribe() }
  }, [])
  // Ya con id, la entrada sin dueño sobra: otra cuenta podría leerla.
  useEffect(() => {
    if (sesionUserId) queryClient.removeQueries({ queryKey: ['prospectador-propiedades', vistaComo, null], exact: true })
  }, [sesionUserId, vistaComo, queryClient])
  const { data: queryData, isLoading, refetch } = useQuery<PropiedadesData>({
    queryKey: ['prospectador-propiedades', vistaComo, sesionUserId],
    queryFn: async () => {
      const { data: { session } } = await supabase.auth.getSession()
      const userId = session?.user?.id
      if (!userId) throw new Error('No user')

      const [profileRes] = await Promise.all([
        supabase.from('profiles').select('role, nombre, telefono, inmobiliaria_id').eq('id', userId).single(),
      ])

      // La marca de la inmobiliaria aliada, para la cabecera y la ficha.
      const miInmob = (profileRes.data as any)?.inmobiliaria_id ?? null
      const rolCrudo = profileRes.data?.role ?? null
      let marcaAliado: { nombre: string; logo_url: string | null } | null = null
      if (miInmob && (rolCrudo === 'aliado_admin' || rolCrudo === 'aliado_agente')) {
        const { data: ag } = await supabase
          .from('inmobiliarias').select('nombre, logo_url').eq('id', miInmob).maybeSingle()
        if (ag) marcaAliado = { nombre: ag.nombre, logo_url: ag.logo_url ?? null }
      }

      // Rol efectivo: si un admin está "viendo como" otro rol, se usa ese.
      const rol = vistaComo ?? profileRes.data?.role ?? null

      // Arma el objeto de datos a partir de las filas crudas (mapeo + filtro por
      // rol + mezcla). Se usa tanto para la publicación PARCIAL (primera tanda)
      // como para la final, así ambas tienen exactamente la misma forma.
      const construir = (rows: any[]): PropiedadesData => {
        let propiedades = rows.map((p: any) => ({
          ...p,
          // La tarjeta usa `descripcion` para el preview; el listado trae solo la
          // versión corta (descripcion_corta), se mapea al mismo campo.
          descripcion: p.descripcion_corta ?? null,
          inmobiliarias: Array.isArray(p.inmobiliarias) ? p.inmobiliarias[0] ?? null : p.inmobiliarias,
        })) as unknown as Propiedad[]
        // Las exclusivas se le esconden a quien todavía no es Plus. Una
        // cuenta aliada SÍ las ve: se pidió que vieran todo el catálogo
        // (lo único que no ven es a quién llamar, y eso lo tapa la base).
        if (!esPlusOMejor(rol) && !esAliado(rol)) {
          propiedades = propiedades.filter(p => !esExclusiva(p))
        }
        propiedades = mezclar(propiedades)
        return {
          rol,
          inmobiliariaId: (profileRes.data as any)?.inmobiliaria_id ?? null,
          marcaAliado,
          nombreUsuario: profileRes.data?.nombre ?? null,
          userId,
          telefono: profileRes.data?.telefono ?? null,
          propiedades,
        }
      }

      // Carga en dos fases (clave en Android / red lenta): antes se bajaban las
      // ~1500 propiedades de golpe (~4.5 MB) y la pantalla se quedaba en skeleton
      // hasta terminar TODO. Ahora se trae una primera tanda chica y se PUBLICA
      // de inmediato (setQueryData) para que el usuario vea y use propiedades ya;
      // el resto sigue cargando en segundo plano y se agrega al terminar. La
      // búsqueda y el mapa quedan completos una vez que llega todo.
      // Solo pintar la tanda parcial en arranque EN FRÍO (sin datos previos). En
      // un refetch tibio ya hay lista completa en pantalla; publicar 200 la
      // encogería un instante (y el mapa perdería puntos) hasta que llegue el
      // resto. En ese caso no publicamos parcial: se reemplaza todo al final.
      const habiaDatosPrevios = ((queryClient.getQueryData(['prospectador-propiedades', vistaComo, sesionUserId]) as PropiedadesData | undefined)?.propiedades?.length ?? 0) > 0

      const PRIMERA = 200   // primera tanda: paint casi instantáneo
      const PAGE = 1000     // PostgREST corta en 1000 filas/petición
      let propsData: any[] = []
      let from = 0
      let parcialPublicada = false
      for (let i = 0; ; i++) {
        const size = i === 0 ? PRIMERA : PAGE
        const { data, error } = await supabase
          .from('propiedades')
          .select('id, codigo, titulo, precio, precio_anterior, precio_actualizado_at, direccion, operacion, amueblada, tipo, estado, estado_mx, zona, lat, lng, destacada, destacada_mensaje, destacada_hasta, exclusiva, directa, es_constructora, nombre_constructora, recamaras, banos, medios_banos, m2, m2_terreno, estacionamientos, descripcion_corta, created_at, inmobiliaria_id, total_publicadores, inmobiliarias(nombre, logo_url, exclusiva, es_aliada, comparte_catalogo), propiedad_imagenes(url, thumb_url, orden)')
          .in('estado', ['disponible', 'vendida', 'rentada'])
          .eq('es_inventario', false)
          .order('created_at', { ascending: false })
          .order('orden', { referencedTable: 'propiedad_imagenes', ascending: true })
          .limit(1, { referencedTable: 'propiedad_imagenes' })
          .range(from, from + size - 1)
        if (error) throw error
        // TEMPORAL mientras se prueban las cuentas aliadas: las propiedades
        // de OTRAS inmobiliarias aliadas no deben salir en el feed del
        // equipo de Valera ni en el de otra agencia aliada. Dos excepciones:
        // una cuenta aliada SÍ debe ver las SUYAS (si no, "Nuestras" siempre
        // sale vacío), y una agencia con `comparte_catalogo = true` (activado
        // a propósito para Inversa Arquitectura y Real Estate, ver
        // 20261203b_inmobiliarias_comparte_catalogo.sql) se ve para TODOS,
        // como si fuera del catálogo general. Quitar este filtro por
        // completo cuando el catálogo compartido esté listo para todas.
        const pagina = (data ?? []).filter((p: any) => {
          const inmob = Array.isArray(p.inmobiliarias) ? p.inmobiliarias[0] : p.inmobiliarias
          if (!inmob?.es_aliada) return true
          if (inmob?.comparte_catalogo) return true
          return miInmob != null && p.inmobiliaria_id === miInmob
        })
        propsData = propsData.concat(pagina)
        from += size
        // Publicar la primera tanda ya (solo si aún faltan más; si todo cupo en
        // la primera, la publicación final basta y evitamos un doble render).
        if (!parcialPublicada && !habiaDatosPrevios && (data?.length ?? 0) >= size) {
          parcialPublicada = true
          queryClient.setQueryData(['prospectador-propiedades', vistaComo, sesionUserId], construir(propsData))
        }
        if (!data || data.length < size) break
      }

      return construir(propsData)
    },
    networkMode: 'offlineFirst',
    staleTime: 1000 * 60 * 5,
    refetchOnWindowFocus: false,
  })

  // Para una cuenta aliada el feed abre mostrando SU catálogo (no el de
  // todas las agencias): se activa "Nuestras" por defecto en cuanto se sabe
  // el rol, una sola vez — si la persona lo apaga después para ver el
  // catálogo de Valera, no se lo volvemos a prender solos.
  const yaInicializoMiasRef = useRef(false)
  useEffect(() => {
    if (yaInicializoMiasRef.current) return
    if (esAliado(queryData?.rol) && queryData?.inmobiliariaId) {
      yaInicializoMiasRef.current = true
      setFiltroMias(true)
    }
  }, [queryData?.rol, queryData?.inmobiliariaId])

  useEffect(() => {
    supabase.from('constructoras').select('nombre, empresa_matriz').then(({ data }) => {
      const m = new Map<string, string>()
      for (const row of data ?? []) if (row.nombre && row.empresa_matriz) m.set(row.nombre, row.empresa_matriz)
      setEmpresaMatrizMap(m)
    })
  }, [])

  // Query separado para publicaciones: staleTime=0 y gcTime=0 garantizan que
  // (a) nunca se persiste al disco (no puede quedar un update optimista "pegado"
  // entre sesiones tras un crash), y (b) siempre se trae fresco del servidor
  // al montar el componente o al regresar a esta pantalla.
  // Propiedades que ya toparon el tope del mes (10 publicaciones entre
  // todos). Son un puñado — hoy 4 de 832 —, así que la consulta es chica y se
  // refresca sola cada 5 min: el tope es móvil y una propiedad se libera sola
  // al pasar los 7 días.
  const { data: saturadasMap } = useQuery<Record<string, { veces: number; personas: number; libre_desde: string }>>({
    queryKey: ['propiedades-saturadas'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('propiedades_saturadas')
      if (error) throw error
      return Object.fromEntries((data ?? []).map((r: any) => [r.propiedad_id, {
        veces: r.veces, personas: r.personas, libre_desde: r.libre_desde,
      }]))
    },
    staleTime: 5 * 60_000,
  })

  // Los avisos de "avísame cuando se libere" que tengo pendientes.
  //
  // Son poquísimos (uno por propiedad que alguien decidió esperar) y la
  // tabla trae RLS de dueño, así que se lee directo sin RPC. Se refresca a
  // la par de las saturadas: son la misma conversación.
  const { data: avisosLibre } = useQuery<Set<string>>({
    queryKey: ['avisos-propiedad-libre', queryData?.userId ?? null],
    enabled: !!queryData?.userId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('propiedad_aviso_libre')
        .select('propiedad_id')
        .is('avisado_at', null)
      if (error) throw error
      return new Set((data ?? []).map((r: any) => r.propiedad_id as string))
    },
    staleTime: 5 * 60_000,
  })

  const { data: pubData, refetch: refetchPub } = useQuery<PublicacionesData>({
    queryKey: ['publicaciones-usuario', queryData?.userId ?? null],
    queryFn: async () => {
      const { data: { session } } = await supabase.auth.getSession()
      const uid = session?.user?.id
      if (!uid) throw new Error('No user')
      // Implementación compartida con detalle-propiedad.tsx (misma queryKey →
      // misma caché). Ver lib/publicaciones.ts: pagina el límite de 1000 filas
      // de PostgREST, que era la causa del bug de "Sin publicar".
      return fetchPublicacionesUsuario(uid)
    },
    enabled: !!queryData?.userId,
    staleTime: 0,
    gcTime: 1000 * 60 * 5,
    networkMode: 'offlineFirst',
    refetchOnWindowFocus: false,
  })

  // Historial de vistas del usuario actual: propiedad_id → { count, lastViewed }.
  // Alimenta el orden personalizado del listado (menos vistas primero).
  const { data: viewsData, refetch: refetchViews } = useQuery<Map<string, { count: number; lastViewed: number }>>({
    queryKey: ['property-views', queryData?.userId ?? null],
    queryFn: async () => {
      const { data: { session } } = await supabase.auth.getSession()
      const uid = session?.user?.id
      if (!uid) return new Map()
      // Paginado por el mismo límite de 1000 filas de PostgREST: un usuario
      // muy activo supera esa cifra y, truncado, el orden personalizado
      // trataba como "nunca vistas" las propiedades fuera de la primera página.
      const PAGE = 1000
      const map = new Map<string, { count: number; lastViewed: number }>()
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase
          .from('property_views')
          .select('propiedad_id, view_count, last_viewed_at')
          .eq('user_id', uid)
          .order('propiedad_id', { ascending: true })
          .range(from, from + PAGE - 1)
        if (error) throw error
        for (const r of data ?? []) {
          map.set(r.propiedad_id, {
            count: r.view_count,
            lastViewed: new Date(r.last_viewed_at).getTime(),
          })
        }
        if (!data || data.length < PAGE) break
      }
      return map
    },
    enabled: !!queryData?.userId,
    staleTime: 1000 * 60 * 5,
    networkMode: 'offlineFirst',
    refetchOnWindowFocus: false,
  })


  // Jalar para actualizar: fuerza traer propiedades y publicaciones frescas.
  const [refreshing, setRefreshing] = useState(false)
  const onPull = useCallback(async () => {
    _scrollOffset = 0
    setRefreshing(true)
    try { await Promise.all([refetch(), refetchPub(), refetchViews()]) } catch {}
    finally { setRefreshing(false) }
  }, [refetch, refetchPub, refetchViews])

  useFocusEffect(useCallback(() => {
    // Solo rebotar al admin a su app si NO está "viendo como" otro rol.
    // Leemos el rol de AsyncStorage (instantáneo) para no hacer 2 llamadas de red
    // en cada focus; fallback a red si no hay entrada cacheada.
    if (!vistaComo) {
      supabase.auth.getSession().then(async ({ data: { session } }) => {
        if (!session?.user?.id) return
        let role: string | null = null
        try {
          const cuentas = await listarCuentas()
          role = cuentas.find(c => c.user_id === session.user.id)?.role ?? null
        } catch {}
        if (!role) {
          const { data } = await supabase.from('profiles').select('role').eq('id', session.user.id).maybeSingle()
          role = data?.role ?? null
        }
        if (role === 'admin') router.replace('/(admin)/propiedades')
      })
    }
    if (togglingRef.current.size === 0) {
      const state = queryClient.getQueryState(['prospectador-propiedades', vistaComo, sesionUserId])
      const isStale = !state?.dataUpdatedAt || Date.now() - state.dataUpdatedAt > 1000 * 60 * 5
      if (isStale) refetch()
      // Las publicaciones siempre se refresca en focus: el query tiene gcTime=0
      // (nunca persiste) y staleTime=0, así cualquier estado optimista perdido
      // tras un crash o cambio de pantalla se corrige al volver aquí.
      refetchPub()
    }
    // Restaurar posición de scroll al volver del detalle (o de cualquier sub-pantalla).
    // requestAnimationFrame da tiempo a que el layout del FlatList esté listo.
    if (_scrollOffset > 0) {
      requestAnimationFrame(() => {
        flatListRef.current?.scrollToOffset({ offset: _scrollOffset, animated: false })
      })
    }
  }, [refetch, refetchPub, queryClient, vistaComo, sesionUserId]))

  // Orden aleatorio estable por sesión. Se asigna un valor a cada propiedad la
  // primera vez que aparece y NO se cambia después, así el orden se mantiene
  // entre refetch. Con la carga en dos fases van llegando propiedades nuevas: a
  // esas se les asigna su valor aquí (antes solo se hacía una vez, y las que
  // llegaban en la segunda tanda quedaban sin posición → amontonadas arriba).
  useEffect(() => {
    if (!queryData?.propiedades || queryData.propiedades.length === 0) return
    let agrego = false
    for (const p of queryData.propiedades) {
      if (!shuffleMapRef.current.has(p.id)) {
        shuffleMapRef.current.set(p.id, Math.random())
        agrego = true
      }
    }
    // Bump para que el orden aleatorio se aplique en el memo (el ref no dispara
    // re-render por sí solo).
    if (agrego) setShuffleTick(t => t + 1)
  }, [queryData?.propiedades])

  useEffect(() => {
    if (!queryData?.propiedades) return
    for (const p of queryData.propiedades.slice(0, 20)) {
      queryClient.setQueryData(
        ['detalle-propiedad', p.id],
        (old: unknown) => {
          // No pisar un detalle ya cacheado (tiene igual o más imágenes que la portada).
          const existing = old as any
          if ((existing?.propiedad?.propiedad_imagenes?.length ?? 0) > 0) return old
          // Sembrar con la PORTADA que el listado ya trae, para que el detalle
          // muestre algo al instante. El detalle hace refetch (staleTime:0) y
          // completa el resto de fotos; si ese refetch falla por mala red, el
          // usuario sigue viendo la portada en vez de quedarse en "Sin imágenes".
          //
          // `descripcion` se siembra en null a propósito: en el listado ese campo
          // es descripcion_corta (180 chars) y el detalle la mostraba cortada a
          // media palabra hasta que llegaba el refetch — y para siempre si fallaba,
          // porque este cache se persiste. Mejor sin descripción que con media.
          return {
            propiedad: { ...p, descripcion: null },
            subidoPor: null,
            nombreUsuario: queryData.nombreUsuario,
            rol: queryData.rol,
          }
        }
      )
    }
  }, [queryData?.propiedades])

  const propiedades = queryData?.propiedades ?? []
  const publicaciones = pubData?.publicacionesMap ?? {}

  /**
   * Las que YO publiqué dentro de los últimos 30 días → cuándo se me liberan.
   *
   * Es el mismo tope que aplica el servidor (`una_por_semana`), calculado aquí
   * con la fecha que ya venía en la consulta: ni una petición más. Comprobado
   * contra la base antes de confiarse: de 23,379 publicaciones, la fecha
   * coincide con el registro que mira el servidor en TODAS — ni una de más ni
   * una de menos.
   */
  const bloqueosMios = useMemo(() => {
    const ahora = Date.now()
    const m: Record<string, string> = {}
    for (const [id, f] of Object.entries(pubData?.publicacionFechasMap ?? {})) {
      const t = new Date(f).getTime()
      if (Number.isFinite(t) && ahora - t < MS_TOPE_PERSONAL) {
        m[id] = new Date(t + MS_TOPE_PERSONAL).toISOString()
      }
    }
    return m
  }, [pubData?.publicacionFechasMap])

  const esAdmin = queryData?.rol === 'admin'
  const userId = queryData?.userId ?? null
  const esAsesorOMas = ['asesor', 'supervisor', 'admin'].includes(queryData?.rol ?? '')
  // Quién ve lo de "directa": admin, gerente y asesor. Es la única gate de
  // "directa" que no pasa por lib/permisos, así que se arma aquí.
  // El asesor ya veía el badge "🎯 Directa" en la tarjeta; ahora también ve el
  // filtro, que es lo que hacía falta para poder buscar solo directas.
  // La marca que se pinta arriba: la suya si es cuenta aliada, la nuestra si no.
  const marcaAliado = queryData?.marcaAliado ?? null
  const puedeVerDirectas = esAdmin || ['gerente', 'asesor'].includes(queryData?.rol ?? '')
  // Mismo criterio para el badge de la tarjeta: si puedes filtrarlas, lo ves.
  const puedeVerBadgeDirecta = puedeVerDirectas

  // ── Publicar (reescrito desde cero) ─────────────────────────────────────────
  // Diseño: la publicación NUNCA se pierde y el botón NUNCA queda colgado.
  //  · La RPC es idempotente por idem_key → reintentar jamás duplica el conteo.
  //  · Sesión se verifica/refresca ANTES de llamar (raíz de los errores en
  //    Android al volver del background: token expirado colgaba el refresh
  //    interno de supabase-js a mitad de la llamada).
  //  · Si la red falla de todas formas, la publicación SE ENCOLA y se envía
  //    sola al reconectar (mismo mecanismo que el guardado del CRM). El único
  //    error visible que queda es el de negocio (límite 10/10).
  //  · try/finally: el spinner siempre se limpia.

  function avisar(titulo: string, msg: string) {
    if (Platform.OS === 'web') window.alert(`${titulo}: ${msg}`)
    else Alert.alert(titulo, msg)
  }

  async function publicarPropiedad(propiedadId: string) {
    if (togglingRef.current.has(propiedadId)) return
    const userId = queryData?.userId
    if (!userId) return

    const vecesActual = publicaciones[propiedadId] ?? 0
    if (vecesActual >= 10) {
      avisar('Límite alcanzado', 'Esta propiedad alcanzó el límite de 10 publicaciones.')
      return
    }

    // Spinner + optimista (+1 visible de inmediato)
    const newTogglingSet = new Set(togglingRef.current)
    newTogglingSet.add(propiedadId)
    togglingRef.current = newTogglingSet
    setToggling(newTogglingSet)
    const setVeces = (n: number) => {
      queryClient.setQueryData<PublicacionesData>(['publicaciones-usuario', userId], old => ({
        publicacionesMap:   { ...(old?.publicacionesMap   ?? {}), [propiedadId]: n },
        publicacionFechasMap: { ...(old?.publicacionFechasMap ?? {}) },
      }))
    }
    setVeces(vecesActual + 1)
    recienPublicadosRef.current = new Set([...recienPublicadosRef.current, propiedadId])

    const idemKey = generarIdemKey()
    const exito = (vecesReal: number) => {
      setVeces(vecesReal)
      recienPublicadosRef.current = new Set([...recienPublicadosRef.current, propiedadId])
      track('publicar_propiedad', { veces: vecesReal })
      actualizarMisionesPorCategoria(userId, 'propiedad').catch(() => {})
      actualizarWidgetMiDia().catch(() => {})
    }
    const encolar = async () => {
      await enqueuePublicacion(propiedadId, idemKey, userId).catch(() => {})
      avisar('Publicación pendiente', 'La conexión está inestable. Tu publicación quedó guardada y se registrará sola en cuanto haya señal — no necesitas volver a intentar.')
    }

    try {
      // 0) Sin red conocida → encolar directo, sin intentos que tardan.
      if (!isOnline) { await encolar(); return }

      // 1) Sesión fresca ANTES de llamar. Si el access token expiró en el
      //    background, la RPC colgaría mientras supabase-js intenta refrescar
      //    por dentro; aquí lo hacemos nosotros, acotado con timeout.
      try {
        const { data: { session } } = await conTimeout(supabase.auth.getSession(), 5000)
        const expMs = (session?.expires_at ?? 0) * 1000
        if (!session || expMs - Date.now() < 60_000) {
          await conTimeout(supabase.auth.refreshSession(), 8000).catch(() => {})
        }
      } catch { /* no bloquear: la RPC decide */ }

      // 2) RPC idempotente (mismo idemKey en todos los intentos), 2 × 12s.
      const llamar = () => conReintentoData<{ ok: boolean; error?: string; veces_publicada?: number }>(
        (signal) => supabase.rpc('publicar_propiedad_atomico', { p_propiedad_id: propiedadId, p_idem_key: idemKey }).abortSignal(signal),
        { intentos: 2, timeoutMs: 12_000 },
      )
      let { ok, data, errorMsg } = await llamar()

      // 3) Error de auth pese a todo → refrescar y reintentar UNA vez.
      if (!ok && errorMsg && /jwt|token|expir|unauthor|not authenticated|no autenticado|401|403/i.test(errorMsg)) {
        try { await conTimeout(supabase.auth.refreshSession(), 8000) } catch { /* el reintento decide */ }
        ;({ ok, data, errorMsg } = await llamar())
      }

      // 4) Timeout sin respuesta: la escritura pudo llegar igual. Verificar.
      if (!ok && !errorMsg) {
        try {
          const { data: chk } = await conTimeout(
            supabase.from('propiedad_publicacion')
              .select('veces_publicada')
              .eq('propiedad_id', propiedadId).eq('user_id', userId).maybeSingle(),
            8000,
          )
          if (chk && (chk.veces_publicada ?? 0) > vecesActual) { exito(chk.veces_publicada!); return }
        } catch { /* la verificación también falló: sigue el flujo */ }
      }

      // 5) Resolución final.
      if (ok && data?.ok) {
        exito(data.veces_publicada ?? vecesActual + 1)
      } else if (data && data.ok === false) {
        // TODOS los rechazos del servidor por el mismo camino y con el MISMO
        // texto que el detalle (explicarBloqueo vive en lib/publicaciones).
        //
        // Antes aquí solo se entendían 'limite' y 'saturada'. El tope personal
        // ('una_por_semana' — una publicación por propiedad cada 30 días) caía
        // en el genérico y la pantalla soltaba el código crudo del servidor:
        // "No se pudo publicar: una_por_semana". Quien publica desde el listado
        // leía eso como que la app no le registraba nada.
        //
        // Reintentar no ayuda en ninguno: son decisiones de negocio.
        const d = data as any
        setVeces(d.error === 'limite' ? (d.veces_publicada ?? 10) : vecesActual)
        if (d.error === 'saturada') {
          // La lista de saturadas se refresca cada 5 min y alguien más pudo
          // topar el contador en medio: se recarga para que el botón lo refleje.
          queryClient.invalidateQueries({ queryKey: ['propiedades-saturadas'] })
        }
        if (d.error === 'una_por_semana') {
          // Que la tarjeta lo muestre ya, sin esperar al refetch.
          refetchPub()
        }
        const { titulo, mensaje } = explicarBloqueo(d)
        avisar(titulo, mensaje)
      } else {
        // Red/timeout/error transitorio → ENCOLAR. Se mantiene el +1 optimista
        // y la cola lo hace real al reconectar (idempotente, sin duplicar).
        await encolar()
      }
    } finally {
      const finalTogglingSet = new Set(togglingRef.current)
      finalTogglingSet.delete(propiedadId)
      togglingRef.current = finalTogglingSet
      setToggling(finalTogglingSet)
    }
  }

  // "Copiar ficha": menú con link solo o con mis datos (components/MenuCopiarFicha).
  function compartirLink(codigo: string) { setMenuFicha(codigo) }


  function enviarAyuda() {
    const msg = mensajeAyuda.trim()
    if (!msg) return
    const nombre = queryData?.nombreUsuario ?? 'Un prospectador'
    const texto = `Hola, soy ${nombre} (prospectador Valera). ${msg}`
    abrirChatWhatsApp(`https://wa.me/527821954946?text=${encodeURIComponent(texto)}`)
    setShowHelp(false)
    setMensajeAyuda('')
  }

  // El rango de precio se aplica con un respiro después de dejar de teclear.
  //
  // Sin el respiro, escribir "1,500,000" en el máximo hace que la lista pase
  // por "hasta $1", "hasta $15", "hasta $150"… y se quede VACÍA todo el rato
  // hasta terminar de escribir. Desde afuera parece que la búsqueda se
  // descompuso. Con el respiro la lista se mueve una sola vez, cuando el
  // número ya está completo.
  const [precioMinAplicado, setPrecioMinAplicado] = useState('')
  const [precioMaxAplicado, setPrecioMaxAplicado] = useState('')
  useEffect(() => {
    const t = setTimeout(() => {
      setPrecioMinAplicado(precioMin)
      setPrecioMaxAplicado(precioMax)
    }, 450)
    return () => clearTimeout(t)
  }, [precioMin, precioMax])

  // ── Buscar también dentro de la descripción ──
  //
  // La descripción NO se baja con el listado: son unos 988 caracteres por
  // propiedad, 2.4 MB en total, y haría la carga inicial mucho más pesada en
  // el teléfono para algo que solo se usa al buscar. La corta sí viene, pero
  // no alcanza: "alberca" aparece en 18 descripciones cortas y en 823
  // completas.
  //
  // Así que cuando se busca algo, se le piden al servidor solo los IDS cuya
  // descripción coincide, y se cruzan con la lista que ya está en memoria. La
  // respuesta son unos cuantos kilobytes.
  //
  // Van por término: "zibata, alberca" son dos consultas (ver terminosBusqueda).
  const [idsPorDescripcion, setIdsPorDescripcion] = useState<Map<string, Set<string>>>(new Map())
  useEffect(() => {
    // Con menos de 3 letras saldría media base; no vale la pena la consulta.
    const terminos = [...new Set(terminosBusqueda(busqueda).flat())].filter(q => q.length >= 3).slice(0, 6)
    if (!terminos.length) { setIdsPorDescripcion(new Map()); return }
    let vivo = true
    const t = setTimeout(async () => {
      const pares = await Promise.all(terminos.map(async (q) => {
      const { data } = await supabase
        .from('propiedades')
        .select('id')
        .like('descripcion_busqueda', `%${q}%`)
        // 600 truncaba las palabras comunes: "alberca" sale en 857 descripciones
        // y se perdian 257 propiedades sin aviso. Son solo ids (36 bytes),
        // asi que caben de sobra.
        .limit(3000)
      return [q, new Set<string>((data ?? []).map((x: any) => x.id))] as const
      }))
      if (vivo) setIdsPorDescripcion(new Map(pares))
    }, 350)
    return () => { vivo = false; clearTimeout(t) }
  }, [busqueda])

  const precioMinNum = precioMinAplicado ? parseFloat(precioMinAplicado.replace(/,/g, '')) : null
  const precioMaxRaw = precioMaxAplicado ? parseFloat(precioMaxAplicado.replace(/,/g, '')) : null
  // Un máximo por debajo del mínimo no deja pasar ninguna propiedad, y eso
  // pasa solo mientras se escribe (el mínimo ya completo, el máximo a medias).
  // En vez de enseñar la lista vacía, se ignora el máximo hasta que tenga
  // sentido.
  const precioMaxNum = (precioMaxRaw != null && precioMinNum != null && precioMaxRaw < precioMinNum)
    ? null : precioMaxRaw

  const filtrosActivos = [
    filtroOperacion,
    filtroTipo,
    filtroRecamaras != null ? 'recamaras' : null,
    filtroAmueblada != null ? 'amueblada' : null,
    filtroZonas.length ? 'zonas' : null,
    filtroDesarrollo ? 'desarrollo' : null,
    medidas.banos != null ? 'banos' : null,
    medidas.estac != null ? 'estac' : null,
    hayMetros ? 'metros' : null,
    ordenPrecio,
    (precioMinNum != null || precioMaxNum != null) ? 'precio' : null,
    filtroPublicadas,
    filtroNueva != null ? 'nueva' : null,
    filtroExclusiva ? 'exclusiva' : null,
    filtroDestacada ? 'destacada' : null,
    (puedeVerDirectas && filtroDirecta) ? 'directa' : null,
    (filtroFechaPreset || fechaDesdeCustom || fechaHastaCustom) ? 'fecha' : null,
    filtroOrden !== 'normal' ? 'orden' : null,
  ].filter(Boolean).length

  const _ahora = Date.now()
  /**
   * Qué resalta en ROJO.
   *
   * "Destacada" pasó a ser la DIRECTA: es lo que conviene que se publique
   * primero, así que es lo que salta a la vista. Antes había que marcarlas a
   * mano una por una y se quedaban atrás; ahora una propiedad directa resalta
   * sola desde que se marca como directa.
   *
   * La bandera `destacada` de la propiedad se conserva como EXCEPCIÓN: sirve
   * para resaltar algo que no es directa.
   *
   * Si además es exclusiva, gana la exclusiva: el dorado es el distintivo de
   * siempre y no se pisa.
   */
  const _estaDestacada = (p: Propiedad) =>
    !esExclusiva(p) && (
      p.directa === true ||
      (p.destacada && (!p.destacada_hasta || new Date(p.destacada_hasta).getTime() > _ahora))
    )

  const lugares = useMemo(() => lugaresDe(propiedades.map(p => p.direccion)), [propiedades])

  // Desarrollos y constructoras ("balkan"): también son nombres que se buscan.
  // Zona(s) de cada propiedad y conteos para los chips del filtro.
  const zonasPorProp = useMemo(() => {
    const m = new Map<string, string[]>()
    for (const p of propiedades) m.set(p.id, matchZonasInteres(`${p.direccion ?? ''} ${p.titulo ?? ''}`))
    return m
  }, [propiedades])
  const conteoZonas = useMemo(() => {
    const c = new Map<string, number>()
    for (const zs of zonasPorProp.values()) for (const z of zs) c.set(z, (c.get(z) ?? 0) + 1)
    return [...c.entries()].sort((a, b) => a[0].localeCompare(b[0], 'es'))
  }, [zonasPorProp])
  const listaDesarrollos = useMemo(() => {
    const c = new Map<string, number>()
    for (const p of propiedades) { const n = (p.nombre_constructora ?? '').trim(); if (p.es_constructora && n) c.set(n, (c.get(n) ?? 0) + 1) }
    return [...c.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'es'))
  }, [propiedades])
  const desarrollos = useMemo(() => ' ' + [...new Set(propiedades.map(p => normalizar(p.nombre_constructora)))].join(' | ').replace(/[^a-z0-9ñ|]+/g, ' ') + ' ', [propiedades])

  const todasFiltradas = useMemo(() => {
  let propiedadesFiltradas = propiedades

  if (busqueda.trim()) {
    // El buscador SUMA precio y texto en vez de elegir uno.
    //
    // Antes era o lo uno o lo otro, y como el precio solo se reconocía con
    // comas, teclear "2500000" caía en la rama de texto y no coincidía con
    // ningún código ni título: 0 resultados (medido). Sumándolos, un monto
    // encuentra precios y un código sigue encontrando su propiedad, aunque
    // los dígitos también sirvan de prefijo de precio.
    const matchPrecio = parsearPrecioBusqueda(busqueda)
    // Cada término (separado por ", ") tiene que cumplirse; dentro de uno, " o "
    // es cualquiera de los dos. Una búsqueda normal es un solo término.
    const terminos = terminosBusqueda(busqueda)
    const coincide = (p: Propiedad, q: string) => {
      return coincidePorNombre(p, q) ||
        // Y lo que solo está en la descripción: "alberca", "roof garden",
        // "una planta", "inversión", "amueblada". Los ids los trajo el
        // servidor aparte.
        !!idsPorDescripcion.get(q)?.has(p.id)
    }
    propiedadesFiltradas = propiedadesFiltradas.filter(p =>
      (matchPrecio != null && matchPrecio(p.precio)) ||
      (terminos.length > 0 && terminos.every(ops => ops.some(q => coincide(p, q)))))
  }
  if (filtroPublicadas === 'publicadas') propiedadesFiltradas = propiedadesFiltradas.filter(p => (publicaciones[p.id] ?? 0) > 0)
  // Solo filtrar cuando el query de publicaciones ya cargó correctamente.
  // Si pubData es undefined (cargando o error de red), mostrar todo para evitar
  // falsos positivos donde propiedades publicadas aparecen como "sin publicar".
  if (filtroPublicadas === 'sin_publicar' && pubData != null) propiedadesFiltradas = propiedadesFiltradas.filter(p => (publicaciones[p.id] ?? 0) === 0)
  if (filtroNueva != null) {
    const haceDias = Date.now() - filtroNueva * 24 * 60 * 60 * 1000
    propiedadesFiltradas = propiedadesFiltradas.filter(p => new Date(p.created_at).getTime() > haceDias)
  }
  if (filtroDestacada) {
    propiedadesFiltradas = propiedadesFiltradas.filter(p => _estaDestacada(p))
  }
  if (filtroExclusiva) {
    propiedadesFiltradas = propiedadesFiltradas.filter(p => esExclusiva(p))
  }
  if (filtroMias && queryData?.inmobiliariaId) {
    propiedadesFiltradas = propiedadesFiltradas.filter(
      p => (p as any).inmobiliaria_id === queryData.inmobiliariaId)
  }
  if (puedeVerDirectas && filtroDirecta) {
    propiedadesFiltradas = propiedadesFiltradas.filter(p => p.directa === true)
  }
  // Filtro por estado (Querétaro / Otros estados / Todas). "Desconocido" se
  // considera FUERA de Querétaro para no ocultar una foránea sin dato.
  if (filtroEstado !== 'todas') {
    propiedadesFiltradas = propiedadesFiltradas.filter((p) => {
      const info = infoEstadoPropiedad({ estado_mx: p.estado_mx, direccion: p.direccion, titulo: p.titulo })
      return filtroEstado === 'queretaro' ? info.esQueretaro : !info.esQueretaro
    })
  }
  if (filtroOperacion) propiedadesFiltradas = propiedadesFiltradas.filter((p) => p.operacion === filtroOperacion)
  if (filtroTipo) propiedadesFiltradas = propiedadesFiltradas.filter((p) => p.tipo === filtroTipo)
  if (filtroRecamaras != null) propiedadesFiltradas = propiedadesFiltradas.filter((p) => (p.recamaras ?? 0) >= filtroRecamaras)
  if (medidas !== SIN_MEDIDAS) propiedadesFiltradas = propiedadesFiltradas.filter(p => cumpleMedidas(p as any, medidas))
  // Las que nadie ha capturado (NULL) NO entran en ninguno de los dos lados:
  // decir que una renta está "sin amueblar" porque falta el dato sería
  // inventarlo. Hoy son 240 de 290 rentas; se van llenando al editarlas.
  if (filtroAmueblada != null) propiedadesFiltradas = propiedadesFiltradas.filter((p) => p.amueblada === filtroAmueblada)
  if (precioMinNum != null) propiedadesFiltradas = propiedadesFiltradas.filter(p => p.precio != null && p.precio >= precioMinNum)
  if (precioMaxNum != null) propiedadesFiltradas = propiedadesFiltradas.filter(p => p.precio != null && p.precio <= precioMaxNum)
  if (filtroZonas.length) propiedadesFiltradas = propiedadesFiltradas.filter(p => (zonasPorProp.get(p.id) ?? []).some(z => filtroZonas.includes(z)))
  if (filtroDesarrollo === 'solo') propiedadesFiltradas = propiedadesFiltradas.filter(p => !!p.es_constructora)
  else if (filtroDesarrollo === 'sin') propiedadesFiltradas = propiedadesFiltradas.filter(p => !p.es_constructora)
  else if (filtroDesarrollo) propiedadesFiltradas = propiedadesFiltradas.filter(p => !!p.es_constructora && (p.nombre_constructora ?? '').trim() === filtroDesarrollo)
  if (filtroFechaPreset) {
    // Rangos exclusivos por fecha de creación de la propiedad en el catálogo
    // 7d = últimos 7 días, 30d = hace 7-30 días, 90d = hace 30-90 días, 180d = hace 90-180 días
    const BOUNDS: Record<number, [number, number]> = {
      7:   [7,   0  ],
      30:  [30,  7  ],
      90:  [90,  30 ],
      180: [180, 90 ],
    }
    const [minDays, maxDays] = BOUNDS[filtroFechaPreset] ?? [filtroFechaPreset, 0]
    const now = Date.now()
    const olderEdge = now - minDays * 86400000
    const newerEdge = maxDays === 0 ? now + 1000 : now - maxDays * 86400000
    propiedadesFiltradas = propiedadesFiltradas.filter(p => {
      const t = new Date(p.created_at).getTime()
      if (isNaN(t)) return false
      return t >= olderEdge && t <= newerEdge
    })
  } else if (fechaDesdeCustom || fechaHastaCustom) {
    propiedadesFiltradas = propiedadesFiltradas.filter(p => {
      const t = new Date(p.created_at).getTime()
      if (isNaN(t)) return true
      if (fechaDesdeCustom) {
        const desde = new Date(fechaDesdeCustom).getTime()
        if (!isNaN(desde) && t < desde) return false
      }
      if (fechaHastaCustom) {
        const hasta = new Date(fechaHastaCustom + 'T23:59:59').getTime()
        if (!isNaN(hasta) && t > hasta) return false
      }
      return true
    })
  }
  if (ordenPrecio) {
    propiedadesFiltradas = [...propiedadesFiltradas].sort((a, b) =>
      ordenPrecio === 'asc'
        ? (a.precio ?? Infinity) - (b.precio ?? Infinity)
        : (b.precio ?? -Infinity) - (a.precio ?? -Infinity)
    )
  } else if (filtroNueva != null) {
    // El botón "Nuevas" sí debe ordenar por más reciente primero — el orden
    // aleatorio es solo el default, no aplica cuando este filtro está activo.
    propiedadesFiltradas = [...propiedadesFiltradas].sort((a, b) =>
      new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    )
  }

  // Las destacadas van ARRIBA para empujar al usuario a publicarlas, PERO solo
  // mientras ESE usuario no las haya publicado. En cuanto le da "Publicar"
  // (veces > 0), la destacada se revuelve con las demás: ya cumplió su función
  // de recordatorio. Siguen con su banner dorado y se ven todas con el filtro
  // "Destacadas".
  //
  // Si está "saturada" (tope de publicaciones del mes entre todo el equipo,
  // sello "EN PAUSA" en la tarjeta) nadie la puede publicar ahora mismo, así
  // que empujarla arriba no sirve de nada — se revuelve con las demás hasta
  // que se libere sola.
  const destacadaPendiente = (p: Propiedad) =>
    _estaDestacada(p) && (publicaciones[p.id] ?? 0) === 0 && !saturadasMap?.[p.id]

  if (esAdmin && !ordenPrecio) {
    // Admin: destacadas pendientes primero, resto en orden del servidor (fecha desc).
    propiedadesFiltradas = [...propiedadesFiltradas].sort((a, b) =>
      (destacadaPendiente(b) ? 1 : 0) - (destacadaPendiente(a) ? 1 : 0)
    )
  } else if (!ordenPrecio && filtroNueva == null) {
    // Usuarios: destacadas pendientes primero, luego por vistas personalizadas.
    // Nunca vistas → menos vistas → hace más tiempo no visitadas.
    propiedadesFiltradas = [...propiedadesFiltradas].sort((a, b) => {
      const aD = destacadaPendiente(a) ? 1 : 0
      const bD = destacadaPendiente(b) ? 1 : 0
      if (aD !== bD) return bD - aD
      const va = viewsData?.get(a.id)
      const vb = viewsData?.get(b.id)
      if (!va && !vb) return 0
      if (!va) return -1
      if (!vb) return 1
      if (va.count !== vb.count) return va.count - vb.count
      return va.lastViewed - vb.lastViewed
    })
  }

  // Garantía final: ningún sort puede colarse sobre el filtro de operación.
  if (filtroOperacion) propiedadesFiltradas = propiedadesFiltradas.filter(p => p.operacion === filtroOperacion)

  // Orden del listado según filtroOrden.
  // Hash FNV-1 de (userId + propertyId) → shuffle estable distinto por usuario.
  const fnv = (uid: string, pid: string) => {
    let h = 0x811c9dc5
    for (const c of uid + pid) { h ^= c.charCodeAt(0); h = Math.imul(h, 0x01000193) >>> 0 }
    return h
  }

  // Si pidió ordenar por precio, es por precio: aquí no se sube nada.
  if (filtroOrden === 'normal' && !ordenPrecio) {
    // Modo normal: [destacadas] → [5 nunca publicadas FNV-1] → [resto]
    if (userId) {
      const destacadas = propiedadesFiltradas.filter(p => _estaDestacada(p))
      const noDestacadas = propiedadesFiltradas.filter(p => !_estaDestacada(p))
      const nuncaPublicadas = noDestacadas.filter(p => p.total_publicadores === 0)
      if (nuncaPublicadas.length > 0) {
        const shuffled = [...nuncaPublicadas].sort((a, b) => fnv(userId, a.id) - fnv(userId, b.id))
        const top5 = shuffled.slice(0, 5)
        const top5Ids = new Set(top5.map(p => p.id))
        propiedadesFiltradas = [...destacadas, ...top5, ...noDestacadas.filter(p => !top5Ids.has(p.id))]
      }
    }
  } else if (filtroOrden === 'mas_publicadas') {
    // Más publicadas primero (conteo global del equipo), destacadas siempre
    // arriba — salvo que estén saturadas: si nadie la puede publicar ahora
    // mismo, no tiene caso forzarla al frente.
    const destacadas = propiedadesFiltradas.filter(p => _estaDestacada(p) && !saturadasMap?.[p.id])
    const noDestacadas = propiedadesFiltradas.filter(p => !_estaDestacada(p) || saturadasMap?.[p.id])
    const ordenadas = [...noDestacadas].sort((a, b) => b.total_publicadores - a.total_publicadores)
    propiedadesFiltradas = [...destacadas, ...ordenadas]
  } else if (filtroOrden === 'menos_publicadas') {
    // Menos publicadas primero (0 van al inicio), destacadas siempre arriba
    // salvo saturadas (ver comentario en 'mas_publicadas').
    const destacadas = propiedadesFiltradas.filter(p => _estaDestacada(p) && !saturadasMap?.[p.id])
    const noDestacadas = propiedadesFiltradas.filter(p => !_estaDestacada(p) || saturadasMap?.[p.id])
    const ordenadas = [...noDestacadas].sort((a, b) => a.total_publicadores - b.total_publicadores)
    propiedadesFiltradas = [...destacadas, ...ordenadas]
  } else if (filtroOrden === 'mix' && userId) {
    // Mix inteligente: bloques de [2A, 2B, 1C] intercalados, con FNV-1 por usuario.
    // Grupo A: nunca publicadas (0), Grupo B: poco publicadas (1-3), Grupo C: muy publicadas (>3)
    // Destacadas saturadas (ver arriba) se revuelven con el resto en vez de ir al frente.
    const destacadas = propiedadesFiltradas.filter(p => _estaDestacada(p) && !saturadasMap?.[p.id])
    const noDestacadas = propiedadesFiltradas.filter(p => !_estaDestacada(p) || saturadasMap?.[p.id])
    const grupoA = noDestacadas.filter(p => p.total_publicadores === 0)
    const grupoB = noDestacadas.filter(p => p.total_publicadores >= 1 && p.total_publicadores <= 3)
    const grupoC = noDestacadas.filter(p => p.total_publicadores > 3)
    const sortFnv = (arr: Propiedad[]) => [...arr].sort((a, b) => fnv(userId, a.id) - fnv(userId, b.id))
    const sA = sortFnv(grupoA)
    const sB = sortFnv(grupoB)
    const sC = sortFnv(grupoC)
    const mezclados: Propiedad[] = []
    let iA = 0, iB = 0, iC = 0
    while (iA < sA.length || iB < sB.length || iC < sC.length) {
      let added = 0
      for (let k = 0; k < 2 && iA < sA.length; k++) { mezclados.push(sA[iA++]); added++ }
      for (let k = 0; k < 2 && iB < sB.length; k++) { mezclados.push(sB[iB++]); added++ }
      for (let k = 0; k < 1 && iC < sC.length; k++) { mezclados.push(sC[iC++]); added++ }
      if (added === 0) break
    }
    propiedadesFiltradas = [...destacadas, ...mezclados]
  }

  // Vendidas/rentadas siempre al fondo, por debajo de cualquier otro criterio
  // de orden — va al final de todo (después de filtroOrden) porque ese bloque
  // reconstruye el listado completo y antes se perdía este orden: una cerrada
  // con 0 publicadores caía en el shuffle de "nunca publicadas" y aparecía
  // primero, aunque ya no se pueda ofrecer.
  propiedadesFiltradas = [...propiedadesFiltradas].sort((a, b) =>
    (esCerrada(a.estado) ? 1 : 0) - (esCerrada(b.estado) ? 1 : 0)
  )

  return propiedadesFiltradas
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    propiedades, busqueda, idsPorDescripcion, filtroPublicadas, publicaciones, pubData, filtroNueva,
    filtroExclusiva, filtroDestacada, filtroDirecta, filtroMias, queryData, filtroOperacion, filtroTipo, filtroRecamaras, filtroAmueblada, medidas, precioMinNum, precioMaxNum,
    filtroFechaPreset, fechaDesdeCustom, fechaHastaCustom, ordenPrecio, esAdmin, puedeVerDirectas,
    viewsData, userId, filtroEstado, filtroOrden, saturadasMap,
  ])

  // Buscando una zona, las que solo la nombran en su descripción ("a 4 min del
  // Tec Milenio") no están ahí: quedan aparte, a un toque. Si no hay ninguna que
  // sí esté, se muestran, porque a veces la dirección viene incompleta.
  const [enZona, menciones] = useMemo(() => {
    const grupos = busqueda.trim() && !parsearPrecioBusqueda(busqueda)
      ? terminosBusqueda(busqueda).filter(ops => ops.some(q => lugares.has(q))) : []
    if (!grupos.length) return [todasFiltradas, 0] as const
    const si = todasFiltradas.filter(p => grupos.every(ops => ops.some(q => coincidePorNombre(p, q))))
    return si.some(p => !esCerrada(p.estado)) ? [si, todasFiltradas.length - si.length] as const : [todasFiltradas, 0] as const
  }, [todasFiltradas, busqueda, lugares])
  const propiedadesFiltradas = verMenciones ? todasFiltradas : enZona

  // Al cambiar cualquier filtro/búsqueda, volver al primer bloque visible
  useEffect(() => { setVisibleCount(PAGE_WEB) }, [
    busqueda, filtroOperacion, filtroTipo, filtroRecamaras, medidas, ordenPrecio,
    // Los aplicados, no los tecleados: si no, el listado se devuelve al
    // principio con cada tecla del precio.
    precioMinAplicado, precioMaxAplicado,
    filtroPublicadas, filtroNueva, filtroExclusiva, filtroFechaPreset,
    fechaDesdeCustom, fechaHastaCustom,
  ])


  const zonasParaMapa = useMemo(() => ZONAS_CONFIG.map(z => {
    const propsZona = propiedades.filter(p => p.zona === z.key)
    return {
      key: z.key,
      label: z.label,
      coords: z.coords,
      color: z.color,
      count: propsZona.length,
      propiedades: propsZona.map(p => ({
        id: p.id, titulo: p.titulo, precio: p.precio, tipo: p.tipo,
        direccion: p.direccion, lat: p.lat, lng: p.lng,
        imagen: (p.propiedad_imagenes ?? [])[0]?.thumb_url ?? (p.propiedad_imagenes ?? [])[0]?.url ?? null,
      })),
    }
  }).filter(z => z.count > 0), [propiedades])

  function handleZonaMapPress(key: string) {
    const config = ZONAS_CONFIG.find(z => z.key === key)
    if (!config) return
    setZonasExpandidas(prev => { const s = new Set(prev); s.add(config.label); return s })
  }

  function limpiarFiltros() {
    setFiltroOperacion(null)
    setFiltroTipo(null)
    setFiltroRecamaras(null)
    setFiltroAmueblada(null)
    setFiltroZonas([])
    setFiltroDesarrollo(null)
    setMedidas(SIN_MEDIDAS)
    setFiltroExclusiva(false)
    setFiltroDestacada(false)
    setOrdenPrecio(null)
    setFiltroPublicadas(null)
    setFiltroNueva(null)
    setPrecioMin('')
    setPrecioMax('')
    setFiltroFechaPreset(null)
    setFechaDesdeCustom('')
    setFechaHastaCustom('')
    setFiltroOrden('normal')
  }

  // Snapshot de los filtros actuales para el historial.
  const filtrosSnapshot = useMemo(() => ({
    busqueda, operacion: filtroOperacion, tipo: filtroTipo, recamaras: filtroRecamaras,
    precioMin, precioMax, nueva: filtroNueva, exclusiva: filtroExclusiva, destacada: filtroDestacada, ...medidas,
  }), [medidas, busqueda, filtroOperacion, filtroTipo, filtroRecamaras, precioMin, precioMax, filtroNueva, filtroExclusiva, filtroDestacada])

  // Quien escribe (o dicta con el teclado) la frase completa: se le ofrece
  // convertirla en filtros, sin cambiarle nada hasta que la toque.
  const frase = useMemo(() => {
    if (!/\S\s+\S/.test(busqueda.trim()) || parsearPrecioBusqueda(busqueda)) return null
    const { f, filtros: x } = interpretar(busqueda, false)
    if (!f.filtros || /^VR-/.test(f.busqueda)) return null
    return etiquetaFiltros(x)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busqueda, filtroOperacion, filtroTipo, filtroRecamaras, precioMin, precioMax, filtroAmueblada, medidas, ordenPrecio, filtroNueva, filtroExclusiva, filtroDestacada, filtroPublicadas])

  // Auto-guardar la búsqueda cuando el usuario deja de teclear/ajustar (1.6 s).
  // Una frase sin convertir en filtros no se guarda: así como está no encuentra nada.
  useEffect(() => {
    if (frase) return
    const t = setTimeout(() => { guardarBusqueda(filtrosSnapshot).then(setRecientes) }, 1600)
    return () => clearTimeout(t)
  }, [filtrosSnapshot, frase])

  // Retomar una búsqueda guardada: reaplica todos sus filtros.
  function aplicarBusqueda(b: BusquedaGuardada) {
    setBusqueda(b.busqueda ?? '')
    setFiltroOperacion((b.operacion ?? null) as FiltroOperacion)
    setFiltroTipo((b.tipo ?? null) as FiltroTipo)
    setFiltroRecamaras(b.recamaras ?? null)
    setPrecioMin(b.precioMin ?? '')
    setPrecioMax(b.precioMax ?? '')
    setFiltroNueva((b.nueva ?? null) as FiltroNueva)
    setFiltroExclusiva(!!b.exclusiva)
    setFiltroDestacada(!!b.destacada)
    const m: Medidas = { banos: b.banos ?? null, estac: b.estac ?? null, m2Min: b.m2Min ?? null, m2Max: b.m2Max ?? null, terrenoMin: b.terrenoMin ?? null, terrenoMax: b.terrenoMax ?? null }
    setMedidas(Object.values(m).some(v => v != null) ? m : SIN_MEDIDAS)
  }
  // Los filtros de la pantalla, como los entiende combinarFrase.
  function filtrosActuales(texto: string): FiltrosFrase {
    return {
      busqueda: texto, operacion: filtroOperacion as any, tipo: filtroTipo as any, recamaras: filtroRecamaras, precioMin, precioMax, amueblada: filtroAmueblada,
      ...medidas, orden: ordenPrecio, nueva: filtroNueva, exclusiva: filtroExclusiva || null, destacada: filtroDestacada || null,
      sinPublicar: filtroPublicadas === 'sin_publicar' || null,
    }
  }
  function etiquetaFiltros(x: FiltrosFrase): string {
    const base = { ...x, exclusiva: !!x.exclusiva, destacada: !!x.destacada }
    return [esBusquedaSignificativa(base) ? etiquetaBusqueda(base) : null, ...etiquetaExtras(x)].filter(Boolean).join(' · ') || 'Todas'
  }
  function aplicarFiltros(x: FiltrosFrase) {
    const pesos = (v: string) => (v ? Number(v.replace(/[^0-9.]/g, '')).toLocaleString('en-US') : '')
    aplicarBusqueda({ id: '', ts: 0, ...x, precioMin: pesos(x.precioMin), precioMax: pesos(x.precioMax), exclusiva: !!x.exclusiva, destacada: !!x.destacada })
    setFiltroAmueblada(x.amueblada)
    setOrdenPrecio(x.orden)
    if (x.orden) setFiltroOrden('normal')
    if (x.sinPublicar) setFiltroPublicadas('sin_publicar')
    else if (filtroPublicadas === 'sin_publicar') setFiltroPublicadas(null)
    textoFrase.current = x.busqueda
  }
  // Una frase (dicha o escrita) → filtros. Lo que no es filtro queda en el buscador.
  // Se suma a lo que ya estaba puesto si sigue hablando de lo mismo (combinarFrase).
  function interpretar(texto: string, dicha: boolean) {
    // Al escribir, el buscador ya trae la frase: el texto de antes solo cuenta si
    // sigue ahí ("real solare" + "con presupuesto de 1 millón").
    const previo = dicha ? busqueda : textoFrase.current && texto.startsWith(textoFrase.current + ' ') ? textoFrase.current : ''
    return combinarFrase(
      filtrosActuales(previo),
      dicha ? texto : texto.slice(previo.length),
      q => lugares.has(q) || (q.length >= 4 && desarrollos.includes(` ${q} `)),
    )
  }
  function empezarDeNuevo() {
    limpiarFiltros()
    setBusqueda('')
    textoFrase.current = ''
    setAvisoVoz(null); setVozSumada(false); setVozLista(false)
  }
  function aplicarFrase(texto: string, dicha: boolean) {
    const { f, filtros, sumada, limpiar, ignoradas } = interpretar(texto, dicha)
    if (limpiar) { empezarDeNuevo(); setAvisoVoz('Listo, empieza una búsqueda nueva.'); return }
    if (!f.filtros && !f.busqueda) {
      setVozSumada(false); setVozLista(false)
      setAvisoVoz(f.sinFiltro.length
        ? `Todavía no se puede filtrar por ${f.sinFiltro.join(' ni ')}.`
        : `Escuché "${texto}", pero no encontré qué buscar. Prueba: "casa en Zibatá, 3 recámaras, hasta 3 millones".`)
      return
    }
    aplicarFiltros(filtros)
    if (f.estado) setFiltroEstado(f.estado)
    setVozSumada(sumada); setVozLista(true)
    setAvisoVoz([
      dicha ? `🎤 "${texto}"` : null,
      ignoradas.length ? `No busqué "${ignoradas.join('", "')}".` : null,
      sumada ? `Tu búsqueda: ${etiquetaFiltros(filtros)}` : null,
      f.sinFiltro.length ? `Todavía no se puede filtrar por ${f.sinFiltro.join(' ni ')}.` : null,
    ].filter(Boolean).join('  ·  ') || null)
  }
  // Sin resultados: qué cambiar para que sí haya, contado en el inventario.
  const sinResultados = propiedadesFiltradas.length === 0 && propiedades.length > 0 && !frase && (!!busqueda.trim() || filtrosActivos > 0)
  const sugerencias = useMemo<Sugerencia[]>(() => {
    if (!sinResultados || parsearPrecioBusqueda(busqueda) || /^\s*(?:vr\W*)?\d+\s*$/i.test(busqueda)) return []
    const DIA = 86400000, ahora = Date.now()
    const otros: { clave: string; texto: string; pasa: (p: Propiedad) => boolean }[] = []
    if (filtroNueva != null) otros.push({ clave: 'nueva', texto: 'No solo las nuevas', pasa: p => new Date(p.created_at).getTime() > ahora - filtroNueva * DIA })
    if (filtroExclusiva) otros.push({ clave: 'exclusiva', texto: 'No solo las exclusivas', pasa: p => esExclusiva(p) })
    if (filtroDestacada) otros.push({ clave: 'destacada', texto: 'No solo las destacadas', pasa: p => _estaDestacada(p) })
    if (filtroPublicadas) otros.push({ clave: 'publicadas', texto: filtroPublicadas === 'sin_publicar' ? 'También las que ya publicaste' : 'También las que no has publicado', pasa: p => ((publicaciones[p.id] ?? 0) > 0) === (filtroPublicadas === 'publicadas') })
    if (filtroEstado !== 'todas') otros.push({ clave: 'estado', texto: filtroEstado === 'queretaro' ? 'Ver en otros estados' : 'Ver en Querétaro', pasa: p => infoEstadoPropiedad({ estado_mx: p.estado_mx, direccion: p.direccion, titulo: p.titulo }).esQueretaro === (filtroEstado === 'queretaro') })
    // Los que no se sabe aflojar aquí se respetan: recortan el inventario.
    const base = propiedades.filter(p => !esCerrada(p.estado)
      && !(filtroMias && queryData?.inmobiliariaId && (p as any).inmobiliaria_id !== queryData.inmobiliariaId)
      && !(puedeVerDirectas && filtroDirecta && p.directa !== true))
    if (filtroFechaPreset || fechaDesdeCustom || fechaHastaCustom) return []
    return sugerirBusqueda(base as any[], filtrosActuales(busqueda), {
      esLugar: q => lugares.has(q), porNombre: coincidePorNombre as any,
      porDescripcion: (p: any, q) => !!idsPorDescripcion.get(q)?.has(p.id), otros: otros as any,
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sinResultados, filtrosSnapshot, filtroAmueblada, filtroPublicadas, filtroEstado, filtroMias, filtroDirecta, filtroFechaPreset, fechaDesdeCustom, fechaHastaCustom, propiedades, idsPorDescripcion, lugares, publicaciones])
  function aplicarSugerencia(x: Sugerencia) {
    if (x.cambio) aplicarFiltros({ ...filtrosActuales(busqueda), ...x.cambio })
    if (x.quitar === 'nueva') setFiltroNueva(null)
    if (x.quitar === 'exclusiva') setFiltroExclusiva(false)
    if (x.quitar === 'destacada') setFiltroDestacada(false)
    if (x.quitar === 'publicadas') setFiltroPublicadas(null)
    if (x.quitar === 'estado') setFiltroEstado('todas')
    setAvisoVoz(`Cambiado: ${x.texto}`); setVozSumada(false); setVozLista(true)
  }
  const encontradas = propiedadesFiltradas.filter(p => !esCerrada(p.estado)).length

  async function quitarReciente(id: string) {
    setRecientes(await borrarBusqueda(id))
  }

  // Callbacks estables: evitan que PropiedadCard (memo) se re-renderice al
  // teclear/filtrar. Los refs apuntan siempre a la última versión de la lógica.
  const publicarRef = useRef(publicarPropiedad); publicarRef.current = publicarPropiedad
  const [menuFicha, setMenuFicha] = useState<string | null>(null)
  const compartirRef = useRef(compartirLink); compartirRef.current = compartirLink
  const onOpenCard = useCallback((id: string) => router.push(`/(prospectador)/detalle-propiedad?id=${id}`), [])
  const onShareCard = useCallback((codigo: string) => compartirRef.current(codigo), [])
  const onPublishCard = useCallback((id: string) => publicarRef.current(id), [])
  const onZoomCard = useCallback((url: string | null) => setImagenModal(url), [])

  // Prende o apaga el aviso de "ya se liberó esta propiedad".
  //
  // La lista se actualiza ANTES de que conteste el servidor: el toque viene
  // de un cuadro de diálogo que ya se cerró, así que sin esto la tarjeta se
  // queda igual un segundo y parece que no se guardó.
  const avisarmeRef = useRef<(id: string, prender: boolean) => void>(() => {})
  avisarmeRef.current = async (id: string, prender: boolean) => {
    const uid = queryData?.userId
    if (!uid) return
    const clave = ['avisos-propiedad-libre', uid]
    const antes = queryClient.getQueryData<Set<string>>(clave) ?? new Set<string>()
    const despues = new Set(antes)
    if (prender) despues.add(id); else despues.delete(id)
    queryClient.setQueryData(clave, despues)

    const { error } = prender
      ? await supabase.from('propiedad_aviso_libre')
          .upsert({ propiedad_id: id, user_id: uid }, { onConflict: 'propiedad_id,user_id' })
      : await supabase.from('propiedad_aviso_libre')
          .delete().eq('propiedad_id', id).eq('user_id', uid)

    if (error) {
      // Se deshace lo pintado: mentir diciendo que el aviso quedó puesto es
      // peor que no ofrecerlo, porque la propiedad se libera y nadie se
      // enteró.
      queryClient.setQueryData(clave, antes)
      const msg = 'No se pudo guardar el aviso. Revisa tu conexión y vuelve a intentarlo.'
      if (Platform.OS === 'web') window.alert(msg)
      else Alert.alert('El aviso no quedó', msg, [{ text: 'Entendido' }])
      return
    }
    if (prender && Platform.OS !== 'web') {
      Alert.alert('🔔 Listo', 'Te aviso en cuanto esta propiedad salga de pausa.', [{ text: 'Va' }])
    }
  }
  const onAvisarmeCard = useCallback(
    (id: string, prender: boolean) => avisarmeRef.current(id, prender), [])

  const renderCard = (item: Propiedad, width?: number) => (
    <PropiedadCard
      key={item.id}
      item={item}
      width={width}
      veces={publicaciones[item.id] ?? 0}
      isToggling={toggling.has(item.id)}
      destacada={!!_estaDestacada(item)}
      esAdmin={esAdmin}
      esAliadoCard={esAliado(queryData?.rol)}
      puedeVerBadgeDirecta={puedeVerBadgeDirecta}
      primaryColor={primaryColor}
      acento={acento}
      cardBg={c.card}
      cardBorder={c.border}
      isOnline={isOnline}
      imgOpts={imgOpts}
      empresaMatriz={item.nombre_constructora ? (empresaMatrizMap.get(item.nombre_constructora) ?? null) : null}
      totalPublicadores={item.total_publicadores}
      isNuevaParaTi={!esAdmin && !viewsData?.get(item.id)}
      isUnlocked={esAdmin || desbloqueadas.has(item.id) || (publicaciones[item.id] ?? 0) > 0}
      saturada={saturadasMap?.[item.id] ?? null}
      miLibreDesde={bloqueosMios[item.id] ?? null}
      avisoLibre={avisosLibre?.has(item.id) ?? false}
      onAvisarme={onAvisarmeCard}
      onOpen={onOpenCard}
      onShare={onShareCard}
      onPublish={onPublishCard}
      onZoom={onZoomCard}
    />
  )

  const nombreCorto = queryData?.nombreUsuario?.split(' ')[0] ?? null
  const { width: screenWidth, height: windowHeight } = useWindowDimensions()
  const isWeb = Platform.OS === 'web'
  const FiltrosPanelWrapper: any = isWeb ? View : ScrollView
  // En web las columnas dependen del ancho: en un celular (Safari / acceso
  // en la pantalla de inicio) 4 columnas dejaban tarjetas de ~70 px.
  const numCols = !isWeb ? 1 : screenWidth < 640 ? 1 : screenWidth < 960 ? 2 : screenWidth < 1280 ? 3 : 4
  const CARD_GAP = 16
  const contentWidth = screenWidth - 64
  // Una columna: ancho completo menos el padding de 16 px de cada lado.
  const cardWidth = !isWeb ? undefined : numCols === 1 ? screenWidth - 32 : (contentWidth - CARD_GAP * (numCols - 1)) / numCols

  const filtrosHeader = (
    <View>
      {/* Publicar — para una cuenta aliada es LA acción de esta pantalla
          (su catálogo empieza vacío), así que va arriba de los demás filtros
          y de mayor tamaño, no escondida de chiquita ni como un FAB discreto. */}
      {esAliado(queryData?.rol) && (
        <TouchableOpacity
          style={styles.publicarBar}
          onPress={() => router.push('/(prospectador)/nueva-propiedad-aliado' as any)}
          activeOpacity={0.88}
        >
          <Ionicons name="add-circle" size={22} color="#fff" />
          <Text style={styles.publicarBarTxt}>Publicar propiedad</Text>
        </TouchableOpacity>
      )}
      <View style={[styles.quickFiltersRow, { backgroundColor: darkMode ? '#0f1e2d' : '#eef2f4' }]}>
        {([
          { key: 'venta',      label: 'Venta',      icon: 'home'      as const, activo: filtroOperacion === 'venta', onPress: () => setFiltroOperacion(filtroOperacion === 'venta' ? null : 'venta') },
          { key: 'renta',      label: 'Renta',      icon: 'key'       as const, activo: filtroOperacion === 'renta', onPress: () => setFiltroOperacion(filtroOperacion === 'renta' ? null : 'renta') },
          { key: 'nuevas', label: filtroNueva != null ? `Nuevas · ${filtroNueva}d` : 'Nuevas', icon: 'sparkles' as const, activo: filtroNueva != null, onPress: () => setFiltroNueva(v => v == null ? 3 : v === 3 ? 7 : v === 7 ? 15 : v === 15 ? 30 : null) },
          // Exclusivas/Destacadas son funciones de gestión interna (cobro,
          // convenios con constructoras) que una cuenta aliada no maneja.
          ...(esAliado(queryData?.rol) ? [] : [
            { key: 'exclusivas', label: 'Exclusivas', icon: 'star'      as const, activo: filtroExclusiva,             onPress: () => setFiltroExclusiva(v => !v) },
            { key: 'destacadas', label: 'Destacadas', icon: 'megaphone-outline' as const, activo: filtroDestacada,    onPress: () => setFiltroDestacada(v => !v) },
          ]),
          // Acceso rápido a "Sin publicar" (antes solo estaba escondido en el
          // panel de filtros avanzados, bajo "Mis propiedades"). No aplica a
          // un aliado: ese conteo es de publicar en NUESTRAS redes.
          ...(esAliado(queryData?.rol) ? [] : [
            { key: 'sin_publicar', label: 'Sin publicar', icon: 'cloud-upload-outline' as const, activo: filtroPublicadas === 'sin_publicar', onPress: () => setFiltroPublicadas(filtroPublicadas === 'sin_publicar' ? null : 'sin_publicar') },
          ]),
          // El apartado propio de una inmobiliaria aliada. Va PRIMERO entre
          // los suyos porque es lo que vienen a ver.
          ...(esAliado(queryData?.rol) && queryData?.inmobiliariaId ? [
            { key: 'mias', label: 'Nuestras', icon: 'business-outline' as const, activo: filtroMias, onPress: () => setFiltroMias(v => !v) },
          ] : []),
          ...(puedeVerDirectas ? [
            { key: 'directas', label: 'Directas', icon: 'person-outline' as const, activo: filtroDirecta, onPress: () => setFiltroDirecta(v => !v) },
          ] : []),
        ]).map(btn => (
          <TouchableOpacity
            key={btn.key}
            style={[
              styles.quickFilterBtn,
              { borderColor: acento, backgroundColor: btn.activo ? primaryColor : (darkMode ? 'rgba(255,255,255,0.07)' : '#fff') },
            ]}
            onPress={btn.onPress}
          >
            <Ionicons name={btn.icon} size={14} color={btn.activo ? '#fff' : acento} />
            <Text
              style={[styles.quickFilterText, { color: btn.activo ? '#fff' : acento }]}
              numberOfLines={1}
              maxFontSizeMultiplier={1.2}
            >
              {btn.label}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {/* Selector de estado: por defecto Querétaro (mercado principal) para que no
          se cuelen foráneas por accidente. Un toque para ver las de otros estados. */}
      <View style={styles.estadoSeg}>
        {([
          ['queretaro', '📍 Querétaro'],
          ['otros',     '✈️ Otros estados'],
          ['todas',     'Todas'],
        ] as const).map(([val, lbl]) => {
          const on = filtroEstado === val
          return (
            <TouchableOpacity
              key={val}
              style={[styles.estadoSegBtn, on && (val === 'otros' ? styles.estadoSegOtros : styles.estadoSegOn)]}
              onPress={() => cambiarFiltroEstado(val)}
              activeOpacity={0.8}
            >
              <Text style={[styles.estadoSegTxt, { color: c.textSub }, on && { color: val === 'otros' ? '#8a5a00' : '#fff' }]} numberOfLines={1} maxFontSizeMultiplier={1.2}>{lbl}</Text>
            </TouchableOpacity>
          )
        })}
      </View>

      <View style={styles.controlsRow}>
        <TouchableOpacity style={styles.filtrosToggle} onPress={() => setMostrarFiltros((v) => !v)}>
          <Text style={[styles.filtrosToggleText, { color: acento }]} numberOfLines={1} maxFontSizeMultiplier={1.2}>
            {filtrosActivos > 0 ? `Filtros (${filtrosActivos})` : 'Filtros'} {mostrarFiltros ? '▲' : '▼'}
          </Text>
        </TouchableOpacity>
        {/* Ayuda: antes era un botón flotante y se encimaba con el de Valeria. */}
        <TouchableOpacity
          style={[styles.helpBtn, { borderColor: acento }]}
          onPress={() => setShowHelp(true)}
          activeOpacity={0.85}
          accessibilityLabel="Ayuda"
          hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
        >
          <Ionicons name="help" size={15} color={acento} />
        </TouchableOpacity>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 4 }} style={{ flexShrink: 1 }}>
          <TouchableOpacity
            style={[styles.constructorasBtn, { borderColor: acento }]}
            onPress={() => router.push('/(prospectador)/constructoras?scope=queretaro')}
            activeOpacity={0.85}
          >
            <Text style={styles.constructorasIcon}>🏗️</Text>
            <Text style={[styles.constructorasTxt, { color: acento }]} numberOfLines={1} maxFontSizeMultiplier={1.2}>Constructoras QRO</Text>
          </TouchableOpacity>
          {!esAliado(queryData?.rol) && (
            <TouchableOpacity
              style={[styles.constructorasBtn, { borderColor: '#0f4c81' }]}
              onPress={() => router.push('/(prospectador)/constructoras?scope=nacional')}
              activeOpacity={0.85}
            >
              <Text style={styles.constructorasIcon}>🌎</Text>
              <Text style={[styles.constructorasTxt, { color: '#0f4c81' }]} numberOfLines={1} maxFontSizeMultiplier={1.2}>Nacionales</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity
            style={[styles.zonasToggle, { borderColor: acento }, vistaZonas && { backgroundColor: primaryColor }]}
            onPress={() => setVistaZonas(v => !v)}
          >
            <Ionicons name="map-outline" size={14} color={vistaZonas ? '#fff' : acento} />
            <Text style={[styles.zonasToggleText, { color: vistaZonas ? '#fff' : acento }]} numberOfLines={1} maxFontSizeMultiplier={1.2}>
              Mapa
            </Text>
          </TouchableOpacity>
          {esAsesorOMas && (
            <TouchableOpacity
              style={[styles.zonasToggle, { borderColor: '#22a35e' }]}
              onPress={() => router.push('/(prospectador)/mapa')}
              activeOpacity={0.85}
            >
              <Ionicons name="location-outline" size={14} color="#22a35e" />
              <Text style={[styles.zonasToggleText, { color: '#22a35e' }]} numberOfLines={1} maxFontSizeMultiplier={1.2}>Mapa lonas</Text>
            </TouchableOpacity>
          )}
          {!esAliado(queryData?.rol) && (
            <TouchableOpacity
              style={[styles.zonasToggle, { borderColor: '#C2185B' }]}
              onPress={() => router.push('/(prospectador)/videos-marketing')}
              activeOpacity={0.85}
            >
              <Ionicons name="videocam-outline" size={14} color="#C2185B" />
              <Text style={[styles.zonasToggleText, { color: '#C2185B' }]} numberOfLines={1} maxFontSizeMultiplier={1.2}>Videos</Text>
            </TouchableOpacity>
          )}
          {!esAliado(queryData?.rol) && (
            <TouchableOpacity
              style={[styles.zonasToggle, { borderColor: '#7b5ea7', paddingHorizontal: 9 }]}
              onPress={() => router.push('/(prospectador)/historial-publicaciones')}
              activeOpacity={0.85}
            >
              <Ionicons name="time-outline" size={16} color="#7b5ea7" />
            </TouchableOpacity>
          )}
          <TouchableOpacity
            style={[styles.zonasToggle, { borderColor: '#1976D2' }]}
            onPress={() => router.push('/(prospectador)/zonas')}
            activeOpacity={0.85}
          >
            <Ionicons name="locate-outline" size={14} color="#1976D2" />
            <Text style={[styles.zonasToggleText, { color: '#1976D2' }]} numberOfLines={1} maxFontSizeMultiplier={1.2}>Zonas</Text>
          </TouchableOpacity>
          {retrosPend > 0 && (
            <TouchableOpacity
              style={[styles.zonasToggle, { borderColor: '#1a6470', backgroundColor: '#1a6470' }]}
              onPress={() => router.push('/(prospectador)/mis-retros')}
              activeOpacity={0.85}
            >
              <Ionicons name="chatbox-ellipses-outline" size={14} color="#fff" />
              <Text style={[styles.zonasToggleText, { color: '#fff' }]} numberOfLines={1} maxFontSizeMultiplier={1.2}>Mis retros ({retrosPend})</Text>
            </TouchableOpacity>
          )}
        </ScrollView>
      </View>
      {mostrarFiltros && (
        <FiltrosPanelWrapper
          style={isWeb ? styles.filtrosPanel : [styles.filtrosPanel, { maxHeight: windowHeight * 0.55 }]}
          {...(isWeb ? {} : { nestedScrollEnabled: true, showsVerticalScrollIndicator: true })}
        >
          <Text style={styles.filtroLabel}>Tipo</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow}>
            <FiltroChip label="Todos" active={filtroTipo === null} onPress={() => setFiltroTipo(null)} color={primaryColor} />
            <FiltroChip label="Casa" active={filtroTipo === 'casa'} onPress={() => setFiltroTipo(filtroTipo === 'casa' ? null : 'casa')} color={primaryColor} />
            <FiltroChip label="Departamento" active={filtroTipo === 'departamento'} onPress={() => setFiltroTipo(filtroTipo === 'departamento' ? null : 'departamento')} color={primaryColor} />
            <FiltroChip label="Local" active={filtroTipo === 'local'} onPress={() => setFiltroTipo(filtroTipo === 'local' ? null : 'local')} color={primaryColor} />
            <FiltroChip label="Terreno" active={filtroTipo === 'terreno'} onPress={() => setFiltroTipo(filtroTipo === 'terreno' ? null : 'terreno')} color={primaryColor} />
          </ScrollView>
          <Text style={styles.filtroLabel}>Recámaras (mínimo)</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow}>
            <FiltroChip label="Todas" active={filtroRecamaras === null} onPress={() => setFiltroRecamaras(null)} color={primaryColor} />
            {[1, 2, 3, 4].map(n => (
              <FiltroChip key={n} label={`${n}+`} active={filtroRecamaras === n} onPress={() => setFiltroRecamaras(filtroRecamaras === n ? null : n)} color={primaryColor} />
            ))}
          </ScrollView>
          <Text style={styles.filtroLabel}>Baños (mínimo)</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow}>
            <FiltroChip label="Todos" active={medidas.banos === null} onPress={() => setMedidas(m => ({ ...m, banos: null }))} color={primaryColor} />
            {[...new Set([1, 2, 3, 4, medidas.banos ?? 1])].sort((a, b) => a - b).map(n => (
              <FiltroChip key={n} label={`${n}+`} active={medidas.banos === n} onPress={() => setMedidas(m => ({ ...m, banos: m.banos === n ? null : n }))} color={primaryColor} />
            ))}
          </ScrollView>
          <Text style={styles.filtroLabel}>Estacionamientos (mínimo)</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow}>
            <FiltroChip label="Todos" active={medidas.estac === null} onPress={() => setMedidas(m => ({ ...m, estac: null }))} color={primaryColor} />
            {[...new Set([1, 2, 3, 4, medidas.estac ?? 1])].sort((a, b) => a - b).map(n => (
              <FiltroChip key={n} label={`${n}+`} active={medidas.estac === n} onPress={() => setMedidas(m => ({ ...m, estac: m.estac === n ? null : n }))} color={primaryColor} />
            ))}
          </ScrollView>
          <Text style={styles.filtroLabel}>Metros</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow}>
            <FiltroChip label="Todos" active={!hayMetros} onPress={() => setMedidas(m => ({ ...SIN_MEDIDAS, banos: m.banos, estac: m.estac }))} color={primaryColor} />
            {/* Lo que se pidió con la voz y no es uno de los botones. */}
            {hayMetros && !(medidas.m2Max == null && medidas.terrenoMin == null && medidas.terrenoMax == null && [100, 150, 200, 300].includes(medidas.m2Min ?? 0)) && (
              <FiltroChip label={etiquetaBusqueda({ ...medidas, banos: null, estac: null })} active onPress={() => setMedidas(m => ({ ...SIN_MEDIDAS, banos: m.banos, estac: m.estac }))} color={primaryColor} />
            )}
            {[100, 150, 200, 300].map(n => {
              const activo = medidas.m2Min === n && medidas.m2Max == null
              return <FiltroChip key={n} label={`${n}+ m²`} active={activo} onPress={() => setMedidas(m => ({ ...SIN_MEDIDAS, banos: m.banos, estac: m.estac, m2Min: activo ? null : n }))} color={primaryColor} />
            })}
          </ScrollView>
          <Text style={styles.filtroLabel}>Zona</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow}>
            <FiltroChip label="Todas" active={filtroZonas.length === 0} onPress={() => setFiltroZonas([])} color={primaryColor} />
            {conteoZonas.map(([z, n]) => (
              <FiltroChip key={z} label={`${z} (${n})`} active={filtroZonas.includes(z)}
                onPress={() => setFiltroZonas(prev => prev.includes(z) ? prev.filter(x => x !== z) : [...prev, z])} color={primaryColor} />
            ))}
          </ScrollView>
          <Text style={styles.filtroLabel}>Desarrollos</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow}>
            <FiltroChip label="Todas" active={filtroDesarrollo === null} onPress={() => setFiltroDesarrollo(null)} color={primaryColor} />
            <FiltroChip label="🏗️ Solo desarrollos" active={filtroDesarrollo === 'solo'} onPress={() => setFiltroDesarrollo(filtroDesarrollo === 'solo' ? null : 'solo')} color={primaryColor} />
            <FiltroChip label="Sin desarrollos" active={filtroDesarrollo === 'sin'} onPress={() => setFiltroDesarrollo(filtroDesarrollo === 'sin' ? null : 'sin')} color={primaryColor} />
          </ScrollView>
          {filtroDesarrollo && filtroDesarrollo !== 'sin' && listaDesarrollos.length > 0 && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow}>
              {listaDesarrollos.map(([d, n]) => (
                <FiltroChip key={d} label={`${d} (${n})`} active={filtroDesarrollo === d}
                  onPress={() => setFiltroDesarrollo(filtroDesarrollo === d ? 'solo' : d)} color={primaryColor} />
              ))}
            </ScrollView>
          )}
          <Text style={styles.filtroLabel}>Amueblada (solo renta)</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow}>
            <FiltroChip label="Todas" active={filtroAmueblada === null} onPress={() => setFiltroAmueblada(null)} color={primaryColor} />
            <FiltroChip
              label="🛋️ Amueblada"
              active={filtroAmueblada === true}
              onPress={() => {
                const nuevo = filtroAmueblada === true ? null : true
                setFiltroAmueblada(nuevo)
                if (nuevo != null) setFiltroOperacion('renta')
              }}
              color={primaryColor}
            />
            <FiltroChip
              label="Sin amueblar"
              active={filtroAmueblada === false}
              onPress={() => {
                const nuevo = filtroAmueblada === false ? null : false
                setFiltroAmueblada(nuevo)
                if (nuevo != null) setFiltroOperacion('renta')
              }}
              color={primaryColor}
            />
          </ScrollView>
          <Text style={styles.filtroLabel}>Precio — ordenar</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow}>
            <FiltroChip label="Sin orden" active={ordenPrecio === null} onPress={() => setOrdenPrecio(null)} color={primaryColor} />
            <FiltroChip label="Menor precio" active={ordenPrecio === 'asc'} onPress={() => setOrdenPrecio(ordenPrecio === 'asc' ? null : 'asc')} color={primaryColor} />
            <FiltroChip label="Mayor precio" active={ordenPrecio === 'desc'} onPress={() => setOrdenPrecio(ordenPrecio === 'desc' ? null : 'desc')} color={primaryColor} />
          </ScrollView>
          <Text style={styles.filtroLabel}>Rango de precio (MXN)</Text>
          <View style={styles.precioRangoRow}>
            <View style={styles.precioRangoInput}>
              <Text style={styles.precioRangoLabel}>Mínimo</Text>
              <TextInput
                style={[styles.precioInput, { borderColor: acento + '44' }]}
                placeholder="Ej. 500,000"
                placeholderTextColor="#bbb"
                value={precioMin}
                onChangeText={(t) => setPrecioMin(formatearInputPrecio(t))}
                keyboardType="numeric"
                maxLength={12}
              />
            </View>
            <Text style={styles.precioRangoSep}>—</Text>
            <View style={styles.precioRangoInput}>
              <Text style={styles.precioRangoLabel}>Máximo</Text>
              <TextInput
                style={[styles.precioInput, { borderColor: acento + '44' }]}
                placeholder="Ej. 3,000,000"
                placeholderTextColor="#bbb"
                value={precioMax}
                onChangeText={(t) => setPrecioMax(formatearInputPrecio(t))}
                keyboardType="numeric"
                maxLength={12}
              />
            </View>
          </View>
          <Text style={styles.filtroLabel}>Mis propiedades</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow}>
            <FiltroChip label="Todas" active={filtroPublicadas === null} onPress={() => setFiltroPublicadas(null)} color={primaryColor} />
            <FiltroChip label="Publicadas" active={filtroPublicadas === 'publicadas'} onPress={() => setFiltroPublicadas(filtroPublicadas === 'publicadas' ? null : 'publicadas')} color={primaryColor} />
            <FiltroChip label="Sin publicar" active={filtroPublicadas === 'sin_publicar'} onPress={() => setFiltroPublicadas(filtroPublicadas === 'sin_publicar' ? null : 'sin_publicar')} color={primaryColor} />
          </ScrollView>
          <Text style={styles.filtroLabel}>Orden del listado</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow}>
            <FiltroChip label="Normal" active={filtroOrden === 'normal'} onPress={() => setFiltroOrden('normal')} color={primaryColor} />
            <FiltroChip label="🔥 Sin publicar" active={filtroOrden === 'menos_publicadas'} onPress={() => setFiltroOrden(filtroOrden === 'menos_publicadas' ? 'normal' : 'menos_publicadas')} color="#c0392b" />
            <FiltroChip label="📈 Más publicadas" active={filtroOrden === 'mas_publicadas'} onPress={() => setFiltroOrden(filtroOrden === 'mas_publicadas' ? 'normal' : 'mas_publicadas')} color={primaryColor} />
            <FiltroChip label="🎲 Mix inteligente" active={filtroOrden === 'mix'} onPress={() => setFiltroOrden(filtroOrden === 'mix' ? 'normal' : 'mix')} color="#1a6470" />
          </ScrollView>
          <Text style={styles.filtroLabel}>Fecha de publicación</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow}>
            <FiltroChip
              label="Todo"
              active={!filtroFechaPreset && !fechaDesdeCustom && !fechaHastaCustom}
              onPress={() => { setFiltroFechaPreset(null); setFechaDesdeCustom(''); setFechaHastaCustom('') }}
              color={primaryColor}
            />
            {([7, 30, 90, 180] as const).map(d => (
              <FiltroChip
                key={d}
                label={d === 7 ? 'Esta semana' : d === 30 ? 'Hace ~1 mes' : d === 90 ? 'Hace ~3 meses' : 'Hace ~6 meses'}
                active={filtroFechaPreset === d}
                onPress={() => { setFiltroFechaPreset(filtroFechaPreset === d ? null : d); setFechaDesdeCustom(''); setFechaHastaCustom('') }}
                color={primaryColor}
              />
            ))}
          </ScrollView>
          {isWeb && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 6 }}>
              <Text style={styles.precioRangoLabel}>Desde</Text>
              {createElement('input', {
                type: 'date',
                value: fechaDesdeCustom,
                onChange: (e: any) => { setFechaDesdeCustom(e.target.value); setFiltroFechaPreset(null) },
                style: { flex: 1, minWidth: 130, padding: '6px 10px', borderRadius: 8, border: '1px solid #ddd', fontSize: 13, color: '#333', fontFamily: 'inherit' }
              })}
              <Text style={styles.precioRangoSep}>—</Text>
              <Text style={styles.precioRangoLabel}>Hasta</Text>
              {createElement('input', {
                type: 'date',
                value: fechaHastaCustom,
                onChange: (e: any) => { setFechaHastaCustom(e.target.value); setFiltroFechaPreset(null) },
                style: { flex: 1, minWidth: 130, padding: '6px 10px', borderRadius: 8, border: '1px solid #ddd', fontSize: 13, color: '#333', fontFamily: 'inherit' }
              })}
            </View>
          )}
          <View style={styles.filtrosBtnRow}>
            {filtrosActivos > 0 && (
              <TouchableOpacity style={styles.limpiarBtn} onPress={limpiarFiltros}>
                <Text style={styles.limpiarText}>Limpiar</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity
              style={[styles.aplicarBtn, { backgroundColor: primaryColor }]}
              onPress={() => setMostrarFiltros(false)}
            >
              <Text style={styles.aplicarBtnText}>Aplicar filtros</Text>
            </TouchableOpacity>
          </View>
        </FiltrosPanelWrapper>
      )}
    </View>
  )

  // Mientras "Sin publicar" está activo y pubData todavía no llegó (p.ej.
  // justo al abrir la app: la lista de propiedades viene de caché en disco y
  // aparece al instante, pero las publicaciones del usuario SIEMPRE se piden
  // frescas por red — ver el comentario en el useQuery de pubData), NO hay
  // que mostrar la lista sin filtrar — eso era lo que hacía ver propiedades
  // ya publicadas bajo "Sin publicar" justo al abrir la app o con red lenta.
  const esperandoPub = filtroPublicadas === 'sin_publicar' && pubData == null

  return (
    <View style={{ flex: 1, backgroundColor: primaryColor }}>
      <OfflineBanner />
      <MenuCopiarFicha codigo={menuFicha} onClose={() => setMenuFicha(null)} darkMode={darkMode} />
      {!isWeb && <StatusBar backgroundColor={primaryColor} barStyle="light-content" />}
      <View style={[styles.container, { backgroundColor: c.bg }]}>

        {/* Header unificado con búsqueda */}
        <AccentBackground acentoId={acentoId} figura={figuraAcento} style={[styles.header, { paddingTop: isWeb ? 10 : statusBarHeight + 8, paddingBottom: 12 }]}>
          <View style={isWeb ? styles.webHeaderInner : { flex: 1 }}>
            {/* Logo + saludo en la misma fila */}
            <View style={[styles.headerTopRow, { marginBottom: 8 }]}>
              {/* LA MARCA DE QUIEN MIRA.
                  Para el equipo, la nuestra. Para una cuenta de inmobiliaria
                  aliada, la SUYA — y si no han subido logo, ninguna: se pidió
                  que no se sientan dentro de otra empresa, y colarles el
                  nuestro es justo eso. */}
              {esAliado(queryData?.rol)
                ? (marcaAliado?.logo_url
                    ? <Image source={{ uri: marcaAliado.logo_url }} style={styles.headerLogo} resizeMode="contain" />
                    : null)
                : <Image source={LOGO} style={styles.headerLogo} resizeMode="contain" />}
              <View style={{ flex: 1, marginLeft: 14, justifyContent: 'flex-end' }}>
                <Text style={styles.headerSaludo} numberOfLines={1} maxFontSizeMultiplier={1.3}>
                  {nombreCorto ? `Hola, ${nombreCorto} 👋` : 'Bienvenido 👋'}
                </Text>
                <Text style={styles.headerSubtitulo} numberOfLines={1} maxFontSizeMultiplier={1.3}>
                  {esAliado(queryData?.rol) && marcaAliado?.nombre
                    ? marcaAliado.nombre
                    : (propiedades.length > 0 ? `${propiedades.length} propiedades disponibles` : 'Cargando...')}
                </Text>
              </View>
              {/* Racha siempre a la vista (y celebración al llegar a un hito) */}
              {/* 'Mi día' y la racha son cosas nuestras (gamificación): a una
                  cuenta aliada no se le pintan. */}
              {esAliado(queryData?.rol) ? null : (
                <>
                  <TouchableOpacity
                    style={styles.miDiaBtn}
                    onPress={() => router.push('/(prospectador)/mi-dia')}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.miDiaBtnTxt}>☀️ Mi día</Text>
                  </TouchableOpacity>
                  <RachaHeader />
                </>
              )}
            </View>
            <View style={[styles.searchWrapper, { backgroundColor: darkMode ? 'rgba(255,255,255,0.18)' : 'rgba(255,255,255,0.95)' }]}>
              <Text style={styles.searchIcon}>🔍</Text>
              <TextInput
                ref={buscadorRef}
                returnKeyType="search"
                onSubmitEditing={() => { if (frase) aplicarFrase(busqueda, false) }}
                style={[styles.searchInput, { color: darkMode ? '#fff' : '#1a1a2e' }]}
                placeholder="Buscar o precio (ej. 2,5)"
                placeholderTextColor={darkMode ? 'rgba(255,255,255,0.6)' : '#666'}
                value={busqueda}
                onChangeText={t => { setBusqueda(t); setAvisoVoz(null); setVozLista(false) }}
                autoCapitalize="none"
                autoCorrect={false}
                clearButtonMode="while-editing"
                numberOfLines={1}
                maxFontSizeMultiplier={1.2}
              />
              <BotonVoz
                color={darkMode ? '#fff' : '#1a6470'}
                onTexto={t => aplicarFrase(t, true)}
                onAviso={a => { setVozSumada(false); setVozLista(false); setAvisoVoz(a) }}
                onSinGrabadora={() => {
                  buscadorRef.current?.focus()
                  setAvisoVoz('Toca el micrófono de tu teclado y di, por ejemplo: "casa en Zibatá, 3 recámaras, hasta 3 millones".')
                }}
              />
            </View>
            {frase ? (
              <TouchableOpacity style={[styles.recienteChip, { alignSelf: 'flex-start', marginTop: 8, maxWidth: '100%' }]} onPress={() => aplicarFrase(busqueda, false)} activeOpacity={0.8} accessibilityRole="button">
                <Text style={[styles.recienteChipTxt, { flexShrink: 1 }]} numberOfLines={1}>✨ Buscar: {frase}</Text>
              </TouchableOpacity>
            ) : null}
            {avisoVoz ? <Text style={styles.avisoVoz} accessibilityLiveRegion="polite">
              {vozLista ? <Text style={{ fontWeight: '800' }}>{encontradas === 0 ? 'No encontré ninguna' : encontradas === 1 ? '1 encontrada' : `${encontradas.toLocaleString('en-US')} encontradas`}{'  ·  '}</Text> : null}
              {avisoVoz}
            </Text> : null}
            {avisoVoz && vozSumada ? (
              <TouchableOpacity style={[styles.recienteChip, { alignSelf: 'flex-start', marginTop: 7 }]} onPress={empezarDeNuevo} activeOpacity={0.8} accessibilityRole="button">
                <Text style={styles.recienteChipTxt}>↺ Empezar de nuevo</Text>
              </TouchableOpacity>
            ) : null}
            {menciones > 0 && !frase ? (
              <TouchableOpacity onPress={() => setVerMenciones(v => !v)} activeOpacity={0.7} accessibilityRole="button" hitSlop={6}>
                <Text style={styles.avisoVoz}>
                  {verMenciones
                    ? 'Incluye las que solo mencionan la zona en su descripción. '
                    : `${menciones} más solo ${menciones === 1 ? 'menciona' : 'mencionan'} la zona en su descripción. `}
                  <Text style={{ fontWeight: '700', textDecorationLine: 'underline' }}>{verMenciones ? 'Quitarlas' : 'Ver también'}</Text>
                </Text>
              </TouchableOpacity>
            ) : null}

            {/* Búsquedas recientes (historial): toca para retomar */}
            {recientes.length > 0 && (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 8 }} contentContainerStyle={{ gap: 8, alignItems: 'center', paddingRight: 8 }}>
                <View style={styles.recienteHint}>
                  <Ionicons name="time-outline" size={13} color="#fff" />
                  <Text style={styles.recienteHintTxt}>Recientes</Text>
                </View>
                {recientes.map(b => (
                  <View key={b.id} style={styles.recienteChip}>
                    <TouchableOpacity onPress={() => aplicarBusqueda(b)} activeOpacity={0.8} style={{ maxWidth: 200 }}>
                      <Text style={styles.recienteChipTxt} numberOfLines={1}>{etiquetaBusqueda(b)}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity onPress={() => quitarReciente(b.id)} hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}>
                      <Ionicons name="close" size={13} color="rgba(255,255,255,0.85)" />
                    </TouchableOpacity>
                  </View>
                ))}
              </ScrollView>
            )}
          </View>
        </AccentBackground>

        {/* Contenido centrado en web */}
        <View style={isWeb ? styles.webBody : { flex: 1 }}>

        {/* Filtros visibles encima del estado de carga / mapa; en la lista y en
            el estado vacío van DENTRO de un scroll para poder bajar y ajustarlos */}
        {(isLoading || esperandoPub || vistaZonas) && filtrosHeader}

        {isLoading || esperandoPub ? (
          <SkeletonListaPropiedades n={4} />
        ) : propiedadesFiltradas.length === 0 ? (
          // Antes esto era un View sin scroll: al dejar 0 resultados (ej. "sin
          // publicar" o una fecha) no se podía bajar para volver a tocar/quitar
          // los filtros. Ahora va en un ScrollView.
          <ScrollView contentContainerStyle={{ paddingBottom: 120 }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            {filtrosHeader}
            <View style={[styles.emptyContainer, { flex: 0 }, sugerencias.length > 0 && { marginTop: 4, paddingHorizontal: 16 }]}>
              {sugerencias.length ? null : <Text style={styles.emptyIcon}>🔍</Text>}
              <Text style={styles.emptyTitle}>
                {busqueda.trim() || filtrosActivos > 0
                  ? (sugerencias.length ? 'No hay con todo eso' : 'Sin opciones disponibles')
                  : 'Sin propiedades por el momento'}
              </Text>
              <Text style={styles.emptyText}>
                {busqueda.trim() || filtrosActivos > 0
                  ? (sugerencias.length ? 'Con uno de estos cambios sí hay:' : 'En este momento no hay opciones que coincidan con tus filtros de búsqueda. Intenta con otros criterios.')
                  : 'No hay propiedades disponibles en este momento.'}
              </Text>
              {sugerencias.map(x => (
                <TouchableOpacity key={x.texto} style={[styles.sugerencia, { borderColor: acento }]} onPress={() => aplicarSugerencia(x)} activeOpacity={0.8} accessibilityRole="button">
                  <Text style={[styles.sugerenciaTxt, { color: acento }]}>{x.texto}</Text>
                  <Text style={[styles.sugerenciaN, { color: acento }]}>{x.n} {x.n === 1 ? 'opción' : 'opciones'}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </ScrollView>
        ) : vistaZonas ? (
          <View style={{ flex: 1 }}>
            <MiniMapa
              zonas={zonasParaMapa}
              onZonaPress={handleZonaMapPress}
              propiedadesConCoords={propiedades.filter(p => p.lat && p.lng).map(p => ({
                id: p.id,
                lat: p.lat!,
                lng: p.lng!,
                direccion: p.direccion,
                zona: p.zona,
                titulo: p.titulo,
                precio: p.precio,
                tipo: p.tipo,
              }))}
              onPropiedadPress={(id: string) => router.push(`/(prospectador)/detalle-propiedad?id=${id}` as any)}
            />
          </View>
        ) : isWeb ? (
          <ScrollView
            contentContainerStyle={styles.webGridScroll}
            scrollEventThrottle={200}
            onScroll={({ nativeEvent }) => {
              const { layoutMeasurement, contentOffset, contentSize } = nativeEvent
              // Cargar el siguiente bloque al acercarse al final (umbral 600px)
              if (layoutMeasurement.height + contentOffset.y >= contentSize.height - 600) {
                setVisibleCount(v => v < propiedadesFiltradas.length ? v + PAGE_WEB : v)
              }
            }}
          >
            {filtrosHeader}
            <View style={styles.webGrid}>
              {propiedadesFiltradas.slice(0, visibleCount).map(item => renderCard(item, cardWidth))}
            </View>
            {visibleCount < propiedadesFiltradas.length && (
              <View style={{ paddingVertical: 24, alignItems: 'center' }}>
                <ActivityIndicator size="small" color={acento} />
                <Text style={{ color: c.textMute, fontSize: 12, marginTop: 6 }}>
                  Mostrando {visibleCount} de {propiedadesFiltradas.length}
                </Text>
              </View>
            )}
          </ScrollView>
        ) : (
          <FlatList
            ref={flatListRef}
            data={propiedadesFiltradas}
            keyExtractor={(item) => item.id}
            contentContainerStyle={{ paddingBottom: 120, paddingHorizontal: 16 }}
            renderItem={({ item }) => renderCard(item)}
            extraData={[publicaciones]}
            removeClippedSubviews
            initialNumToRender={tarjetasIniciales(ahorroActivo)}
            maxToRenderPerBatch={tarjetasPorTanda(ahorroActivo)}
            windowSize={ahorroActivo ? 5 : 11}
            ListHeaderComponent={filtrosHeader}
            onScroll={({ nativeEvent }) => { _scrollOffset = nativeEvent.contentOffset.y }}
            scrollEventThrottle={100}
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={onPull}
                tintColor={acento}
                colors={[acento]}
              />
            }
          />
        )}

        </View>{/* fin webBody */}
      </View>

      {/* Modal imagen completa */}
      <Modal visible={imagenModal != null} transparent animationType="fade" onRequestClose={() => setImagenModal(null)}>
        <TouchableOpacity style={styles.imgModalOverlay} onPress={() => setImagenModal(null)} activeOpacity={1}>
          {imagenModal && (
            <ThumbImage url={imagenModal} opts={{ width: 1200, quality: 85 }} style={styles.imgModalImg} resizeMode="contain" />
          )}
          <View style={styles.imgModalCerrar}>
            <Text style={styles.imgModalCerrarText}>✕</Text>
          </View>
        </TouchableOpacity>
      </Modal>

      {/* Modal de ayuda */}
      <Modal visible={showHelp} transparent animationType="fade" onRequestClose={() => setShowHelp(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>¿Necesitas ayuda?</Text>
            <Text style={styles.modalSubtitle}>Escribe tu problema y lo enviaremos por WhatsApp al soporte.</Text>
            <TextInput
              style={styles.modalInput}
              placeholder="Describe tu problema o consulta..."
              placeholderTextColor="#aaa"
              value={mensajeAyuda}
              onChangeText={setMensajeAyuda}
              multiline
              numberOfLines={4}
              textAlignVertical="top"
              maxLength={500}
              autoFocus
            />
            <View style={styles.modalButtons}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => { setShowHelp(false); setMensajeAyuda('') }}
              >
                <Text style={styles.modalCancelText}>Cancelar</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalSendBtn, !mensajeAyuda.trim() && { opacity: 0.45 }]}
                onPress={enviarAyuda}
                disabled={!mensajeAyuda.trim()}
              >
                <Ionicons name="logo-whatsapp" size={16} color="#fff" />
                <Text style={styles.modalSendText}>Enviar</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f5f5f5' },
  webBody: {
    flex: 1,
    maxWidth: 1920,
    width: '100%',
    alignSelf: 'center',
  },
  webHeaderInner: {
    flex: 1,
    maxWidth: 1920,
    width: '100%',
    alignSelf: 'center' as const,
  },
  webGridScroll: {
    paddingBottom: 100,
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  webGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 16,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: Platform.OS === 'web' ? '10%' : 20,
    paddingTop: 12,
    paddingBottom: 10,
  },
  headerSaludo: {
    fontSize: 15,
    fontWeight: '800',
    color: '#fff',
    marginBottom: 2,
  },
  headerSubtitulo: {
    fontSize: 12,
    color: 'rgba(255,255,255,0.75)',
  },
  headerIcono: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.15)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerIconoText: { fontSize: 18 },
  // Proporción exacta del logo recortado (609x399 = 1.53) para que 'contain'
  // llene la caja completa y no sobre espacio a los lados ni arriba/abajo.
  headerLogo: { width: 104, height: 68 },
  // Alineado por ABAJO a propósito: el logo es un lockup vertical (los edificios
  // ocupan el 47% de arriba y la palabra VALERA cae al 68% del alto), así que
  // centrarlo dejaba el saludo ~12px por encima de la palabra y se veía chueco.
  // Al compartir borde inferior, las dos líneas del logo (VALERA / REAL ESTATE)
  // emparejan con las dos del texto (saludo / conteo) y los chips de la derecha
  // quedan a la altura del texto, todo sobre una misma línea inferior.
  headerTopRow: { flexDirection: 'row', alignItems: 'flex-end', marginBottom: 10 },
  miDiaBtn: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.18)',
    borderRadius: 16, paddingHorizontal: 10, paddingVertical: 5,
    borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.35)',
    marginRight: 6,
  },
  miDiaBtnTxt: { color: '#fff', fontWeight: '700', fontSize: 13 },
  searchWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#fff',
    borderRadius: 8,
    paddingHorizontal: 10,
    marginTop: 2,
    marginBottom: 0,
    height: 44,
    overflow: 'hidden',
  },
  searchIcon: { fontSize: 15, marginRight: 8, color: '#aaa' },
  recienteHint: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingRight: 2 },
  recienteHintTxt: { color: '#fff', fontSize: 12, fontWeight: '800' },
  recienteChip: {
    flexDirection: 'row', alignItems: 'center', gap: 7,
    backgroundColor: 'rgba(255,255,255,0.20)', borderRadius: 16,
    paddingLeft: 12, paddingRight: 9, paddingVertical: 7,
  },
  recienteChipTxt: { color: '#fff', fontSize: 13, fontWeight: '600' },
  avisoVoz: { color: '#fff', fontSize: 12.5, lineHeight: 17, marginTop: 7 },
  searchInput: {
    flex: 1,
    height: '100%',
    paddingVertical: 0,
    fontSize: 14,
  },
  // Botón Constructoras — compacto y resaltado, junto a "Ver zonas"
  constructorasBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1.5,
    borderRadius: 16,
    paddingVertical: 5,
    paddingHorizontal: 12,
  },
  constructorasIcon: { fontSize: 14 },
  constructorasTxt: { fontSize: 13, fontWeight: '700' },
  // Los chips se reparten el ancho, pero saltan de línea cuando no caben: con
  // `flex: 1` fijo, "Sin publicar" (mucho más largo que "Venta") se salía de la
  // pantalla en móvil. `flexGrow` reparte el sobrante sin forzar anchos iguales.
  quickFiltersRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 8,
    marginBottom: 0,
  },
  quickFilterBtn: {
    flexGrow: 1,
    flexBasis: 'auto',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    borderWidth: 1.5,
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 10,
  },
  quickFilterText: {
    fontSize: 12,
    fontWeight: '700',
  },
  estadoSeg: {
    flexDirection: 'row', gap: 6, paddingHorizontal: 12, marginBottom: 8,
  },
  estadoSegBtn: {
    flex: 1, paddingVertical: 8, borderRadius: 9, borderWidth: 1, borderColor: '#d6dde6',
    alignItems: 'center', justifyContent: 'center',
  },
  estadoSegOn:    { backgroundColor: '#1a6470', borderColor: '#1a6470' },
  estadoSegOtros: { backgroundColor: '#fff4d6', borderColor: '#f0c14b' },
  estadoSegTxt:   { fontSize: 12.5, fontWeight: '800' },
  controlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    rowGap: 8,
    paddingHorizontal: 16,
    marginBottom: 8,
  },
  filtrosToggle: {
    paddingVertical: 6,
  },
  filtrosToggleText: { fontSize: 14, fontWeight: '600' },
  zonasToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1.5,
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  zonasToggleText: {
    fontSize: 13,
    fontWeight: '600',
  },
  filtrosPanel: {
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 14,
    marginBottom: 12,
    marginHorizontal: 16,
    borderWidth: 1,
    borderColor: '#eee',
  },
  filtroLabel: { fontSize: 12, fontWeight: '700', color: '#888', marginBottom: 6, marginTop: 8 },
  chipRow: { flexDirection: 'row', marginBottom: 2 },
  chip: {
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 5,
    marginRight: 8,
    backgroundColor: '#fff',
  },
  chipText: { fontSize: 12, color: '#555' },
  chipTextActive: { color: '#fff', fontWeight: '600' },
  // Rango de precio
  precioRangoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 4,
  },
  precioRangoInput: { flex: 1 },
  precioRangoLabel: { fontSize: 11, color: '#aaa', marginBottom: 4 },
  precioRangoSep: { fontSize: 16, color: '#bbb', marginTop: 16 },
  precioInput: {
    backgroundColor: '#f8f8f8',
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
    color: '#333',
  },
  filtrosBtnRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end',
    gap: 10, marginTop: 14,
  },
  limpiarBtn: { paddingHorizontal: 14, paddingVertical: 10 },
  limpiarText: { fontSize: 13, color: '#c0392b', fontWeight: '600' },
  aplicarBtn: {
    flex: 1, borderRadius: 10, paddingVertical: 12,
    alignItems: 'center', justifyContent: 'center',
  },
  aplicarBtnText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  emptyContainer: { flex: 1, alignItems: 'center', marginTop: 60, paddingHorizontal: 32, gap: 8 },
  emptyIcon: { fontSize: 48, marginBottom: 4 },
  emptyTitle: { fontSize: 16, fontWeight: '700', color: '#555', textAlign: 'center' },
  sugerencia: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, width: '100%', maxWidth: 420, minHeight: 46, marginTop: 10, paddingHorizontal: 16, paddingVertical: 10, borderWidth: 1.5, borderRadius: 12 },
  sugerenciaTxt: { fontSize: 14.5, fontWeight: '700', flexShrink: 1 },
  sugerenciaN: { fontSize: 13, fontWeight: '600' },
  emptyText: { color: '#aaa', fontSize: 14, textAlign: 'center', lineHeight: 20 },
  // Zona view
  zonaSection: {
    backgroundColor: '#fff',
    borderRadius: 12,
    marginHorizontal: 16,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#eee',
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
    elevation: 2,
  },
  zonaHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
  },
  zonaNombre: {
    fontSize: 15,
    fontWeight: '700',
    marginBottom: 2,
  },
  zonaCount: {
    fontSize: 12,
    color: '#888',
  },
  zonaContent: {
    paddingHorizontal: 12,
    paddingBottom: 12,
    borderTopWidth: 1,
    borderTopColor: '#f0f0f0',
  },
  // Cards
  card: {
    backgroundColor: '#fff',
    borderRadius: 14,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#eee',
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
    elevation: 2,
  },
  // Los dos distintivos de la tarjeta, y por qué cada color:
  //   ROJO   = destacada (hoy, las directas). Llama la atención: es lo que
  //            queremos que se publique primero.
  //   DORADO = exclusiva. El distintivo de siempre, y se respeta: una
  //            propiedad exclusiva no se pinta de rojo aunque sea directa.
  cardDestacada: {
    borderColor: '#c0392b',
    borderWidth: 2,
  },
  cardExclusiva: {
    borderColor: '#c9a84c',
    borderWidth: 2,
  },
  destacadaBanner: {
    backgroundColor: '#c0392b',
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  destacadaBannerText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#fff',
  },
  // Badge "NADIE LO HA PUBLICADO" — sobre la imagen (esquina superior izquierda)
  nuncaPublicadaBadge: {
    position: 'absolute',
    top: 8,
    left: 8,
    backgroundColor: '#c0392b',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
    zIndex: 10,
  },
  // Variante sin imagen: va justo encima del body de la tarjeta
  nuncaPublicadaBadgeSinImagen: {
    backgroundColor: '#c0392b',
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  nuncaPublicadaText: {
    color: '#fff',
    fontWeight: '700',
    fontSize: 10,
    letterSpacing: 0.3,
  },
  // La foto de lo cerrado se apaga: el color vivo es lo que hace que una
  // tarjeta se lea como "disponible" al recorrer la lista de un vistazo.
  fotoCerrada: { opacity: 0.38 },
  selloCapa: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: 'rgba(17,24,39,0.34)',
  },
  // El velo de "en pausa" es la mitad de oscuro que el de las cerradas (0.14
  // contra 0.34) y la foto NO se apaga: ahí el mensaje es "entra y úsala",
  // no "ya ni la veas".
  selloCapaPausa: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: 'rgba(17,24,39,0.14)',
  },
  selloCaja: {
    borderWidth: 3, borderRadius: 8, paddingHorizontal: 18, paddingVertical: 8,
    backgroundColor: 'rgba(255,255,255,0.94)', alignItems: 'center',
    transform: [{ rotate: '-9deg' }],
  },
  selloTxt: { fontSize: 24, fontWeight: '900', letterSpacing: 2.5 },
  selloSub: { fontSize: 9.5, fontWeight: '800', color: '#374151', letterSpacing: 0.8, marginTop: 1 },
  nuevaBadge: {
    backgroundColor: '#eff6ff', borderLeftWidth: 3, borderLeftColor: '#3b82f6',
    marginHorizontal: 12, marginBottom: 6, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 4,
  },
  nuevaText: { fontSize: 11, fontWeight: '700', color: '#1d4ed8' },
  saturadaAviso: {
    backgroundColor: '#fff7ed', borderLeftWidth: 3, borderLeftColor: '#ea580c',
    marginHorizontal: 12, marginBottom: 6, paddingHorizontal: 8, paddingVertical: 5, borderRadius: 4,
  },
  saturadaAvisoText: { fontSize: 10.5, fontWeight: '600', color: '#9a3412', lineHeight: 14.5 },
  // La fecha, en negritas y aparte: es el dato que la gente busca en ese
  // recuadro, y antes había que tocar para verlo.
  saturadaAvisoLibre: { fontSize: 10.5, fontWeight: '800', color: '#7c2d12', lineHeight: 14.5, marginTop: 3 },
  // El recordatorio ya está puesto. Verde medido contra el ámbar del aviso
  // (#15803d sobre #fff7ed = 4.63:1, AA de texto), no elegido a ojo.
  saturadaAvisoTimbre: { fontSize: 10.5, fontWeight: '800', color: '#15803d', lineHeight: 14.5, marginTop: 3 },
  // La invitación, en el mismo café del aviso y sin negritas para que no le
  // compita a la fecha. #9a3412 sobre #fff7ed = 5.89:1.
  saturadaAvisoOferta: { fontSize: 10.5, fontWeight: '600', color: '#9a3412', lineHeight: 14.5, marginTop: 3, textDecorationLine: 'underline' },
  // Ámbar sólido: se lee igual en claro y en oscuro, y dice "ojo" sin
  // parecer un botón roto.
  publicadaBtnSaturada: { backgroundColor: '#fef3c7', borderColor: '#d97706' },
  // Tope personal: gris pizarra, distinto del ámbar de "saturada". Son dos
  // frenos distintos y confundirlos lleva a pedir luz verde para nada.
  miLockAviso: {
    backgroundColor: '#f1f5f9', borderLeftWidth: 3, borderLeftColor: '#64748b',
    marginHorizontal: 12, marginBottom: 6, paddingHorizontal: 8, paddingVertical: 5, borderRadius: 4,
  },
  miLockAvisoText: { fontSize: 10.5, fontWeight: '600', color: '#334155', lineHeight: 14.5 },
  publicadaBtnMia: { backgroundColor: '#e2e8f0', borderColor: '#94a3b8' },
  precioBajoBadge: {
    backgroundColor: '#f0fdf4', borderLeftWidth: 3, borderLeftColor: '#16a34a',
    marginHorizontal: 12, marginBottom: 6, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 4,
  },
  precioBajoText: { fontSize: 11, fontWeight: '700', color: '#15803d' },
  primeraVezBadge: {
    backgroundColor: '#fef9c3',
    borderLeftWidth: 3,
    borderLeftColor: '#ca8a04',
    marginHorizontal: 12,
    marginBottom: 8,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 4,
  },
  primeraVezText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#92400e',
  },
  exclusivaBanner: {
    backgroundColor: '#c9a84c',
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  exclusivaBannerText: {
    fontSize: 12,
    fontWeight: '700',
    // Texto casi negro sobre el dorado: en blanco no se leía.
    color: '#2b2000',
  },
  destacadaMensaje: {
    fontSize: 12,
    color: '#8c2f22',
    backgroundColor: '#fdecea',
    borderRadius: 6,
    padding: 8,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#f5e07a',
  },
  // Proporción fija 4:3 → todas las tarjetas con la misma altura de imagen.
  cardImagenWrap: { width: '100%', aspectRatio: 4 / 3, overflow: 'hidden' },
  cardImagen: { width: '100%', height: '100%' },
  cardImagenWrapMovil: { width: '100%', aspectRatio: 4 / 3, overflow: 'hidden' },
  cardImagenMovil: { width: '100%', height: '100%' },
  lupitaBtn: {
    position: 'absolute', top: 8, right: 8,
    backgroundColor: 'rgba(0,0,0,0.45)', borderRadius: 18,
    width: 34, height: 34, alignItems: 'center', justifyContent: 'center',
  },
  lupitaText: { fontSize: 17 },
  imgModalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.93)', justifyContent: 'center', alignItems: 'center' },
  imgModalImg: { width: '100%', height: '85%' },
  imgModalCerrar: {
    position: 'absolute', top: 44, right: 18,
    backgroundColor: 'rgba(255,255,255,0.18)', borderRadius: 20,
    width: 40, height: 40, alignItems: 'center', justifyContent: 'center',
  },
  imgModalCerrarText: { color: '#fff', fontSize: 20, fontWeight: '800' },
  cardBody: { padding: 14 },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 6,
    flexWrap: 'wrap',
  },
  codigo: {
    fontSize: 11,
    fontWeight: '700',
    color: '#fff',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    overflow: 'hidden',
  },
  tipoBadge: {
    fontSize: 11,
    color: '#555',
    backgroundColor: '#f0f0f0',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    textTransform: 'capitalize',
  },
  constructoraBadge: {
    backgroundColor: '#e8f4fd',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
    fontSize: 11,
    color: '#1a4a6b',
    fontWeight: '600',
    overflow: 'hidden',
    maxWidth: 180,
  },
  empresaMatrizBadge: {
    backgroundColor: '#f0fdf4',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
    fontSize: 11,
    color: '#166534',
    fontWeight: '500',
    overflow: 'hidden',
    maxWidth: 160,
  },
  directaBadge: {
    fontSize: 11,
    fontWeight: '700',
    color: '#fff',
    backgroundColor: '#1a6470',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    overflow: 'hidden',
  },
  cardTitulo: { fontSize: 16, fontWeight: '700', marginBottom: 3 },
  cardDireccion: { fontSize: 13, color: '#888', marginBottom: 6 },
  cardDescripcion: { fontSize: 13, color: '#666', lineHeight: 19, marginBottom: 8 },
  metaRow: { flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginBottom: 10 },
  metaItem: {
    fontSize: 12,
    color: '#555',
    backgroundColor: '#f0f0f0',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  // El pie envuelve: con la letra del sistema en grande, precio + "Copiar ficha"
  // + "Publicar" no caben en una línea y el botón de publicar se salía por el
  // borde derecho de la tarjeta. Al envolver, baja a la siguiente línea y se ve
  // completo. Los botones no se encogen; el que cede espacio es el precio.
  cardFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 4,
  },
  precio: { fontSize: 16, fontWeight: '700', flexShrink: 1 },
  shareBtn: {
    minHeight: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center',
    paddingHorizontal: 12, paddingVertical: 5, backgroundColor: 'rgba(26,100,112,0.12)',
    flexShrink: 0,
  },
  shareBtnText: { fontSize: 12, fontWeight: '700', color: '#1a6470' },
  publicadaBtn: {
    borderWidth: 1.5,
    borderRadius: 20,
    paddingHorizontal: 12,
    paddingVertical: 5,
    minWidth: 80,
    flexShrink: 0,
    alignItems: 'center',
  },
  publicadaBtnDisabled: {
    opacity: 0.4,
  },
  publicadaBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
  // Publicar — barra grande arriba de los filtros rápidos (solo aliado)
  publicarBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginHorizontal: 16,
    marginTop: 10,
    paddingVertical: 14,
    borderRadius: 12,
    backgroundColor: '#5e35b1',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.18,
    shadowRadius: 5,
    elevation: 4,
  },
  publicarBarTxt: { color: '#fff', fontWeight: '800', fontSize: 16 },
  // Help FAB
  helpBtn: {
    width: 28, height: 28, borderRadius: 14, borderWidth: 1.5,
    alignItems: 'center', justifyContent: 'center', marginLeft: 2,
  },
  // Help Modal
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  modalCard: {
    backgroundColor: '#fff',
    borderRadius: 20,
    padding: 24,
    width: '100%',
    maxWidth: 420,
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: '800',
    color: '#1a1a2e',
    marginBottom: 6,
  },
  modalSubtitle: {
    fontSize: 13,
    color: '#888',
    marginBottom: 16,
    lineHeight: 18,
  },
  modalInput: {
    backgroundColor: '#f4f8f8',
    borderWidth: 1.5,
    borderColor: '#e0eaec',
    borderRadius: 12,
    padding: 14,
    fontSize: 14,
    color: '#1a2e30',
    minHeight: 110,
    marginBottom: 16,
  },
  modalButtons: {
    flexDirection: 'row',
    gap: 12,
  },
  modalCancelBtn: {
    flex: 1,
    borderWidth: 1.5,
    borderColor: '#ddd',
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
  },
  modalCancelText: {
    color: '#555',
    fontWeight: '600',
    fontSize: 15,
  },
  modalSendBtn: {
    flex: 1,
    backgroundColor: '#25D366',
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 8,
  },
  modalSendText: {
    color: '#fff',
    fontWeight: '700',
    fontSize: 15,
  },
})

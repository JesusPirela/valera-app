import { useEffect, useState, useRef } from 'react'
import {
  View, Text, ScrollView, TouchableOpacity,
  ActivityIndicator, StyleSheet, Platform, Linking,
  useWindowDimensions, NativeSyntheticEvent, NativeScrollEvent,
} from 'react-native'
import { Image } from 'expo-image'
import { useLocalSearchParams, router } from 'expo-router'
import * as Clipboard from 'expo-clipboard'
import { supabase } from '../../lib/supabase'
import PropMapa from '../../components/PropMapa'
import { thumb } from '../../lib/img'
import { BadgeUbicacion } from '../../components/BadgeUbicacion'
import {
  IdiomaFicha, tf, tipoLabel, formatPrecioLang, traducirFicha,
} from '../../lib/ficha-i18n'
import { abrirChatWhatsApp } from '../../lib/whatsapp'
import ElegirVisita from '../../components/ElegirVisita'

type Propiedad = {
  id: string
  codigo: string
  titulo: string
  precio: number | null
  direccion: string
  operacion: string | null
  tipo: string | null
  recamaras: number | null
  banos: number | null
  medios_banos: number | null
  m2: number | null
  m2_terreno: number | null
  estacionamientos: number | null
  descripcion: string | null
  titulo_en: string | null
  descripcion_en: string | null
  estado_mx: string | null
  lat: number | null
  lng: number | null
  propiedad_imagenes: { url: string; orden: number }[]
}

const TEAL = '#1a6470'

export default function FichaPublica() {
  // ?a=<id del asesor>: link "con mis datos" → tarjeta del asesor y botón "Quiero visitarla".
  // ?t=<teléfono>: links viejos de "Copiar ficha" (solo el número).
  const { codigo, lang, a, t, o } = useLocalSearchParams<{ codigo: string; lang?: string; a?: string; t?: string; o?: string }>()
  const [asesor, setAsesor] = useState<{ nombre: string | null; telefono: string } | null>(null)
  const [elegirVisita, setElegirVisita] = useState(false)
  const [propiedad, setPropiedad] = useState<Propiedad | null>(null)
  const [loading, setLoading]   = useState(true)
  const [notFound, setNotFound] = useState(false)
  const [imgIdx, setImgIdx]     = useState(0)
  // Idioma de la ficha: arranca según ?lang=en del link; el visitante lo puede
  // cambiar con el botón ES/EN.
  const [idioma, setIdioma] = useState<IdiomaFicha>(lang === 'en' ? 'en' : 'es')
  // Traducción del texto libre (título/descripción). Se pide bajo demanda al
  // pasar a inglés y se recuerda para no volver a pedirla.
  const [traduccion, setTraduccion] = useState<{ titulo: string | null; descripcion: string | null } | null>(null)
  const [traduciendo, setTraduciendo] = useState(false)
  const { width } = useWindowDimensions()
  const imgW = Math.min(width, 600)
  const scrollRef = useRef<ScrollView>(null)
  const [compartiendo, setCompartiendo] = useState(false)
  const [copiado, setCopiado] = useState(false)

  useEffect(() => { if (codigo) cargar() }, [codigo])

  useEffect(() => {
    if (a) {
      supabase.functions.invoke(`bot-campania?asesor_publico=${encodeURIComponent(String(a))}`, { method: 'GET' })
        .then(({ data }) => { if (data?.asesor?.telefono) setAsesor(data.asesor) })
        .catch(() => {})
    } else if (t && String(t).replace(/\D/g, '').length >= 10) {
      setAsesor({ nombre: null, telefono: String(t).replace(/\D/g, '').slice(-10) })
    }
  }, [a, t])

  // Al pasar a inglés: usar la traducción ya guardada en la propiedad; si no
  // existe todavía, pedirla a la Edge Function (que la genera y la cachea).
  useEffect(() => {
    if (idioma !== 'en' || !propiedad || traduccion) return
    if (propiedad.titulo_en && propiedad.descripcion_en) {
      setTraduccion({ titulo: propiedad.titulo_en, descripcion: propiedad.descripcion_en })
      return
    }
    setTraduciendo(true)
    traducirFicha(propiedad.codigo)
      .then(r => { if (r) setTraduccion({ titulo: r.titulo_en, descripcion: r.descripcion_en }) })
      .finally(() => setTraduciendo(false))
  }, [idioma, propiedad, traduccion])

  async function cargar() {
    try {
      const timeout = new Promise<null>((_, reject) =>
        setTimeout(() => reject(new Error('timeout')), 15000)
      )
      const query = supabase
        .from('propiedades')
        .select('id, codigo, titulo, precio, direccion, operacion, tipo, recamaras, banos, medios_banos, m2, m2_terreno, estacionamientos, descripcion, titulo_en, descripcion_en, estado_mx, lat, lng, propiedad_imagenes(url, orden)')
        .eq('codigo', codigo)
        .eq('estado', 'disponible')
        .eq('es_inventario', false)
        .maybeSingle()
        .then(r => r.data)

      const data = await Promise.race([query, timeout])
      if (!data) { setNotFound(true); setLoading(false); return }
      // Cuenta la vista para el reporte del propietario.
      supabase.rpc('registrar_vista_ficha', { p_codigo: (data as any).codigo, p_origen: o ? String(o) : (a ? 'enlaces' : 'ficha') }).then(undefined, () => {})
      setPropiedad({
        ...data,
        propiedad_imagenes: [...(data.propiedad_imagenes ?? [])].sort((a: any, b: any) => a.orden - b.orden),
      } as Propiedad)
    } catch {
      setNotFound(true)
    } finally {
      setLoading(false)
    }
  }

  function onScrollImg(e: NativeSyntheticEvent<NativeScrollEvent>) {
    const idx = Math.round(e.nativeEvent.contentOffset.x / imgW)
    setImgIdx(idx)
  }

  function irAImagen(idx: number) {
    const total = propiedad?.propiedad_imagenes.length ?? 0
    const next = Math.max(0, Math.min(total - 1, idx))
    setImgIdx(next)
    scrollRef.current?.scrollTo({ x: next * imgW, animated: true })
  }

  if (loading) return (
    <View style={s.center}>
      <ActivityIndicator size="large" color={TEAL} />
    </View>
  )

  if (notFound || !propiedad) return (
    <View style={s.center}>
      <Text style={s.notFoundIcon}>🏚️</Text>
      <Text style={s.notFoundTitle}>{tf(idioma, 'noEncontrada')}</Text>
      <Text style={s.notFoundSub}>{tf(idioma, 'noDisponible')}</Text>
    </View>
  )

  const imagenes = propiedad.propiedad_imagenes
  const tipoTxt   = tipoLabel(propiedad.tipo, idioma)
  const opLabel   = propiedad.operacion === 'renta' ? tf(idioma, 'enRenta') : tf(idioma, 'enVenta')

  // En inglés se muestran el título y la descripción traducidos (si ya están);
  // mientras se traducen, se deja el original para no dejar la ficha en blanco.
  const tituloMostrar = idioma === 'en' && traduccion?.titulo ? traduccion.titulo : propiedad.titulo
  const descMostrar   = idioma === 'en' && traduccion?.descripcion ? traduccion.descripcion : propiedad.descripcion

  const chips: { icon: string; val: string }[] = []
  if (propiedad.recamaras != null)    chips.push({ icon: '🛏️', val: `${propiedad.recamaras} ${tf(idioma, 'recamaras')}` })
  if (propiedad.banos != null) {
    const bStr = `${propiedad.banos}${propiedad.medios_banos ? ` + ${propiedad.medios_banos}½` : ''} ${tf(idioma, 'banos')}`
    chips.push({ icon: '🚿', val: bStr })
  }
  if (propiedad.m2 != null)           chips.push({ icon: '📐', val: `${propiedad.m2} ${tf(idioma, 'm2const')}` })
  if (propiedad.m2_terreno != null)   chips.push({ icon: '🌳', val: `${propiedad.m2_terreno} ${tf(idioma, 'm2terreno')}` })
  if (propiedad.estacionamientos != null) chips.push({ icon: '🚗', val: `${propiedad.estacionamientos} ${tf(idioma, 'estacionamientos')}` })

  // El link canónico de esta ficha: se arma con el código y no con la
  // dirección del navegador, así sale igual desde la app, desde el móvil y
  // desde donde sea que se haya abierto.
  const linkPublico = `https://valeraapp.valerarealestate.com/ficha/${propiedad.codigo}`
  const textoCompartir = [
    propiedad.titulo,
    propiedad.precio != null ? formatPrecioLang(propiedad.precio, idioma) : '',
    '',
    linkPublico,
  ].filter(Boolean).join('\n')
  const abrirFuera = (url: string) => {
    if (Platform.OS === 'web') window.open(url, '_blank')
    else Linking.openURL(url).catch(() => {})
  }

  return (
    <View style={s.root}>
      {/* Selector de idioma: el visitante cambia ES/EN cuando quiera */}
      <View style={s.langBar}>
        {router.canGoBack()
          ? <TouchableOpacity style={s.backBtn} onPress={() => router.back()} accessibilityLabel="Volver">
              <Text style={s.backTxt}>‹ Volver</Text>
            </TouchableOpacity>
          : <View />}
        <TouchableOpacity
          style={[s.compartirBtn, compartiendo && s.compartirBtnOn]}
          onPress={() => setCompartiendo(v => !v)}
          activeOpacity={0.8}
          accessibilityLabel={tf(idioma, 'compartir')}
        >
          <Text style={[s.compartirBtnTxt, null]}>
            🔗 {tf(idioma, 'compartir')}
          </Text>
        </TouchableOpacity>

        <View style={s.langToggle}>
          <TouchableOpacity
            style={[s.langBtn, idioma === 'es' && s.langBtnActive]}
            onPress={() => setIdioma('es')}
            accessibilityLabel="Ver en español"
          >
            <Text style={[s.langBtnTxt, idioma === 'es' && s.langBtnTxtActive]}>ES</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[s.langBtn, idioma === 'en' && s.langBtnActive]}
            onPress={() => setIdioma('en')}
            accessibilityLabel="View in English"
          >
            <Text style={[s.langBtnTxt, idioma === 'en' && s.langBtnTxtActive]}>EN</Text>
          </TouchableOpacity>
        </View>
      </View>

      {compartiendo && (
        <View style={s.compPanel}>
          <TouchableOpacity
            style={[s.compBtn, copiado && s.compBtnOk]}
            activeOpacity={0.85}
            onPress={async () => {
              try { await Clipboard.setStringAsync(linkPublico) } catch { /* se avisa igual */ }
              setCopiado(true)
              setTimeout(() => setCopiado(false), 2500)
            }}
          >
            <Text style={[s.compBtnTxt, copiado && { color: '#15803d' }]}>
              {copiado ? tf(idioma, 'linkCopiado') : '🔗 ' + tf(idioma, 'copiarLink')}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[s.compBtn, s.compWa]}
            activeOpacity={0.85}
            onPress={() => abrirChatWhatsApp(`https://wa.me/?text=${encodeURIComponent(textoCompartir)}`)}
          >
            <Text style={[s.compBtnTxt, { color: '#fff' }]}>WhatsApp</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[s.compBtn, s.compFb]}
            activeOpacity={0.85}
            onPress={() => abrirFuera(`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(linkPublico)}`)}
          >
            <Text style={[s.compBtnTxt, { color: '#fff' }]}>Facebook</Text>
          </TouchableOpacity>
        </View>
      )}

      <ScrollView contentContainerStyle={{ paddingBottom: 40 }} showsVerticalScrollIndicator={false}>

        {/* Carrusel de imágenes */}
        {imagenes.length > 0 ? (
          <View style={[s.carouselWrap, { width: imgW }]}>
            <ScrollView
              ref={scrollRef}
              horizontal pagingEnabled
              showsHorizontalScrollIndicator={false}
              onMomentumScrollEnd={onScrollImg}
              style={{ width: imgW }}
              scrollEventThrottle={16}
            >
              {imagenes.map((img, i) => (
                <Image
                  key={i}
                  source={{ uri: thumb(img.url, { width: Math.round(imgW * 2), quality: 72 }) ?? img.url }}
                  style={{ width: imgW, height: imgW * 0.65 }}
                  contentFit="cover"
                  cachePolicy="memory-disk"
                  priority={i === 0 ? 'high' : 'normal'}
                  transition={120}
                />
              ))}
            </ScrollView>

            {/* Flechas de navegación */}
            {imagenes.length > 1 && imgIdx > 0 && (
              <TouchableOpacity style={[s.arrow, s.arrowLeft]} onPress={() => irAImagen(imgIdx - 1)} activeOpacity={0.8}>
                <Text style={s.arrowTxt}>‹</Text>
              </TouchableOpacity>
            )}
            {imagenes.length > 1 && imgIdx < imagenes.length - 1 && (
              <TouchableOpacity style={[s.arrow, s.arrowRight]} onPress={() => irAImagen(imgIdx + 1)} activeOpacity={0.8}>
                <Text style={s.arrowTxt}>›</Text>
              </TouchableOpacity>
            )}

            {/* Dots y contador */}
            {imagenes.length > 1 && (
              <View style={s.dots}>
                {imagenes.map((_, i) => (
                  <TouchableOpacity key={i} onPress={() => irAImagen(i)}>
                    <View style={[s.dot, i === imgIdx && s.dotActive]} />
                  </TouchableOpacity>
                ))}
              </View>
            )}
            {imagenes.length > 1 && (
              <View style={s.imgCounter}>
                <Text style={s.imgCounterTxt}>{imgIdx + 1} / {imagenes.length}</Text>
              </View>
            )}
          </View>
        ) : (
          <View style={[s.noImg, { height: imgW * 0.55 }]}>
            <Text style={{ fontSize: 48 }}>🏠</Text>
          </View>
        )}

        {/* Contenido */}
        <View style={s.content}>

          {/* Código y tipo */}
          <View style={s.badgeRow}>
            <View style={[s.badge, { backgroundColor: TEAL }]}>
              <Text style={s.badgeTxt}>{propiedad.codigo}</Text>
            </View>
            {tipoTxt ? (
              <View style={s.badgeOutline}>
                <Text style={s.badgeOutlineTxt}>{tipoTxt} {opLabel}</Text>
              </View>
            ) : null}
          </View>

          {/* Título */}
          <Text style={s.titulo}>{tituloMostrar}</Text>

          {/* Dirección + badge de estado (Querétaro vs foránea) */}
          <View style={{ marginBottom: 14 }}>
            <View style={{ alignSelf: 'flex-start', marginBottom: 6 }}>
              <BadgeUbicacion estado_mx={propiedad.estado_mx} direccion={propiedad.direccion} titulo={propiedad.titulo} />
            </View>
            <Text style={[s.direccion, { marginBottom: 0 }]}>📍 {propiedad.direccion}</Text>
          </View>

          {/* Precio */}
          <View style={s.precioBox}>
            <Text style={s.precioLabel}>{tf(idioma, 'precio')}</Text>
            <Text style={s.precioVal}>{formatPrecioLang(propiedad.precio, idioma)}</Text>
          </View>

          {/* Características */}
          {chips.length > 0 && (
            <View style={s.chipsWrap}>
              {chips.map((c, i) => (
                <View key={i} style={s.chip}>
                  <Text style={s.chipIcon}>{c.icon}</Text>
                  <Text style={s.chipTxt}>{c.val}</Text>
                </View>
              ))}
            </View>
          )}

          {/* Descripción */}
          {descMostrar ? (
            <View style={s.descBox}>
              <View style={s.descHead}>
                <Text style={s.descTitle}>{tf(idioma, 'descripcion')}</Text>
                {idioma === 'en' && traduciendo && <ActivityIndicator size="small" color={TEAL} />}
              </View>
              <Text style={s.descTxt}>{descMostrar}</Text>
            </View>
          ) : null}

          {/* Ubicación — mapa interactivo + abrir en Google Maps */}
          {propiedad.lat != null && propiedad.lng != null && (
            <View style={s.mapBox}>
              <Text style={[s.descTitle, { marginBottom: 8 }]}>{tf(idioma, 'ubicacion')}</Text>
              <View style={s.mapWrapper}>
                <PropMapa key={propiedad.id} lat={propiedad.lat} lng={propiedad.lng} titulo={propiedad.titulo} height={300} />
                <TouchableOpacity
                  style={s.mapOverlayBtn}
                  activeOpacity={0.85}
                  onPress={() => {
                    const url = `https://www.google.com/maps/search/?api=1&query=${propiedad.lat},${propiedad.lng}`
                    if (Platform.OS === 'web') window.open(url, '_blank')
                    else Linking.openURL(url)
                  }}
                >
                  <Text style={s.mapOverlayBtnTxt}>{tf(idioma, 'abrirMaps')}</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}

        </View>
      </ScrollView>

      {/* Asesor (link "con mis datos"): fijo abajo, siempre a la mano */}
      {asesor && (() => {
        const en = idioma === 'en'
        const nom = asesor.nombre ? asesor.nombre.split(/\s+/)[0] : ''
        const msgVisita = (dia: string, hora: string) => en
          ? `Hi${nom ? ' ' + nom : ''}, I'd like to visit this property: ${propiedad.titulo} (${propiedad.codigo}) ${linkPublico}\n📅 Tentatively: ${dia} at ${hora}`
          : `Hola${nom ? ' ' + nom : ''}, me gustaría visitar esta casa: ${propiedad.titulo} (${propiedad.codigo}) ${linkPublico}\n📅 Tentativamente: el ${dia} a las ${hora}`
        const msgInfo = en
          ? `Hi${nom ? ' ' + nom : ''}, I have a question about ${propiedad.codigo}: ${linkPublico}`
          : `Hola${nom ? ' ' + nom : ''}, tengo una pregunta sobre la ${propiedad.codigo}: ${linkPublico}`
        const wa = (m: string) => abrirChatWhatsApp(`https://wa.me/52${asesor.telefono}?text=${encodeURIComponent(m)}`)
        return (
          <View style={s.asesorBar}>
            <ElegirVisita visible={elegirVisita} en={en} color={TEAL} onCerrar={() => setElegirVisita(false)}
              onEnviar={({ dia, hora }) => {
                setElegirVisita(false)
                // Aviso en la app del asesor (solo links nuevos con su id).
                if (a && /^[0-9a-f-]{36}$/i.test(String(a))) {
                  supabase.rpc('solicitar_visita', { p_codigo: propiedad.codigo, p_dia: dia, p_hora: hora, p_asesor: a }).then(undefined, () => {})
                }
                wa(msgVisita(dia, hora))
              }} />
            <View style={s.asesorInfo}>
              <View style={s.asesorAvatar}><Text style={s.asesorAvatarTxt}>{(asesor.nombre ?? 'V').trim().charAt(0).toUpperCase()}</Text></View>
              <View style={{ flex: 1 }}>
                <Text style={s.asesorEtq}>{en ? 'Your agent' : 'Tu asesor'}</Text>
                <Text style={s.asesorNom} numberOfLines={1}>{asesor.nombre ?? 'Valera Real Estate'}</Text>
              </View>
            </View>
            <View style={s.asesorBtns}>
              <TouchableOpacity style={[s.asesorBtn, s.asesorBtnMain]} onPress={() => setElegirVisita(true)} activeOpacity={0.85} accessibilityRole="button">
                <Text style={s.asesorBtnMainTxt}>{en ? '📅 I want to visit it' : '📅 Quiero visitarla'}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={s.asesorBtn} onPress={() => wa(msgInfo)} activeOpacity={0.85} accessibilityRole="button">
                <Text style={s.asesorBtnTxt}>💬 WhatsApp</Text>
              </TouchableOpacity>
            </View>
          </View>
        )
      })()}

      {/* Footer */}
      <View style={s.footer}>
        <Text style={s.footerTxt}>Valera Real Estate · {propiedad.codigo}</Text>
      </View>
    </View>
  )
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#f8fafc' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#f8fafc', padding: 32 },

  langBar: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    paddingHorizontal: 12, paddingTop: Platform.OS === 'web' ? 10 : 44, paddingBottom: 6,
    backgroundColor: '#f8fafc',
  },
  backBtn: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: '#e7edf0',
    borderRadius: 9, borderWidth: 1, borderColor: '#dbe3e7',
    paddingHorizontal: 12, paddingVertical: 6,
  },
  backTxt: { color: TEAL, fontWeight: '800', fontSize: 13 },
  langToggle: {
    flexDirection: 'row', backgroundColor: '#e7edf0', borderRadius: 9, padding: 2,
    borderWidth: 1, borderColor: '#dbe3e7',
  },
  langBtn: { paddingHorizontal: 12, paddingVertical: 5, borderRadius: 7 },
  langBtnActive: {
    backgroundColor: '#fff',
    ...Platform.select({ web: { boxShadow: '0 1px 2px rgba(0,0,0,0.12)' } as any, default: { elevation: 2 } }),
  },
  langBtnTxt: { fontSize: 12, fontWeight: '800', color: '#8aa0ab' },
  langBtnTxtActive: { color: TEAL },

  descHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },

  carouselWrap: { backgroundColor: '#1e3448', alignSelf: 'center' },
  dots: { position: 'absolute', bottom: 10, left: 0, right: 0, flexDirection: 'row', justifyContent: 'center', gap: 5 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.4)' },
  dotActive: { backgroundColor: '#fff', width: 18 },
  imgCounter: {
    position: 'absolute', bottom: 10, right: 12,
    backgroundColor: 'rgba(0,0,0,0.45)', borderRadius: 10, paddingHorizontal: 8, paddingVertical: 3,
  },
  imgCounterTxt: { color: '#fff', fontSize: 11, fontWeight: '600' },
  noImg: { backgroundColor: '#1e3448', alignItems: 'center', justifyContent: 'center' },
  arrow: {
    position: 'absolute', top: '50%' as any, marginTop: -22,
    width: 44, height: 44, borderRadius: 22,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center', justifyContent: 'center', zIndex: 10,
  },
  arrowLeft:  { left: 10 },
  arrowRight: { right: 10 },
  arrowTxt: { color: '#fff', fontSize: 30, fontWeight: '300', lineHeight: 36, marginTop: -2 },

  content: { padding: 20, maxWidth: 600, alignSelf: 'center', width: '100%' as any },

  badgeRow: { flexDirection: 'row', gap: 8, marginBottom: 10, marginTop: 4 },
  badge: { borderRadius: 6, paddingHorizontal: 10, paddingVertical: 4 },
  badgeTxt: { color: '#fff', fontSize: 12, fontWeight: '800' },
  badgeOutline: { borderRadius: 6, paddingHorizontal: 10, paddingVertical: 4, borderWidth: 1, borderColor: '#cbd5e1' },
  badgeOutlineTxt: { color: '#64748b', fontSize: 12, fontWeight: '600' },

  titulo: { fontSize: 20, fontWeight: '900', color: '#1e293b', marginBottom: 6, lineHeight: 26 },
  direccion: { fontSize: 13, color: '#64748b', marginBottom: 14 },

  precioBox: {
    backgroundColor: TEAL + '15', borderRadius: 12, padding: 14,
    marginBottom: 16, borderLeftWidth: 3, borderLeftColor: TEAL,
  },
  precioLabel: { fontSize: 11, color: TEAL, fontWeight: '700', marginBottom: 2, textTransform: 'uppercase' },
  precioVal: { fontSize: 22, fontWeight: '900', color: TEAL },

  chipsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 16 },
  chip: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    backgroundColor: '#fff', borderRadius: 20, paddingHorizontal: 12, paddingVertical: 7,
    borderWidth: 1, borderColor: '#e2e8f0',
    ...Platform.select({ web: { boxShadow: '0 1px 3px rgba(0,0,0,0.06)' } as any }),
  },
  chipIcon: { fontSize: 14 },
  chipTxt: { fontSize: 13, color: '#334155', fontWeight: '600' },

  descBox: { backgroundColor: '#fff', borderRadius: 12, padding: 16, marginBottom: 16, borderWidth: 1, borderColor: '#e2e8f0' },
  descTitle: { fontSize: 13, fontWeight: '800', color: '#1e293b' },
  descTxt: { fontSize: 14, color: '#475569', lineHeight: 22 },

  // El mismo boton que el 'Copiar ficha' del listado de propiedades, para que
  // se reconozca sin pensarlo.
  compartirBtn: {
    minHeight: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center',
    paddingHorizontal: 12, paddingVertical: 5, backgroundColor: 'rgba(26,100,112,0.12)',
    marginLeft: 'auto', marginRight: 8, flexShrink: 0,
  },
  compartirBtnOn: { backgroundColor: 'rgba(26,100,112,0.28)' },
  compartirBtnTxt: { fontSize: 12, fontWeight: '700', color: '#1a6470' },
  compPanel: {
    flexDirection: 'row', flexWrap: 'wrap', gap: 8,
    paddingHorizontal: 14, paddingBottom: 12, backgroundColor: '#fff',
  },
  compBtn: {
    flexGrow: 1, minWidth: 104, alignItems: 'center', justifyContent: 'center',
    borderWidth: 1.5, borderColor: '#d7e2ea', borderRadius: 11, paddingVertical: 12, paddingHorizontal: 12,
  },
  compBtnOk: { borderColor: '#86efac', backgroundColor: '#dcfce7' },
  compBtnTxt: { fontSize: 13.5, fontWeight: '800', color: '#0a2a5e' },
  compWa: { backgroundColor: '#25d366', borderColor: '#25d366' },
  compFb: { backgroundColor: '#1877f2', borderColor: '#1877f2' },
  mapBox: { backgroundColor: '#fff', borderRadius: 12, padding: 16, marginBottom: 16, borderWidth: 1, borderColor: '#e2e8f0' },
  mapWrapper: { position: 'relative', borderRadius: 12, overflow: 'hidden' },
  mapOverlayBtn: {
    position: 'absolute', top: 10, right: 10, zIndex: 1000,
    backgroundColor: TEAL, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9,
    ...Platform.select({ web: { boxShadow: '0 2px 6px rgba(0,0,0,0.3)' } as any, default: { elevation: 6 } }),
  },
  mapOverlayBtnTxt: { color: '#fff', fontSize: 13, fontWeight: '800' },

  asesorBar: {
    backgroundColor: '#fff', borderTopWidth: 1, borderTopColor: '#e2e8f0', paddingHorizontal: 14, paddingVertical: 10, gap: 10,
    ...Platform.select({ web: { boxShadow: '0 -2px 10px rgba(0,0,0,0.08)' } as any, default: { elevation: 8 } }),
  },
  asesorInfo: { flexDirection: 'row', alignItems: 'center', gap: 10, maxWidth: 600, alignSelf: 'center', width: '100%' as any },
  asesorAvatar: { width: 38, height: 38, borderRadius: 19, backgroundColor: TEAL, alignItems: 'center', justifyContent: 'center' },
  asesorAvatarTxt: { color: '#fff', fontWeight: '900', fontSize: 16 },
  asesorEtq: { fontSize: 11, color: '#64748b', fontWeight: '700' },
  asesorNom: { fontSize: 15, color: '#1e293b', fontWeight: '800' },
  asesorBtns: { flexDirection: 'row', gap: 8, maxWidth: 600, alignSelf: 'center', width: '100%' as any },
  asesorBtn: { flex: 1, minHeight: 44, borderRadius: 11, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: '#25d366' },
  asesorBtnTxt: { fontSize: 14, fontWeight: '800', color: '#15803d' },
  asesorBtnMain: { backgroundColor: TEAL, borderColor: TEAL, flex: 1.4 },
  asesorBtnMainTxt: { fontSize: 14, fontWeight: '800', color: '#fff' },
  footer: { backgroundColor: TEAL, paddingVertical: 12, alignItems: 'center' },
  footerTxt: { color: 'rgba(255,255,255,0.7)', fontSize: 11 },

  notFoundIcon:  { fontSize: 52, marginBottom: 16 },
  notFoundTitle: { fontSize: 18, fontWeight: '800', color: '#1e293b', marginBottom: 8 },
  notFoundSub:   { fontSize: 14, color: '#64748b', textAlign: 'center' },
})

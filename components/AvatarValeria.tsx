// Valeria: avatar y nombre de la asistente (antes "Valera IA" con un rombo fijo).
//
// El avatar es propio (SVG, sin imágenes descargadas): una carita dorada que
// respira y parpadea; cuando está pensando mira de lado a lado y un anillo
// gira. Al pasar el cursor (web) o tocarla (celular) da un brinquito, se ladea,
// guiña y sonríe más.
//
// El nombre se escribe "Valeria" con el "ia" en un dorado suave: se lee como
// nombre y la IA queda insinuada. Fuente Outfit (Google Fonts, OFL; licencia en
// assets/fonts/OFL-Outfit.txt). OJO: la fuente vive en assets/fonts y NO se
// importa de node_modules: el deploy por FTP a Hostinger se salta todo lo que
// tenga "node_modules" en la ruta y en la web la fuente no cargaba (salía Times).

import { useCallback, useEffect, useRef, useState } from 'react'
import { Animated, Easing, Platform, Pressable, Text, TextStyle, StyleProp, View } from 'react-native'
import Svg, { Circle, Ellipse, LinearGradient, Path, Rect, Stop } from 'react-native-svg'
import { useFonts } from 'expo-font'

const ORO_SUAVE = '#e2c67a'
const TINTA = '#0d1b2a'
const nativo = Platform.OS !== 'web'
const FUENTE = { 'Outfit-SemiBold': require('../assets/fonts/Outfit-SemiBold.ttf') }

type Props = {
  size?: number
  pensando?: boolean
  /** false: no reacciona sola al toque (p. ej. el botón flotante, que se arrastra). */
  interactivo?: boolean
  /** Cambia este número para que reaccione desde fuera (el botón flotante al tocarlo). */
  toque?: number
}

export function AvatarValeria({ size = 40, pensando = false, interactivo = true, toque }: Props) {
  const respira = useRef(new Animated.Value(0)).current
  const giro = useRef(new Animated.Value(0)).current
  const salto = useRef(new Animated.Value(0)).current
  const [ojosCerrados, setOjosCerrados] = useState(false)
  const [guino, setGuino] = useState(false)
  const [mirada, setMirada] = useState(0)
  const ocupada = useRef(false)

  // Respirar: crece y se encoge muy poquito, siempre.
  useEffect(() => {
    const a = Animated.loop(Animated.sequence([
      Animated.timing(respira, { toValue: 1, duration: 1600, easing: Easing.inOut(Easing.sin), useNativeDriver: nativo }),
      Animated.timing(respira, { toValue: 0, duration: 1600, easing: Easing.inOut(Easing.sin), useNativeDriver: nativo }),
    ]))
    a.start()
    return () => a.stop()
  }, [respira])

  // Parpadear cada 2.5–5 s.
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>
    const ciclo = () => {
      t = setTimeout(() => {
        setOjosCerrados(true)
        t = setTimeout(() => { setOjosCerrados(false); ciclo() }, 130)
      }, 2500 + Math.random() * 2500)
    }
    ciclo()
    return () => clearTimeout(t)
  }, [])

  // Pensando: mira de lado a lado y gira un anillo.
  useEffect(() => {
    if (!pensando) { setMirada(0); giro.stopAnimation(); giro.setValue(0); return }
    const pasos = [-3, 0, 3, 0]
    let i = 0
    const iv = setInterval(() => { i = (i + 1) % pasos.length; setMirada(pasos[i]) }, 380)
    const a = Animated.loop(Animated.timing(giro, { toValue: 1, duration: 1400, easing: Easing.linear, useNativeDriver: nativo }))
    a.start()
    return () => { clearInterval(iv); a.stop() }
  }, [pensando, giro])

  // Saludo: brinquito + ladeo + guiño + sonrisa grande.
  const saludar = useCallback(() => {
    if (ocupada.current) return
    ocupada.current = true
    setGuino(true)
    Animated.sequence([
      Animated.timing(salto, { toValue: 1, duration: 160, easing: Easing.out(Easing.quad), useNativeDriver: nativo }),
      Animated.spring(salto, { toValue: 0, friction: 4, tension: 120, useNativeDriver: nativo }),
    ]).start(() => { ocupada.current = false })
    setTimeout(() => setGuino(false), 450)
  }, [salto])

  useEffect(() => { if (toque) saludar() }, [toque, saludar])

  const escala = respira.interpolate({ inputRange: [0, 1], outputRange: [1, 1.045] })
  const sube = salto.interpolate({ inputRange: [0, 1], outputRange: [0, -size * 0.12] })
  const ladea = salto.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '-10deg'] })
  const rota = giro.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] })
  const cerrado = (izq: boolean) => ojosCerrados || (guino && izq)
  const id = `g${size}`

  const cara = (
    <View style={{ width: size, height: size }}>
      {pensando && (
        <Animated.View style={{ position: 'absolute', left: 0, top: 0, width: size, height: size, transform: [{ rotate: rota }] }}>
          <Svg width={size} height={size} viewBox="0 0 100 100">
            <Circle cx={50} cy={50} r={48} stroke="#c9a84c" strokeWidth={3} strokeDasharray="38 18" strokeLinecap="round" fill="none" />
          </Svg>
        </Animated.View>
      )}
      <Animated.View style={{ width: size, height: size, transform: [{ translateY: sube }, { rotate: ladea }, { scale: escala }] }}>
        <Svg width={size} height={size} viewBox="0 0 100 100">
          <LinearGradient id={id} x1="0.15" y1="0" x2="0.85" y2="1">
            <Stop offset="0" stopColor="#fbe7a1" />
            <Stop offset="0.5" stopColor="#e0bb57" />
            <Stop offset="1" stopColor="#b0802a" />
          </LinearGradient>
          <Circle cx={50} cy={50} r={pensando ? 40 : 46} fill={`url(#${id})`} />
          <Ellipse cx={37} cy={28} rx={14} ry={8} fill="#ffffff" opacity={0.28} />
          {/* Ojos (el izquierdo guiña) */}
          <Rect x={33 + mirada} y={cerrado(true) ? 45 : 40} width={8} height={cerrado(true) ? 2 : 12} rx={4} fill={TINTA} />
          <Rect x={59 + mirada} y={cerrado(false) ? 45 : 40} width={8} height={cerrado(false) ? 2 : 12} rx={4} fill={TINTA} />
          {/* Cachetes y boca */}
          <Circle cx={28} cy={60} r={5} fill="#e98a5c" opacity={guino ? 0.55 : 0.35} />
          <Circle cx={72} cy={60} r={5} fill="#e98a5c" opacity={guino ? 0.55 : 0.35} />
          {pensando
            ? <Ellipse cx={50} cy={65} rx={4.5} ry={5.5} stroke={TINTA} strokeWidth={4} fill="none" />
            : <Path d={guino ? 'M35 60 Q50 78 65 60' : 'M38 62 Q50 73 62 62'} stroke={TINTA} strokeWidth={4.5} strokeLinecap="round" fill="none" />}
          {/* El destello de siempre (✦), ahora como detalle */}
          <Path d="M78 12 L80.5 19.5 L88 22 L80.5 24.5 L78 32 L75.5 24.5 L68 22 L75.5 19.5 Z" fill="#fff8dc" />
        </Svg>
      </Animated.View>
    </View>
  )

  if (!interactivo) return cara
  return (
    <Pressable onHoverIn={saludar} onPressIn={saludar} accessibilityLabel="Valeria">
      {cara}
    </Pressable>
  )
}

/** "Valeria" con el "ia" en dorado suave: se lee como nombre y la IA queda insinuada. */
export function NombreValeria({ style, size = 17 }: { style?: StyleProp<TextStyle>; size?: number }) {
  const [listo] = useFonts(FUENTE)
  const fuente = listo ? { fontFamily: 'Outfit-SemiBold' } : { fontWeight: '700' as const }
  return (
    <Text style={[{ color: '#ffffff', fontSize: size, letterSpacing: 0.3 }, fuente, style]}>
      Valer<Text style={{ color: ORO_SUAVE }}>ia</Text>
    </Text>
  )
}

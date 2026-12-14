// ValerIA: avatar y nombre (antes "Valera IA" con un rombo amarillo fijo).
//
// El avatar es propio (SVG, sin imágenes descargadas): una carita dorada que
// respira y parpadea; cuando está pensando mira de lado a lado y un anillo
// gira alrededor. El nombre se escribe "Valer" + "IA" en dorado, en Sora (Google
// Fonts, licencia OFL), para que se lea el juego ValerIA.

import { useEffect, useRef, useState } from 'react'
import { Animated, Easing, Platform, Text, TextStyle, StyleProp, View } from 'react-native'
import Svg, { Circle, Ellipse, LinearGradient, Path, Rect, Stop } from 'react-native-svg'
import { useFonts } from 'expo-font'
import { Sora_700Bold } from '@expo-google-fonts/sora/700Bold'

const ORO = '#c9a84c'
const TINTA = '#0d1b2a'
const nativo = Platform.OS !== 'web'

export function AvatarValeria({ size = 40, pensando = false }: { size?: number; pensando?: boolean }) {
  const respira = useRef(new Animated.Value(0)).current
  const giro = useRef(new Animated.Value(0)).current
  const [ojosCerrados, setOjosCerrados] = useState(false)
  const [mirada, setMirada] = useState(0)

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

  const escala = respira.interpolate({ inputRange: [0, 1], outputRange: [1, 1.045] })
  const rota = giro.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] })
  const altoOjo = ojosCerrados ? 2 : 12
  const yOjo = ojosCerrados ? 45 : 40
  const id = `g${size}`

  return (
    <View style={{ width: size, height: size }}>
      {pensando && (
        <Animated.View style={{ position: 'absolute', inset: 0, width: size, height: size, transform: [{ rotate: rota }] } as any}>
          <Svg width={size} height={size} viewBox="0 0 100 100">
            <Circle cx={50} cy={50} r={48} stroke={ORO} strokeWidth={3} strokeDasharray="38 18" strokeLinecap="round" fill="none" />
          </Svg>
        </Animated.View>
      )}
      <Animated.View style={{ width: size, height: size, transform: [{ scale: escala }] }}>
        <Svg width={size} height={size} viewBox="0 0 100 100">
          <LinearGradient id={id} x1="0.15" y1="0" x2="0.85" y2="1">
            <Stop offset="0" stopColor="#fbe7a1" />
            <Stop offset="0.5" stopColor="#e0bb57" />
            <Stop offset="1" stopColor="#b0802a" />
          </LinearGradient>
          <Circle cx={50} cy={50} r={pensando ? 40 : 46} fill={`url(#${id})`} />
          <Ellipse cx={37} cy={28} rx={14} ry={8} fill="#ffffff" opacity={0.28} />
          {/* Ojos */}
          <Rect x={33 + mirada} y={yOjo} width={8} height={altoOjo} rx={4} fill={TINTA} />
          <Rect x={59 + mirada} y={yOjo} width={8} height={altoOjo} rx={4} fill={TINTA} />
          {/* Cachetes y sonrisa */}
          <Circle cx={28} cy={60} r={5} fill="#e98a5c" opacity={0.35} />
          <Circle cx={72} cy={60} r={5} fill="#e98a5c" opacity={0.35} />
          {pensando
            ? <Ellipse cx={50} cy={65} rx={4.5} ry={5.5} stroke={TINTA} strokeWidth={4} fill="none" />
            : <Path d="M38 62 Q50 73 62 62" stroke={TINTA} strokeWidth={4.5} strokeLinecap="round" fill="none" />}
          {/* El destello de siempre (✦), ahora como detalle */}
          <Path d="M78 12 L80.5 19.5 L88 22 L80.5 24.5 L78 32 L75.5 24.5 L68 22 L75.5 19.5 Z" fill="#fff8dc" />
        </Svg>
      </Animated.View>
    </View>
  )
}

/** "ValerIA" con la "IA" en dorado. */
export function NombreValeria({ style, size = 17 }: { style?: StyleProp<TextStyle>; size?: number }) {
  const [listo] = useFonts({ Sora_700Bold })
  const fuente = listo ? { fontFamily: 'Sora_700Bold' } : { fontWeight: '800' as const }
  return (
    <Text style={[{ color: '#ffffff', fontSize: size, letterSpacing: 0.2 }, fuente, style]}>
      Valer<Text style={{ color: ORO }}>IA</Text>
    </Text>
  )
}

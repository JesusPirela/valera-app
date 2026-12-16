// Página pública de un reel compartido: /reel/<token>. Sin cuenta.
//
// La abre un cliente desde WhatsApp. Muestra el video (URL temporal que firma
// la función reel-publico) y, si quien lo compartió lo eligió, su tarjeta con
// botón de WhatsApp. La vista previa del enlace (portada y título) la arma
// web/reel.php, porque WhatsApp no ejecuta JavaScript.

import { useEffect, useState, createElement } from 'react'
import { View, Text, StyleSheet, ActivityIndicator, Image, TouchableOpacity, Platform, ScrollView, Linking } from 'react-native'
import { useLocalSearchParams } from 'expo-router'
import { supabase } from '../../lib/supabase'

type Datos = {
  titulo?: string; descripcion?: string | null; video?: string; portada?: string | null
  pausado?: boolean; error?: string
  contacto?: { nombre: string; telefono: string | null; foto: string | null } | null
}

const ORO = '#c9a84c'
const NAVY = '#0d1b2a'

function soloDigitos(t: string) {
  const d = t.replace(/\D/g, '')
  return d.length === 10 ? `52${d}` : d
}

export default function ReelPublico() {
  const { token } = useLocalSearchParams<{ token: string }>()
  const [datos, setDatos] = useState<Datos | null>(null)

  useEffect(() => {
    if (!token) return
    supabase.functions.invoke('reel-publico', { body: { token } })
      .then(({ data, error }) => setDatos(data ?? { error: error?.message ?? 'No se pudo cargar el video.' }))
      .catch(() => setDatos({ error: 'No se pudo cargar el video.' }))
  }, [token])

  useEffect(() => {
    if (Platform.OS === 'web' && typeof document !== 'undefined' && datos?.titulo) document.title = `${datos.titulo} · Valera Real Estate`
  }, [datos?.titulo])

  const escribir = () => {
    const c = datos?.contacto
    if (!c?.telefono) return
    const nombre = c.nombre.split(' ')[0]
    const msg = `Hola ${nombre}, vi el video "${datos?.titulo ?? ''}" y me gustaría más información.`
    Linking.openURL(`https://wa.me/${soloDigitos(c.telefono)}?text=${encodeURIComponent(msg)}`)
  }

  return (
    <ScrollView style={s.root} contentContainerStyle={s.cont}>
      <View style={s.marca}>
        <Image source={require('../../assets/logo-recortado.png')} style={s.logo} resizeMode="contain" />
      </View>

      {!datos ? <ActivityIndicator color={ORO} style={{ marginTop: 60 }} />
        : datos.error ? <Text style={s.aviso}>{datos.error}</Text>
        : (
          <View style={s.tarjeta}>
            <View style={s.video}>
              {datos.pausado || !datos.video ? (
                <View style={s.pausa}>
                  {datos.portada ? <Image source={{ uri: datos.portada }} style={StyleSheet.absoluteFill} resizeMode="cover" blurRadius={8} /> : null}
                  <Text style={s.pausaTxt}>Este video no está disponible por ahora.{'\n'}Vuelve a intentarlo en unos días.</Text>
                </View>
              ) : Platform.OS === 'web' ? (
                createElement('video', {
                  src: datos.video, poster: datos.portada ?? undefined, controls: true, playsInline: true,
                  controlsList: 'nodownload', style: { width: '100%', height: '100%', objectFit: 'contain', backgroundColor: '#000' },
                })
              ) : (
                <TouchableOpacity style={s.pausa} onPress={() => datos.video && Linking.openURL(datos.video)}>
                  <Text style={s.pausaTxt}>▶ Ver video</Text>
                </TouchableOpacity>
              )}
            </View>

            <Text style={s.titulo}>{datos.titulo}</Text>
            {datos.descripcion ? <Text style={s.desc}>{datos.descripcion}</Text> : null}

            {datos.contacto && (
              <View style={s.contacto}>
                {datos.contacto.foto
                  ? <Image source={{ uri: datos.contacto.foto }} style={s.foto} />
                  : <View style={[s.foto, s.fotoVacia]}><Text style={s.inicial}>{datos.contacto.nombre.charAt(0).toUpperCase()}</Text></View>}
                <View style={{ flex: 1 }}>
                  <Text style={s.contactoLbl}>Tu asesor</Text>
                  <Text style={s.contactoNombre}>{datos.contacto.nombre}</Text>
                </View>
                {datos.contacto.telefono ? (
                  <TouchableOpacity style={s.wa} onPress={escribir} accessibilityLabel={`Escribirle a ${datos.contacto.nombre} por WhatsApp`}>
                    <Text style={s.waTxt}>WhatsApp</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            )}
          </View>
        )}
      <Text style={s.pie}>Valera Real Estate</Text>
    </ScrollView>
  )
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: NAVY },
  cont: { alignItems: 'center', padding: 16, paddingBottom: 40 },
  marca: { paddingVertical: 10 },
  logo: { width: 150, height: 48 },
  aviso: { color: '#ddd', fontSize: 15, marginTop: 60, textAlign: 'center' },
  tarjeta: { width: '100%', maxWidth: 460 },
  video: { width: '100%', aspectRatio: 9 / 16, maxHeight: 760, backgroundColor: '#000', borderRadius: 16, overflow: 'hidden' },
  pausa: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  pausaTxt: { color: '#fff', fontSize: 15, textAlign: 'center', fontWeight: '600' },
  titulo: { color: '#fff', fontSize: 20, fontWeight: '800', marginTop: 14 },
  desc: { color: '#c7d2dc', fontSize: 14, marginTop: 6, lineHeight: 20 },
  contacto: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 18, backgroundColor: '#1a2d3e', borderRadius: 14, padding: 12, borderWidth: 1, borderColor: '#2a475e' },
  foto: { width: 48, height: 48, borderRadius: 24 },
  fotoVacia: { backgroundColor: ORO, alignItems: 'center', justifyContent: 'center' },
  inicial: { color: NAVY, fontWeight: '800', fontSize: 20 },
  contactoLbl: { color: '#9fb3c4', fontSize: 12 },
  contactoNombre: { color: '#fff', fontSize: 16, fontWeight: '700' },
  wa: { backgroundColor: '#25D366', borderRadius: 10, paddingHorizontal: 14, paddingVertical: 10 },
  waTxt: { color: '#fff', fontWeight: '800' },
  pie: { color: '#5a7a8a', fontSize: 12, marginTop: 24 },
})

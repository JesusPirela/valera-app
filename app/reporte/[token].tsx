// Reporte para el propietario: link secreto que el asesor le comparte al dueño
// para que vea cómo se está moviendo su casa (vistas, cuántas veces se publicó,
// a cuántos clientes se mandó, visitas). No pide sesión: el token no se adivina.
import { useEffect, useState } from 'react'
import { View, Text, ScrollView, ActivityIndicator, StyleSheet, useWindowDimensions } from 'react-native'
import { Image } from 'expo-image'
import { useLocalSearchParams } from 'expo-router'
import { supabase } from '../../lib/supabase'

const TEAL = '#1a6470'

type Datos = {
  propiedad: { codigo: string; titulo: string; precio: number | null; direccion: string | null; estado: string; alta: string; portada: string | null }
  vistas_total: number; vistas_30d: number; vistas_semanas: { semana: string; n: number }[]
  publicaciones: number; asesores_publicando: number
  enviada_a_clientes: number; favoritos: number; quieren_visitar: number
  visitas_agendadas: number; visitas_realizadas: number; actualizado: string
}

const dinero = (n: number | null) => n == null ? 'Precio a consultar' : `$${Number(n).toLocaleString('es-MX')}`
const fecha = (s: string) => new Date(s).toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' })

export default function ReportePropietario() {
  const { token } = useLocalSearchParams<{ token: string }>()
  const [d, setD] = useState<Datos | null>(null)
  const [estado, setEstado] = useState<'cargando' | 'ok' | 'no'>('cargando')
  const { width } = useWindowDimensions()
  const w = Math.min(width - 32, 560)

  useEffect(() => {
    if (!token) return
    supabase.rpc('reporte_propietario_datos', { p_token: String(token) }).then(({ data, error }) => {
      if (error || !data) { setEstado('no'); return }
      setD(data as Datos); setEstado('ok')
    }, () => setEstado('no'))
  }, [token])

  if (estado === 'cargando') return <View style={s.centro}><ActivityIndicator size="large" color={TEAL} /></View>
  if (estado === 'no' || !d) return <View style={s.centro}><Text style={s.sub}>Este reporte no existe o ya no está disponible.</Text></View>

  const max = Math.max(1, ...d.vistas_semanas.map(x => x.n))
  const Dato = ({ n, t, e }: { n: number; t: string; e: string }) => (
    <View style={s.dato}>
      <Text style={s.datoNum}>{e} {Number(n).toLocaleString('es-MX')}</Text>
      <Text style={s.datoTxt}>{t}</Text>
    </View>
  )

  return (
    <ScrollView style={s.page} contentContainerStyle={{ alignItems: 'center', paddingBottom: 60 }}>
      <View style={{ width: w }}>
        <Text style={s.marca}>VALERA REAL ESTATE</Text>
        <Text style={s.titulo}>Reporte de tu propiedad</Text>
        <View style={s.card}>
          {d.propiedad.portada ? <Image source={{ uri: d.propiedad.portada }} style={{ width: '100%', height: 190, borderRadius: 12 }} contentFit="cover" /> : null}
          <Text style={s.propTit}>{d.propiedad.titulo}</Text>
          <Text style={s.sub}>{d.propiedad.codigo} · {dinero(d.propiedad.precio)}</Text>
          {d.propiedad.direccion ? <Text style={s.sub}>{d.propiedad.direccion}</Text> : null}
          <Text style={s.sub}>En promoción desde el {fecha(d.propiedad.alta)}</Text>
        </View>

        <Text style={s.seccion}>Difusión</Text>
        <View style={s.grid}>
          <Dato e="📣" n={d.publicaciones} t="publicaciones en redes y grupos" />
          <Dato e="🧑‍💼" n={d.asesores_publicando} t="asesores la están promoviendo" />
          <Dato e="👀" n={d.vistas_total} t="visitas a su ficha en línea" />
          <Dato e="📅" n={d.vistas_30d} t="visitas a la ficha en los últimos 30 días" />
        </View>

        <Text style={s.seccion}>Interés de clientes</Text>
        <View style={s.grid}>
          <Dato e="📨" n={d.enviada_a_clientes} t="veces enviada a clientes" />
          <Dato e="❤️" n={d.favoritos} t="clientes la marcaron como favorita" />
          <Dato e="🙋" n={d.quieren_visitar} t="clientes pidieron visitarla" />
          <Dato e="🏠" n={d.visitas_realizadas} t={`visitas realizadas (de ${d.visitas_agendadas} agendadas)`} />
        </View>

        {d.vistas_semanas.length ? (
          <>
            <Text style={s.seccion}>Visitas a la ficha por semana</Text>
            <View style={s.card}>
              {d.vistas_semanas.map(x => (
                <View key={x.semana} style={s.barraFila}>
                  <Text style={s.barraEtq}>{new Date(x.semana + 'T12:00:00').toLocaleDateString('es-MX', { day: 'numeric', month: 'short' })}</Text>
                  <View style={s.barraFondo}><View style={[s.barra, { width: `${Math.max(4, (x.n / max) * 100)}%` }]} /></View>
                  <Text style={s.barraNum}>{x.n}</Text>
                </View>
              ))}
            </View>
          </>
        ) : null}

        <Text style={s.pie}>Actualizado al {fecha(d.actualizado)}. Las visitas a la ficha se cuentan desde que se activó este reporte.</Text>
      </View>
    </ScrollView>
  )
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#f4f7f8' },
  centro: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: '#f4f7f8' },
  marca: { marginTop: 28, color: TEAL, fontWeight: '800', letterSpacing: 2, fontSize: 12, textAlign: 'center' },
  titulo: { fontSize: 24, fontWeight: '800', color: '#1d2a30', textAlign: 'center', marginTop: 6, marginBottom: 14 },
  card: { backgroundColor: '#fff', borderRadius: 14, padding: 14, gap: 4 },
  propTit: { fontSize: 17, fontWeight: '800', color: '#1d2a30', marginTop: 10 },
  sub: { color: '#5b6b72', fontSize: 13.5 },
  seccion: { fontSize: 15, fontWeight: '800', color: '#1d2a30', marginTop: 20, marginBottom: 8 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  dato: { backgroundColor: '#fff', borderRadius: 14, padding: 14, flexGrow: 1, flexBasis: '45%' },
  datoNum: { fontSize: 22, fontWeight: '800', color: TEAL },
  datoTxt: { color: '#5b6b72', fontSize: 12.5, marginTop: 2 },
  barraFila: { flexDirection: 'row', alignItems: 'center', gap: 8, marginVertical: 3 },
  barraEtq: { width: 56, color: '#5b6b72', fontSize: 12 },
  barraFondo: { flex: 1, height: 12, backgroundColor: '#e6eef0', borderRadius: 6, overflow: 'hidden' },
  barra: { height: 12, backgroundColor: TEAL, borderRadius: 6 },
  barraNum: { width: 34, textAlign: 'right', color: '#1d2a30', fontWeight: '700', fontSize: 12 },
  pie: { color: '#8a979c', fontSize: 12, textAlign: 'center', marginTop: 22 },
})

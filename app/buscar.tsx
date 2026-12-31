// Buscador público de propiedades (sin sesión). Si el link trae ?a=<asesor>,
// "Me interesa" va al WhatsApp de ese asesor y las fichas llevan sus datos;
// si no, al WhatsApp del bot (campaña "WhatsApp directo"), que lo atiende.
import { useEffect, useMemo, useState } from 'react'
import { View, Text, TextInput, ScrollView, TouchableOpacity, ActivityIndicator, StyleSheet, useWindowDimensions } from 'react-native'
import { Image } from 'expo-image'
import { useLocalSearchParams, router } from 'expo-router'
import { supabase } from '../lib/supabase'
import { thumb } from '../lib/img'
import { abrirChatWhatsApp } from '../lib/whatsapp'
import { matchZonasInteres } from '../lib/zonas-interes'
import { normalizar } from '../lib/texto'

const TEAL = '#1a6470'
type Prop = {
  codigo: string; titulo: string; precio: number | null; direccion: string | null; tipo: string | null
  recamaras: number | null; banos: number | null; m2: number | null; es_constructora: boolean | null
  propiedad_imagenes: { url: string; orden: number }[]; zonas: string[]
}
const TIPOS = [['casa', 'Casa'], ['departamento', 'Departamento'], ['terreno', 'Terreno'], ['local', 'Local']] as const
const TOPES = [1_500_000, 2_000_000, 2_500_000, 3_000_000, 4_000_000, 6_000_000]
const dinero = (n: number | null) => n == null ? 'Precio a consultar' : `$${Number(n).toLocaleString('es-MX')}`
const corto = (n: number) => n >= 1_000_000 ? `${(n / 1_000_000).toString().replace('.', '.')}M` : `${n / 1000}k`

export default function BuscadorPublico() {
  const { a } = useLocalSearchParams<{ a?: string }>()
  const asesorId = a && /^[0-9a-f-]{36}$/i.test(String(a)) ? String(a) : null
  const [props, setProps] = useState<Prop[]>([])
  const [cargando, setCargando] = useState(true)
  const [asesor, setAsesor] = useState<{ nombre: string | null; telefono: string } | null>(null)
  const [telBot, setTelBot] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [tipo, setTipo] = useState<string | null>('casa')
  const [rec, setRec] = useState<number | null>(null)
  const [tope, setTope] = useState<number | null>(null)
  const [zonas, setZonas] = useState<string[]>([])
  const [soloDes, setSoloDes] = useState(false)
  const [mostrar, setMostrar] = useState(24)
  const { width } = useWindowDimensions()
  const w = Math.min(width - 24, 980)
  const cols = w > 760 ? 3 : w > 500 ? 2 : 1
  const cardW = (w - (cols - 1) * 12) / cols

  useEffect(() => {
    supabase.from('propiedades')
      .select('codigo, titulo, precio, direccion, tipo, recamaras, banos, m2, es_constructora, operacion, estado_mx, propiedad_imagenes(url, orden)')
      .eq('estado', 'disponible').eq('es_inventario', false).eq('operacion', 'venta')
      .order('created_at', { ascending: false }).limit(1500)
      .then(({ data }) => {
        const lista = ((data ?? []) as any[])
          .filter(p => !p.estado_mx || /quer/i.test(p.estado_mx))
          .map(p => ({ ...p, zonas: matchZonasInteres(`${p.direccion ?? ''} ${p.titulo ?? ''}`) }))
        setProps(lista); setCargando(false)
      }, () => setCargando(false))
    if (asesorId) {
      supabase.functions.invoke(`bot-campania?asesor_publico=${asesorId}`, { method: 'GET' })
        .then(({ data }) => { if (data?.asesor?.telefono) setAsesor(data.asesor) }, () => {})
    }
    supabase.functions.invoke('bot-campania?whatsapp_publico=1', { method: 'GET' })
      .then(({ data }) => { if (data?.telefono) setTelBot(data.telefono) }, () => {})
  }, [asesorId])

  const conteoZonas = useMemo(() => {
    const c = new Map<string, number>()
    for (const p of props) if (!tipo || p.tipo === tipo) for (const z of p.zonas) c.set(z, (c.get(z) ?? 0) + 1)
    return [...c.entries()].filter(([, n]) => n >= 2).sort((x, y) => y[1] - x[1])
  }, [props, tipo])

  const filtradas = useMemo(() => {
    const t = normalizar(q.trim())
    return props.filter(p =>
      (!tipo || p.tipo === tipo) &&
      (rec == null || (p.recamaras ?? 0) >= rec) &&
      (tope == null || (p.precio != null && p.precio <= tope)) &&
      (!zonas.length || p.zonas.some(z => zonas.includes(z))) &&
      (!soloDes || !!p.es_constructora) &&
      (!t || normalizar(`${p.codigo} ${p.titulo} ${p.direccion ?? ''}`).includes(t)))
  }, [props, q, tipo, rec, tope, zonas, soloDes])

  useEffect(() => { setMostrar(24) }, [q, tipo, rec, tope, zonas, soloDes])

  function meInteresa(p: Prop) {
    const link = `https://valeraapp.valerarealestate.com/ficha/${p.codigo}`
    if (asesor) {
      const nom = asesor.nombre ? ' ' + asesor.nombre.split(/\s+/)[0] : ''
      abrirChatWhatsApp(`https://wa.me/52${asesor.telefono}?text=${encodeURIComponent(`Hola${nom}, vi esta casa en tu buscador y me interesa: ${p.titulo} (${p.codigo}) ${link}`)}`)
    } else if (telBot) {
      abrirChatWhatsApp(`https://wa.me/${telBot}?text=${encodeURIComponent(`Hola, vi la casa ${p.codigo} en su página y me interesa: ${p.titulo} ${link}`)}`)
    } else {
      router.push(`/ficha/${p.codigo}?o=buscador`)
    }
  }
  const abrir = (p: Prop) => router.push(`/ficha/${p.codigo}?o=buscador${asesorId ? `&a=${asesorId}` : ''}`)

  const Chip = ({ txt, on, onPress }: { txt: string; on: boolean; onPress: () => void }) => (
    <TouchableOpacity style={[s.chip, on && s.chipOn]} onPress={onPress}><Text style={[s.chipTxt, on && s.chipTxtOn]}>{txt}</Text></TouchableOpacity>
  )

  return (
    <ScrollView style={s.page} contentContainerStyle={{ alignItems: 'center', paddingBottom: 60 }}>
      <View style={{ width: w }}>
        <Text style={s.marca}>VALERA REAL ESTATE</Text>
        <Text style={s.titulo}>Encuentra tu casa en Querétaro</Text>
        {asesor ? <Text style={s.sub}>Te atiende {asesor.nombre ?? 'tu asesor'}</Text> : null}

        <TextInput style={s.input} value={q} onChangeText={setQ} placeholder="Busca por colonia, fraccionamiento o código (VR-…)" placeholderTextColor="#8a979c" />

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.fila}>
          {TIPOS.map(([k, t]) => <Chip key={k} txt={t} on={tipo === k} onPress={() => setTipo(tipo === k ? null : k)} />)}
          <Chip txt="🏗️ Desarrollos" on={soloDes} onPress={() => setSoloDes(!soloDes)} />
        </ScrollView>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.fila}>
          {[1, 2, 3, 4].map(n => <Chip key={n} txt={`${n}+ rec.`} on={rec === n} onPress={() => setRec(rec === n ? null : n)} />)}
          {TOPES.map(n => <Chip key={n} txt={`Hasta ${corto(n)}`} on={tope === n} onPress={() => setTope(tope === n ? null : n)} />)}
        </ScrollView>
        {conteoZonas.length ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.fila}>
            {conteoZonas.map(([z, n]) => (
              <Chip key={z} txt={`${z} (${n})`} on={zonas.includes(z)} onPress={() => setZonas(v => v.includes(z) ? v.filter(x => x !== z) : [...v, z])} />
            ))}
          </ScrollView>
        ) : null}

        {cargando ? <ActivityIndicator size="large" color={TEAL} style={{ marginTop: 40 }} /> : (
          <>
            <Text style={s.conteo}>{filtradas.length} {filtradas.length === 1 ? 'propiedad' : 'propiedades'}</Text>
            <View style={s.grid}>
              {filtradas.slice(0, mostrar).map(p => {
                const img = [...(p.propiedad_imagenes ?? [])].sort((x, y) => x.orden - y.orden)[0]?.url
                return (
                  <TouchableOpacity key={p.codigo} style={[s.card, { width: cardW }]} onPress={() => abrir(p)} activeOpacity={0.9}>
                    {img ? <Image source={{ uri: thumb(img, { width: 640 }) }} style={s.foto} contentFit="cover" /> : <View style={[s.foto, { backgroundColor: '#dde5e7' }]} />}
                    <View style={{ padding: 12 }}>
                      <Text style={s.precio}>{dinero(p.precio)}</Text>
                      <Text style={s.propTit} numberOfLines={2}>{p.titulo}</Text>
                      <Text style={s.datos}>{[p.recamaras ? `${p.recamaras} rec.` : null, p.banos ? `${p.banos} baños` : null, p.m2 ? `${p.m2} m²` : null].filter(Boolean).join(' · ')}</Text>
                      {p.zonas[0] ? <Text style={s.zona}>📍 {p.zonas.join(', ')}</Text> : null}
                      <TouchableOpacity style={s.boton} onPress={(e: any) => { e?.stopPropagation?.(); meInteresa(p) }}>
                        <Text style={s.botonTxt}>💬 Me interesa</Text>
                      </TouchableOpacity>
                    </View>
                  </TouchableOpacity>
                )
              })}
            </View>
            {filtradas.length > mostrar ? (
              <TouchableOpacity style={s.mas} onPress={() => setMostrar(m => m + 24)}><Text style={s.masTxt}>Ver más</Text></TouchableOpacity>
            ) : null}
          </>
        )}
      </View>
    </ScrollView>
  )
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#f4f7f8' },
  marca: { marginTop: 26, color: TEAL, fontWeight: '800', letterSpacing: 2, fontSize: 12, textAlign: 'center' },
  titulo: { fontSize: 24, fontWeight: '800', color: '#1d2a30', textAlign: 'center', marginTop: 6 },
  sub: { color: '#5b6b72', textAlign: 'center', marginTop: 4 },
  input: { backgroundColor: '#fff', borderRadius: 12, borderWidth: 1, borderColor: '#d5dfe2', paddingHorizontal: 14, paddingVertical: 12, marginTop: 16, fontSize: 15, color: '#1d2a30' },
  fila: { gap: 8, paddingVertical: 8 },
  chip: { borderWidth: 1, borderColor: '#cfd8db', borderRadius: 18, paddingHorizontal: 13, paddingVertical: 7, backgroundColor: '#fff' },
  chipOn: { backgroundColor: TEAL, borderColor: TEAL },
  chipTxt: { color: '#33454c', fontWeight: '600', fontSize: 13 },
  chipTxtOn: { color: '#fff' },
  conteo: { color: '#5b6b72', marginVertical: 8 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  card: { backgroundColor: '#fff', borderRadius: 14, overflow: 'hidden' },
  foto: { width: '100%', height: 190 },
  precio: { fontSize: 18, fontWeight: '800', color: '#1d2a30' },
  propTit: { color: '#33454c', marginTop: 2 },
  datos: { color: '#5b6b72', fontSize: 13, marginTop: 4 },
  zona: { color: TEAL, fontSize: 12.5, marginTop: 4, fontWeight: '600' },
  boton: { marginTop: 10, backgroundColor: TEAL, borderRadius: 10, minHeight: 40, alignItems: 'center', justifyContent: 'center' },
  botonTxt: { color: '#fff', fontWeight: '800' },
  mas: { alignSelf: 'center', marginTop: 18, borderWidth: 1, borderColor: TEAL, borderRadius: 12, paddingHorizontal: 22, paddingVertical: 10 },
  masTxt: { color: TEAL, fontWeight: '800' },
})

// Constructoras, para una inmobiliaria aliada — versión recortada de
// (prospectador)/constructoras.tsx: mismo query (es_constructora=true) y la
// misma idea de agrupar por constructora con su portada, pero sin el split
// Querétaro/Nacional ni el orden personalizado por vistas (eso depende de
// property_views, que es del equipo interno). Reimportar el archivo real tal
// cual no se puede: navega a /(prospectador)/detalle-propiedad, que rebota a
// cualquier aliado de vuelta a (aliado) — aquí se manda a /ficha/[codigo].
import { useCallback, useMemo, useState } from 'react'
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator, TextInput, Platform,
} from 'react-native'
import { useFocusEffect, router } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { supabase } from '../../lib/supabase'
import { useColors } from '../../lib/ThemeContext'
import { ThumbImage } from '../../components/ThumbImage'
import { normalizar } from '../../lib/texto'

type Modelo = {
  id: string; codigo: string | null; titulo: string; precio: number | null
  nombre_constructora: string | null
  propiedad_imagenes: { url: string; thumb_url: string | null; orden: number }[]
}
type ConstructoraInfo = { nombre: string; imagen_portada: string | null }
const SIN_CONSTRUCTORA = 'Sin constructora'

function money(precio: number | null) {
  return precio == null ? 'Precio a consultar' : `$${precio.toLocaleString('es-MX')} MXN`
}

export default function AliadoConstructoras() {
  const c = useColors()
  const [modelos, setModelos] = useState<Modelo[]>([])
  const [info, setInfo] = useState<ConstructoraInfo[]>([])
  const [cargando, setCargando] = useState(true)
  const [busca, setBusca] = useState('')
  const [abiertas, setAbiertas] = useState<Record<string, boolean>>({})

  const cargar = useCallback(async () => {
    const [{ data: props }, { data: ci }] = await Promise.all([
      supabase.from('propiedades')
        .select('id, codigo, titulo, precio, nombre_constructora, propiedad_imagenes(url, thumb_url, orden)')
        .eq('es_constructora', true).eq('es_inventario', false).eq('estado', 'disponible')
        .order('nombre_constructora', { ascending: true, nullsFirst: false }),
      supabase.from('constructoras').select('nombre, imagen_portada'),
    ])
    setModelos((props ?? []) as Modelo[])
    setInfo((ci ?? []) as ConstructoraInfo[])
    setCargando(false)
  }, [])

  useFocusEffect(useCallback(() => { cargar() }, [cargar]))

  const portadaMap = useMemo(() => {
    const m = new Map<string, string>()
    for (const x of info) if (x.imagen_portada) m.set(x.nombre, x.imagen_portada)
    return m
  }, [info])

  const grupos = useMemo(() => {
    const q = normalizar(busca.trim())
    const filtrados = modelos.filter(m => {
      if (!q) return true
      return normalizar(m.nombre_constructora).includes(q) || normalizar(m.titulo).includes(q) || normalizar(m.codigo).includes(q)
    })
    const mapa = new Map<string, Modelo[]>()
    for (const m of filtrados) {
      const nombre = m.nombre_constructora?.trim() || SIN_CONSTRUCTORA
      if (!mapa.has(nombre)) mapa.set(nombre, [])
      mapa.get(nombre)!.push(m)
    }
    return Array.from(mapa.entries())
      .map(([nombre, ms]) => ({ nombre, modelos: ms }))
      .sort((a, b) => b.modelos.length - a.modelos.length)
  }, [modelos, busca])

  if (cargando) {
    return <View style={s.centro}><ActivityIndicator size="large" color={c.text} /></View>
  }

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <View style={[s.header, { borderBottomColor: c.border }]}>
        <TouchableOpacity onPress={() => router.canGoBack() ? router.back() : router.replace('/(aliado)/catalogo')}>
          <Ionicons name="arrow-back" size={22} color={c.text} />
        </TouchableOpacity>
        <Text style={[s.headerTitulo, { color: c.text }]}>Constructoras</Text>
      </View>

      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
        <Text style={[s.sub, { color: c.textSub }]}>
          {grupos.reduce((n, g) => n + g.modelos.length, 0)} modelos · {grupos.length} constructoras
        </Text>
        <View style={[s.busca, { borderColor: c.border, backgroundColor: c.card }]}>
          <Ionicons name="search-outline" size={16} color={c.textSub} />
          <TextInput
            style={[s.buscaInp, { color: c.text }]}
            value={busca} onChangeText={setBusca}
            placeholder="Buscar constructora o modelo…" placeholderTextColor={c.placeholder}
          />
        </View>

        {grupos.length === 0 ? (
          <Text style={[s.sub, { color: c.textSub, textAlign: 'center', marginTop: 30 }]}>Sin resultados.</Text>
        ) : grupos.map(g => {
          const abierta = abiertas[g.nombre] ?? busca.trim().length > 0
          const portada = portadaMap.get(g.nombre) ?? g.modelos[0]?.propiedad_imagenes?.[0]?.thumb_url ?? g.modelos[0]?.propiedad_imagenes?.[0]?.url ?? null
          const precios = g.modelos.map(m => m.precio).filter((p): p is number => p != null)
          const desde = precios.length > 0 ? Math.min(...precios) : null
          return (
            <View key={g.nombre} style={[s.card, { backgroundColor: c.card, borderColor: c.border }]}>
              <TouchableOpacity activeOpacity={0.9} onPress={() => setAbiertas(st => ({ ...st, [g.nombre]: !abierta }))}>
                <View style={s.imgWrap}>
                  {portada
                    ? <ThumbImage url={portada} style={s.img} resizeMode="cover" />
                    : <View style={[s.img, s.imgPh]}><Text style={{ fontSize: 36 }}>🏗️</Text></View>}
                  <View style={s.overlay} />
                  <Text style={s.nombreOverlay} numberOfLines={1}>{g.nombre}</Text>
                </View>
                <View style={s.filaInfo}>
                  <Text style={[s.metaTxt, { color: c.textSub }]}>{g.modelos.length} modelo{g.modelos.length === 1 ? '' : 's'}</Text>
                  {desde != null && <Text style={{ fontSize: 12.5, color: c.text, fontWeight: '800' }}>Desde {money(desde)}</Text>}
                  <Ionicons name={abierta ? 'chevron-up' : 'chevron-down'} size={16} color={c.textSub} />
                </View>
              </TouchableOpacity>
              {abierta && g.modelos.map(m => {
                const img = m.propiedad_imagenes?.[0]
                return (
                  <TouchableOpacity
                    key={m.id}
                    style={[s.modeloFila, { borderTopColor: c.border }]}
                    onPress={() => m.codigo && router.push(`/ficha/${m.codigo}` as any)}
                  >
                    {img
                      ? <ThumbImage url={img.thumb_url ?? img.url} style={s.modeloImg} resizeMode="cover" />
                      : <View style={[s.modeloImg, { backgroundColor: c.border }]} />}
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={[s.modeloTitulo, { color: c.text }]} numberOfLines={1}>{m.titulo}</Text>
                      <Text style={[s.metaTxt, { color: c.textSub }]}>{money(m.precio)}</Text>
                    </View>
                  </TouchableOpacity>
                )
              })}
            </View>
          )
        })}
      </ScrollView>
    </View>
  )
}

const s = StyleSheet.create({
  centro: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  header: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingHorizontal: 16, paddingTop: Platform.OS === 'web' ? 16 : 50, paddingBottom: 14, borderBottomWidth: 1,
  },
  headerTitulo: { fontSize: 17, fontWeight: '800' },
  sub: { fontSize: 12.5, marginBottom: 10 },
  busca: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 10, paddingHorizontal: 11, paddingVertical: 9, marginBottom: 14 },
  buscaInp: { flex: 1, fontSize: 14, padding: 0 },

  card: { borderWidth: 1, borderRadius: 14, overflow: 'hidden', marginBottom: 12 },
  imgWrap: { position: 'relative', height: 110 },
  img: { width: '100%', height: '100%' },
  imgPh: { backgroundColor: '#e8f0f0', alignItems: 'center', justifyContent: 'center' },
  overlay: { position: 'absolute', bottom: 0, left: 0, right: 0, height: 44, backgroundColor: 'rgba(0,0,0,0.45)' },
  nombreOverlay: { position: 'absolute', bottom: 10, left: 12, right: 12, color: '#fff', fontWeight: '800', fontSize: 15 },
  filaInfo: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12 },
  metaTxt: { fontSize: 12.5, flex: 1 },
  modeloFila: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, borderTopWidth: 1 },
  modeloImg: { width: 48, height: 40, borderRadius: 7 },
  modeloTitulo: { fontSize: 13.5, fontWeight: '700' },
})

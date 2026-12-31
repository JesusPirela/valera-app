// Página de enlaces del asesor (para la bio de Instagram/TikTok): su foto, su
// WhatsApp, el buscador con sus datos y las casas destacadas.
import { useEffect, useState } from 'react'
import { View, Text, ScrollView, TouchableOpacity, ActivityIndicator, StyleSheet, useWindowDimensions, Linking } from 'react-native'
import { Image } from 'expo-image'
import { useLocalSearchParams, router } from 'expo-router'
import { supabase } from '../../lib/supabase'
import { thumb } from '../../lib/img'
import { abrirChatWhatsApp } from '../../lib/whatsapp'

const TEAL = '#1a6470'
type Asesor = { nombre: string | null; telefono: string; avatar_url: string | null }
type Pagina = { titulo: string | null; bio: string | null; links: { texto: string; url: string }[]; destacadas: string[] }
type Prop = { codigo: string; titulo: string; precio: number | null; propiedad_imagenes: { url: string; orden: number }[] }
const dinero = (n: number | null) => n == null ? 'Precio a consultar' : `$${Number(n).toLocaleString('es-MX')}`

export default function EnlacesAsesor() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const valido = !!id && /^[0-9a-f-]{36}$/i.test(String(id))
  const [asesor, setAsesor] = useState<Asesor | null>(null)
  const [estado, setEstado] = useState<'cargando' | 'ok' | 'no'>('cargando')
  const [props, setProps] = useState<Prop[]>([])
  const [pagina, setPagina] = useState<Pagina | null>(null)
  const { width } = useWindowDimensions()
  const w = Math.min(width - 32, 520)

  useEffect(() => {
    if (!valido) { setEstado('no'); return }
    supabase.functions.invoke(`bot-campania?asesor_publico=${id}&pagina=1`, { method: 'GET' })
      .then(async ({ data }) => {
        if (!data?.asesor?.telefono) { setEstado('no'); return }
        setAsesor(data.asesor); setPagina(data.pagina ?? null); setEstado('ok')
        const elegidas: string[] = data.pagina?.destacadas ?? []
        // Las casas que escogió el asesor (en su orden); si no escogió, las destacadas.
        let q = supabase.from('propiedades').select('codigo, titulo, precio, propiedad_imagenes(url, orden)')
          .eq('estado', 'disponible').eq('es_inventario', false)
        q = elegidas.length ? q.in('codigo', elegidas) : q.eq('destacada', true).eq('operacion', 'venta').order('created_at', { ascending: false }).limit(6)
        const { data: ps } = await q
        const lista = (ps ?? []) as Prop[]
        if (elegidas.length) lista.sort((a, b) => elegidas.indexOf(a.codigo) - elegidas.indexOf(b.codigo))
        setProps(lista)
      }, () => setEstado('no'))
  }, [id])

  if (estado === 'cargando') return <View style={s.centro}><ActivityIndicator size="large" color={TEAL} /></View>
  if (estado === 'no' || !asesor) return <View style={s.centro}><Text style={s.sub}>Esta página no está disponible.</Text></View>

  const nom = asesor.nombre ?? 'Tu asesor'
  const wa = () => abrirChatWhatsApp(`https://wa.me/52${asesor.telefono}?text=${encodeURIComponent(`Hola ${nom.split(/\s+/)[0]}, vi tu página y quiero información sobre casas.`)}`)
  const Boton = ({ txt, onPress, principal }: { txt: string; onPress: () => void; principal?: boolean }) => (
    <TouchableOpacity style={[s.boton, principal && s.botonMain]} onPress={onPress} activeOpacity={0.85}>
      <Text style={[s.botonTxt, principal && { color: '#fff' }]}>{txt}</Text>
    </TouchableOpacity>
  )

  return (
    <ScrollView style={s.page} contentContainerStyle={{ alignItems: 'center', paddingBottom: 60 }}>
      <View style={{ width: w, alignItems: 'center' }}>
        {asesor.avatar_url
          ? <Image source={{ uri: asesor.avatar_url }} style={s.avatar} contentFit="cover" />
          : <View style={[s.avatar, s.avatarVacio]}><Text style={s.inicial}>{nom.charAt(0).toUpperCase()}</Text></View>}
        <Text style={s.nombre}>{nom}</Text>
        <Text style={s.sub}>{pagina?.titulo || 'Asesor inmobiliario · Valera Real Estate'}</Text>
        {pagina?.bio ? <Text style={s.bio}>{pagina.bio}</Text> : null}

        <View style={{ width: '100%', gap: 10, marginTop: 20 }}>
          <Boton principal txt="💬 Escríbeme por WhatsApp" onPress={wa} />
          <Boton txt="🔎 Ver todas las casas" onPress={() => router.push(`/buscar?a=${id}`)} />
          <Boton txt="📞 Llamarme" onPress={() => Linking.openURL(`tel:+52${asesor.telefono}`)} />
          {(pagina?.links ?? []).map((l, i) => (
            <Boton key={i} txt={l.texto || l.url.replace(/^https:\/\/(www\.)?/, '')} onPress={() => Linking.openURL(l.url)} />
          ))}
        </View>

        {props.length ? (
          <>
            <Text style={s.seccion}>{pagina?.destacadas?.length ? 'Casas que te recomiendo' : 'Casas destacadas'}</Text>
            <View style={{ width: '100%', gap: 12 }}>
              {props.map(p => {
                const img = [...(p.propiedad_imagenes ?? [])].sort((a, b) => a.orden - b.orden)[0]?.url
                return (
                  <TouchableOpacity key={p.codigo} style={s.card} onPress={() => router.push(`/ficha/${p.codigo}?a=${id}&o=enlaces`)} activeOpacity={0.9}>
                    {img ? <Image source={{ uri: thumb(img, { width: 640 }) }} style={s.foto} contentFit="cover" /> : null}
                    <View style={{ padding: 12 }}>
                      <Text style={s.precio}>{dinero(p.precio)}</Text>
                      <Text style={s.propTit} numberOfLines={2}>{p.titulo}</Text>
                    </View>
                  </TouchableOpacity>
                )
              })}
            </View>
          </>
        ) : null}
        <Text style={s.pie}>Valera Real Estate · Querétaro</Text>
      </View>
    </ScrollView>
  )
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#f4f7f8' },
  centro: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: '#f4f7f8' },
  avatar: { width: 110, height: 110, borderRadius: 55, marginTop: 36 },
  avatarVacio: { backgroundColor: TEAL, alignItems: 'center', justifyContent: 'center' },
  inicial: { color: '#fff', fontSize: 44, fontWeight: '800' },
  nombre: { fontSize: 22, fontWeight: '800', color: '#1d2a30', marginTop: 12, textAlign: 'center' },
  sub: { color: '#5b6b72', marginTop: 2, textAlign: 'center' },
  bio: { color: '#33454c', marginTop: 10, textAlign: 'center', lineHeight: 20 },
  boton: { backgroundColor: '#fff', borderRadius: 14, minHeight: 52, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#d5dfe2' },
  botonMain: { backgroundColor: '#25a244', borderColor: '#25a244' },
  botonTxt: { fontWeight: '800', fontSize: 15, color: '#1d2a30' },
  seccion: { alignSelf: 'flex-start', fontSize: 16, fontWeight: '800', color: '#1d2a30', marginTop: 26, marginBottom: 10 },
  card: { backgroundColor: '#fff', borderRadius: 14, overflow: 'hidden' },
  foto: { width: '100%', height: 180 },
  precio: { fontSize: 17, fontWeight: '800', color: '#1d2a30' },
  propTit: { color: '#33454c', marginTop: 2 },
  pie: { color: '#8a979c', fontSize: 12, marginTop: 26 },
})

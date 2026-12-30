import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Modal, View, Text, TouchableOpacity, StyleSheet, AppState } from 'react-native'
import { router, usePathname } from 'expo-router'
import { Image } from 'expo-image'
import { Ionicons } from '@expo/vector-icons'
import { supabase } from '../lib/supabase'
import { getUsuarioActual } from '../lib/sesion'
import { thumb } from '../lib/img'
import { abrirChatWhatsApp } from '../lib/whatsapp'
import { registrarContacto } from '../lib/gamification'
import { linkWhatsApp, mensajeReactivar, precioCorto, primerNombre } from '../lib/mensajes-cliente'
import { popupPospuesto } from '../lib/posponer'
import BotonesPosponer from './BotonesPosponer'

// "Oportunidad para reactivar": cuando entra una propiedad que le queda a un
// cliente DORMIDO (3 semanas sin contacto, o en "no contesta"), el servidor
// (alertas-match-clientes) deja un aviso reactivar_cliente. Aquí sale como
// popup, no escondido en la lista, porque es el mejor momento para volver a
// escribirle a alguien que se estaba enfriando.
//
// "Escribirle" abre su WhatsApp con el mensaje listo (propiedad + liga),
// cuenta como contacto y marca el aviso como atendido. Si hay varias, van
// una tras otra. "Más tarde" / "No molestar hoy" lo silencian de verdad.

const DIAS = 7

type Oportunidad = {
  id: string
  mensaje: string
  propiedad_id: string
  cliente_id: string
  cliente: { nombre: string | null; telefono: string | null } | null
  prop: { codigo: string | null; titulo: string | null; precio: number | null; operacion: string | null; foto: string | null } | null
}

export default function PopupReactivar() {
  const pathname = usePathname()
  const [lista, setLista] = useState<Oportunidad[]>([])
  const [visible, setVisible] = useState(false)
  const revisando = useRef(false)

  const revisar = useCallback(async () => {
    if (revisando.current) return
    revisando.current = true
    try {
      if (await popupPospuesto('reactivar')) return
      const { data: { user } } = await getUsuarioActual()
      if (!user) return
      const { data: avisos } = await supabase.from('notificaciones')
        .select('id, mensaje, propiedad_id, cliente_id')
        .eq('user_id', user.id).eq('tipo', 'reactivar_cliente').eq('leida', false)
        .gte('created_at', new Date(Date.now() - DIAS * 86400_000).toISOString())
        .order('created_at', { ascending: false }).limit(5)
      const filas = ((avisos ?? []) as any[]).filter(a => a.propiedad_id && a.cliente_id)
      if (!filas.length) { setVisible(false); return }
      const idsProp = [...new Set(filas.map(a => a.propiedad_id as string))]
      const idsCli = [...new Set(filas.map(a => a.cliente_id as string))]
      const [{ data: ps }, { data: fotos }, { data: cs }] = await Promise.all([
        supabase.from('propiedades').select('id, codigo, titulo, precio, operacion').in('id', idsProp),
        supabase.from('propiedad_imagenes').select('propiedad_id, url, thumb_url, orden').in('propiedad_id', idsProp).order('orden', { nullsFirst: false }),
        supabase.from('clientes').select('id, nombre, telefono').in('id', idsCli),
      ])
      const foto = new Map<string, string>()
      for (const f of (fotos ?? []) as any[]) if (!foto.has(f.propiedad_id)) foto.set(f.propiedad_id, f.thumb_url ?? f.url)
      const prop = new Map(((ps ?? []) as any[]).map(p => [p.id, { ...p, precio: p.precio != null ? Number(p.precio) : null, foto: foto.get(p.id) ?? null }]))
      const cli = new Map(((cs ?? []) as any[]).map(c => [c.id, c]))
      // Sin cliente visible (se reasignó o se borró) no hay a quién escribirle.
      const ops = filas
        .map(a => ({ ...a, prop: prop.get(a.propiedad_id) ?? null, cliente: cli.get(a.cliente_id) ?? null }))
        .filter(o => o.cliente && o.prop) as Oportunidad[]
      setLista(ops)
      setVisible(ops.length > 0)
    } catch {
      // Es un aviso: si falla, no estorba.
    } finally {
      revisando.current = false
    }
  }, [])

  useEffect(() => {
    revisar()
    const sub = AppState.addEventListener('change', st => { if (st === 'active') revisar() })
    return () => sub.remove()
  }, [revisar])

  const actual = lista[0]

  function siguiente() {
    setLista(l => {
      const resto = l.slice(1)
      if (!resto.length) setVisible(false)
      return resto
    })
  }

  async function escribir() {
    if (!actual) return
    const { data: { user } } = await getUsuarioActual()
    supabase.from('notificaciones').update({ leida: true }).eq('id', actual.id).then(undefined, () => {})
    if (user) registrarContacto(user.id, actual.cliente_id, 'whatsapp').catch(() => {})
    abrirChatWhatsApp(linkWhatsApp(actual.cliente?.telefono, mensajeReactivar(actual.cliente?.nombre ?? null, actual.prop!)))
    siguiente()
  }

  function verPropiedad() {
    if (!actual) return
    setVisible(false)
    router.push(`/(prospectador)/detalle-propiedad?id=${actual.propiedad_id}`)
  }

  // No taparle la pantalla de avisos, donde ya ve lo mismo con sus botones.
  if (pathname.includes('notificaciones')) return null
  if (!visible || !actual) return null

  const nombre = primerNombre(actual.cliente?.nombre) || 'tu cliente'
  const p = actual.prop!
  const precio = precioCorto(p.precio)

  return (
    <Modal transparent visible animationType="fade" onRequestClose={() => setVisible(false)}>
      <View style={st.overlay}>
        <View style={st.card}>
          <View style={st.iconWrap}><Text style={{ fontSize: 28 }}>🔥</Text></View>
          <Text style={st.title}>Oportunidad para reactivar a {nombre}</Text>
          <Text style={st.body}>{actual.mensaje}</Text>

          <TouchableOpacity style={st.prop} onPress={verPropiedad} activeOpacity={0.85}>
            {p.foto ? (
              <Image source={{ uri: thumb(p.foto, { width: 200 }) }} style={st.foto} contentFit="cover" />
            ) : (
              <View style={[st.foto, st.fotoVacia]}><Text style={{ fontSize: 22 }}>🏡</Text></View>
            )}
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={st.propTitulo} numberOfLines={2}>{(p.titulo ?? '').trim() || p.codigo}</Text>
              <Text style={st.propMeta} numberOfLines={1}>
                {[p.codigo, precio && `${precio}${p.operacion === 'renta' ? ' al mes' : ''}`].filter(Boolean).join(' · ')}
              </Text>
              <Text style={st.propVer}>Ver propiedad ›</Text>
            </View>
          </TouchableOpacity>

          <TouchableOpacity style={st.btnPrim} onPress={escribir} activeOpacity={0.85}>
            <Ionicons name="logo-whatsapp" size={17} color="#fff" />
            <Text style={st.btnPrimTxt}>Escribirle a {nombre}</Text>
          </TouchableOpacity>
          <Text style={st.nota}>Se abre tu WhatsApp con el mensaje listo; lo puedes cambiar antes de mandarlo.</Text>

          {lista.length > 1 && (
            <TouchableOpacity onPress={siguiente} style={st.btnGhost}>
              <Text style={st.btnGhostTxt}>Ver la siguiente ({lista.length - 1} más)</Text>
            </TouchableOpacity>
          )}
          {/* Tarjeta blanca fija (no sigue el tema): el color va a mano. */}
          <BotonesPosponer popup="reactivar" color="#9a3412" onPospuesto={() => setVisible(false)} />
        </View>
      </View>
    </Modal>
  )
}

const st = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center', padding: 24 },
  card: { width: '100%', maxWidth: 400, backgroundColor: '#fff', borderRadius: 20, padding: 22, alignItems: 'center' },
  iconWrap: { width: 58, height: 58, borderRadius: 29, backgroundColor: '#ffedd5', alignItems: 'center', justifyContent: 'center', marginBottom: 10 },
  title: { fontSize: 19, fontWeight: '800', color: '#9a3412', textAlign: 'center' },
  body: { fontSize: 13.5, color: '#555', textAlign: 'center', marginTop: 6, marginBottom: 14, lineHeight: 19 },
  prop: { alignSelf: 'stretch', flexDirection: 'row', gap: 12, alignItems: 'center', backgroundColor: '#fff7ed', borderRadius: 12, padding: 10, marginBottom: 14 },
  foto: { width: 72, height: 72, borderRadius: 10, backgroundColor: '#fed7aa' },
  fotoVacia: { alignItems: 'center', justifyContent: 'center' },
  propTitulo: { fontSize: 14, fontWeight: '700', color: '#431407' },
  propMeta: { fontSize: 12.5, color: '#9a3412', marginTop: 2 },
  propVer: { fontSize: 12.5, color: '#c2410c', fontWeight: '700', marginTop: 4 },
  btnPrim: { alignSelf: 'stretch', flexDirection: 'row', gap: 8, backgroundColor: '#25a244', borderRadius: 12, paddingVertical: 13, alignItems: 'center', justifyContent: 'center' },
  btnPrimTxt: { color: '#fff', fontSize: 15, fontWeight: '800' },
  nota: { fontSize: 11.5, color: '#888', textAlign: 'center', marginTop: 6 },
  btnGhost: { paddingVertical: 10, marginTop: 2 },
  btnGhostTxt: { color: '#c2410c', fontSize: 13.5, fontWeight: '700' },
})

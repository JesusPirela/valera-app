// Popup "Este cliente requiere atención": sale cuando el bot de campañas ya no
// supo cómo seguir (o el cliente pidió una persona) y le dijo al cliente que
// lo va a contactar su asesor. Lee las notificaciones sin leer que el bot deja
// con el título "🚨 Requiere atención". Tocar "Atender" la marca leída y abre
// la plática; "Más tarde" lo calla 30 minutos.
import { useCallback, useEffect, useRef, useState } from 'react'
import { Modal, View, Text, TouchableOpacity, StyleSheet, AppState } from 'react-native'
import { router, usePathname } from 'expo-router'
import { supabase } from '../lib/supabase'
import { getUsuarioActual } from '../lib/sesion'
import { popupPospuesto, posponerPopup } from '../lib/posponer'

export const TITULO_ATENCION = '🚨 Requiere atención'
type Aviso = { id: string; mensaje: string | null; accion_url: string | null }

export default function PopupAtencionBot() {
  const pathname = usePathname()
  const [avisos, setAvisos] = useState<Aviso[]>([])
  const revisando = useRef(false)

  const revisar = useCallback(async () => {
    if (revisando.current) return
    revisando.current = true
    try {
      if (await popupPospuesto('atencion-bot')) return
      const { data: { user } } = await getUsuarioActual()
      if (!user) return
      const desde = new Date(Date.now() - 3 * 86400_000).toISOString()
      const { data } = await supabase.from('notificaciones').select('id, mensaje, accion_url')
        .eq('user_id', user.id).eq('leida', false).like('titulo', `${TITULO_ATENCION}%`)
        .gte('created_at', desde).order('created_at', { ascending: false }).limit(10)
      setAvisos((data ?? []) as Aviso[])
    } catch { /* es un aviso, no crítico */ } finally { revisando.current = false }
  }, [])

  useEffect(() => {
    revisar()
    const sub = AppState.addEventListener('change', st => { if (st === 'active') revisar() })
    const t = setInterval(revisar, 60_000)
    const ch = supabase.channel('atencion-bot-popup')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notificaciones' }, payload => {
        const row = payload.new as { titulo?: string }
        if (row?.titulo?.startsWith(TITULO_ATENCION)) setTimeout(revisar, 500)
      })
      .subscribe()
    return () => { sub.remove(); clearInterval(t); supabase.removeChannel(ch) }
  }, [revisar])

  async function atender(a: Aviso) {
    await supabase.from('notificaciones').update({ leida: true }).eq('id', a.id)
    setAvisos(v => v.filter(x => x.id !== a.id))
    if (a.accion_url) router.push(a.accion_url as any)
  }
  async function masTarde() {
    await posponerPopup('atencion-bot', 30)
    setAvisos([])
  }

  if (pathname.includes('platica-bot') || avisos.length === 0) return null
  return (
    <Modal transparent visible animationType="fade" onRequestClose={masTarde}>
      <View style={s.overlay}>
        <View style={s.card}>
          <View style={s.icono}><Text style={{ fontSize: 30 }}>🚨</Text></View>
          <Text style={s.titulo}>{avisos.length === 1 ? 'Un cliente requiere tu atención' : `${avisos.length} clientes requieren tu atención`}</Text>
          <Text style={s.cuerpo}>El bot ya no supo cómo seguir y le dijo que lo vas a contactar tú. Escríbele lo antes posible.</Text>
          <View style={s.lista}>
            {avisos.slice(0, 4).map(a => (
              <TouchableOpacity key={a.id} style={s.item} onPress={() => atender(a)} activeOpacity={0.8}>
                <Text style={s.itemTxt} numberOfLines={3}>{a.mensaje}</Text>
                <Text style={s.itemBtn}>Atender ›</Text>
              </TouchableOpacity>
            ))}
            {avisos.length > 4 && <Text style={s.mas}>y {avisos.length - 4} más…</Text>}
          </View>
          <TouchableOpacity style={s.btn} onPress={() => atender(avisos[0])} activeOpacity={0.85}>
            <Text style={s.btnTxt}>💬 Atender ahora</Text>
          </TouchableOpacity>
          <TouchableOpacity style={{ paddingVertical: 10, marginTop: 4 }} onPress={masTarde}>
            <Text style={{ color: '#7f1d1d', fontSize: 13.5, fontWeight: '600' }}>Más tarde (30 min)</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  )
}

const s = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center', padding: 24 },
  card: { width: '100%', maxWidth: 400, backgroundColor: '#fff', borderRadius: 20, padding: 22, alignItems: 'center' },
  icono: { width: 62, height: 62, borderRadius: 31, backgroundColor: '#fee2e2', alignItems: 'center', justifyContent: 'center', marginBottom: 10 },
  titulo: { fontSize: 19, fontWeight: '800', color: '#991b1b', textAlign: 'center' },
  cuerpo: { fontSize: 13.5, color: '#555', textAlign: 'center', marginTop: 6, marginBottom: 12 },
  lista: { alignSelf: 'stretch', gap: 8, marginBottom: 14 },
  item: { backgroundColor: '#fef2f2', borderRadius: 12, padding: 12, flexDirection: 'row', alignItems: 'center', gap: 8 },
  itemTxt: { flex: 1, fontSize: 13, color: '#450a0a', fontWeight: '600' },
  itemBtn: { color: '#b91c1c', fontWeight: '800', fontSize: 13 },
  mas: { fontSize: 12, color: '#b91c1c', textAlign: 'center' },
  btn: { alignSelf: 'stretch', backgroundColor: '#dc2626', borderRadius: 12, paddingVertical: 13, alignItems: 'center' },
  btnTxt: { color: '#fff', fontSize: 15, fontWeight: '800' },
})

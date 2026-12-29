import React, { useEffect, useRef, useState, useCallback } from 'react'
import { Modal, View, Text, TouchableOpacity, StyleSheet, AppState } from 'react-native'
import { router, usePathname } from 'expo-router'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { supabase } from '../lib/supabase'
import { getUsuarioActual } from '../lib/sesion'
import BotonesPosponer from './BotonesPosponer'
import { popupPospuesto, reactivarPopup } from '../lib/posponer'
import { useQueryClient } from '@tanstack/react-query'
import { TITULO_LEAD, HORAS_NUEVO, LEADS_NUEVOS_KEY } from '../lib/leads-nuevos'

const SEEN_KEY = 'lc_seen_v1'
// Solo insiste con leads llegados en los últimos 14 días para no revivir la
// bandeja histórica completa la primera vez.
const DIAS = 14

type Nuevo = { id: string; nombre: string; zona_busqueda: string | null; presupuesto: string | null; clave: string; detalle?: string | null }

/**
 * Popup insistente: cuando al asesor le asignan clientes de campaña nuevos
 * (origen "Campaña FB") que aún no ha abierto, salta un modal que lo interrumpe
 * para que los atienda lo antes posible. Deja de insistir cuando abre la tabla
 * de Leads de campaña (que los marca como vistos).
 */
export default function PopupLeadsCampania() {
  const pathname = usePathname()
  const qc = useQueryClient()
  const [nuevos, setNuevos] = useState<Nuevo[]>([])
  const [visible, setVisible] = useState(false)
  // Antes esto era un useRef: el "Después" duraba lo que durara la pestaña
  // abierta y el popup volvía a salir al recargar. Ahora el posponer vive en
  // el almacenamiento del navegador con la fecha en que vuelve.
  const revisandoRef = useRef(false)

  const revisar = useCallback(async () => {
    if (revisandoRef.current) return
    revisandoRef.current = true
    try {
      if (await popupPospuesto('leads-campania')) return
      const { data: { user } } = await getUsuarioActual()
      if (!user) return
      const desde = new Date(Date.now() - DIAS * 86400_000).toISOString()
      const { data } = await supabase
        .from('clientes')
        .select('id, nombre, zona_busqueda, presupuesto')
        .eq('es_lead_campania', true)
        .eq('enviado_crm', false)
        .eq('responsable_id', user.id)
        .is('eliminado_at', null)
        .gte('created_at', desde)
        .order('created_at', { ascending: false })
      // También los que le PASARON (del bot, del reparto o a mano), aunque la
      // ficha sea vieja: cada aviso "📥 Nuevo en tu CRM de Leads" sale una vez.
      const desdeN = new Date(Date.now() - HORAS_NUEVO * 3600_000).toISOString()
      const { data: notifs } = await supabase.from('notificaciones').select('id, cliente_id, titulo')
        .eq('user_id', user.id).eq('leida', false).like('titulo', `${TITULO_LEAD}%`).gte('created_at', desdeN)
        .order('created_at', { ascending: false }).limit(50)
      const raw = await AsyncStorage.getItem(SEEN_KEY)
      const seen: string[] = raw ? JSON.parse(raw) : []
      const seenSet = new Set(seen)
      const lista: Nuevo[] = (data ?? []).filter(d => !seenSet.has(d.id)).map(d => ({ ...d, clave: d.id }))
      const porNotif = ((notifs ?? []) as { id: string; cliente_id: string | null; titulo: string }[])
        .filter(n => n.cliente_id && !seenSet.has(`n:${n.id}`) && !lista.some(x => x.id === n.cliente_id))
      if (porNotif.length) {
        const { data: cls } = await supabase.from('clientes').select('id, nombre, zona_busqueda, presupuesto').in('id', porNotif.map(n => n.cliente_id!))
        for (const n of porNotif) {
          const c = (cls ?? []).find(x => x.id === n.cliente_id)
          if (c && !lista.some(x => x.id === c.id)) lista.push({ ...c, clave: `n:${n.id}`, detalle: n.titulo.split('·').slice(1).join('·').trim() || null })
        }
      }
      const sinVer = lista
      if (sinVer.length > 0) {
        setNuevos(sinVer)
        setVisible(true)
      }
    } catch {
      // silencioso: es un aviso, no crítico
    } finally {
      revisandoRef.current = false
    }
  }, [])

  useEffect(() => {
    revisar()
    const sub = AppState.addEventListener('change', st => { if (st === 'active') revisar() })
    // Reacción inmediata si llega un lead mientras la app está abierta.
    const ch = supabase
      .channel('lc-popup')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'clientes' }, payload => {
        const row = payload.new as { es_lead_campania?: boolean }
        if (row?.es_lead_campania) setTimeout(revisar, 500)
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notificaciones' }, payload => {
        const row = payload.new as { titulo?: string }
        if (row?.titulo?.startsWith(TITULO_LEAD)) {
          qc.invalidateQueries({ queryKey: LEADS_NUEVOS_KEY })
          setTimeout(revisar, 500)
        }
      })
      .subscribe()
    return () => { sub.remove(); supabase.removeChannel(ch) }
  }, [revisar])

  async function marcarMostrados() {
    // Los avisos por notificación ya se mostraron: no vuelven a saltar (la
    // etiqueta "Recién añadido" sigue hasta que abra al cliente).
    const claves = nuevos.map(n => n.clave).filter(k => k.startsWith('n:'))
    if (!claves.length) return
    const raw = await AsyncStorage.getItem(SEEN_KEY)
    const seen: string[] = raw ? JSON.parse(raw) : []
    await AsyncStorage.setItem(SEEN_KEY, JSON.stringify([...new Set([...seen, ...claves])].slice(-2000))).catch(() => {})
  }

  function verAhora() {
    // Si va a atenderlos, el silencio ya no aplica: que vuelva a avisar en
    // cuanto lleguen leads nuevos.
    reactivarPopup('leads-campania')
    marcarMostrados()
    setVisible(false)
    router.push('/(prospectador)/leads-campania')
  }

  // No taparse a sí mismo si el usuario ya está en la tabla.
  if (pathname.includes('leads-campania')) return null
  if (!visible || nuevos.length === 0) return null

  return (
    <Modal transparent visible animationType="fade" onRequestClose={() => setVisible(false)}>
      <View style={styles.overlay}>
        <View style={styles.card}>
          <View style={styles.iconWrap}><Text style={{ fontSize: 30 }}>📣</Text></View>
          <Text style={styles.title}>
            {nuevos.length === 1 ? '¡Te llegó un cliente nuevo!' : `¡Te llegaron ${nuevos.length} clientes nuevos!`}
          </Text>
          <Text style={styles.body}>
            Ya están en tu CRM de Leads con la etiqueta 🆕. Atiéndelos lo antes posible.
          </Text>
          <View style={styles.lista}>
            {nuevos.slice(0, 4).map(n => (
              <View key={n.clave} style={styles.item}>
                <Text style={styles.itemNombre} numberOfLines={1}>• {n.nombre}</Text>
                {(n.detalle || n.zona_busqueda || n.presupuesto) ? (
                  <Text style={styles.itemMeta} numberOfLines={1}>
                    {[n.detalle, n.zona_busqueda, n.presupuesto].filter(Boolean).join(' · ')}
                  </Text>
                ) : null}
              </View>
            ))}
            {nuevos.length > 4 && (
              <Text style={styles.itemMeta}>y {nuevos.length - 4} más…</Text>
            )}
          </View>
          <TouchableOpacity style={styles.btnPrim} onPress={verAhora} activeOpacity={0.85}>
            <Text style={styles.btnPrimTxt}>📋 Atender ahora</Text>
          </TouchableOpacity>
          {/* Esta tarjeta es blanca fija (no sigue el tema), así que el color
              del texto se pasa a mano: morado oscuro sobre #fff. */}
          <BotonesPosponer popup="leads-campania" color="#4c1d95" onPospuesto={() => setVisible(false)} />
        </View>
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center', padding: 24 },
  card: { width: '100%', maxWidth: 380, backgroundColor: '#fff', borderRadius: 20, padding: 22, alignItems: 'center' },
  iconWrap: { width: 62, height: 62, borderRadius: 31, backgroundColor: '#f3e8ff', alignItems: 'center', justifyContent: 'center', marginBottom: 10 },
  title: { fontSize: 19, fontWeight: '800', color: '#4c1d95', textAlign: 'center' },
  body: { fontSize: 13.5, color: '#555', textAlign: 'center', marginTop: 6, marginBottom: 12 },
  lista: { alignSelf: 'stretch', backgroundColor: '#faf5ff', borderRadius: 12, padding: 12, marginBottom: 16, gap: 6 },
  item: {},
  itemNombre: { fontSize: 14, fontWeight: '700', color: '#3b0764' },
  itemMeta: { fontSize: 12, color: '#7c3aed' },
  btnPrim: { alignSelf: 'stretch', backgroundColor: '#7c3aed', borderRadius: 12, paddingVertical: 13, alignItems: 'center' },
  btnPrimTxt: { color: '#fff', fontSize: 15, fontWeight: '800' },
  btnGhost: { paddingVertical: 10, marginTop: 4 },
  btnGhostTxt: { color: '#888', fontSize: 13.5, fontWeight: '600' },
})

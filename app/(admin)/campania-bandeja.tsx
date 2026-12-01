// Bandeja de campaña del GERENTE.
//
// Lo que entra por Meta Ads cae en `leads_campania`. Antes solo se podía
// repartir una campaña entera a un asesor; aquí se trabaja lead por lead, en
// dos cubetas:
//
//   • Por contactar — nadie le ha marcado todavía.
//   • Por atender   — ya contestó y falta darle seguimiento.
//
// Y cuando está listo, sale hacia uno de los dos CRM: el de clientes (alguien
// que quiere comprar o rentar) o el de propietarios (alguien que tiene una
// propiedad y la quiere vender o rentar).
//
// OJO: la pantalla vieja `campaign-leads.tsx` lee de `campaign_leads`, que
// está muerta (1 fila, la última de junio). La tabla viva es esta.
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  View, Text, StyleSheet, TouchableOpacity, TextInput,
  ActivityIndicator, Platform, Alert, FlatList,
} from 'react-native'
import { useFocusEffect, router } from 'expo-router'
import { supabase } from '../../lib/supabase'
import { useColors } from '../../lib/ThemeContext'
import { getUsuarioActual } from '../../lib/sesion'

type Lead = {
  id: string
  nombre: string | null
  telefono: string | null
  email: string | null
  estado: string
  cliente_id: string | null
  created_at: string
  lead_created_at: string | null
  campania_id: string | null
  campanias: { nombre: string | null; asignado_a: string | null } | { nombre: string | null; asignado_a: string | null }[] | null
}

const CUBETAS = [
  { id: 'nuevo',         texto: 'Nuevos',        pista: 'Recién llegados de la campaña' },
  { id: 'por_contactar', texto: 'Por contactar', pista: 'Nadie les ha marcado todavía' },
  { id: 'por_atender',   texto: 'Por atender',   pista: 'Ya contestaron, falta seguimiento' },
  { id: 'en_crm',        texto: 'Ya en CRM',     pista: 'Pasaron a clientes o a propietarios' },
] as const

function alerta(msg: string) {
  if (Platform.OS === 'web') window.alert(msg)
  else Alert.alert('', msg)
}

function confirmar(msg: string): Promise<boolean> {
  if (Platform.OS === 'web') return Promise.resolve(window.confirm(msg))
  return new Promise(res => Alert.alert('Confirmar', msg, [
    { text: 'Cancelar', style: 'cancel', onPress: () => res(false) },
    { text: 'Sí', onPress: () => res(true) },
  ]))
}

function campaniaDe(l: Lead) {
  return Array.isArray(l.campanias) ? l.campanias[0] : l.campanias
}

function nombreCampania(l: Lead): string {
  return campaniaDe(l)?.nombre ?? 'Sin campaña'
}

function cuandoLlego(l: Lead): string {
  const iso = l.lead_created_at ?? l.created_at
  if (!iso) return ''
  const d = new Date(iso)
  const dias = Math.floor((Date.now() - d.getTime()) / 86_400_000)
  if (dias === 0) return 'hoy'
  if (dias === 1) return 'ayer'
  if (dias < 30) return `hace ${dias} días`
  return d.toLocaleDateString('es-MX', { day: 'numeric', month: 'short' })
}

export default function CampaniaBandeja() {
  const c = useColors()
  const s = useMemo(() => makeStyles(c), [c])
  const [leads, setLeads] = useState<Lead[]>([])
  const [cubeta, setCubeta] = useState<string>('nuevo')
  const [busca, setBusca] = useState('')
  const [cargando, setCargando] = useState(true)
  const [trabajando, setTrabajando] = useState<string | null>(null)
  const [miId, setMiId] = useState<string | null>(null)
  // Por omision, solo los leads de las campañas que tiene asignadas. Lo del
  // equipo se pide a proposito y se avisa mientras esta puesto.
  const [verTodos, setVerTodos] = useState(false)

  useEffect(() => {
    let vivo = true
    getUsuarioActual().then(({ data: { user } }) => { if (vivo && user) setMiId(user.id) })
    return () => { vivo = false }
  }, [])

  const cargar = useCallback(async () => {
    if (!miId) return
    let q = supabase
      .from('leads_campania')
      .select('id, nombre, telefono, email, estado, cliente_id, created_at, lead_created_at, campania_id, campanias(nombre, asignado_a)')
    if (!verTodos) {
      // Lo suyo es lo de SUS campañas. Se piden primero los ids: filtrar por
      // una columna de la tabla embebida no sirve para acotar la consulta.
      const { data: mias } = await supabase
        .from('campanias').select('id').eq('asignado_a', miId)
      const ids = (mias ?? []).map((x: any) => x.id)
      if (ids.length === 0) { setLeads([]); setCargando(false); return }
      q = q.in('campania_id', ids)
    }
    const { data, error } = await q
      .order('created_at', { ascending: false })
      .limit(500)
    if (error) alerta('No se pudieron cargar los leads: ' + error.message)
    setLeads((data ?? []) as unknown as Lead[])
    setCargando(false)
  }, [miId, verTodos])

  useFocusEffect(useCallback(() => { cargar() }, [cargar]))

  const conteos = useMemo(() => {
    const m: Record<string, number> = {}
    for (const l of leads) m[l.estado] = (m[l.estado] ?? 0) + 1
    return m
  }, [leads])

  const visibles = useMemo(() => {
    const q = busca.trim().toLowerCase()
    return leads.filter(l => {
      if (l.estado !== cubeta) return false
      if (!q) return true
      return (l.nombre ?? '').toLowerCase().includes(q)
        || (l.telefono ?? '').includes(q)
        || nombreCampania(l).toLowerCase().includes(q)
    })
  }, [leads, cubeta, busca])

  // ── Mover de cubeta ───────────────────────────────────────────────────────
  async function mover(lead: Lead, destino: string) {
    setTrabajando(lead.id)
    const { error } = await supabase
      .from('leads_campania').update({ estado: destino }).eq('id', lead.id)
    setTrabajando(null)
    if (error) { alerta('No se pudo mover: ' + error.message); return }
    // Se parchea en pantalla en vez de recargar las 500 filas.
    setLeads(prev => prev.map(l => l.id === lead.id ? { ...l, estado: destino } : l))
  }

  // ── Pasar a uno de los dos CRM ────────────────────────────────────────────
  //
  // Un propietario es un cliente con tipo_operacion = 'captacion'. Lo que lo
  // distingue de un comprador no es otra tabla, es ese campo: así reusa las
  // notas, los recordatorios y el historial que ya existen.
  async function pasarACrm(lead: Lead, destino: 'cliente' | 'propietario') {
    const comoQue = destino === 'propietario' ? 'PROPIETARIO' : 'CLIENTE'
    if (!(await confirmar(`¿Pasar a ${lead.nombre || 'este lead'} al CRM de ${comoQue.toLowerCase()}s?`))) return

    setTrabajando(lead.id)
    const { data: { user } } = await getUsuarioActual()
    if (!user) { setTrabajando(null); alerta('Sesión no válida.'); return }

    const { data: creado, error: errCliente } = await supabase
      .from('clientes')
      .insert({
        nombre: lead.nombre ?? 'Sin nombre',
        telefono: lead.telefono ?? '',
        email: lead.email,
        // El gerente queda de responsable hasta que se lo asigne a alguien.
        responsable_id: user.id,
        estado: 'por_perfilar',
        tipo_operacion: destino === 'propietario' ? 'captacion' : null,
        fuente_lead: nombreCampania(lead),
        es_lead_campania: true,
        notas: `Vino de la campaña "${nombreCampania(lead)}" (${cuandoLlego(lead)}).`,
      })
      .select('id')
      .single()

    if (errCliente || !creado) {
      setTrabajando(null)
      alerta('No se pudo crear: ' + (errCliente?.message ?? 'sin detalle'))
      return
    }

    const { error: errLead } = await supabase
      .from('leads_campania')
      .update({ estado: 'en_crm', cliente_id: creado.id })
      .eq('id', lead.id)
    setTrabajando(null)
    if (errLead) { alerta('Se creó, pero no se pudo marcar el lead: ' + errLead.message); return }

    setLeads(prev => prev.map(l => l.id === lead.id ? { ...l, estado: 'en_crm', cliente_id: creado.id } : l))

    if (destino === 'propietario') {
      router.push(`/(admin)/propietarios?nuevo=${creado.id}` as any)
    } else {
      router.push(`/(prospectador)/detalle-cliente?id=${creado.id}` as any)
    }
  }

  const cubetaActual = CUBETAS.find(x => x.id === cubeta)

  return (
    <View style={[s.pantalla, { backgroundColor: c.bg }]}>
      <View style={s.encabezado}>
        <Text style={[s.titulo, { color: c.text }]}>📣 Bandeja de campaña</Text>
        <Text style={[s.sub, { color: c.textSub }]}>
          Lo que llega de las campañas, antes de entrar a un CRM.
        </Text>
      </View>

      <View style={s.cubetas}>
        {CUBETAS.map(b => {
          const activa = b.id === cubeta
          return (
            <TouchableOpacity
              key={b.id}
              style={[s.cubeta, { borderColor: c.border }, activa && { backgroundColor: '#1a6470', borderColor: '#1a6470' }]}
              onPress={() => setCubeta(b.id)}
              activeOpacity={0.85}
            >
              <Text style={[s.cubetaTxt, { color: activa ? '#fff' : c.textSub }]}>
                {b.texto} {conteos[b.id] ? `(${conteos[b.id]})` : ''}
              </Text>
            </TouchableOpacity>
          )
        })}
      </View>
      {cubetaActual ? (
        <Text style={[s.pista, { color: c.textMute }]}>{cubetaActual.pista}</Text>
      ) : null}

      <View style={s.acciones}>
        <TouchableOpacity
          style={[s.btn, s.btnPlano, { borderColor: verTodos ? c.border : '#1a6470' }]}
          onPress={() => { setCargando(true); setVerTodos(false) }}
        >
          <Text style={[s.btnTxt, { color: verTodos ? c.textSub : '#1a6470' }]}>Mis campañas</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[s.btn, s.btnPlano, { borderColor: verTodos ? '#b45309' : c.border }]}
          onPress={() => { setCargando(true); setVerTodos(true) }}
        >
          <Text style={[s.btnTxt, { color: verTodos ? '#b45309' : c.textSub }]}>Todo el equipo</Text>
        </TouchableOpacity>
      </View>

      {verTodos ? (
        <View style={s.aviso}>
          <Text style={s.avisoTxt}>
            Estás viendo campañas de otras personas. Si pasas uno de estos leads a un CRM, tú quedas de responsable.
          </Text>
        </View>
      ) : null}

      <TextInput
        style={[s.busca, { backgroundColor: c.card, borderColor: c.border, color: c.text }]}
        placeholder="Buscar por nombre, teléfono o campaña"
        placeholderTextColor={c.textMute}
        value={busca}
        onChangeText={setBusca}
      />

      {cargando ? (
        <ActivityIndicator style={{ marginTop: 30 }} color="#1a6470" />
      ) : (
        <FlatList
          data={visibles}
          keyExtractor={l => l.id}
          contentContainerStyle={{ padding: 12, paddingBottom: 40 }}
          ListEmptyComponent={
            <Text style={[s.vacio, { color: c.textMute }]}>
              {busca
                ? 'Nada que coincida con esa búsqueda.'
                : verTodos
                  ? 'Nada en esta cubeta.'
                  : 'Nada en esta cubeta de tus campañas. Para ver las del equipo, toca "Todo el equipo".'}
            </Text>
          }
          renderItem={({ item }) => (
            <View style={[s.tarjeta, { backgroundColor: c.card, borderColor: c.border }]}>
              <View style={s.filaTitulo}>
                <Text style={[s.nombre, { color: c.text }]} numberOfLines={1}>
                  {item.nombre || 'Sin nombre'}
                </Text>
                <Text style={[s.cuando, { color: c.textMute }]}>{cuandoLlego(item)}</Text>
              </View>
              <Text style={[s.dato, { color: c.textSub }]}>
                {item.telefono || 'Sin teléfono'} · {nombreCampania(item)}
              </Text>
              {miId && campaniaDe(item)?.asignado_a && campaniaDe(item)?.asignado_a !== miId ? (
                <Text style={[s.ajeno, { color: '#b45309' }]}>👤 Campaña de otra persona</Text>
              ) : null}

              {trabajando === item.id ? (
                <ActivityIndicator style={{ marginTop: 10 }} color="#1a6470" />
              ) : item.estado === 'en_crm' ? (
                <TouchableOpacity
                  style={[s.btn, s.btnPlano, { borderColor: c.border }]}
                  onPress={() => item.cliente_id
                    ? router.push(`/(prospectador)/detalle-cliente?id=${item.cliente_id}` as any)
                    : alerta('Este lead no quedó ligado a ningún cliente.')}
                >
                  <Text style={[s.btnTxt, { color: c.textSub }]}>Ver en el CRM →</Text>
                </TouchableOpacity>
              ) : (
                <>
                  <View style={s.accionesTarjeta}>
                    {item.estado !== 'por_contactar' && (
                      <TouchableOpacity style={[s.btn, s.btnPlano, { borderColor: c.border }]}
                        onPress={() => mover(item, 'por_contactar')}>
                        <Text style={[s.btnTxt, { color: c.textSub }]}>Por contactar</Text>
                      </TouchableOpacity>
                    )}
                    {item.estado !== 'por_atender' && (
                      <TouchableOpacity style={[s.btn, s.btnPlano, { borderColor: c.border }]}
                        onPress={() => mover(item, 'por_atender')}>
                        <Text style={[s.btnTxt, { color: c.textSub }]}>Por atender</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                  <View style={s.accionesTarjeta}>
                    <TouchableOpacity style={[s.btn, { backgroundColor: '#1a6470' }]}
                      onPress={() => pasarACrm(item, 'cliente')}>
                      <Text style={[s.btnTxt, { color: '#fff' }]}>→ CRM de clientes</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={[s.btn, { backgroundColor: '#8a5a1f' }]}
                      onPress={() => pasarACrm(item, 'propietario')}>
                      <Text style={[s.btnTxt, { color: '#fff' }]}>→ CRM de propietarios</Text>
                    </TouchableOpacity>
                  </View>
                </>
              )}
            </View>
          )}
        />
      )}
    </View>
  )
}

function makeStyles(c: ReturnType<typeof useColors>) {
  return StyleSheet.create({
    pantalla: { flex: 1 },
    encabezado: { paddingHorizontal: 16, paddingTop: 16 },
    titulo: { fontSize: 22, fontWeight: '800' },
    sub: { fontSize: 13, marginTop: 2 },
    cubetas: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 16, paddingTop: 14 },
    acciones: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 16, marginTop: 12 },
    cubeta: { borderWidth: 1, borderRadius: 20, paddingHorizontal: 12, paddingVertical: 7 },
    cubetaTxt: { fontSize: 12.5, fontWeight: '700' },
    pista: { fontSize: 12, paddingHorizontal: 16, paddingTop: 8 },
    busca: {
      marginHorizontal: 16, marginTop: 12, borderWidth: 1, borderRadius: 10,
      paddingHorizontal: 12, paddingVertical: 10, fontSize: 14,
    },
    vacio: { textAlign: 'center', marginTop: 40, fontSize: 14 },
    tarjeta: { borderWidth: 1, borderRadius: 12, padding: 14, marginBottom: 10 },
    filaTitulo: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    nombre: { flex: 1, fontSize: 15.5, fontWeight: '800' },
    cuando: { fontSize: 11.5 },
    dato: { fontSize: 13, marginTop: 3 },

    btn: { borderRadius: 9, paddingHorizontal: 12, paddingVertical: 9 },
    btnPlano: { borderWidth: 1 },
    btnTxt: { fontSize: 12.5, fontWeight: '700' },
    accionesTarjeta: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
    ajeno: { fontSize: 12.5, fontWeight: '700', marginTop: 4 },
    aviso: {
      marginHorizontal: 16, marginTop: 12, backgroundColor: '#fdf3d7',
      borderLeftWidth: 4, borderLeftColor: '#b45309', borderRadius: 8,
      paddingHorizontal: 12, paddingVertical: 10,
    },
    // Medido sobre #fdf3d7: 6.7:1.
    avisoTxt: { fontSize: 12.5, color: '#7a4a08', lineHeight: 17, fontWeight: '600' },
  })
}

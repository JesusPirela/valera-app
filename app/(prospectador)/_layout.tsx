import { useEffect, useState, useRef } from 'react'
import { Image, Text, View, Platform, StyleSheet, TouchableOpacity, Alert } from 'react-native'
import { Tabs, usePathname, router } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { useQuery } from '@tanstack/react-query'
import { useUsaBotCampanias } from '../../lib/usaBotCampanias'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import * as Notifications from 'expo-notifications'
import { supabase } from '../../lib/supabase'
import { getUsuarioActual } from '../../lib/sesion'
import { useTheme } from '../../lib/ThemeContext'
import { legibleSobre } from '../../lib/color'
import { AccentBackground } from '../../lib/patrones'
import { trackLoginDiario } from '../../lib/gamification'
import { programarRecordatorios, solicitarPermisoWeb, notificarWeb } from '../../lib/notificaciones-locales'
import HeaderBack from '../../components/HeaderBack'
import ClienteFormBack from '../../components/ClienteFormBack'
import BusquedaGlobal from '../../components/BusquedaGlobal'
import { useVistaComo } from '../../lib/VistaComo'
import VistaComoBanner from '../../components/VistaComoBanner'
import AscensoRolModal from '../../components/AscensoRolModal'
import PopupLeadsCampania from '../../components/PopupLeadsCampania'
import PopupAtencionBot from '../../components/PopupAtencionBot'
import PopupReactivar from '../../components/PopupReactivar'
import AvisosChatbot from '../../components/AvisosChatbot'
import RetroPendientesPopup from '../../components/RetroPendientesPopup'
import AnunciosPopup from '../../components/AnunciosPopup'
import NovedadesPopup from '../../components/NovedadesPopup'
import PopupTrasLlamada from '../../components/PopupTrasLlamada'
import ValeraAIChatAdmin from '../../components/ValeraAIChatAdmin'
import { actualizarWidgetMiDia } from '../../lib/widgetUpdate'
import { TIPOS_CON_GLOBO, esComentario } from '../../lib/notif-categorias'
import { useLeadsNuevos } from '../../lib/leads-nuevos'

const LOGO = require('../../assets/logo-recortado.png')

type IoniconsName = React.ComponentProps<typeof Ionicons>['name']

function HoverTabIcon({ name, nameFocused, focused, color }: {
  name: IoniconsName; nameFocused: IoniconsName; focused: boolean; color: string
}) {
  const [hovered, setHovered] = useState(false)
  const isWeb = Platform.OS === 'web'
  return (
    <View
      style={{
        alignItems: 'center', justifyContent: 'center',
        transform: [{ scale: hovered && isWeb ? 1.28 : 1 }],
        // @ts-ignore – CSS transitions en React Native Web
        transitionDuration: isWeb ? '140ms' : undefined,
        transitionProperty: isWeb ? 'transform' : undefined,
        transitionTimingFunction: isWeb ? 'ease-out' : undefined,
      }}
      // @ts-ignore – eventos de mouse solo en web
      onMouseEnter={isWeb ? () => setHovered(true) : undefined}
      onMouseLeave={isWeb ? () => setHovered(false) : undefined}
    >
      <Ionicons name={focused ? nameFocused : name} size={focused ? 26 : 24} color={color} />
    </View>
  )
}

export default function ProspectadorLayout() {
  const [noLeidas, setNoLeidas] = useState(0)
  const [role, setRole] = useState<string | null>(null)
  // Marca de la inmobiliaria aliada: va en la barra de arriba en lugar de
  // NUESTRO logo. Sin logo propio se pone su nombre; nunca el nuestro.
  const [marcaAliado, setMarcaAliado] = useState<{ nombre: string; logo_url: string | null } | null>(null)
  const [ascensoRol, setAscensoRol] = useState<'prospectador' | 'prospectador_plus' | null>(null)
  const { vistaComo } = useVistaComo()
  const { primaryColor: colorAcento, acentoId, figuraAcento, darkMode } = useTheme()
  // El fondo real de la barra de abajo: es contra ESTE color que hay que medir
  // si los iconos se leen, no contra el fondo de la pantalla.
  const fondoTabBar = darkMode ? '#1b3045' : '#ffffff'
  const pathname = usePathname()
  const pollingRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const mountedRef = useRef(false)

  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!session?.user?.id) return
      supabase.from('profiles').select('role, inmobiliaria_id').eq('id', session.user.id).maybeSingle().then(async ({ data }) => {
        // Las cuentas de inmobiliaria aliada SÍ viven aquí, y es a propósito:
        // así heredan el feed de verdad, el CRM completo, la ficha, las
        // colecciones y el detalle de propiedad en vez de una copia pobre.
        // Lo que cambia es el ENVOLTORIO: abajo se les ocultan las pestañas
        // que son nuestras (misiones, universidad, citas de asesor…).
        if (mountedRef.current) setRole(data?.role ?? null)
        const rolAliado = data?.role === 'aliado_admin' || data?.role === 'aliado_agente'
        if (rolAliado && data?.inmobiliaria_id) {
          const { data: inmo } = await supabase
            .from('inmobiliarias')
            .select('nombre, logo_url')
            .eq('id', data.inmobiliaria_id)
            .maybeSingle()
          if (mountedRef.current && inmo) setMarcaAliado(inmo as any)
        }
      })
    })
  }, [])

  async function cargarNoLeidas() {
    const { data: { user } } = await getUsuarioActual()
    if (!user || !mountedRef.current) return
    const { count } = await supabase
      .from('notificaciones')
      .select('*', { count: 'exact', head: true })
      .eq('user_id', user.id)
      .eq('leida', false)
      // Solo lo que pide hacer algo o puede dar una venta. Con las novedades
      // contando, el globo vivía en 200+ y nadie lo miraba.
      .in('tipo', TIPOS_CON_GLOBO)
    if (mountedRef.current) setNoLeidas(count ?? 0)
  }

  async function verificarRecordatorios() {
    const { data: { user } } = await getUsuarioActual()
    if (!user || !mountedRef.current) return

    const { data: pendientes } = await supabase
      .from('recordatorios')
      .select('id, titulo, descripcion, fecha_hora, cliente_id, clientes(nombre)')
      .eq('user_id', user.id)
      .eq('completado', false)
      .eq('notificado', false)
      .lte('fecha_hora', new Date().toISOString())

    if (!pendientes || pendientes.length === 0) return

    let huboNuevas = false
    for (const r of pendientes) {
      if (!mountedRef.current) break
      const cliente = r.clientes as any
      const nombreCliente = cliente?.nombre ?? 'Cliente'
      const fechaHora = new Date(r.fecha_hora).toLocaleString('es-MX', {
        day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
      })

      const { error } = await supabase.from('notificaciones').insert({
        user_id: user.id,
        cliente_id: r.cliente_id ?? null,
        titulo: `Recordatorio: ${r.titulo}`,
        mensaje: `Tienes un seguimiento pendiente con ${nombreCliente} programado para el ${fechaHora}.${r.descripcion ? ` Nota: ${r.descripcion}` : ''}`,
        tipo: 'recordatorio',
        push_enviado: true, // usuario ya está en la app; procesar-pushes no necesita enviar uno extra
      })

      if (!error) {
        await supabase.from('recordatorios').update({ notificado: true }).eq('id', r.id)
        huboNuevas = true
        // Web: aviso del navegador (en móvil ya hay notificación local programada)
        notificarWeb(
          `⏰ ${r.titulo}`,
          `Seguimiento pendiente con ${nombreCliente}.${r.descripcion ? ` ${r.descripcion}` : ''}`,
          () => { if (r.cliente_id) router.push(`/(prospectador)/detalle-cliente?id=${r.cliente_id}`) },
        )
      }
    }

    if (huboNuevas && mountedRef.current) cargarNoLeidas()
  }

  useEffect(() => { cargarNoLeidas() }, [pathname])

  async function verificarAscenso() {
    const { data: { user } } = await getUsuarioActual()
    if (!user || !mountedRef.current) return
    const { data } = await supabase
      .from('notificaciones')
      .select('id, mensaje')
      .eq('user_id', user.id)
      .eq('tipo', 'ascenso_rol')
      .eq('leida', false)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (!data || !mountedRef.current) return
    const rol = data.mensaje as 'prospectador' | 'prospectador_plus'
    if (rol === 'prospectador' || rol === 'prospectador_plus') {
      setAscensoRol(rol)
      // Marcar como leída de inmediato para no volver a mostrarla
      await supabase.from('notificaciones').update({ leida: true }).eq('id', data.id)
    }
  }

  useEffect(() => {
    // Tracking de login diario y streak
    getUsuarioActual().then(async ({ data: { user } }) => {
      if (!user) return
      // El acceso diario regala 20 XP y 5 monedas. Un aliado no tiene ninguna
      // de las dos cosas, así que ni se le acumulan en silencio.
      const { data: p } = await supabase.from('profiles').select('role').eq('id', user.id).maybeSingle()
      if (p?.role === 'aliado_admin' || p?.role === 'aliado_agente') return
      trackLoginDiario(user.id).catch(() => {})
    })

    // Programar alarmas de recordatorios (móvil) y pedir permiso de avisos (web)
    programarRecordatorios().catch(() => {})
    solicitarPermisoWeb().catch(() => {})

    // Refresca el widget "Mi Día" (Android) al abrir la app, sin esperar el
    // ciclo automático de 30 min — así ya está al día si la persona abre la
    // app pero no toca el widget.
    actualizarWidgetMiDia().catch(() => {})

    // Deep link al tocar una notificación push: navegar a la pantalla correcta
    const subNotif = Notifications.addNotificationResponseReceivedListener(async response => {
      const data = response.notification.request.content.data as Record<string, unknown> | undefined
      const tipo = data?.tipo as string | undefined
      const clienteId = data?.cliente_id as string | undefined
      const propiedadId = data?.propiedad_id as string | undefined
      const chatbotLeadId = data?.chatbot_lead_id as string | undefined
      const accionUrl = data?.accion_url as string | undefined

      // Botón "Posponer 1 h" de la notificación de alarma. Se atiende ANTES
      // que nada y se corta: tocarlo no debe navegar a ningún lado.
      //
      // Pospone todos los pendientes de ese tipo, no uno: el aviso es por
      // persona y dice cuántos lleva ("3 leads sin atender"), así que no hay un
      // solo pendiente al que apuntar.
      if (response.actionIdentifier === 'posponer' &&
          (tipo === 'alarma_lead' || tipo === 'alarma_retro')) {
        const { data: r, error } = await supabase.rpc('posponer_alarma_todo', {
          p_tipo: tipo, p_minutos: 60,
        })
        // supabase.rpc NO lanza: devuelve { error }. Sin esto, un fallo se
        // vería como si hubiera pospuesto y la alarma volvería al rato sin
        // que la persona entienda por qué.
        if (error || !(r as any)?.ok) {
          const msg = error?.message ?? (r as any)?.error ?? 'Inténtalo desde "Mi día".'
          if (Platform.OS === 'web') window.alert('No se pudo posponer: ' + msg)
          else Alert.alert('No se pudo posponer', msg)
        }
        return
      }

      if (esComentario(tipo)) {
        // La liga es de Facebook/Instagram: el botón para abrirla está en Avisos.
        router.push('/(prospectador)/notificaciones')
      } else if (accionUrl) {
        router.push(accionUrl as any)
      } else if (clienteId) {
        router.push(`/(prospectador)/detalle-cliente?id=${clienteId}`)
      } else if (chatbotLeadId) {
        const { data: lead } = await supabase
          .from('chatbot_leads').select('telefono, nombre').eq('id', chatbotLeadId).maybeSingle()
        if (lead?.telefono) {
          router.push(`/(prospectador)/chat-cliente?telefono=${lead.telefono}&nombre=${encodeURIComponent(lead.nombre ?? '')}`)
        } else {
          router.push('/(prospectador)/notificaciones')
        }
      } else if (tipo === 'nueva_propiedad' && propiedadId) {
        router.push(`/(prospectador)/detalle-propiedad?id=${propiedadId}`)
      } else if (propiedadId) {
        router.push(`/(prospectador)/detalle-propiedad?id=${propiedadId}`)
      } else {
        router.push('/(prospectador)/notificaciones')
      }
    })

    cargarNoLeidas()
    verificarRecordatorios()
    verificarAscenso()

    pollingRef.current = setInterval(() => {
      verificarRecordatorios()
    }, 60_000)

    const channel = supabase
      .channel('notif-badge')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notificaciones' }, () => {
        cargarNoLeidas()
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'notificaciones' }, () => {
        cargarNoLeidas()
      })
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
      if (pollingRef.current) clearInterval(pollingRef.current)
      subNotif.remove()
    }
  }, [])

  function tabIcon(name: IoniconsName, nameFocused: IoniconsName) {
    return ({ color, focused }: { color: string; focused: boolean }) => (
      <HoverTabIcon name={name} nameFocused={nameFocused} focused={focused} color={color} />
    )
  }

  // Android pinta la app de borde a borde, así que la barra del sistema —los
  // tres botones de atrás/inicio/recientes, o la pastilla de gestos— queda
  // ENCIMA de las pestañas y tapa los iconos. Hay que reservarle su alto.
  //
  // No sirve un número fijo: con gestos el inset son ~24dp y con tres botones
  // ~48dp. Se lo preguntamos al sistema.
  //
  // iOS y web se quedan como estaban: ahí el 82/24 de iOS ya cubre el indicador
  // de inicio y sumarle el inset lo dejaría demasiado alto.
  const insets = useSafeAreaInsets()
  const INSET_ABAJO = Platform.OS === 'android' ? insets.bottom : 0
  const TAB_BAR_HEIGHT = (Platform.OS === 'ios' ? 82 : Platform.OS === 'web' ? 72 : 64) + INSET_ABAJO
  const TAB_BAR_PADDING_BOTTOM = (Platform.OS === 'ios' ? 24 : Platform.OS === 'web' ? 12 : 8) + INSET_ABAJO
  // Rol efectivo: si un admin está "viendo como" otro rol, manda el simulado.
  const rolEf = vistaComo ?? role
  const esAdminGlobal = rolEf === 'admin'
  const ocultarTabBar = esAdminGlobal && pathname.includes('detalle-propiedad')
  const esSupervisor = rolEf === 'supervisor'
  const esAsesor = rolEf === 'asesor'
  // Gerente: perfil basado en asesor que además ve un bloque de opciones de
  // administración (bloques, citas de venta, coordinación, cierres, CRM,
  // proyectos, tabla de precios). Comparte la pestaña "Asesor" (renombrada
  // "Gerencia") y, como el asesor, no usa Misiones.
  const esGerente = rolEf === 'gerente'
  // Cuentas de una inmobiliaria aliada: no son del equipo. Ven propiedades y
  // clientes, nada de lo nuestro.
  const esAliado = rolEf === 'aliado_admin' || rolEf === 'aliado_agente'

  // Asesor y roles de arriba (supervisor, gerente, admin): en la barra va
  // "Chats" (chats del bot de campañas) y Misiones pasa al Perfil. Los
  // prospectadores siguen con Misiones en la barra y sin Chats.
  // + quien tenga campañas a su nombre o esté en una pool (lib/usaBotCampanias).
  const asesorOArriba = useUsaBotCampanias(rolEf)
  // Misma consulta que el CRM (comparten caché), para el globo de no leídos.
  const { data: chatsBot } = useQuery({
    queryKey: ['chats-bot-resumen'],
    enabled: asesorOArriba,
    staleTime: 60_000,
    refetchInterval: 60_000,
    queryFn: async () => {
      const { data } = await supabase.functions.invoke('bot-campania', { body: { listar: true } })
      const chats = ((data?.chats ?? []) as { sinLeer?: boolean; simulacion?: boolean }[]).filter(x => !x.simulacion)
      return { total: chats.length, sinLeer: chats.filter(x => x.sinLeer).length }
    },
  })
  const verChats = asesorOArriba && !esAliado
  // Le llegó un cliente a su CRM de Leads: la pestaña Clientes se pone roja
  // con el número hasta que lo abre (ver lib/leads-nuevos.ts).
  const { data: leadsNuevos } = useLeadsNuevos(!esAliado)
  const nNuevos = leadsNuevos?.count ?? 0

  return (
    <>
    <VistaComoBanner />
    {/* Lo que SOLO es nuestro no se le aparece a un aliado: los ascensos de rol
        (no tiene), los leads de nuestras campañas y —sobre todo— los anuncios
        internos, que es un admin hablándole al equipo. Lo de su CRM sí: las
        citas por responder y el popup de después de una llamada son suyos. */}
    {!esAliado && <AscensoRolModal rol={ascensoRol} onClose={() => setAscensoRol(null)} />}
    {!esAliado && <PopupLeadsCampania />}
    {!esAliado && <PopupAtencionBot />}
    {/* Cliente dormido al que le cayó una propiedad: escribirle hoy. */}
    {!esAliado && <PopupReactivar />}
    <RetroPendientesPopup enabled />
    {!esAliado && <AnunciosPopup />}
    {/* Novedades de la app: la primera vez que entra tras publicarse una. */}
    {!esAliado && <NovedadesPopup />}
    <PopupTrasLlamada />
    <Tabs
      // "atrás" vuelve a la pantalla ANTERIOR de verdad, no al inicio.
      //
      // Todas las pantallas de detalle (cliente, propiedad, curso, tienda...)
      // viven dentro de estas pestañas como pantallas ocultas. React Navigation
      // usa por defecto backBehavior="firstRoute", que hace que atrás salte
      // SIEMPRE a la primera pestaña —Propiedades—: por eso abrir un cliente
      // desde el CRM y darle atrás te dejaba en la lista de propiedades en vez
      // de volver al CRM. Con "history" se respeta el recorrido real.
      backBehavior="history"
      screenOptions={{
        // El color de acento lo elige cada quien, y sobre la barra oscura
        // (#1b3045) NINGUNO de los nueve se leia: medido, de 1.14:1 (Galaxia)
        // a 3.85:1 (Artico), donde hace falta 4.5:1. Con Galaxia o Pizarra el
        // icono de la pestana activa era practicamente invisible: no se sabia
        // en que pantalla estabas. Se le sube el brillo lo justo conservando
        // el tono, con el mismo helper que ya se usa en propiedades y el CRM.
        tabBarActiveTintColor: legibleSobre(colorAcento, fondoTabBar, 4.5),
        // El inactivo tambien fallaba (2.40:1 en oscuro, 2.28:1 en claro). Se
        // le pide 3:1 y no 4.5: es una pestana que NO es la actual, y dejarla
        // mas tenue es lo que marca en cual estas.
        tabBarInactiveTintColor: legibleSobre(darkMode ? '#556a7a' : '#9eafb2', fondoTabBar, 3),
        tabBarStyle: ocultarTabBar ? { display: 'none' } : {
          backgroundColor: darkMode ? '#1b3045' : '#fff',
          borderTopColor: darkMode ? '#2a4560' : '#e8eef0',
          borderTopWidth: 1,
          height: TAB_BAR_HEIGHT,
          paddingBottom: TAB_BAR_PADDING_BOTTOM,
          paddingTop: Platform.OS === 'web' ? 8 : 6,
          shadowColor: '#000',
          shadowOffset: { width: 0, height: -2 },
          shadowOpacity: 0.06,
          shadowRadius: 8,
          elevation: 12,
        },
        // sceneStyle es la prop real de bottom-tabs para el fondo detrás de las
        // pantallas; "contentStyle" no existe en Tabs y se ignoraba en silencio.
        sceneStyle: { backgroundColor: darkMode ? '#0d1b2a' : '#f0f4f5' },
        tabBarLabelStyle: {
          fontSize: 9,
          fontWeight: '600',
          marginTop: 2,
        },
        headerBackground: () => (
          <AccentBackground acentoId={acentoId} figura={figuraAcento} style={StyleSheet.absoluteFillObject} />
        ),
        headerStyle: { backgroundColor: 'transparent' },
        headerTintColor: '#c9a84c',
        headerTitleStyle: { fontWeight: 'bold' },
        headerTitle: () => (
          <TouchableOpacity
            onPress={() => router.navigate('/(prospectador)/propiedades')}
            accessibilityLabel="Ir al inicio"
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            {esAliado ? (
              // Su marca o nada. Nuestro logo estaba saliendo en TODAS las
              // pantallas internas (detalle, CRM, colecciones…) porque esta
              // cabecera es la de todo el grupo.
              marcaAliado?.logo_url ? (
                <Image source={{ uri: marcaAliado.logo_url }} style={{ width: 82, height: 54 }} resizeMode="contain" />
              ) : (
                <Text style={{ color: '#c9a84c', fontWeight: '800', fontSize: 15 }} numberOfLines={1}>
                  {marcaAliado?.nombre ?? ''}
                </Text>
              )
            ) : (
              <Image
                source={LOGO}
                style={{ width: 82, height: 54 }}
                resizeMode="contain"
              />
            )}
          </TouchableOpacity>
        ),
        headerLeft: () => <HeaderBack />,
        headerRight: () => <View style={{ marginRight: 10 }}><BusquedaGlobal modo="prospectador" esAliado={esAliado} /></View>,
      }}
    >
      <Tabs.Screen
        name="propiedades"
        options={{
          title: 'Propiedades',
          tabBarIcon: tabIcon('home-outline', 'home'),
          headerShown: false,
        }}
      />
      <Tabs.Screen
        name="mi-dia"
        options={{ href: null, title: 'Mi Día' }}
      />
      <Tabs.Screen
        name="crm"
        options={{
          title: nNuevos > 0 ? 'Clientes 🆕' : 'Clientes',
          tabBarIcon: nNuevos > 0
            ? ({ focused }: { color: string; focused: boolean }) => <HoverTabIcon name="people-outline" nameFocused="people" focused={focused} color="#ef4444" />
            : tabIcon('people-outline', 'people'),
          tabBarBadge: nNuevos > 0 ? (nNuevos > 99 ? '99+' : nNuevos) : undefined,
          tabBarBadgeStyle: { backgroundColor: '#dc2626', color: '#fff', fontWeight: '800' },
          tabBarLabelStyle: nNuevos > 0 ? { color: '#ef4444', fontWeight: '800' } : undefined,
        }}
      />
      <Tabs.Screen
        name="misiones"
        options={{
          title: 'Misiones',
          tabBarIcon: tabIcon('flash-outline', 'flash'),
          // Solo en la barra de los prospectadores (y ya con el rol cargado:
          // mientras carga NO se muestra, para no parpadear). Asesor y roles
          // de arriba la tienen en el Perfil; su lugar lo ocupa "Chats".
          href: ['nuevo', 'prospectador', 'prospectador_plus'].includes(rolEf ?? '') && !asesorOArriba ? undefined : null,
        }}
      />
      <Tabs.Screen name="chats-bot"         options={{
        title: 'Chats',
        headerShown: false,
        tabBarIcon: tabIcon('chatbubbles-outline', 'chatbubbles'),
        tabBarBadge: (chatsBot?.sinLeer ?? 0) > 0 ? (chatsBot!.sinLeer > 99 ? '99+' : chatsBot!.sinLeer) : undefined,
        href: verChats ? undefined : null,
      }} />
      <Tabs.Screen
        name="asesor-citas"
        options={{
          // Para asesor y gerente, "Citas" va en la barra de abajo.
          title: 'Citas',
          tabBarIcon: tabIcon('calendar-outline', 'calendar'),
          href: (esAsesor || esGerente) && !esAliado ? undefined : null,
        }}
      />
      <Tabs.Screen
        name="citas-aliado"
        options={{
          // La agenda PROPIA de una cuenta aliada — no es asesor-citas (esa
          // es el pool interno de leads nuestros, ver citas-aliado.tsx).
          title: 'Citas',
          tabBarIcon: tabIcon('calendar-outline', 'calendar'),
          href: esAliado ? undefined : null,
        }}
      />
      <Tabs.Screen
        name="university"
        options={{
          title: 'Universidad',
          tabBarIcon: tabIcon('school-outline', 'school'),
          // Asesor y gerente la tienen en su Perfil, no en la barra de abajo.
          // Las cuentas aliadas SÍ la tienen: los cursos son de venta, no de
          // cómo operamos por dentro, y se pidió que las alianzas los
          // tuvieran. Lo que no ven son los puntos (ver university.tsx).
          href: (esAsesor || esGerente) ? null : undefined,
        }}
      />
      <Tabs.Screen
        name="supervision"
        options={{
          title: 'Supervisión',
          tabBarIcon: tabIcon('shield-checkmark-outline', 'shield-checkmark'),
          href: esSupervisor && !esAliado ? undefined : null,
        }}
      />
      <Tabs.Screen
        name="asesor"
        options={{
          // El gerente reutiliza esta pestaña, renombrada "Gerencia".
          title: esGerente ? 'Gerencia' : 'Asesor',
          tabBarIcon: tabIcon(
            esGerente ? 'business-outline' : 'briefcase-outline',
            esGerente ? 'business' : 'briefcase',
          ),
          href: (esAsesor || esGerente || rolEf === 'admin') && !esAliado ? undefined : null,
        }}
      />
      <Tabs.Screen
        name="asesor-estadisticas"
        options={{ href: null, headerLeft: () => <HeaderBack to="/(prospectador)/asesor" /> }}
      />
      <Tabs.Screen
        name="tareas"
        options={{ href: null }}
      />
      {/* Se entra desde Citas, no desde la barra de abajo. Sin esto Expo Router
          le pone pestaña propia a cualquier archivo nuevo de la carpeta. */}
      <Tabs.Screen
        name="hoja-de-ruta"
        options={{ href: null, title: 'Hoja de ruta' }}
      />
      <Tabs.Screen
        name="notificaciones"
        options={{
          title: 'Avisos',
          tabBarBadge: noLeidas > 0 ? noLeidas : undefined,
          tabBarBadgeStyle: { backgroundColor: '#e53935', fontSize: 10, minWidth: 16, height: 16 },
          tabBarIcon: tabIcon('notifications-outline', 'notifications'),
        }}
      />
      <Tabs.Screen
        name="perfil"
        options={{
          // Para una cuenta aliada esta pestaña ES "Mi agencia" — el propio
          // archivo perfil.tsx decide qué pintar según el rol (ver ahí).
          title: esAliado ? 'Mi agencia' : 'Perfil',
          tabBarIcon: tabIcon(esAliado ? 'business-outline' : 'person-outline', esAliado ? 'business' : 'person'),
        }}
      />
      {/* Pantallas de detalle — ocultas del tab bar */}
      <Tabs.Screen name="detalle-propiedad"  options={{ href: null, title: 'Detalle', headerLeft: () => <HeaderBack to="/(prospectador)/propiedades" /> }} />
      <Tabs.Screen name="nueva-propiedad-aliado" options={{ href: null, title: 'Nueva propiedad', headerLeft: () => <HeaderBack to="/(prospectador)/propiedades" /> }} />
      <Tabs.Screen name="mi-agencia-aliado"      options={{ href: null, title: 'Mi agencia',      headerLeft: () => <HeaderBack to="/(prospectador)/propiedades" /> }} />
      <Tabs.Screen name="ajustes-aliado"         options={{ href: null, title: 'Datos de mi cuenta', headerLeft: () => <HeaderBack to="/(prospectador)/perfil" /> }} />
      <Tabs.Screen name="constructoras"          options={{ href: null, title: 'Constructoras',    headerLeft: () => <HeaderBack to="/(prospectador)/propiedades" /> }} />
      <Tabs.Screen name="zonas"                 options={{ href: null, title: 'Zonas',            headerLeft: () => <HeaderBack to="/(prospectador)/constructoras" /> }} />
      <Tabs.Screen name="tabla-equipo"          options={{ href: null, title: 'Tabla equipo',     headerLeft: () => <HeaderBack to="/(prospectador)/constructoras" /> }} />
      <Tabs.Screen name="mapa"                  options={{ href: null, title: 'Mapa de lonas',    headerLeft: () => <HeaderBack to="/(prospectador)/propiedades" /> }} />
      <Tabs.Screen name="historial-publicaciones" options={{ href: null, title: 'Historial publicaciones', headerLeft: () => <HeaderBack to="/(prospectador)/propiedades" /> }} />
      <Tabs.Screen name="mis-retros"            options={{ href: null, title: 'Mis citas por responder', headerLeft: () => <HeaderBack to="/(prospectador)/propiedades" /> }} />
      <Tabs.Screen name="cliente-form"       options={{ href: null, title: 'Cliente', headerLeft: () => <ClienteFormBack /> }} />
      <Tabs.Screen name="detalle-cliente"    options={{ href: null, title: 'Cliente', headerLeft: () => <HeaderBack to="/(prospectador)/crm" /> }} />
      <Tabs.Screen name="colecciones"        options={{ href: null, title: 'Colecciones', headerLeft: () => <HeaderBack to="/(prospectador)/crm" /> }} />
      <Tabs.Screen name="mis-lotes"          options={{ href: null, title: 'Mis lotes', headerLeft: () => <HeaderBack to="/(prospectador)/crm" /> }} />
      <Tabs.Screen name="leads-campania"     options={{ href: null, title: 'Leads de campaña', headerLeft: () => <HeaderBack to="/(prospectador)/crm" /> }} />
      <Tabs.Screen name="platica-bot"       options={{ href: null, title: 'Plática con el bot', headerShown: false }} />
      <Tabs.Screen name="coleccion-detalle"  options={{ href: null, title: 'Colección', headerLeft: () => <HeaderBack to="/(prospectador)/colecciones" /> }} />
      <Tabs.Screen name="university-curso"   options={{ href: null, title: 'Curso', headerLeft: () => <HeaderBack to="/(prospectador)/university" /> }} />
      <Tabs.Screen name="university-leccion" options={{ href: null, title: 'Lección' }} />
      <Tabs.Screen name="reels"              options={{ href: null, title: 'Reels', headerLeft: () => <HeaderBack to="/(prospectador)/university" /> }} />
      <Tabs.Screen name="tienda"             options={{ href: null, title: 'Tienda' }} />
      <Tabs.Screen name="mi-pagina"          options={{ href: null, title: 'Mi página de enlaces', headerLeft: () => <HeaderBack to="/(prospectador)/perfil" /> }} />
      <Tabs.Screen name="ranking"            options={{ href: null, title: 'Ranking' }} />
      <Tabs.Screen name="calendario"         options={{ href: null, title: 'Calendario', headerLeft: () => <HeaderBack to="/(prospectador)/asesor" /> }} />
      <Tabs.Screen name="citas-asesores"     options={{ href: null, title: 'Citas de asesores' }} />
      <Tabs.Screen name="mi-actividad"       options={{ href: null, title: 'Mi Actividad' }} />
      <Tabs.Screen name="mi-historial"       options={{ href: null, title: 'Mi Historial' }} />
      <Tabs.Screen name="mi-publicaciones"   options={{ href: null, title: 'Mis Publicaciones' }} />
      <Tabs.Screen name="chats"              options={{ href: null, title: 'Chats' }} />
      <Tabs.Screen name="chat-cliente"       options={{ href: null, title: 'Chat' }} />
      <Tabs.Screen name="videos-marketing"   options={{ href: null, title: 'Videos' }} />
    </Tabs>
    {/* El chatbot de WhatsApp pasa un cliente que pidió visita, llamada o asesor. */}
    {!!rolEf && !esAliado && <AvisosChatbot grupo="(prospectador)" margenAbajo={TAB_BAR_HEIGHT + 12} />}
    {/* Valeria en modo personal: solo SU información (valera-ai-equipo). */}
    {!!rolEf && !esAliado && <ValeraAIChatAdmin modo="equipo" />}
    </>
  )
}

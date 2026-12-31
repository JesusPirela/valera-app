import { useEffect, useState, useRef } from 'react'
import { View, ActivityIndicator, AppState, Platform, Modal, Text, TouchableOpacity, StyleSheet, Linking } from 'react-native'
import { Stack, router, usePathname, ErrorBoundaryProps } from 'expo-router'
import { supabase } from '../lib/supabase'
import { getUsuarioActual } from '../lib/sesion'
import { Session } from '@supabase/supabase-js'
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client'
import { queryClient, persister, PERSIST_MAX_AGE, shouldPersistQuery } from '../lib/queryClient'
import { ThemeProvider, useColors } from '../lib/ThemeContext'
import { VistaComoProvider } from '../lib/VistaComo'
import { CargaDatosProvider } from '../lib/CargaDatos'
import { actualizarNombreRole, guardarTokensSesion, accountSwitch, userSignOut } from '../lib/cuentas'
import { initMonitoreo, track, captureError, setPantalla } from '../lib/monitor'
import { navegarSeguro } from '../lib/navegar'
import { useCuentaActiva } from '../hooks/useCuentaActiva'
import * as Updates from 'expo-updates'
import { useFonts } from 'expo-font'
import { Ionicons } from '@expo/vector-icons'
import Constants from 'expo-constants'
import { versionInstalada } from '../lib/version-app'
import * as Notifications from 'expo-notifications'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { SafeAreaProvider, initialWindowMetrics } from 'react-native-safe-area-context'
import { crearCanalesAndroid, crearCategoriasNotificacion } from '../lib/notificaciones-locales'
import HojaWhatsApp from '../components/HojaWhatsApp'

const OTA_FORCE_KEY = '@valera_ota_force_ts'

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
})

async function registrarVersionApp(userId: string) {
  // Desde el navegador NO se toca.
  //
  // Estas dos columnas describen al aparato que tiene el push_token, y el token
  // solo lo registra el celular (registrarPushToken sale temprano en web). Si
  // la web escribiera aquí, el perfil quedaría con el token del celular y la
  // versión del navegador: dos aparatos distintos en la misma fila.
  //
  // Eso no era inofensivo. El servidor decide por app_version si mandar el
  // sonido largo de alarma, que vive dentro del binario del celular. Con la
  // versión del navegador ahí, le pediría a un celular viejo un sonido que no
  // tiene, y en iOS un sonido ausente deja la notificación MUDA.
  if (Platform.OS === 'web') return
  try {
    const version = versionInstalada()
    // Marca y modelo del aparato. React Native ya los expone; solo faltaba
    // conservarlos.
    //
    // Sirven para no volver a depurar a ciegas: varias marcas chinas ponen
    // candados propios encima de Android y apagan de fábrica permisos que el
    // sistema sí concede. Sin este dato, cuando alguien dice "no me llega" no
    // hay forma de saber si su teléfono es de los que dan guerra.
    const c = Platform.constants as any
    await supabase.from('profiles').update({
      app_version: version,
      app_platform: Platform.OS,
      telefono_marca: c?.Manufacturer ?? c?.Brand ?? null,
      telefono_modelo: c?.Model ?? null,
      // La version del SISTEMA, que no es la de la app.
      //
      // Decide que puede y que no puede hacer el aviso: AlarmKit existe desde
      // iOS 26, y los candados de segundo plano de Android cambiaron en la 12,
      // la 14 y la 15. Sin este dato, cualquier plan que dependa de una de
      // esas versiones es adivinar cuanta gente la tiene.
      //
      // Se guarda tal cual lo reporta el sistema; traducirlo aqui solo seria
      // una oportunidad mas de equivocarse.
      so_version: String(Platform.Version ?? '') || null,
    }).eq('id', userId)
  } catch (e) {
    console.warn('[Version] Error registrando versión de app:', e)
  }
}

async function registrarPushToken(userId: string) {
  if (Platform.OS === 'web') return
  try {
    const { status: existing } = await Notifications.getPermissionsAsync()
    console.log('[Push] Permiso actual:', existing)
    let finalStatus = existing
    if (existing !== 'granted') {
      const { status } = await Notifications.requestPermissionsAsync()
      finalStatus = status
    }
    if (finalStatus !== 'granted') {
      console.warn('[Push] Permiso denegado:', finalStatus)
      return
    }
    // El canal y la categoría tienen que existir ANTES de que llegue el primer
    // push que los pide: si Android no los conoce, tira el push al canal por
    // defecto y se pierden el cartel, el sonido y los botones.
    await crearCanalesAndroid()
    await crearCategoriasNotificacion()
    const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? 'c8a64954-8c24-4d51-829d-55ede1f5fb6d'
    console.log('[Push] Obteniendo token con projectId:', projectId)
    const token = (await Notifications.getExpoPushTokenAsync({ projectId })).data
    console.log('[Push] Token obtenido:', token)
    const { error } = await supabase.from('profiles').update({ push_token: token }).eq('id', userId)
    if (error) console.error('[Push] Error guardando token:', error)
    else console.log('[Push] Token guardado correctamente')
  } catch (e) {
    console.error('[Push] Error registrando token:', e)
  }
}

const STORE_URL_ANDROID = 'https://play.google.com/store/apps/details?id=com.valerarealestate.app'
const STORE_URL_IOS = 'https://apps.apple.com/app/id6769195695'

function compareVersions(current: string, minimum: string): boolean {
  const a = current.split('.').map(Number)
  const b = minimum.split('.').map(Number)
  for (let i = 0; i < 3; i++) {
    const x = a[i] ?? 0, y = b[i] ?? 0
    if (x < y) return false
    if (x > y) return true
  }
  return true
}

// Solo dispara el check; useUpdates() en el componente reacciona al resultado
// via eventos nativos (isUpdateAvailable → fetch → isUpdatePending → reload).
// Esto cubre el caso donde el auto-check nativo ya descargó el update en
// background: nuestro código anterior nunca lo detectaba y el update quedaba
// congelado hasta el próximo cold start (raro en iOS).
async function dispararCheckUpdate() {
  if (Platform.OS === 'web' || __DEV__) return
  try { await Updates.checkForUpdateAsync() } catch { }
}

function WebThemeCSS() {
  const c = useColors()
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return
    const id = 'valera-theme-css'
    let el = document.getElementById(id) as HTMLStyleElement | null
    if (!el) {
      el = document.createElement('style')
      el.id = id
      document.head.appendChild(el)
    }
    el.textContent = `
      input, textarea, select {
        color: ${c.inputText} !important;
        background-color: ${c.input} !important;
        caret-color: ${c.inputText} !important;
      }
      input::placeholder, textarea::placeholder {
        color: ${c.placeholder} !important;
      }
    `
  }, [c.inputText, c.input, c.placeholder])
  return null
}

export default function RootLayout() {
  const [session, setSession] = useState<Session | null>(null)
  const sessionRef = useRef<Session | null>(null)
  const [loading, setLoading] = useState(true)
  /**
   * ¿Ya SABEMOS si hay sesión o no?
   *
   * No es lo mismo que `!loading`. Durante el arranque hay un rato en el que
   * `session` vale null simplemente porque todavía no se ha resuelto, y mandar
   * al login en ese momento echa fuera a gente que SÍ tiene su sesión guardada.
   * Eso fue justo el reporte de "me saca de mi sesión": ver el comentario del
   * temporizador de respaldo, más abajo.
   */
  const [sesionResuelta, setSesionResuelta] = useState(false)
  const [updateRequerido, setUpdateRequerido] = useState(false)
  const [fontsLoaded] = useFonts(Platform.OS === 'web' ? {} : Ionicons.font)
  const pathname = usePathname()
  const pathnameRef = useRef('')
  pathnameRef.current = pathname
  // Que el monitoreo sepa en qué pantalla estaba el usuario al fallar: los
  // stacks van minificados y sin la pantalla no se puede ubicar el error.
  setPantalla(pathname)
  const ultimaRevisionUpdateRef = useRef(0)

  // Cierra la sesión si un admin inhabilita la cuenta (o expira por inactividad).
  useCuentaActiva(!!session)

  // ── Actualizaciones OTA ──────────────────────────────────────────────────
  // useUpdates() escucha eventos nativos: cubre tanto el check manual como el
  // auto-check que expo-updates hace en background al arrancar la app.
  // Antes solo usábamos checkForUpdateAsync() manual, que no detectaba el update
  // cuando el nativo lo había descargado ya — en iOS esto dejaba el update
  // pendiente indefinidamente porque los cold-starts son muy poco frecuentes.
  const { isUpdateAvailable, isUpdatePending } = Updates.useUpdates()

  useEffect(() => {
    // Update descargado (por auto-check nativo O por fetchUpdateAsync): aplicar ya
    if (!__DEV__ && Platform.OS !== 'web' && isUpdatePending) {
      Updates.reloadAsync().catch(() => {})
    }
  }, [isUpdatePending])

  useEffect(() => {
    // Update detectado pero no descargado: descargarlo (isUpdatePending lo aplica)
    if (!__DEV__ && Platform.OS !== 'web' && isUpdateAvailable) {
      Updates.fetchUpdateAsync().catch(() => {})
    }
  }, [isUpdateAvailable])

  useEffect(() => {
    // Check inicial al montar — el resultado llega por eventos a useUpdates()
    dispararCheckUpdate()
  }, [])

  useEffect(() => {
    // Monitoreo: captura de errores globales + evento de apertura de la app.
    initMonitoreo()
    track('app_open')
  }, [])

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return
    const id = 'ionicons-css'
    if (document.getElementById(id)) return
    const style = document.createElement('style')
    style.id = id
    style.textContent = "@font-face{font-family:'Ionicons';src:url('/fonts/Ionicons.ttf') format('truetype');font-weight:normal;font-style:normal;}"
    document.head.appendChild(style)
  }, [])

  // Verifica si la versión instalada cumple el mínimo requerido en Supabase
  useEffect(() => {
    if (Platform.OS === 'web' || __DEV__) return
    const currentVersion = versionInstalada() ?? '1.0.0'
    const key = Platform.OS === 'android' ? 'min_version_android' : 'min_version_ios'
    supabase
      .from('app_config')
      .select('value')
      .eq('key', key)
      .maybeSingle()
      .then(({ data }) => {
        if (data?.value && !compareVersions(currentVersion, data.value)) {
          setUpdateRequerido(true)
        }
      })
      // .then(undefined, ...): el builder de supabase es PromiseLike (sin .catch)
      .then(undefined, () => {})
  }, [])

  // Force-OTA: cuando el admin actualiza `ota_force_ts` en app_config, la app
  // bypasea el throttle de 10 min y fuerza un check de OTA inmediato.
  // El timestamp procesado se guarda en AsyncStorage para no re-chequear en
  // cada apertura si ya se obtuvo el último OTA con esa clave.
  useEffect(() => {
    if (Platform.OS === 'web' || __DEV__) return
    async function checkForceOTA() {
      try {
        const { data } = await supabase
          .from('app_config').select('value').eq('key', 'ota_force_ts').maybeSingle()
        const remoteTs = data?.value as string | null
        if (!remoteTs) return
        const localTs = await AsyncStorage.getItem(OTA_FORCE_KEY).catch(() => null)
        if (localTs === remoteTs) return
        // Nuevo timestamp detectado: forzar un check ahora, ignorando el throttle.
        await AsyncStorage.setItem(OTA_FORCE_KEY, remoteTs).catch(() => {})
        ultimaRevisionUpdateRef.current = 0
        dispararCheckUpdate()
      } catch { /* sin red: se reintentará en la próxima apertura */ }
    }
    checkForceOTA()
    // Repetir cada 5 minutos mientras la app está en primer plano.
    const timer = setInterval(checkForceOTA, 5 * 60 * 1000)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    let sessionId: string | null = null
    let iniciando = false

    // userId opcional: si lo tenemos del evento SIGNED_IN lo usamos directamente
    // y evitamos llamar a getUser() (que en móvil puede colgar si el lock de
    // Supabase sigue activo durante el setSession del cambio de cuenta).
    async function iniciarSesion(userId?: string) {
      if (sessionId || iniciando) return
      iniciando = true
      try {
        const uid = userId ?? (await getUsuarioActual()).data.user?.id
        if (!uid) return
        registrarPushToken(uid)
        registrarVersionApp(uid)
        supabase.from('profiles')
          .update({ last_seen: new Date().toISOString() })
          .eq('id', uid)
          .then(() => {}, () => {})
        supabase.from('profiles').select('nombre, role').eq('id', uid).maybeSingle()
          .then(({ data: p }) => actualizarNombreRole(uid, { nombre: p?.nombre ?? null, role: p?.role ?? null }), () => {})
        const { data } = await supabase
          .from('user_sessions')
          .insert({ user_id: uid })
          .select('id')
          .single()
        sessionId = data?.id ?? null
      } finally {
        iniciando = false
      }
    }

    async function cerrarSesion() {
      if (!sessionId) return
      const id = sessionId
      sessionId = null
      await supabase.from('user_sessions').update({ fin: new Date().toISOString() }).eq('id', id)
    }

    // Recupera la sesión tras un SIGNED_OUT NO solicitado por el usuario (falso
    // positivo típico de Android: el refresh del token falla en background o por
    // red intermitente). Reintenta con backoff y NUNCA navega al login: si el
    // usuario no cerró sesión, no debe perderla. autoRefresh y el próximo
    // foreground siguen reintentando aunque estos intentos fallen.
    let recuperando = false
    async function recuperarSesion(intento = 0) {
      if (recuperando) return
      recuperando = true
      let recuperada = false
      try {
        try {
          const { data: rd } = await supabase.auth.refreshSession()
          if (rd.session) {
            setSession(rd.session)
            guardarTokensSesion(rd.session).catch(() => {})
            iniciarSesion(rd.session.user.id)
            recuperada = true
          }
        } catch { /* sin red / token temporalmente inválido: se reintenta */ }
        if (!recuperada) {
          try {
            const { data } = await supabase.auth.getSession()
            if (data.session) { setSession(data.session); recuperada = true }
          } catch { /* ignorar */ }
        }
      } finally {
        recuperando = false
      }
      if (!recuperada && intento < 6) {
        setTimeout(() => recuperarSesion(intento + 1), Math.min(30000, 3000 * (intento + 1)))
      }
    }

    // Refresca el token AHORA si venció o está por vencer. Clave para el bug de
    // "llevo horas en sesión y no se guarda hasta recargar": tras dormir la
    // laptop, el auto-refresh (setInterval) se pausa y el access_token vence;
    // getSession lo devuelve vencido y las escrituras dan 401. Al volver a la
    // app (foco/visibilidad/online) forzamos el refresh usando el refresh_token
    // del storage, así el token ya está fresco cuando el usuario actúa.
    const asegurarSesionFresca = async () => {
      try {
        const { data } = await supabase.auth.getSession()
        const s = data.session
        if (!s) { await supabase.auth.refreshSession(); return }
        const expEnMs = (s.expires_at ?? 0) * 1000 - Date.now()
        if (expEnMs < 90_000) await supabase.auth.refreshSession()  // vencido o < 90s
      } catch { /* sin red: se reintenta al próximo foco */ }
    }

    let removeWebListeners: (() => void) | null = null
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      const onVisibility = () => {
        if (document.hidden) cerrarSesion()
        else { iniciarSesion(); asegurarSesionFresca() }
      }
      const onFocusOnline = () => { asegurarSesionFresca() }
      const onUnload = () => cerrarSesion()
      document.addEventListener('visibilitychange', onVisibility)
      window.addEventListener('focus', onFocusOnline)
      window.addEventListener('online', onFocusOnline)
      window.addEventListener('beforeunload', onUnload)
      removeWebListeners = () => {
        document.removeEventListener('visibilitychange', onVisibility)
        window.removeEventListener('focus', onFocusOnline)
        window.removeEventListener('online', onFocusOnline)
        window.removeEventListener('beforeunload', onUnload)
      }
    }

    const appStateSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        supabase.auth.startAutoRefresh()
        iniciarSesion()
        // Al volver del background: refrescar el token si venció o está por
        // vencer (no solo si falta la sesión). Cierra la ventana en la que una
        // escritura salía con token vencido → 401 → se perdía.
        asegurarSesionFresca()
        const ahora = Date.now()
        if (ahora - ultimaRevisionUpdateRef.current > 10 * 60 * 1000) {
          ultimaRevisionUpdateRef.current = ahora
          dispararCheckUpdate()
        }
      } else if (state === 'background' || state === 'inactive') {
        supabase.auth.stopAutoRefresh()
        cerrarSesion()
      }
    })

    // Backstop: cada 4 min asegura el token fresco, por si el auto-refresh
    // interno de supabase se pausó (sesiones largas, timers throttleados). Es
    // redundante con su autoRefresh pero barato y evita el "tras horas no se
    // guarda hasta recargar".
    const refrescoBackstop = setInterval(asegurarSesionFresca, 4 * 60 * 1000)

    // Red de seguridad por si INITIAL_SESSION tarda demasiado: teléfono lento,
    // arranque en frío, o el lock de auth de Supabase ocupado por otra cosa
    // (ya pasó antes, ver el comentario del lock en lib/supabase.ts).
    //
    // ⚠️ CUIDADO CON EL ORDEN. Antes esto apagaba `loading` ANTES de preguntar
    // si había sesión: lanzaba getSession() sin esperarla y devolvía false de
    // inmediato. Como `session` seguía en null, el efecto de más abajo hacía
    // router.replace('/(auth)/login') — y el usuario, con su sesión intacta,
    // aparecía en la pantalla de entrar teniendo que escribir su contraseña.
    // Ese es el "me sacó de mi sesión" que se reportó: no se perdía la sesión,
    // se la mandaba al login por no haber preguntado.
    //
    // Ahora se PREGUNTA primero y se apaga `loading` después:
    //  · getSession() lee del almacenamiento local, no de la red.
    //  · Si no hay nada en memoria puede ser solo que venció el access_token;
    //    el refresh_token sigue guardado, así que se intenta refrescar.
    //  · Solo si ambas cosas fallan se da por resuelto que no hay sesión.
    const fallbackTimer = setTimeout(async () => {
      let s: Session | null = null
      try { s = (await supabase.auth.getSession()).data.session ?? null } catch { /* reintenta abajo */ }
      if (!s) {
        try { s = (await supabase.auth.refreshSession()).data.session ?? null } catch { /* sin red */ }
      }
      // Si INITIAL_SESSION llegó mientras tanto, gana lo que ya había.
      setSession(prev => prev ?? s)
      setSesionResuelta(true)
      setLoading(false)
    }, 5000)

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'INITIAL_SESSION') {
        clearTimeout(fallbackTimer)
        setSession(session)
        setSesionResuelta(true)
        setLoading(false)
        if (session) {
          iniciarSesion(session.user.id)
          registrarPushToken(session.user.id)
          registrarVersionApp(session.user.id)
        }
      } else if (event === 'SIGNED_IN') {
        setSession(session)
        setSesionResuelta(true)
        track('login')
        if (session) {
          // Guardar tokens INMEDIATAMENTE del evento (sin llamar a getSession).
          guardarTokensSesion(session).catch(() => {})
          // Pasar el userId del evento para no llamar a getUser() desde dentro
          // del lock de Supabase (causaría deadlock en móvil).
          iniciarSesion(session.user.id)
          registrarPushToken(session.user.id)
          registrarVersionApp(session.user.id)
        }
        // La navegación al home del nuevo usuario la hace CambiarCuenta.tsx.
      } else if (event === 'TOKEN_REFRESHED') {
        setSession(session)
        // Guardar tokens rotados inmediatamente: el refresh_token anterior ya
        // no sirve y cualquier cambio de cuenta que use el viejo fallará.
        if (session) guardarTokensSesion(session).catch(() => {})
      } else if (event === 'SIGNED_OUT') {
        cerrarSesion()
        if (accountSwitch.pending) {
          // Cambio de cuenta: CambiarCuenta.tsx gestiona el signIn del nuevo
          // usuario. Solo limpiamos el estado, sin navegar ni recuperar.
          setSession(null)
        } else if (userSignOut.pending) {
          // Cierre de sesión DELIBERADO del usuario (tocó "Cerrar sesión") → login.
          // navegarSeguro: este callback puede dispararse durante el arranque,
          // antes de que monte el layout raíz, y ahí router.replace lanza.
          setSession(null)
          setSesionResuelta(true)
          queryClient.clear()
          navegarSeguro('/(auth)/login')
        } else {
          // SIGNED_OUT NO solicitado (falso positivo de Android: token expirado en
          // background, red caída durante el refresh…). No sacar al usuario: se
          // conserva la sesión visible y se intenta recuperar en segundo plano.
          recuperarSesion()
        }
      }
    })

    return () => {
      clearTimeout(fallbackTimer)
      clearInterval(refrescoBackstop)
      appStateSub.remove()
      subscription.unsubscribe()
      removeWebListeners?.()
      cerrarSesion()
    }
  }, [])

  // Mantener ref sincronizado con el estado para lecturas desde callbacks async
  useEffect(() => { sessionRef.current = session }, [session])

  useEffect(() => {
    if (loading) return
    if (pathnameRef.current.startsWith('/ficha')) return  // ruta pública, sin auth
    if (pathnameRef.current.startsWith('/coleccion')) return  // colección pública, sin auth
    if (pathnameRef.current.startsWith('/reel/')) return  // reel compartido, sin auth
    if (pathnameRef.current.startsWith('/formulario')) return  // formulario público, sin auth
    if (pathnameRef.current.startsWith('/ruta')) return  // hoja de ruta por link, sin auth
    if (pathnameRef.current.startsWith('/reporte/')) return  // reporte del propietario, sin auth
    if (pathnameRef.current === '/buscar' || pathnameRef.current.startsWith('/buscar?')) return  // buscador público, sin auth
    if (pathnameRef.current.startsWith('/a/')) return  // página de enlaces del asesor, sin auth
    if (!session) {
      if (accountSwitch.pending) return  // cambio de cuenta en progreso — no ir al login
      // `session` en null NO significa "no tiene sesión": también es el estado
      // de "todavía no se sabe". Sin esta guarda, cualquier arranque lento
      // mandaba al login a alguien con la sesión guardada y válida.
      if (!sesionResuelta) return
      router.replace('/(auth)/login')
      return
    }
    // Con sesión NO se redirige desde aquí. El envío al home según rol lo hace
    // app/index.tsx, que solo se monta al entrar en "/". Antes este efecto hacía
    // router.replace(home) SIEMPRE al cargar, así que al RECARGAR en cualquier
    // pantalla (detalle, CRM, mapa…) te rebotaba al inicio. Ahora te quedas donde
    // estabas; solo se maneja el caso de sesión perdida (arriba).
    //
    // `sesionResuelta` va en las dependencias para que, cuando el arranque
    // lento termine de resolver, se vuelva a decidir: si de verdad no había
    // sesión, ahí sí se va al login.
  }, [loading, sesionResuelta])

  if (loading || !fontsLoaded) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#1a6470' }}>
        <ActivityIndicator size="large" color="#c9a84c" />
      </View>
    )
  }

  return (
    // SafeAreaProvider: sin él, useSafeAreaInsets() revienta. initialWindowMetrics
    // le da los insets que el nativo ya midió al arrancar, así no hay un frame
    // en blanco mientras los mide de nuevo.
    <SafeAreaProvider initialMetrics={initialWindowMetrics}>
    <ThemeProvider>
      <WebThemeCSS />
      <PersistQueryClientProvider
        client={queryClient}
        persistOptions={{ persister, maxAge: PERSIST_MAX_AGE, dehydrateOptions: { shouldDehydrateQuery: shouldPersistQuery } }}
      >
        <VistaComoProvider>
        <CargaDatosProvider>
        <Stack screenOptions={{ headerShown: false }}>
          <Stack.Screen name="(auth)" />
          <Stack.Screen name="(admin)" />
          <Stack.Screen name="(prospectador)" />
          <Stack.Screen name="ficha" />
          <Stack.Screen name="coleccion" />
          <Stack.Screen name="reel" />
          <Stack.Screen name="formulario" />
        </Stack>

        {/* Pregunta con cuál WhatsApp se manda, cada vez. Se monta aquí y no
            en cada pantalla porque lo piden más de treinta sitios, incluidas
            las rutas públicas (ficha, colección, hoja de ruta) que también
            cuelgan de este layout. Invisible mientras nadie la pide. */}
        <HojaWhatsApp />

        <Modal visible={updateRequerido} transparent animationType="fade" statusBarTranslucent>
          <View style={styles.overlay}>
            <View style={styles.card}>
              <Text style={styles.emoji}>🚀</Text>
              <Text style={styles.titulo}>Actualización requerida</Text>
              <Text style={styles.mensaje}>
                Hay una nueva versión de Valera disponible.{'\n'}
                Actualiza la app para seguir usándola.
              </Text>
              <TouchableOpacity
                style={styles.btn}
                onPress={() => Linking.openURL(Platform.OS === 'ios' ? STORE_URL_IOS : STORE_URL_ANDROID)}
              >
                <Text style={styles.btnText}>Actualizar ahora</Text>
              </TouchableOpacity>
            </View>
          </View>
        </Modal>
        </CargaDatosProvider>
        </VistaComoProvider>
      </PersistQueryClientProvider>
    </ThemeProvider>
    </SafeAreaProvider>
  )
}

// Red de seguridad: si una pantalla revienta al renderizar, en vez de quedar en
// blanco se muestra esto con "Reintentar" e "Ir al inicio". Lo usa expo-router
// automáticamente por ser un export llamado ErrorBoundary desde este layout.
// Es puramente aditivo: si nada truena, nunca se ve. Renderiza FUERA del
// ThemeProvider, por eso usa colores fijos (no useColors).
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  // Avisar al monitoreo. Sin esto, los crashes de pantalla eran INVISIBLES: el
  // usuario veía esta tarjeta y el panel nunca se enteraba, porque el
  // ErrorBoundary de React atrapa el error ANTES de que llegue a
  // window.onerror, que es de donde se alimenta el monitoreo en web.
  useEffect(() => { captureError(error, 'pantalla-crash') }, [error])

  return (
    <View style={styles.overlay}>
      <View style={styles.card}>
        <Text style={styles.emoji}>😵‍💫</Text>
        <Text style={styles.titulo}>Algo salió mal</Text>
        <Text style={styles.mensaje}>
          Ocurrió un error inesperado en esta pantalla.{'\n'}Intenta de nuevo.
        </Text>
        {__DEV__ && !!error?.message && (
          <Text style={styles.errDev} numberOfLines={4}>{error.message}</Text>
        )}
        <TouchableOpacity style={styles.btn} onPress={() => retry()}>
          <Text style={styles.btnText}>Reintentar</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.btnSec}
          onPress={() => { try { router.replace('/') } catch { retry() } }}
        >
          <Text style={styles.btnSecText}>Ir al inicio</Text>
        </TouchableOpacity>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.7)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 32,
  },
  card: {
    backgroundColor: '#fff',
    borderRadius: 20,
    padding: 32,
    alignItems: 'center',
    width: '100%',
    maxWidth: 360,
  },
  emoji: { fontSize: 48, marginBottom: 16 },
  titulo: { fontSize: 20, fontWeight: '800', color: '#1a1a2e', marginBottom: 12, textAlign: 'center' },
  mensaje: { fontSize: 15, color: '#666', textAlign: 'center', lineHeight: 22, marginBottom: 28 },
  btn: {
    backgroundColor: '#1a6470',
    borderRadius: 12,
    paddingVertical: 15,
    paddingHorizontal: 40,
    width: '100%',
    alignItems: 'center',
  },
  btnText: { color: '#fff', fontSize: 16, fontWeight: '700' },
  errDev: { fontSize: 11, color: '#c0392b', textAlign: 'center', marginBottom: 16, fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace' },
  btnSec: { paddingVertical: 12, paddingHorizontal: 40, marginTop: 6 },
  btnSecText: { color: '#1a6470', fontSize: 15, fontWeight: '700' },
})

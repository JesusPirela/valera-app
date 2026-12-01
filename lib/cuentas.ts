import AsyncStorage from '@react-native-async-storage/async-storage'
import { supabase } from './supabase'
import { queryClient } from './queryClient'

const KEY = '@valera_cuentas'
const KEY_PASS = '@valera_account_passwords'

// La simulación "ver como" pertenece a la cuenta que la activó. Si no se borra al
// salir o al cambiar de cuenta, la siguiente sesión arranca "viendo como usuario".
const KEY_VISTA_COMO = '@valera_vista_como'

export async function limpiarVistaComo() {
  try { await AsyncStorage.removeItem(KEY_VISTA_COMO) } catch {}
}

// Objeto mutable compartido entre módulos. Usar un objeto (no un `export let`)
// garantiza que el consumidor siempre lea el valor actual del campo, sin depender
// de cómo el bundler (Metro/Babel) maneje los live bindings de ES modules.
export const accountSwitch = { pending: false }

// Marca que el SIGNED_OUT en curso fue provocado DELIBERADAMENTE por el usuario
// (tocó "Cerrar sesión"). Solo en ese caso se debe navegar al login; cualquier
// otro SIGNED_OUT (token expirado en background, red caída durante el refresh en
// Android, etc.) es un falso positivo y debe recuperarse sin sacar al usuario.
export const userSignOut = { pending: false }

// Cierre de sesión iniciado por el usuario. Marca la intención antes de signOut()
// para que el handler global sepa que este SIGNED_OUT sí debe ir al login.
//
// También limpia la caché de React Query (memoria + lo persistido en disco):
// sin esto, entrar después con OTRA cuenta en el mismo dispositivo rehidrataba
// datos de la cuenta anterior (rol, lista de propiedades…) en queries cuya
// llave no distingue de quién es la sesión — "Cambiar cuenta" ya lo hacía
// (ver components/CambiarCuenta.tsx), pero un Cerrar sesión normal no.
export async function cerrarSesionUsuario() {
  userSignOut.pending = true
  await limpiarVistaComo()
  queryClient.clear()
  try {
    const keys = await AsyncStorage.getAllKeys()
    const cacheKeys = keys.filter(k => k.startsWith('VALERA_CACHE'))
    if (cacheKeys.length) await AsyncStorage.multiRemove(cacheKeys)
  } catch {}
  try {
    await supabase.auth.signOut()
  } finally {
    // Red de seguridad: si por lo que sea no llega el evento, limpiar la marca.
    setTimeout(() => { userSignOut.pending = false }, 4000)
  }
}

export type CuentaGuardada = {
  user_id: string
  email: string
  nombre: string | null
  role: string | null
  access_token: string
  refresh_token: string
}

export async function listarCuentas(): Promise<CuentaGuardada[]> {
  try {
    const raw = await AsyncStorage.getItem(KEY)
    return raw ? (JSON.parse(raw) as CuentaGuardada[]) : []
  } catch { return [] }
}

// Guarda tokens frescos directamente desde la sesión que ya tenemos (del evento
// SIGNED_IN / TOKEN_REFRESHED), sin llamar a getSession() que puede tener datos viejos.
export async function guardarTokensSesion(session: {
  user: { id: string; email?: string | null }
  access_token: string
  refresh_token: string
}): Promise<void> {
  const lista = await listarCuentas()
  const uid = session.user.id
  const previa = lista.find(c => c.user_id === uid)
  const cuenta: CuentaGuardada = {
    user_id: uid,
    email: session.user.email ?? previa?.email ?? '',
    nombre: previa?.nombre ?? null,
    role: previa?.role ?? null,
    access_token: session.access_token,
    refresh_token: session.refresh_token,
  }
  const otras = lista.filter(c => c.user_id !== uid)
  await AsyncStorage.setItem(KEY, JSON.stringify([...otras, cuenta]))
}

// Actualiza nombre y role de una cuenta ya guardada sin tocar sus tokens.
// Si no existe entrada previa (nunca se guardaron los tokens), no hace nada.
export async function actualizarNombreRole(
  userId: string,
  extra: { nombre?: string | null; role?: string | null },
): Promise<void> {
  const lista = await listarCuentas()
  const previa = lista.find(c => c.user_id === userId)
  if (!previa) return
  const cuenta: CuentaGuardada = {
    ...previa,
    nombre: extra.nombre ?? previa.nombre,
    role: extra.role ?? previa.role,
  }
  const otras = lista.filter(c => c.user_id !== userId)
  await AsyncStorage.setItem(KEY, JSON.stringify([...otras, cuenta]))
}

// Cambia a otra cuenta guardada usando sus tokens almacenados.
// Mínimo intencional: solo llama a setSession. Cualquier llamada adicional
// a getSession/getUser antes o después compite con el lock interno de Supabase
// y puede colgar indefinidamente.
export async function cambiarACuenta(
  target: CuentaGuardada,
): Promise<{ ok: boolean; error?: string; tokenVencido?: boolean; role?: string | null }> {
  accountSwitch.pending = true
  try {
    const timeoutMs = 4_000
    const result = await Promise.race([
      supabase.auth.setSession({
        access_token: target.access_token,
        refresh_token: target.refresh_token,
      }),
      new Promise<{ data: { session: null }; error: Error }>((resolve) =>
        setTimeout(
          () => resolve({ data: { session: null }, error: new Error('Tiempo de espera agotado') }),
          timeoutMs,
        ),
      ),
    ])
    const { data, error } = result
    if (error) {
      // Errores de red/timeout: la sesión puede ser válida, vale la pena reintentar.
      // AuthRetryableFetchError = fetch falló por red. Nuestro timeout usa Error plano.
      // Todo lo demás (AuthApiError, AuthInvalidJWTError, etc.) = tokens inválidos.
      const isNetworkError =
        (error as any).name === 'AuthRetryableFetchError' ||
        (error as any).name === 'FetchError' ||
        (error as any).name === 'TypeError' ||
        error.message === 'Tiempo de espera agotado'
      return { ok: false, error: error.message, tokenVencido: !isNetworkError }
    }
    // setSession completó sin error pero no devolvió sesión: tokens nulos o malformados.
    if (!data.session) return { ok: false, error: 'No se pudo establecer la sesión', tokenVencido: true }
    return { ok: true, role: target.role }
  } catch (e: any) {
    return { ok: false, error: e?.message ?? 'Error desconocido', tokenVencido: false }
  } finally {
    setTimeout(() => { accountSwitch.pending = false }, 3000)
  }
}

// Quita una cuenta de la lista.
export async function olvidarCuenta(user_id: string): Promise<void> {
  const lista = await listarCuentas()
  await AsyncStorage.setItem(KEY, JSON.stringify(lista.filter(c => c.user_id !== user_id)))
  // Borra la contraseña guardada también
  try {
    const raw = await AsyncStorage.getItem(KEY_PASS)
    const map: Record<string, string> = raw ? JSON.parse(raw) : {}
    delete map[user_id]
    await AsyncStorage.setItem(KEY_PASS, JSON.stringify(map))
  } catch {}
}

// Guarda la contraseña de una cuenta para reutilizarla en cambios futuros.
export async function guardarPasswordCuenta(user_id: string, password: string): Promise<void> {
  try {
    const raw = await AsyncStorage.getItem(KEY_PASS)
    const map: Record<string, string> = raw ? JSON.parse(raw) : {}
    map[user_id] = password
    await AsyncStorage.setItem(KEY_PASS, JSON.stringify(map))
  } catch {}
}

// Recupera la contraseña guardada para una cuenta (null si no existe).
export async function obtenerPasswordCuenta(user_id: string): Promise<string | null> {
  try {
    const raw = await AsyncStorage.getItem(KEY_PASS)
    if (!raw) return null
    const map: Record<string, string> = JSON.parse(raw)
    return map[user_id] ?? null
  } catch { return null }
}

// Cambia de cuenta con contraseña explícita (fallback cuando los tokens caducaron).
// Usa signInWithPassword en lugar de setSession para que funcione siempre.
export async function cambiarACuentaConPassword(
  target: CuentaGuardada,
  password: string,
): Promise<{ ok: boolean; error?: string }> {
  accountSwitch.pending = true
  try {
    const timeoutMs = 10_000
    const result = await Promise.race([
      supabase.auth.signInWithPassword({ email: target.email, password }),
      new Promise<{ error: Error }>((_, reject) =>
        setTimeout(() => reject(new Error('Tiempo de espera agotado. Verifica tu conexión.')), timeoutMs)
      ),
    ]) as Awaited<ReturnType<typeof supabase.auth.signInWithPassword>>
    if (result.error) return { ok: false, error: result.error.message }
    return { ok: true }
  } catch (e: any) {
    return { ok: false, error: e?.message ?? 'Error desconocido' }
  } finally {
    setTimeout(() => { accountSwitch.pending = false }, 3000)
  }
}

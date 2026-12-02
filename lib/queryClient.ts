import { QueryClient, focusManager } from '@tanstack/react-query'
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { AppState, Platform } from 'react-native'

// Incrementar CACHE_BUSTER en deploys que cambien la estructura de datos cacheados.
// Esto invalida el cache persistido en AsyncStorage para evitar datos corruptos/viejos.
// b4 (07/jul): descarta el cache inflado que causaba arranque lento (ver abajo).
// b5 (09/jul): descarta los detalles sembrados con la descripción cortada a 180.
// b6 (14/jul): staleTime global cambiado a 30 min; descarta metadatos viejos.
// b7 (28/ago): fuerza un hash de bundle NUEVO (el build reusó el nombre bc13ba05
// de una versión vieja congelada → navegadores servían el JS viejo cacheado como
// immutable). Cambiar este archivo cambia el nombre del bundle y todos lo re-bajan.
// b8 (30/nov): tira el cache viejo de propiedades. Habia listas guardadas con
// propiedades ya borradas y sin las recien publicadas; sin esto el arreglo no
// se nota hasta que cada lista cumpla sus 5 minutos.
const CACHE_BUSTER = '9'

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 30,         // 30 min sin refetch
      gcTime: 1000 * 60 * 60 * 24 * 3,  // 3 días en disco
      retry: 2,
      networkMode: 'offlineFirst',        // muestra cache aunque no haya internet
    },
    mutations: {
      networkMode: 'offlineFirst',        // pausa mutaciones offline y las reintenta al reconectar
      retry: 3,
    },
  },
})

export const persister = createAsyncStoragePersister({
  storage: AsyncStorage,
  key: `VALERA_CACHE_b${CACHE_BUSTER}`,
  // 3s (antes 1s): cada persistencia serializa TODO el cache (varios MB de
  // JSON) en el hilo JS; hacerlo cada segundo producía micro-congelamientos
  // perceptibles en Android durante scroll/edición. 3s reduce el trabajo 3×
  // sin riesgo real de pérdida (solo se pierde lo no persistido si la app
  // muere en esa ventana, y el servidor sigue siendo la fuente de verdad).
  throttleTime: 3000,
})

// Edad máxima del cache persistido (se pasa en persistOptions del provider;
// como opción del persister no existe y se ignoraba silenciosamente).
export const PERSIST_MAX_AGE = 1000 * 60 * 60 * 24 * 7  // 7 días

// Qué queries se GUARDAN a disco. Al migrar ~40 pantallas a React Query, todas
// empezaron a persistir su cache; al abrir la app se rehidrataba TODO ese JSON
// (varios MB) de golpe en el hilo JS → arranque lento. Solución: persistir solo
// lo pesado/offline-crítico (home y CRM). El resto sigue cacheado en MEMORIA
// durante la sesión (navegación instantánea) pero no infla el arranque.
const KEYS_PERSISTIBLES = new Set([
  'prospectador-propiedades', // home del prospectador (lo primero que se ve)
  'admin-propiedades',        // home admin
  'clientes',                 // CRM (además es crítico para el modo offline)
  'detalle-propiedad',        // abrir una propiedad sin red
])

export function shouldPersistQuery(query: { queryKey: unknown; state: { status: string } }): boolean {
  if (query.state.status !== 'success') return false
  const key = Array.isArray(query.queryKey) ? String(query.queryKey[0]) : String(query.queryKey)
  // El feed sin id de usuario en la llave no es de nadie: no se guarda a disco.
  if (key === 'prospectador-propiedades' && !(query.queryKey as unknown[])[2]) return false
  return KEYS_PERSISTIBLES.has(key)
}

// ── Volver del segundo plano cuenta como "volver a la app" ──────────────────
//
// React Query sabe refrescar cuando la ventana recupera el foco, pero en el
// celular eso no pasa solo: hay que avisarle. Sin este puente, la app
// resucitada del fondo se quedaba enseñando la lista con la que se durmió.
//
// Lo que costó: a Martin le entraron leads durante todo el 16 de octubre y la
// madrugada del 17, y no los vio. El CRM si recarga al ENTRAR a la pestaña,
// pero el no entraba y salia: dejaba la app abierta, la mandaba al fondo y la
// retomaba. La pantalla ya estaba enfocada, asi que no se disparaba nada, y la
// lista llevaba 28 horas congelada. Los vio todos de golpe el 17 a las 15:52,
// que es cuando cerro la app por completo y volvio a abrirla. Mientras tanto
// la alarma le sonaba por leads que el no podia ver.
//
// Esto respeta el staleTime de cada pantalla, asi que no es recargar todo a lo
// bruto: solo se vuelve a pedir lo que ya estaba viejo.
if (Platform.OS !== 'web') {
  AppState.addEventListener('change', (estado) => {
    focusManager.setFocused(estado === 'active')
  })
}

// ── Parchear las listas del CRM sin adivinar la versión de la llave ─────────
//
// Cada pantalla que guarda un cliente actualiza la lista en cache al instante,
// para que el cambio se vea sin esperar al servidor. El problema era que lo
// hacían escribiendo la llave a mano: ['clientes', 'mios', 'v3']. La llave del
// CRM subió a v5 (ver el CRM de otra persona) y luego a v6 (el gerente ya no
// ve la empresa entera), y esas escrituras se quedaron cayendo en una llave
// que ya nadie lee.
//
// Con red casi no se notaba, porque invalidateQueries(['clientes']) refresca
// la lista de verdad desde el servidor. SIN red no hay refetch que rescate
// nada: un cliente creado offline no aparecía en el CRM al volver atrás, y
// parecía perdido aunque estaba a salvo en la cola.
//
// Esto parchea TODAS las listas de clientes que haya en cache, sea cual sea el
// sufijo de versión. Se dejan fuera los CRM de otra persona en solo lectura
// (llave 'ver:<uid>'): ahí no van los clientes propios.
export function parchearListasClientes(actualizar: (lista: any[]) => any[]): void {
  queryClient.setQueriesData<any[]>(
    {
      predicate: (q) => Array.isArray(q.queryKey)
        && q.queryKey[0] === 'clientes'
        && !String(q.queryKey[1] ?? '').startsWith('ver:'),
    },
    // Solo se toca lo que YA está en cache: si el CRM todavía no se ha abierto
    // no se inventa una lista, porque una lista de un solo elemento se serviría
    // como si fuera el CRM completo durante los 30 min de staleTime.
    (old) => (Array.isArray(old) ? actualizar(old) : old),
  )
}

// ── Borrar una propiedad tiene que borrarla de la pantalla, no solo del servidor ─
//
// Lo que pasaba: se borraba una propiedad y SEGUIA saliendo en el catalogo.
// Ni recargando con Ctrl+Shift+R se iba, y eso desconcierta con razon: la
// recarga dura del navegador tira el cache de archivos, pero NO toca
// localStorage, que es justo donde vive el cache de React Query persistido.
// Al arrancar se rehidrata la misma lista de antes, con la propiedad borrada
// dentro, y como la lista tiene staleTime de 5 minutos no se vuelve a pedir.
//
// Las pantallas que borran actualizaban su propio useState (o ni eso: editar
// una propiedad borra y se regresa) y nunca tocaban ese cache. Esto lo saca de
// todas partes de una vez:
//
//   1. De cualquier lista de propiedades que haya en cache, sea cual sea el
//      sufijo de la llave (el feed va con ['prospectador-propiedades', vistaComo]
//      y cambia de sufijo cuando un admin mira como otro rol).
//   2. Del detalle, que tambien se persiste a disco para poder abrir una
//      propiedad sin red — si no, el link seguia abriendo una ficha fantasma.
//   3. Marca las listas como viejas para que la siguiente vez se pidan de
//      verdad, pero SIN disparar el refetch ahora mismo: la lista son ~1500
//      propiedades y no hace falta volver a bajarlas para quitar una fila.
//
// Lo que esto NO arregla: en el telefono de OTRA persona la propiedad sigue a
// la vista hasta que su lista cumpla los 5 minutos y se vuelva a pedir. Para
// que se cayera al instante en todos lados haria falta un canal en vivo.
const LISTAS_PROPIEDADES = new Set(['prospectador-propiedades', 'admin-propiedades'])

export function olvidarPropiedad(id: string): void {
  if (!id) return

  queryClient.setQueriesData<any>(
    { predicate: (q) => Array.isArray(q.queryKey) && LISTAS_PROPIEDADES.has(String(q.queryKey[0])) },
    (old: any) => {
      // Solo se toca lo que YA esta en cache; no se inventa una lista vacia.
      if (!old) return old
      if (Array.isArray(old)) return old.filter((p: any) => p?.id !== id)
      if (Array.isArray(old.propiedades)) {
        return { ...old, propiedades: old.propiedades.filter((p: any) => p?.id !== id) }
      }
      return old
    },
  )

  queryClient.removeQueries({
    predicate: (q) => Array.isArray(q.queryKey)
      && q.queryKey[0] === 'detalle-propiedad'
      && q.queryKey[1] === id,
  })

  queryClient.invalidateQueries({
    predicate: (q) => Array.isArray(q.queryKey) && LISTAS_PROPIEDADES.has(String(q.queryKey[0])),
    refetchType: 'none',
  })
}

// Y publicar una propiedad tiene que hacerla aparecer, por lo mismo: las tres
// pantallas de alta (admin, aliado y la de aliado dentro del feed) guardaban en
// el servidor y se regresaban al catalogo, que seguia siendo la lista de hace
// un rato. La propiedad recien publicada no salia hasta que la lista cumplia
// sus 5 minutos, y la recarga dura del navegador no la traia porque el cache
// vive en localStorage.
//
// Aqui si se pide de verdad: la propiedad nueva no se puede "insertar a mano"
// en el cache porque la lista trae campos que arma el servidor (la agencia, la
// primera foto, el conteo de publicadores) y el orden va mezclado.
export function refrescarPropiedades(): void {
  queryClient.invalidateQueries({
    predicate: (q) => Array.isArray(q.queryKey) && LISTAS_PROPIEDADES.has(String(q.queryKey[0])),
  })
}

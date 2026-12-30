// Posponer un popup, pero de verdad.
//
// Los tres popups que salen solos (leads de campaña, citas por retroalimentar
// y avisos) tenían un botón de "Después" / "Más tarde" / "Responder luego" que
// solo cambiaba un useState o un useRef: el popup se cerraba y volvía a salir
// en cuanto recargabas la página. Decirle "más tarde" y que reaparezca a los
// diez segundos es peor que no tener el botón.
//
// Aquí el "más tarde" se escribe en AsyncStorage (localStorage en web) con la
// FECHA en la que vuelve. Eso sobrevive a recargar, a cerrar la pestaña y a
// cerrar la app.
//
// La clave incluye el id del usuario a propósito: con "Cambiar cuenta" dos
// personas usan el mismo navegador, y el silencio de una no debe aplicarle a
// la otra.
import AsyncStorage from '@react-native-async-storage/async-storage'
import { getUserId } from './sesion'

/** "Recordar más tarde": vuelve el mismo día, más adelante. */
export const MINUTOS_MAS_TARDE = 4 * 60
/** "No molestar por un día". */
export const MINUTOS_UN_DIA = 24 * 60

/** Nombres de los popups que se pueden posponer. */
export type ClavePopup = 'leads-campania' | 'retro-pendientes' | 'anuncios' | 'atencion-bot' | 'reactivar'

/**
 * `sufijo` sirve para posponer UNA cosa en vez del popup entero.
 *
 * Los avisos lo usan con el id del aviso: si silencias el de la reunión del
 * viernes por un día y el admin publica otro aviso urgente, ese sí entra. Sin
 * el sufijo, "no molestar por un día" taparía también los que todavía no
 * existen, que no es lo que nadie quiso decir.
 *
 * Los leads de campaña NO lo usan: ahí llegan registros nuevos todo el tiempo
 * y un silencio por aviso individual no silenciaría nada.
 */
async function clave(popup: ClavePopup, sufijo?: string): Promise<string> {
  const uid = await getUserId()
  return `@valera_posponer_v1_${uid ?? 'anon'}_${popup}${sufijo ? '_' + sufijo : ''}`
}

/** Guarda que este popup no debe salir hasta dentro de `minutos`. */
export async function posponerPopup(popup: ClavePopup, minutos: number, sufijo?: string): Promise<void> {
  try {
    const hasta = new Date(Date.now() + minutos * 60_000).toISOString()
    await AsyncStorage.setItem(await clave(popup, sufijo), hasta)
  } catch {
    // Si el navegador tiene el almacenamiento bloqueado (ventana privada), el
    // popup se comporta como antes: molesto, pero la app no se rompe.
  }
}

/**
 * ¿Está pospuesto ahora mismo?
 *
 * Si la fecha ya pasó, además borra la marca: así no se van acumulando
 * entradas viejas en el almacenamiento.
 */
export async function popupPospuesto(popup: ClavePopup, sufijo?: string): Promise<boolean> {
  try {
    const k = await clave(popup, sufijo)
    const hasta = await AsyncStorage.getItem(k)
    if (!hasta) return false
    const t = new Date(hasta).getTime()
    // Una fecha corrupta (alguien editó localStorage) no debe silenciar para
    // siempre: se trata como si no hubiera nada.
    if (!Number.isFinite(t)) { await AsyncStorage.removeItem(k); return false }
    if (t <= Date.now()) { await AsyncStorage.removeItem(k); return false }
    return true
  } catch {
    return false
  }
}

/** Volver a permitir el popup de inmediato (al atender lo que pedía). */
export async function reactivarPopup(popup: ClavePopup, sufijo?: string): Promise<void> {
  try {
    await AsyncStorage.removeItem(await clave(popup, sufijo))
  } catch { /* nada: no poder borrarlo solo significa que sigue en silencio */ }
}

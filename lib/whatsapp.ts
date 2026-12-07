// Elegir entre WhatsApp y WhatsApp Business antes de abrir el chat.
//
// EL PROBLEMA. Toda la app manda a `https://wa.me/<numero>`. Ese link lo
// reclaman LAS DOS aplicaciones de WhatsApp, así que Android enseña el cuadro
// de "abrir con" la primera vez... y la primera vez tiene un botón que dice
// "Siempre". Quien lo tocó —y lo toca casi todo el mundo, porque parece lo
// cómodo— se quedó atado a esa aplicación para siempre: desde entonces el
// mensaje al cliente se va por la cuenta personal o por la de empresa sin
// preguntar, y la única forma de deshacerlo está enterrada en los ajustes del
// teléfono (Aplicaciones → la de WhatsApp → Abrir por defecto → Borrar). En un
// equipo donde cada quien tiene una de las dos, eso significa que el mensaje
// sale desde donde no debía y el cliente responde a un número que nadie mira.
//
// LA SOLUCIÓN. Preguntar DENTRO de la app, que es el único lugar donde el
// "Siempre" de Android no manda, y mandar a cada aplicación por un link que
// solo ella entiende:
//
//   · WhatsApp          → whatsapp://send?phone=…&text=…
//   · WhatsApp Business → whatsapp-smb://send?phone=…&text=…
//
// POR QUÉ ESOS DOS LINKS. El manifiesto de WhatsApp Business (com.whatsapp.w4b)
// declara su actividad de enlaces con los esquemas `whatsapp://` y
// `whatsapp-smb://`; el primero lo comparte con la aplicación personal y el
// segundo es suyo. No se pudo comprobar en un manifiesto del WhatsApp normal
// (com.whatsapp) si él también declara `whatsapp-smb://`, así que no se da por
// hecho: ver `abrirConApp`, que deja al teléfono decidir si el esquema no lleva
// a ningún lado en vez de quedarse callado.
//
// POR QUÉ NO SE HACE COMO SE HARÍA EN ANDROID NATIVO. En Android lo correcto
// sería un Intent con `setPackage("com.whatsapp.w4b")`. No se puede desde aquí:
// `Linking.openURL` de React Native construye el Intent él mismo
// —`Intent(ACTION_VIEW, Uri.parse(url))`, se puede leer en
// `IntentModule.kt`— y no expone el paquete ni acepta un `intent://…#Intent;
// package=…;end`, porque para eso tendría que usar `Intent.parseUri`, que no
// usa. Llegar al paquete exige un módulo nativo (expo-intent-launcher), y eso
// exige recompilar la app, que hoy no se puede: ver la nota de UIScene / iOS 27.
// Todo lo de este archivo viaja por OTA.
//
// POR QUÉ NO SE PREGUNTA `canOpenURL`. En Android 11 y posteriores, saber si
// otra aplicación existe requiere declararla en `<queries>` del manifiesto, y
// este manifiesto no la declara. `canOpenURL` contestaría que no aunque la
// aplicación esté instalada. Así que no se pregunta: se intenta y se mira si
// falla, que es lo único que dice la verdad.
import { Linking, Platform } from 'react-native'

/** Las dos aplicaciones de WhatsApp que puede tener alguien del equipo. */
export type AppWhatsApp = 'normal' | 'business'

/** A quién y con qué texto, ya separado del link. */
export type DestinoWhatsApp = {
  /** Solo dígitos, con lada de país. `null` cuando el link no lleva número y
   *  la propia aplicación debe pedir el contacto (los "compartir"). */
  telefono: string | null
  /** El mensaje ya descodificado (sin %20). `null` si el link no traía. */
  texto: string | null
}

const ESQUEMA: Record<AppWhatsApp, string> = {
  normal: 'whatsapp',
  business: 'whatsapp-smb',
}

export const NOMBRE_APP: Record<AppWhatsApp, string> = {
  normal: 'WhatsApp',
  business: 'WhatsApp Business',
}

/** Un parámetro de la parte de consulta de un link, descodificado.
 *
 *  A mano y no con URLSearchParams: en React Native eso es un relleno parcial
 *  y no vale la pena apostar a que el método que se necesite esté. */
function param(consulta: string, nombre: string): string | null {
  for (const parte of consulta.split('&')) {
    const i = parte.indexOf('=')
    if ((i === -1 ? parte : parte.slice(0, i)) !== nombre) continue
    const v = i === -1 ? '' : parte.slice(i + 1)
    try { return decodeURIComponent(v.replace(/\+/g, ' ')) } catch { return v }
  }
  return null
}

/**
 * Saca el número y el texto de un link de WhatsApp.
 *
 * Entiende las dos formas que se usan en la app y en la web de WhatsApp:
 * `https://wa.me/5214421234567?text=…` (el número en la ruta) y
 * `https://api.whatsapp.com/send?phone=…&text=…` (el número en la consulta).
 *
 * Devuelve `null` si el link no es de WhatsApp, y entonces quien llame debe
 * abrirlo tal cual: así un `tel:` o un link de otra cosa nunca se toca.
 */
export function leerLinkWhatsApp(url: string): DestinoWhatsApp | null {
  const u = url.trim()
  if (!/^https?:\/\/(?:www\.)?(?:wa\.me|api\.whatsapp\.com)(?:[/?]|$)/i.test(u)) return null
  const sinEsquema = u.replace(/^https?:\/\//i, '')
  const corte = sinEsquema.indexOf('?')
  const ruta = corte === -1 ? sinEsquema : sinEsquema.slice(0, corte)
  const consulta = corte === -1 ? '' : sinEsquema.slice(corte + 1)
  // Lo que va después del host. En api.whatsapp.com eso es "send", que no son
  // dígitos y se queda en cadena vacía al limpiarlo.
  const trasElHost = ruta.split('/').slice(1).join('/')
  const telefono =
    trasElHost.replace(/\D/g, '') ||
    (param(consulta, 'phone') ?? '').replace(/\D/g, '') ||
    null
  const texto = param(consulta, 'text')
  return { telefono, texto: texto ? texto : null }
}

/** El mismo destino, escrito con el esquema propio de una de las dos apps. */
export function linkDeApp(destino: DestinoWhatsApp, app: AppWhatsApp): string {
  const partes: string[] = []
  if (destino.telefono) partes.push(`phone=${destino.telefono}`)
  if (destino.texto) partes.push(`text=${encodeURIComponent(destino.texto)}`)
  return `${ESQUEMA[app]}://send${partes.length ? `?${partes.join('&')}` : ''}`
}

/**
 * Abre el link en la aplicación elegida; si no se puede, lo abre como hoy.
 *
 * El respaldo no es adorno. Si en ese teléfono no está instalada la aplicación
 * elegida, o si su versión no declara el esquema, `startActivity` lanza
 * ActivityNotFoundException, `IntentModule` lo atrapa y la promesa se rechaza.
 * Sin el respaldo, el usuario tocaría el botón y no pasaría absolutamente nada,
 * que es peor que lo de antes. Con él, en el peor caso se comporta igual que
 * hoy: `wa.me` y que el teléfono resuelva.
 */
export async function abrirConApp(peticion: PeticionWhatsApp, app: AppWhatsApp): Promise<void> {
  const { url, alFallar } = peticion
  const destino = leerLinkWhatsApp(url)
  try {
    if (!destino) { await Linking.openURL(url); return }
    try {
      await Linking.openURL(linkDeApp(destino, app))
    } catch {
      await Linking.openURL(url)
    }
  } catch (e) {
    // Ni el esquema propio ni `wa.me`: en este telefono no hay NINGUNA app de
    // WhatsApp. Quien llamo puede ofrecer otra salida (compartir por el menu
    // del sistema); si no la ofrece, no se hace nada mas.
    if (alFallar) alFallar()
    else throw e
  }
}

// ── El puente entre cualquier pantalla y la hoja que pregunta ──────────────
//
// `abrirWhatsApp` se llama desde funciones normales, muchas fuera de un
// componente, así que no puede abrir un Modal por su cuenta. La hoja se monta
// una sola vez en el layout raíz y se apunta aquí al montarse; mientras no esté
// —arranque, web, o un árbol de pruebas sin el layout— se abre el link de
// siempre, nunca se queda sin hacer nada.
export type PeticionWhatsApp = {
  /** El `https://wa.me/...` que la pantalla ya armaba. */
  url: string
  /** Que hacer si en este telefono no hay ninguna app de WhatsApp. Lo usan
   *  las pantallas que ya ofrecian el menu de compartir del sistema como
   *  ultimo recurso; sin esto se perderia esa salida. */
  alFallar?: () => void
}

type Preguntar = (peticion: PeticionWhatsApp) => void
let preguntar: Preguntar | null = null

/** La llama HojaWhatsApp al montarse, y con `null` al desmontarse. */
export function registrarSelectorWhatsApp(fn: Preguntar | null): void {
  preguntar = fn
}

/** ¿Hay que preguntar por este link, o se abre directo? */
export function pregunta(url: string): boolean {
  // En el navegador no: ahí `openURL` es `window.open` y un esquema que nadie
  // atiende NO lanza ningún error, así que el respaldo no se dispararía y el
  // botón se quedaría muerto. En la web se sigue abriendo `wa.me`, que lleva a
  // WhatsApp Web o a la aplicación de escritorio, como hasta ahora.
  if (Platform.OS === 'web') return false
  if (!preguntar) return false
  return leerLinkWhatsApp(url) !== null
}

/**
 * Lo que usan las pantallas en lugar de `Linking.openURL` para WhatsApp.
 *
 * Recibe el mismo `https://wa.me/…` que ya construían, para no tener que
 * cambiar cómo se arma el mensaje en treinta y tantos sitios.
 */
export function abrirChatWhatsApp(url: string, alFallar?: () => void): void {
  if (pregunta(url)) { preguntar!({ url, alFallar }); return }
  Linking.openURL(url).catch(() => { if (alFallar) alFallar() })
}

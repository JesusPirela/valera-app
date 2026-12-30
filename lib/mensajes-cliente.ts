// Mensajes de WhatsApp ya redactados para escribirle a un cliente.
//
// Son plantillas fijas con los datos del cliente (sin IA): salen al instante,
// no cuestan nada y siempre están bien escritas. Se abren en el WhatsApp del
// asesor, que las puede cambiar antes de mandarlas.
//
// Las usan Mi día (un texto por motivo), las notificaciones de match y el
// popup de reactivación, para que el mismo caso diga lo mismo en todos lados.

export const URL_FICHA = 'https://valeraapp.valerarealestate.com/ficha/'

/** Teléfono → número de wa.me (52 + 10 dígitos), o null si no sirve. */
export function waNumero(tel: string | null | undefined): string | null {
  if (!tel) return null
  let p = tel.replace(/\D/g, '')
  if (p.startsWith('5252')) p = p.slice(2)
  if (p.startsWith('521') && p.length === 13) p = '52' + p.slice(3)
  if (p.length === 10) p = '52' + p
  return p.length >= 12 ? p : null
}

/** Liga wa.me con el mensaje; sin número válido, abre WhatsApp para elegir el chat. */
export function linkWhatsApp(tel: string | null | undefined, mensaje: string): string {
  const num = waNumero(tel)
  return num
    ? `https://wa.me/${num}?text=${encodeURIComponent(mensaje)}`
    : `https://wa.me/?text=${encodeURIComponent(mensaje)}`
}

export function primerNombre(nombre: string | null | undefined): string {
  const n = (nombre ?? '').trim().split(/\s+/)[0] ?? ''
  // "Sin nombre", "Lead", "Cliente"… no se usan para saludar.
  return /^(sin|lead|cliente|n\/a|na|\.+|-+)$/i.test(n) ? '' : n
}

export function precioCorto(n: number | null | undefined): string {
  if (n == null || !(n > 0)) return ''
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(2).replace(/\.?0+$/, '')} millones`
  return `$${Math.round(n).toLocaleString('es-MX')}`
}

/** "en Zibatá" a partir de zona_busqueda; vacío si no hay o es genérica. */
function enZona(zona: string | null | undefined): string {
  const z = (zona ?? '').split(/[,;/]/)[0]?.trim() ?? ''
  if (!z || /^(quer[eé]taro|qro|cualquier|donde sea|no sabe|n\/a)/i.test(z)) return ''
  return ` en ${z}`
}

export type PropMensaje = {
  codigo: string | null; titulo: string | null; precio: number | null; operacion?: string | null
}

function bloqueProp(p: PropMensaje): string {
  const precio = precioCorto(p.precio)
  return [
    (p.titulo ?? '').trim(),
    precio ? `${precio}${p.operacion === 'renta' ? ' al mes' : ''}` : '',
    p.codigo ? `\n${URL_FICHA}${p.codigo}` : '',
  ].filter(Boolean).join('\n')
}

/** Propiedad nueva para un cliente que está activo. */
export function mensajeMatch(nombre: string | null, p: PropMensaje): string {
  const n = primerNombre(nombre)
  return `Hola${n ? ' ' + n : ''}, acaba de entrar esta propiedad que va con lo que buscas:\n${bloqueProp(p)}`
}

/** Propiedad nueva como pretexto para volver a escribirle a un cliente dormido. */
export function mensajeReactivar(nombre: string | null, p: PropMensaje): string {
  const n = primerNombre(nombre)
  return `Hola${n ? ' ' + n : ''}, ¿cómo estás? Te escribo porque acaba de entrar una propiedad ` +
    `que va mucho con lo que buscabas:\n${bloqueProp(p)}\n\n` +
    `¿Sigues buscando? Si te late, te la enseño esta semana.`
}

export type MotivoSeguimiento = 'lead' | 'cita' | 'vencido' | 'hoy' | 'dormido'

/** Un mensaje por motivo de Mi día. `yo` es el nombre de quien escribe. */
export function mensajeSeguimiento(
  motivo: MotivoSeguimiento,
  d: { nombre: string | null; zona?: string | null; yo?: string | null },
): string {
  const n = primerNombre(d.nombre)
  const hola = `Hola${n ? ' ' + n : ''}`
  const soy = d.yo ? `, soy ${primerNombre(d.yo) || d.yo} de Valera Real Estate` : ''
  const zona = enZona(d.zona)
  switch (motivo) {
    case 'lead':
      return `${hola}${soy} 👋 Vi que estás buscando propiedad${zona}. ` +
        `¿Me cuentas un poco qué necesitas y con qué presupuesto? Así te mando opciones que sí te queden.`
    case 'dormido':
      return `${hola}, ¿cómo estás?${soy ? ` Soy ${primerNombre(d.yo) || d.yo}, de Valera Real Estate.` : ''} ` +
        `Hace un tiempo platicamos de tu búsqueda${zona}. ¿Sigues buscando? ` +
        `Nos han entrado opciones nuevas y con gusto te comparto las que te queden.`
    default:
      // Seguimiento vencido, de hoy, o un recordatorio del día.
      return `${hola}, ¿cómo vas?${soy ? ` Soy ${primerNombre(d.yo) || d.yo}, de Valera Real Estate.` : ''} ` +
        `Te escribo para dar seguimiento a tu búsqueda${zona}. ` +
        `¿Pudiste ver las opciones? Si quieres te mando más o agendamos para ir a verlas.`
  }
}

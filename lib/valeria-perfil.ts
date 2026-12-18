// Valeria: leer un perfil de cliente mandado DE UNA VEZ, como lo manda cada quien.
//
//   Alejandro Aguilar              Nombre: Alejandro Aguilar
//   4421234567                     Tel: 442 123 4567
//   correo@gmail.com          ó    Busca: compra, Infonavit, hasta 2 millones
//   VR-2526                        Zona: Zibatá
//   Cita: lunes 21 dic 2pm         Cita el lunes a las 2 en VR-2526
//
// Con o sin etiquetas, en renglones o separado por comas, en cualquier orden.
// Lo que se reconoce llena el campo; lo que no tiene lugar en el formulario
// (cumpleaños, comentarios…) se guarda en las notas para no perderlo. La
// propiedad, el día y la hora de la cita se apartan para la cita.
import { leerDia, leerHora } from './valeria-cita'

export type DatosPerfil = {
  nombre?: string; telefono?: string; tipo_operacion?: 'venta' | 'renta' | 'captacion'
  zona_busqueda?: string; presupuesto?: string; tipo_credito?: string; email?: string
  num_personas?: string; tiene_mascotas?: boolean; detalle_mascotas?: string
  fecha_mudanza?: string; problemas_poliza?: boolean
  nivel_interes?: 'alto' | 'medio' | 'bajo'; fuente_lead?: string; notas?: string
}
export type PerfilLeido = {
  datos: DatosPerfil
  /** Lo de la cita, tal cual se escribió ("VR-2526 lunes 21 de diciembre 2pm"). */
  cita: string
  /** Avisos para la persona (p. ej. un teléfono con dígitos de más). */
  avisos: string[]
  /** Cuántas cosas se reconocieron. */
  piezas: number
}

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim()
const MESES = 'enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre|ene|feb|mar|abr|may|jun|jul|ago|sep|sept|oct|nov|dic'

/** Teléfono mexicano a 10 dígitos. null si no cuadra (ni 10, ni 52+10, ni 521+10). */
export function telefonoMx(texto: string): { tel: string | null; crudo: string | null } {
  const m = texto.match(/\+?\d[\d\s().-]{7,}\d/)
  if (!m) return { tel: null, crudo: null }
  const d = m[0].replace(/\D/g, '')
  if (d.length === 10) return { tel: d, crudo: d }
  if (d.length === 12 && d.startsWith('52')) return { tel: d.slice(2), crudo: d }
  if (d.length === 13 && d.startsWith('521')) return { tel: d.slice(3), crudo: d }
  return { tel: null, crudo: d.length >= 8 ? d : null }
}

// Etiquetas → campo. La etiqueta es lo que va antes de ":" o "-" (o "=").
const ETIQUETAS: [RegExp, string][] = [
  [/^(nombre|cliente|clienta|name|prospecto|se llama)$/, 'nombre'],
  [/^(tel|tel\.|telefono|cel|celular|whats|whatsapp|wa|numero|movil|contacto|num)$/, 'telefono'],
  [/^(correo|email|e-mail|mail|correo electronico)$/, 'email'],
  [/^(presupuesto|presu|budget|monto|precio|hasta|rango)$/, 'presupuesto'],
  [/^(zona|zonas|colonia|colonias|ubicacion|zona de interes|zonas de interes|donde|busca en|lugar)$/, 'zona_busqueda'],
  [/^(credito|tipo de credito|pago|forma de pago|financiamiento|como paga)$/, 'tipo_credito'],
  [/^(operacion|tipo|tipo de operacion|busca|quiere|interes en)$/, 'tipo_operacion'],
  [/^(personas|num personas|cuantas personas|habitantes|familia)$/, 'num_personas'],
  [/^(mascotas|mascota)$/, 'mascotas'],
  [/^(mudanza|fecha de mudanza|se muda|cuando se muda|mudarse)$/, 'fecha_mudanza'],
  [/^(poliza|problemas poliza|problemas con la poliza)$/, 'problemas_poliza'],
  [/^(interes|nivel|nivel de interes)$/, 'nivel_interes'],
  [/^(origen|fuente|viene de|llego por|llego de|medio)$/, 'fuente_lead'],
  [/^(notas|nota|comentarios|comentario|obs|observaciones|detalles|info)$/, 'notas'],
  [/^(propiedad|prop|codigo|inmueble|casa|depa|departamento|vr)$/, 'propiedad'],
  [/^(cita|fecha de cita|visita|recorrido|cuando|fecha y hora|horario|dia de cita)$/, 'cita'],
]

const leerOperacion = (t: string) =>
  /\b(captac\w*|vend\w*|propietari\w*|duen\w*)\b/.test(t) ? 'captacion'
    : /\b(rent\w*|alquil\w*)\b/.test(t) ? 'renta'
      : /\b(compr\w*|venta)\b/.test(t) ? 'venta' : null
const leerCredito = (t: string) =>
  /\binfonavit\b/.test(t) ? 'infonavit' : /\bfoviss?s?te\b/.test(t) ? 'fovisste'
    : /\b(banc\w*|hipotec\w*)\b/.test(t) ? 'bancario' : /\b(contado|efectivo|cash)\b/.test(t) ? 'contado' : null
const leerInteres = (t: string) =>
  /\b(alto|mucho|caliente|urgente)\b/.test(t) ? 'alto' : /\b(medio|regular|tibio)\b/.test(t) ? 'medio' : /\b(bajo|poco|frio)\b/.test(t) ? 'bajo' : null
const leerFuente = (t: string) =>
  /\bmarket\w*\b/.test(t) ? 'marketplace' : /\btokko\b/.test(t) ? 'tokko'
    : /\bgrupo\b/.test(t) ? 'grupo_fb' : /\b(campana|anuncio|facebook ads|meta)\b/.test(t) ? 'campana_fb' : null
const esDinero = (t: string) => /(\$\s?\d|\d\s?(mil|k|mdp|millon\w*|mill|m)\b|\bmillon\w*\b|\d{1,3}(,\d{3})+)/.test(t)
/** Solo el monto: "compra con Infonavit, hasta 2 millones" → "hasta 2 millones". */
const montoDe = (s: string) => {
  const m = s.match(/(hasta\s+|de\s+|max(imo)?\s+|aprox\.?\s+)?\$?\s?\d[\d.,]*\s?(mil|k|mdp|millones|millón|millon|mill|m)?\b(\s*(al mes|mensuales|\/mes|mensual))?/i)
  return m && esDinero(norm(m[0])) ? m[0].trim() : null
}
const esCorreo = (s: string) => /[^\s@]+@[^\s@]+\.[^\s@]+/.test(s)
const esCodigo = (t: string) => /\bvr[\s-]?\d{1,6}\b/.test(t)
// Una fecha con año (26-agosto-1985, 26/08/1985): casi siempre es un cumpleaños.
const fechaConAnio = (t: string) =>
  new RegExp(`\\b\\d{1,2}[\\s/.-]*(de\\s+)?(${MESES}|\\d{1,2})[\\s/.-]*(de(l)?\\s+)?(19|20)\\d{2}\\b`).test(t)
const pareceCita = (t: string) =>
  /^(cita|visita|recorrido)\b/.test(t) || (!!leerDia(t) && !!leerHora(t)) ||
  (esCodigo(t) && (!!leerDia(t) || !!leerHora(t)))
// 2 a 5 palabras de puras letras: puede ser un nombre.
const NO_NOMBRE = new Set(['que', 'como', 'cuantas', 'cuantos', 'tengo', 'quiero', 'hoy', 'citas', 'cita', 'busca', 'quiere', 'necesito', 'tiene', 'para', 'con', 'hola', 'gracias', 'casa', 'depa', 'renta', 'venta', 'compra', 'zona', 'colonia'])
const pareceNombre = (s: string) => /^[a-záéíóúüñ.'\s]+$/i.test(s.trim()) && s.trim().split(/\s+/).length >= 2 && s.trim().split(/\s+/).length <= 5
  && !s.trim().split(/\s+/).some(w => NO_NOMBRE.has(norm(w)))

/** Lee todo lo que se pueda de un mensaje con datos del cliente. */
export function leerPerfil(texto: string): PerfilLeido {
  const datos: DatosPerfil = {}
  const avisos: string[] = []
  const extras: string[] = []
  const cita: string[] = []
  let piezas = 0
  const poner = <K extends keyof DatosPerfil>(k: K, v: DatosPerfil[K] | null | undefined) => {
    if (v === null || v === undefined || v === '' || datos[k] !== undefined) return false
    datos[k] = v; piezas++; return true
  }
  const ponerTel = (s: string) => {
    const { tel, crudo } = telefonoMx(s)
    if (tel) return poner('telefono', tel)
    if (crudo) { avisos.push(`El teléfono "${crudo}" trae ${crudo.length} dígitos; necesito los 10 del número.`); piezas++; return true }
    return false
  }

  // Renglones; si es un solo renglón con varias cosas, también por comas / punto y coma.
  let partes = texto.split(/\r?\n+/).map(s => s.trim()).filter(Boolean)
  if (partes.length === 1 && /[,;|]/.test(partes[0])) partes = partes[0].split(/\s*[;|]\s*|,\s+(?=\S)/).map(s => s.trim()).filter(Boolean)

  for (const parte of partes) {
    const limpio = parte.replace(/^[\s•*·\-–—>]+/, '').trim()
    let et = limpio.match(/^([a-záéíóúñ .]{2,28}?)\s*[:=]\s*(.+)$/i) ?? limpio.match(/^([a-záéíóúñ ]{2,28}?)\s+[-–]\s+(.+)$/i)
    let campo = et ? ETIQUETAS.find(([re]) => re.test(norm(et![1])))?.[1] : undefined
    // "cel 4429998877", "zona centro", "presupuesto $9,000": etiqueta sin dos puntos.
    if (!campo) {
      const sin = limpio.match(/^([a-záéíóúñ]+(?: de [a-záéíóúñ]+)?)\s+(.+)$/i)
      const c2 = sin ? ETIQUETAS.find(([re]) => re.test(norm(sin[1])))?.[1] : undefined
      if (sin && c2 && !['tipo_operacion', 'nombre', 'cita', 'propiedad'].includes(c2)) { et = sin; campo = c2 }
    }
    const valor = (campo && et ? et[2] : limpio).trim()
    const t = norm(valor)

    switch (campo) {
      case 'nombre': if (poner('nombre', valor.replace(/\s+/g, ' '))) continue; break
      case 'telefono': if (ponerTel(valor)) continue; break
      case 'email': { const m = valor.match(/[^\s@]+@[^\s@]+\.[^\s@]+/); if (m && poner('email', m[0].toLowerCase())) continue; break }
      case 'presupuesto': if (poner('presupuesto', montoDe(valor) ?? valor)) continue; break
      case 'zona_busqueda': if (poner('zona_busqueda', valor)) continue; break
      case 'tipo_credito': if (poner('tipo_credito', leerCredito(t) ?? 'otro')) continue; break
      case 'tipo_operacion': {
        const op = leerOperacion(t)
        if (op) { poner('tipo_operacion', op); const cr = leerCredito(t); if (cr) poner('tipo_credito', cr); const mo = montoDe(valor); if (mo) poner('presupuesto', mo); continue }
        break
      }
      case 'num_personas': if (poner('num_personas', valor)) continue; break
      case 'mascotas': {
        const no = /^(no|ninguna?|sin)\b/.test(t)
        poner('tiene_mascotas', !no); if (!no && !/^(si|sí)$/.test(t)) poner('detalle_mascotas', valor); continue
      }
      case 'fecha_mudanza': if (poner('fecha_mudanza', valor)) continue; break
      case 'problemas_poliza': poner('problemas_poliza', !/^no\b/.test(t)); continue
      case 'nivel_interes': { const n = leerInteres(t); if (n && poner('nivel_interes', n)) continue; break }
      case 'fuente_lead': poner('fuente_lead', leerFuente(t) ?? 'otro'); continue
      case 'notas': extras.push(valor); piezas++; continue
      case 'propiedad': case 'cita': cita.push(valor); piezas++; continue
    }

    // Sin etiqueta (o etiqueta desconocida): se adivina por la forma.
    const todo = norm(limpio)
    if (esCorreo(limpio)) { poner('email', limpio.match(/[^\s@]+@[^\s@]+\.[^\s@]+/)![0].toLowerCase()); continue }
    if (pareceCita(todo) || (esCodigo(todo) && todo.replace(/\bvr[\s-]?\d+\b/, '').trim().length < 3)) { cita.push(limpio); piezas++; continue }
    if (fechaConAnio(todo)) { extras.push(et ? limpio : `Fecha: ${limpio}`); piezas++; continue }
    // Un renglón con solo el día ("lunes 21 de diciembre") o solo la hora ("2pm", "a las 5"): es de la cita.
    if (todo.split(/\s+/).length <= 7 && !esDinero(todo) && (leerHora(todo) || leerDia(todo))
        && !/^\+?[\d\s().-]{8,}$/.test(limpio)) { cita.push(limpio); piezas++; continue }
    // Un renglón que es casi puro número largo: teléfono.
    if (/^\+?[\d\s().-]{8,}$/.test(limpio) && ponerTel(limpio)) continue
    const op = leerOperacion(todo), cr = leerCredito(todo)
    if (op || cr) {
      if (op) poner('tipo_operacion', op)
      if (cr) poner('tipo_credito', cr)
      const mo = montoDe(limpio)
      if (mo) poner('presupuesto', mo)
      continue
    }
    if (/\b(se muda\w*|mudarse|mudanza|se cambia\w*)\b/.test(todo)) { poner('fecha_mudanza', limpio.replace(/^(se muda\w*|mudarse|mudanza|se cambia\w*)\s*/i, '').trim() || limpio); continue }
    if (/^(col\.?|colonia|fracc?\.?|fraccionamiento|zona|residencial|privada)\s/.test(todo)) { poner('zona_busqueda', limpio); continue }
    if (esDinero(todo)) { poner('presupuesto', montoDe(limpio) ?? limpio); continue }
    const personas = todo.match(/\b(\d+|un[oa]?|dos|tres|cuatro|cinco)\s+(adult\w*|persona\w*|nin\w*|hij\w*)\b.*?(?=\s+y\s+(un|una|\d+)\s+(perr|gat|mascot)|$)/)
    if (personas) poner('num_personas', limpio.slice(0, personas[0].length).trim())
    if (/\b(perr\w*|gat\w*|mascota\w*)\b/.test(todo)) {
      poner('tiene_mascotas', !/\b(no|sin)\s+(tiene\s+)?(perr|gat|mascot)/.test(todo))
      const mas = limpio.match(/\b((un|una|\d+)\s+)?(perr|gat|mascot)\w*(\s+\w+)?/i)
      poner('detalle_mascotas', mas ? mas[0] : limpio); continue
    }
    if (personas) continue
    // "Mario 4421112233": nombre y teléfono en el mismo renglón.
    const telEn = limpio.match(/\+?\d[\d\s().-]{8,}\d/)
    if (telEn) {
      const resto = limpio.replace(telEn[0], ' ').replace(/\s+/g, ' ').trim()
      ponerTel(telEn[0])
      if (resto && !datos.nombre && /^[a-záéíóúüñ.'\s]+$/i.test(resto) && resto.split(' ').length <= 5) poner('nombre', resto)
      else if (resto) extras.push(resto)
      continue
    }
    if (!datos.nombre && pareceNombre(limpio)) { poner('nombre', limpio.replace(/\s+/g, ' ')); continue }
    if (limpio.length >= 2) { extras.push(limpio); piezas++ }
  }

  if (extras.length) datos.notas = extras.join(' · ')
  return { datos, cita: cita.join(' '), avisos, piezas }
}

/** ¿El mensaje trae un perfil (varios datos a la vez) y no una sola respuesta? */
export function esPerfil(texto: string): boolean {
  if (/^__/.test(texto.trim())) return false
  const renglones = texto.split(/\r?\n/).filter(s => s.trim()).length
  const p = leerPerfil(texto)
  return renglones >= 2 ? p.piezas >= 2 : p.piezas >= 3
}

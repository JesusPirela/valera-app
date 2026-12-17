// Ficha PDF y descarga de fotos de una propiedad.
//
// Viven aquí (y no dentro de la pantalla de la propiedad) para que también los
// use Valeria: "pdf del 2953" / "fotos" se generan y bajan sin salir del chat.
// El código es el mismo que tenía detalle-propiedad.tsx, movido tal cual; la
// pantalla le pasa su estado por `ctx` y Valeria arma uno con
// contextoIndependiente().
import { Platform, Alert } from 'react-native'
import { Asset } from 'expo-asset'
import * as FileSystem from 'expo-file-system'
import * as MediaLibrary from 'expo-media-library'
import { supabase } from './supabase'
import { getUsuarioActual } from './sesion'
import { conTimeout } from './redIntentos'
import { imagenParaGaleria, proxyImagen, thumb } from './img'
import { rotarFotos, lotePublicacion } from './orden-fotos'
import { marcarDesbloqueada } from './publicarUnlock'
import { asegurarPermisoGaleria } from './permiso-galeria'
import { registrarAccion } from './gamification'
import { esAliado, esPlusOMejor, esStaffSupervision } from './permisos'
import { esAdminPrincipal, NOMBRE_MARCA } from './adminsPrincipales'
import { IdiomaFicha, tf, tipoOperacionLabel, formatPrecioLang, traducirFicha } from './ficha-i18n'

export type Propiedad = {
  id: string
  codigo: string
  titulo: string
  precio: number | null
  precio_anterior: number | null
  precio_actualizado_at: string | null
  direccion: string
  operacion: string | null
  tipo: string | null
  estado: string | null
  recamaras: number | null
  banos: number | null
  medios_banos: number | null
  m2: number | null
  m2_terreno: number | null
  estacionamientos: number | null
  descripcion: string | null
  created_by: string | null
  asesor_id: string | null
  exclusiva: boolean | null
  es_constructora: boolean | null
  nombre_constructora: string | null
  inmobiliaria_id: string | null
  inmobiliarias: { nombre: string; logo_url: string | null; exclusiva: boolean; es_aliada: boolean | null; comparte_catalogo: boolean | null } | null
  asesores: { nombre: string; inmobiliaria: string | null; telefono: string | null } | null
  lat: number | null
  lng: number | null
  video_url: string | null
  url_origen: string | null
  propiedad_imagenes: { url: string; orden: number }[]
}

export type SubidoPor = { nombre: string; telefono: string | null; colorFicha: string | null }

const GMAPS_KEY = 'AIzaSyCPML-wonbnHif1HswVfTk-ypInP1u94sE'

export type Marca = { nombre: string; logo_url: string | null } | null

export type DetallePropiedad = {
  propiedad: Propiedad | null; subidoPor: SubidoPor | null; nombreUsuario: string | null
  rol: string | null; marca: Marca; miInmobiliariaId: string | null; sinAcceso: boolean
}

/** Lo que pedía la pantalla de la propiedad al abrirse (mismas reglas de acceso). */
export async function cargarDetallePropiedad(id: string, vistaComo?: string | null): Promise<DetallePropiedad> {
  const { data: { session } } = await supabase.auth.getSession()
  const userId = session?.user?.id

  // Sesión fresca ANTES de leer: el mismo problema que ya se resolvió en
  // togglePublicacion() — si el usuario copia la descripción/fotos y se va
  // a pegarlas a Marketplace, al volver el token pudo expirar mientras la
  // app estaba en segundo plano, y el refresh interno de supabase-js se
  // cuelga a mitad del fetch (sobre todo en Android). Con
  // refetchOnMount:'always' eso disparaba justo al regresar, la consulta
  // tronaba y, si ya no quedaba caché de esta propiedad, la ficha completa
  // se reemplazaba por "No se pudo cargar la propiedad." — literalmente
  // "se desaparecía" en el peor momento, justo cuando ya se iba a marcar
  // como publicada.
  try {
    const expMs = (session?.expires_at ?? 0) * 1000
    if (session && expMs - Date.now() < 60_000) {
      await conTimeout(supabase.auth.refreshSession(), 8000).catch(() => {})
    }
  } catch { /* no bloquear la carga por esto */ }

  let nombreUsuario: string | null = null
  let rol: string | null = null
  // La marca de quien genera la ficha. Para el equipo es la nuestra; para
  // una inmobiliaria aliada es la SUYA, y si no han subido logo no va
  // ninguno: antes que colarles el nuestro, mejor sin logo.
  let marca: { nombre: string; logo_url: string | null } | null = null
  let miInmob: string | null = null
  if (userId) {
    const { data: miPerfil } = await supabase
      .from('profiles').select('nombre, role, inmobiliaria_id').eq('id', userId).maybeSingle()
    nombreUsuario = miPerfil?.nombre ?? null
    rol = miPerfil?.role ?? null
    miInmob = (miPerfil as any)?.inmobiliaria_id ?? null
    if (miInmob && (rol === 'aliado_admin' || rol === 'aliado_agente')) {
      const { data: ag } = await supabase
        .from('inmobiliarias').select('nombre, logo_url').eq('id', miInmob).maybeSingle()
      if (ag) marca = { nombre: ag.nombre, logo_url: ag.logo_url ?? null }
    }
  }
  rol = vistaComo ?? rol  // rol efectivo (admin "viendo como")

  const SELECT_PROPIEDAD = 'id, codigo, titulo, precio, precio_anterior, precio_actualizado_at, direccion, operacion, tipo, estado, recamaras, banos, medios_banos, m2, m2_terreno, estacionamientos, descripcion, created_at, created_by, asesor_id, exclusiva, es_constructora, nombre_constructora, inmobiliaria_id, video_url, url_origen, inmobiliarias(nombre, logo_url, exclusiva, es_aliada, comparte_catalogo), asesores(nombre, inmobiliaria, telefono), lat, lng, propiedad_imagenes(url, orden)'

  let { data, error } = await supabase.from('propiedades').select(SELECT_PROPIEDAD).eq('id', id).single()

  // Error de auth (token recién expirado, el refresh de arriba no alcanzó
  // a tiempo) → refrescar y reintentar UNA vez antes de rendirse.
  if (error && /jwt|token|expir|unauthor|not authenticated|no autenticado|401|403/i.test(error.message ?? '')) {
    try { await conTimeout(supabase.auth.refreshSession(), 8000) } catch { /* el reintento decide */ }
    ;({ data, error } = await supabase.from('propiedades').select(SELECT_PROPIEDAD).eq('id', id).single())
  }

  if (error) throw error

  const dataNormalizada = {
    ...data,
    inmobiliarias: Array.isArray((data as any).inmobiliarias) ? (data as any).inmobiliarias[0] ?? null : (data as any).inmobiliarias,
    asesores: Array.isArray((data as any).asesores) ? (data as any).asesores[0] ?? null : (data as any).asesores,
  }

  // Restricción: Prospectador/Nuevo no pueden ver propiedades de inmobiliarias exclusivas
  if (!esPlusOMejor(rol)) {
    const propiedadAny = dataNormalizada as unknown as Propiedad
    if (propiedadAny.exclusiva || propiedadAny.inmobiliarias?.exclusiva) {
      return { propiedad: null, subidoPor: null, nombreUsuario, rol, marca, miInmobiliariaId: null, sinAcceso: true as const }
    }
  }

  // Las propiedades en borrador (sin precio todavía) no se publican: nadie
  // fuera del staff debe poder verlas aunque entren con el link directo.
  if (dataNormalizada.estado === 'borrador' && !esStaffSupervision(rol)) {
    return { propiedad: null, subidoPor: null, nombreUsuario, rol, marca, miInmobiliariaId: null, sinAcceso: true as const }
  }

  let subidoPor: SubidoPor | null = null

  // Usar siempre el perfil del admin que creó la propiedad para coordinar citas
  if (dataNormalizada.created_by) {
    const { data: perfil } = await supabase
      .from('profiles').select('nombre, telefono, color_ficha').eq('id', dataNormalizada.created_by).maybeSingle()
    if (perfil) {
      // Ante un usuario normal, solo se nombra a las cuentas de la casa. Si la
      // subió un asesor con rol admin, se muestra la marca en vez de su nombre.
      // El teléfono no se toca: la cita y el WhatsApp siguen yendo a quien
      // corresponde. El staff ve siempre el nombre real.
      const ocultarNombre = !esStaffSupervision(rol) && !esAdminPrincipal(dataNormalizada.created_by)
      subidoPor = {
        nombre: ocultarNombre ? NOMBRE_MARCA : (perfil.nombre ?? 'Admin'),
        telefono: perfil.telefono ?? null,
        colorFicha: (perfil as any).color_ficha ?? null,
      }
    }
  }

  return { propiedad: dataNormalizada as unknown as Propiedad, subidoPor, nombreUsuario, rol, marca, miInmobiliariaId: miInmob ?? null, sinAcceso: false as const }
}

export type CtxFicha = {
  propiedad: Propiedad | null
  marcaAliado: Marca
  subidoPor: SubidoPor | null
  uid: string | null
  setGenerandoPDF: (v: boolean) => void
  setDescargando: (v: boolean) => void
  obtenerImagenesCompletas: () => Promise<{ url: string; orden: number }[]>
  yaLaPubliqueYo: () => Promise<boolean>
  registrarActividad: (tipo: 'vista' | 'descarga') => Promise<void>
  premiarDescarga: () => Promise<void>
}

export function crearAccionesFicha(ctx: CtxFicha) {
  const {
    propiedad, marcaAliado, subidoPor, uid, setGenerandoPDF, setDescargando,
    obtenerImagenesCompletas, yaLaPubliqueYo, registrarActividad, premiarDescarga,
  } = ctx

  async function getLogoBase64(): Promise<string> {
    try {
      if (Platform.OS === 'web') {
        const logoModule = require('../assets/logo-recortado.png')
        const uri = typeof logoModule === 'string' ? logoModule : (logoModule?.uri ?? '')
        if (!uri) return ''
        try {
          const res = await fetch(uri)
          const blob = await res.blob()
          return await new Promise<string>((resolve, reject) => {
            const reader = new FileReader()
            reader.onloadend = () => resolve(reader.result as string)
            reader.onerror = reject
            reader.readAsDataURL(blob)
          })
        } catch {
          return uri
        }
      }
      const asset = Asset.fromModule(require('../assets/logo-recortado.png'))
      await asset.downloadAsync()
      if (!asset.localUri) return ''
      const b64 = await FileSystem.readAsStringAsync(asset.localUri, { encoding: FileSystem.EncodingType.Base64 })
      return `data:image/png;base64,${b64}`
    } catch { return '' }
  }

  // Devuelve null si no se pudo descargar/optimizar la imagen — el llamador
  // debe OMITIRLA del PDF. Nunca hay que caer de vuelta a la URL original
  // sin redimensionar: con internet inestable basta que una de varias fotos
  // falle para que el WebView de Android tenga que decodificarla a
  // resolución completa al renderizar el PDF, reproduciendo el mismo
  // OutOfMemoryError que se intenta evitar.
  async function imagenABase64(url: string, _anchoMax = 1100): Promise<string | null> {
    if (Platform.OS === 'web') {
      // Carga la imagen con crossOrigin='anonymous' (CORS: * confirmado en bucket propiedades)
      // y convierte via canvas.toDataURL. Esto evita todo problema de fetch/CORS/supabase client.
      const cargarConCanvas = (): Promise<string | null> =>
        new Promise((resolve) => {
          const img = new window.Image()
          img.crossOrigin = 'anonymous'
          const timer = setTimeout(() => { img.src = ''; resolve(null) }, 20000)
          img.onload = () => {
            clearTimeout(timer)
            try {
              const MAX = 1100
              const ratio = Math.min(1, MAX / (img.naturalWidth || 1), MAX / (img.naturalHeight || 1))
              const canvas = document.createElement('canvas')
              canvas.width  = Math.round((img.naturalWidth  || 1) * ratio)
              canvas.height = Math.round((img.naturalHeight || 1) * ratio)
              const ctx = canvas.getContext('2d')
              if (!ctx) { resolve(null); return }
              ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
              const data = canvas.toDataURL('image/jpeg', 0.88)
              resolve(data && data.length > 100 ? data : null)
            } catch (e) {
              console.error('[PDF] canvas error:', url, e)
              resolve(null)
            }
          }
          img.onerror = (e) => {
            clearTimeout(timer)
            console.error('[PDF] img error:', url, e)
            resolve(null)
          }
          // Se carga SIEMPRE vía proxy (wsrv): agrega CORS y normaliza el
          // formato, así funcionan también las fotos de CDNs externos (CloudFront
          // sin CORS) que dejaban las fichas sin imágenes. Cache-bust incluido.
          const viaProxy = proxyImagen(url, { width: 1100 }) ?? url
          img.src = viaProxy + (viaProxy.includes('?') ? '&' : '?') + '_pdf=' + Date.now()
        })

      // Primer intento con canvas
      const r1 = await cargarConCanvas()
      if (r1) return r1

      // Fallback: fetch + FileReader (también por proxy, para CORS)
      try {
        const resp = await fetch(proxyImagen(url, { width: 1100 }) ?? url)
        if (resp.ok) {
          const blob = await resp.blob()
          const b64 = await new Promise<string | null>((res) => {
            const reader = new FileReader()
            reader.onloadend = () => res(typeof reader.result === 'string' && reader.result.length > 100 ? reader.result : null)
            reader.onerror = () => res(null)
            reader.readAsDataURL(blob)
          })
          if (b64) return b64
        }
      } catch (e) {
        console.error('[PDF] fetch fallback error:', url, e)
      }

      return null
    }
    // Nativo: se descarga la imagen al sistema de archivos y se lee como base64.
    // Se intenta PRIMERO la versión redimensionada por el proxy (wsrv, liviana);
    // si el proxy falla o tarda, se cae a la imagen ORIGINAL directa de Supabase.
    // Así el PDF nunca sale sin fotos aunque el proxy esté lento/caído (era la
    // causa de las fichas sin imágenes tras cambiar thumb() a wsrv).
    const candidatas = [
      proxyImagen(url, { width: _anchoMax, quality: 72 }) ?? url,
      url, // respaldo: original directo, sin proxy
    ]
    for (const candidata of candidatas) {
      for (let intento = 1; intento <= 2; intento++) {
        try {
          const localUri = FileSystem.cacheDirectory + 'ficha_img_' + Math.random().toString(36).slice(2) + '.jpg'
          const { uri } = await conTimeout(FileSystem.downloadAsync(candidata, localUri), 15000)
          const base64 = await FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64 })
          FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {})
          if (!base64) throw new Error('descarga vacía')
          return `data:image/jpeg;base64,${base64}`
        } catch {
          if (intento < 2) await new Promise((r) => setTimeout(r, 500 * intento))
        }
      }
    }
    return null
  }

  async function generarFichaPDF(lang: IdiomaFicha = 'es') {
    if (!propiedad) return

    setGenerandoPDF(true)
    try {
      // En inglés: traducir título y descripción (DeepL, con caché). Si por lo
      // que sea no llega la traducción, se sigue con el texto en español para
      // no dejar la ficha a medias.
      let tituloTxt = propiedad.titulo
      let descTxt = propiedad.descripcion
      if (lang === 'en') {
        const tr = await traducirFicha(propiedad.codigo)
        if (tr?.titulo_en) tituloTxt = tr.titulo_en
        if (tr?.descripcion_en) descTxt = tr.descripcion_en
      }
      // Color de la ficha según quién subió la propiedad (created_by).
      // Configurable por admin; por defecto el teal de Valera.
      const colorFicha = subidoPor?.colorFicha || '#0a2a5e'
      const colorFichaMap = colorFicha.replace('#', '0x')

      const esc = (s: string | null | undefined) =>
        (s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

      const en = lang === 'en'
      // Título de sección con la regla dorada→azul característica de la ficha.
      const sec = (t: string) => `<div class="seccion">${esc(t)}</div><div class="seccion-rule"></div>`

      // Convierte emoji en <img> embebida como data URI para que se vean en el PDF.
      // Android: descarga PNG 72x72 de Twemoji vía FileSystem (mismo mecanismo que
      // las fotos de la propiedad). data:image/png siempre funciona en el renderer
      // de impresión de Android; data:image/svg+xml no renderiza en ese contexto.
      // Web: mantiene SVG vía fetch (mayor calidad vectorial en jsPDF).
      // Construye el mapa emoji→<img> (Twemoji) para un texto dado. Extraído de
      // prepararDescripcionPDF para poder reutilizarlo en la sección de
      // "Distribución de espacios" (que también lleva emojis).
      const construirMapaEmojis = async (texto: string): Promise<Map<string, string>> => {
        const EMOJI_RE = /[\u{1F300}-\u{1FAFF}]|[\u{2600}-\u{27BF}]|[\u{1F900}-\u{1F9FF}]|[\u{231A}\u{231B}\u{23E9}-\u{23F3}\u{2702}\u{2705}\u{2708}-\u{270D}\u{270F}\u{2712}\u{2714}\u{2716}\u{2721}\u{2728}\u{274C}\u{274E}\u{2753}-\u{2755}\u{2757}\u{2764}\u{2795}-\u{2797}\u{27A1}\u{27B0}\u{27BF}]/gu
        const uniqueEmoji = [...new Set([...texto.matchAll(EMOJI_RE)].map(m => m[0]))]
        const emojiMap = new Map<string, string>()
        await Promise.all(uniqueEmoji.map(async (emoji) => {
          try {
            const cp = [...emoji]
              .map(c => c.codePointAt(0)!)
              .filter(c => c !== 0xFE0F && c !== 0xFE0E && c !== 0x200D)
              .map(c => c.toString(16))
              .join('-')
            if (!cp) return

            if (Platform.OS !== 'web') {
              // Nativo: PNG descargado a caché temporal y leído como base64.
              // PNG es el formato que el renderer de impresión de Android soporta
              // siempre; SVG data URI no renderiza en ese contexto.
              const localUri = FileSystem.cacheDirectory + `emoji_${cp}.png`
              try {
                const { status } = await conTimeout(
                  FileSystem.downloadAsync(
                    `https://cdn.jsdelivr.net/npm/@twemoji/api@latest/assets/72x72/${cp}.png`,
                    localUri,
                  ),
                  8000,
                )
                if (status !== 200) return
                const b64 = await FileSystem.readAsStringAsync(localUri, { encoding: FileSystem.EncodingType.Base64 })
                FileSystem.deleteAsync(localUri, { idempotent: true }).catch(() => {})
                if (!b64) return
                emojiMap.set(emoji, `<img src="data:image/png;base64,${b64}" style="height:1.1em;width:1.1em;vertical-align:middle;margin:0 1px;">`)
              } catch {
                FileSystem.deleteAsync(localUri, { idempotent: true }).catch(() => {})
              }
            } else {
              // Web: SVG vectorial vía fetch
              const resp = await fetch(`https://cdn.jsdelivr.net/npm/@twemoji/api@latest/assets/svg/${cp}.svg`)
              if (!resp.ok) return
              const svgText = await resp.text()
              const b64 = btoa(unescape(encodeURIComponent(svgText)))
              emojiMap.set(emoji, `<img src="data:image/svg+xml;base64,${b64}" style="height:1em;width:1em;vertical-align:middle;margin:0 1px;">`)
            }
          } catch { /* deja el emoji como texto si falla */ }
        }))
        return emojiMap
      }

      // Reemplaza los glifos de emoji por sus <img> según el mapa dado.
      const aplicarEmojis = (texto: string, mapa: Map<string, string>): string => {
        let result = texto
        for (const [emoji, img] of mapa) result = result.split(emoji).join(img)
        return result
      }

      const prepararDescripcionPDF = async (desc: string): Promise<string> => {
        const mapa = await construirMapaEmojis(desc)
        const result = aplicarEmojis(esc(desc), mapa)
        // Compactar: quitar espacios sobrantes al final de línea y COLAPSAR las
        // líneas en blanco (el texto suele traer dobles saltos `\n\n` que en el
        // PDF se veían como huecos enormes entre cada renglón). Queda una lista
        // limpia, un renglón por punto.
        return result
          .replace(/[ \t]+\n/g, '\n')
          .replace(/(?:\r?\n){2,}/g, '\n')
          .replace(/^\s+|\s+$/g, '')
          .replace(/\r?\n/g, '<br>')
      }

      const precio = formatPrecioLang(propiedad.precio, lang)
      // "Casa en Renta" (es) / "House for Rent" (en). Ya viene unido.
      const tipoOp = tipoOperacionLabel(propiedad.tipo, propiedad.operacion, lang)

      const imagenes = await obtenerImagenesCompletas()

      // Presupuesto de memoria del PDF: el WebView de impresión en Android tiene
      // poca tolerancia a HTMLs pesados con muchas imágenes base64. Con 14 fotos
      // a 900px el WebView se congela sin crashear (promise que nunca resuelve).
      // Android: lotes de 4 en paralelo — 13 simultáneas saturaban el stack de
      // red y todas fallaban; 1 por 1 tardaba ~40 s. Lotes de 4 ≈ 4 rondas ~12 s.
      const esWeb = Platform.OS === 'web'
      const esAndroid = Platform.OS === 'android'
      const maxFotos = esAndroid ? 13 : 14
      const anchoPrincipal = esWeb ? 1100 : esAndroid ? 600 : 900
      const anchoGaleria = esWeb ? 700 : esAndroid ? 340 : 560

      const descargarEnLotes = async (
        items: { url: string; orden: number }[],
        tamLote: number,
      ): Promise<Array<{ url: string; orden: number; src: string | null }>> => {
        const resultados: Array<{ url: string; orden: number; src: string | null }> = []
        for (let i = 0; i < items.length; i += tamLote) {
          const lote = items.slice(i, i + tamLote)
          const srcs = await Promise.all(
            lote.map((img, j) => imagenABase64(img.url, i + j === 0 ? anchoPrincipal : anchoGaleria))
          )
          lote.forEach((img, j) => {
            if (!srcs[j]) console.error('[PDF] imagen no cargó:', img.url)
            resultados.push({ ...img, src: srcs[j] })
          })
        }
        return resultados
      }

      const batch = imagenes.slice(0, maxFotos)
      const tamLote = esAndroid ? 4 : 6
      const [imagenesConSrcRaw, logoSrc, inmobiliariaLogoSrc] = await Promise.all([
        esWeb
          ? Promise.all(batch.map(async (img, i) => {
              const src = await imagenABase64(img.url, i === 0 ? anchoPrincipal : anchoGaleria)
              if (!src) console.error('[PDF] imagen no cargó:', img.url)
              return { ...img, src }
            }))
          : descargarEnLotes(batch, tamLote),
        // El logo de la cabecera. Para una cuenta aliada es el SUYO; si no
        // subieron ninguno va vacío y la ficha sale sin logo, que la
        // plantilla ya contempla. Nunca el nuestro en una ficha suya.
        marcaAliado
          ? (marcaAliado.logo_url ? imagenABase64(marcaAliado.logo_url).then(x => x ?? '') : Promise.resolve(''))
          : getLogoBase64(),
        propiedad.inmobiliarias?.logo_url ? imagenABase64(propiedad.inmobiliarias.logo_url) : Promise.resolve(null),
      ])

      // Omitir las fotos que no se pudieron descargar/optimizar (mejor una
      // ficha con menos fotos que arriesgar un crash por memoria).
      const imagenesConSrc = imagenesConSrcRaw.filter(
        (img): img is typeof img & { src: string } => !!img.src
      )

      console.log(`[PDF] ${imagenesConSrc.length}/${imagenes.length} imágenes cargadas`)
      const imagenPrincipal = imagenesConSrc[0]
      // Galería en UN solo flujo (2 por fila) que arranca justo después de la
      // descripción. Antes se agrupaban de 6 con salto de página forzado por
      // grupo, lo que dejaba un hueco grande antes de las fotos. Ahora cada foto
      // evita cortarse a la mitad (break-inside en .foto-galeria) pero el flujo
      // sigue de una página a la otra, sin huecos.
      const fotosRestantes = imagenesConSrc.slice(1)
      const galeriaHTML = fotosRestantes.length > 0
        ? `<div class="seccion-grupo">${sec(lang === 'en' ? 'Photo gallery' : 'Galería de fotos')}</div>
           <div class="fotos">${fotosRestantes.map(img => `<img src="${img.src}" class="foto-galeria" />`).join('')}</div>`
        : ''

      const cars: string[] = []
      if (propiedad.recamaras != null) cars.push(`<div class="car"><span class="car-val">${propiedad.recamaras}</span><span class="car-lbl">${tf(lang, 'recamarasFull')}</span></div>`)
      if (propiedad.banos != null) cars.push(`<div class="car"><span class="car-val">${propiedad.banos}</span><span class="car-lbl">${tf(lang, 'banosFull')}</span></div>`)
      if (propiedad.medios_banos != null && propiedad.medios_banos > 0) cars.push(`<div class="car"><span class="car-val">${propiedad.medios_banos}</span><span class="car-lbl">${propiedad.medios_banos === 1 ? tf(lang, 'medioBanoSing') : tf(lang, 'medioBanoPlur')}</span></div>`)
      if (propiedad.m2 != null) cars.push(`<div class="car"><span class="car-val">${propiedad.m2}</span><span class="car-lbl">${tf(lang, 'm2constFull')}</span></div>`)
      if (propiedad.m2_terreno != null) cars.push(`<div class="car"><span class="car-val">${propiedad.m2_terreno}</span><span class="car-lbl">${tf(lang, 'm2terrenoFull')}</span></div>`)
      if (propiedad.estacionamientos != null) cars.push(`<div class="car"><span class="car-val">${propiedad.estacionamientos}</span><span class="car-lbl">${tf(lang, 'estacionamientosFull')}</span></div>`)

      // Mapa estático de Google si hay coordenadas
      let mapaHTML = ''
      if (propiedad.lat && propiedad.lng) {
        const lat = propiedad.lat
        const lng = propiedad.lng
        const staticUrl = esAndroid
          ? `https://maps.googleapis.com/maps/api/staticmap?center=${lat},${lng}&zoom=15&size=400x200&scale=1&markers=color:${colorFichaMap}%7C${lat},${lng}&key=${GMAPS_KEY}`
          : `https://maps.googleapis.com/maps/api/staticmap?center=${lat},${lng}&zoom=15&size=740x340&scale=2&markers=color:${colorFichaMap}%7C${lat},${lng}&key=${GMAPS_KEY}`
        const mapSrc = await imagenABase64(staticUrl)
        mapaHTML = `
          <div class="seccion-grupo">
            ${sec(lang === 'en' ? 'Location' : 'Ubicación')}
            <div class="mapa-box">
              ${mapSrc ? `<img src="${mapSrc}" class="mapa-img" />` : ''}
              <div class="mapa-dir">📍 ${esc(propiedad.direccion)}</div>
            </div>
          </div>`
      }

      const descHTML = descTxt ? await prepararDescripcionPDF(descTxt) : null

      // ── Distribución de espacios (emojis dinámicos) ─────────────────────────
      // Regla de oro de la guía de fichas: "el emoji sigue al dato, nunca al
      // revés". Solo se listan espacios que la propiedad REALMENTE tiene, a
      // partir de sus datos estructurados. No se inventan jardines, albercas ni
      // cocinas: la BD no los registra, así que no aparecen. Si en el futuro se
      // capturan más espacios, se agregan aquí.
      const espacios: { emoji: string; nombre: string }[] = []
      const nRec = propiedad.recamaras ?? 0
      for (let i = 0; i < nRec; i++) {
        espacios.push({
          emoji: '🛏️',
          nombre: i === 0
            ? (en ? 'Master bedroom' : 'Recámara principal')
            : (en ? `Bedroom ${i + 1}` : `Recámara ${i + 1}`),
        })
      }
      if (propiedad.banos != null && propiedad.banos > 0) {
        espacios.push({
          emoji: '🚿',
          nombre: propiedad.banos === 1
            ? (en ? '1 full bathroom' : '1 baño completo')
            : (en ? `${propiedad.banos} full bathrooms` : `${propiedad.banos} baños completos`),
        })
      }
      if (propiedad.medios_banos != null && propiedad.medios_banos > 0) {
        espacios.push({
          emoji: '🚽',
          nombre: propiedad.medios_banos === 1
            ? (en ? 'Half bathroom' : 'Medio baño')
            : (en ? `${propiedad.medios_banos} half bathrooms` : `${propiedad.medios_banos} medios baños`),
        })
      }
      if (propiedad.estacionamientos != null && propiedad.estacionamientos > 0) {
        espacios.push({
          emoji: '🚗',
          nombre: propiedad.estacionamientos === 1
            ? (en ? 'Parking for 1 car' : 'Estacionamiento (1 auto)')
            : (en ? `Parking for ${propiedad.estacionamientos} cars` : `Estacionamiento (${propiedad.estacionamientos} autos)`),
        })
      }
      let espaciosHTML = ''
      if (espacios.length > 0) {
        const mapaEsp = await construirMapaEmojis(espacios.map(e => e.emoji).join(' '))
        const filas = espacios.map(e =>
          `<div class="espacio"><span class="espacio-emoji">${aplicarEmojis(e.emoji, mapaEsp)}</span><span class="espacio-nombre">${esc(e.nombre)}</span></div>`
        ).join('')
        espaciosHTML = `<div class="seccion-grupo">${sec(en ? 'Layout' : 'Distribución de espacios')}<div class="espacios">${filas}</div></div>`
      }

      const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${propiedad.codigo ?? 'ficha'}</title><style>
        * {
          box-sizing: border-box; margin: 0; padding: 0;
          -webkit-print-color-adjust: exact; print-color-adjust: exact; color-adjust: exact;
        }
        body { font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; color: #1a1a2e; background: #f5f8fc; }
        /* Header azul, contenido centrado (logo → código → nombre → ciudad → precio → tipo). */
        .header { background-color: ${colorFicha}; text-align: center; }
        /* Foto principal ARRIBA con el precio encima: es lo que se ve en la
           miniatura del PDF (WhatsApp/descargas) sin abrirlo. */
        /* Se intentó forzar un alto fijo (con y sin object-fit) para que el
           precio quedara más arriba, pero en ambos casos la miniatura de
           WhatsApp dejó de mostrar CUALQUIER foto — no solo no mejoró, se
           rompió. Vuelta al original: sin altura fija ni object-fit, alto
           AUTOMÁTICO = proporción natural (es lo único que ha mostrado foto
           de verdad en las pruebas). */
        .hero-top { position: relative; width: 100%; overflow: hidden; background: #12304a; }
        /* Clase propia para la FOTO (no ".hero-top img", que también pegaba al logo
           y lo agrandaba al 100% por ser más específica → salía gigante). */
        /* Alto fijo, no "auto".
         *
         * Con "auto" una foto vertical de celular se renderiza a 1,422 px
         * sobre los 800 del documento: 1.7 páginas de A4 para UNA foto, y el
         * cortador de páginas la parte por la mitad porque no encuentra
         * ningún renglón blanco donde cortar. Medido con VR-2730.
         *
         * 520 px (≈387 pt) deja la primera página con el encabezado, la foto
         * completa y las características. Recorta igual que la galería, que
         * ya usa alto fijo con object-fit: cover. */
        .hero-photo { width: 100%; height: 520px; object-fit: cover; object-position: center; display: block; }
        /* Logo PEQUEÑO en la esquina superior derecha de la foto. */
        .hero-logo-corner { position: absolute; top: 14px; right: 14px; width: 56px; height: auto; border-radius: 9px; }
        /* La info va ARRIBA de la foto, no debajo.
         *
         * El precio vivía encima de la foto y el código, el título y la
         * dirección debajo de ella. Con una foto vertical eso deja la primera
         * pantalla entera en foto: la vista previa de WhatsApp (y la
         * miniatura del PDF) enseñaban una fachada sin precio, sin título y
         * sin a quién pertenece. Ahora lo primero que se ve, sin abrir nada,
         * es qué es, dónde está y cuánto cuesta. */
        .header-info { padding: 20px 28px 20px; }
        .header-logo { height: 58px; max-width: 150px; object-fit: contain; border-radius: 12px; margin: 6px auto 0; display: block; }
        .codigo { font-size: 11px; color: rgba(255,255,255,0.72); font-weight: 700; letter-spacing: 4px; text-transform: uppercase; margin-bottom: 8px; }
        .titulo { font-size: 24px; font-weight: 800; color: #fff; margin-bottom: 5px; line-height: 1.15; }
        .ciudad { font-size: 13px; color: rgba(255,255,255,0.72); margin-bottom: 12px; }
        .precio { font-size: 33px; font-weight: 800; color: #FFD700; margin-bottom: 5px; letter-spacing: 0.5px; }
        .tipo-op { font-size: 11px; color: rgba(255,255,255,0.72); font-weight: 700; letter-spacing: 2.5px; text-transform: uppercase; }
        /* Cuerpo gris claro */
        .body { padding: 26px 32px 30px; background: #f5f8fc; }
        .inmob-logo-wrap { text-align: center; margin-bottom: 20px; }
        .inmob-logo { max-height: 74px; max-width: 220px; object-fit: contain; }
        .inmob-nombre { font-size: 11px; color: #8a94a6; font-weight: 600; margin-top: 4px; }
        /* Título de sección + regla dorada→azul */
        .seccion { font-size: 13px; font-weight: 800; color: ${colorFicha}; letter-spacing: 1.5px; text-transform: uppercase; margin-top: 24px; clear: both; }
        .seccion-rule { height: 3px; border-radius: 2px; margin: 8px 0 16px; background: linear-gradient(to right, #FFD700 0, #FFD700 64px, ${colorFicha} 64px, ${colorFicha} 100%); }
        .seccion-grupo { break-inside: avoid; page-break-inside: avoid; overflow: hidden; }
        /* Tarjetas de características: 3 por fila, blancas, con borde izquierdo azul */
        .cars { display: flex; flex-wrap: wrap; gap: 14px; margin-bottom: 4px; }
        .car { width: calc(33.333% - 10px); background: #fff; border-radius: 10px; border-left: 4px solid ${colorFicha}; padding: 16px 12px; text-align: center; box-shadow: 0 1px 3px rgba(10,42,94,0.08); break-inside: avoid; page-break-inside: avoid; }
        .car-val { display: block; font-size: 25px; font-weight: 800; color: ${colorFicha}; }
        .car-lbl { display: block; font-size: 10px; color: #8a94a6; font-weight: 700; letter-spacing: 0.6px; text-transform: uppercase; margin-top: 5px; }
        /* Descripción */
        .desc { display: block; clear: both; font-size: 14px; font-weight: 500; line-height: 1.55; color: #444; margin-bottom: 4px; word-break: break-word; white-space: normal; overflow: visible; break-inside: avoid; page-break-inside: avoid; }
        /* Distribución de espacios: 2 columnas, etiqueta azul negrita */
        .espacios { display: flex; flex-wrap: wrap; margin-bottom: 4px; }
        .espacio { width: 50%; display: flex; align-items: center; gap: 9px; padding: 8px 12px 8px 0; break-inside: avoid; page-break-inside: avoid; }
        .espacio-emoji { font-size: 17px; line-height: 1; flex-shrink: 0; }
        .espacio-nombre { font-size: 13px; font-weight: 700; color: ${colorFicha}; }
        /* Galería: 3 por fila */
        .fotos { display: flex; flex-wrap: wrap; gap: 12px; margin-bottom: 4px; }
        .foto-galeria { width: calc(33.333% - 8px); height: 190px; object-fit: cover; background: ${colorFicha}; border-radius: 8px; break-inside: avoid; page-break-inside: avoid; }
        /* Mapa */
        .mapa-box { border-radius: 10px; overflow: hidden; margin-bottom: 4px; box-shadow: 0 1px 3px rgba(10,42,94,0.08); break-inside: avoid; page-break-inside: avoid; }
        .mapa-img { width: 100%; height: 320px; object-fit: cover; display: block; }
        .mapa-dir { background: #fff; padding: 10px 14px; font-size: 12px; color: ${colorFicha}; font-weight: 600; }
        /* Footer azul con borde dorado */
        .footer { background-color: ${colorFicha}; border-top: 4px solid #FFD700; text-align: center; padding: 24px 20px; }
        .footer-marca { color: #FFD700; font-weight: 800; font-size: 14px; letter-spacing: 1.5px; margin-bottom: 7px; }
        .footer-linea { color: rgba(255,255,255,0.85); font-size: 12px; margin-bottom: 3px; }
        .footer-handle { font-weight: 700; color: #fff; }
        .footer-eslogan { color: rgba(255,255,255,0.6); font-size: 11px; font-style: italic; margin-top: 9px; }
      </style></head><body>
      <div class="header">
        <div class="header-info">
          <div class="codigo">${esc(propiedad.codigo)}</div>
          <div class="titulo">${esc(tituloTxt)}</div>
          <div class="ciudad">${esc(propiedad.direccion)}</div>
          <div class="precio">${precio}</div>
          <div class="tipo-op">${esc(tipoOp)} • MXN</div>
          ${!imagenPrincipal && logoSrc ? `<img src="${logoSrc}" class="header-logo" />` : ''}
        </div>
        ${imagenPrincipal ? `
          <div class="hero-top">
            <img src="${imagenPrincipal.src}" class="hero-photo" />
            ${logoSrc ? `<img src="${logoSrc}" class="hero-logo-corner" />` : ''}
          </div>` : ''}
      </div>
      <div class="body">
        ${inmobiliariaLogoSrc ? `<div class="inmob-logo-wrap">
          <img src="${inmobiliariaLogoSrc}" class="inmob-logo" />
          ${propiedad.inmobiliarias?.nombre ? `<div class="inmob-nombre">${esc(propiedad.inmobiliarias.nombre)}</div>` : ''}
        </div>` : ''}
        ${cars.length > 0 ? `<div class="seccion-grupo"><div class="cars">${cars.join('')}</div></div>` : ''}
        ${descHTML !== null && descHTML.trim() !== '' ? `<div class="seccion-grupo">${sec(tf(lang, 'descripcion'))}<div class="desc">${descHTML}</div></div>` : ''}
        ${espaciosHTML}
        ${galeriaHTML}
        ${mapaHTML}
      </div>
      <div class="footer">
        <div class="footer-marca">${esc(marcaAliado ? marcaAliado.nombre : 'VALERA REAL ESTATE')}</div>
        ${marcaAliado ? '' : `<div class="footer-linea">${en ? 'Follow us on Instagram: ' : 'Síguenos en Instagram: '}<span class="footer-handle">@valerarealestate</span></div>
        <div class="footer-linea">valerarealstate.com</div>`}
        <div class="footer-eslogan">${en ? 'The real estate solution that will transform your life' : 'La solución inmobiliaria que transformará tu vida'}</div>
      </div>
      </body></html>`

      // Nombre del archivo CON el precio, para verlo sin abrir el PDF (en WhatsApp,
      // descargas, etc. se ve el nombre del archivo). Ej: "VR-1234 - 2,500,000 MXN.pdf".
      // Se conservan comas/espacios (válidos en el nombre) y solo se quitan los
      // caracteres inválidos de archivo.
      const precioNombre = propiedad.precio != null ? ` - ${precio.replace(/\$/g, '').replace(/\s+/g, ' ').trim()}` : ''
      const nombreArchivo = `${(propiedad.codigo || 'ficha')}${precioNombre}`
        .replace(/[\/\\:*?"<>|\x00-\x1f]/g, '').replace(/\s+/g, ' ').trim() + '.pdf'

      if (Platform.OS === 'web') {
        const { jsPDF } = await import('jspdf')
        const html2canvas = (await import('html2canvas')).default

        const container = document.createElement('div')
        // ABSOLUTE (no fixed): html2canvas tiene un bug conocido con elementos
        // position:fixed cuando la página está scrolleada (aplica el offset del
        // scroll al clon y captura un área vacía → PDF en blanco). El botón de
        // descargar vive abajo del fold, así que la página casi siempre está
        // scrolleada. absolute + top:0 ancla al documento y es inmune al scroll.
        container.style.position = 'absolute'
        container.style.top = '0'
        container.style.left = '-10000px'
        container.style.width = '800px'
        container.innerHTML = html
        document.body.appendChild(container)

        try {
          await new Promise<void>(resolve => {
            const imgs = Array.from(container.querySelectorAll('img'))
            if (imgs.length === 0) return resolve()
            let restantes = imgs.length
            const listo = () => { restantes--; if (restantes <= 0) resolve() }
            imgs.forEach(img => {
              if (img.complete) listo()
              else {
                img.addEventListener('load', listo)
                img.addEventListener('error', listo)
              }
            })
            setTimeout(resolve, 8000)
          })
          const renderizar = () => html2canvas(container, {
            useCORS: false,
            allowTaint: true,
            scale: 2,
            width: 800,
            windowWidth: 800,
            scrollX: 0,
            scrollY: 0,
            backgroundColor: '#ffffff',
          })
          let canvas = await renderizar()

          // Guardia anti-PDF-en-blanco: si el canvas salió completamente blanco
          // (síntoma del bug de scroll de html2canvas), reintentar una vez con la
          // página en el tope y restaurar el scroll del usuario después.
          const canvasEnBlanco = (cv: HTMLCanvasElement): boolean => {
            const cctx = cv.getContext('2d')
            if (!cctx) return false
            const paso = Math.max(1, Math.floor(cv.height / 24))
            for (let y = 0; y < cv.height; y += paso) {
              const { data } = cctx.getImageData(0, y, cv.width, 1)
              for (let i = 0; i < data.length; i += 4) {
                if (data[i] < 245 || data[i + 1] < 245 || data[i + 2] < 245) return false
              }
            }
            return true
          }
          if (canvasEnBlanco(canvas)) {
            const sx = window.scrollX, sy = window.scrollY
            window.scrollTo(0, 0)
            try {
              await new Promise<void>(r => setTimeout(r, 150))
              canvas = await renderizar()
            } finally {
              window.scrollTo(sx, sy)
            }
            if (canvasEnBlanco(canvas)) throw new Error('captura en blanco')
          }

          const doc = new jsPDF('p', 'pt', 'a4')
          const pageWidth = doc.internal.pageSize.getWidth()
          const pageHeight = doc.internal.pageSize.getHeight()
          const pxPerPt = canvas.width / pageWidth
          const pageHeightPx = pageHeight * pxPerPt
          const searchMarginPx = 60 * (canvas.width / 800)

          const ctx = canvas.getContext('2d')
          const isRowBlank = (y: number) => {
            if (!ctx) return false
            const { data } = ctx.getImageData(0, y, canvas.width, 1)
            for (let i = 0; i < data.length; i += 4) {
              if (data[i] < 245 || data[i + 1] < 245 || data[i + 2] < 245) return false
            }
            return true
          }
          const findBreak = (idealY: number) => {
            const minY = Math.max(0, idealY - searchMarginPx)
            for (let y = idealY; y > minY; y--) {
              if (isRowBlank(y)) return y
            }
            return idealY
          }

          // Evita cortar imágenes/tarjetas/mapa a la mitad entre páginas
          const containerRect = container.getBoundingClientRect()
          const scaleFactor = canvas.width / containerRect.width
          const avoidRanges = Array.from(container.querySelectorAll('img, .car, .mapa-box, .footer, .galeria-grupo, .seccion-grupo'))
            .map(el => {
              const r = el.getBoundingClientRect()
              return {
                top: (r.top - containerRect.top) * scaleFactor,
                bottom: (r.bottom - containerRect.top) * scaleFactor,
              }
            })
            .sort((a, b) => a.top - b.top)

          const resolveBreak = (renderedPx: number, idealEnd: number) => {
            if (idealEnd >= canvas.height) return canvas.height
            const conflict = avoidRanges.find(r => idealEnd > r.top + 1 && idealEnd < r.bottom - 1)
            if (conflict) {
              if (conflict.top > renderedPx) return conflict.top
              if (conflict.bottom - renderedPx <= pageHeightPx) return conflict.bottom
            }
            return findBreak(Math.floor(idealEnd))
          }

          // Forzar salto de página entre cada grupo de fotos de la galería (máx. 6 por hoja)
          const forceBreaks = Array.from(container.querySelectorAll('.galeria-grupo'))
            .slice(1)
            .map(el => {
              const r = el.getBoundingClientRect()
              return (r.top - containerRect.top) * scaleFactor
            })
            .sort((a, b) => a - b)

          const sliceCanvas = document.createElement('canvas')
          const sliceCtx = sliceCanvas.getContext('2d')!
          sliceCanvas.width = canvas.width

          let renderedPx = 0
          let firstPage = true
          while (renderedPx < canvas.height) {
            const idealEnd = renderedPx + pageHeightPx
            let end = resolveBreak(renderedPx, idealEnd)
            const nextForceBreak = forceBreaks.find(f => f > renderedPx + 1 && f < end)
            if (nextForceBreak !== undefined) end = nextForceBreak
            const sliceHeightPx = Math.max(1, end - renderedPx)

            sliceCanvas.height = sliceHeightPx
            sliceCtx.clearRect(0, 0, sliceCanvas.width, sliceHeightPx)
            sliceCtx.drawImage(canvas, 0, renderedPx, canvas.width, sliceHeightPx, 0, 0, canvas.width, sliceHeightPx)
            const sliceData = sliceCanvas.toDataURL('image/jpeg', 0.92)
            const sliceHeightPt = sliceHeightPx / pxPerPt

            if (!firstPage) doc.addPage()
            doc.addImage(sliceData, 'JPEG', 0, 0, pageWidth, sliceHeightPt)

            renderedPx = end
            firstPage = false
          }

          doc.save(nombreArchivo)
        } finally {
          document.body.removeChild(container)
        }
      } else {
        const Print = await import('expo-print')
        const ShareLib = await import('expo-sharing')
        // Mecanismo original (probado y funcionando): html directo en ambas
        // plataformas. Cambiarlo a { uri: archivo } rompió iOS (WKWebView) y no
        // resolvía nada: el original ya generaba fichas con muchas fotos sin
        // cerrar la app. No reintroducir el archivo temporal ni el split por SO.
        const { uri: pdfUri } = await Promise.race([
          Print.printToFileAsync({ html, width: 595 }),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('El PDF tardó demasiado. Intenta de nuevo o usa la versión web.')), 90000)
          ),
        ])
        const isAvailable = await ShareLib.isAvailableAsync()
        if (!isAvailable) {
          Alert.alert('Error', 'Compartir no está disponible en este dispositivo.')
          return
        }
        // Renombrar el PDF temporal (nombre aleatorio) al nombre con el precio, para
        // que al compartirlo por WhatsApp se vea el precio sin abrirlo. Si la copia
        // falla por lo que sea, se comparte el temporal (nunca se rompe el flujo).
        let compartirUri = pdfUri
        try {
          const destino = FileSystem.cacheDirectory + nombreArchivo
          await FileSystem.deleteAsync(destino, { idempotent: true }).catch(() => {})
          await FileSystem.copyAsync({ from: pdfUri, to: destino })
          compartirUri = destino
        } catch { /* usar el temporal */ }
        await ShareLib.shareAsync(compartirUri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle: nombreArchivo })
      }
      // El PDF también premia, igual que descargar las fotos: 3 XP una sola vez
      // por ficha generada (y sujeto al tope diario de descargas).
      premiarDescarga()
    } catch (e: any) {
      console.error('[PDF] generarFichaPDF error:', e)
      if (Platform.OS === 'web') {
        window.alert(`No se pudo generar el PDF.\n\n${e?.message ?? e ?? ''}`)
      } else {
        Alert.alert('Error', `No se pudo generar la ficha PDF.\n\n${e?.message ?? ''}`)
      }
    } finally {
      setGenerandoPDF(false)
    }
  }

  async function descargarImagenes(seleccion?: { url: string }[]) {
    if (!propiedad) return
    // "Descargar todas": pedir la lista completa (el cache puede tener solo la
    // portada sembrada desde el listado — bajaba 1 sola foto).
    const crudas = seleccion ?? await obtenerImagenesCompletas()
    if (crudas.length === 0) return

    // Qué fotos se bajan, y por qué no siempre todas.
    //
    // Rotar el orden no basta cuando hay muchas fotos: dos personas que suben
    // LAS MISMAS 30 imágenes publican dos anuncios con el mismo contenido,
    // nomás empezando en otro punto. Facebook compara las imágenes, no su orden.
    //
    // Antes de publicar se baja un lote distinto por persona. Ya publicada, se
    // bajan todas: el lote es para que el primer anuncio no salga idéntico al
    // del compañero, no para esconderle fotos a nadie.
    //
    // Si la persona eligió a mano cuáles quiere (botón "Elegir"), se respeta su
    // elección y no se recorta nada.
    const yaPublico = await yaLaPubliqueYo()
    const imagenes = (seleccion || yaPublico)
      ? rotarFotos(crudas, propiedad.id, uid)
      : lotePublicacion(crudas, propiedad.id, uid)
    const recortadas = crudas.length - imagenes.length
    // Se explica SIEMPRE que se recorte. Que a uno le falten fotos sin saber
    // por qué parece una falla de la app, y lo que haría es volver a intentarlo
    // una y otra vez.
    const avisoLote = recortadas > 0
      ? `\n\nTe tocaron ${imagenes.length} de las ${crudas.length} fotos, y es a propósito: si varios subimos las mismas, Facebook ve los anuncios como repetidos y los baja. A cada quien le toca un juego distinto.\n\nEn cuanto marques la publicación aquí, vuelve a tocar este botón y bajas las ${recortadas} que faltan.`
      : ''

    setDescargando(true)
    registrarActividad('descarga')

    if (Platform.OS === 'web') {
      try {
        const idCasa = (propiedad.codigo ?? propiedad.id).replace(/[^a-zA-Z0-9._-]/g, '_')
        // Sin aviso previo: al tocar "Descargar todas" las fotos se bajan solas.
        // Se bajan TODAS en paralelo PRIMERO (por el proxy si la CDN no da CORS).
        // Antes era secuencial con pausa de 500ms (lento) y, cuando fallaba el
        // CORS, abría pestañas nuevas (`target=_blank`) → eso era el parpadeo.
        // Ahora ya no se abren pestañas y descarga mucho más rápido.
        const viaProxy = (u: string) => `https://wsrv.nl/?url=${encodeURIComponent(u)}`
        const objectUrls = await Promise.all(imagenes.map(async (img) => {
          let blob: Blob | null = null
          try { const r = await fetch(img.url); if (r.ok) blob = await r.blob() } catch { /* CORS */ }
          if (!blob) { try { const r = await fetch(viaProxy(img.url)); if (r.ok) blob = await r.blob() } catch { /* */ } }
          return blob ? URL.createObjectURL(blob) : null
        }))
        for (let i = 0; i < objectUrls.length; i++) {
          const u = objectUrls[i]
          if (!u) continue
          const a = document.createElement('a')
          a.href = u
          a.download = `${idCasa}-foto-${i + 1}.jpg`
          document.body.appendChild(a)
          a.click()
          document.body.removeChild(a)
          setTimeout(() => URL.revokeObjectURL(u), 60_000)
          // Pausa mínima entre descargas para que el navegador no las bloquee.
          if (i < objectUrls.length - 1) await new Promise<void>(r => setTimeout(r, 120))
        }
        const bajadas = objectUrls.filter(Boolean).length
        if (bajadas > 0) {
          premiarDescarga(); marcarDesbloqueada(propiedad.id)
          const total = imagenes.length
          window.alert(
            (bajadas === total
              ? `Se ${bajadas === 1 ? 'descargó' : 'descargaron'} ${bajadas} ${bajadas === 1 ? 'foto' : 'fotos'}.`
              : `Se descargaron ${bajadas} de ${total} fotos (${total - bajadas} no se pudieron).`
            ) + avisoLote
          )
        } else {
          window.alert('No se pudo descargar ninguna imagen.')
        }
      } finally {
        setDescargando(false)
      }
    } else {
      // Explica ANTES de que salga la ventana del sistema, y detecta el caso
      // de "acceso limitado", que el sistema reporta como concedido pero deja
      // las fotos donde la galeria no las ensenia.
      if (!(await asegurarPermisoGaleria('las fotos'))) {
        setDescargando(false)
        return
      }

      let guardadas = 0
      const errores: string[] = []
      for (let i = 0; i < imagenes.length; i++) {
        try {
          const url = imagenes[i].url
          const ext = url.split('?')[0].split('.').pop()?.toLowerCase() ?? 'jpg'
          const extValida = ['jpg', 'jpeg', 'png', 'webp', 'heic'].includes(ext) ? ext : 'jpg'
          // cacheDirectory (no documentDirectory): es un archivo temporal, ya
          // una vez copiado a la galería no debe quedarse ocupando espacio
          // permanente de la app — antes se acumulaban para siempre y con
          // varias propiedades publicadas llenaban el almacenamiento del
          // teléfono hasta dejarlo sin memoria.
          const base = `${FileSystem.cacheDirectory}${propiedad.codigo ?? 'prop'}-${i + 1}-${Date.now()}`

          // Intentar descarga directa con timeout de 15 s. Si falla (CDN externo,
          // 403, redirect que expo-file-system no sigue), reintentar vía el proxy
          // wsrv.nl — mismo mecanismo que usa imagenABase64() para el PDF.
          // PRIMERO la version normalizada, no la directa.
          //
          // Antes era al reves y por eso salian de cabeza: hay propiedades con
          // fotos en PNG que llevan dentro una etiqueta EXIF de "girar 180
          // grados" (medido en VR-2419). La app la respeta y se ven bien, pero
          // la galeria de Android y el selector de Facebook la ignoran. Bajar
          // el archivo tal cual se lleva la etiqueta y el problema.
          //
          // El proxy aplica el giro a los pixeles y entrega un JPEG limpio, asi
          // que ya no queda etiqueta que nadie pueda ignorar. De paso pesa como
          // cinco veces menos.
          let dlUri: string | null = null
          const urlNormalizada = imagenParaGaleria(url)
          if (urlNormalizada) {
            try {
              const { uri, status: s } = await conTimeout(
                FileSystem.downloadAsync(urlNormalizada, `${base}.jpg`), 15000
              )
              if (s === 200) dlUri = uri
            } catch { /* el proxy no respondio */ }
          }

          // Respaldo: el archivo original. Puede salir girado, pero es mejor
          // que quedarse sin la foto si el proxy esta caido.
          if (!dlUri) {
            try {
              const { uri, status: s } = await conTimeout(
                FileSystem.downloadAsync(url, `${base}.${extValida}`), 15000
              )
              if (s === 200) dlUri = uri
            } catch { /* timeout o error de red */ }
          }

          if (!dlUri) { errores.push(`img${i + 1}: sin respuesta`); continue }
          await MediaLibrary.createAssetAsync(dlUri)
          FileSystem.deleteAsync(dlUri, { idempotent: true }).catch(() => {})
          guardadas++
        } catch (e: any) {
          errores.push(`img${i + 1}: ${e?.message ?? e}`)
        }
      }
      setDescargando(false)
      if (guardadas > 0) { premiarDescarga(); marcarDesbloqueada(propiedad.id) }
      const total = imagenes.length
      Alert.alert(
        guardadas > 0 ? 'Listo' : 'Error',
        guardadas === 0
          ? `No se pudo guardar ninguna imagen.\n\nError: ${errores[0] ?? 'desconocido'}`
          : (guardadas === total
              ? `Se ${guardadas === 1 ? 'guardó' : 'guardaron'} ${guardadas} ${guardadas === 1 ? 'foto' : 'fotos'} en tu galería.`
              : `Se guardaron ${guardadas} de ${total} fotos (${total - guardadas} no se pudieron descargar).`
            ) + avisoLote
      )
    }
  }

  return { generarFichaPDF, descargarImagenes }
}

/**
 * Para usar fuera de la pantalla (Valeria): carga la propiedad con las mismas
 * reglas y arma el mismo contexto que tendría la pantalla.
 */
export async function contextoIndependiente(
  id: string, avisos: { setGenerandoPDF?: (v: boolean) => void; setDescargando?: (v: boolean) => void } = {},
): Promise<{ ctx: CtxFicha; detalle: DetallePropiedad }> {
  const detalle = await cargarDetallePropiedad(id)
  const { data: { session } } = await supabase.auth.getSession()
  const uid = session?.user?.id ?? null
  const propiedad = detalle.propiedad
  const ctx: CtxFicha = {
    propiedad, marcaAliado: detalle.marca, subidoPor: detalle.subidoPor, uid,
    setGenerandoPDF: avisos.setGenerandoPDF ?? (() => {}),
    setDescargando: avisos.setDescargando ?? (() => {}),
    obtenerImagenesCompletas: async () => {
      try {
        const { data } = await conTimeout(
          supabase.from('propiedad_imagenes').select('url, orden').eq('propiedad_id', id).order('orden'), 10_000)
        if (data && data.length > 0) return data as { url: string; orden: number }[]
      } catch { /* sin red */ }
      return [...(propiedad?.propiedad_imagenes ?? [])].sort((a, b) => a.orden - b.orden)
    },
    yaLaPubliqueYo: async () => {
      if (!uid) return false
      try {
        const { data } = await conTimeout(
          supabase.from('propiedad_publicacion').select('veces_publicada').eq('propiedad_id', id).eq('user_id', uid).maybeSingle(), 8_000)
        return (data?.veces_publicada ?? 0) > 0
      } catch { return false }
    },
    registrarActividad: async (tipo) => {
      if (!uid) return
      await supabase.from('propiedad_actividad').insert({ propiedad_id: id, user_id: uid, tipo })
    },
    premiarDescarga: async () => {
      if (esAliado(detalle.rol)) return
      if (uid) registrarAccion(uid, 'descargar_propiedad').catch(() => {})
    },
  }
  return { ctx, detalle }
}

// Zonas de Querétaro para el bot de campañas (lo usa index.ts).
//
// El cliente escribe "zona norte", "en el norte de la ciudad", "Juriquilla",
// "cerca del HEB del Mirador"… y en las fichas no viene la zona: viene la
// colonia en la dirección ("Juriquilla, Querétaro…"). Aquí se traduce lo que
// dice el cliente a las colonias que se buscan, y al revés: de la dirección
// de una ficha se saca su colonia y su zona para decírsela al cliente.
//
// Todo se revisó contra las coordenadas reales del inventario (dic 2026).
// Trampas encontradas en las direcciones:
//   - "Delegación Centro Histórico" sale en fichas de Real Jurica: es la
//     delegación, no el Centro. El Centro se busca como "Centro, Querétaro".
//   - "Mirador" también sale en Corregidora ("Mirador de Vista Real", "Lomas
//     del Mirador, Los Olvera"): se busca "El Mirador".
//   - Cañadas del Lago está en Corregidora; Lomas del Lago sí es Juriquilla.
//   - Altozano tiene fichas al norte (club deportivo) y sin coordenadas: se
//     busca solo si el cliente lo nombra, no entra en ninguna zona grande.
//
// Para agregar una colonia: ponla en `colonias` (o `secundarias`) de su zona,
// en minúsculas y sin acentos, como aparece en la dirección. Si el cliente la
// dice distinto (p. ej. "mirador" por "el mirador"), agrégalo en `alias`.

export type Zona = {
  clave: string
  nombre: string                          // cómo se le dice al cliente
  corto: string                           // para la ubicación de una ficha: "zona norte"
  macro: RegExp | null                    // el cliente habla de la zona completa
  colonias: Record<string, string[]>      // nombre → textos a buscar en la dirección
  secundarias?: Record<string, string[]>  // de respaldo: si con las principales hay pocas
  alias?: Record<string, string[]>        // otras formas de decir una colonia
}

export const ZONAS: Zona[] = [
  // ── El Marqués se divide en subzonas (así le dicen en Valera) ──
  {
    // Zona Mirador: Fraccionamiento El Mirador (con Santaluz) y Zen Life, pegadas.
    // Para el cliente también es "zona sur"; Capital Sur queda a ~3 km (respaldo).
    clave: 'mirador', nombre: 'zona Mirador (El Mirador, Zen Life)', corto: 'zona Mirador, El Marqués',
    macro: /\bzona (del |el )?mirador\b/,
    colonias: {
      'El Mirador': ['fraccionamiento el mirador', 'fracc el mirador', ' el mirador'], 'Zen Life': ['zen life'],
    },
    alias: { 'El Mirador': ['santaluz', 'santa luz'] },
    secundarias: { 'Capital Sur': ['capital sur'] },
  },
  {
    // Zona Zibatá: Zibatá y sus fraccionamientos (Zakia, Zarú, Ziré). El Refugio
    // (municipio de Querétaro) queda pegado: de respaldo.
    clave: 'zibata', nombre: 'zona Zibatá (Zibatá, Zakia)', corto: 'zona Zibatá, El Marqués',
    macro: /\bzona (de )?zibata\b/,
    colonias: { 'Zibatá': ['zibata'], 'Zakia': ['zakia'], 'Zarú': ['zaru'], 'Ziré': ['zire'] },
    secundarias: { 'El Refugio': ['refugio'], 'Vidara': ['vidara'], 'Misión San Jerónimo': ['mision san jeronimo'] },
  },
  {
    clave: 'norte', nombre: 'zona norte (Juriquilla, Jurica, Sonterra)', corto: 'zona norte',
    macro: /\bnorte\b/,
    colonias: {
      'Juriquilla': ['juriquilla'], 'Jurica': ['jurica'], 'Sonterra': ['sonterra'],
      'Cumbres del Lago': ['cumbres del lago', 'lomas del lago'], 'Villas del Mesón': ['villas del meson'],
      'El Salitre': ['el salitre'], 'Grand Preserve': ['grand preserve'], 'Real del Lago': ['real del lago'],
      'Valle de Juriquilla': ['valle de juriquilla'], 'Privalia Ambienta': ['privalia'],
    },
    // Zibatá y El Refugio (noreste) también se ofrecen como norte, de respaldo.
    secundarias: {
      'Zibatá': ['zibata'], 'El Refugio': ['refugio'],
      'La Vista Residencial': ['la vista residencial', 'residencial la vista', 'vista residencial'],
      'Ciudad Meseta': ['ciudad meseta'], 'Tres Cantos': ['tres cantos'], 'Puertas de San Miguel': ['puertas de san miguel'],
      'Misión Montejo': ['mision montejo'], 'Santa Rosa Jáuregui': ['santa rosa jauregui'],
    },
  },
  {
    // Ciudad del Sol: norponiente, junto a la planta Toyota y el Libramiento
    // Norponiente, a ~15 min de la Av. 5 de Febrero (OpenStreetMap, dic 2026).
    clave: 'poniente', nombre: 'zona poniente (Ciudad del Sol, Sonterra, Ciudad Meseta)', corto: 'zona poniente',
    macro: /\bponiente\b|\bnor ?poniente\b/,
    colonias: {
      'Ciudad del Sol': ['ciudad del sol'], 'Sonterra': ['sonterra'], 'Ciudad Meseta': ['ciudad meseta'], 'Tres Cantos': ['tres cantos'],
      'Puertas de San Miguel': ['puertas de san miguel'], 'Misión Montejo': ['mision montejo'],
    },
    secundarias: { 'La Vista Residencial': ['la vista residencial', 'residencial la vista', 'vista residencial'], 'Santa María Magdalena': ['santa maria magdalena'] },
  },
  {
    clave: 'refugio', nombre: 'zona Refugio (Zibatá, Zakia)', corto: 'zona Refugio',
    macro: /\bzona (del )?refugio\b|\bnoreste\b/,
    colonias: {
      'Zibatá': ['zibata'], 'Zakia': ['zakia'], 'El Refugio': ['refugio'], 'Zarú': ['zaru'], 'Ziré': ['zire'],
      'Vidara': ['vidara'], 'Misión San Jerónimo': ['mision san jeronimo'],
    },
    secundarias: { 'El Mayorazgo': ['mayorazgo'], 'Paseo Querétaro': ['paseo queretaro'], 'La Pradera': ['la pradera'] },
  },
  {
    clave: 'oriente', nombre: 'zona oriente (El Campanario, Lomas del Marqués)', corto: 'zona oriente',
    macro: /\boriente\b/,
    colonias: {
      'El Campanario': ['campanario'], 'Lomas del Marqués': ['lomas del marques'], 'Altos del Marqués': ['altos del marques'],
      'Balcones Coloniales': ['balcones coloniales'], 'Balcones del Acueducto': ['balcones del acueducto'],
      'Calesa': ['calesa'], 'Colinas del Parque': ['colinas del parque'], 'Misión Concá': ['mision conca'],
    },
    secundarias: { 'Arboledas': ['arboledas'] },
  },
  {
    // Solo si lo nombra (ver arriba por qué no entra en una zona grande).
    clave: 'altozano', nombre: 'Altozano', corto: 'Altozano',
    macro: null,
    colonias: { 'Altozano': ['altozano'] },
  },
  {
    clave: 'sur', nombre: 'zona sur (Milenio, El Mirador, Centro Sur)', corto: 'zona sur',
    macro: /\bsur\b/,
    colonias: {
      // ' el mirador' con espacio: 'lomas del mirador' (Corregidora) no debe contar.
      'Milenio III': ['milenio'], 'El Mirador': ['fraccionamiento el mirador', 'fracc el mirador', ' el mirador'], 'Centro Sur': ['centro sur'],
      'Cimatario': ['cimatario'], 'Loma Dorada': ['loma dorada'], 'Claustros del Sur': ['claustros del sur', 'claustro del sur'],
    },
    // Santaluz es parte de Fraccionamiento El Mirador (que en las fichas es municipio de El Marqués).
    alias: { 'El Mirador': ['mirador', 'santaluz', 'santa luz'] },
    // Capital Sur y Zen Life (El Marqués) quedan a ~3 km de El Mirador; las
    // otras, al poniente de Centro Sur. Solo si en las de arriba hay pocas.
    secundarias: {
      'Capital Sur': ['capital sur'], 'Zen Life': ['zen life'],
      'Lomas de Querétaro': ['lomas de queretaro'], 'Jardines de la Hacienda': ['jardines de la hacienda'],
      'Galindas': ['galindas'],
      'Villas del Sol': ['villas del sol'],
      // Corregidora: mucha gente la cuenta como "el sur" (El Pueblito, Candiles, Schoenstatt).
      'El Pueblito': ['pueblito'], 'Candiles': ['candiles'], 'Pedregal de Schoenstatt': ['schoenstatt'], 'Los Olvera': ['los olvera'], 'El Marqués Queretano': ['marques queretano'], 'Constituyentes Oriente': ['constituyentes oriente'],
    },
  },
  {
    clave: 'sureste', nombre: 'El Marqués, al sureste (Capital Sur, Ciudad Maderas)', corto: 'El Marqués, sureste',
    macro: /\bsureste\b/,
    colonias: {
      'Capital Sur': ['capital sur'], 'Ciudad Maderas': ['ciudad maderas'], 'Real Solare': ['real solare'],
      'Zen Life': ['zen life'], 'Rincones del Marqués': ['rincones del marques'], 'Ciudad Marqués': ['ciudad marques'],
      'Sendas Residencial': ['sendas residencial'],
    },
    secundarias: { 'Cúspide Residencial': ['cuspide residencial'] },
  },
  {
    // Rumbo al aeropuerto (El Marqués, oriente): las colonias a menos de ~10 km del
    // AIQ en el inventario. "Cerca del aeropuerto" también se busca por distancia.
    clave: 'aeropuerto', nombre: 'rumbo al aeropuerto (Ciudad Maderas, Real Solare, Sendas)', corto: 'rumbo al aeropuerto',
    macro: /\baeropuerto\b/,
    colonias: {
      'Ciudad Maderas': ['ciudad maderas'], 'Real Solare': ['real solare'], 'Sendas Residencial': ['sendas residencial'],
      'Rincones del Marqués': ['rincones del marques'], 'Ciudad Marqués': ['ciudad marques'], 'Cúspide Residencial': ['cuspide residencial'],
      'Paseos del Marqués': ['paseos del marques'], 'La Pradera': ['la pradera'],
    },
    secundarias: { 'Capital Sur': ['capital sur'], 'Zen Life': ['zen life'] },
  },
  {
    clave: 'corregidora', nombre: 'Corregidora (El Pueblito)', corto: 'Corregidora',
    macro: /\bcorregidora\b/,
    colonias: {
      'El Pueblito': ['pueblito'], 'Corregidora': ['corregidora'], 'Vista Real': ['vista real'],
      'El Condado': ['el condado'], 'Cañadas del Arroyo': ['canadas del arroyo'], 'Cañadas del Lago': ['canadas del lago'],
      'Punta Esmeralda': ['punta esmeralda'], 'Los Olvera': ['los olvera'], 'Puerta Real': ['puerta real'],
      'Tejeda': ['tejeda'], 'Colinas del Santuario': ['colinas del santuario'],
    },
  },
  {
    clave: 'centro', nombre: 'el Centro de Querétaro', corto: 'Centro',
    macro: /\bcentro historico\b|\bel centro\b(?! sur)|\bzona centro\b|\bcentro de (la ciudad|queretaro)\b/,
    // La colonia Centro viene como 'Centro, Delegación Centro Histórico…'; la
    // pura delegación (sin 'Centro,' antes) sale en fichas de Jurica y no cuenta.
    colonias: {
      'Centro': ['centro, delegacion centro historico', 'centro,  delegacion centro historico', 'centro historico, delegacion', 'centro historico,  delegacion', 'centro, quer', 'centro,  quer'],
      // Barrios y colonias que la gente llama "el centro".
      'Carretas': ['carretas'], 'Barrio de La Cruz': ['barrio de la cruz', 'la cruz, quer'], 'San Francisquito': ['san francisquito'],
      'Hércules': ['hercules'], 'El Tepetate': ['tepetate'], 'Las Campanas': ['las campanas'], 'Niños Héroes': ['ninos heroes'],
      'Jardines de Querétaro': ['jardines de queretaro'], 'Los Álamos': ['alamos'],
    },
    // Pegadas al centro, de respaldo.
    secundarias: {
      'Cimatario': ['cimatario'], 'Loma Dorada': ['loma dorada'], 'Lomas de Querétaro': ['lomas de queretaro'], 'Arboledas': ['arboledas'],
      'Balcones Coloniales': ['balcones coloniales'], 'Villas Palmira': ['villas palmira'], 'Calesa': ['calesa'], 'San Pedrito Peñuelas': ['san pedrito penuelas'],
    },
  },
  {
    // El MUNICIPIO de El Marqués completo (según las fichas: Zibatá, Zakia, El
    // Mirador, Capital Sur, Ciudad Maderas, Real Solare, Zen Life…). "Lomas del
    // Marqués" y "Altos del Marqués" son de Querétaro: no activan esta zona.
    clave: 'marques', nombre: 'El Marqués (zona Mirador, zona Zibatá, Capital Sur y rumbo al aeropuerto)', corto: 'El Marqués',
    macro: /(?<!(lomas|altos|rincones|paseos|balcones|villas) del )\bel marques\b(?! queretano)/,
    colonias: {
      'Zibatá': ['zibata'], 'Zakia': ['zakia'], 'Zarú': ['zaru'], 'Ziré': ['zire'],
      'El Mirador': ['fraccionamiento el mirador', 'fracc el mirador', ' el mirador'], 'Capital Sur': ['capital sur'],
      'Ciudad Maderas': ['ciudad maderas'], 'Real Solare': ['real solare'], 'Zen Life': ['zen life'],
      'Sendas Residencial': ['sendas residencial'], 'Ciudad Marqués': ['ciudad marques'], 'Rincones del Marqués': ['rincones del marques'],
      'El Mayorazgo': ['mayorazgo'], 'Cúspide Residencial': ['cuspide residencial'],
    },
    alias: { 'El Mirador': ['santaluz', 'santa luz'] },
  },
]

export const normal = (s: string) =>
  (s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()

// Cómo SUENA (para nombres mal escritos o mal transcritos de una nota de voz:
// "Sibatá" = Zibatá, "Jurikilla" = Juriquilla, "Simatario" = Cimatario).
export const fon = (s: string) => normal(s).replace(/h/g, '').replace(/qu|k/g, 'k').replace(/c(?=[ei])/g, 's').replace(/z/g, 's').replace(/v/g, 'b').replace(/ll/g, 'y')

// Escribe bien los nombres de colonias/zonas que vienen mal ("Sibatá" → "Zibatá").
// Solo nombres de una palabra de 5+ letras, para no cambiar palabras normales.
const NOMBRES_UNA_PALABRA = (): string[] => [...new Set(ZONAS.flatMap(z => [...Object.keys(z.colonias), ...Object.keys(z.secundarias ?? {})]))].filter(n => !/\s/.test(n) && n.length >= 5)
export function corregirZonas(texto: string): string {
  if (!texto) return texto
  const nombres = NOMBRES_UNA_PALABRA()
  return texto.replace(/[A-Za-zÁÉÍÓÚáéíóúÑñÜü]{5,}/g, w => {
    const n = nombres.find(x => fon(x) === fon(w) && normal(x) !== normal(w))
    return n ?? w
  })
}

export type ZonaBuscada = {
  principales: string[]   // textos a buscar primero
  secundarios: string[]   // si con las principales hay pocas
  etiqueta: string        // para el prompt: "zona norte (Juriquilla, Jurica, Sonterra)"
  reconocida: boolean     // false = no se entendió: búsqueda libre con lo que dijo
}

// "ZONA NORTE (SONTERRA, JURIQUILLA)" → toda la zona norte.
// "Juriquilla" → Juriquilla primero, y el resto de la zona norte de respaldo.
// "El Pueblito y el Mirador" → las dos colonias, y sus zonas de respaldo.
export function resolverZona(texto: string): ZonaBuscada {
  const t = normal(corregirZonas(texto)).replace(/\bzona zona\b/g, 'zona')
  // "centro sur" / "capital sur" no son "la zona sur" completa por sí solas.
  const sinCompuestos = t.replace(/\b(centro|capital|paseos del|ciudad maderas|claustros? del) sur\b/g, ' ')
  const principales = new Set<string>(), secundarios = new Set<string>()
  const nombres: string[] = []
  // Una colonia que es principal de alguna zona (Zibatá → Refugio) no "jala"
  // la zona donde solo es de respaldo (Zibatá también va de respaldo en norte).
  const esPrincipal = new Set(ZONAS.flatMap(z => Object.values(z.colonias).flat()))
  const dice = (ks: string[]) => ks.some(k => t.includes(normal(k)))
  for (const z of ZONAS) {
    const todas = { ...z.colonias, ...(z.secundarias ?? {}) }
    const dichas = [
      ...Object.entries(z.colonias).filter(([n, ks]) => dice([...ks, ...(z.alias?.[n] ?? [])])),
      ...Object.entries(z.secundarias ?? {}).filter(([, ks]) => dice(ks) && !ks.some(k => esPrincipal.has(k))),
    ]
    const zonaCompleta = !!z.macro && z.macro.test(sinCompuestos)
    if (zonaCompleta) {
      // Las que nombró van primero ("zona norte, de preferencia Jurica").
      for (const [, ks] of dichas) ks.forEach(k => principales.add(k))
      Object.values(z.colonias).flat().forEach(k => principales.add(k))
      Object.values(z.secundarias ?? {}).flat().forEach(k => secundarios.add(k))
      nombres.push(z.nombre)
    } else if (dichas.length) {
      for (const [, ks] of dichas) ks.forEach(k => principales.add(k))
      // El resto de su zona, de respaldo.
      Object.values(todas).flat().forEach(k => { if (!principales.has(k)) secundarios.add(k) })
      nombres.push(dichas.map(([n]) => n).join(', '))
    }
  }
  if (principales.size) {
    return { principales: [...principales], secundarios: [...secundarios].filter(k => !principales.has(k)), etiqueta: [...new Set(nombres)].join(' y '), reconocida: true }
  }
  // No es ninguna zona conocida: se busca lo que dijo, sin palabras genéricas
  // ("zona", "sur", "norte", "queretaro"…), que antes traían cualquier cosa.
  const GENERICAS = new Set(['zona', 'zonas', 'norte', 'sur', 'oriente', 'poniente', 'este', 'oeste', 'centro', 'queretaro', 'ciudad', 'cerca', 'colonia', 'alrededor', 'rumbo', 'parte', 'donde', 'cualquier', 'cualquiera', 'mexico'])
  const libres = [...new Set(t.split(/[(),/]|\s+y\s+|\s+o\s+|\s+/).map(s => s.trim()).filter(s => s.length >= 5 && !GENERICAS.has(s)))]
  return { principales: libres.slice(0, 6), secundarios: [], etiqueta: texto.trim(), reconocida: false }
}

// La colonia que PIDE el cliente en este mensaje, sin depender de la IA (el
// modelo chico a veces no la saca y se seguía buscando en la zona del
// formulario: pedían Zibatá y se les ofrecía zona sur). Cuenta si la pide
// ("busco casa en Zibatá") o si viene en una liga que pegó. NO cuenta si la
// rechaza, si es donde vive o trabaja, o si solo pregunta dónde queda algo.
const SEPARA = /[.;!?¡¿\n]+/
const PIDE = /\b(casas?|depas?|departamentos?|terrenos?|propiedad(es)?|opci[oó]n(es)?|algo|algun[ao]s?|busc\w*|quier\w*|quisier\w*|interes\w*|prefier\w*|mejor|tien\w*|hay|manej\w*|client[ea]s?|ver)\b/
const OTRA_COSA = /\b(no|nada|excepto|menos|tampoco|trabaj\w*|viv(o|e|en|imos|ia)|vend(o|er|iendo|emos)|escuela|oficina|cerca|lejos|quedan?|estan? (en|por|de)|ubicad\w*|mi casa|mi depa\w*|mis? (mama|papa|papas|familia|herman\w*|hij\w*))\b/
export function zonaPedida(mensaje: string): string | null {
  const nombres = new Map<string, string>()   // texto a buscar → colonia
  for (const z of ZONAS) for (const [n, ks] of [...Object.entries(z.colonias), ...Object.entries(z.secundarias ?? {})]) {
    // Corregidora también es una avenida y un estadio; el Centro lo resuelve la IA.
    if (n === 'Corregidora' || n === 'Centro') continue
    for (const k of [...ks, ...(z.alias?.[n] ?? [])]) nombres.set(normal(k).replace(/^el /, ''), n)
  }
  const claves = [...nombres.keys()].sort((a, b) => b.length - a.length).map(k => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
  const halladas = new Set<string>()
  const ligas = mensaje.match(/https?:\/\/\S+/gi) ?? []
  for (const l of ligas) {
    const t = normal(l).replace(/[^a-z0-9]+/g, ' ')
    for (const m of t.matchAll(new RegExp(`\\b(${claves})\\b`, 'g'))) halladas.add(nombres.get(m[1])!)
  }
  for (const frase of mensaje.replace(/https?:\/\/\S+/gi, ' ').split(SEPARA).map(x => normal(x).replace(/\bno (?=(tien|tendr|hay|habra|manej))/g, ""))) {
    if (!PIDE.test(frase)) continue
    for (const parte of frase.split(/,|\bpero\b|\bsino\b/)) {
      if (OTRA_COSA.test(parte)) continue
      // "en Zibatá", "por el Mirador", "en Zibatá o Zakia"
      const re = new RegExp(`\\b(?:en|por|para|de|o|y|u)\\s+(?:el |la |los |las )?(?:fraccionamiento |fracc |colonia )?(${claves})\\b`, 'g')
      for (const m of parte.matchAll(re)) halladas.add(nombres.get(m[1])!)
    }
  }
  return halladas.size ? [...halladas].slice(0, 4).join(' y ') : null
}

// Colonia y zona de una ficha, a partir de su dirección y título:
// "Juriquilla (zona norte)". null si no es de ninguna zona conocida.
// Gana la colonia principal de una zona sobre la de respaldo, y la más larga
// ("centro sur" antes que "centro").
export function ubicar(direccion: string | null | undefined, titulo?: string | null): string | null {
  const t = ' ' + normal(`${direccion ?? ''} · ${titulo ?? ''}`)
  // La dirección manda sobre el título ("Casa en Juriquilla" con dirección en Jurica).
  const d = ' ' + normal(direccion ?? '')
  for (const fuente of [d, t]) {
    let mejor: { n: string; z: Zona; largo: number; principal: boolean } | null = null
    for (const z of ZONAS) {
      for (const [principal, grupo] of [[true, z.colonias], [false, z.secundarias ?? {}]] as const) {
        for (const [n, ks] of Object.entries(grupo)) {
          for (const k of ks) {
            if (!fuente.includes(k)) continue
            const largo = k.length + (principal ? 100 : 0)
            if (!mejor || largo > mejor.largo) mejor = { n, z, largo, principal }
          }
        }
      }
    }
    if (mejor) return mejor.n === mejor.z.corto || mejor.z.clave === 'altozano' ? mejor.n : `${mejor.n} (${mejor.z.corto})`
  }
  return null
}

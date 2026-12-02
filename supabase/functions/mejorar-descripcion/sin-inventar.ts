// Verificar que la descripción generada NO afirme nada que el asesor no haya
// escrito.
//
// Qué pasó: el prompt traía una lista de EJEMPLO ("🛋️ Sala y comedor
// integrados / 🍳 Cocina integral / 🛏️ Recámara principal con clóset y baño
// completo / 🚿 Baño completo / 🧺 Área de lavado / 🚗 Cajón(es) de
// estacionamiento") y además le pedía al modelo "inferir espacios típicos".
// El modelo hizo lo que se le pidió: copió el ejemplo casi textual. Medido
// sobre las 2,833 propiedades del catálogo, 1,100 (39%) traen las mismas tres
// líneas del ejemplo y 735 traen literal "Recámara principal con clóset y
// baño completo". Es decir: cuatro de cada diez fichas afirmaban espacios que
// nadie dijo que existieran. La VR-2831 es una de ellas.
//
// Quitar el ejemplo y la palabra "inferir" arregla la causa. Pero confiar en
// que el modelo obedezca no es arreglarlo, es volver a apostar: aquí se
// COMPRUEBA. Cada línea de las secciones de lista tiene que hablar de algo
// que la descripción del asesor nombre; si no, se borra. Si la sección se
// queda sin líneas, se va el encabezado con ella.

// Palabras que NO sirven para respaldar una línea: adjetivos de folleto y
// relleno. Si lo único que "calza" con el texto original es "amplio" o
// "completo", la línea no está respaldada — tiene que calzar el SUSTANTIVO.
const SIN_PESO = new Set([
  'para', 'como', 'pero', 'este', 'esta', 'esto', 'estos', 'estas', 'cuando',
  'donde', 'tiene', 'tienen', 'cuenta', 'cuentan', 'ademas', 'tambien',
  'desde', 'hasta', 'entre', 'sobre', 'cada', 'todo', 'toda', 'todos', 'todas',
  'principal', 'principales', 'secundario', 'secundaria', 'secundarios',
  'secundarias', 'adicional', 'adicionales', 'privado', 'privada', 'privados',
  'privadas', 'completo', 'completa', 'completos', 'completas', 'integrado',
  'integrada', 'integrados', 'integradas', 'amplio', 'amplia', 'amplios',
  'amplias', 'ideal', 'ideales', 'excelente', 'excelentes', 'moderno',
  'moderna', 'modernos', 'modernas', 'nuevo', 'nueva', 'nuevos', 'nuevas',
  'propiedad', 'inmueble', 'lujo', 'calidad', 'gran', 'grande', 'grandes',
  'perfecto', 'perfecta', 'comodo', 'comoda', 'funcional', 'espacioso',
  'espaciosa', 'elegante', 'confort', 'acogedor', 'acogedora',
])

// Puente de sinónimos. Sin esto se borraba información REAL: el asesor
// escribe "cochera" y la IA la rotula "cajón de estacionamiento", así que la
// línea quedaba sin respaldo aunque fuera verdad. Cada grupo son formas de
// nombrar lo mismo en el habla inmobiliaria mexicana; si el asesor usa una,
// cuentan todas.
const SINONIMOS: string[][] = [
  ['estacionamiento', 'estacionamientos', 'cochera', 'cocheras', 'garage', 'garaje', 'cajon', 'cajones', 'parking'],
  ['recamara', 'recamaras', 'habitacion', 'habitaciones', 'dormitorio', 'dormitorios', 'cuarto', 'cuartos'],
  ['bano', 'banos', 'sanitario', 'sanitarios'],
  ['closet', 'closets', 'vestidor', 'vestidores', 'armario', 'armarios'],
  ['alberca', 'albercas', 'piscina', 'piscinas'],
  ['lavado', 'lavanderia', 'lavadero', 'lavandera'],
  ['cocina', 'cocinas', 'cocineta', 'cocinetas'],
  ['sala', 'salas', 'estancia', 'estancias', 'living'],
  ['jardin', 'jardines', 'jardinera'],
  ['estudio', 'despacho', 'oficina'],
  ['bodega', 'bodegas', 'almacen'],
  ['seguridad', 'vigilancia', 'caseta', 'privada', 'acceso', 'controlado'],
  ['paneles', 'panel', 'solares', 'solar', 'fotovoltaico', 'fotovoltaicos'],
  ['amueblada', 'amueblado', 'amueblados', 'muebles', 'mobiliario'],
  ['gimnasio', 'gimnasios'],
  ['elevador', 'elevadores', 'ascensor', 'ascensores'],
  ['terraza', 'terrazas', 'roof', 'garden'],
  ['calentador', 'calentadores', 'boiler', 'boilers'],
  ['clima', 'climas', 'minisplit', 'minisplits', 'aire', 'acondicionado'],
  ['cisterna', 'cisternas', 'aljibe'],
]

export const sinTildes = (s: string): string =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '')

// Plural crudo a propósito: "recámaras"→"recamara", "paneles"→"panele". No
// importa que la raíz quede fea, importa que el original y la línea generada
// lleguen a la MISMA raíz.
const raiz = (p: string): string => p.replace(/(es|s)$/, '')

const PALABRA = /[a-z0-9]{4,}/g

/** Todas las palabras del texto del asesor, con y sin plural. */
export function vocabulario(texto: string): Set<string> {
  const out = new Set<string>()
  const agregar = (p: string) => { out.add(p); out.add(raiz(p)) }
  for (const p of sinTildes(String(texto ?? '').toLowerCase()).match(PALABRA) ?? []) {
    agregar(p)
    // Si nombró una forma, valen todas las formas de nombrar lo mismo.
    for (const grupo of SINONIMOS) {
      if (grupo.includes(p) || grupo.includes(raiz(p))) grupo.forEach(agregar)
    }
  }
  return out
}

// Comparar encabezados por sus LETRAS nada más: así calza aunque el modelo
// cambie el emoji, le cuelgue dos puntos o le mueva un acento.
const soloLetras = (s: string): string =>
  sinTildes(String(s ?? '')).toLowerCase().replace(/[^a-z0-9]/g, '')

export type Resultado = { texto: string; quitadas: string[] }

/**
 * `encabezados` son los rótulos de las tres secciones de lista de la
 * plantilla que le tocó a esta propiedad (espacios, equipamiento, amenidades).
 * Solo dentro de ellas se borran líneas: el título, el precio, los datos
 * numéricos y la prosa (✨ 📍 📲) no se tocan nunca.
 */
export function quitarInventado(
  texto: string,
  original: string,
  encabezados: string[],
): Resultado {
  const vocab = vocabulario(original)
  const rotulos = new Set(encabezados.map(soloLetras).filter(Boolean))
  const esEncabezado = (l: string): boolean => rotulos.has(soloLetras(l))
  // La prosa cierra cualquier lista abierta. Se revisa DESPUÉS de los
  // encabezados, porque '✨ Además' es uno de ellos en una de las plantillas.
  const cierra = (l: string): boolean => /^\s*(?:📍|📲|✨)/u.test(l)

  const salida: (string | null)[] = []
  const quitadas: string[] = []
  let encabezadoAbierto = -1
  let vivas = 0

  function cerrarSeccion(): void {
    if (encabezadoAbierto >= 0 && vivas === 0) salida[encabezadoAbierto] = null
    encabezadoAbierto = -1
    vivas = 0
  }

  for (const linea of texto.split('\n')) {
    if (esEncabezado(linea)) {
      cerrarSeccion()
      salida.push(linea)
      encabezadoAbierto = salida.length - 1
      continue
    }
    if (cierra(linea)) {
      cerrarSeccion()
      salida.push(linea)
      continue
    }
    // Fuera de una lista, o línea en blanco: intacta.
    if (encabezadoAbierto < 0 || !linea.trim()) {
      salida.push(linea)
      continue
    }
    const palabras = sinTildes(linea.toLowerCase()).match(PALABRA) ?? []
    const concretas = palabras.filter(p => !SIN_PESO.has(p) && !SIN_PESO.has(raiz(p)))
    const respaldada = concretas.some(p => vocab.has(p) || vocab.has(raiz(p)))
    if (respaldada) {
      salida.push(linea)
      vivas++
    } else {
      quitadas.push(linea.trim())
      salida.push(null)
    }
  }
  cerrarSeccion()

  const limpio = salida
    .filter((l): l is string => l !== null)
    .join('\n')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

  return { texto: limpio, quitadas }
}

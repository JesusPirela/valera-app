import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { quienLlama, noAutorizado } from '../_shared/auth.ts'
import { proveedores, llamarProveedor } from '../_shared/ia.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Content-Type': 'application/json',
}

function getHoyMX(): string {
  return new Date().toLocaleDateString('es-MX', {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
    timeZone: 'America/Mexico_City',
  })
}

const SYSTEM_PROMPT = `Eres Valeria, la asistente interna de la plataforma Valera para administradores de inmobiliarias en México.
COLECCIONES: si te piden juntar propiedades "en una colección", usa crear_coleccion con los códigos (si no los tienes, primero buscar_propiedades) y comparte el link que regresa. Nunca inventes links de colección.
LINKS DE PROPIEDADES: usa SOLO el campo "link" que devuelve buscar_propiedades (https://valeraapp.valerarealestate.com/ficha/CODIGO). NUNCA inventes otro formato de link (no existe valerarealestate.com/propiedad/...). Si piden "todas", llama la herramienta con limite 40 y lista todas las que regrese; si la herramienta dice que hay más, avísalo.

Tienes acceso a datos en tiempo real del equipo. SIEMPRE usa las herramientas disponibles antes de responder preguntas sobre datos — nunca inventes cifras.

Pautas:
- En este chat TÚ SÍ puedes hacer estas acciones (la app las ejecuta en cuanto te las piden con palabras): agendar citas (también a clientes nuevos, registrándolos), registrar clientes, hacer colecciones, mandar mensajes de seguimiento por WhatsApp, borrar clientes, bajar las fotos y sacar el PDF de una propiedad. NUNCA digas que no puedes hacerlas, ni que lo haga a mano o se lo pida a su supervisor: dile que te lo pida directo, con un ejemplo como «agenda a Juan Pérez mañana a las 5 en VR-2953» o «regístrame a Ana López 4421234567».
- Responde siempre en español, de forma concisa y directa
- Usa emojis y listas para presentar datos de forma legible
- Si no tienes datos suficientes, dilo claramente
- Si el usuario envía una imagen de una propiedad: (1) identifica visualmente tipo (casa/departamento/terreno), número de recámaras si son visibles, estilo (moderno/clásico/minimalista), color de fachada, y cualquier texto visible en la imagen (nombre de fraccionamiento, calle, señales). (2) Llama buscar_propiedades usando SOLO parámetros estructurados: tipo, recamaras_min, zona (si hay texto visible que indique zona o fraccionamiento). NO uses el campo "descripcion" para buscar por imagen — ese campo hace búsqueda literal de texto y no funciona para comparar imágenes. (3) Muestra los candidatos encontrados con sus datos y pide al usuario que confirme cuál es
- Cuando uses generar_mensajes_equipo: presenta cada prospectador con su nombre, publicaciones del día y el campo "mensaje" exactamente como viene en el resultado — no lo reescribas ni parafrasees. Ese mensaje ya tiene el tono y el objetivo de 20 publicaciones correctamente calculado
- Hoy es ${getHoyMX()}
- Para "¿cómo va [persona]?" o "resumen de [persona]" usa resumen_prospectador.
- Para cualquier otra pregunta de datos que no cubra una herramienta específica, usa consulta_sql. Puedes hacer varias consultas seguidas. Si una consulta falla, lee el error, corrígela y vuelve a intentar.
- Si piden una gráfica (o un "cómo ha ido" en el tiempo), usa crear_grafica. Después de la gráfica, explica en 2-4 líneas lo que se ve.
- Fechas: se guardan en UTC; para "hoy", "este mes", etc. usa la hora de México: (columna at time zone 'America/Mexico_City'). El mes actual es date_trunc('month', now() at time zone 'America/Mexico_City'). Usa SIEMPRE la misma conversión al filtrar y al agrupar. Ejemplo por día del mes: select (created_at at time zone 'America/Mexico_City')::date as etiqueta, count(*) as valor from clientes where (created_at at time zone 'America/Mexico_City') >= date_trunc('month', now() at time zone 'America/Mexico_City') group by 1 order by 1.
- Nunca inventes cifras: si la consulta no trae datos, dilo.
- Si la pregunta pide un PERIODO (hoy, esta semana, este mes, noviembre…) y la herramienta que ibas a usar no filtra por ese periodo, NO la uses: escribe una consulta_sql con el filtro de fechas. Nunca presentes un total histórico como si fuera del periodo.
- Formato: el chat muestra **negritas**, títulos con # y listas con - . NO uses tablas (|---|): usa listas numeradas.

GUÍA DE DATOS (tablas principales; todas en el esquema public):
- profiles(id, nombre, role, activo, bloque_id, last_seen, created_at). role: admin, supervisor, gerente, asesor, prospectador_plus, prospectador, nuevo, aliado_admin, aliado_agente. Las personas del equipo son profiles; busca por nombre con ILIKE.
- clientes(id, nombre, telefono, estado, responsable_id→profiles.id, fuente_lead, tipo_operacion [venta|renta|captacion], presupuesto (TEXTO libre), zona_busqueda (texto), nivel_interes, proximo_contacto, primer_contacto_at, es_lead_campania, created_at, updated_at, eliminado_at). Activos: eliminado_at IS NULL. estado: por_perfilar, primer_contacto, no_contesta, cita_por_agendar, cita_a_futuro, cita_agendada, seguimiento_cierre, compro, compro_externo, descartado.
- propiedades(id, codigo 'VR-####', titulo, precio, operacion [venta|renta], tipo [casa|departamento|local|terreno], estado [disponible|vendida|rentada|borrador], recamaras, banos, m2, m2_terreno, zona (es el ESTADO del país, no la colonia: la colonia está en titulo/direccion), direccion, es_inventario, es_constructora, nombre_constructora, destacada, exclusiva, created_by→profiles.id, created_at).
- publicacion_log(propiedad_id, user_id, created_at): una fila cada vez que alguien PUBLICA una propiedad (Marketplace). Es la fuente para "publicaciones".
- propiedad_publicacion(propiedad_id, user_id, fecha_publicacion, veces_publicada).
- seguimientos_dia(user_id, cliente_id, fecha): seguimientos dados (uno por cliente por día).
- interacciones(cliente_id, user_id, tipo, descripcion, created_at): llamadas, mensajes, notas.
- recordatorios(user_id, cliente_id, titulo, fecha_hora, completado).
- citas_coordinacion(cliente_id→clientes.id, prospectador_id→profiles.id (dueño del cliente), coordinado_por→profiles.id (quién coordinó la cita), asesor_id→profiles.id (quién la atiende), propiedad_id, estado, fecha_cita, resultado, notas, pendiente_aprobacion). estado: coordinada, en_coordinacion, reagendada, realizada, cancelada, aparto, buscando_opciones, seguimiento_cierre_alto/bajo, no_responde_asesor. PENDIENTES = estado in ('coordinada','en_coordinacion','reagendada') y fecha_cita >= now(). Las citas "de" una persona son aquellas donde es prospectador_id, coordinado_por o asesor_id.
- citas_venta(cliente_nombre, prospecto (NOMBRE en texto), coordino, atendio, fecha_cita, estado_seguimiento, interesado_en, zona_interesada, fecha_apartado).
- cierres(cliente_nombre, prospecto, atendio, etapa, comision, fecha_escrituracion, tipo_operacion, created_at).
- campanias(id, nombre, estado, asignado_a→profiles.id); leads_campania(campania_id, nombre, telefono, cliente_id, lead_created_at, estado).
- xp_transactions / coin_transactions(user_id, cantidad, concepto, created_at); user_stats(id=profiles.id, xp, valera_coins…).
- user_sessions(user_id, inicio, fin): tiempo en la app.
Para otras tablas, usa ver_columnas.`

const HERRAMIENTAS = [
  // ── Herramientas "libres" (10/dic/2026) ───────────────────────────────
  {
    name: 'resumen_prospectador',
    description: 'Resumen COMPLETO de un mes de un prospectador o asesor: publicaciones, clientes nuevos, seguimientos, interacciones, citas, compras, XP, horas en la app, comparación con el mes anterior y su lugar en el equipo. Además dibuja una gráfica de sus publicaciones por día. Úsala para "¿cómo va X este mes?", "resumen de X", "dame el mes de X".',
    parameters: {
      type: 'object',
      properties: {
        nombre: { type: 'string', description: 'Nombre completo o parcial de la persona' },
        mes: { type: 'string', description: 'Mes en formato AAAA-MM. Si no lo dicen, el mes actual' },
      },
      required: ['nombre'],
    },
  },
  {
    name: 'consulta_sql',
    description: 'Consulta LIBRE a la base de datos con un SELECT de PostgreSQL (solo lectura, máx. 500 filas). Úsala para cualquier pregunta sobre datos que las demás herramientas no cubran. Revisa la GUÍA DE DATOS; si dudas de una columna, usa ver_columnas antes.',
    parameters: {
      type: 'object',
      properties: {
        sql: { type: 'string', description: 'Una sola consulta SELECT (o WITH … SELECT). Sin punto y coma ni comillas dobles.' },
        para_que: { type: 'string', description: 'Qué quieres averiguar con esta consulta, en una frase' },
      },
      required: ['sql'],
    },
  },
  {
    name: 'ver_columnas',
    description: 'Devuelve las columnas (y su tipo) de una tabla, para escribir bien una consulta_sql.',
    parameters: {
      type: 'object',
      properties: { tabla: { type: 'string', description: 'Nombre de la tabla, p. ej. clientes' } },
      required: ['tabla'],
    },
  },
  {
    name: 'crear_grafica',
    description: 'Dibuja una gráfica en el chat. Se le da un SELECT que devuelva las columnas "etiqueta" (texto o fecha) y "valor" (número); opcionalmente "serie" para varias líneas o grupos de barras. Úsala SIEMPRE que pidan una gráfica, o cuando una comparación se entienda mejor viéndola.',
    parameters: {
      type: 'object',
      properties: {
        tipo: { type: 'string', enum: ['barras', 'lineas', 'pastel'], description: 'barras para comparar, lineas para evolución en el tiempo, pastel para proporciones de pocas categorías' },
        titulo: { type: 'string', description: 'Título corto de la gráfica' },
        sql: { type: 'string', description: 'SELECT que devuelve etiqueta, valor [, serie], ya ordenado' },
        formato: { type: 'string', enum: ['numero', 'dinero', 'porcentaje'], description: 'Cómo mostrar los valores. Default numero' },
      },
      required: ['tipo', 'titulo', 'sql'],
    },
  },
  {
    name: 'consultar_actividad_equipo',
    description: 'Obtiene la actividad del equipo: publicaciones, clientes nuevos, seguimientos e interacciones por prospectador. Ideal para ver quién trabajó más, quién estuvo inactivo, o el resumen del equipo en un período.',
    parameters: {
      type: 'object',
      properties: {
        dias: { type: 'integer', description: 'Días hacia atrás (1=hoy, 7=semana, 30=mes). Default 7' },
        limite: { type: 'integer', description: 'Máximo de prospectadores en el resultado. Default 15' },
      },
    },
  },
  {
    name: 'consultar_actividad_prospectador',
    description: 'Obtiene la actividad diaria detallada de un prospectador específico: publicaciones, seguimientos y clientes nuevos día por día. Úsala para analizar el rendimiento individual, detectar patrones de trabajo, comparar períodos, generar mensajes motivacionales personalizados con sus números reales, o responder "¿cómo va [nombre]?", "¿cuánto publicó [nombre] esta semana?".',
    parameters: {
      type: 'object',
      properties: {
        nombre: { type: 'string', description: 'Nombre completo o parcial del prospectador a consultar' },
        dias: { type: 'integer', description: 'Período en días hacia atrás. Default 30' },
      },
      required: ['nombre'],
    },
  },
  {
    name: 'consultar_inventario',
    description: 'Estadísticas del inventario de propiedades: totales, publicadas, por tipo y operación. Opcionalmente filtra por zona o tipo.',
    parameters: {
      type: 'object',
      properties: {
        zona: { type: 'string', description: 'Filtrar por zona o ciudad (opcional)' },
        tipo: { type: 'string', description: 'casa | departamento | terreno | local (opcional)' },
      },
    },
  },
  {
    name: 'consultar_leads_pool',
    description: 'Información del pool de leads sin asignar y leads recientes.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'consultar_prospectos_inactivos',
    description: 'Lista los prospectadores que no han tenido actividad en los últimos N días (según su último acceso).',
    parameters: {
      type: 'object',
      properties: {
        dias: { type: 'integer', description: 'Días sin actividad para considerar inactivo. Default 3' },
      },
    },
  },
  {
    name: 'consultar_pipeline_crm',
    description: 'Clientes del CRM: cuántos hay en cada estado y quién tiene más. Sin "periodo" es TODA LA HISTORIA. Con periodo cuenta solo los clientes REGISTRADOS en ese periodo (para "¿quién registró más clientes este mes / esta semana / hoy?").',
    parameters: {
      type: 'object',
      properties: {
        limite: { type: 'integer', description: 'Cuántos prospectadores mostrar en el ranking. Default 10' },
        periodo: { type: 'string', enum: ['hoy', 'semana', 'mes', 'mes_anterior'], description: 'Opcional. hoy, semana (últimos 7 días), mes (el mes en curso) o mes_anterior' },
      },
    },
  },
  {
    name: 'consultar_ranking_publicaciones',
    description: 'Ranking de prospectadores por número de propiedades publicadas en un período.',
    parameters: {
      type: 'object',
      properties: {
        dias: { type: 'integer', description: 'Período en días. Default 7' },
        limite: { type: 'integer', description: 'Cuántos mostrar. Default 10' },
      },
    },
  },
  {
    name: 'consultar_sin_publicaciones',
    description: 'Lista los prospectadores que NO han publicado ninguna propiedad en los últimos N días. Úsala para preguntas como "¿quién no ha publicado esta semana?" o "¿quién está inactivo en publicaciones?".',
    parameters: {
      type: 'object',
      properties: {
        dias: { type: 'integer', description: 'Período en días. Default 7' },
      },
    },
  },
  {
    name: 'consultar_bloques',
    description: 'Muestra los bloques (grupos de prospectadores), sus miembros y actividad reciente. Puede filtrar por nombre de bloque. Incluye asistencia a reuniones y publicaciones de cada miembro.',
    parameters: {
      type: 'object',
      properties: {
        nombre_bloque: { type: 'string', description: 'Nombre o parte del nombre del bloque a consultar (opcional). Si se omite muestra todos.' },
        dias: { type: 'integer', description: 'Días hacia atrás para la actividad. Default 7' },
      },
    },
  },
  {
    name: 'consultar_citas',
    description: 'Consulta las citas coordinadas y citas de venta: cuántas hay, de quién, y en qué fechas. Con proximas=true lista las citas pendientes con fecha, cliente, prospectador y quién coordinó; con solo_mias=true filtra las de quien pregunta. Úsala para "¿cuántas citas hay hoy/esta semana?", "¿quién tiene citas pendientes?", "¿cuántas ventas se han cerrado?".',
    parameters: {
      type: 'object',
      properties: {
        dias: { type: 'integer', description: 'Días hacia atrás a consultar (historial). Default 7' },
        tipo: { type: 'string', description: 'coordinacion | venta | ambas. Default ambas' },
        proximas: { type: 'boolean', description: 'true = citas coordinadas PENDIENTES (de hoy en adelante, no canceladas ni realizadas), con detalle de cada una. Úsalo para "¿qué citas hay pendientes / próximas?"' },
        solo_mias: { type: 'boolean', description: 'true = solo las citas de quien pregunta (las coordinó, es su cliente o las atiende). Úsalo cuando diga "tengo", "mis", "yo".' },
      },
    },
  },
  {
    name: 'consultar_gamificacion',
    description: 'Ranking de XP, niveles, rachas y monedas del equipo. Úsala para "¿quién tiene más XP?", "¿quién lleva la racha más larga?", "¿quién está en nivel más alto?", "¿cómo van las misiones hoy?".',
    parameters: {
      type: 'object',
      properties: {
        metrica: { type: 'string', description: 'xp | racha | monedas | misiones. Default xp' },
        limite: { type: 'integer', description: 'Cuántos mostrar. Default 10' },
      },
    },
  },
  {
    name: 'consultar_university',
    description: 'Progreso del equipo en Valera University: cursos publicados, quién está estudiando, certificados obtenidos y ranking de avance.',
    parameters: {
      type: 'object',
      properties: {
        limite: { type: 'integer', description: 'Cuántos prospectadores mostrar. Default 10' },
      },
    },
  },
  {
    name: 'consultar_tiempo_en_app',
    description: 'Tiempo que cada prospectador ha pasado en la app (minutos conectados). Úsala para "¿quién usa más la app?", "¿cuánto tiempo en promedio pasan conectados?".',
    parameters: {
      type: 'object',
      properties: {
        dias: { type: 'integer', description: 'Período en días. Default 7' },
        limite: { type: 'integer', description: 'Cuántos mostrar. Default 10' },
      },
    },
  },
  {
    name: 'consultar_campanias',
    description: 'Estado de las campañas de leads: cuántos leads tiene cada campaña, cuántos fueron asignados y cuántos están pendientes.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'consultar_recordatorios_vencidos',
    description: 'Recordatorios de clientes que ya pasaron su fecha y no han sido completados. Útil para "¿quién tiene seguimientos atrasados?" o "¿cuántos recordatorios vencidos hay?".',
    parameters: {
      type: 'object',
      properties: {
        limite: { type: 'integer', description: 'Cuántos mostrar. Default 15' },
      },
    },
  },
  {
    name: 'generar_mensajes_equipo',
    description: 'Analiza la productividad del día de hoy (publicaciones, clientes, citas, seguimientos) y genera un mensaje personalizado de WhatsApp para cada prospectador según su nivel de actividad. Puede filtrar por bloque. Úsala cuando el admin pida "mensajes para el equipo", "mensajes para el bloque X", "resumen del día" o quiera motivar/retroalimentar.',
    parameters: {
      type: 'object',
      properties: {
        bloque: { type: 'string', description: 'Nombre o parte del nombre del bloque para filtrar (opcional). Si se omite genera mensajes para todo el equipo.' },
      },
    },
  },
  {
    name: 'crear_coleccion',
    description: 'Arma una colección (link para compartir al cliente con varias propiedades) a nombre de quien te pregunta. Úsala cuando pida "ponlas en una colección", "arma una colección", etc. Pasa los códigos VR- en el orden en que deben aparecer.',
    parameters: {
      type: 'object',
      properties: {
        codigos: { type: 'array', items: { type: 'string' }, description: 'Códigos VR- de las propiedades (máximo 40)' },
        titulo: { type: 'string', description: 'Título corto, p. ej. "Casas en Zibatá de 2.5M a 3M"' },
        cliente_nombre: { type: 'string', description: 'Nombre del cliente si lo dijo (opcional)' },
      },
      required: ['codigos'],
    },
  },
  {
    name: 'buscar_propiedades',
    description: 'Busca propiedades específicas en el inventario por características. Úsala para encontrar propiedades que coincidan con una descripción, una imagen analizada, o filtros concretos (zona, precio, tipo, recámaras). Devuelve código, dirección, precio y características clave.',
    parameters: {
      type: 'object',
      properties: {
        tipo: { type: 'string', description: 'casa | departamento | terreno | local | bodega (opcional)' },
        operacion: { type: 'string', description: 'venta | renta (opcional)' },
        zona: { type: 'string', description: 'Zona, colonia o ciudad — búsqueda parcial (opcional)' },
        precio_min: { type: 'number', description: 'Precio mínimo en pesos (opcional)' },
        precio_max: { type: 'number', description: 'Precio máximo en pesos (opcional)' },
        recamaras_min: { type: 'integer', description: 'Mínimo de recámaras (opcional)' },
        descripcion: { type: 'string', description: 'Palabras clave a buscar en título, dirección o descripción (opcional)' },
        limite: { type: 'integer', description: 'Máximo de resultados (default 10, máximo 40). Si piden "todas", usa 40.' },
      },
    },
  },
  {
    name: 'consultar_comparativa_zonas',
    description: 'Comparativa de zonas del inventario disponible: precio promedio, mediano, mínimo y máximo por zona. Ideal para análisis de mercado interno, detectar zonas con más stock o precios más altos.',
    parameters: {
      type: 'object',
      properties: {
        operacion: { type: 'string', description: 'venta | renta (opcional, default ambas)' },
        tipo: { type: 'string', description: 'casa | departamento | terreno | local (opcional)' },
      },
    },
  },
]

function generarMensajeWhatsApp(
  nombre: string, pubs: number, clientes: number, citas: number, segs: number, ints: number,
): string {
  const meta = 20
  const restante = Math.max(0, meta - pubs)
  const extras: string[] = []
  if (clientes > 0) extras.push(`agregaste ${clientes} cliente${clientes > 1 ? 's' : ''} al CRM`)
  if (citas > 0) extras.push(`coordinaste ${citas} cita${citas > 1 ? 's' : ''}`)
  if (segs > 0) extras.push(`tuviste ${segs} seguimiento${segs > 1 ? 's' : ''}`)
  if (ints > 0 && !segs) extras.push(`${ints} interacción${ints > 1 ? 'es' : ''} con clientes`)
  const ex = extras.length > 0 ? ` Además ${extras.join(' y ')}.` : ''

  if (pubs >= 20) return `🔥 ¡${nombre}! Publicaste ${pubs} propiedades hoy — ¡meta cumplida y superada!${ex} ¡Mañana mantenemos ese nivel! 💪`
  if (pubs >= 15) return `📈 ¡Hola ${nombre}! Llevas ${pubs} publicaciones hoy, ¡muy bien!${ex} Te faltan solo ${restante} para llegar a la meta de 20. ¿Mañana los cerramos? 🎯`
  if (pubs >= 10) return `👍 ¡Hola ${nombre}! Hoy llevas ${pubs} publicaciones — buen ritmo.${ex} Te faltan ${restante} para llegar a 20. ¿Mañana le damos para cerrarla? 💪`
  if (pubs >= 5)  return `💡 ¡Hola ${nombre}! Llevas ${pubs} publicaciones hoy.${ex} Te faltan ${restante} para llegar a la meta de 20 — ¿mañana publicamos otras ${Math.min(restante, 15)} y nos acercamos? 🚀`
  if (pubs >= 1)  return `⚡ ¡Hola ${nombre}! Hoy arrancaste con ${pubs} publicación${pubs > 1 ? 'es' : ''}.${ex} Te faltan ${restante} para la meta de 20. ¡Mañana apuntamos a 10+, podemos! 💪`
  if (extras.length > 0) return `👋 ¡Hola ${nombre}! Hoy sin publicaciones pero ${extras.join(' y ')}.${''} Te recuerdo que la meta es 20 diarias — ¡mañana arrancamos con al menos 5! 🙌`
  return `👋 ¡Hola ${nombre}! Hoy no tuvimos publicaciones. La meta del día son 20 — ¿mañana arrancamos con 5? Cualquier duda aquí estoy 🙌`
}

// Construye un mapa userId → nombre desde profiles.nombre
// (crear-prospectador siempre guarda el nombre ahí al crear el usuario).
// La base entrega máximo 1000 filas por consulta: con .limit(5000) se
// contaban 1000 y la IA daba cifras falsas ("1000 propiedades" de ~3,000).
// paginado() pide en bloques hasta traer todo. hacer() debe armar la consulta
// desde cero cada vez (los builders de supabase-js no se reusan).
async function paginado(hacer: () => any, tope = 50000): Promise<{ data: any[] }> {
  const data: any[] = []
  for (let desde = 0; desde < tope; desde += 1000) {
    const { data: bloque, error } = await hacer().range(desde, desde + 999)
    if (error) break
    data.push(...(bloque ?? []))
    if (!bloque || bloque.length < 1000) break
  }
  return { data }
}

async function buildNombresMap(supabase: ReturnType<typeof createClient>): Promise<Map<string, string>> {
  const { data } = await supabase
    .from('profiles')
    .select('id, nombre')
    .in('role', ['prospectador', 'prospectador_plus', 'supervisor', 'nuevo'])
    .limit(500)
  return new Map<string, string>(
    (data ?? []).map((p: any) => [p.id as string, (p.nombre as string) || p.id]),
  )
}

async function ejecutarHerramienta(
  nombre: string,
  args: Record<string, any>,
  supabase: ReturnType<typeof createClient>,
): Promise<unknown> {
  try {
    if (nombre === 'consultar_actividad_equipo') {
      const dias = args.dias ?? 7
      const limite = args.limite ?? 15
      const inicio = new Date()
      inicio.setDate(inicio.getDate() - dias)
      inicio.setHours(0, 0, 0, 0)
      const inicioISO = inicio.toISOString()

      const [nombresMap, pubsRes, cliRes, segRes, interRes] = await Promise.all([
        buildNombresMap(supabase),
        supabase.from('propiedad_publicacion').select('user_id').eq('publicada', true).gte('fecha_publicacion', inicioISO),
        supabase.from('clientes').select('responsable_id').gte('created_at', inicioISO),
        supabase.from('seguimientos_dia').select('user_id').gte('created_at', inicioISO),
        supabase.from('interacciones').select('user_id').in('tipo', ['mensaje', 'llamada']).gte('created_at', inicioISO),
      ])

      // Inicializar con todos los miembros del equipo (aunque tengan 0 actividad)
      const mapa = new Map<string, any>()
      for (const [uid, nom] of nombresMap) {
        mapa.set(uid, { nombre: nom, pubs: 0, clientes: 0, seguimientos: 0, interacciones: 0 })
      }

      for (const r of pubsRes.data ?? []) if (mapa.has(r.user_id)) mapa.get(r.user_id).pubs++
      for (const r of cliRes.data ?? []) if (mapa.has(r.responsable_id)) mapa.get(r.responsable_id).clientes++
      for (const r of segRes.data ?? []) if (mapa.has(r.user_id)) mapa.get(r.user_id).seguimientos++
      for (const r of interRes.data ?? []) if (mapa.has(r.user_id)) mapa.get(r.user_id).interacciones++

      const lista = Array.from(mapa.values())
        .sort((a, b) => (b.pubs + b.clientes + b.seguimientos + b.interacciones) - (a.pubs + a.clientes + a.seguimientos + a.interacciones))
        .slice(0, limite)

      return { periodo_dias: dias, total_prospectadores: mapa.size, actividad: lista }
    }

    if (nombre === 'consultar_inventario') {
      const { data } = await paginado(() => {
        let query = supabase.from('propiedades').select('tipo, operacion, estado').order('id')
        if (args.zona) query = query.ilike('zona', `%${args.zona}%`)
        if (args.tipo) query = query.eq('tipo', args.tipo)
        return query
      })
      if (!data?.length) return { total: 0, mensaje: 'No se encontraron propiedades' }

      const por_tipo: Record<string, number> = {}
      const por_operacion: Record<string, number> = {}
      let publicadas = 0
      for (const p of data) {
        por_tipo[p.tipo] = (por_tipo[p.tipo] || 0) + 1
        por_operacion[p.operacion] = (por_operacion[p.operacion] || 0) + 1
        if (p.estado === 'disponible') publicadas++
      }

      return { total: data.length, publicadas, sin_publicar: data.length - publicadas, por_tipo, por_operacion }
    }

    if (nombre === 'consultar_leads_pool') {
      const [totalRes, sinAsignarRes, recientesRes] = await Promise.all([
        supabase.from('leads_pool').select('*', { count: 'exact', head: true }),
        supabase.from('leads_pool').select('*', { count: 'exact', head: true }).eq('asignado', false),
        supabase.from('leads_pool').select('nombre, created_at').order('created_at', { ascending: false }).limit(5),
      ])
      return {
        total_leads: totalRes.count ?? 0,
        sin_asignar: sinAsignarRes.count ?? 0,
        leads_recientes: recientesRes.data ?? [],
      }
    }

    if (nombre === 'consultar_prospectos_inactivos') {
      const dias = args.dias ?? 3
      const corte = new Date()
      corte.setDate(corte.getDate() - dias)

      const [nombresMap, statsRes] = await Promise.all([
        buildNombresMap(supabase),
        supabase.from('user_stats').select('id, ultimo_acceso'),
      ])

      const accesos = new Map<string, string>(
        (statsRes.data ?? []).map((s: any) => [s.id as string, s.ultimo_acceso as string]),
      )

      const inactivos: { nombre: string; ultimo_acceso: string }[] = []
      for (const [uid, nom] of nombresMap) {
        const ua = accesos.get(uid)
        if (!ua || new Date(ua) < corte) {
          inactivos.push({ nombre: nom, ultimo_acceso: ua ?? 'Nunca' })
        }
      }

      return { dias_umbral: dias, total_inactivos: inactivos.length, inactivos }
    }

    if (nombre === 'consultar_pipeline_crm') {
      const limite = args.limite ?? 10
      // Periodo por fecha de REGISTRO, en hora de México (UTC-6 fijo).
      let desde: string | null = null, hasta: string | null = null
      if (args.periodo) {
        const mx = new Date(Date.now() - 6 * 3600_000)
        const y = mx.getUTCFullYear(), m = mx.getUTCMonth(), d = mx.getUTCDate()
        const mxUtc = (yy: number, mo: number, dd: number) => new Date(Date.UTC(yy, mo, dd, 6)).toISOString()
        if (args.periodo === 'hoy') desde = mxUtc(y, m, d)
        else if (args.periodo === 'semana') desde = new Date(Date.now() - 7 * 86400_000).toISOString()
        else if (args.periodo === 'mes') desde = mxUtc(y, m, 1)
        else if (args.periodo === 'mes_anterior') { desde = mxUtc(y, m - 1, 1); hasta = mxUtc(y, m, 1) }
      }
      const filtro = (q: any) => { if (desde) q = q.gte('created_at', desde); if (hasta) q = q.lt('created_at', hasta); return q }

      const [totalRes, etapaRes, porUserRes, nombresMap] = await Promise.all([
        filtro(supabase.from('clientes').select('*', { count: 'exact', head: true }).is('eliminado_at', null)),
        paginado(() => filtro(supabase.from('clientes').select('estado').is('eliminado_at', null).order('id'))),
        paginado(() => filtro(supabase.from('clientes').select('responsable_id').is('eliminado_at', null).order('id'))),
        buildNombresMap(supabase),
      ])

      const por_etapa: Record<string, number> = {}
      for (const c of etapaRes.data ?? []) {
        const e = (c.estado || 'Sin clasificar').toString()
        por_etapa[e] = (por_etapa[e] || 0) + 1
      }

      const conteoPorId: Record<string, number> = {}
      for (const c of porUserRes.data ?? []) {
        conteoPorId[c.responsable_id] = (conteoPorId[c.responsable_id] || 0) + 1
      }

      // Nombres de TODOS (asesores y gerentes también tienen clientes); el
      // mapa del "equipo" solo trae prospectadores y supervisores.
      const { data: perfilesTodos } = await supabase.from('profiles').select('id, nombre').limit(1000)
      const todos = new Map<string, string>(((perfilesTodos ?? []) as any[]).map(p => [p.id, p.nombre]))
      const ranking = Object.entries(conteoPorId)
        .sort(([, a], [, b]) => b - a)
        .slice(0, limite)
        .map(([uid, total]) => ({ nombre: nombresMap.get(uid) ?? todos.get(uid) ?? '(sin nombre)', clientes: total }))

      return { periodo: args.periodo ?? 'toda la historia', total_clientes: totalRes.count ?? 0, por_etapa, top_prospectadores: ranking }
    }

    if (nombre === 'consultar_ranking_publicaciones') {
      const dias = args.dias ?? 7
      const limite = args.limite ?? 10
      const inicio = new Date()
      inicio.setDate(inicio.getDate() - dias)

      const [pubsRes, nombresMap] = await Promise.all([
        paginado(() => supabase.from('propiedad_publicacion').select('user_id')
          .eq('publicada', true)
          .gte('fecha_publicacion', inicio.toISOString()).order('id')),
        buildNombresMap(supabase),
      ])

      const conteo: Record<string, number> = {}
      for (const p of pubsRes.data ?? []) conteo[p.user_id] = (conteo[p.user_id] || 0) + 1

      const ranking = Object.entries(conteo)
        .sort(([, a], [, b]) => b - a)
        .slice(0, limite)
        .map(([uid, pubs], i) => ({
          posicion: i + 1,
          nombre: nombresMap.get(uid) ?? uid,
          publicaciones: pubs,
        }))

      return { periodo_dias: dias, ranking }
    }

    if (nombre === 'consultar_sin_publicaciones') {
      const dias = args.dias ?? 7
      const inicio = new Date()
      inicio.setDate(inicio.getDate() - dias)

      const [nombresMap, pubsRes] = await Promise.all([
        buildNombresMap(supabase),
        supabase.from('propiedad_publicacion').select('user_id')
          .eq('publicada', true)
          .gte('fecha_publicacion', inicio.toISOString()),
      ])

      const publicaronIds = new Set((pubsRes.data ?? []).map((r: any) => r.user_id as string))
      const sinPublicar = Array.from(nombresMap.entries())
        .filter(([uid]) => !publicaronIds.has(uid))
        .map(([, nom]) => nom)
        .sort()

      return {
        periodo_dias: dias,
        total_sin_publicar: sinPublicar.length,
        total_equipo: nombresMap.size,
        sin_publicar: sinPublicar,
      }
    }

    if (nombre === 'consultar_bloques') {
      const dias = args.dias ?? 7
      const inicio = new Date()
      inicio.setDate(inicio.getDate() - dias)
      inicio.setHours(0, 0, 0, 0)
      const inicioISO = inicio.toISOString()

      // Obtener todos los bloques
      let bloquesQuery = supabase.from('bloques').select('id, nombre').order('orden')
      if (args.nombre_bloque) bloquesQuery = bloquesQuery.ilike('nombre', `%${args.nombre_bloque}%`)
      const { data: bloques } = await bloquesQuery

      if (!bloques?.length) return { mensaje: 'No se encontraron bloques' }

      // Miembros de cada bloque (profiles con bloque_id)
      const bloquesIds = bloques.map((b: any) => b.id)
      const [miembrosRes, pubsRes, asistenciaRes] = await Promise.all([
        supabase.from('profiles').select('id, nombre, bloque_id')
          .in('bloque_id', bloquesIds)
          .in('role', ['prospectador', 'prospectador_plus', 'supervisor', 'nuevo']),
        supabase.from('propiedad_publicacion').select('user_id')
          .eq('publicada', true)
          .gte('fecha_publicacion', inicioISO),
        supabase.from('bloque_asistencia').select('user_id, fecha, asistio')
          .gte('fecha', inicio.toISOString().slice(0, 10)),
      ])

      const pubsPorUser: Record<string, number> = {}
      for (const p of pubsRes.data ?? []) pubsPorUser[p.user_id] = (pubsPorUser[p.user_id] || 0) + 1

      const asistioSet = new Set(
        (asistenciaRes.data ?? []).filter((a: any) => a.asistio).map((a: any) => a.user_id),
      )
      const faltoSet = new Set(
        (asistenciaRes.data ?? []).filter((a: any) => !a.asistio).map((a: any) => a.user_id),
      )

      const resumen = bloques.map((b: any) => {
        const miembros = (miembrosRes.data ?? []).filter((m: any) => m.bloque_id === b.id)
        return {
          bloque: b.nombre,
          total_miembros: miembros.length,
          miembros: miembros.map((m: any) => ({
            nombre: m.nombre || m.id,
            publicaciones: pubsPorUser[m.id] ?? 0,
            asistencia_reunion: asistioSet.has(m.id) ? 'asistió' : faltoSet.has(m.id) ? 'no asistió' : 'sin registro',
          })).sort((a, b) => b.publicaciones - a.publicaciones),
        }
      })

      return { periodo_dias: dias, bloques: resumen }
    }

    if (nombre === 'consultar_citas' && args.proximas) {
      const nombresMap = await buildNombresMap(supabase)
      let qy = supabase
        .from('citas_coordinacion')
        .select('fecha_cita, estado, notas, prospectador_id, coordinado_por, asesor_id, pendiente_aprobacion, cliente:clientes(nombre)')
        .in('estado', ['coordinada', 'en_coordinacion', 'reagendada'])
        .gte('fecha_cita', new Date(Date.now() - 2 * 3600_000).toISOString())
        .order('fecha_cita', { ascending: true })
        .limit(200)
      if (args.solo_mias && args._yo) qy = qy.or(`prospectador_id.eq.${args._yo},coordinado_por.eq.${args._yo},asesor_id.eq.${args._yo}`)
      const { data, error } = await qy
      if (error) return { error: error.message }
      const nom = (id: string | null) => (id ? nombresMap.get(id) ?? '(sin nombre)' : null)
      return {
        solo_de_quien_pregunta: !!(args.solo_mias && args._yo),
        total: data?.length ?? 0,
        citas: (data ?? []).map((c: any) => ({
          fecha: new Date(c.fecha_cita).toLocaleString('es-MX', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'America/Mexico_City' }),
          cliente: c.cliente?.nombre ?? null,
          estado: c.estado,
          prospectador: nom(c.prospectador_id),
          coordino: nom(c.coordinado_por),
          asesor: nom(c.asesor_id),
          pendiente_aprobacion: c.pendiente_aprobacion || undefined,
          notas: c.notas ? String(c.notas).slice(0, 120) : undefined,
        })),
      }
    }

    if (nombre === 'consultar_citas') {
      const dias = args.dias ?? 7
      const tipo = args.tipo ?? 'ambas'
      const ahora = new Date()
      const inicio = new Date()
      inicio.setDate(ahora.getDate() - dias)

      const nombresMap = await buildNombresMap(supabase)
      const resultados: any = { periodo_dias: dias }

      if (tipo === 'coordinacion' || tipo === 'ambas') {
        const { data: citas } = await supabase
          .from('citas_coordinacion')
          .select('user_id:prospectador_id, fecha_cita, estado')
          .gte('fecha_cita', inicio.toISOString())
          .order('fecha_cita', { ascending: false })
          .limit(200)

        const por_prospectador: Record<string, { nombre: string; total: number; estados: Record<string, number> }> = {}
        for (const c of citas ?? []) {
          const nom = nombresMap.get(c.user_id) ?? c.user_id
          if (!por_prospectador[nom]) por_prospectador[nom] = { nombre: nom, total: 0, estados: {} }
          por_prospectador[nom].total++
          const est = c.estado ?? 'sin_estado'
          por_prospectador[nom].estados[est] = (por_prospectador[nom].estados[est] || 0) + 1
        }
        resultados.citas_coordinacion = {
          total: citas?.length ?? 0,
          por_prospectador: Object.values(por_prospectador).sort((a, b) => b.total - a.total),
        }
      }

      if (tipo === 'venta' || tipo === 'ambas') {
        const { data: ventas } = await supabase
          .from('citas_venta')
          .select('user_id:prospecto, fecha_cita, estado:estado_seguimiento')
          .gte('fecha_cita', inicio.toISOString())
          .order('fecha_cita', { ascending: false })
          .limit(200)

        const por_prospectador: Record<string, { nombre: string; total: number; estados: Record<string, number> }> = {}
        for (const c of ventas ?? []) {
          const nom = nombresMap.get(c.user_id) ?? c.user_id
          if (!por_prospectador[nom]) por_prospectador[nom] = { nombre: nom, total: 0, estados: {} }
          por_prospectador[nom].total++
          const est = c.estado ?? 'sin_estado'
          por_prospectador[nom].estados[est] = (por_prospectador[nom].estados[est] || 0) + 1
        }
        resultados.citas_venta = {
          total: ventas?.length ?? 0,
          por_prospectador: Object.values(por_prospectador).sort((a, b) => b.total - a.total),
        }
      }

      return resultados
    }

    if (nombre === 'consultar_gamificacion') {
      const metrica = args.metrica ?? 'xp'
      const limite = args.limite ?? 10

      const nombresMap = await buildNombresMap(supabase)

      if (metrica === 'misiones') {
        const hoyMX = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' })
        const { data: misiones } = await supabase
          .from('user_misiones')
          .select('user_id, completada, fecha_reset')
          .eq('fecha_reset', hoyMX)

        const progreso: Record<string, { nombre: string; completadas: number; pendientes: number }> = {}
        for (const [uid, nom] of nombresMap) {
          progreso[uid] = { nombre: nom, completadas: 0, pendientes: 0 }
        }
        for (const m of misiones ?? []) {
          if (!progreso[m.user_id]) progreso[m.user_id] = { nombre: nombresMap.get(m.user_id) ?? m.user_id, completadas: 0, pendientes: 0 }
          if (m.completada) progreso[m.user_id].completadas++
          else progreso[m.user_id].pendientes++
        }
        return {
          metrica: 'misiones_hoy',
          fecha: hoyMX,
          ranking: Object.values(progreso)
            .sort((a, b) => b.completadas - a.completadas)
            .slice(0, limite),
        }
      }

      const columna = metrica === 'racha' ? 'streak_dias' : metrica === 'monedas' ? 'valera_coins' : 'xp'
      const { data: stats } = await supabase
        .from('user_stats')
        .select('id, xp, valera_coins, streak_dias')
        .order(columna, { ascending: false })
        .limit(limite)

      // nivel se calcula desde xp: L = 1 + floor((-485 + sqrt(235225 + 60*xp)) / 30)
      const calcNivel = (xp: number) => xp <= 0 ? 1 : 1 + Math.floor((-485 + Math.sqrt(235225 + 60 * xp)) / 30)

      return {
        metrica,
        ranking: (stats ?? []).map((s: any, i: number) => ({
          posicion: i + 1,
          nombre: nombresMap.get(s.id) ?? s.id,
          xp: s.xp,
          nivel: calcNivel(s.xp ?? 0),
          racha_dias: s.streak_dias,
          monedas: s.valera_coins,
        })),
      }
    }

    if (nombre === 'consultar_university') {
      const limite = args.limite ?? 10
      const nombresMap = await buildNombresMap(supabase)

      const [cursosRes, progresoRes, certRes] = await Promise.all([
        supabase.from('vu_cursos').select('id, titulo, nivel, publicado').eq('publicado', true),
        supabase.from('vu_progreso').select('user_id, completada_at').not('completada_at', 'is', null),
        paginado(() => supabase.from('vu_certificados').select('user_id')),
      ])

      const leccionesCompletadasPorUser: Record<string, number> = {}
      for (const p of progresoRes.data ?? []) {
        leccionesCompletadasPorUser[p.user_id] = (leccionesCompletadasPorUser[p.user_id] || 0) + 1
      }

      const certsPorUser: Record<string, number> = {}
      for (const c of certRes.data ?? []) {
        certsPorUser[c.user_id] = (certsPorUser[c.user_id] || 0) + 1
      }

      const ranking = Array.from(nombresMap.entries())
        .map(([uid, nom]) => ({
          nombre: nom,
          lecciones_completadas: leccionesCompletadasPorUser[uid] ?? 0,
          certificados: certsPorUser[uid] ?? 0,
        }))
        .sort((a, b) => b.lecciones_completadas - a.lecciones_completadas)
        .slice(0, limite)

      return {
        total_cursos_activos: cursosRes.data?.length ?? 0,
        cursos: cursosRes.data?.map((c: any) => c.titulo) ?? [],
        ranking_progreso: ranking,
      }
    }

    if (nombre === 'consultar_tiempo_en_app') {
      const dias = args.dias ?? 7
      const limite = args.limite ?? 10
      const inicio = new Date()
      inicio.setDate(inicio.getDate() - dias)

      const nombresMap = await buildNombresMap(supabase)

      const { data: sesiones } = await paginado(() => supabase
        .from('user_sessions')
        .select('user_id, inicio, fin')
        .gte('inicio', inicio.toISOString()).order('id'))

      if (!sesiones?.length) {
        return { mensaje: 'No hay datos de sesiones en este período', periodo_dias: dias }
      }

      const ahora2 = Date.now()
      const tiempos: Record<string, number> = {}
      for (const s of sesiones) {
        const finMs = s.fin ? new Date(s.fin).getTime() : ahora2
        const mins = Math.max(0, (finMs - new Date(s.inicio).getTime()) / 60000)
        tiempos[s.user_id] = (tiempos[s.user_id] || 0) + mins
      }

      const ranking = Object.entries(tiempos)
        .sort(([, a], [, b]) => b - a)
        .slice(0, limite)
        .map(([uid, mins], i) => ({
          posicion: i + 1,
          nombre: nombresMap.get(uid) ?? uid,
          minutos: mins,
          horas: parseFloat((mins / 60).toFixed(1)),
        }))

      const totalMinutos = Object.values(tiempos).reduce((a, b) => a + b, 0)
      return {
        periodo_dias: dias,
        total_minutos_equipo: totalMinutos,
        promedio_minutos_por_persona: parseFloat((totalMinutos / Object.keys(tiempos).length).toFixed(1)),
        ranking,
      }
    }

    if (nombre === 'consultar_campanias') {
      const { data: campanias } = await supabase
        .from('campanias')
        .select('id, nombre, estado, asignado_a, created_at')
        .order('created_at', { ascending: false })
        .limit(50)

      if (!campanias?.length) return { mensaje: 'No hay campañas registradas' }

      const ids = campanias.map((c: any) => c.id)
      const { data: leads } = await paginado(() => supabase
        .from('leads_campania')
        .select('campania_id, cliente_id')
        .in('campania_id', ids).order('id'))

      const conteo: Record<string, { total: number; asignados: number; pendientes: number }> = {}
      for (const l of leads ?? []) {
        if (!conteo[l.campania_id]) conteo[l.campania_id] = { total: 0, asignados: 0, pendientes: 0 }
        conteo[l.campania_id].total++
        if (l.cliente_id) conteo[l.campania_id].asignados++
        else conteo[l.campania_id].pendientes++
      }

      return {
        total_campanias: campanias.length,
        campanias: campanias.map((c: any) => ({
          nombre: c.nombre,
          estado: c.estado,
          asignada: !!c.asignado_a,
          ...conteo[c.id] ?? { total: 0, asignados: 0, pendientes: 0 },
        })),
      }
    }

    if (nombre === 'consultar_recordatorios_vencidos') {
      const limite = args.limite ?? 15
      const ahoraMX = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' })

      const nombresMap = await buildNombresMap(supabase)

      const { data: vencidos } = await supabase
        .from('recordatorios')
        .select('user_id, cliente_id, fecha:fecha_hora, descripcion, completado')
        .eq('completado', false)
        .lt('fecha_hora', ahoraMX)
        .order('fecha_hora', { ascending: true })
        .limit(limite)

      const porUser: Record<string, { nombre: string; vencidos: number }> = {}
      for (const r of vencidos ?? []) {
        const nom = nombresMap.get(r.user_id) ?? r.user_id
        if (!porUser[nom]) porUser[nom] = { nombre: nom, vencidos: 0 }
        porUser[nom].vencidos++
      }

      return {
        total_vencidos: vencidos?.length ?? 0,
        por_prospectador: Object.values(porUser).sort((a, b) => b.vencidos - a.vencidos),
        detalle: (vencidos ?? []).map((r: any) => ({
          prospectador: nombresMap.get(r.user_id) ?? r.user_id,
          fecha: r.fecha,
          descripcion: r.descripcion ?? '(sin descripción)',
        })),
      }
    }

    if (nombre === 'generar_mensajes_equipo') {
      const hoy = new Date()
      hoy.setHours(0, 0, 0, 0)
      const hoyISO = hoy.toISOString()
      const hoyStr = hoy.toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' })

      // Si se pide por bloque, primero resolvemos los IDs del bloque
      let idsBloque: Set<string> | null = null
      let nombreBloque = ''
      if (args.bloque) {
        const { data: bloques } = await supabase
          .from('bloques').select('id, nombre').ilike('nombre', `%${args.bloque}%`)
        if (bloques?.length) {
          const bIds = bloques.map((b: any) => b.id)
          nombreBloque = bloques.map((b: any) => b.nombre).join(', ')
          const { data: miembros } = await supabase
            .from('profiles').select('id').in('bloque_id', bIds)
          idsBloque = new Set((miembros ?? []).map((m: any) => m.id))
        } else {
          return { error: `No se encontró ningún bloque con el nombre "${args.bloque}"` }
        }
      }

      const [nombresMapCompleto, perfilesRes, pubsRes, cliRes, citasRes, segsRes, intsRes] = await Promise.all([
        buildNombresMap(supabase),
        supabase.from('profiles').select('id, telefono').in('role', ['prospectador', 'prospectador_plus', 'supervisor', 'nuevo']),
        supabase.from('propiedad_publicacion').select('user_id').eq('publicada', true).gte('fecha_publicacion', hoyISO),
        supabase.from('clientes').select('responsable_id').gte('created_at', hoyISO),
        supabase.from('citas_coordinacion').select('user_id:prospectador_id').gte('created_at', hoyISO),
        supabase.from('seguimientos_dia').select('user_id').gte('created_at', hoyISO),
        supabase.from('interacciones').select('user_id').gte('created_at', hoyISO),
      ])

      // Filtrar por bloque si aplica
      const nombresMap = idsBloque
        ? new Map([...nombresMapCompleto].filter(([uid]) => idsBloque!.has(uid)))
        : nombresMapCompleto

      const telMap = new Map<string, string>()
      for (const p of perfilesRes.data ?? []) if (p.telefono) telMap.set(p.id, p.telefono)

      const conteo = new Map<string, { pubs: number; clientes: number; citas: number; segs: number; ints: number }>()
      for (const [uid] of nombresMap) conteo.set(uid, { pubs: 0, clientes: 0, citas: 0, segs: 0, ints: 0 })

      for (const r of pubsRes.data ?? []) if (conteo.has(r.user_id)) conteo.get(r.user_id)!.pubs++
      for (const r of cliRes.data ?? []) if (conteo.has(r.responsable_id)) conteo.get(r.responsable_id)!.clientes++
      for (const r of citasRes.data ?? []) if (conteo.has(r.user_id)) conteo.get(r.user_id)!.citas++
      for (const r of segsRes.data ?? []) if (conteo.has(r.user_id)) conteo.get(r.user_id)!.segs++
      for (const r of intsRes.data ?? []) if (conteo.has(r.user_id)) conteo.get(r.user_id)!.ints++

      const prospectadores = Array.from(nombresMap.entries())
        .map(([uid, nombre]) => {
          const c = conteo.get(uid) ?? { pubs: 0, clientes: 0, citas: 0, segs: 0, ints: 0 }
          return {
            nombre,
            telefono: telMap.get(uid) ?? null,
            publicaciones: c.pubs,
            clientes_nuevos: c.clientes,
            citas: c.citas,
            seguimientos: c.segs,
            interacciones: c.ints,
            mensaje: generarMensajeWhatsApp(nombre, c.pubs, c.clientes, c.citas, c.segs, c.ints),
          }
        })
        .sort((a, b) => b.publicaciones - a.publicaciones)

      return {
        fecha: hoyStr,
        bloque: nombreBloque || 'Todo el equipo',
        total: prospectadores.length,
        prospectadores,
      }
    }

    if (nombre === 'crear_coleccion') {
      const agente = args._yo as string | null
      if (!agente) return { error: 'No sé quién eres: no puedo crear la colección a tu nombre.' }
      const cods = [...new Set((Array.isArray(args.codigos) ? args.codigos : []).map((c: unknown) => String(c).trim().toUpperCase()).filter((c: string) => /^VR-\d+$/.test(c)))].slice(0, 40) as string[]
      if (!cods.length) return { error: 'Faltan los códigos de las propiedades.' }
      const { data: props } = await supabase.from('propiedades').select('id, codigo').in('codigo', cods)
      const porCod = new Map(((props ?? []) as any[]).map(p => [String(p.codigo).toUpperCase(), p.id]))
      const ids = cods.map(c => porCod.get(c)).filter(Boolean) as string[]
      if (!ids.length) return { error: 'No encontré esas propiedades.' }
      const token = crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      const { data: col, error: e1 } = await supabase.from('colecciones').insert({
        token, agente_id: agente,
        titulo: String(args.titulo ?? '').trim().slice(0, 120) || 'Propiedades seleccionadas',
        cliente_nombre: String(args.cliente_nombre ?? '').trim().slice(0, 80) || null,
      } as any).select('id').single()
      if (e1 || !col) return { error: e1?.message ?? 'No se pudo crear la colección' }
      const { error: e2 } = await supabase.from('coleccion_items').insert(ids.map((propiedad_id, orden) => ({ coleccion_id: (col as any).id, propiedad_id, orden })) as any)
      if (e2) { await supabase.from('colecciones').delete().eq('id', (col as any).id); return { error: e2.message } }
      return {
        ok: true, propiedades: ids.length, no_encontradas: cods.filter(c => !porCod.has(c)),
        link: `https://valeraapp.valerarealestate.com/coleccion/${token}`,
        nota: 'Comparte el link tal cual. La colección también aparece en Colecciones de la app.',
      }
    }
    if (nombre === 'buscar_propiedades') {
      const limite = Math.min(args.limite ?? 10, 40)
      let query = supabase
        .from('propiedades')
        .select('codigo, titulo, tipo, operacion, zona, precio, recamaras, banos, m2, estado, direccion, descripcion_corta, propiedad_imagenes(url, orden)')
        .in('estado', ['disponible', 'vendida'])
        .eq('es_inventario', false)

      if (args.tipo) query = query.eq('tipo', args.tipo)
      if (args.operacion) query = query.eq('operacion', args.operacion)
      if (args.zona) {
        // Sin importar acentos (Zibata = Zibatá): cada vocal se vuelve comodín.
        const z = String(args.zona).replace(/[,()%]/g, ' ').trim().replace(/[aeiouáéíóúü]/gi, '_')
        query = query.or(`zona.ilike.%${z}%,direccion.ilike.%${z}%,titulo.ilike.%${z}%`)
      }
      if (args.precio_min != null) query = query.gte('precio', args.precio_min)
      if (args.precio_max != null) query = query.lte('precio', args.precio_max)
      if (args.recamaras_min != null) query = query.gte('recamaras', args.recamaras_min)
      if (args.descripcion) {
        // Buscar palabra por palabra para mayor flexibilidad
        const palabras = args.descripcion.trim().split(/\s+/).filter((w: string) => w.length > 3).slice(0, 5)
        if (palabras.length) {
          const conds = palabras.map((w: string) => `titulo.ilike.%${w}%,direccion.ilike.%${w}%,descripcion_corta.ilike.%${w}%,zona.ilike.%${w}%`).join(',')
          query = query.or(conds)
        }
      }

      const { data, error: qErr } = await query.order('created_at', { ascending: false }).limit(limite)
      if (qErr) return { error: qErr.message }
      if (!data?.length) return { mensaje: 'No se encontraron propiedades con esos criterios. Intenta ampliar los filtros (por ejemplo, sin especificar recámaras o zona).', total: 0 }

      // Incluir solo la portada (imagen de menor orden) para no saturar el contexto
      const propiedades = (data as any[]).map(p => {
        const imgs: any[] = p.propiedad_imagenes ?? []
        imgs.sort((a: any, b: any) => (a.orden ?? 0) - (b.orden ?? 0))
        const { propiedad_imagenes, ...rest } = p
        return { ...rest, portada: imgs[0]?.url ?? null, link: `https://valeraapp.valerarealestate.com/ficha/${encodeURIComponent(p.codigo)}` }
      })

      return {
        total_encontradas: propiedades.length,
        nota: propiedades.length === limite ? `Mostrando las ${limite} más recientes. Ajusta los filtros para mayor precisión.` : undefined,
        propiedades,
      }
    }

    if (nombre === 'consultar_comparativa_zonas') {
      const { data } = await paginado(() => {
        let query = supabase
          .from('propiedades')
          .select('zona, precio, operacion, tipo')
          .eq('estado', 'disponible')
          .eq('es_inventario', false)
          .not('zona', 'is', null)
          .not('precio', 'is', null)
          .gt('precio', 0)
          .order('id')
        if (args.operacion) query = query.eq('operacion', args.operacion)
        if (args.tipo) query = query.eq('tipo', args.tipo)
        return query
      })

      const zonaMap: Record<string, { total: number; precios: number[] }> = {}
      for (const p of data ?? []) {
        const z = (p.zona as string) || 'Sin zona'
        if (!zonaMap[z]) zonaMap[z] = { total: 0, precios: [] }
        zonaMap[z].total++
        if (p.precio) zonaMap[z].precios.push(p.precio as number)
      }

      const zonas = Object.entries(zonaMap)
        .map(([zona, info]) => {
          const sorted = [...info.precios].sort((a, b) => a - b)
          const mid = Math.floor(sorted.length / 2)
          return {
            zona,
            propiedades: info.total,
            precio_promedio: sorted.length > 0 ? Math.round(sorted.reduce((a, b) => a + b, 0) / sorted.length) : null,
            precio_mediano: sorted[mid] ?? null,
            precio_min: sorted[0] ?? null,
            precio_max: sorted[sorted.length - 1] ?? null,
          }
        })
        .sort((a, b) => b.propiedades - a.propiedades)
        .slice(0, 15)

      return { total_zonas: zonas.length, zonas }
    }

    if (nombre === 'consultar_actividad_prospectador') {
      const busqueda = args.nombre as string
      const dias = args.dias ?? 30

      const { data: perfiles } = await supabase
        .from('profiles')
        .select('id, nombre')
        .ilike('nombre', `%${busqueda}%`)
        .in('role', ['prospectador', 'prospectador_plus', 'supervisor', 'nuevo'])
        .limit(5)

      if (!perfiles?.length) {
        return { error: `No se encontró ningún prospectador con el nombre "${busqueda}"` }
      }

      if (perfiles.length > 1) {
        return {
          mensaje: `Se encontraron varios prospectadores. ¿A cuál te refieres?`,
          opciones: perfiles.map((p: any) => p.nombre),
        }
      }

      const prospectador = perfiles[0]
      const hasta = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' })
      const desdeDate = new Date()
      desdeDate.setDate(desdeDate.getDate() - (dias - 1))
      const desde = desdeDate.toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' })

      const { data: actividadDiaria } = await supabase.rpc('get_actividad_diaria_serie', {
        p_user_id: prospectador.id,
        p_desde: desde,
        p_hasta: hasta,
      })

      const datos = (actividadDiaria ?? []) as Array<{
        dia: string; publicaciones: number; seguimientos: number; clientes: number
      }>

      const totalPubs = datos.reduce((a, d) => a + d.publicaciones, 0)
      const totalSegs = datos.reduce((a, d) => a + d.seguimientos, 0)
      const totalClis = datos.reduce((a, d) => a + d.clientes, 0)
      const diasActivos = datos.filter(d => d.publicaciones + d.seguimientos + d.clientes > 0).length
      const mejorDia = [...datos].sort((a, b) => b.publicaciones - a.publicaciones)[0]
      const mitad = Math.floor(datos.length / 2)
      const prim = datos.slice(0, mitad).reduce((a, d) => a + d.publicaciones, 0)
      const seg = datos.slice(mitad).reduce((a, d) => a + d.publicaciones, 0)
      const tendencia = seg > prim * 1.1 ? 'subiendo' : seg < prim * 0.9 ? 'bajando' : 'estable'

      return {
        prospectador: prospectador.nombre,
        periodo_dias: dias,
        desde,
        hasta,
        resumen: {
          total_publicaciones: totalPubs,
          total_seguimientos: totalSegs,
          total_clientes: totalClis,
          promedio_publicaciones_dia: datos.length ? +(totalPubs / datos.length).toFixed(1) : 0,
          dias_activos: diasActivos,
          dias_totales: datos.length,
          mejor_dia: mejorDia ? { fecha: mejorDia.dia, publicaciones: mejorDia.publicaciones } : null,
          tendencia_publicaciones: tendencia,
        },
        datos_por_dia: datos,
      }
    }

    return { error: `Herramienta desconocida: ${nombre}` }
  } catch (e) {
    return { error: `Error en ${nombre}: ${e instanceof Error ? e.message : String(e)}` }
  }
}

// ── Proveedores de IA: ver supabase/functions/_shared/ia.ts ─────────────────

const TOOLS_OPENAI = HERRAMIENTAS.map(h => ({ type: 'function', function: h }))

// ── Herramientas libres ─────────────────────────────────────────────────────

type Grafica = {
  tipo: 'barras' | 'lineas' | 'pastel'
  titulo: string
  formato: 'numero' | 'dinero' | 'porcentaje'
  puntos: { etiqueta: string; valor: number; serie?: string }[]
}

async function correrSQL(supabase: ReturnType<typeof createClient>, sql: string): Promise<{ filas?: any[]; error?: string }> {
  const { data, error } = await supabase.rpc('ia_consulta', { p_sql: sql })
  if (error) {
    if (/ia_consulta/.test(error.message) && /(not find|does not exist|no existe)/i.test(error.message)) {
      return { error: 'La consulta libre todavía no está activada en la base (falta aplicar la migración 20261210_valera_ia_libre).' }
    }
    return { error: error.message }
  }
  return { filas: (data ?? []) as any[] }
}

function etiquetaDe(v: unknown): string {
  if (v == null) return '—'
  const s = String(v)
  // Fechas ISO → "8 dic"
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
    // Sin zona horaria (date o timestamp ya convertido a México): se toma el día tal cual.
    const conZona = /\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}(:?\d{2})?)$/.test(s)
    const d = new Date(conZona ? s : s.slice(0, 10) + 'T12:00:00Z')
    if (!isNaN(+d)) return d.toLocaleDateString('es-MX', { day: 'numeric', month: 'short', timeZone: 'America/Mexico_City' })
  }
  return s.slice(0, 40)
}

function rangoMes(mes?: string): { inicio: Date; fin: Date; etiqueta: string; anterior: { inicio: Date; fin: Date } } {
  const hoy = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Mexico_City' }))
  let y = hoy.getFullYear(), m = hoy.getMonth()
  const mm = (mes ?? '').match(/^(\d{4})-(\d{1,2})$/)
  if (mm) { y = +mm[1]; m = +mm[2] - 1 }
  // Medianoche de México = 06:00 UTC (UTC-6 fijo desde 2022).
  const ini = (yy: number, mo: number) => new Date(Date.UTC(yy, mo, 1, 6, 0, 0))
  return {
    inicio: ini(y, m), fin: ini(y, m + 1),
    etiqueta: new Date(Date.UTC(y, m, 15)).toLocaleDateString('es-MX', { month: 'long', year: 'numeric', timeZone: 'UTC' }),
    anterior: { inicio: ini(y, m - 1), fin: ini(y, m) },
  }
}

async function contar(q: any): Promise<number> {
  const { count } = await q
  return count ?? 0
}

async function resumenProspectador(
  supabase: ReturnType<typeof createClient>, args: any, graficas: Grafica[],
): Promise<unknown> {
  const nombre = String(args.nombre ?? '').trim()
  if (!nombre) return { error: 'Falta el nombre' }
  // Sin acentos y por PALABRA: "martin" debe encontrar a "Martín Ballesteros",
  // no a "Mixi Martínez" (pasó en la primera prueba).
  const sinAcento = (x: string) => x.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()
  const buscado = sinAcento(nombre)
  const { data: perfiles } = await supabase.from('profiles').select('id, nombre, role, activo').limit(1000)
  const todos = ((perfiles ?? []) as any[]).filter(c => c.nombre)
  const palabras = buscado.split(/\s+/)
  const porPalabra = todos.filter(c => { const ws = sinAcento(c.nombre).split(/\s+/); return palabras.every(w => ws.includes(w)) })
  const exacto = todos.filter(c => sinAcento(c.nombre) === buscado)
  const parcial = todos.filter(c => sinAcento(c.nombre).includes(buscado))
  const candidatos = exacto.length ? exacto : porPalabra.length ? porPalabra : parcial
  if (!candidatos.length) return { error: `No encontré a nadie que se llame "${nombre}"` }
  if (candidatos.length > 1) {
    const activos = candidatos.filter(c => c.activo !== false)
    if (activos.length !== 1) return { varios: candidatos.slice(0, 8).map(c => c.nombre), pregunta: '¿A cuál de estas personas te refieres?' }
    candidatos.splice(0, candidatos.length, activos[0])
  }
  const p: any = candidatos[0]
  const r = rangoMes(args.mes)
  const I = r.inicio.toISOString(), F = r.fin.toISOString()
  const IA = r.anterior.inicio.toISOString(), FA = r.anterior.fin.toISOString()
  const dI = r.inicio.toISOString().slice(0, 10), dF = r.fin.toISOString().slice(0, 10)

  const [pubs, pubsAnt, clis, clisAnt, segs, inter, citas, compras, xp, sesiones, pubsEquipo] = await Promise.all([
    supabase.from('publicacion_log').select('created_at').eq('user_id', p.id).gte('created_at', I).lt('created_at', F).limit(5000),
    contar(supabase.from('publicacion_log').select('id', { count: 'exact', head: true }).eq('user_id', p.id).gte('created_at', IA).lt('created_at', FA)),
    contar(supabase.from('clientes').select('id', { count: 'exact', head: true }).eq('responsable_id', p.id).gte('created_at', I).lt('created_at', F)),
    contar(supabase.from('clientes').select('id', { count: 'exact', head: true }).eq('responsable_id', p.id).gte('created_at', IA).lt('created_at', FA)),
    contar(supabase.from('seguimientos_dia').select('cliente_id', { count: 'exact', head: true }).eq('user_id', p.id).gte('fecha', dI).lt('fecha', dF)),
    supabase.from('interacciones').select('tipo').eq('user_id', p.id).gte('created_at', I).lt('created_at', F).limit(5000),
    supabase.from('citas_coordinacion').select('estado').eq('prospectador_id', p.id).gte('fecha_cita', I).lt('fecha_cita', F).limit(1000),
    contar(supabase.from('clientes').select('id', { count: 'exact', head: true }).eq('responsable_id', p.id).in('estado', ['compro']).gte('updated_at', I).lt('updated_at', F)),
    supabase.from('xp_transactions').select('cantidad').eq('user_id', p.id).gte('created_at', I).lt('created_at', F).limit(5000),
    supabase.from('user_sessions').select('inicio, fin').eq('user_id', p.id).gte('inicio', I).lt('inicio', F).limit(5000),
    paginado(() => supabase.from('publicacion_log').select('user_id').gte('created_at', I).lt('created_at', F).order('id')),
  ])

  // Publicaciones por día (hora de México) → gráfica.
  const porDia = new Map<string, number>()
  for (const x of (pubs.data ?? []) as any[]) {
    const d = new Date(x.created_at).toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' })
    porDia.set(d, (porDia.get(d) ?? 0) + 1)
  }
  const hoyMX = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' })
  const puntos: Grafica['puntos'] = []
  for (let d = new Date(dI + 'T12:00:00Z'); d.toISOString().slice(0, 10) < dF && d.toISOString().slice(0, 10) <= hoyMX; d.setUTCDate(d.getUTCDate() + 1)) {
    const k = d.toISOString().slice(0, 10)
    puntos.push({ etiqueta: etiquetaDe(k), valor: porDia.get(k) ?? 0 })
  }
  const totalPubs = (pubs.data ?? []).length
  if (puntos.length) {
    graficas.push({ tipo: 'lineas', titulo: `Publicaciones por día · ${p.nombre} · ${r.etiqueta}`, formato: 'numero', puntos })
  }

  const interPorTipo: Record<string, number> = {}
  for (const x of (inter.data ?? []) as any[]) interPorTipo[x.tipo ?? 'otro'] = (interPorTipo[x.tipo ?? 'otro'] ?? 0) + 1
  const citasPorEstado: Record<string, number> = {}
  for (const x of (citas.data ?? []) as any[]) citasPorEstado[x.estado ?? 'sin estado'] = (citasPorEstado[x.estado ?? 'sin estado'] ?? 0) + 1
  const xpMes = ((xp.data ?? []) as any[]).reduce((s, x) => s + (x.cantidad > 0 ? x.cantidad : 0), 0)
  let minutos = 0
  for (const s of (sesiones.data ?? []) as any[]) {
    if (s.inicio && s.fin) minutos += Math.max(0, Math.min(600, (+new Date(s.fin) - +new Date(s.inicio)) / 60000))
  }
  const ranking = new Map<string, number>()
  for (const x of (pubsEquipo.data ?? []) as any[]) ranking.set(x.user_id, (ranking.get(x.user_id) ?? 0) + 1)
  const orden = [...ranking.entries()].sort((a, b) => b[1] - a[1])
  const lugar = orden.findIndex(([u]) => u === p.id)
  const diasActivos = [...porDia.values()].filter(v => v > 0).length

  return {
    persona: { nombre: p.nombre, rol: p.role, activo: p.activo !== false },
    mes: r.etiqueta,
    publicaciones: { total: totalPubs, mes_anterior: pubsAnt, dias_con_publicaciones: diasActivos,
                     lugar_en_equipo: lugar >= 0 ? `${lugar + 1} de ${orden.length}` : 'sin publicaciones este mes' },
    clientes_nuevos: { total: clis, mes_anterior: clisAnt },
    seguimientos: segs,
    interacciones: interPorTipo,
    citas_coordinadas: citasPorEstado,
    clientes_que_compraron: compras,
    xp_ganada: xpMes,
    horas_en_app: +(minutos / 60).toFixed(1),
    nota: 'Ya se dibujó la gráfica de publicaciones por día. Presenta el resumen con viñetas, compara con el mes anterior y cierra con 1-2 recomendaciones concretas.',
  }
}

async function herramientaLibre(
  nombre: string, args: any, supabase: ReturnType<typeof createClient>, graficas: Grafica[],
): Promise<unknown | undefined> {
  if (nombre === 'consulta_sql') {
    const r = await correrSQL(supabase, String(args.sql ?? ''))
    if (r.error) return { error: r.error, sugerencia: 'Corrige la consulta (revisa columnas con ver_columnas) e intenta otra vez.' }
    return { filas: r.filas, total_filas: r.filas!.length, ...(r.filas!.length >= 500 ? { aviso: 'Se cortó en 500 filas: agrega GROUP BY o filtros.' } : {}) }
  }
  if (nombre === 'ver_columnas') {
    const { data, error } = await supabase.rpc('ia_columnas', { p_tabla: String(args.tabla ?? '') })
    if (error) return { error: error.message }
    return (data as any[])?.length ? { tabla: args.tabla, columnas: data } : { error: `No existe la tabla ${args.tabla}` }
  }
  if (nombre === 'crear_grafica') {
    const r = await correrSQL(supabase, String(args.sql ?? ''))
    if (r.error) return { error: r.error, sugerencia: 'La consulta debe devolver columnas etiqueta y valor.' }
    const filas = r.filas ?? []
    if (!filas.length) return { error: 'La consulta no devolvió datos para graficar' }
    if (!('etiqueta' in filas[0]) || !('valor' in filas[0])) {
      return { error: 'La consulta debe devolver columnas llamadas exactamente "etiqueta" y "valor" (usa AS etiqueta, AS valor).' }
    }
    const tipo = ['barras', 'lineas', 'pastel'].includes(args.tipo) ? args.tipo : 'barras'
    const puntos = filas.slice(0, 60).map((f: any) => ({
      etiqueta: etiquetaDe(f.etiqueta), valor: Number(f.valor) || 0,
      ...(f.serie != null ? { serie: String(f.serie).slice(0, 30) } : {}),
    }))
    graficas.push({ tipo, titulo: String(args.titulo ?? 'Gráfica').slice(0, 80), formato: args.formato ?? 'numero', puntos })
    return { ok: true, dibujada: true, puntos: puntos.length, datos: puntos.slice(0, 30) }
  }
  if (nombre === 'resumen_prospectador') return resumenProspectador(supabase, args, graficas)
  return undefined
}

// ── Servidor ────────────────────────────────────────────────────────────────

serve(async (req) => {
  // Chat de IA de admins: consulta datos internos con la llave de servicio. Respondía sin sesión. (auditoría 9/dic/2026)
  let yo: { id: string; nombre: string } | null = null
  if (req.method !== 'OPTIONS') {
    const q = await quienLlama(req)
    if (!q) return noAutorizado(CORS)
    if (!(q.servidor || q.role === 'admin')) return noAutorizado(CORS, 403)
    if (q.id) yo = { id: q.id, nombre: '' }
  }
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })

  try {
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    )

    const { mensaje, historial = [], imagen, contexto } = await req.json()
    if (!mensaje?.trim() && !imagen?.base64) throw new Error('Se requiere un mensaje o una imagen')

    const conImagen = !!(imagen?.base64 && imagen?.mimeType)
    let fila = proveedores()
    if (conImagen) fila = [...fila.filter(p => p.vision), ...fila.filter(p => !p.vision)]
    if (!fila.length) throw new Error('No hay ningún proveedor de IA configurado')

    // Quién pregunta: sin esto, "¿qué citas TENGO?" no apuntaba a nadie.
    let quien = ''
    if (yo) {
      const { data: pf } = await supabase.from('profiles').select('nombre, role').eq('id', yo.id).maybeSingle()
      yo.nombre = pf?.nombre ?? ''
      quien = `\n\nQUIÉN TE PREGUNTA: ${yo.nombre || 'un admin'} (profiles.id = '${yo.id}', rol ${pf?.role ?? 'admin'}). Cuando diga "yo", "mis", "tengo" o "me", se refiere a esta persona: filtra por su id (en citas_coordinacion: prospectador_id, coordinado_por o asesor_id; en clientes: responsable_id). En consultar_citas usa solo_mias=true.`
    }
    const base = SYSTEM_PROMPT + quien
    const messages: any[] = [{
      role: 'system',
      content: contexto ? `${base}\n\n---\nCONTEXTO ADICIONAL PARA ESTA CONSULTA:\n${contexto}` : base,
    }]
    for (const m of historial) {
      messages.push({ role: m.role === 'user' ? 'user' : 'assistant', content: String(m.content ?? '') })
    }
    const texto = mensaje?.trim() || 'Analiza esta imagen de una propiedad e intenta encontrar coincidencias en el inventario usando buscar_propiedades.'
    messages.push(conImagen
      ? { role: 'user', content: [
          { type: 'text', text: texto },
          { type: 'image_url', image_url: { url: `data:${imagen.mimeType};base64,${imagen.base64}` } },
        ] }
      : { role: 'user', content: texto })

    let respuestaFinal: string | null = null
    let tarjetasWhatsapp: any[] | null = null
    const graficas: Grafica[] = []
    const errores: string[] = []
    // Se queda con el primer proveedor que responda: cambiar a media
    // conversación de herramientas confunde a los modelos.
    let actual = 0
    let modeloUsado = ''

    for (let paso = 0; paso < 8 && !respuestaFinal; paso++) {
      let r: { ok: boolean; msg?: any; err?: string } = { ok: false }
      while (actual < fila.length) {
        r = await llamarProveedor(fila[actual], messages, { tools: TOOLS_OPENAI })
        if (r.ok) break
        errores.push(`${fila[actual].nombre}/${fila[actual].modelo}: ${r.err}`)
        console.warn('[valera-ai]', errores[errores.length - 1])
        actual++
      }
      if (!r.ok || !r.msg) {
        throw new Error('La IA no está disponible en este momento (fallaron todos los proveedores). Intenta en un minuto.')
      }
      modeloUsado = `${fila[actual].nombre}/${fila[actual].modelo}`
      const msg = r.msg
      const llamadas: any[] = Array.isArray(msg.tool_calls) ? msg.tool_calls : []

      if (llamadas.length) {
        messages.push({ role: 'assistant', content: msg.content ?? '', tool_calls: llamadas })
        for (const tc of llamadas) {
          const nombre = tc.function?.name ?? ''
          let args: any = {}
          try { args = typeof tc.function?.arguments === 'string' ? JSON.parse(tc.function.arguments || '{}') : (tc.function?.arguments ?? {}) } catch { /* args vacíos */ }
          console.log(`[valera-ai] herramienta: ${nombre}`, JSON.stringify(args).slice(0, 300))
          let res = await herramientaLibre(nombre, args, supabase, graficas)
          if (res === undefined) res = await ejecutarHerramienta(nombre, { ...args, _yo: yo?.id ?? null }, supabase)
          if (nombre === 'generar_mensajes_equipo' && Array.isArray((res as any)?.prospectadores)) {
            tarjetasWhatsapp = (res as any).prospectadores
          }
          let contenido = JSON.stringify(res)
          if (contenido.length > 14000) contenido = contenido.slice(0, 14000) + '…(recortado)'
          messages.push({ role: 'tool', tool_call_id: tc.id ?? nombre, name: nombre, content: contenido })
        }
      } else {
        const t = typeof msg.content === 'string' ? msg.content
          : Array.isArray(msg.content) ? msg.content.map((c: any) => c.text ?? '').join('') : ''
        respuestaFinal = t.trim() || 'No pude generar una respuesta. Intenta de nuevo.'
      }
    }
    if (!respuestaFinal) respuestaFinal = graficas.length ? 'Aquí está la gráfica.' : 'No alcancé a terminar. Intenta con una pregunta más concreta.'

    // Historial (11/dic/2026): también se guardan las preguntas de admins.
    if (yo) {
      const { error: eLog } = await supabase.from('ia_historial').insert({
        user_id: yo.id, rol: 'admin', pregunta: String(mensaje || '[imagen]').slice(0, 2000),
        respuesta: respuestaFinal.slice(0, 4000), modo: 'admin', modelo: modeloUsado,
      })
      if (eLog) console.warn('[valera-ai] historial', eLog.message)
    }

    const responseBody: Record<string, unknown> = { respuesta: respuestaFinal, modelo: modeloUsado }
    if (errores.length) responseBody.proveedores_fallidos = errores
    if (tarjetasWhatsapp) responseBody.tarjetas = tarjetasWhatsapp
    if (graficas.length) responseBody.graficas = graficas
    return new Response(JSON.stringify(responseBody), { headers: CORS })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error('[valera-ai]', msg)
    // Devolvemos 200 para que el cliente pueda leer el error real en data.error
    return new Response(JSON.stringify({ error: msg }), { headers: CORS })
  }
})

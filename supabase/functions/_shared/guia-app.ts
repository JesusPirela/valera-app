// Guía de la app para Valeria (la "memoria local").
//
// Cuando alguien del equipo pregunta CÓMO se hace algo en la app ("¿cómo
// coordino una cita?"), valera-ai-equipo busca aquí, SIN IA, los artículos
// que tienen que ver y solo esos 1–3 se le pasan al modelo. Así la IA explica
// con sus palabras pero con los botones y pasos reales, sin inventar, y gasta
// unos cientos de tokens en vez de miles.
//
// Para agregar o corregir un artículo basta editar este archivo y desplegar
// valera-ai-equipo. Las respuestas guardadas de un artículo se invalidan
// solas cuando su texto cambia (ver huellaArticulo).
//
// Reglas para escribirlos:
//   - Los nombres de botones y pantallas, EXACTOS como se ven en la app.
//   - Solo lo que le sirve a quien lo va a leer (campo "para").
//   - Nada de datos internos: nombres de compañeros, cifras, permisos.

export type Articulo = {
  id: string
  titulo: string
  /** Roles que lo pueden ver. 'admin' ve todos. */
  para: string[]
  pantalla: string
  pasos: string[]
  despues?: string
  errores?: string[]
  /** Palabras con las que la gente lo pregunta (sin acentos, minúsculas). */
  claves: string[]
}

const PROSPECCION = ['nuevo', 'prospectador', 'prospectador_plus', 'supervisor']

export const ARTICULOS: Articulo[] = [
  {
    id: 'agregar-cliente',
    titulo: 'Cómo registrar un cliente nuevo en el CRM',
    para: PROSPECCION,
    pantalla: 'Clientes → Nuevo',
    pasos: [
      'Entra a la pestaña Clientes y toca "Nuevo".',
      'Llena lo obligatorio (lo que tiene *): Nombre completo, Teléfono, Tipo de operación, Presupuesto y Zona de interés.',
      'Si lo sabes, agrega Origen del lead (Marketplace, Grupo FB, Referido…), Tipo de crédito (Infonavit, Bancario, Contado…), Nivel de interés y Notas. En renta te pregunta además cuándo se muda, cuántas personas son y si tiene mascotas.',
      'En Seguimiento pon la fecha y hora de tu próximo contacto.',
      'Toca "Registrar cliente".',
    ],
    despues: 'El cliente queda en tu CRM como tuyo. Si le pusiste próximo contacto, ese día te aparece en Mi día para que no se te pase.',
    errores: [
      'Si te equivocaste en un dato, abre su ficha y toca "Editar".',
      'Antes de registrarlo búscalo en Clientes para no duplicarlo. Si ya hay repetidos, en "🔁 Clientes duplicados" los puedes revisar y limpiar.',
      'Si la app no logra confirmar tu sesión o no hay señal, el cliente queda guardado en tu celular y se sube solo después.',
    ],
    claves: ['cliente', 'clientes', 'nuevo cliente', 'registrar', 'registro', 'agregar', 'agrego', 'dar de alta', 'alta', 'crm', 'lead nuevo', 'nuevo lead', 'capturar', 'editar cliente', 'duplicado', 'duplicados'],
  },
  {
    id: 'seguimiento-cliente',
    titulo: 'Cómo darle seguimiento a un cliente (estados, notas y recordatorios)',
    para: PROSPECCION,
    pantalla: 'Clientes → ficha del cliente',
    pasos: [
      'En Clientes toca al cliente para abrir su ficha. Arriba tienes "Llamar" y "WhatsApp": úsalos desde aquí para que el contacto quede apuntado.',
      'Cambia su estado tocando la franja de colores de arriba y eligiendo el que le queda hoy (ver el artículo "Qué significa cada estado").',
      'Cada vez que hables con él toca "Seguimiento", escribe qué pasó (ej. "Llamé, envié propiedades") y toca "✓ Guardar seguimiento".',
      'Para no perderle el hilo toca "Agendar" en Pendientes y crea un recordatorio con fecha y hora.',
      'Las notas largas (qué busca, qué quedó pendiente) van en Notas.',
    ],
    despues: 'Los clientes con próximo contacto de hoy o vencido te salen en Mi día y arriba del CRM como "⚠ SEGUIMIENTOS VENCIDOS". Cada seguimiento cuenta para tus misiones.',
    errores: [
      'Al pasarlo a Descartado te pregunta por qué: contéstalo, ayuda a ver qué mejorar.',
      'Si ves "👁 Cliente de otra persona — solo lectura", no es tuyo y no lo puedes mover.',
      'Si no lo vas a poder atender, en su ficha puedes donarlo: "🎁 Donar al pool" o "👤 Donar a una persona".',
      'En el CRM puedes filtrar por Estado, Zona, Presupuesto, Interés u Operación, y cambiar entre "Ver como lista" y "Ver como tabla".',
    ],
    claves: ['seguimiento', 'seguimientos', 'cambiar estado', 'notas', 'nota', 'recordatorio', 'recordatorios', 'pendiente', 'pendientes', 'proximo contacto', 'vencido', 'vencidos', 'descartar', 'donar', 'dono', 'regalar', 'ficha del cliente', 'filtrar', 'crm'],
  },
  {
    id: 'estados-cliente',
    titulo: 'Qué significa cada estado del cliente y cuál ponerle',
    para: PROSPECCION,
    pantalla: 'Clientes → ficha del cliente → franja de colores de arriba',
    pasos: [
      'Los estados NO son pasos en orden: el cliente está en el que mejor describe cómo va HOY, y puede regresar o saltarse estados.',
      'Primer contacto: acaba de llegar y apenas le escribiste o llamaste por primera vez.',
      'Por perfilar: ya hablan, pero todavía no tienes claro qué busca (zona, presupuesto, tipo de crédito, para cuándo).',
      'Buscando opciones: ya sabes qué busca y le estás mandando propiedades para que elija.',
      'No contesta: le has escrito o llamado y no responde.',
      'Cita por agendar: ya quiere ver una casa en concreto y solo falta poner día y hora.',
      'Cita a futuro: le interesa y sí va a visitar, pero más adelante (espera su crédito, se muda en unos meses, viene de fuera…). Ponle un próximo contacto para retomarlo.',
      'Cita agendada: ya tiene una cita con fecha.',
      'Seg. de cierre: ya visitó y está decidiendo, negociando o juntando papeles.',
      'Apartó / Compró: apartó o compró con nosotros. Al elegirlo se le avisa a un admin para que lo confirme; mientras tanto el cliente se queda en su etapa con "⏳ Apartado por confirmar" y te llega un aviso cuando lo confirman (o el motivo si no). Descartado: ya no se va a trabajar, incluido si compró por fuera o con otra agencia (te pide el motivo).',
    ],
    despues: 'Ponerle bien el estado sirve para que tus filtros, Mi día y tus números reflejen la realidad.',
    errores: [
      'Si contesta pero todavía no quiere agendar: si aún no sabes bien qué busca va en Por perfilar; si ya lo sabes y le estás mandando casas, Buscando opciones; si ya dijo que quiere visitar pero más adelante, Cita a futuro.',
      'No lo dejes en Primer contacto después de la primera plática: ese estado es solo para recién llegados.',
    ],
    claves: ['estado', 'estados', 'etapa', 'en que estado', 'que estado', 'cual estado', 'significa', 'primer contacto', 'por perfilar', 'buscando opciones', 'no contesta', 'cita por agendar', 'cita a futuro', 'cita agendada', 'cierre', 'seg de cierre', 'compro', 'aparto', 'descartado', 'lo pongo', 'lo podria poner'],
  },
  {
    id: 'agendar-cita',
    titulo: 'Cómo agendar (coordinar) una cita',
    para: PROSPECCION,
    pantalla: 'Clientes → ficha del cliente, o Propiedades → ficha de la propiedad',
    pasos: [
      'Desde el cliente: entra a Clientes y toca a tu cliente.',
      'Toca el botón "Agendar cita".',
      'En "¿Qué propiedad va a ver?" busca por código, título o dirección (ej. VR-1701) y elígela.',
      'En "¿Cuándo?" pon la fecha y hora.',
      'Toca "Agendar y avisar".',
      'Otra forma, desde la casa: abre la propiedad, toca "📅 Coordinar cita con Valera", elige al cliente en "Seleccionar cliente" (o "+ Agregar nuevo cliente" si no está), pon la fecha y toca "Guardar y agendar".',
    ],
    despues: 'La cita queda coordinada y te queda un recordatorio una hora antes. Se abre WhatsApp con el mensaje listo para mandárnoslo y después el mensaje para pegar en el grupo de citas. Si cerraste sin copiarlo, en la ficha del cliente la tarjeta de la cita tiene el botón para volver a armar el mensaje del grupo.',
    errores: [
      'Para cambiar la fecha no hagas otra cita: en la ficha del cliente el botón ahora dice "Reagendar" y ahí eliges "Mover la cita".',
      'Si la propiedad ya se vendió, la app te avisa antes de dejarte coordinar.',
      'Si el cliente no está en tus clientes, primero agrégalo (o usa "+ Agregar nuevo cliente" desde la propiedad).',
    ],
    claves: ['cita', 'citas', 'agendar', 'agendo', 'agenda', 'coordinar', 'coordino', 'coordina', 'visita', 'visitar', 'mostrar', 'ensenar', 'reagendar', 'mover', 'cambiar fecha', 'grupo de citas', 'ver la casa'],
  },
  {
    id: 'publicar-propiedad',
    titulo: 'Cómo publicar una propiedad y que te cuente',
    para: PROSPECCION,
    pantalla: 'Propiedades → ficha de la propiedad',
    pasos: [
      'En Propiedades elige una casa. El filtro "sin publicar" te ayuda a encontrar las que todavía no has subido.',
      'Abre su ficha. Baja las fotos o el video con "⬇ Guardar" y copia el texto con "📋 Copiar" en la Descripción.',
      'Publícala en tu Facebook.',
      'Regresa a la ficha y toca "📢 Marcar como publicada". Eso es lo que cuenta para tus números y tus misiones.',
    ],
    despues: 'En "Estado de publicación" ves cuántas veces se ha publicado y en "Quiénes la publicaron" quién más la subió.',
    errores: [
      'Si la marcaste por error toca "↩ Deshacer última publicación (si fue por error)".',
      'Si sale "🚦 Ya publicaste esta casa este mes" o "Esta propiedad está saturada", es el tope de publicación: publica otra (ver el artículo del tope).',
    ],
    claves: ['publicar', 'publico', 'publicacion', 'publicada', 'subir', 'subo', 'facebook', 'marketplace', 'anuncio', 'marcar como publicada', 'fotos', 'descripcion', 'deshacer'],
  },
  {
    id: 'tope-publicacion',
    titulo: 'El tope de publicación: por qué no me deja publicar una casa',
    para: PROSPECCION,
    pantalla: 'Propiedades',
    pasos: [
      'Tope personal: cada quien puede publicar la misma propiedad una vez cada 30 días. Si ya la publicaste sale "🚦 Ya publicaste esta casa este mes" y te dice en cuántos días la vuelves a tener.',
      'Tope del equipo: si entre todos ya se publicó 10 veces este mes, la casa queda "saturada" (sale "🚦 Esta propiedad está saturada") y se desbloquea sola en la fecha que te indica.',
      'Mientras tanto publica otra propiedad: cuenta igual para tus números.',
    ],
    despues: 'La razón: cuando la misma casa aparece muchas veces, Facebook lo toma como anuncio duplicado, lo baja y puede restringir la cuenta. Dejando el anuncio el mes completo dura arriba y lo ve más gente.',
    errores: [
      'Si de verdad necesitas una casa saturada, pide luz verde a dirección.',
    ],
    claves: ['tope', 'limite', 'no me deja publicar', 'saturada', 'saturado', 'en pausa', 'bloqueada', 'ya publicaste', '30 dias', 'duplicado', 'restringir', 'semaforo publicacion'],
  },
  {
    id: 'colecciones',
    titulo: 'Cómo mandar varias propiedades en un solo link (colecciones)',
    para: PROSPECCION,
    pantalla: 'Clientes → 📁 Colecciones (o desde la ficha del cliente)',
    pasos: [
      'Lo más rápido: en la ficha del cliente toca "✨ Colección en un toque". La app elige hasta 5 según su zona, presupuesto y recámaras, y te deja la colección lista para revisar. Quita con el bote de basura las que no van y agrega otras desde "También le pueden quedar" o "Agregar propiedades".',
      'Para armarla tú: en Clientes toca "📁 Colecciones" y luego "Nueva colección". También puedes empezar desde la ficha del cliente, en "Colección — Propiedades para mandárselas".',
      'Ponle un título (ej. "Casas en Zibatá para Juan"), elige al cliente (opcional) y, si quieres, un mensaje para él.',
      'Toca "Crear y elegir propiedades →" y con "Agregar propiedades" busca por código, título o zona. Lo ideal son 4 o 5 que le encajen.',
      'Revisa el "Mensaje para tu cliente": es el que se manda por WhatsApp y sale arriba de la colección. Lo puedes cambiar cuando quieras.',
      'Si la colección es de un cliente, debajo de cada propiedad sale "💡" con por qué le queda (su zona, su presupuesto o las recámaras que pide). Él lo ve en la colección: tócalo para cambiarlo, o bórralo y no sale. En las que no tienen toca "+ Decirle por qué le queda".',
      'Tu cliente ve un mapa con el precio de cada propiedad y el botón "📍 Ver en el mapa". Las que no tienen ubicación en su ficha no salen en el mapa.',
      'Mándala con "Enviar por WhatsApp" o "Copiar link". "Con formulario" manda el link con un formulario para que el cliente deje sus datos.',
    ],
    despues: 'En la colección ves cuántas veces la abrieron ("👁 La abrió"), cuáles marcó como favoritas ("❤️ Favorita del cliente"), cuáles quiere visitar ("📅 Quiere visitarla", también te llega aviso), cuáles descartó y por qué ("👎", precio, zona o tamaño) y quién se registró en el formulario. Además te llega el aviso "👀 … abrió tu colección" cuando la abre, con las propiedades que vio.',
    errores: [
      'Si no tienes tu teléfono en tu perfil, la app te lo pide al crear la colección: es el WhatsApp al que te escribe tu cliente. Lo cambias en Perfil → Teléfono.',
      'Si el cliente no tiene presupuesto en su ficha, "✨ Colección en un toque" no puede elegir: ponlo o arma la colección tú.',
      'Si borras la colección, el link deja de funcionar para el cliente.',
    ],
    claves: ['un toque', 'abrio mi coleccion', 'coleccion', 'colecciones', 'varias propiedades', 'varias casas', 'un solo link', 'link', 'mandar opciones', 'favoritas', 'favorito', 'corazon', 'quiere visitarla', 'no es para mi', 'descarto', 'seleccion', 'formulario', 'mapa', 'por que le queda', 'ubicacion'],
  },
  {
    id: 'leads-campania',
    titulo: 'Cómo atender tus leads de campaña',
    para: PROSPECCION,
    pantalla: 'Clientes → 📣 Leads',
    pasos: [
      'En Clientes toca "📣 Leads". Ahí están los clientes que llegaron de los anuncios y te tocaron a ti.',
      'El color dice qué tan urgente es: verde = nuevo o ya atendido, amarillo = más de 20 min sin atender, rojo = más de 1 hora sin atender.',
      'Contáctalo con el botón "WhatsApp" o "Llamar": la app lo apunta sola.',
      'Si le hablaste por fuera de la app (WhatsApp Web, tu celular), toca "Ya lo contacté" y elige "Por WhatsApp o mensaje" o "Por llamada".',
      'En "¿Te contestó?" apunta si respondió, y en "Lo que contestó" ves lo que puso en el formulario del anuncio.',
      'Cuando ya es un cliente real, en "Mandar al CRM" elige "A clientes" o "A propietarios".',
    ],
    despues: 'En cuanto lo contactas deja de contar como "sin atender": se apaga su alarma y se quita su aviso de Avisos.',
    errores: [
      'Si apuntaste un contacto de más, usa "Quitar uno de WhatsApp" o "Quitar una llamada".',
      'Un lead no se atiende solo con abrir la tabla: hay que tocar WhatsApp, Llamar o "Ya lo contacté".',
    ],
    claves: ['lead', 'leads', 'campana', 'campania', 'anuncio', 'semaforo', 'rojo', 'amarillo', 'verde', 'urgente', 'atender', 'atiendo', 'ya lo contacte', 'mandar al crm', 'a propietarios', 'facebook'],
  },
  {
    id: 'alarma-leads',
    titulo: 'La alarma de leads sin atender y cómo apagarla',
    para: PROSPECCION,
    pantalla: 'Mi día (panel de la alarma) y Avisos',
    pasos: [
      'La alarma suena cuando tienes leads de campaña de los últimos 7 días que nadie ha contactado. Solo entre 8 am y 9 pm, y se va espaciando si sigue sin atenderse.',
      'Para apagarla, atiende al lead: botón "WhatsApp", "Llamar" o "Ya lo contacté" (en Leads de campaña, la ficha, el CRM o Mi día).',
      'Si ahorita no puedes, en Mi día el panel de la alarma tiene "Posponer" con 1 hora, 4 horas o Mañana.',
    ],
    despues: 'En Avisos el aviso de "leads sin atender" se actualiza solo con los que te faltan y desaparece cuando ya no queda ninguno. Si lo sigues viendo, desliza hacia abajo para refrescar.',
    errores: [
      'Posponer solo la calla un rato: el lead sigue contando como sin atender hasta que lo contactas.',
    ],
    claves: ['alarma', 'alarmas', 'suena', 'sonido', 'apagar', 'callar', 'silenciar', 'posponer', 'pendientes', 'sin atender', 'avisos', 'notificacion', 'notificaciones', 'molesta', 'no se borra', 'no se quita'],
  },
  {
    id: 'misiones-racha',
    titulo: 'Misiones, racha, XP y Valera Coins',
    para: PROSPECCION,
    pantalla: 'Misiones',
    pasos: [
      'En la pestaña Misiones están las "⚡ Misiones Diarias" (se reinician cada día a medianoche) y las "🏆 Misiones Base" (progreso permanente, nunca se reinician).',
      'Cada misión cumplida te da XP y Valera Coins. Las monedas se gastan en la Tienda.',
      'La racha sube cuando cumples tu meta diaria: completar 1, 2 o 3 misiones diarias según la meta que elijas en "🎯 Mi meta diaria" (Tranquilo, Constante o Intenso). Abrir la app ya no basta.',
      'Los protectores 🛡️ salvan tu racha si faltas un día: se usan solos. Ganas 1 cada 5 niveles y también se compran con monedas.',
    ],
    despues: 'Si se te rompió la racha, durante unos días aparece "Reparar racha" pagando con monedas.',
    errores: [
      'Si una misión no avanza, toca "Sincronizar" en Misiones.',
      'El precio del protector sube con cada compra de la semana y se reinicia el lunes.',
    ],
    claves: ['mision', 'misiones', 'racha', 'xp', 'monedas', 'coins', 'valera coins', 'protector', 'meta diaria', 'reparar racha', 'puntos', 'se me rompio', 'sincronizar'],
  },
  {
    id: 'mi-dia',
    titulo: 'Mi día: tu lista de pendientes y tu bitácora',
    para: PROSPECCION,
    pantalla: 'Propiedades → ☀️ Mi día',
    pasos: [
      'Desde Propiedades toca "☀️ Mi día" (o búscalo con la lupa de arriba).',
      'Es una sola lista ordenada por urgencia: primero los leads nuevos sin tocar, luego citas y recordatorios de hoy, seguimientos vencidos, seguimientos de hoy y al final clientes sin contacto desde hace tiempo (😴).',
      'Ve de arriba hacia abajo. Cada fila tiene "Llamar" y "WhatsApp" para contactarlo sin salir de ahí. "WhatsApp" abre el chat con un mensaje ya escrito según el motivo (lead nuevo, seguimiento o cliente sin contacto), con su nombre y su zona; revísalo o cámbialo antes de mandarlo.',
      'Cuando termines con alguien toca "Listo": se registra el seguimiento y te pide la fecha del próximo contacto. La fila sale de la lista.',
      'Arriba tienes dos pestañas: "Pendientes" (esta lista) y "📓 Bitácora": todo lo que hiciste en el día, por hora y dividido en Mañana, Tarde y Noche (publicaciones, WhatsApps, llamadas, seguimientos, clientes nuevos, cambios de etapa y citas). Se llena sola; lo que marcas "Listo" pasa ahí.',
      'En la Bitácora puedes escribir una nota de tu día y tocar "Anotar". En el encabezado está la semana: toca un día (los que tienen puntito tuvieron actividad) para ver lo que hiciste ese día, y debajo los números del día: contactos, seguimientos, clientes, publicaciones y citas.',
      'Valeria también usa tu bitácora: "anota en mi bitácora que…", "¿qué hice hoy?" o "¿por dónde empiezo hoy?". En la Bitácora están los botones "✨ Resumen de mi día" y, si tu día va vacío, "✨ Pídele a Valeria por dónde empezar hoy".',
    ],
    despues: 'Si vacías la lista sale "¡Terminaste tu lista de hoy! 🎉". Arriba también ves tus misiones pendientes y, si hay leads sin atender, el panel de la alarma con "Posponer".',
    errores: [
      'Si un cliente nunca te aparece es porque no tiene próximo contacto: ponle fecha al darle "Listo" o al registrar su seguimiento.',
      '"Listo" cuenta para tus misiones; contactarlo por fuera sin tocar "Listo" no.',
    ],
    claves: ['mi dia', 'pendientes', 'lista', 'que hago hoy', 'por donde empiezo', 'cola', 'listo', 'urgente', 'dormido', 'sin contacto', 'organizar', 'orden', 'bitacora', 'que hice hoy', 'que hice ayer', 'historial del dia', 'nota del dia', 'resumen del dia'],
  },
  {
    id: 'reactivar-cliente',
    titulo: 'Oportunidad para reactivar a un cliente',
    para: PROSPECCION,
    pantalla: 'Aviso que sale solo al abrir la app, y Avisos → Requiere acción',
    pasos: [
      'Cuando entra una propiedad que le queda (zona y presupuesto) a un cliente tuyo que lleva 3 semanas sin contacto o está en "No contesta", te sale el aviso "🔥 Oportunidad para reactivar a…" con la propiedad.',
      'Toca "Escribirle a…": se abre tu WhatsApp con un mensaje ya escrito, con la propiedad y su liga. Revísalo y mándalo.',
      'Si quieres verla primero, toca la propiedad. Si ahorita no puedes, usa "Más tarde" o "No molestar hoy"; el aviso también queda en Avisos, en "Requiere acción".',
      'Escribirle desde el aviso cuenta como contacto, igual que el botón de WhatsApp de su ficha.',
    ],
    despues: 'Si te contesta, muévelo de etapa y ponle próximo contacto para que no se vuelva a enfriar. Te llegan máximo 3 de estos avisos al día, y del mismo cliente uno cada 2 semanas.',
    errores: [
      'Si nunca te salen, revisa que tus clientes tengan presupuesto y zona: sin eso no se puede saber qué propiedad les queda.',
      'Si el cliente ya tiene un próximo contacto programado, no se considera dormido y no sale este aviso.',
    ],
    claves: ['reactivar', 'reactivacion', 'cliente dormido', 'dormido', 'no contesta', 'oportunidad', 'le queda', 'propiedad nueva', 'volver a escribir', 'cliente frio', 'retomar'],
  },
  {
    id: 'interes-sugerido',
    titulo: 'Nivel de interés sugerido en tus clientes',
    para: PROSPECCION,
    pantalla: 'Clientes (CRM) → tarjeta del cliente',
    pasos: [
      'Si a un cliente no le has puesto nivel de interés, la app te sugiere uno cuando parece "Alto" o "Medio": sale con borde punteado y la palabra "sugerido" (por ejemplo "🔥 Alto? · sugerido").',
      'Debajo sale el porqué, por ejemplo "💡 Por qué: paga de contado · contacto esta semana". Lo calcula con su etapa, su forma de pago, si ya dijo cuándo se muda y hace cuánto fue tu último WhatsApp o llamada desde la app.',
      'Tócalo para confirmarlo o elegir otro. El que tú pongas siempre manda: la sugerencia solo sale mientras no le hayas puesto uno.',
    ],
    despues: 'Úsalo para decidir a quién atender primero: los "Alto" son los que más cerca están de una cita o un cierre.',
    claves: ['interes', 'nivel de interes', 'sugerido', 'alto', 'medio', 'bajo', 'caliente', 'frio', 'tibio', 'calificacion', 'prioridad'],
  },
  {
    id: 'avisos-chatbot',
    titulo: 'Cuando el chatbot de WhatsApp te pasa un cliente',
    para: PROSPECCION,
    pantalla: 'Ventana que sale sola en cualquier pantalla',
    pasos: [
      'Si un cliente le pide al chatbot de WhatsApp una visita, una llamada o hablar con una persona, te sale sola una ventana con sonido, estés en la pantalla que estés. También te llega una notificación al celular.',
      'La ventana trae su ficha: qué pidió y cuándo, un resumen de la plática, qué busca (compra o renta, tipo, zonas, presupuesto, forma de pago, recámaras, para cuándo), las propiedades que le interesan y las que le mostró el chatbot (toca un código VR para ver la ficha) y los datos que faltan. Lo que el cliente no dijo aparece como "No lo dijo".',
      'Toca "Llamar" o "WhatsApp" para contactarlo. El WhatsApp ya lleva un saludo escrito con lo que busca. Con cualquiera de los dos el aviso queda como atendido.',
      '"Ver conversación" abre la plática que tuvo con el chatbot.',
      'Si no puedes en ese momento, toca "Cerrar (queda pendiente)": abajo a la izquierda te queda un botón rojo con cuántos clientes te esperan. Tócalo para volver a abrirlos.',
      'Si te llegan varios, salen todos en la misma ventana, con una pestaña por cliente.',
      'Clientes de Facebook Messenger e Instagram: el bot le pide al cliente su WhatsApp. Si se lo da, te sale la ventana (azul en Messenger, rosa en Instagram) con su número y los botones Llamar y WhatsApp: escríbele tú, con el saludo ya escrito, y se abre el formulario para registrarlo. Si no lo da, el bot le manda tu WhatsApp y la ventana trae un código, por ejemplo M-7KQ2, su último mensaje y la plática con el bot. Cuando te llegue a tu WhatsApp un mensaje con ese código, es ese cliente: toca "Ya me escribió" y se abre el formulario para registrarlo con lo que ya dijo. "Todavía no" lo deja pendiente. El botón flotante del chatbot se puede esconder con su ✕: vuelve cuando llega un cliente nuevo, y los avisos siguen en Avisos.',
    ],
    despues: 'No es una cita confirmada: el cliente solo dijo qué día y hora le gustaría. Confírmala tú al hablar con él.',
    errores: [
      'Si no llamaste ni escribiste desde la ventana, el aviso sigue pendiente aunque lo hayas contactado por fuera: ábrelo y toca "Llamar" o "WhatsApp".',
    ],
    claves: ['chatbot', 'bot', 'messenger', 'facebook', 'instagram', 'codigo', 'ya me escribio', 'aviso del chatbot', 'cliente del chatbot', 'quiere una visita', 'quiere que le llame', 'hablar con una persona', 'ventana', 'boton rojo', 'te espera'],
  },
  {
    id: 'avisos',
    titulo: 'Avisos: qué significa cada sección y cómo limpiarlos',
    para: PROSPECCION,
    pantalla: 'Avisos',
    pasos: [
      'En la pestaña Avisos los avisos vienen en tres secciones: "🔥 Requiere acción" (algo que tienes que hacer), "💡 Oportunidades" (propiedades que les quedan a tus clientes, cambios de precio) y "📰 Novedades" (información).',
      'Arriba puedes filtrar por tipo: Leads, Citas, Seguimientos, Mis clientes, Propiedades u Otros. El numerito rojo dice cuántos tienes sin leer de cada uno; "Todos" los vuelve a mostrar.',
      'Toca un aviso para ir directo a resolverlo (por ejemplo "Atender ahora", "Ver qué le gustó", "Ver propiedad").',
      '"Marcar leídas" marca las oportunidades y novedades. Con "🗑 Borrar leídas" limpias las que ya viste.',
      'En avisos de seguimiento o cita puedes usar "Cambiar fecha" sin entrar a la ficha.',
    ],
    despues: 'El globo rojo del menú solo cuenta lo que requiere acción y las oportunidades; las novedades no.',
    errores: [
      'Los de "Requiere acción" no se quitan con "Marcar leídas": se quitan atendiéndolos (por ejemplo, contactando al lead).',
      'Si atendiste algo y sigue ahí, desliza hacia abajo para refrescar.',
    ],
    claves: ['aviso', 'avisos', 'filtrar avisos', 'tipo de aviso', 'notificacion', 'notificaciones', 'globo rojo', 'contador', 'marcar leidas', 'borrar leidas', 'requiere accion', 'oportunidades', 'novedades', 'campanita', 'limpiar', 'no se borra', 'no se quita'],
  },
  {
    id: 'ascenso',
    titulo: 'Cómo subir de nivel: de nuevo a Prospectador y a Prospectador Plus',
    para: PROSPECCION,
    pantalla: 'Automático (no hay que pedirlo)',
    pasos: [
      'El ascenso es automático: nuevo → Prospectador → Prospectador Plus.',
      'La regla, en los últimos 30 días: trabajar 12 días distintos Y tener al menos 3 clientes registrados o 2 citas.',
      'Cuenta como día trabajado cualquier día en que publicaste, registraste un seguimiento, registraste un cliente o coordinaste una cita.',
      'Cada mañana la app revisa quién cumplió; si subiste, te sale el aviso de "¡Ascendiste!" al abrir la app.',
    ],
    despues: 'Entre un ascenso y el siguiente hay que esperar 30 días, así que no se pueden subir dos niveles seguidos.',
    errores: [
      'Publicar mucho no basta: también necesitas clientes o citas.',
      'Son días distintos, no total: trabajar mucho un solo día cuenta como uno.',
      'Asesor, supervisor o gerente no se ganan por actividad: son puestos que asigna dirección.',
    ],
    claves: ['ascenso', 'ascender', 'ascendi', 'subir de nivel', 'subir de rol', 'nivel', 'rol', 'prospectador plus', 'plus', 'promocion', 'cuando subo', 'ascendiste', 'subo de nivel', 'subir de nivel'],
  },
  {
    id: 'buscar-propiedades',
    titulo: 'Cómo encontrar propiedades en el catálogo',
    para: PROSPECCION,
    pantalla: 'Propiedades',
    pasos: [
      'En Propiedades usa el buscador ("Buscar o precio"): escribe colonia, código (VR-…) o un precio, por ejemplo "2,5" para 2.5 millones.',
      'O dilo: toca el micrófono 🎤 del buscador, di por ejemplo "casa en Zibatá, 3 recámaras, hasta 3 millones" y tócalo otra vez. Se ponen solos la zona, el tipo, las recámaras y el precio. Luego puedes seguir: "con presupuesto máximo de 2 millones" o "mejor en Juriquilla" se suma a lo que ya buscabas; para borrar todo di "nueva búsqueda".',
      'También puedes pedir baños, estacionamientos y metros ("con 2 baños y 2 cajones", "de más de 150 metros"), ordenar ("las más baratas primero"), ver "solo las nuevas", "las exclusivas" o "las que no he publicado", y quitar algo ("quita el precio", "quita Zakia"). Baños, estacionamientos y metros también están en Filtros.',
      'Si no hay nada, la app te dice qué cambiar y cuántas opciones saldrían (por ejemplo "Subir a $2.3M" o "Buscar en El Refugio, a 2 km"): toca una y se aplica.',
      'Si buscas una zona, salen las que están ahí. Las que solo la mencionan en su descripción ("cerca de…") quedan aparte: toca "Ver también" debajo del buscador. Si en el celular el micrófono abre el teclado en vez de grabar, actualiza la app en la tienda; mientras, usa el micrófono del teclado y toca "✨ Buscar".',
      'Usa los filtros rápidos: Venta, Renta, Nuevas, Destacadas, Exclusivas, Sin publicar, y 📍 Querétaro u ✈️ Otros estados.',
      'Toca una tarjeta para ver la ficha completa: fotos, descripción, ubicación ("🗺️ Abrir en Maps") y si ya la publicaste.',
    ],
    despues: 'También le puedes pedir a Valeria "busca casas de 3 recámaras en venta hasta 4 millones" y te las lista.',
    errores: [
      'Si una casa dice "EN PAUSA" está saturada: no se puede publicar por ahora, pero sí mandársela a un cliente.',
    ],
    claves: ['buscar propiedad', 'buscar casa', 'microfono', 'por voz', 'con la voz', 'dictar', 'audio', 'catalogo', 'filtro', 'filtros', 'buscador', 'encontrar', 'destacadas', 'exclusivas', 'nuevas', 'codigo', 'precio', 'zona', 'colonia', 'en pausa'],
  },
  {
    id: 'enviar-propiedad-cliente',
    titulo: 'Cómo mandarle una propiedad a un cliente',
    para: PROSPECCION,
    pantalla: 'Propiedades → ficha de la propiedad',
    pasos: [
      'Abre la ficha de la propiedad y toca "📲 Enviar a mi cliente".',
      'Elige al cliente de tu CRM: se abre su WhatsApp con el título, el precio y el link de la ficha listos para enviar.',
      'Si el cliente habla inglés, antes cambia "🌐 Idioma de la ficha" a "🇬🇧 English" y la ficha se manda traducida.',
      'Para compartir solo el link toca 🔗 junto a las fotos. Para el video usa "↗ Compartir".',
    ],
    despues: 'La ficha también te sugiere clientes tuyos que encajan con su zona y presupuesto; tocas uno y se le manda por WhatsApp.',
    errores: [
      'Si quieres mandarle varias casas juntas, mejor usa una colección (un solo link).',
      'El cliente tiene que tener teléfono en tu CRM para que se abra su WhatsApp.',
    ],
    claves: ['mandar propiedad', 'enviar propiedad', 'enviar a mi cliente', 'compartir', 'comparto', 'mandarle', 'mando', 'enviar', 'envio', 'a mi cliente', 'ingles', 'english', 'idioma', 'traducir', 'pasarle'],
  },
  {
    id: 'registrar-constructora',
    titulo: 'Cómo registrar un cliente con una constructora',
    para: PROSPECCION,
    pantalla: 'Propiedades → ficha de una propiedad de constructora',
    pasos: [
      'Abre la ficha de la propiedad. Si es de constructora, aparece el botón "🏗 Registrar con constructora".',
      'Llena nombre, teléfono y correo del cliente (los tres son obligatorios).',
      'Toca "Registrar y abrir WhatsApp": se abre el WhatsApp del contacto de la constructora con el registro listo para enviar.',
    ],
    despues: 'El cliente queda guardado en tu CRM con una nota de con qué constructora y qué propiedad se registró.',
    errores: [
      'Regístralo antes de que el cliente vaya o contacte por su cuenta a la constructora.',
      'Si la constructora no tiene contacto cargado, la app te avisa: pásale el registro a tu supervisor.',
    ],
    claves: ['constructora', 'constructoras', 'desarrollo', 'preventa', 'registrar con constructora', 'con la constructora', 'registro constructora', 'fraccionamiento nuevo'],
  },
  {
    id: 'chatbot',
    titulo: 'El chatbot de WhatsApp: mandar un cliente y ver sus chats',
    para: PROSPECCION,
    pantalla: 'Clientes → ficha del cliente → Chatbot; Clientes → 💬 Chats',
    pasos: [
      'En la ficha del cliente (o en el CRM) toca "Chatbot" / "Enviar al chatbot".',
      'Revisa o corrige el teléfono y el presupuesto y confirma con "Enviar al chatbot".',
      'Las conversaciones de WhatsApp las ves en Clientes → "💬 Chats". Cuando ya lo atendiste toca "Marcar como atendido".',
    ],
    despues: 'Cuando ya se mandó, el botón cambia a "Ya enviado" / "Ya en el chatbot".',
    errores: [
      'Solo se pueden mandar clientes de VENTA con presupuesto mayor a $1,800,000.',
      'Si el teléfono está mal capturado, el mensaje no llega: corrígelo antes de enviar.',
    ],
    claves: ['chatbot', 'bot', 'chats', 'chat', 'conversacion', 'conversaciones', 'enviar al chatbot', 'al chatbot', 'calificar', 'marcar como atendido'],
  },
  {
    id: 'lotes',
    titulo: 'Mis lotes: clientes viejos para volver a contactar',
    para: PROSPECCION,
    pantalla: 'Clientes → 📦 Lotes',
    pasos: [
      'Cuando te asignan un lote aparece "📦 Lotes" en Clientes. Son clientes viejos agrupados para que los vuelvas a contactar.',
      'Toca "Copiar para WhatsApp" y pega la lista donde la vayas a trabajar.',
      'Contacta a todos. Al terminar toca "Marcar trabajado".',
    ],
    despues: 'El lote queda como "✓ Trabajado".',
    errores: [
      'Si no ves el botón de Lotes es porque no tienes ninguno asignado.',
    ],
    claves: ['lote', 'lotes', 'clientes viejos', 'recontactar', 'volver a contactar', 'marcar trabajado', 'base vieja'],
  },
  {
    id: 'universidad',
    titulo: 'Valera University: cursos, tareas y certificados',
    para: PROSPECCION,
    pantalla: 'Universidad',
    pasos: [
      'En la pestaña Universidad elige un curso de "Cursos disponibles" y toca "▶ Comenzar" (o "▶ Continuar" si ya ibas).',
      'En cada lección ve el video completo: hasta que termina se habilita "✓ Marcar como completada · +10 pts".',
      'Algunas lecciones piden una tarea: escribe tu respuesta o sube un archivo y toca "📤 Entregar tarea". Queda "Pendiente de revisión" hasta que la califican.',
      'Al terminar el curso toca "📄 Generar certificado" y descárgalo con "⬇ Descargar PDF".',
    ],
    despues: 'Completar cursos te da puntos, XP y Valera Coins.',
    errores: [
      'Si la tarea sale "📝 Necesita mejorar", corrígela y toca "🔄 Volver a entregar".',
      'Repasar una lección ya completada no vuelve a dar puntos.',
    ],
    claves: ['universidad', 'university', 'curso', 'cursos', 'leccion', 'lecciones', 'capacitacion', 'video', 'tarea', 'certificado', 'entregar'],
  },
  {
    id: 'tienda',
    titulo: 'La Tienda: en qué gastar tus Valera Coins',
    para: PROSPECCION,
    pantalla: 'Misiones → Tienda',
    pasos: [
      'Entra a la Tienda desde Misiones.',
      'En "🛒 Artículos" eliges un premio y lo pides con "Canjear". Ahí también hay avatares y colores para tu perfil.',
      'En "📦 Mis Cofres" abres tus cofres; a veces tienes uno gratis ("Pulsa para abrir tu cofre gratis").',
      'En "🏆 Recompensas por nivel" ves lo que ganas al subir de nivel.',
    ],
    despues: 'Los premios físicos quedan "Pendiente" hasta que el equipo de Valera los entrega; luego pasan a "Entregado".',
    errores: [
      'Las monedas se ganan con misiones, cursos y acciones del día; si no te alcanza sale "Sin saldo".',
    ],
    claves: ['tienda', 'canjear', 'canje', 'premio', 'premios', 'cofre', 'cofres', 'avatar', 'colores', 'monedas', 'coins', 'gastar monedas', 'recompensa', 'recompensas'],
  },
  {
    id: 'reels',
    titulo: 'Reels: ver, descargar y compartir videos con tus clientes',
    para: PROSPECCION,
    pantalla: 'Universidad → Reels',
    pasos: [
      'En la pestaña Universidad toca "Reels". Son videos cortos del equipo: desliza para pasar al siguiente.',
      'Si el reel se puede descargar, toca el botón de descarga para guardarlo y publicarlo.',
      'Para mandárselo a un cliente toca "Compartir" y elige "Con mis datos de contacto" (abajo del video sale tu nombre, tu foto y un botón para que te escriba por WhatsApp) o "Sin contacto" (solo el video con la marca de Valera).',
      'Se abre WhatsApp con el enlace listo. El cliente lo ve sin necesidad de cuenta.',
    ],
    errores: [
      'Si un reel no tiene "Compartir" es de capacitación interna: no es para clientes.',
    ],
    claves: ['reel', 'reels', 'video corto', 'videos cortos', 'descargar video', 'compartir video', 'mandar video'],
  },
  {
    id: 'valera-ia',
    titulo: 'Cómo usar Valeria',
    para: PROSPECCION,
    pantalla: 'Botón flotante de Valeria',
    pasos: [
      'Toca el botón flotante de Valeria (lo puedes arrastrar a donde no te estorbe).',
      'Los botones de abajo ("¿A quién contacto hoy?", "Mis citas", "Mis números de hoy", "Mi XP y racha"…) contestan al instante y no tienen límite.',
      'También puedes escribir con tus palabras: buscar propiedades, preguntar por uno de tus clientes, pedir un guion para WhatsApp o preguntar cómo se usa algo de la app.',
      'Con tu bitácora de Mi día: dile "anota en mi bitácora que…" y lo guarda; "¿qué hice hoy?" o "resumen de ayer" y te resume ese día; "¿por dónde empiezo hoy?" y te da tus 3 pendientes más urgentes con botón para escribirles. Esto no gasta tus preguntas de IA.',
      'Con el botón 📰 de arriba ves las novedades de la app (lo que cambió en cada actualización). Si tiene punto rojo, hay algo que no has visto.',
    ],
    despues: 'Las preguntas que necesitan IA tienen un tope de 10 al día; se renuevan cada mañana. Las de "cómo se usa la app" se siguen contestando aunque ya no te queden.',
    errores: [
      'Valeria solo ve TU información (tus clientes, tus citas, tus números) y el catálogo. No puede darte datos de compañeros ni de propietarios.',
    ],
    claves: ['valera ia', 'ia', 'inteligencia artificial', 'asistente', 'chat ia', 'preguntas', 'limite de preguntas', 'tope de preguntas', 'boton de novedades', 'anota en mi bitacora', 'que hice hoy', 'por donde empiezo'],
  },
]

// ── Búsqueda local (sin IA) ─────────────────────────────────────────────────

const sinAcento = (x: string) => x.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

const VACIAS = new Set(['el', 'la', 'los', 'las', 'un', 'una', 'de', 'del', 'al', 'que', 'en', 'por', 'para', 'con', 'me', 'mi', 'mis', 'se', 'le', 'lo', 'es', 'como', 'cual', 'puedo', 'hago', 'debo', 'hay', 'su', 'sus', 'tu', 'tus', 'te', 'yo', 'hola', 'oye', 'favor', 'porfa', 'app', 'aplicacion', 'valera', 'donde', 'cuando', 'porque', 'por que', 'no', 'si'])

// Raíz corta para que "agendo", "agendar" y "agendé", o "cita" y "citas", coincidan.
const raiz = (w: string) => w.replace(/s$/, '').slice(0, 5)

function palabras(t: string): string[] {
  return sinAcento(t).replace(/[^a-z0-9ñ ]/g, ' ').split(/\s+/).filter(w => w.length > 2 && !VACIAS.has(w))
}

/** ¿La pregunta es de "cómo se usa la app"? */
export function esPreguntaDeUso(pregunta: string): boolean {
  const t = ' ' + sinAcento(pregunta).replace(/[¿?¡!.,]/g, ' ') + ' '
  return /\b(como|donde|para que|que es|que significa|que hago|no me deja|no puedo|no aparece|no se (me )?(borra|quita)n?|por que|porque|se puede|que son|me (sale|aparece|dice)|sale|dice que|sigue|explica|tutorial|ayuda|funciona|pasos|paso a paso)\b/.test(t)
}

export function articulosPara(rol: string): Articulo[] {
  return rol === 'admin' ? ARTICULOS : ARTICULOS.filter(a => a.para.includes(rol))
}

/** Los artículos que más tienen que ver con la pregunta, mejor primero. */
export function buscarArticulos(pregunta: string, rol: string, max = 3): { articulo: Articulo; puntos: number }[] {
  const q = sinAcento(pregunta)
  const ws = [...new Set(palabras(pregunta))]
  const res: { articulo: Articulo; puntos: number }[] = []
  for (const a of articulosPara(rol)) {
    let puntos = 0
    const titulo = new Set(palabras(a.titulo).map(raiz))
    const claves1 = new Set(a.claves.filter(c => !c.includes(' ')).map(raiz))
    for (const w of ws) {
      const r = raiz(w)
      if (claves1.has(r)) puntos += 2
      else if (titulo.has(r)) puntos += 1
    }
    // Frases ("ya lo contacte", "grupo de citas") cuentan más.
    for (const c of a.claves) if (c.includes(' ') && q.includes(c)) puntos += 3
    if (puntos > 0) res.push({ articulo: a, puntos })
  }
  res.sort((x, y) => y.puntos - x.puntos)
  // Solo los que se acercan al mejor: si uno es claro, no se mandan de relleno.
  const mejor = res[0]?.puntos ?? 0
  return res.filter(r => r.puntos >= Math.max(2, mejor / 2)).slice(0, max)
}

/** El artículo en texto, para el modelo o para contestarlo tal cual. */
export function articuloATexto(a: Articulo): string {
  return [
    `### ${a.titulo}`,
    `Pantalla: ${a.pantalla}`,
    'Pasos:',
    ...a.pasos.map((p, i) => `${i + 1}. ${p}`),
    a.despues ? `Qué pasa después: ${a.despues}` : '',
    a.errores?.length ? 'Ojo:\n' + a.errores.map(e => `- ${e}`).join('\n') : '',
  ].filter(Boolean).join('\n')
}

/** Versión para el chat cuando no hay IA (tope del día o IA caída). */
export function articuloAChat(a: Articulo): string {
  return [
    `**${a.titulo}**`,
    `📍 ${a.pantalla}`,
    '',
    ...a.pasos.map((p, i) => `${i + 1}. ${p}`),
    a.despues ? `\n${a.despues}` : '',
    a.errores?.length ? '\n**Ojo:**\n' + a.errores.map(e => `- ${e}`).join('\n') : '',
  ].filter(x => x !== '').join('\n')
}

/** Huella corta del texto del artículo: si se edita, sus respuestas guardadas ya no se reutilizan. */
export function huellaArticulo(a: Articulo): string {
  const s = JSON.stringify(a)
  let h = 5381
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0
  return h.toString(36)
}

/** Lista de temas para el botón "¿Cómo se usa?". */
export function indiceGuia(rol: string): string {
  const lista = articulosPara(rol)
  if (!lista.length) return 'Todavía no hay guías para tu rol.'
  return '**Te puedo explicar cómo:** 📘\n' + lista.map(a => `- ${a.titulo}`).join('\n') +
    '\n\nPregúntame con tus palabras, por ejemplo: "¿cómo coordino una cita?"'
}

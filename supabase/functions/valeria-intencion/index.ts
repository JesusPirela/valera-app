// Valeria: ¿qué quiso decir? Clasificador BARATO para lo que las reglas de la
// app (lib/valeria-acciones.ts) no entendieron.
//
// No contesta nada: solo dice qué acción es y saca los datos, en JSON. Lo
// hace el modelo más chico y rápido que haya (~200 tokens por llamada), y
// después la app ejecuta la acción con su propio código. Solo las preguntas
// de verdad siguen a la IA completa (valera-ai / valera-ai-equipo).
//
// Entrada: { texto, pregunta? }  — `pregunta` es lo que Valeria estaba
// preguntando (si hay un registro o una cita a medias), para saber si el texto
// es la respuesta escrita de otra forma.
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { quienLlama, noAutorizado } from '../_shared/auth.ts'
import { proveedores, llamarProveedor } from '../_shared/ia.ts'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const ACCIONES = ['agendar', 'registrar', 'registrar_y_cita', 'coleccion', 'seguimiento', 'borrar', 'fotos', 'pdf', 'pdf_en', 'estado', 'nota', 'recordatorio', 'reagendar', 'respuesta', 'pregunta'] as const

function prompt(pregunta: string | null): string {
  return `Clasificas mensajes del chat de una app inmobiliaria (México). NO respondes al usuario: devuelves SOLO un JSON.
Acciones:
- agendar: agendar/sacar/poner una cita o visita a un cliente
- registrar: dar de alta / registrar un cliente
- registrar_y_cita: registrar un cliente Y agendarle cita
- coleccion: hacer una colección de propiedades para un cliente
- seguimiento: mandarle mensaje / WhatsApp / dar seguimiento a un cliente
- borrar: borrar o eliminar un cliente
- fotos: fotos de una propiedad · pdf: ficha o PDF de una propiedad · pdf_en: el PDF en inglés
- estado: cambiar la etapa de un cliente (valor = la etapa: por perfilar, primer contacto, no contesta, buscando opciones, cita por agendar, cita a futuro, seguimiento de cierre, apartó, descartado)
- nota: anotar algo en un cliente (valor = el texto de la nota)
- recordatorio: que la app le recuerde algo (valor = qué recordar, cuando = cuándo)
- reagendar: mover/cambiar la fecha de una cita que ya existe (cuando = nueva fecha y hora)
${pregunta ? `- respuesta (PRIORIDAD: si el mensaje sirve como contestación, es respuesta aunque hable de la cita): el mensaje CONTESTA esta pregunta que hizo la app: "${pregunta}". Pon en "valor" la respuesta limpia y normalizada (p. ej. "2pm" → "2:00 pm", "el lunes que viene" → "lunes", "compra" → "venta").\n` : ''}- pregunta: cualquier otra cosa (dudas, consejos, datos, saludos)
Formato exacto: {"accion":"...","cliente":null,"telefono":null,"codigo":null,"cuando":null,"valor":null}
cliente = nombre del cliente si lo dice · telefono = solo dígitos · codigo = "VR-1234" si menciona una propiedad (o el número solo) · cuando = día y hora de la cita tal como lo dijo.`
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  const quien = await quienLlama(req)
  // El gateway ya verificó la firma del JWT (verify_jwt): un token de rol
  // service_role es el servidor (pruebas / otras funciones).
  const rolToken = (() => { try { return JSON.parse(atob((req.headers.get('Authorization') ?? '').split('.')[1] ?? '')).role } catch { return null } })()
  if (!quien?.id && !quien?.servidor && rolToken !== 'service_role') return noAutorizado(cors)

  let texto = '', pregunta: string | null = null
  try {
    const b = await req.json()
    texto = String(b?.texto ?? '').slice(0, 600)
    pregunta = b?.pregunta ? String(b.pregunta).slice(0, 200) : null
  } catch { /* cuerpo vacío */ }
  if (!texto.trim()) return Response.json({ accion: 'pregunta' }, { headers: cors })

  // Primero los modelos chicos y rápidos: para clasificar no hace falta más.
  const orden = [/gpt-oss-20b/, /flash-lite/, /llama-3\.3-70b/, /gpt-oss-120b/]
  const fila = proveedores().filter(p => !p.vision || p.modelo.includes('flash-lite'))
    .sort((a, b) => {
      const i = (m: string) => { const k = orden.findIndex(r => r.test(m)); return k < 0 ? 99 : k }
      return i(a.modelo) - i(b.modelo)
    })

  for (const p of fila.slice(0, 3)) {
    const r = await llamarProveedor(p, [
      { role: 'system', content: prompt(pregunta) },
      { role: 'user', content: texto },
    ], { maxTokens: 220, timeoutMs: 7000 })
    if (!r.ok) { console.error('[valeria-intencion]', p.modelo, r.err); continue }
    const crudo = String(r.msg?.content ?? '')
    const m = crudo.match(/\{[\s\S]*\}/)
    if (!m) continue
    try {
      const j = JSON.parse(m[0])
      const accion = (ACCIONES as readonly string[]).includes(j.accion) ? j.accion : 'pregunta'
      const limpio = (v: unknown) => (typeof v === 'string' && v.trim() && v.trim().toLowerCase() !== 'null' ? v.trim().slice(0, 120) : null)
      return Response.json({
        accion,
        cliente: limpio(j.cliente),
        telefono: limpio(j.telefono)?.replace(/\D/g, '') || null,
        codigo: limpio(j.codigo),
        cuando: limpio(j.cuando),
        valor: limpio(j.valor),
        modelo: p.modelo,
      }, { headers: cors })
    } catch { continue }
  }
  // Sin IA disponible: que siga el camino normal.
  return Response.json({ accion: 'pregunta' }, { headers: cors })
})

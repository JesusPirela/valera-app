# Valera App: qué mejorar, medido contra la app y contra los mejores

> **Para quién:** para Claude (y cualquier sesión que trabaje en este repo).
> Es mi lista de trabajo y mi referencia de criterio, no un documento de venta.
> **Hecho:** 9/dic/2026. Números sacados de la base real ese día.
> **Cómo usarlo:** antes de proponer o construir una feature grande, leer la
> sección del área. Al terminar algo de aquí, marcarlo con fecha y el dato
> de antes/después. Si un número cambió, actualizarlo: un dato viejo es peor
> que no tener dato.

---

## Estado al 9/dic/2026 (noche)

| # | Qué | Estado |
|---|---|---|
| 1 | iOS / EAS | ✅ `eas.json` fijo en Xcode 26.2 (`latest` ya era Xcode 27). Falta: subir a SDK 54+ |
| 3 | Mi día + próximo contacto | ✅ Cola por urgencia + "¿cuándo lo vuelves a contactar?" en Mi día y en el CRM |
| 4 | Revisión de la base en CI | ✅ `scripts/revisar-esquema.mjs` en deploy.yml. ⏳ Falta el secreto `SCHEMA_CHECK_KEY` en GitHub |
| 5 | Alertas de coincidencia | ✅ `alertas-match-clientes` cada 10 min, solo de 8 a 21 h |
| 8 | Calificación de propiedades | ✅ 0-100, solo admin/supervisor, con filtro y orden "Arreglar primero" |
| — | Notificaciones | ✅ Secciones, tarjetas con foto y botones, resumen 2 veces al día, bajadas de precio solo a quien publicó |
| — | Seguridad | ✅ Edge functions cerradas. ⏳ Migración `20261209c_seguridad` sin aplicar (ver memoria project_auditoria_seguridad) |
| — | Vinte | ⏳ `20261126b_clientes_vinte.sql` nunca se aplicó: la tabla Vinte de Citas de venta está rota |
| — | valera-ai | ⚠️ Consulta 10 columnas que no existen (lo encontró la revisión de esquema) |
| 9, 10 | University, cadencias | Pendientes por decisión del usuario |

---

## 0. Cómo se armó y qué tan confiable es

- **Lo interno está medido** con SQL sobre producción (`clientes`, `leads_campania`,
  `propiedades`, `vu_*`, `error_log`). Cada cifra dice de dónde sale.
- **Lo externo (benchmark) viene casi todo de reseñas de vendedores o afiliados.**
  Sirve para saber *qué funciones existen*, no para creerse sus porcentajes.
  Los referentes por área:
  - **CRM inmobiliario:** Follow Up Boss (seguimiento y velocidad de respuesta), Lofty (IA, lead scoring),
    BoldTrail/kvCORE (todo en uno para brokers).
  - **Catálogo:** Idealista, Zillow y Rightmove.
  - **Capacitación:** Mindtickle y Second Nature (role-play con IA).
  - **Gamificación:** Spinify y SalesScreen.
  - **WhatsApp:** Kommo y el caso de Meta con Lomas de Angelópolis (Puebla).
- **El dato de velocidad de respuesta:** el estudio de HBR (2011, "The Short Life of Online
  Sales Leads") habla de la **primera hora** (~7× más probabilidad de calificar). El "5 minutos / 21×"
  es del estudio MIT/InsideSales. No citar uno por el otro.

---

## 1. Urgente: riesgos que pueden tumbar la app

### 1.1 iOS: la próxima build puede salir muerta
- `app.json` **sigue sin `UIApplicationSceneManifest`** (revisado 9/dic), Expo **SDK 53**,
  y `eas.json` usa `"image": "latest"`.
- El día que EAS pase a Xcode 27, la siguiente `eas build` de iOS **truena al abrir**
  (ver memoria `reference_uiscene_ios27`). Los OTA (`eas update`) no corren peligro; las builds nuevas sí.
- **Hacer:** fijar la imagen de EAS a una con Xcode 26 *ya*, y planear subir a SDK 54+
  (trae el scene delegate). Es lo único de esta lista que puede dejar a todo el equipo sin app.

### 1.2 Migraciones en git que no están en la base
- `error_log` de las últimas 2 semanas: `column inmobiliarias_1.comparte_catalogo does not exist` (15),
  `function mi_equipo_aliado not found` (14), `rpc/variante_descripcion 404` (7),
  `permission denied for table inmobiliarias` (12).
- Errores por semana: 7 → 13 → 42 → **135** (semana del 30/nov) → 3. El pico coincide con
  el trabajo de cuentas aliadas. Ya bajó, pero el patrón se repite (ver `reference_deploy_pipeline`).
- **Hacer:** un paso en CI (`humo.yml` ya existe) que compare columnas y RPCs que usa el
  código contra el esquema real, y falle antes del deploy web.

---

## 2. CRM: el problema más grande está en el seguimiento, no en las funciones

### Lo que mide la base (clientes activos, sin compró/descartado/eliminados)
| Dato | Valor |
|---|---|
| Clientes activos | 2,942 |
| **Sin próximo contacto** | **2,239 (76%)** |
| Con próximo contacto vencido | 527 |
| **Sin ninguna interacción en 30 días** | **1,851 (63%)** |
| Sin ninguna interacción nunca | 690 |
| En `por_perfilar` (todos los clientes) | 2,159 de 4,269 (51%) |

La app ya tiene CRM, recordatorios, calendario y misiones de seguimiento. **El agujero
es que nada obliga ni empuja a que cada cliente tenga un siguiente paso.**

### Qué tienen los mejores y nos falta
1. **Listas inteligentes + "lista de llamadas del día"** (Follow Up Boss). No es un filtro que la persona arma:
   la app le dice "hoy toca: 12 nuevos sin contactar, 8 vencidos, 5 citas por confirmar", en
   orden, y avanza al siguiente con un toque.
   → Ya existe `mi-dia.tsx`. **Convertirlo en esa cola**, alimentada por reglas, es lo más rentable.
2. **Siempre hay un siguiente paso.** Al cambiar el estado o registrar una interacción, pedir
   `proximo_contacto` (con atajos de mañana / 3 días / 1 semana). Sin él, el cliente
   desaparece (esos 2,239 lo prueban).
3. **Planes de acción (cadencias):** "lead nuevo de Marketplace → día 0 WhatsApp, día 1 llamada,
   día 3 WhatsApp con 3 sugeridas, día 7 llamada". Se generan como tareas solas.
   Follow Up Boss y Lofty viven de esto.
4. **Lead scoring por comportamiento** (Lofty): subir la prioridad del cliente que abrió su colección,
   vio una ficha 3 veces o respondió. Ya tenemos señales: `colecciones` (contador de visitas),
   `property_views`, `respuesta_cliente`, `wa_count`/`call_count`.
5. **Reciclaje automático con regla clara:** ya existe "donar clientes" (pool a 1 semana sin contacto,
   ver `project_donar_clientes`). Verificar que realmente corre sobre los 1,851 fríos y medir
   cuántos se reactivan.

**Cuidado:** no meter más estados al pipeline. 12 estados ya es mucho y `clientes.estado`
es texto libre sin CHECK (ver `project_ficha_cliente_rework`).

---

## 3. Velocidad de respuesta a leads (speed-to-lead)

- Leads de campaña de los últimos 60 días: 482. Mediana desde que entra el lead hasta
  `primer_contacto_at`: **~12 h**; percentil 90: **~65 h**.
- ⚠️ Solo 71 de 482 tienen `primer_contacto_at`. **El dato está incompleto**: o no se
  registra el contacto, o de verdad no se contacta. Arreglar la medición *antes* de presumir
  la mejora: marcar `primer_contacto_at` al primer toque de WhatsApp o Llamar (ya existen
  `wa_count`/`call_count`).
- El diseño ya está aprobado y pendiente en `project_speed_to_lead`: **A + B** (bienvenida
  automática desde el número de Valera + cronómetro y botón de un toque para el asesor).
- Lo que agregan los mejores: **reasignación automática** si nadie contacta en X minutos
  (Follow Up Boss lo llama *lead ponds*), y respuesta de un agente fuera de horario
  (el caso de Meta en Puebla usa Click-to-WhatsApp + Business Agent).
- Recordar: **una campaña activa sin asesor pierde leads en silencio** (`project_leads_campanias`).
  Necesita una alarma.

---

## 4. Cuánto cierra cada fuente (atribución)

| Fuente (`fuente_lead`) | Clientes | Compró | % |
|---|---|---|---|
| marketplace | 1,945 | 46 | 2.4% |
| campana_fb | 577 | 5 | 0.9% |
| otro | 500 | 2 | 0.4% |
| cofre/tienda (leads premio) | ~87 | 0 | 0% |

- Compras por mes según `created_at` del cliente: jul 15, ago 9, sep 3, oct 9, nov 5.
  Es una aproximación: falta la fecha real de cierre.
- **Falta:** costo por lead y por cierre de cada campaña de Meta (la API ya está conectada en
  `sync-leads-facebook`; el gasto se lee por campaña). Con eso se decide dónde poner el dinero.
- **Ojo:** los leads que se dan como premio en cofres y tienda convierten 0 de 87. O no se
  trabajan, o son de mala calidad. Antes de seguir regalándolos, revisar qué pasa con ellos.
- `fuente_lead='campana_fb'` está inflado; la fuente de verdad es `es_lead_campania`.

---

## 5. Catálogo y página pública

**Estado:** 2,399 propiedades disponibles. Hay ficha pública (`/ficha/<codigo>`), colecciones
por link (`/coleccion/<token>`), traducción al inglés y propiedades sugeridas en la ficha
del cliente. La página de marketing (valerarealestate.com) va aparte.

### Calidad del inventario
| Dato | Valor |
|---|---|
| Sin pin en el mapa | 311 |
| Menos de 5 fotos | 190 |
| Descripción de menos de 80 caracteres | 68 |
| Sin precio | 30 |

- **Hacer:** un "puntaje de calidad" por propiedad (fotos, pin, descripción, precio, m²), visible
  al admin con una cola de "arreglar primero las más publicadas". Zillow y los portales
  premian así a los listados completos.

### Qué tienen Idealista, Zillow y Rightmove y nos falta
1. **Alertas al cliente:** "llegó una propiedad que coincide" y **"bajó de precio"**.
   Ya existen `precio_anterior`/`precio_actualizado_at` y `match-propiedades`. Falta mandarlo
   **al cliente** (WhatsApp desde el número de Valera, o al asesor para que lo reenvíe).
   Es el gancho de retención más usado por los portales.
2. **Búsqueda en mapa con zona dibujada** (Idealista permite varias zonas desde enero 2026) y
   **vista dividida mapa + lista** (Rightmove). La app tiene `mapa.tsx` para el asesor; la colección
   del cliente podría tener mapa.
3. **Comparar propiedades lado a lado** dentro de la colección del cliente.
4. **Búsqueda en lenguaje natural** ("casa 3 rec en Zibatá con jardín, menos de 4.5 M") para el
   asesor. Ya hay `valera-ai`. Es un extra, no el núcleo: los portales europeos lo tienen
   en beta encima de filtros normales.

---

## 6. Publicación y marketing de propiedades

- Ya hay: importar por URL, mejorar descripción, variantes contra rechazos de Marketplace,
  publicar en EasyBroker y Mercado Libre, ficha en PDF, videos de marketing.
- **Lo que existe afuera:** video de listado generado desde las fotos, staging virtual,
  y posts programados a redes.
- **Regla de la casa:** **nada generado con IA se publica sin revisión** (`feedback_texto_generado_sin_revisar`:
  17% de las versiones inventaban amenidades). El staging virtual **debe ir marcado** como tal
  (hay leyes de divulgación, por ejemplo AB 723 de California, y es una cuestión de confianza).
- **Recomendación:** video corto automático desde las fotos reales (sin inventar nada) para
  reels y estados. Staging virtual solo como opción marcada, no por default.

---

## 7. Valera University (capacitación)

| Dato | Valor |
|---|---|
| Cursos | 16 |
| Lecciones | **20** (≈1.25 por curso) |
| Personas con progreso | 65 |
| Certificados emitidos | 464 (≈7 por persona) |

**Lectura:** hay poco contenido y certificar es fácil. Un certificado por cada 1.25 lecciones
no significa nada.

### Qué tienen Mindtickle y Second Nature y nos falta
1. **Role-play con IA:** el asesor practica por voz o texto con un "cliente" que objeta
   ("está muy caro", "lo voy a pensar", "ya tengo asesor") y recibe calificación. Es lo
   que más valor da en ventas. Se puede hacer con el proveedor de IA que ya usa `valera-ai`.
2. **Quizzes con repetición espaciada:** preguntas cortas que regresan días después.
   Encaja con la racha y las misiones diarias (el modelo "Duolingo" ya está).
3. **Rutas de onboarding 30-60-90 días** atadas a los roles: `nuevo` → `prospectador` →
   `prospectador_plus`. El ascenso pide cursos *y* resultados.
4. **Capacitación disparada por métricas:** si el asesor tiene muchos `no_contesta` o pocas citas
   cumplidas, la app le sugiere el curso o el role-play que corresponde. Así se cierra el ciclo
   entre CRM y University.
5. **El certificado pide examen aprobado**, no solo ver las lecciones.

---

## 8. Gamificación: premiar resultados, no volumen

- Hoy la misión diaria más fuerte es **publicar 10 propiedades**. Eso alimentó el problema
  medido de Marketplace: la misma propiedad publicada por **8.3 personas en promedio, máximo 58**
  (`project_marketplace_duplicados`).
- Lo que hacen Spinify y SalesScreen: tableros por **KPIs de resultado** (citas realizadas, contactos
  a tiempo, cierres), competencias por equipo y **tablero en TV** para la oficina.
- **Recomendación:**
  1. Pesar XP por resultado: cita *realizada* > cita agendada > seguimiento con respuesta >
     publicación. Un lead contactado en menos de 15 min da bonus.
  2. Competencias por equipo o bloque (ya existen `bloques`), no solo un ranking individual.
  3. Una pantalla tipo TV (web, pantalla completa) con ranking del mes y citas de hoy.
  4. Para supervisores: "a quién ayudar hoy" (quién tiene más clientes vencidos o leads sin tocar).
- **No hacer:** más cosméticos (patrones, marcos, figuras). Ya hay de sobra; no mueven ventas.

---

## 9. Ingeniería y calidad (lo que frena todo lo demás)

1. **Plantillas de descripción duplicadas en 3 edge functions** sin `_shared`
   (`mejorar-descripcion`, `descripcion-marketing`, `variantes-descripcion-lote`). Cualquier cambio de cierre se tiene
   que hacer tres veces. Crear `supabase/functions/_shared/`.
2. **Pantallas duplicadas por rol** (admin y prospectador son archivos distintos;
   `reference_pantallas_duplicadas`). Cada arreglo hay que hacerlo dos veces, como pasó con importar en
   `nueva-propiedad` y `editar-propiedad`. Extraer la lógica a `lib/` o `components/`.
3. **28 tablas de respaldo** (`respaldo_*`, `_bk_*`, `*_backup_*`, `rescate_*`) en el esquema `public`.
   Moverlas a un esquema `respaldo` para que no salgan en la API ni estorben.
4. **No hay pruebas automáticas** (solo `typecheck` y `humo`). Empezar por las piezas que más se rompen:
   `importar-propiedad` (casos fijos con HTML guardado de cada portal), RPCs de dinero
   (monedas, XP, cofres) y RLS.
5. **Seguridad de cuentas aliadas:** etapa 1 hecha; **etapas 2 a 4 pendientes**
   (`project_cuentas_aliadas`). Terminarlas antes de meter más inmobiliarias.
6. **Secretos en texto:** `valera-app/dashboard_valera.gs` (fuera del repo) tiene el token de Meta
   escrito en el código. Pasarlo a `PropertiesService`.

---

## 10. Prioridad recomendada

| # | Qué | Por qué (dato) | Esfuerzo |
|---|---|---|---|
| 1 | Fijar imagen EAS / plan SDK 54 | La próxima build de iOS puede no abrir | Bajo / medio |
| 2 | Medir bien el primer contacto + speed-to-lead A+B | Mediana de 12 h; 85% sin registro | Medio |
| 3 | "Mi día" como cola de trabajo + próximo contacto obligatorio | 76% sin siguiente paso; 63% fríos | Medio |
| 4 | Check de esquema en CI | Pico de 135 errores por migraciones | Bajo |
| 5 | Alertas al cliente (coincidencia y baja de precio) | Retención; los datos ya existen | Medio |
| 6 | XP por resultado, no por volumen | Duplicados en Marketplace | Bajo / medio |
| 7 | Atribución: costo por lead y por cierre por campaña | FB convierte 0.9% contra 2.4% de Marketplace | Medio |
| 8 | Puntaje de calidad del inventario | 311 sin pin, 190 con <5 fotos | Bajo |
| 9 | Role-play con IA + quizzes en University | 20 lecciones, certificados fáciles | Alto |
| 10 | Cadencias automáticas de seguimiento | Lo que más usan FUB y Lofty | Alto |

Antes de cualquiera: `git fetch` (Jesús también sube a main), respaldo y plan de reversión
(`feedback_backup_antes_de_cambios`).

---

## 11. Lo que aprendí al hacer esto (para la próxima)

- **El problema rara vez es que falte una función:** el CRM ya tiene casi todo lo que anuncia
  Follow Up Boss. Lo que falta es que **la app empuje** al siguiente paso. Medir el
  hueco antes de proponer pantallas nuevas.
- **Un campo con 85% de vacíos no es una métrica**, es un síntoma. Primero arreglar cómo se
  registra el dato y después mejorar el proceso.
- **La gamificación hace lo que se premia:** se premió volumen y llegó volumen duplicado.
  Cualquier misión nueva debe responder "¿qué comportamiento malo puede producir?".
- **Las reseñas de "el mejor CRM 2026" son de los vendedores.** Úsalas para listar funciones,
  nunca para sacar cifras.

## Fuentes externas consultadas (9/dic/2026)
- CRM: https://www.sierrainteractive.com/insights/blog/best-real-estate-crm/ ·
  https://boldtrail.com/blog/best-real-estate-crm-software/ · https://theclose.com/best-real-estate-crm/
- Catálogo: https://www.idealista.com/en/news/property-for-sale-in-spain/2026/01/28/874395-goodbye-to-grey-maps-idealista-launches-multi-area-home-searches ·
  https://www.rightmove.co.uk/press-centre/?p=5125 · https://www.zillow.com/news/zillow-showcase-spring-update-new-agent-features/
- Capacitación: https://www.mindtickle.com/blog/best-ai-role-play-tools/ · https://www.dock.us/library/sales-lms-software
- Gamificación: https://www.g2.com/products/spinify/features · https://www.g2.com/compare/salesscreen-vs-spinify
- WhatsApp / México: https://whatsappbusiness.com/es-la/resources/success-stories/lomas-de-angelopolis/ · https://www.kommo.com/es/casos/inmobiliaria/
- Velocidad de respuesta: https://www.qualified.com/blog/the-5-minute-rule-for-lead-response-time ·
  https://workato.com/the-connector/lead-response-time-study
- Marketing con IA: https://www.housingwire.com/articles/virtual-staging-companies-apps/ ·
  https://www.heygen.com/blog/ai-tools-for-real-estate-agents

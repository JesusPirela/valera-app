# La versión de fuera: guía de uso y brochure

Dos documentos pensados para **gente que no es del equipo**: una inmobiliaria
aliada, un asesor que empieza, alguien a quien se le presenta la app.

| Documento | Qué es | Páginas |
|---|---|---|
| `manual-publico.html` | Guía de uso de principio a fin | 22 |
| `brochure.html` | Presentación comercial, capítulo por capítulo | 14 |

Aquí está la **fuente**. Los PDF se generan y no viven en el repositorio.

## Qué se queda fuera, y por qué

El manual interno (`docs/manual/`) explica cómo trabajamos: los nueve roles con
su nombre, el inventario y sus reglas, el pool de clientes, la coordinación de
citas, los puntos y la tienda, los portales, los avisos automáticos y un
capítulo de mantenimiento. **Nada de eso entra aquí.**

La regla al escribir estos dos fue: se cuenta lo que una persona de fuera
**hace** con la app, nunca cómo opera Valera por dentro. En concreto se omiten:

- Los nombres internos de los roles y la jerarquía entre ellos.
- Las reglas de negocio: inventario, exclusividad, reparto de clientes,
  comisiones, publicación en portales, el tiempo que una propiedad queda
  apartada.
- Los números de la operación: cuántas cuentas hay, cuántos clientes, cuántas
  citas, el dinero en el embudo.
- Los puntos, las monedas, los niveles, las misiones y la tienda.
- Cualquier palabra técnica: nada de base de datos, funciones, servidores ni
  nombres de tablas.

## Las capturas: datos tapados

Las capturas salen de la aplicación **real**, y por eso pasan antes por
`tapar.mjs`, que corre dentro de la página justo antes de la foto:

1. **Nombres** reales → nombres de ejemplo, con las iniciales del avatar
   recalculadas para que cuadren. Se comprueba contra la base que ningún
   nombre de ejemplo coincide con un registro real.
2. **Teléfonos y correos** → uno de ejemplo. Vale cualquier forma de escribirlos
   (con +52, con espacios, con guiones): el dato guardado y el que se pinta en
   pantalla no son el mismo texto.
3. **Se esconde** lo que es asunto nuestro: las cifras del embudo, el dinero en
   pipeline, el aviso de duplicados, los puntos, las monedas, las misiones, el
   saludo que dice el nombre del rol, y la píldora de "Viendo como" con la que
   un admin simula otro rol.
4. **Se bajan los contadores** de las pestañas del CRM (Todos / Venta / Renta /
   Captación), que son los totales de la casa.

### Trampas que ya costaron una vuelta

Todas están resueltas en el código, y todas se van a repetir si alguien
reescribe esto desde cero:

- **Esconder por texto sube demasiado.** El texto de un hijo también está en la
  raíz del documento, así que buscar al padre "que contiene esto" acaba
  escondiendo la app entera y la captura sale en blanco. Hay dos topes: uno por
  cantidad de texto y otro, el que de verdad sirve, por área en pantalla.
- **Cambiar números a lo bruto corrompe el contenido.** La primera versión
  bajaba cualquier número de tres cifras y convirtió *168 m² de construcción*
  en *18*. Ahora solo se tocan dos cosas, cada una reconocida por su sitio: el
  globo rojo de avisos (por el color del fondo) y los contadores que cuelgan de
  una pestaña con nombre conocido.
- **Un nombre de una palabra no se puede reemplazar dentro de un texto.** Hubo
  un cliente registrado como "Cliente" y la pestaña "Clientes" del menú se
  convirtió en un nombre de persona. Los nombres de una palabra solo se cambian
  cuando el nodo **es exactamente** ese nombre.
- **`text=Cerrar` encaja con "Cerrar sesión".** El bucle que cierra el modal de
  bienvenida hacía clic en el botón de salir cuando pasaba por `/perfil`: esa
  captura y todas las siguientes salían con la pantalla de login. En el PDF se
  colaron dos figuras equivocadas antes de que se notara.
- **Recargar demasiado pronto tira la sesión.** Después de entrar hay que
  esperar a que quede guardada; si no, la recarga que pone "ver como asesor"
  devuelve al login sin avisar.
- **Las pestañas llevan emoji.** `'🏠 Venta'` no es `'Venta'`: comparar el texto
  tal cual deja a medias cualquier regla que busque pestañas por nombre.
- **Un alias puede chocar con un registro real.** "Miguel Ángel Tovar" contenía
  "Miguel Ángel", que sí existe en la base. Antes de usar un alias nuevo hay que
  cruzarlo (`7-cruzar-mascara.py` lo hace).
- **La lista de la máscara nunca se encoge.** Al regenerarla salieron 123
  nombres menos que la anterior, porque la consulta vieja tocaba tablas que la
  nueva no. Se guarda la **unión** de las dos, no la nueva a secas.

### Pantallas que no se pueden usar

- `/ruta/<token>` lleva un encabezado que dice **DOCUMENTO INTERNO** y abajo el
  presupuesto, la forma de pago y las notas del cliente.
- `/mapa` muestra los contadores de prospección por manzana.
- `/notificaciones` lista la actividad del equipo ("X inició sesión", "Y marcó
  que Z apartó").
- `/hoja-de-ruta` y `/calendario` redirigen al catálogo cuando se mira como
  asesor; `/calendario` sí abre con la vista completa, y a ancho de teléfono el
  menú de administración queda escondido (así se capturó).
- A ancho de teléfono, el **catálogo y el CRM sí dejan ver** el menú de
  administración. Esos dos solo se capturan en escritorio.

## Cómo se rehace

Hace falta el servidor de desarrollo (`npx expo start --web`) y una cuenta de
admin. Las rutas de carpeta están escritas dentro de cada script.

Primero, la lista de lo que hay que tapar. **No se guarda en el repositorio**:
son nombres y teléfonos de clientes reales. Sale de una consulta a `clientes`
(también `donado_por_nombre` y `recibido_de_nombre`), `profiles`,
`colaboradores`, `asesores_externos`, `leads_pool` y `leads_campania`, y se deja
en `mascara.json` junto a los scripts, con esta forma:

```json
{ "nombres": ["..."], "tels": ["..."] }
```

Después:

```
VALERA_CORREO=... VALERA_CLAVE=... \
node docs/manual-publico/1-capturar.mjs           # recorre la app como un asesor
node docs/manual-publico/1b-capturar-detalles.mjs # zonas expandido, alta de cliente, celular
node docs/manual-publico/2-capturar-cliente.mjs   # lo que ve el cliente, sin sesion
node docs/manual-publico/3-comprimir.mjs          # PNG -> JPEG a 1150 px (la guia)
node docs/manual-publico/3b-recortar-brochure.mjs # recorta de verdad las del brochure
python  docs/manual-publico/7-cruzar-mascara.py   # ningun nombre real a la vista
node docs/manual-publico/4-pdf-manual.mjs   <salida.pdf>
node docs/manual-publico/5-pdf-brochure.mjs <salida.pdf>
node docs/manual-publico/6-revisar-brochure.mjs   # desbordes, imagenes y contraste
```

Los pasos 1 y 1b imprimen `OK`, `SUCIA`, `VACIA`, `ADMIN!` o `ES-LOGIN` por
pantalla. Cualquier cosa que no sea `OK` se revisa antes de dar el PDF por
bueno. El paso 7 falla con código 1 si algún nombre o teléfono real quedó
visible en una captura que los documentos usan.

## Antes de mandarlo

- El brochure tiene **dos huecos a propósito**: `[teléfono de contacto]` y
  `[correo de contacto]`. No se inventaron; hay que ponerlos.
- El brochure usa imágenes **recortadas de verdad**, no con CSS: el PDF
  incrusta el archivo entero aunque en pantalla solo se vea un trozo. Así pasó
  de 3.5 MB a menos de 1 MB, que es lo que hace la diferencia al mandarlo por
  correo.
- El contraste se **mide**, no se juzga a ojo: `6-revisar-brochure.mjs` recorre
  cada texto y marca el que no llega al mínimo. El folio va en un `::after` y
  se mide aparte.
- Una captura casi vacía (Colecciones sin ninguna, Citas sin ninguna) sale en
  el PDF como un recuadro gris y parece un error. O se abre primero la pantalla
  con contenido, o esa figura no va.
- Las cifras de portada (2,716 propiedades) son del día que se generó. Si pasan
  meses, vale la pena volver a mirarlas.

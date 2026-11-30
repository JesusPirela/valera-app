# La versión de fuera: guía de uso y brochure

Dos documentos pensados para **gente que no es del equipo**: una inmobiliaria
aliada, un asesor que empieza, alguien a quien se le presenta la app.

| Documento | Qué es | Páginas |
|---|---|---|
| `manual-publico.html` | Guía de uso de principio a fin | 22 |
| `brochure.html` | Presentación comercial | 4 |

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
- Los puntos, las monedas, los niveles y la tienda.
- Cualquier palabra técnica: nada de base de datos, funciones, servidores ni
  nombres de tablas.

## Las capturas: datos tapados

Las capturas salen de la aplicación **real**, y por eso pasan antes por
`tapar.mjs`, que corre dentro de la página justo antes de la foto:

1. **Nombres** reales → nombres de ejemplo, con las iniciales del avatar
   recalculadas para que cuadren. Se comprobó contra la base que ningún nombre
   de ejemplo coincide con un registro real.
2. **Teléfonos y correos** → uno de ejemplo. Vale cualquier forma de escribirlos
   (con +52, con espacios, con guiones): el dato guardado y el que se pinta en
   pantalla no son el mismo texto.
3. **Se esconde** lo que es asunto nuestro: las cifras del embudo, el dinero en
   pipeline, el aviso de duplicados, los puntos y monedas, y la píldora de
   "Viendo como" con la que un admin simula otro rol.

Dos trampas que ya costaron una vuelta y están resueltas en el código:

- **Esconder por texto sube demasiado.** El texto de un hijo también está en la
  raíz del documento, así que buscar al padre "que contiene esto" acaba
  escondiendo la app entera y la captura sale en blanco. Hay dos topes: uno por
  cantidad de texto y otro, el que de verdad sirve, por área en pantalla.
- **Cambiar números a lo bruto corrompe el contenido.** La primera versión
  bajaba cualquier número de tres cifras y convirtió *168 m² de construcción*
  en *18*. Ahora solo toca el globo rojo de avisos, que se reconoce por su
  fondo.

## Cómo se rehace

Hace falta el servidor de desarrollo (`npx expo start --web`) y una cuenta de
admin. Las rutas de carpeta están escritas dentro de cada script.

Primero, la lista de lo que hay que tapar. **No se guarda en el repositorio**:
son nombres y teléfonos de clientes reales. Se genera con una consulta a
`clientes`, `profiles`, `colaboradores`, `asesores_externos` y las tablas de
leads, y se deja en `mascara.json` junto a los scripts, con esta forma:

```json
{ "nombres": ["..."], "tels": ["..."] }
```

Después:

```
VALERA_CORREO=... VALERA_CLAVE=... \
node docs/manual-publico/1-capturar.mjs          # recorre la app como un asesor
node docs/manual-publico/2-capturar-cliente.mjs  # lo que ve el cliente, sin sesión
node docs/manual-publico/3-comprimir.mjs         # PNG → JPEG a 1150 px
node docs/manual-publico/3b-recortar-brochure.mjs # recorta de verdad las 6 del brochure
node docs/manual-publico/4-pdf-manual.mjs  <salida.pdf>
node docs/manual-publico/5-pdf-brochure.mjs <salida.pdf>
```

El paso 1 imprime `OK`, `SUCIA` o `VACIA` por pantalla: **SUCIA** es que quedó
algo interno a la vista y **VACIA** es que el tapado se comió la página. Las dos
cosas se revisan antes de dar el PDF por bueno.

## Antes de mandarlo

- El brochure tiene **dos huecos a propósito**: `[teléfono de contacto]` y
  `[correo de contacto]`. No se inventaron; hay que ponerlos.
- El brochure usa imágenes **recortadas de verdad**, no con CSS: el PDF
  incrusta el archivo entero aunque en pantalla solo se vea un trozo, y así
  pasó de 3.5 MB a 0.4 MB, que es lo que hace la diferencia al mandarlo por
  correo.
- Las cifras de portada (2,716 propiedades) son del día que se generó. Si pasan
  meses, vale la pena volver a mirarlas.

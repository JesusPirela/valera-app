# Manual de la app (PDF)

El PDF que explica todo lo que hace la app, con capturas. 63 páginas.

Lo que hay aquí es la **fuente**, no el PDF: el PDF pesa 3.2 MB y no tiene por
qué vivir en el repositorio. Se vuelve a generar en unos minutos.

## Cómo se rehace

Hace falta el servidor de desarrollo corriendo (`npx expo start --web`) y una
sesión de admin. Las rutas de carpeta están escritas dentro de cada script;
cámbialas si trabajas en otra máquina.

```
VALERA_CORREO=... VALERA_CLAVE=... \
node docs/manual/1-capturar.mjs          # entra y recorre las pantallas (≈55 capturas)
node docs/manual/2-capturar-publico.mjs  # ficha, colección, hoja de ruta y login, sin sesión
node docs/manual/3-comprimir.mjs         # PNG → JPEG a 1150 px (13 MB → 3.5 MB)
node docs/manual/4-pdf.mjs <salida.pdf>  # imprime manual.html a PDF
```

El texto vive en `manual.html`. Las capturas van en `caps-jpg/` al lado, y el
HTML las busca por ese nombre.

## Un apunte sobre los números

Las cifras del manual (2,787 propiedades, 4,060 clientes, 130 cuentas…) son las
que había el 29/nov/2026. Si se rehace mucho después, vale la pena volver a
medirlas en vez de dejar las viejas: el manual dice de frente que son datos
reales de una fecha, y eso solo se sostiene si lo son.

## Para los roles

Las pantallas de prospectador, asesor y supervisor se capturan con el
"Ver como" de admin, poniendo `@valera_vista_como` en el almacenamiento del
navegador. Las de cuenta aliada no: para esas hay que convertir una cuenta de
prueba en `aliado_admin` y **devolverla a su rol después**.

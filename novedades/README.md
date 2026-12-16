# Novedades para prospectadores

Cada archivo `.json` de esta carpeta es una nota que se publica **sola** en la app
(popup al entrar y Valeria → 📰 Novedades) cuando la web se publica
(`.github/workflows/deploy.yml` → `scripts/publicar-novedades.mjs`).

## Cuándo escribir una
Solo para cambios que **un prospectador va a notar** al usar la app: algo nuevo,
algo que ahora funciona distinto, un botón que se movió, un error que le estorbaba.
**No** para cambios de admin, gerencia, asesores o aliados, ni técnicos (rendimiento,
base de datos, refactors). Solo la ven los roles `nuevo`, `prospectador` y
`prospectador_plus` (fijo en el script).

## Cómo
- Nombre del archivo: `AAAA-MM-DD-tema-corto.json` (es su identificador: no lo renombres
  después de publicado o saldría como nota nueva).
- Contenido:
  ```json
  {
    "titulo": "Corto y claro",
    "puntos": ["Qué cambió y para qué le sirve, en una frase.", "..."]
  }
  ```
  Opcional: `"resumen"` (una línea debajo del título). De 1 a 5 puntos.
- Lenguaje del prospectador, sin datos internos ni nombres de compañeros. Botones con su
  nombre exacto como se ve en la app.
- Si varios cambios salen juntos, mejor **una** nota con varios puntos que varias notas.
- Corregir el texto de una nota ya publicada la actualiza (no le vuelve a salir en popup
  a quien ya la vio). Borrar el archivo **no** la borra de la app.
- Si el cambio cambia cómo se usa algo, actualiza también su artículo en
  `supabase/functions/_shared/guia-app.ts` (la guía de Valeria).

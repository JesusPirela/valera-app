# Valera App

## Novedades para prospectadores (obligatorio)
Al terminar un cambio que un prospectador (roles `nuevo`, `prospectador`, `prospectador_plus`)
va a notar en la app, agrega en el mismo commit su nota en `novedades/AAAA-MM-DD-tema.json`.
Se publica sola en la app al desplegarse la web. Reglas y formato: `novedades/README.md`.
No escribas nota para cambios de admin, gerencia, asesores, aliados ni técnicos.

## Versiones de la app y `eas update`
`runtimeVersion` está fijo en `app.json` ("1.0.9") para que las apps 1.0.9 y 1.1.0 reciban las
mismas actualizaciones. La 1.1.0 solo agrega `expo-audio`, que se carga únicamente si existe
(`lib/grabadora.ts`). Si agregas o actualizas otra librería nativa, o cárgala igual, o sube
`runtimeVersion`: si no, un `eas update` puede tronar en los teléfonos con la app anterior.
Para saber la versión instalada usa `versionInstalada()` (`lib/version-app.ts`).

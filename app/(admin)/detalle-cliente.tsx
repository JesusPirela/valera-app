// La ficha del cliente, una sola para todos.
//
// Aquí vivía una SEGUNDA ficha, distinta de la de (prospectador): otro diseño,
// otros campos y otra forma de editar. El problema no era el doble trabajo,
// era que la misma persona veía una u otra sin entender por qué: entrando
// desde el CRM salía una, y al RECARGAR la página salía la otra, porque una
// URL sin grupo (/detalle-cliente?id=…) se resuelve al grupo (admin).
//
// Lo que esa ficha tenía de propio —asesor asignado, documentación y cierre, y
// la hoja de ruta— se trajo a la de (prospectador), detrás de una guarda de
// rol. Esta ruta ya solo la reexporta, así que las dos URLs muestran lo mismo.
//
// El archivo viejo quedó en docs/legacy-detalle-cliente-admin.tsx.txt por si
// hace falta consultar algo que no se haya portado.
export { default } from '../(prospectador)/detalle-cliente'

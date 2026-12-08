-- Quién coordinó la cita, como texto.
--
-- Lo pide el mensaje que se pega en el grupo de citas, y la app no lo puede
-- saber sola: `coordinado_por` es un uuid de un usuario de Valera, y quien
-- coordina a veces no tiene cuenta en la app. Por eso se guarda el nombre tal
-- cual, escrito por quien agenda.
--
-- Sirve para no volver a preguntarlo: si se vuelve a generar el mensaje de esa
-- misma cita, el campo ya viene puesto.
--
-- Es aditiva y acepta nulos, así que no hace falta rellenar nada hacia atrás:
-- las citas viejas simplemente lo preguntan la primera vez.
--
-- Quien escribe es el prospectador dueño de la cita, con la política que ya
-- existía (`citas_prospectador_update`): no hace falta tocar RLS.
alter table public.citas_coordinacion
  add column if not exists coordino_nombre text;

comment on column public.citas_coordinacion.coordino_nombre is
  'Nombre de quien coordinó la cita, para el mensaje del grupo de citas. '
  'Texto libre porque quien coordina no siempre tiene cuenta en la app.';

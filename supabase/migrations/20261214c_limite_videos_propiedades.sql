-- Videos de propiedades: máximo 60 MB (14/dic/2026, decisión del dueño).
-- Cada vista descarga el video completo; uno de 245 MB gastó 2.5 GB en una semana.
-- La app avisa antes de subir (lib/limite-video.ts). Antes: 500 MB.
update storage.buckets set file_size_limit = 62914560 where id = 'propiedades-videos';

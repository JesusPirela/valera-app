// Publica en Novedades (Valera IA → 📰 y popup al entrar) las notas de
// novedades/*.json. Corre en GitHub Actions DESPUÉS de subir la web, para que
// la nota no salga antes que el cambio.
//
// Cada archivo es una nota. Publicarla otra vez no la duplica (se reconoce
// por el nombre del archivo); si se corrige el texto, se actualiza la misma.
// Son SOLO para prospectadores: los roles van fijos aquí, no en el archivo.
// Ver novedades/README.md para cómo escribirlas.
//
// Uso: SB_URL=... SB_ANON=... SCHEMA_CHECK_KEY=... node scripts/publicar-novedades.mjs
//      (sin la clave, avisa y no publica nada).

import fs from 'node:fs'
import path from 'node:path'

const RAIZ = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..')
const CARPETA = path.join(RAIZ, 'novedades')
const ROLES = ['nuevo', 'prospectador', 'prospectador_plus']
const { SB_URL, SB_ANON, SCHEMA_CHECK_KEY } = process.env

const archivos = fs.existsSync(CARPETA)
  ? fs.readdirSync(CARPETA).filter(f => f.endsWith('.json')).sort()
  : []
if (!archivos.length) { console.log('Sin notas en novedades/.'); process.exit(0) }

// Primero se validan TODAS: si una está mal escrita no se publica ninguna a
// medias y el error dice cuál es.
const notas = []
const errores = []
for (const f of archivos) {
  const slug = f.replace(/\.json$/, '')
  let n
  try { n = JSON.parse(fs.readFileSync(path.join(CARPETA, f), 'utf8')) } catch (e) { errores.push(`${f}: JSON inválido (${e.message})`); continue }
  const puntos = Array.isArray(n.puntos) ? n.puntos.map(p => String(p).trim()).filter(Boolean) : []
  if (!n.titulo || typeof n.titulo !== 'string') errores.push(`${f}: falta "titulo"`)
  if (!puntos.length) errores.push(`${f}: "puntos" necesita al menos uno`)
  if (puntos.length > 5) errores.push(`${f}: máximo 5 puntos (tiene ${puntos.length})`)
  notas.push({ slug, titulo: n.titulo, resumen: n.resumen ?? null, puntos })
}
if (errores.length) {
  console.error('❌ Notas con errores:\n' + errores.map(e => '  - ' + e).join('\n'))
  process.exit(1)
}

if (!SB_URL || !SB_ANON || !SCHEMA_CHECK_KEY) {
  console.log(`⚠️  Sin SB_URL / SB_ANON / SCHEMA_CHECK_KEY: ${notas.length} nota(s) válidas, no se publican.`)
  process.exit(0)
}

let fallos = 0
for (const n of notas) {
  const res = await fetch(`${SB_URL.trim()}/rest/v1/rpc/publicar_novedad_ci`, {
    method: 'POST',
    headers: { apikey: SB_ANON.trim(), Authorization: `Bearer ${SB_ANON.trim()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      p_clave: SCHEMA_CHECK_KEY.trim(), p_slug: n.slug, p_titulo: n.titulo,
      p_resumen: n.resumen, p_puntos: n.puntos, p_roles: ROLES,
    }),
  })
  if (!res.ok) { fallos++; console.error(`❌ ${n.slug}: ${res.status} ${await res.text()}`); continue }
  const estado = await res.json()
  console.log(`${estado === 'igual' ? '·' : '✅'} ${n.slug}: ${estado}`)
}
if (fallos) process.exit(1)

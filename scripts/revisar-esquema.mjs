// ¿Existe en la base todo lo que pide el código?
//
// Corre en GitHub Actions ANTES de publicar la web. Si el código usa una
// tabla, una columna o una función que no está en la base (una migración que
// se guardó en git pero nunca se aplicó), el deploy se detiene y dice qué
// falta. La semana del 30/nov/2026 eso llegó a producción: 135 errores tipo
// "column ... does not exist" que vieron los asesores antes que nosotros.
//
// Revisa: .from('tabla'), las columnas de su .select('a, b, c') y .rpc('f').
// No revisa filtros (.eq, .order), selects armados con variables ni
// .storage.from('bucket').
//
// Uso: SB_URL=... SB_ANON=... SCHEMA_CHECK_KEY=... node scripts/revisar-esquema.mjs
//      (sin la clave, avisa y no bloquea: así un fork o una PR no truenan).

import fs from 'node:fs'
import path from 'node:path'

const RAIZ = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..')
const CARPETAS = ['app', 'components', 'lib', 'hooks', 'supabase/functions']
const { SB_URL, SB_ANON, SCHEMA_CHECK_KEY } = process.env

if (!SB_URL || !SB_ANON || !SCHEMA_CHECK_KEY) {
  console.log('⚠️  Sin SB_URL / SB_ANON / SCHEMA_CHECK_KEY: no se revisa el esquema.')
  process.exit(0)
}

const res = await fetch(`${SB_URL}/rest/v1/rpc/esquema_para_ci`, {
  method: 'POST',
  headers: { apikey: SB_ANON, Authorization: `Bearer ${SB_ANON}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ p_clave: SCHEMA_CHECK_KEY }),
})
if (!res.ok) {
  console.error(`❌ No se pudo leer el esquema (${res.status}): ${await res.text()}`)
  process.exit(1)
}
const esquema = await res.json()
const tablas = new Map(Object.entries(esquema.tablas ?? {}).map(([t, cols]) => [t, new Set(cols)]))
const funciones = new Set(esquema.funciones ?? [])

function* archivos(dir) {
  if (!fs.existsSync(dir)) return
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name.startsWith('.')) continue
    const p = path.join(dir, e.name)
    if (e.isDirectory()) yield* archivos(p)
    else if (/\.(ts|tsx|mjs|js)$/.test(e.name)) yield p
  }
}

// Quita los "embeds" de PostgREST: propiedad_imagenes(url, orden), inmobiliarias!fk(nombre)
function sinEmbeds(s) {
  let prev
  do { prev = s; s = s.replace(/[\w!:.]+\s*\([^()]*\)/g, '') } while (s !== prev)
  return s
}

// Lee los argumentos de una llamada a partir del "(" en i, respetando
// paréntesis anidados y cadenas. Devuelve [texto, índice después del ")"].
function leerParentesis(txt, i) {
  let prof = 0, str = null
  for (let j = i; j < txt.length; j++) {
    const ch = txt[j]
    if (str) { if (ch === '\\') { j++; continue } if (ch === str) str = null; continue }
    if (ch === '"' || ch === "'" || ch === '`') { str = ch; continue }
    if (ch === '(') prof++
    else if (ch === ')') { prof--; if (prof === 0) return [txt.slice(i + 1, j), j + 1] }
  }
  return [null, txt.length]
}

// Recorre .metodo(...) encadenados desde i. Devuelve el texto literal del
// .select('...'), o null si no hay o si no es una cadena simple.
function selectDeLaCadena(txt, i) {
  for (let pasos = 0; pasos < 30; pasos++) {
    const m = /^\s*(?:\/\/[^\n]*\s*)*\.\s*([A-Za-z_]\w*)\s*(?:<[^>]*>)?\s*\(/.exec(txt.slice(i, i + 400))
    if (!m) return null
    const [args, fin] = leerParentesis(txt, i + m[0].length - 1)
    if (args == null) return null
    if (m[1] === 'select') {
      const lit = /^\s*(['"])([^'"`]*)\1/.exec(args)
      return lit ? lit[2] : null
    }
    i = fin
  }
  return null
}

const faltas = []
const linea = (txt, i) => txt.slice(0, i).split('\n').length

for (const carpeta of CARPETAS) {
  for (const f of archivos(path.join(RAIZ, carpeta))) {
    const txt = fs.readFileSync(f, 'utf8')
    const rel = path.relative(RAIZ, f).replace(/\\/g, '/')

    for (const m of txt.matchAll(/\.rpc\(\s*['"]([a-z0-9_]+)['"]/gi)) {
      if (!funciones.has(m[1])) faltas.push(`${rel}:${linea(txt, m.index)}  función "${m[1]}" no existe`)
    }

    for (const m of txt.matchAll(/\.from\(\s*['"]([a-z0-9_]+)['"]\s*\)/gi)) {
      // .storage.from('bucket') es un bucket, no una tabla.
      if (/storage\s*\.?\s*$/.test(txt.slice(Math.max(0, m.index - 30), m.index))) continue
      const t = m[1]
      const cols = tablas.get(t)
      if (!cols) { faltas.push(`${rel}:${linea(txt, m.index)}  tabla "${t}" no existe`); continue }

      // El .select('...') de ESTA cadena: se sigue método por método
      // (.from(...).select(...).eq(...)) y se para donde la cadena termina.
      const arg = selectDeLaCadena(txt, m.index + m[0].length)
      if (arg == null) continue
      const lista = sinEmbeds(arg)
      if (lista.includes('*')) continue
      for (let c of lista.split(',')) {
        c = c.trim()
        if (!c) continue
        if (c.includes(':')) c = c.split(':').pop().trim()   // alias:columna
        c = c.replace(/::\w+$/, '').trim()                       // columna::cast
        if (!/^[a-z_][a-z0-9_]*$/i.test(c)) continue            // json->, count(), etc.
        if (!cols.has(c)) faltas.push(`${rel}:${linea(txt, m.index)}  columna "${t}.${c}" no existe`)
      }
    }
  }
}

// Las edge functions no se publican con este deploy (van aparte): lo suyo se
// avisa pero no detiene la web.
const deFunciones = faltas.filter(f => f.startsWith('supabase/functions/'))
const deLaApp = faltas.filter(f => !f.startsWith('supabase/functions/'))

if (deFunciones.length) {
  console.log(`⚠️  Edge functions: ${deFunciones.length} cosa(s) que no están en la base (no detiene el deploy web):`)
  for (const f of deFunciones) console.log('   ' + f)
  console.log('')
}
if (deLaApp.length) {
  console.error(`❌ La app pide ${deLaApp.length} cosa(s) que no están en la base:\n`)
  for (const f of deLaApp) console.error('   ' + f)
  console.error('\n¿Falta aplicar una migración? Aplícala antes de publicar (ver memoria reference_deploy_pipeline).')
  process.exit(1)
}
console.log(`✅ Esquema al día: ${tablas.size} tablas y ${funciones.size} funciones revisadas contra el código.`)

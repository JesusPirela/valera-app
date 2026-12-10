// Gráficas que dibuja Valera IA dentro del chat (barras, líneas, pastel).
//
// El chat es siempre oscuro (#1a2d3e). Paleta categórica de referencia (modo
// oscuro), validada contra esa superficie con dataviz/validate_palette.js:
// todas las revisiones PASAN (CVD peor par ΔE 10.1, contraste ≥ 3:1).
// Reglas: colores en orden fijo (nunca ciclados: más de 7 categorías se
// juntan en "Otros"), un solo eje, texto en tinta de texto y no del color de
// la serie, etiquetas selectivas, y siempre una vista de tabla.

import { useMemo, useState } from 'react'
import { View, Text, StyleSheet, TouchableOpacity, LayoutChangeEvent } from 'react-native'
import Svg, { Path, Circle, Line, Polyline, Text as SvgText } from 'react-native-svg'

export type GraficaDatos = {
  tipo: 'barras' | 'lineas' | 'pastel'
  titulo: string
  formato?: 'numero' | 'dinero' | 'porcentaje'
  puntos: { etiqueta: string; valor: number; serie?: string }[]
}

const SERIES = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263']
const TINTA = '#e8f0f4'
const TINTA_SUAVE = '#9fb3c4'
const REJILLA = '#2c4256'
const SUPERFICIE = '#1a2d3e'

function fmt(v: number, f: GraficaDatos['formato']): string {
  if (!isFinite(v)) return '—'
  if (f === 'porcentaje') return `${Math.round(v * 10) / 10}%`
  if (f === 'dinero') {
    if (Math.abs(v) >= 1_000_000) return `$${(v / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
    if (Math.abs(v) >= 1_000) return `$${Math.round(v / 1_000)}k`
    return `$${Math.round(v)}`
  }
  return Math.round(v * 10) % 10 === 0 ? Math.round(v).toLocaleString('es-MX') : v.toLocaleString('es-MX', { maximumFractionDigits: 1 })
}

// Series en orden de aparición: el color sigue a la serie, no a su rango.
function seriesDe(puntos: GraficaDatos['puntos']): string[] {
  const out: string[] = []
  for (const p of puntos) if (p.serie && !out.includes(p.serie)) out.push(p.serie)
  return out
}

function Leyenda({ series }: { series: string[] }) {
  if (series.length < 2) return null
  return (
    <View style={s.leyenda}>
      {series.map((n, i) => (
        <View key={n} style={s.leyendaItem}>
          <View style={[s.leyendaColor, { backgroundColor: SERIES[i] }]} />
          <Text style={s.leyendaTxt} numberOfLines={1}>{n}</Text>
        </View>
      ))}
    </View>
  )
}

// ── Barras horizontales: etiqueta legible + valor al final de cada barra ──
function Barras({ g }: { g: GraficaDatos }) {
  const series = seriesDe(g.puntos)
  const max = Math.max(...g.puntos.map(p => p.valor), 0) || 1
  return (
    <View style={{ gap: 6 }}>
      <Leyenda series={series} />
      {g.puntos.slice(0, 30).map((p, i) => {
        const color = p.serie ? SERIES[Math.max(0, series.indexOf(p.serie)) % SERIES.length] : SERIES[0]
        const pct = Math.max(0, p.valor) / max
        return (
          <View key={i} style={s.barraFila}>
            <Text style={s.barraEtiqueta} numberOfLines={1}>
              {p.etiqueta}{series.length > 1 && p.serie ? ` · ${p.serie}` : ''}
            </Text>
            <View style={s.barraPista}>
              <View style={{ flex: 1 }}>
                <View style={[s.barra, { width: `${Math.max(pct * 100, p.valor > 0 ? 2 : 0)}%`, backgroundColor: color }]} />
              </View>
              <Text style={s.barraValor}>{fmt(p.valor, g.formato)}</Text>
            </View>
          </View>
        )
      })}
    </View>
  )
}

// ── Líneas: evolución en el tiempo; tocar un punto muestra su valor ──
function Lineas({ g, ancho }: { g: GraficaDatos; ancho: number }) {
  const series = seriesDe(g.puntos)
  const etiquetas = useMemo(() => {
    const out: string[] = []
    for (const p of g.puntos) if (!out.includes(p.etiqueta)) out.push(p.etiqueta)
    return out
  }, [g.puntos])
  const grupos = series.length ? series : ['_']
  const [sel, setSel] = useState<number | null>(null)

  const H = 170, padL = 34, padR = 12, padT = 14, padB = 26
  const W = Math.max(ancho, 200)
  const max = Math.max(...g.puntos.map(p => p.valor), 0) || 1
  const x = (i: number) => padL + (etiquetas.length <= 1 ? 0 : (i * (W - padL - padR)) / (etiquetas.length - 1))
  const y = (v: number) => padT + (1 - Math.max(0, v) / max) * (H - padT - padB)
  const paso = Math.max(1, Math.ceil(etiquetas.length / 5))

  return (
    <View>
      <Leyenda series={series} />
      <View>
      <Svg width={W} height={H}>
        {[0, 0.5, 1].map(f => (
          <Line key={f} x1={padL} x2={W - padR} y1={y(max * f)} y2={y(max * f)} stroke={REJILLA} strokeWidth={1} />
        ))}
        <SvgText x={padL - 4} y={y(max) + 4} fill={TINTA_SUAVE} fontSize={10} textAnchor="end">{fmt(max, g.formato)}</SvgText>
        <SvgText x={padL - 4} y={y(0) + 4} fill={TINTA_SUAVE} fontSize={10} textAnchor="end">0</SvgText>
        {etiquetas.map((e, i) => (i % paso === 0 || i === etiquetas.length - 1) ? (
          <SvgText key={e} x={x(i)} y={H - 8} fill={TINTA_SUAVE} fontSize={10} textAnchor="middle">{e}</SvgText>
        ) : null)}
        {grupos.map((sr, si) => {
          const pts = etiquetas.map((e, i) => {
            const p = g.puntos.find(q => q.etiqueta === e && (sr === '_' || q.serie === sr))
            return p ? { i, v: p.valor } : null
          }).filter(Boolean) as { i: number; v: number }[]
          const color = SERIES[si % SERIES.length]
          return (
            <Polyline key={sr} points={pts.map(p => `${x(p.i)},${y(p.v)}`).join(' ')}
              fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          )
        })}
        {sel != null && (
          <Line x1={x(sel)} x2={x(sel)} y1={padT} y2={H - padB} stroke={TINTA_SUAVE} strokeWidth={1} strokeDasharray="3,3" />
        )}
        {grupos.map((sr, si) => etiquetas.map((e, i) => {
          const p = g.puntos.find(q => q.etiqueta === e && (sr === '_' || q.serie === sr))
          if (!p) return null
          const activo = sel === i
          return (
            <Circle key={`${sr}-${i}`} cx={x(i)} cy={y(p.valor)} r={activo ? 5 : etiquetas.length > 31 ? 0 : 3}
              fill={SERIES[si % SERIES.length]} stroke={SUPERFICIE} strokeWidth={2} />
          )
        }))}
      </Svg>
      {/* Zonas de toque más grandes que el punto: una franja por fecha,
          centrada en su punto. */}
      {etiquetas.map((_, i) => {
        const franja = etiquetas.length <= 1 ? W : (W - padL - padR) / (etiquetas.length - 1)
        return (
          <TouchableOpacity key={i} activeOpacity={1} onPress={() => setSel(sel === i ? null : i)}
            style={{ position: 'absolute', top: 0, height: H, left: Math.max(0, x(i) - franja / 2), width: franja }} />
        )
      })}
      </View>
      {sel != null && (
        <View style={s.tooltip}>
          <Text style={s.tooltipTitulo}>{etiquetas[sel]}</Text>
          {grupos.map((sr, si) => {
            const p = g.puntos.find(q => q.etiqueta === etiquetas[sel] && (sr === '_' || q.serie === sr))
            return p ? (
              <View key={sr} style={s.tooltipFila}>
                <View style={[s.leyendaColor, { backgroundColor: SERIES[si % SERIES.length] }]} />
                <Text style={s.tooltipTxt}>{sr === '_' ? '' : `${sr}: `}{fmt(p.valor, g.formato)}</Text>
              </View>
            ) : null
          })}
        </View>
      )}
    </View>
  )
}

// ── Pastel (dona): pocas categorías; más de 7 se juntan en "Otros" ──
function Pastel({ g }: { g: GraficaDatos }) {
  const datos = useMemo(() => {
    const orden = [...g.puntos].filter(p => p.valor > 0)
    if (orden.length <= 7) return orden
    const top = [...orden].sort((a, b) => b.valor - a.valor).slice(0, 6)
    const resto = orden.filter(p => !top.includes(p)).reduce((s2, p) => s2 + p.valor, 0)
    return [...orden.filter(p => top.includes(p)), { etiqueta: 'Otros', valor: resto }]
  }, [g.puntos])
  const total = datos.reduce((s2, p) => s2 + p.valor, 0) || 1
  const R = 62, r = 38, C = 70
  let ang = -Math.PI / 2
  const arcos = datos.map((p, i) => {
    const a0 = ang, a1 = ang + (p.valor / total) * Math.PI * 2
    ang = a1
    const largo = a1 - a0 > Math.PI ? 1 : 0
    const pt = (rad: number, a: number) => `${C + rad * Math.cos(a)},${C + rad * Math.sin(a)}`
    const d = datos.length === 1
      ? `M ${C - R},${C} A ${R},${R} 0 1 1 ${C + R},${C} A ${R},${R} 0 1 1 ${C - R},${C} M ${C - r},${C} A ${r},${r} 0 1 0 ${C + r},${C} A ${r},${r} 0 1 0 ${C - r},${C} Z`
      : `M ${pt(R, a0)} A ${R},${R} 0 ${largo} 1 ${pt(R, a1)} L ${pt(r, a1)} A ${r},${r} 0 ${largo} 0 ${pt(r, a0)} Z`
    return <Path key={i} d={d} fill={SERIES[i % SERIES.length]} stroke={SUPERFICIE} strokeWidth={2} />
  })
  return (
    <View style={s.pastelFila}>
      <Svg width={C * 2} height={C * 2}>{arcos}</Svg>
      <View style={{ flex: 1, gap: 5 }}>
        {datos.map((p, i) => (
          <View key={i} style={s.leyendaItem}>
            <View style={[s.leyendaColor, { backgroundColor: SERIES[i % SERIES.length] }]} />
            <Text style={s.leyendaTxt} numberOfLines={1}>
              {p.etiqueta} · {Math.round((p.valor / total) * 100)}% ({fmt(p.valor, g.formato)})
            </Text>
          </View>
        ))}
      </View>
    </View>
  )
}

export default function GraficaIA({ g }: { g: GraficaDatos }) {
  const [ancho, setAncho] = useState(0)
  const [tabla, setTabla] = useState(false)
  const onLayout = (e: LayoutChangeEvent) => setAncho(e.nativeEvent.layout.width)
  if (!g?.puntos?.length) return null
  return (
    <View style={s.caja} onLayout={onLayout}>
      <View style={s.cabeza}>
        <Text style={s.titulo} numberOfLines={2}>{g.titulo}</Text>
        <TouchableOpacity onPress={() => setTabla(t => !t)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
          <Text style={s.verTabla}>{tabla ? 'Ver gráfica' : 'Ver tabla'}</Text>
        </TouchableOpacity>
      </View>
      {tabla ? (
        <View>
          {g.puntos.map((p, i) => (
            <View key={i} style={s.tablaFila}>
              <Text style={s.tablaCelda} numberOfLines={1}>{p.etiqueta}{p.serie ? ` · ${p.serie}` : ''}</Text>
              <Text style={s.tablaValor}>{fmt(p.valor, g.formato)}</Text>
            </View>
          ))}
        </View>
      ) : ancho > 0 ? (
        g.tipo === 'lineas' ? <Lineas g={g} ancho={ancho - 24} /> : g.tipo === 'pastel' ? <Pastel g={g} /> : <Barras g={g} />
      ) : null}
    </View>
  )
}

const s = StyleSheet.create({
  caja: { backgroundColor: '#132433', borderRadius: 12, padding: 12, marginTop: 8, borderWidth: 1, borderColor: REJILLA },
  cabeza: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, marginBottom: 10 },
  titulo: { flex: 1, color: TINTA, fontSize: 13.5, fontWeight: '800' },
  verTabla: { color: '#c9a84c', fontSize: 12, fontWeight: '700' },
  leyenda: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 8 },
  leyendaItem: { flexDirection: 'row', alignItems: 'center', gap: 6, maxWidth: '100%' },
  leyendaColor: { width: 10, height: 10, borderRadius: 3 },
  leyendaTxt: { color: TINTA_SUAVE, fontSize: 12, flexShrink: 1 },
  barraFila: { gap: 3 },
  barraEtiqueta: { color: TINTA, fontSize: 12 },
  barraPista: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  barra: { height: 12, borderTopRightRadius: 4, borderBottomRightRadius: 4 },
  barraValor: { color: TINTA_SUAVE, fontSize: 11.5, fontWeight: '700', minWidth: 34, textAlign: 'right' },
  tooltip: { alignSelf: 'flex-start', backgroundColor: '#0d1b2a', borderRadius: 8, borderWidth: 1, borderColor: REJILLA, paddingHorizontal: 10, paddingVertical: 6, marginTop: 4 },
  tooltipTitulo: { color: TINTA, fontSize: 12, fontWeight: '800', marginBottom: 2 },
  tooltipFila: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  tooltipTxt: { color: TINTA, fontSize: 12 },
  pastelFila: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  tablaFila: { flexDirection: 'row', justifyContent: 'space-between', gap: 10, paddingVertical: 5, borderBottomWidth: 1, borderBottomColor: REJILLA },
  tablaCelda: { color: TINTA, fontSize: 12.5, flex: 1 },
  tablaValor: { color: TINTA, fontSize: 12.5, fontWeight: '700' },
})

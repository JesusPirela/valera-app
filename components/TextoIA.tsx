// Texto de Valera IA con formato básico: **negritas**, # títulos, listas con
// "- " o "1. ". Antes se pintaba tal cual y se veían los asteriscos. Si el
// modelo manda una tabla (|---|), cada fila se vuelve un renglón con " · ".

import { Text, View, StyleSheet } from 'react-native'

function Linea({ texto, estilo }: { texto: string; estilo: any }) {
  const partes = texto.split(/(\*\*[^*]+\*\*)/g).filter(Boolean)
  return (
    <Text style={estilo}>
      {partes.map((p, i) => p.startsWith('**') && p.endsWith('**')
        ? <Text key={i} style={s.negrita}>{p.slice(2, -2)}</Text>
        : <Text key={i}>{p.replace(/(^|\s)\*(\S[^*]*\S)\*(?=\s|$)/g, '$1$2')}</Text>)}
    </Text>
  )
}

export default function TextoIA({ texto, estilo }: { texto: string; estilo: any }) {
  const lineas = texto.replace(/\r\n/g, '\n').split('\n')
  const bloques: JSX.Element[] = []
  lineas.forEach((raw, i) => {
    const l = raw.trimEnd()
    if (!l.trim()) { bloques.push(<View key={i} style={{ height: 6 }} />); return }
    // Tablas: el separador se omite y cada fila se une con " · ".
    if (/^\s*\|?\s*:?-{3,}/.test(l)) return
    if (/^\s*\|.*\|\s*$/.test(l)) {
      const celdas = l.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim()).filter(Boolean)
      bloques.push(<Linea key={i} texto={`• ${celdas.join(' · ')}`} estilo={[estilo, s.item]} />)
      return
    }
    const h = l.match(/^\s*#{1,4}\s+(.*)$/)
    if (h) { bloques.push(<Linea key={i} texto={h[1]} estilo={[estilo, s.titulo]} />); return }
    const b = l.match(/^(\s*)[-*•]\s+(.*)$/)
    if (b) {
      bloques.push(
        <View key={i} style={[s.fila, { paddingLeft: Math.min(b[1].length, 6) * 4 }]}>
          <Text style={[estilo, s.vineta]}>•</Text>
          <View style={{ flex: 1 }}><Linea texto={b[2]} estilo={estilo} /></View>
        </View>)
      return
    }
    const n = l.match(/^(\s*)(\d+)[.)]\s+(.*)$/)
    if (n) {
      bloques.push(
        <View key={i} style={s.fila}>
          <Text style={[estilo, s.numero]}>{n[2]}.</Text>
          <View style={{ flex: 1 }}><Linea texto={n[3]} estilo={estilo} /></View>
        </View>)
      return
    }
    bloques.push(<Linea key={i} texto={l} estilo={estilo} />)
  })
  return <View style={{ gap: 2 }}>{bloques}</View>
}

const s = StyleSheet.create({
  negrita: { fontWeight: '800' },
  titulo: { fontWeight: '900', fontSize: 15, marginTop: 4 },
  fila: { flexDirection: 'row', gap: 6 },
  vineta: { width: 10 },
  numero: { minWidth: 18, fontWeight: '700' },
  item: { marginLeft: 2 },
})

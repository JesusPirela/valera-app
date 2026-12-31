// Editar la página de enlaces del asesor (/a/<id>): título, presentación,
// links (Instagram, TikTok…) y las casas que quiere mostrar.
import { useEffect, useState } from 'react'
import { View, Text, TextInput, ScrollView, TouchableOpacity, ActivityIndicator, StyleSheet, Platform, Alert, Linking } from 'react-native'
import * as Clipboard from 'expo-clipboard'
import { supabase } from '../../lib/supabase'
import { useColors } from '../../lib/ThemeContext'

type Link = { texto: string; url: string }
const SUGERIDOS = ['Instagram', 'TikTok', 'Facebook', 'YouTube']

function normalizarUrl(u: string): string | null {
  let t = u.trim()
  if (!t) return null
  if (/^@?[\w.]+$/.test(t)) return null            // un @usuario solo, sin red: se pide el link completo
  if (!/^https?:\/\//i.test(t)) t = 'https://' + t
  t = t.replace(/^http:\/\//i, 'https://')
  try { new URL(t); return t } catch { return null }
}

export default function MiPagina() {
  const c = useColors()
  const [uid, setUid] = useState('')
  const [cargando, setCargando] = useState(true)
  const [guardando, setGuardando] = useState(false)
  const [titulo, setTitulo] = useState('')
  const [bio, setBio] = useState('')
  const [links, setLinks] = useState<Link[]>([])
  const [codigos, setCodigos] = useState<string[]>([])
  const [nuevoCod, setNuevoCod] = useState('')
  const [msg, setMsg] = useState<string | null>(null)

  useEffect(() => {
    (async () => {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) { setCargando(false); return }
      setUid(user.id)
      const { data } = await supabase.from('paginas_enlaces').select('titulo, bio, links, destacadas').eq('user_id', user.id).maybeSingle()
      if (data) {
        setTitulo(data.titulo ?? ''); setBio(data.bio ?? '')
        setLinks(Array.isArray(data.links) ? data.links as Link[] : [])
        setCodigos(data.destacadas ?? [])
      }
      setCargando(false)
    })()
  }, [])

  const aviso = (t: string) => { if (Platform.OS === 'web') window.alert(t); else Alert.alert('Mi página', t) }

  async function agregarCodigo() {
    const cod = nuevoCod.trim().toUpperCase().replace(/^(\d+)$/, 'VR-$1')
    if (!/^VR-\d+$/.test(cod)) { aviso('Escribe el código así: VR-1234'); return }
    if (codigos.includes(cod)) { setNuevoCod(''); return }
    if (codigos.length >= 12) { aviso('Máximo 12 casas.'); return }
    const { data } = await supabase.from('propiedades').select('codigo').eq('codigo', cod).eq('estado', 'disponible').maybeSingle()
    if (!data) { aviso(`No encontré ${cod} disponible.`); return }
    setCodigos(v => [...v, cod]); setNuevoCod('')
  }

  async function guardar() {
    const limpios: Link[] = []
    for (const l of links) {
      if (!l.url.trim() && !l.texto.trim()) continue
      const u = normalizarUrl(l.url)
      if (!u) { aviso(`El link de "${l.texto || 'sin nombre'}" no es válido. Pega el link completo (ej. instagram.com/tuusuario).`); return }
      limpios.push({ texto: l.texto.trim().slice(0, 40) || u.replace(/^https:\/\/(www\.)?/, '').slice(0, 40), url: u })
    }
    setGuardando(true)
    const { error } = await supabase.from('paginas_enlaces').upsert({
      user_id: uid, titulo: titulo.trim().slice(0, 80) || null, bio: bio.trim().slice(0, 300) || null,
      links: limpios.slice(0, 10), destacadas: codigos.slice(0, 12), updated_at: new Date().toISOString(),
    })
    setGuardando(false)
    if (error) { aviso('No se pudo guardar: ' + error.message); return }
    setLinks(limpios)
    setMsg('✓ Guardado'); setTimeout(() => setMsg(null), 2000)
  }

  const url = `https://valeraapp.valerarealestate.com/a/${uid}`
  async function copiar() {
    if (Platform.OS === 'web') { try { await navigator.clipboard.writeText(url) } catch { /* ignorar */ } }
    else await Clipboard.setStringAsync(url)
    setMsg('✓ Link copiado'); setTimeout(() => setMsg(null), 2000)
  }

  if (cargando) return <View style={[st.centro, { backgroundColor: c.bg }]}><ActivityIndicator /></View>

  const input = [st.input, { color: c.text, borderColor: c.border, backgroundColor: c.card }]
  return (
    <ScrollView style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 80, maxWidth: 640, width: '100%', alignSelf: 'center' }}>
      <Text style={[st.titulo, { color: c.text }]}>Mi página de enlaces</Text>
      <Text style={[st.ayuda, { color: c.textMute }]}>Es la página que pones en la bio de Instagram o TikTok. Tu foto y tu WhatsApp salen solos de tu perfil.</Text>
      <View style={st.fila}>
        <TouchableOpacity style={[st.btnSec, { borderColor: c.border }]} onPress={() => Linking.openURL(url)}><Text style={{ color: c.text, fontWeight: '700' }}>👀 Ver mi página</Text></TouchableOpacity>
        <TouchableOpacity style={[st.btnSec, { borderColor: c.border }]} onPress={copiar}><Text style={{ color: c.text, fontWeight: '700' }}>🔗 Copiar link</Text></TouchableOpacity>
      </View>

      <Text style={[st.etq, { color: c.text }]}>Título debajo de tu nombre</Text>
      <TextInput style={input} value={titulo} onChangeText={setTitulo} maxLength={80} placeholder="Asesor inmobiliario · Valera Real Estate" placeholderTextColor={c.textMute} />

      <Text style={[st.etq, { color: c.text }]}>Presentación (opcional)</Text>
      <TextInput style={[input, { minHeight: 80, textAlignVertical: 'top' }]} value={bio} onChangeText={setBio} maxLength={300} multiline
        placeholder="Ej. Te ayudo a encontrar casa en Querétaro, con crédito Infonavit o bancario." placeholderTextColor={c.textMute} />
      <Text style={[st.cuenta, { color: c.textMute }]}>{bio.length}/300</Text>

      <Text style={[st.etq, { color: c.text }]}>Mis links</Text>
      {links.map((l, i) => (
        <View key={i} style={[st.linkCaja, { borderColor: c.border, backgroundColor: c.card }]}>
          <TextInput style={[input, { marginBottom: 6 }]} value={l.texto} maxLength={40} placeholder="Nombre del botón (ej. Instagram)" placeholderTextColor={c.textMute}
            onChangeText={t => setLinks(v => v.map((x, j) => j === i ? { ...x, texto: t } : x))} />
          <TextInput style={input} value={l.url} autoCapitalize="none" keyboardType="url" placeholder="https://instagram.com/tuusuario" placeholderTextColor={c.textMute}
            onChangeText={t => setLinks(v => v.map((x, j) => j === i ? { ...x, url: t } : x))} />
          <View style={st.fila}>
            <TouchableOpacity disabled={i === 0} onPress={() => setLinks(v => { const n = [...v]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; return n })}><Text style={{ color: i === 0 ? c.textMute : c.text }}>⬆️ Subir</Text></TouchableOpacity>
            <TouchableOpacity onPress={() => setLinks(v => v.filter((_, j) => j !== i))}><Text style={{ color: '#e53935', fontWeight: '700' }}>Quitar</Text></TouchableOpacity>
          </View>
        </View>
      ))}
      {links.length < 10 ? (
        <View style={[st.fila, { flexWrap: 'wrap' }]}>
          {SUGERIDOS.filter(n => !links.some(l => l.texto === n)).map(n => (
            <TouchableOpacity key={n} style={[st.chip, { borderColor: c.border }]} onPress={() => setLinks(v => [...v, { texto: n, url: '' }])}>
              <Text style={{ color: c.text }}>+ {n}</Text>
            </TouchableOpacity>
          ))}
          <TouchableOpacity style={[st.chip, { borderColor: c.border }]} onPress={() => setLinks(v => [...v, { texto: '', url: '' }])}>
            <Text style={{ color: c.text }}>+ Otro link</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      <Text style={[st.etq, { color: c.text }]}>Casas que quiero mostrar</Text>
      <Text style={[st.ayuda, { color: c.textMute }]}>Si no pones ninguna, salen las destacadas de Valera.</Text>
      {codigos.map((cod, i) => (
        <View key={cod} style={[st.codFila, { borderColor: c.border, backgroundColor: c.card }]}>
          <Text style={{ color: c.text, fontWeight: '700', flex: 1 }}>{cod}</Text>
          <TouchableOpacity disabled={i === 0} onPress={() => setCodigos(v => { const n = [...v]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; return n })}><Text style={{ color: i === 0 ? c.textMute : c.text, marginRight: 14 }}>⬆️</Text></TouchableOpacity>
          <TouchableOpacity onPress={() => setCodigos(v => v.filter(x => x !== cod))}><Text style={{ color: '#e53935', fontWeight: '700' }}>Quitar</Text></TouchableOpacity>
        </View>
      ))}
      <View style={st.fila}>
        <TextInput style={[input, { flex: 1 }]} value={nuevoCod} onChangeText={setNuevoCod} autoCapitalize="characters" placeholder="VR-1234" placeholderTextColor={c.textMute} onSubmitEditing={agregarCodigo} />
        <TouchableOpacity style={[st.btnSec, { borderColor: c.border }]} onPress={agregarCodigo}><Text style={{ color: c.text, fontWeight: '700' }}>Agregar</Text></TouchableOpacity>
      </View>

      <TouchableOpacity style={[st.guardar, guardando && { opacity: 0.6 }]} onPress={guardar} disabled={guardando}>
        {guardando ? <ActivityIndicator color="#fff" /> : <Text style={st.guardarTxt}>Guardar cambios</Text>}
      </TouchableOpacity>
      {msg ? <Text style={st.msg}>{msg}</Text> : null}
    </ScrollView>
  )
}

const st = StyleSheet.create({
  centro: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  titulo: { fontSize: 20, fontWeight: '800' },
  ayuda: { fontSize: 12.5, marginTop: 4 },
  etq: { fontWeight: '800', fontSize: 14, marginTop: 20, marginBottom: 6 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14 },
  cuenta: { fontSize: 11, textAlign: 'right', marginTop: 2 },
  fila: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 10, justifyContent: 'space-between' },
  linkCaja: { borderWidth: 1, borderRadius: 12, padding: 10, marginBottom: 10 },
  chip: { borderWidth: 1, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 7 },
  codFila: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 10, padding: 10, marginBottom: 6 },
  btnSec: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 10 },
  guardar: { marginTop: 26, backgroundColor: '#1976D2', borderRadius: 12, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  guardarTxt: { color: '#fff', fontWeight: '800', fontSize: 15 },
  msg: { color: '#2e7d32', textAlign: 'center', marginTop: 10, fontWeight: '700' },
})

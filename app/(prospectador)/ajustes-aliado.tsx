// Datos de cuenta para una cuenta aliada: nombre, teléfono, modo oscuro y
// cerrar sesión. Antes esto vivía mezclado en perfil.tsx (avatares, XP,
// Valera Coins, colores de acento…) — nada de eso aplica a una cuenta
// aliada (se pidió la gamificación apagada, ver esAliado en perfil.tsx), así
// que en vez de heredar esa pantalla entera se hizo esta, chica y aparte.
// Se llega aquí con el botón "Datos de mi cuenta" de Mi agencia
// (mi-agencia-aliado.tsx), que es lo que ahora pinta la pestaña "Perfil".
import { useCallback, useState } from 'react'
import {
  View, Text, StyleSheet, ScrollView, TextInput, TouchableOpacity,
  ActivityIndicator, Platform, Alert,
} from 'react-native'
import { useFocusEffect } from 'expo-router'
import { supabase } from '../../lib/supabase'
import { getUsuarioActual } from '../../lib/sesion'
import { cerrarSesionUsuario } from '../../lib/cuentas'
import { useColors, useTheme } from '../../lib/ThemeContext'
import ToggleSwitch from '../../components/ToggleSwitch'

function alerta(msg: string) {
  if (Platform.OS === 'web') window.alert(msg)
  else Alert.alert('Aviso', msg)
}

export default function AjustesAliado() {
  const c = useColors()
  const { darkMode, toggleDarkMode } = useTheme()
  const [userId, setUserId] = useState('')
  const [email, setEmail] = useState('')
  const [nombre, setNombre] = useState('')
  const [telefono, setTelefono] = useState('')
  const [cargando, setCargando] = useState(true)
  const [guardando, setGuardando] = useState(false)

  const cargar = useCallback(async () => {
    const { data: { user } } = await getUsuarioActual()
    if (!user) { setCargando(false); return }
    setUserId(user.id)
    setEmail(user.email ?? '')
    const { data } = await supabase.from('profiles').select('nombre, telefono').eq('id', user.id).single()
    setNombre(data?.nombre ?? '')
    setTelefono(data?.telefono ?? '')
    setCargando(false)
  }, [])

  useFocusEffect(useCallback(() => { cargar() }, [cargar]))

  async function guardar() {
    if (!nombre.trim()) { alerta('El nombre es obligatorio.'); return }
    setGuardando(true)
    try {
      const { error } = await supabase.from('profiles')
        .update({ nombre: nombre.trim(), telefono: telefono.trim() || null })
        .eq('id', userId)
      if (error) throw error
      alerta('✓ Guardado')
    } catch (e: any) {
      alerta('Error: ' + (e?.message ?? 'No se pudo guardar.'))
    } finally {
      setGuardando(false)
    }
  }

  function salir() {
    const msg = '¿Cerrar sesión?'
    const confirmar = () => cerrarSesionUsuario()
    if (Platform.OS === 'web') { if (window.confirm(msg)) confirmar() }
    else Alert.alert('Cerrar sesión', msg, [{ text: 'Cancelar', style: 'cancel' }, { text: 'Cerrar sesión', style: 'destructive', onPress: confirmar }])
  }

  if (cargando) {
    return <View style={s.centro}><ActivityIndicator size="large" color={c.text} /></View>
  }

  return (
    <ScrollView style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={{ padding: 16, gap: 14 }}>
      <View style={[s.card, { backgroundColor: c.card, borderColor: c.border }]}>
        <Text style={[s.label, { color: c.textSub }]}>Correo</Text>
        <Text style={[s.valorFijo, { color: c.text }]}>{email}</Text>

        <Text style={[s.label, { color: c.textSub }]}>Nombre</Text>
        <TextInput
          style={[s.input, { backgroundColor: c.input, borderColor: c.inputBorder, color: c.inputText }]}
          value={nombre} onChangeText={setNombre} placeholder="Tu nombre" placeholderTextColor={c.placeholder}
        />

        <Text style={[s.label, { color: c.textSub }]}>Teléfono</Text>
        <TextInput
          style={[s.input, { backgroundColor: c.input, borderColor: c.inputBorder, color: c.inputText }]}
          value={telefono} onChangeText={setTelefono} placeholder="Tu teléfono" placeholderTextColor={c.placeholder}
          keyboardType="phone-pad"
        />

        <TouchableOpacity style={[s.btn, guardando && { opacity: 0.6 }]} onPress={guardar} disabled={guardando}>
          {guardando ? <ActivityIndicator color="#fff" size="small" /> : <Text style={s.btnTxt}>Guardar</Text>}
        </TouchableOpacity>
      </View>

      <View style={[s.card, s.filaToggle, { backgroundColor: c.card, borderColor: c.border }]}>
        <Text style={[s.label, { color: c.text, marginTop: 0 }]}>Modo oscuro</Text>
        <ToggleSwitch
          value={darkMode}
          onValueChange={toggleDarkMode}
          trackColor={{ false: '#ccc', true: '#5e35b1' }}
          thumbColor="#fff"
        />
      </View>

      <TouchableOpacity style={[s.btnSalir]} onPress={salir}>
        <Text style={s.btnSalirTxt}>Cerrar sesión</Text>
      </TouchableOpacity>
    </ScrollView>
  )
}

const s = StyleSheet.create({
  centro: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  card: { borderWidth: 1, borderRadius: 14, padding: 14, gap: 4 },
  filaToggle: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  label: { fontSize: 12, fontWeight: '600', marginTop: 10 },
  valorFijo: { fontSize: 14, fontWeight: '600' },
  input: { borderWidth: 1, borderRadius: 9, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, marginTop: 4 },
  btn: { backgroundColor: '#5e35b1', borderRadius: 9, paddingVertical: 11, alignItems: 'center', marginTop: 14 },
  btnTxt: { color: '#fff', fontWeight: '800', fontSize: 14 },
  btnSalir: { alignItems: 'center', paddingVertical: 12 },
  btnSalirTxt: { color: '#c0392b', fontWeight: '700', fontSize: 13.5 },
})

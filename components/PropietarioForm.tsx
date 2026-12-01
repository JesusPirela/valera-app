// El formulario de un PROPIETARIO: quién es, dónde tiene la propiedad, si la
// vende o la renta, y el enlace a su ficha en la Valera App.
//
// Vive aparte porque lo usan dos pantallas y tiene que pedir lo mismo en las
// dos: el CRM de propietarios (al agregar uno a mano o al editarlo) y la
// bandeja de campaña (al pasar un lead, para llenar lo que le falta antes de
// crearlo). Si estuviera duplicado, un campo nuevo se agregaría en un lado y
// no en el otro.
//
// El formulario NO guarda: devuelve los datos y quien lo abre decide si eso
// es un alta o una edición.
import { useEffect, useMemo, useState } from 'react'
import {
  View, Text, StyleSheet, TouchableOpacity, TextInput, ScrollView,
  ActivityIndicator, Modal, Platform, Alert,
} from 'react-native'
import { supabase } from '../lib/supabase'
import { useColors } from '../lib/ThemeContext'

export type PropiedadLigada = {
  id: string
  codigo: string | null
  titulo: string | null
  precio: number | null
  direccion: string | null
}

export type DatosPropietario = {
  nombre: string
  telefono: string
  prop_ubicacion: string | null
  prop_operacion: string | null
  propiedad_id: string | null
}

function alerta(msg: string) {
  if (Platform.OS === 'web') window.alert(msg)
  else Alert.alert('', msg)
}

export function precioBonito(n: number | null): string {
  if (n == null) return ''
  return '$' + n.toLocaleString('es-MX')
}

export default function PropietarioForm({
  titulo, inicial, propiedadInicial, bloquearPersona, guardando, onCerrar, onGuardar,
}: {
  titulo: string
  inicial: Partial<DatosPropietario>
  propiedadInicial?: PropiedadLigada | null
  /** true cuando el nombre y el teléfono ya vienen del lead y no se tocan. */
  bloquearPersona?: boolean
  guardando?: boolean
  onCerrar: () => void
  onGuardar: (datos: DatosPropietario) => void
}) {
  const c = useColors()
  const s = useMemo(() => makeStyles(c), [c])

  const [nombre, setNombre] = useState(inicial.nombre ?? '')
  const [telefono, setTelefono] = useState(inicial.telefono ?? '')
  const [ubicacion, setUbicacion] = useState(inicial.prop_ubicacion ?? '')
  const [operacion, setOperacion] = useState<string | null>(inicial.prop_operacion ?? null)
  const [ligada, setLigada] = useState<PropiedadLigada | null>(propiedadInicial ?? null)

  const [buscaProp, setBuscaProp] = useState('')
  const [resultados, setResultados] = useState<PropiedadLigada[]>([])
  const [buscando, setBuscando] = useState(false)

  // Buscador del catálogo. Se espera a que dejen de teclear: si no, cada letra
  // es una consulta a la base.
  useEffect(() => {
    const q = buscaProp.trim()
    if (q.length < 2) { setResultados([]); return }
    let vivo = true
    const t = setTimeout(async () => {
      setBuscando(true)
      const { data } = await supabase
        .from('propiedades')
        .select('id, codigo, titulo, precio, direccion')
        .or(`codigo.ilike.%${q}%,titulo.ilike.%${q}%,direccion.ilike.%${q}%`)
        .limit(8)
      if (vivo) { setResultados((data ?? []) as PropiedadLigada[]); setBuscando(false) }
    }, 350)
    return () => { vivo = false; clearTimeout(t) }
  }, [buscaProp])

  function intentarGuardar() {
    // Lo único indispensable es con qué nombre registrarlo y cómo
    // localizarlo. El resto se completa después, editando la ficha.
    if (!nombre.trim()) { alerta('El nombre completo es obligatorio.'); return }
    if (!telefono.trim()) { alerta('El teléfono es obligatorio.'); return }
    onGuardar({
      nombre: nombre.trim(),
      telefono: telefono.trim(),
      prop_ubicacion: ubicacion.trim() || null,
      prop_operacion: operacion,
      propiedad_id: ligada?.id ?? null,
    })
  }

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onCerrar}>
      <View style={s.fondo}>
        <View style={[s.hoja, { backgroundColor: c.card }]}>
          <View style={s.filaTitulo}>
            <Text style={[s.titulo, { color: c.text }]} numberOfLines={1}>{titulo}</Text>
            <TouchableOpacity onPress={onCerrar}>
              <Text style={[s.cerrar, { color: c.textMute }]}>✕</Text>
            </TouchableOpacity>
          </View>

          <ScrollView style={{ maxHeight: 440 }} keyboardShouldPersistTaps="handled">
            <Text style={[s.etiqueta, { color: c.textSub }]}>NOMBRE COMPLETO *</Text>
            <TextInput
              style={[s.campo, { backgroundColor: c.bg, borderColor: c.border, color: c.text },
                      bloquearPersona && { opacity: 0.6 }]}
              placeholder="Nombre y apellidos"
              placeholderTextColor={c.textMute}
              value={nombre}
              onChangeText={setNombre}
              editable={!bloquearPersona}
            />

            <Text style={[s.etiqueta, { color: c.textSub }]}>TELÉFONO *</Text>
            <TextInput
              style={[s.campo, { backgroundColor: c.bg, borderColor: c.border, color: c.text },
                      bloquearPersona && { opacity: 0.6 }]}
              placeholder="Teléfono a 10 dígitos"
              placeholderTextColor={c.textMute}
              value={telefono}
              onChangeText={setTelefono}
              keyboardType="phone-pad"
              editable={!bloquearPersona}
            />

            <Text style={[s.etiqueta, { color: c.textSub }]}>UBICACIÓN DEL INMUEBLE</Text>
            <TextInput
              style={[s.campo, { backgroundColor: c.bg, borderColor: c.border, color: c.text }]}
              placeholder="Colonia, fraccionamiento o dirección"
              placeholderTextColor={c.textMute}
              value={ubicacion}
              onChangeText={setUbicacion}
            />

            <Text style={[s.etiqueta, { color: c.textSub }]}>TIPO DE OPERACIÓN</Text>
            <View style={s.acciones}>
              {[['venta', 'Venta'], ['renta', 'Renta']].map(([v, txt]) => (
                <TouchableOpacity
                  key={v}
                  style={[s.btn, s.btnPlano, { borderColor: operacion === v ? '#8a5a1f' : c.border }]}
                  onPress={() => setOperacion(operacion === v ? null : v)}
                >
                  <Text style={[s.btnTxt, { color: operacion === v ? '#8a5a1f' : c.textSub }]}>{txt}</Text>
                </TouchableOpacity>
              ))}
            </View>

            <Text style={[s.etiqueta, { color: c.textSub }]}>FICHA EN VALERA APP</Text>
            {ligada ? (
              <View style={[s.enlace, { borderColor: c.border }]}>
                <Text style={[s.enlaceTxt, { color: c.text }]} numberOfLines={2}>
                  {ligada.codigo ?? ''} · {ligada.titulo ?? ''}
                </Text>
                <TouchableOpacity onPress={() => setLigada(null)}>
                  <Text style={[s.enlaceAccion, { color: '#c0392b' }]}>Desvincular</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <>
                <TextInput
                  style={[s.campo, { backgroundColor: c.bg, borderColor: c.border, color: c.text }]}
                  placeholder="Buscar en el catálogo por código, título o dirección"
                  placeholderTextColor={c.textMute}
                  value={buscaProp}
                  onChangeText={setBuscaProp}
                />
                {buscando ? <ActivityIndicator style={{ marginTop: 8 }} color="#8a5a1f" /> : null}
                {resultados.map(r => (
                  <TouchableOpacity
                    key={r.id}
                    style={[s.resultado, { borderColor: c.border }]}
                    onPress={() => { setLigada(r); setBuscaProp(''); setResultados([]) }}
                  >
                    <Text style={[s.resultadoTitulo, { color: c.text }]} numberOfLines={1}>
                      {r.codigo ?? ''} · {r.titulo ?? 'Sin título'}
                    </Text>
                    <Text style={[s.resultadoSub, { color: c.textSub }]} numberOfLines={1}>
                      {precioBonito(r.precio)} {r.direccion ? '· ' + r.direccion : ''}
                    </Text>
                  </TouchableOpacity>
                ))}
                {buscaProp.trim().length >= 2 && !buscando && resultados.length === 0 ? (
                  <Text style={[s.nota, { color: c.textMute }]}>Sin coincidencias en el catálogo.</Text>
                ) : (
                  <Text style={[s.nota, { color: c.textMute }]}>
                    Si el inmueble aún no está publicado, puede vincularse más adelante.
                  </Text>
                )}
              </>
            )}
          </ScrollView>

          <TouchableOpacity
            style={[s.btnGuardar, { backgroundColor: guardando ? c.border : '#8a5a1f' }]}
            onPress={intentarGuardar}
            disabled={!!guardando}
          >
            <Text style={[s.btnTxt, { color: '#fff', fontSize: 14 }]}>
              {guardando ? 'Guardando…' : 'Guardar'}
            </Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  )
}

function makeStyles(c: ReturnType<typeof useColors>) {
  return StyleSheet.create({
    fondo: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' },
    hoja: { borderTopLeftRadius: 18, borderTopRightRadius: 18, padding: 18, paddingBottom: 28 },
    filaTitulo: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    titulo: { flex: 1, fontSize: 17, fontWeight: '800' },
    cerrar: { fontSize: 20, paddingHorizontal: 6 },
    etiqueta: { fontSize: 11, fontWeight: '800', letterSpacing: 0.6, marginTop: 16, marginBottom: 6 },
    campo: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14 },
    acciones: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    btn: { borderRadius: 9, paddingHorizontal: 12, paddingVertical: 9 },
    btnPlano: { borderWidth: 1 },
    btnTxt: { fontSize: 12.5, fontWeight: '700' },
    enlace: {
      flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1,
      borderRadius: 9, paddingHorizontal: 10, paddingVertical: 9,
    },
    enlaceTxt: { flex: 1, fontSize: 12.5, fontWeight: '600' },
    enlaceAccion: { fontSize: 12.5, fontWeight: '800' },
    resultado: { borderWidth: 1, borderRadius: 9, padding: 10, marginTop: 8 },
    resultadoTitulo: { fontSize: 13, fontWeight: '700' },
    resultadoSub: { fontSize: 12, marginTop: 2 },
    nota: { fontSize: 12, marginTop: 8, fontStyle: 'italic', lineHeight: 16 },
    btnGuardar: { borderRadius: 10, paddingVertical: 13, alignItems: 'center', marginTop: 18 },
  })
}

// La hoja que pregunta con cuál WhatsApp se manda el mensaje.
//
// Se monta UNA sola vez, en el layout raíz, y se apunta en lib/whatsapp.ts para
// que cualquier pantalla pueda pedirla desde una función normal sin tener que
// cargar con un estado propio. El por qué de todo el asunto —y por qué el
// cuadro de Android ya no pregunta— está explicado en lib/whatsapp.ts.
//
// No se recuerda la elección a propósito: lo que se pidió es que PREGUNTE CADA
// VEZ. Recordarla volvería a crear el mismo problema que se está arreglando,
// solo que ahora dentro de la app en lugar de en los ajustes del teléfono.
import { useEffect, useState } from 'react'
import { View, Text, StyleSheet, Modal, TouchableOpacity } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useColors } from '../lib/ThemeContext'
import { legibleSobre, mezclar } from '../lib/color'
import { AppWhatsApp, PeticionWhatsApp, abrirConApp, registrarSelectorWhatsApp } from '../lib/whatsapp'

type Opcion = {
  app: AppWhatsApp
  etiqueta: string
  desc: string
  /** El verde de la marca. Se ajusta con legibleSobre antes de pintar texto. */
  marca: string
}

const OPCIONES: Opcion[] = [
  { app: 'normal',   etiqueta: 'WhatsApp',          desc: 'La cuenta personal.',           marca: '#25d366' },
  { app: 'business', etiqueta: 'WhatsApp Business', desc: 'La cuenta del negocio.',        marca: '#128c7e' },
]

export default function HojaWhatsApp() {
  const c = useColors()
  const [peticion, setPeticion] = useState<PeticionWhatsApp | null>(null)

  useEffect(() => {
    registrarSelectorWhatsApp(setPeticion)
    return () => registrarSelectorWhatsApp(null)
  }, [])

  function elegir(app: AppWhatsApp) {
    const pedida = peticion
    setPeticion(null)
    if (pedida) abrirConApp(pedida, app).catch(() => {})
  }

  return (
    <Modal
      visible={peticion !== null}
      transparent
      animationType="slide"
      statusBarTranslucent
      onRequestClose={() => setPeticion(null)}
    >
      <TouchableOpacity style={s.overlay} activeOpacity={1} onPress={() => setPeticion(null)}>
        <TouchableOpacity activeOpacity={1} onPress={() => {}}>
          <View style={[s.hoja, { backgroundColor: c.card }]}>
            <View style={s.handle} />
            <Text style={[s.titulo, { color: c.text }]}>Enviar por WhatsApp</Text>
            <Text style={[s.sub, { color: c.textSub }]}>Elige desde cuál cuenta se envía.</Text>

            <View style={{ gap: 8, marginTop: 14 }}>
              {OPCIONES.map(op => {
                // 5:1 y no 4.5: el verde de WhatsApp Business sobre la
                // tarjeta oscura daba 4.50 clavado, sin un pelo de margen, y
                // el redondeo del navegador lo dejaba del lado malo.
                const tinta = legibleSobre(op.marca, c.input, 5)
                const fondoIcono = mezclar(op.marca, c.input, 0.18)
                const tintaIcono = legibleSobre(op.marca, fondoIcono, 3)
                return (
                  <TouchableOpacity
                    key={op.app}
                    style={[s.opcion, { borderColor: c.inputBorder, backgroundColor: c.input }]}
                    onPress={() => elegir(op.app)}
                    accessibilityRole="button"
                    accessibilityLabel={`Enviar por ${op.etiqueta}`}
                  >
                    <View style={[s.chip, { backgroundColor: fondoIcono }]}>
                      <Ionicons name="logo-whatsapp" size={21} color={tintaIcono} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={[s.opTit, { color: tinta }]}>{op.etiqueta}</Text>
                      <Text style={[s.opSub, { color: c.textSub }]}>{op.desc}</Text>
                    </View>
                    <Ionicons name="chevron-forward" size={18} color={c.textSub} />
                  </TouchableOpacity>
                )
              })}
            </View>

            <Text style={[s.nota, { color: c.textSub }]}>
              Si la cuenta elegida no está instalada en este teléfono, el mensaje se abre en la
              aplicación de WhatsApp que el sistema tenga disponible.
            </Text>

            <TouchableOpacity style={s.cerrar} onPress={() => setPeticion(null)} accessibilityRole="button">
              <Text style={[s.cerrarTxt, { color: c.textSub }]}>Cancelar</Text>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </TouchableOpacity>
    </Modal>
  )
}

const s = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  hoja: { borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 18, paddingBottom: 24 },
  handle: { width: 40, height: 4, borderRadius: 2, backgroundColor: '#88888855', alignSelf: 'center', marginBottom: 12 },
  titulo: { fontSize: 18, fontWeight: '900' },
  sub: { fontSize: 12.5, marginTop: 2 },
  opcion: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    borderWidth: 1.5, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 13,
  },
  chip: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  opTit: { fontSize: 15.5, fontWeight: '800' },
  opSub: { fontSize: 12, marginTop: 1.5 },
  nota: { fontSize: 11.5, lineHeight: 16, marginTop: 12 },
  cerrar: { alignItems: 'center', paddingVertical: 12, marginTop: 2 },
  cerrarTxt: { fontSize: 14, fontWeight: '700' },
})

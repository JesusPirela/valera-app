// El formulario que arma el mensaje del grupo de citas.
//
// El orden de los campos y las traducciones a columnas viven en
// lib/mensaje-grupo-citas.ts; aquí solo está la pantalla.
//
// Dos decisiones que se notan al usarlo:
//
//  · Lo que ya está en la ficha sale relleno y en gris, sin pedir nada. Lo que
//    falta sale vacío y con el borde marcado. Si una ficha está completa, esto
//    es abrir y copiar.
//
//  · Al copiar, lo que se escribió aquí se guarda en la ficha del cliente. Sin
//    eso, el mismo cliente volvería a pedir las mismas mascotas cada vez que
//    se le agenda algo, y nadie llenaría la ficha nunca.
//
// Los botones van FUERA del ScrollView a propósito: ya pasó con el calendario
// que el contenido se comía el alto y el botón quedaba abajo del corte.
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  View, Text, StyleSheet, Modal, ScrollView, TextInput, TouchableOpacity, ActivityIndicator,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import * as Clipboard from 'expo-clipboard'
import { useColors } from '../lib/ThemeContext'
import { mezclar, legibleSobre } from '../lib/color'
import {
  OperacionCita, ValoresGrupo, ClienteParaGrupo, ContextoCita,
  camposDe, prellenar, faltantes, armarMensaje, cambiosParaElCliente,
} from '../lib/mensaje-grupo-citas'

type Props = {
  visible: boolean
  onCerrar: () => void
  operacion: OperacionCita
  /** Se puede cambiar aqui mismo: un tercio de las fichas no dice si el
   *  cliente busca renta o venta, y el mensaje es distinto para cada una. */
  onCambiarOperacion: (op: OperacionCita) => void
  cliente: ClienteParaGrupo
  contexto: ContextoCita
  /** Guarda en la ficha lo que se escribió aquí. Si falla, no pasa nada: el
   *  mensaje ya se copió, que es lo que la persona vino a hacer. */
  onGuardarCliente?: (cambios: Record<string, string | boolean | null>) => Promise<void>
  /** Guarda quién coordinó, en la cita, para no volver a preguntarlo. */
  onGuardarCoordino?: (nombre: string) => Promise<void>
}

export default function MensajeGrupoCitas({
  visible, onCerrar, operacion, onCambiarOperacion, cliente, contexto,
  onGuardarCliente, onGuardarCoordino,
}: Props) {
  const c = useColors()
  const campos = camposDe(operacion)
  const [valores, setValores] = useState<ValoresGrupo>({})
  const [copiado, setCopiado] = useState(false)
  const [guardando, setGuardando] = useState(false)
  const temporizador = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Al abrirse se vuelve a leer la ficha: entre una vez y otra pudo cambiar
  // (alguien editó al cliente, o se movió la cita de día).
  useEffect(() => {
    if (!visible) return
    setValores(prellenar(operacion, cliente, contexto))
    setCopiado(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, operacion])

  useEffect(() => () => { if (temporizador.current) clearTimeout(temporizador.current) }, [])

  const mensaje = useMemo(() => armarMensaje(operacion, valores), [operacion, valores])
  const faltan = useMemo(() => faltantes(operacion, valores), [operacion, valores])

  async function copiar() {
    if (faltan.length) return
    setGuardando(true)
    try {
      await Clipboard.setStringAsync(mensaje)
      setCopiado(true)
      if (temporizador.current) clearTimeout(temporizador.current)
      temporizador.current = setTimeout(() => setCopiado(false), 3000)

      // Que la ficha se quede con lo que se acaba de escribir.
      const cambios = cambiosParaElCliente(operacion, valores, cliente)
      if (Object.keys(cambios).length && onGuardarCliente) {
        await onGuardarCliente(cambios).catch(() => {})
      }
      const coordino = (valores.coordino ?? '').trim()
      if (coordino && coordino !== (contexto.coordino ?? '') && onGuardarCoordino) {
        await onGuardarCoordino(coordino).catch(() => {})
      }
    } catch {
      // Sin portapapeles no hay nada que hacer desde aquí; el texto sigue a la
      // vista en la caja de abajo y se puede seleccionar a mano.
    } finally {
      setGuardando(false)
    }
  }

  const acento = '#1a6470'
  // El ambar de "esto falta" esta elegido para fondo claro; sobre la tarjeta
  // oscura se queda muy por debajo del minimo legible. legibleSobre le ajusta
  // el brillo conservando el tono: 4.5:1 para el texto, 3:1 para el borde,
  // que no es texto pero tiene que distinguirse del borde normal.
  const ambar = legibleSobre('#b45309', c.card, 4.5)
  const ambarBorde = legibleSobre('#b45309', c.input, 3)
  const falta = (clave: string) => faltan.some(f => f.clave === clave)

  return (
    <Modal visible={visible} transparent animationType="slide" statusBarTranslucent onRequestClose={onCerrar}>
      <View style={s.overlay}>
        <View style={[s.hoja, { backgroundColor: c.card }]}>
          <View style={s.handle} />
          <View style={s.cabecera}>
            <View style={{ flex: 1 }}>
              <Text style={[s.titulo, { color: c.text }]}>Mensaje para el grupo</Text>
              <Text style={[s.sub, { color: c.textSub }]}>
                Cita de {operacion === 'renta' ? 'renta' : 'venta'}
                {faltan.length > 0 ? ` · faltan ${faltan.length}` : ' · listo para copiar'}
              </Text>
            </View>
            <TouchableOpacity onPress={onCerrar} style={s.cerrarX} accessibilityRole="button" accessibilityLabel="Cerrar">
              <Ionicons name="close" size={22} color={c.textSub} />
            </TouchableOpacity>
          </View>

          <View style={s.segmento}>
            {(['renta', 'venta'] as OperacionCita[]).map(op => {
              const puesto = op === operacion
              return (
                <TouchableOpacity
                  key={op}
                  style={[s.segBtn, {
                    backgroundColor: puesto ? acento : 'transparent',
                    borderColor: puesto ? acento : c.inputBorder,
                  }]}
                  onPress={() => onCambiarOperacion(op)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: puesto }}
                  accessibilityLabel={`Cita de ${op}`}
                >
                  <Text style={[s.segTxt, { color: puesto ? '#fff' : c.textSub }]}>
                    {op === 'renta' ? 'Renta' : 'Venta'}
                  </Text>
                </TouchableOpacity>
              )
            })}
          </View>

          <ScrollView style={{ flexShrink: 1 }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            {campos.map(campo => {
              const valor = valores[campo.clave] ?? ''
              // Un campo "fijo" solo se bloquea si la app DE VERDAD lo sabe.
              // Si viene vacio se deja escribir, porque si no el mensaje se
              // queda sin poder completar y el boton muerto para siempre: pasa
              // con "Prospectador" cuando el perfil no tiene nombre puesto, y
              // con "Propiedad" cuando la cita se agendo sin una.
              if (campo.fijo && valor.trim()) {
                return (
                  <View key={campo.clave} style={s.campo}>
                    <Text style={[s.etiqueta, { color: c.textSub }]}>{campo.etiqueta}</Text>
                    <View style={[s.fijo, { backgroundColor: mezclar(acento, c.card, 0.08), borderColor: c.inputBorder }]}>
                      <Text style={[s.fijoTxt, { color: c.text }]}>{valor || '—'}</Text>
                      <Ionicons name="lock-closed" size={13} color={c.textSub} />
                    </View>
                  </View>
                )
              }
              return (
                <View key={campo.clave} style={s.campo}>
                  <View style={s.etiquetaFila}>
                    <Text style={[s.etiqueta, { color: c.textSub }]}>{campo.etiqueta}</Text>
                    {campo.opcional && <Text style={[s.opcional, { color: c.textSub }]}>opcional</Text>}
                  </View>
                  <TextInput
                    style={[
                      s.input, campo.largo && s.inputLargo,
                      {
                        backgroundColor: c.input,
                        color: c.inputText,
                        borderColor: falta(campo.clave) ? ambarBorde : c.inputBorder,
                        borderWidth: falta(campo.clave) ? 1.8 : 1,
                      },
                    ]}
                    value={valor}
                    onChangeText={t => setValores(v => ({ ...v, [campo.clave]: t }))}
                    placeholder={campo.ayuda}
                    placeholderTextColor={c.placeholder}
                    multiline={campo.largo}
                    accessibilityLabel={campo.etiqueta}
                  />
                  {!!campo.opciones?.length && (
                    <View style={s.chips}>
                      {campo.opciones.map(op => {
                        const puesto = valor.trim() === op
                        return (
                          <TouchableOpacity
                            key={op}
                            style={[s.chip, {
                              borderColor: puesto ? acento : c.inputBorder,
                              backgroundColor: puesto ? mezclar(acento, c.card, 0.16) : 'transparent',
                            }]}
                            onPress={() => setValores(v => ({ ...v, [campo.clave]: puesto ? '' : op }))}
                          >
                            <Text style={[s.chipTxt, { color: puesto ? c.text : c.textSub }]}>{op}</Text>
                          </TouchableOpacity>
                        )
                      })}
                    </View>
                  )}
                </View>
              )
            })}

            <Text style={[s.etiqueta, { color: c.textSub, marginTop: 6 }]}>Así se va a ver</Text>
            <View style={[s.vista, { backgroundColor: c.input, borderColor: c.inputBorder }]}>
              <Text style={[s.vistaTxt, { color: c.text }]} selectable>{mensaje}</Text>
            </View>
          </ScrollView>

          <View style={[s.pie, { borderTopColor: c.border }]}>
            {faltan.length > 0 && (
              <Text style={[s.aviso, { color: ambar }]} numberOfLines={2}>
                Falta contestar: {faltan.map(f => f.etiqueta.toLowerCase()).join(', ')}.
              </Text>
            )}
            <TouchableOpacity
              style={[s.btnCopiar, {
                backgroundColor: copiado ? '#15803d' : acento,
                opacity: faltan.length ? 0.45 : 1,
              }]}
              onPress={copiar}
              disabled={!!faltan.length || guardando}
              accessibilityRole="button"
              accessibilityLabel="Copiar el mensaje para el grupo"
            >
              {guardando
                ? <ActivityIndicator color="#fff" />
                : (
                  <>
                    <Ionicons name={copiado ? 'checkmark' : 'copy-outline'} size={17} color="#fff" />
                    <Text style={s.btnCopiarTxt}>{copiado ? 'Copiado' : 'Copiar mensaje'}</Text>
                  </>
                )}
            </TouchableOpacity>
            {copiado && (
              <Text style={[s.pegalo, { color: c.textSub }]}>
                Pégalo en el grupo de citas.
              </Text>
            )}
          </View>
        </View>
      </View>
    </Modal>
  )
}

const s = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  hoja: { borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingHorizontal: 18, paddingTop: 10, paddingBottom: 18, maxHeight: '92%' },
  handle: { width: 40, height: 4, borderRadius: 2, backgroundColor: '#88888855', alignSelf: 'center', marginBottom: 10 },
  cabecera: { flexDirection: 'row', alignItems: 'flex-start', marginBottom: 12 },
  titulo: { fontSize: 18, fontWeight: '900' },
  sub: { fontSize: 12.5, marginTop: 2 },
  cerrarX: { padding: 4, marginTop: -2 },
  segmento: { flexDirection: 'row', gap: 8, marginBottom: 14 },
  segBtn: { flex: 1, borderWidth: 1.4, borderRadius: 10, paddingVertical: 9, alignItems: 'center' },
  segTxt: { fontSize: 13.5, fontWeight: '800' },
  campo: { marginBottom: 12 },
  etiquetaFila: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  etiqueta: { fontSize: 11.5, fontWeight: '800', letterSpacing: 0.3, marginBottom: 5, textTransform: 'uppercase' },
  opcional: { fontSize: 10.5, fontWeight: '600', marginBottom: 5 },
  fijo: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 11,
  },
  fijoTxt: { flex: 1, fontSize: 14, fontWeight: '600' },
  input: { borderRadius: 10, paddingHorizontal: 12, paddingVertical: 11, fontSize: 14 },
  inputLargo: { minHeight: 64, textAlignVertical: 'top' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginTop: 7 },
  chip: { borderWidth: 1.4, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 },
  chipTxt: { fontSize: 12.5, fontWeight: '700' },
  vista: { borderWidth: 1, borderRadius: 12, padding: 13, marginBottom: 6 },
  vistaTxt: { fontSize: 13, lineHeight: 20 },
  pie: { borderTopWidth: 1, marginTop: 10, paddingTop: 12 },
  aviso: { fontSize: 12, fontWeight: '600', marginBottom: 9 },
  btnCopiar: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    borderRadius: 12, paddingVertical: 14,
  },
  btnCopiarTxt: { color: '#fff', fontSize: 15, fontWeight: '800' },
  pegalo: { fontSize: 12, textAlign: 'center', marginTop: 8, fontWeight: '600' },
})

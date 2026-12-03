// El estado de seguimiento de un cliente: un chip que se toca y se cambia.
//
// Historia corta, porque explica por qué quedó así: primero fue una fila de
// chips numerados (parecía línea del tiempo), después un embudo que se iba
// cerrando, después un botón enorme con el número de etapa, y al final ese
// botón enorme vivía al fondo de la ficha repitiendo un color que el
// encabezado ya estaba mostrando.
//
// Ahora es una franja al pie del encabezado. El encabezado ya está pintado
// del color del estado, así que el estado ya se está diciendo; la franja solo
// lo pone en palabras y deja cambiarlo.
//
// SIN NÚMEROS Y SIN PUNTOS. El número hacía pensar que es un proceso de diez
// pasos por el que se avanza, y no lo es: un cliente está en un estado y ya.
// Los puntos de color que los sustituyeron tampoco aportaban, porque la lista
// ya pinta cada opción de su color. Lo único que distingue un estado de otro
// es el COLOR.
import { useState } from 'react'
import { View, Text, TouchableOpacity, ActivityIndicator, Modal, ScrollView } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useColors } from '../lib/ThemeContext'
import { legibleSobre } from '../lib/color'

type Estado = { label: string; color: string; bg: string }

export default function SelectorEtapa({
  etapas, estados, valor, onCambiar, deshabilitado = false,
}: {
  /** Los estados, en el orden en que se listan. No es un orden a recorrer. */
  etapas: string[]
  /** Clave → etiqueta y color. */
  estados: Record<string, Estado>
  valor: string | null | undefined
  /** Si se pasa, el chip abre la lista y cambia el estado. */
  onCambiar?: (etapa: string) => Promise<void> | void
  deshabilitado?: boolean
}) {
  const c = useColors()
  const [abierto, setAbierto] = useState(false)
  const [guardando, setGuardando] = useState<string | null>(null)

  const info = (e: string | null | undefined): Estado =>
    (e && estados[e]) || { label: e || 'Sin estado', color: '#1a6470', bg: '#e6eff1' }

  const actual = info(valor)
  const sePuede = !!onCambiar && !deshabilitado

  async function elegir(etapa: string) {
    if (!onCambiar || etapa === valor) { setAbierto(false); return }
    setGuardando(etapa)
    try { await onCambiar(etapa) } finally {
      setGuardando(null)
      setAbierto(false)
    }
  }

  return (
    <>
      {/* ── La franja del estado ──
          Ni chip ni recuadro flotante: una FRANJA de ancho completo al pie del
          encabezado, con el rótulo a la izquierda y la flecha hasta la
          derecha. Es la fila de ajustes de toda la vida —la que usan iOS,
          Android y cualquier CRM para una propiedad que se elige de una
          lista— y por eso se entiende sin que nadie la explique: una franja
          que cruza la pantalla entera con una flecha al final se lee como
          "aquí se abre algo".

          Los intentos anteriores fallaron por lo mismo: un recuadro con borde
          y sombra flotando en medio del encabezado parece una etiqueta
          decorada, no un control. Aquí el control ES el borde inferior del
          encabezado.

          SIN velo propio: el encabezado que la contiene ya viene oscurecido
          un 18%, y ponerle otro velo encima hacía un escalón de color que se
          veía como si fueran dos colores distintos. Lo único que separa la
          franja del resto es la línea de arriba. */}
      <TouchableOpacity
        activeOpacity={sePuede ? 0.75 : 1}
        onPress={() => sePuede && setAbierto(true)}
        disabled={!sePuede}
        accessibilityRole="button"
        accessibilityLabel={`Estado de seguimiento: ${actual.label}${sePuede ? '. Toca para cambiarlo' : ''}`}
        style={{
          flexDirection: 'row', alignItems: 'center', gap: 12,
          alignSelf: 'stretch', minHeight: 52,
          paddingHorizontal: 16, paddingVertical: 8,
          borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.3)',
        }}
      >
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={{
            color: '#fff', fontSize: 9.5, fontWeight: '800',
            letterSpacing: 0.9, opacity: 0.9, marginBottom: 1,
          }}>
            ESTADO DE SEGUIMIENTO
          </Text>
          <Text style={{ color: '#fff', fontSize: 16, fontWeight: '800' }} numberOfLines={1}>
            {actual.label}
          </Text>
        </View>
        {sePuede ? <Ionicons name="chevron-down" size={22} color="#fff" /> : null}
      </TouchableOpacity>

      {/* ── La lista, en un cuadro ──
          En un cuadro y no colgando del chip: el chip vive dentro del
          encabezado y una lista desplegada ahí se recortaría contra el borde.
          Además es como se edita ya todo lo demás de la ficha. */}
      <Modal visible={abierto} transparent animationType="fade" onRequestClose={() => setAbierto(false)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'center', padding: 22 }}>
          <View style={{
            width: '100%', maxWidth: 430, alignSelf: 'center',
            borderRadius: 18, padding: 18, backgroundColor: c.card,
          }}>
            <Text style={{ fontSize: 16, fontWeight: '800', color: c.text, marginBottom: 10 }}>
              Estado de seguimiento
            </Text>

            <ScrollView style={{ maxHeight: 400 }}>
              {etapas.map((e, i) => {
                const it = info(e)
                const esta = e === valor
                const cargando = guardando === e
                // Los once colores se eligieron para fondo blanco; sobre la
                // tarjeta oscura hay que subirles el brillo o no se leen.
                // legibleSobre() lo calcula: 4.5:1 para el texto y 3:1 para la
                // barra, que es un elemento gráfico y no texto.
                const tinta = legibleSobre(it.color, c.card, 4.5)
                const barra = legibleSobre(it.color, c.card, 3)
                return (
                  <TouchableOpacity
                    key={e}
                    activeOpacity={0.7}
                    disabled={!!guardando}
                    onPress={() => elegir(e)}
                    style={{
                      flexDirection: 'row', alignItems: 'center', gap: 11,
                      paddingVertical: 12, paddingRight: 12,
                      borderTopWidth: i === 0 ? 0 : 1, borderTopColor: c.divider,
                      opacity: guardando && !cargando ? 0.45 : 1,
                    }}
                  >
                    {/* Solo el color: una barra. Ni número ni punto. */}
                    <View style={{ width: 5, height: 24, borderRadius: 3, backgroundColor: barra }} />
                    <Text
                      style={{ flex: 1, fontSize: 15, fontWeight: esta ? '800' : '600', color: esta ? tinta : c.text }}
                      numberOfLines={1}
                    >
                      {it.label}
                    </Text>
                    {cargando
                      ? <ActivityIndicator size="small" color={tinta} />
                      : esta
                        ? <Ionicons name="checkmark-circle" size={19} color={tinta} />
                        : null}
                  </TouchableOpacity>
                )
              })}
            </ScrollView>

            <TouchableOpacity
              style={{ alignItems: 'center', paddingVertical: 12, marginTop: 4 }}
              onPress={() => setAbierto(false)}
              disabled={!!guardando}
            >
              <Text style={{ fontSize: 15, fontWeight: '800', color: c.textSub }}>Cancelar</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </>
  )
}

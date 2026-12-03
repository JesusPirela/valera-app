// El estado de seguimiento de un cliente: una insignia en el encabezado y un
// selector para cambiarla.
//
// POR QUÉ ASÍ, que es lo que costó varios intentos:
//
// El encabezado está pintado del color del estado. Suena bien hasta que se
// nota el efecto secundario: si el color ES el fondo, la insignia pierde su
// identidad —no hay nada que "sea" del color, todo lo es— y lo que queda es un
// bloque grande de color plano con texto blanco encima. Eso es justo lo que se
// lee como hecho a la carrera.
//
// La salida es la de cualquier CRM serio (Salesforce, HubSpot, Linear): el
// estado se muestra como un TOKEN sobre una superficie clara —punto de color
// más etiqueta en ese mismo color— y el color del fondo pasa a ser contexto,
// no protagonista. Ahí la insignia vuelve a leerse como insignia.
//
// Y sin números ni puntos de relleno: un cliente está en un estado, no "avanza
// del 2 al 3".
import { useMemo, useState } from 'react'
import {
  View, Text, TouchableOpacity, ActivityIndicator, Modal, ScrollView, TextInput, Platform,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useColors } from '../lib/ThemeContext'
import { legibleSobre } from '../lib/color'

type Estado = { label: string; color: string; bg: string }

/** La superficie clara sobre la que vive el token dentro del encabezado. */
const SUPERFICIE = '#f7f8f9'

const sinTildes = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

export default function SelectorEtapa({
  etapas, estados, valor, onCambiar, deshabilitado = false, cerrados,
}: {
  /** Los estados, en el orden en que se listan. No es un orden a recorrer. */
  etapas: string[]
  /** Clave → etiqueta y color. */
  estados: Record<string, Estado>
  valor: string | null | undefined
  /** Si se pasa, la franja abre el selector y cambia el estado. */
  onCambiar?: (etapa: string) => Promise<void> | void
  deshabilitado?: boolean
  /** Cuáles ya no se trabajan, para separarlos en la lista. */
  cerrados?: Set<string>
}) {
  const c = useColors()
  const [abierto, setAbierto] = useState(false)
  const [guardando, setGuardando] = useState<string | null>(null)
  const [filtro, setFiltro] = useState('')

  const info = (e: string | null | undefined): Estado =>
    (e && estados[e]) || { label: e || 'Sin estado', color: '#1a6470', bg: '#e6eff1' }

  const actual = info(valor)
  const sePuede = !!onCambiar && !deshabilitado

  // Los once colores se eligieron para fondo blanco; aun así se comprueban,
  // porque uno nuevo puede no cumplir y aquí el token depende de que cumpla.
  const tintaToken = legibleSobre(actual.color, SUPERFICIE, 4.5)

  // Dos bloques —en seguimiento y cerrados— en vez de once opciones seguidas.
  // No es un orden que se recorra: es si la ficha sigue viva o ya se cerró.
  const grupos = useMemo(() => {
    const q = sinTildes(filtro.trim())
    const etiqueta = (e: string) => (estados[e]?.label ?? e)
    const pasa = (e: string) => !q || sinTildes(etiqueta(e)).includes(q)
    const vivos = etapas.filter(e => !cerrados?.has(e) && pasa(e))
    const fin = etapas.filter(e => cerrados?.has(e) && pasa(e))
    return [
      { titulo: 'En seguimiento', items: vivos },
      { titulo: 'Cerrados', items: fin },
    ].filter(g => g.items.length > 0)
  }, [etapas, estados, filtro, cerrados])

  const hayBuscador = etapas.length >= 10

  function cerrar() {
    setAbierto(false)
    setFiltro('')
  }

  async function elegir(etapa: string) {
    if (!onCambiar || etapa === valor) { cerrar(); return }
    setGuardando(etapa)
    try { await onCambiar(etapa) } finally {
      setGuardando(null)
      cerrar()
    }
  }

  return (
    <>
      {/* ── La franja del encabezado ──
          De ancho completo y con la flecha hasta la derecha: es la fila de
          ajustes de siempre, la que todo el mundo sabe que se toca. Lo que
          cambió es que el estado ya no es texto blanco suelto sino un token
          sobre superficie clara, que es lo que le da aire de CRM. */}
      <TouchableOpacity
        activeOpacity={sePuede ? 0.75 : 1}
        onPress={() => sePuede && setAbierto(true)}
        disabled={!sePuede}
        accessibilityRole="button"
        accessibilityLabel={`Estado de seguimiento: ${actual.label}${sePuede ? '. Toca para cambiarlo' : ''}`}
        style={{
          flexDirection: 'row', alignItems: 'center', gap: 10,
          alignSelf: 'stretch', minHeight: 56,
          paddingHorizontal: 16, paddingVertical: 9,
          borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.3)',
        }}
      >
        <Text style={{
          color: '#fff', fontSize: 10, fontWeight: '800',
          letterSpacing: 1, opacity: 0.92, flexShrink: 1,
        }} numberOfLines={1}>
          ESTADO
        </Text>

        {/* La flecha va PEGADA al token, no en la esquina derecha: separada
            por media pantalla deja de leerse como parte del mismo control y
            parece un adorno del borde. El hueco sobrante se va al final. */}
        <View style={{
          flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1, minWidth: 0,
        }}>
          <View style={{
            flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1, minWidth: 0,
            backgroundColor: SUPERFICIE, borderRadius: 999,
            paddingLeft: 12, paddingRight: 14, paddingVertical: 8,
          }}>
            <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: tintaToken }} />
            <Text style={{ color: tintaToken, fontSize: 17, fontWeight: '800', flexShrink: 1 }} numberOfLines={1}>
              {actual.label}
            </Text>
          </View>
          {sePuede ? <Ionicons name="chevron-down" size={20} color="rgba(255,255,255,0.95)" /> : null}
        </View>

        <View style={{ flex: 1 }} />
      </TouchableOpacity>

      {/* ── El selector ──
          Cabecera con título y el estado de ahora, buscador cuando la lista es
          larga, opciones agrupadas con su punto de color, y la puesta marcada
          con un "ACTUAL". */}
      <Modal visible={abierto} transparent animationType="fade" onRequestClose={cerrar}>
        <View style={{ flex: 1, backgroundColor: 'rgba(8,12,18,0.6)', justifyContent: 'center', padding: 20 }}>
          <View style={{
            width: '100%', maxWidth: 440, maxHeight: '86%', alignSelf: 'center',
            borderRadius: 20, backgroundColor: c.card, overflow: 'hidden',
            borderWidth: 1, borderColor: c.border,
            shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 26,
            shadowOffset: { width: 0, height: 12 }, elevation: 12,
          }}>
            <View style={{
              paddingHorizontal: 18, paddingTop: 17, paddingBottom: 13,
              borderBottomWidth: 1, borderBottomColor: c.border,
            }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={{ fontSize: 16.5, fontWeight: '800', color: c.text }}>
                    Estado de seguimiento
                  </Text>
                  <Text style={{ fontSize: 12.5, color: c.textSub, marginTop: 2 }} numberOfLines={1}>
                    Ahora: {actual.label}
                  </Text>
                </View>
                <TouchableOpacity
                  onPress={cerrar}
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                  accessibilityLabel="Cerrar"
                >
                  <Ionicons name="close" size={22} color={c.textMute} />
                </TouchableOpacity>
              </View>

              {hayBuscador ? (
                <View style={{
                  flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12,
                  borderWidth: 1, borderColor: c.border, backgroundColor: c.bg,
                  borderRadius: 11, paddingHorizontal: 11,
                }}>
                  <Ionicons name="search" size={15} color={c.textMute} />
                  <TextInput
                    style={[
                      { flex: 1, color: c.text, fontSize: 14.5, paddingVertical: 10 },
                      Platform.OS === 'web' ? ({ outlineStyle: 'none' } as any) : null,
                    ]}
                    value={filtro}
                    onChangeText={setFiltro}
                    placeholder="Buscar un estado…"
                    placeholderTextColor={c.textMute}
                  />
                  {filtro ? (
                    <TouchableOpacity onPress={() => setFiltro('')} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                      <Ionicons name="close-circle" size={16} color={c.textMute} />
                    </TouchableOpacity>
                  ) : null}
                </View>
              ) : null}
            </View>

            <ScrollView style={{ maxHeight: 420 }} keyboardShouldPersistTaps="handled">
              {grupos.length === 0 ? (
                <Text style={{ color: c.textSub, fontSize: 14, padding: 20, textAlign: 'center' }}>
                  Ningún estado se llama así.
                </Text>
              ) : grupos.map(g => (
                <View key={g.titulo}>
                  {/* `textSub` y no `textMute`: el tenue mide 2.56:1 sobre la
                      tarjeta clara y a 10.5 px se pide 4.5:1. */}
                  <Text style={{
                    fontSize: 10.5, fontWeight: '800', letterSpacing: 0.9,
                    color: c.textSub, paddingHorizontal: 18, paddingTop: 14, paddingBottom: 6,
                  }}>
                    {g.titulo.toUpperCase()}
                  </Text>
                  {g.items.map(e => {
                    const it = info(e)
                    const esta = e === valor
                    const cargando = guardando === e
                    // 4.5:1 para el texto y 3:1 para el punto, que es un
                    // elemento gráfico. Sobre la tarjeta oscura los colores
                    // originales no se leen, así que se recalculan.
                    const tinta = legibleSobre(it.color, c.card, 4.5)
                    const punto = legibleSobre(it.color, c.card, 3)
                    return (
                      <TouchableOpacity
                        key={e}
                        activeOpacity={0.6}
                        disabled={!!guardando}
                        onPress={() => elegir(e)}
                        accessibilityRole="button"
                        accessibilityState={{ selected: esta }}
                        style={{
                          flexDirection: 'row', alignItems: 'center', gap: 11,
                          minHeight: 48, paddingHorizontal: 18, paddingVertical: 11,
                          backgroundColor: esta ? punto + '1a' : 'transparent',
                          opacity: guardando && !cargando ? 0.4 : 1,
                        }}
                      >
                        <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: punto }} />
                        <Text
                          style={{ flex: 1, fontSize: 15, fontWeight: esta ? '800' : '600', color: esta ? tinta : c.text }}
                          numberOfLines={1}
                        >
                          {it.label}
                        </Text>
                        {cargando ? (
                          <ActivityIndicator size="small" color={tinta} />
                        ) : esta ? (
                          <View style={{ backgroundColor: punto, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3 }}>
                            <Text style={{ color: '#fff', fontSize: 10, fontWeight: '800', letterSpacing: 0.4 }}>ACTUAL</Text>
                          </View>
                        ) : null}
                      </TouchableOpacity>
                    )
                  })}
                </View>
              ))}
              <View style={{ height: 10 }} />
            </ScrollView>
          </View>
        </View>
      </Modal>
    </>
  )
}

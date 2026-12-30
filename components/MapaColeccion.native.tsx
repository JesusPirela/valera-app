import { useRef } from 'react'
import { View, Text } from 'react-native'
import MapView, { Marker } from 'react-native-maps'
import { agruparPuntos, type PropsMapaColeccion } from './MapaColeccion.tipos'

// Mapa de la colección (celular), mismo proveedor que PropMapa.native.
export default function MapaColeccion({ puntos, elegidos, onElegir, height = 280 }: PropsMapaColeccion) {
  const mapRef = useRef<MapView>(null)
  const lats = puntos.map(p => p.lat), lngs = puntos.map(p => p.lng)
  const [a, b, o, e] = [Math.min(...lats), Math.max(...lats), Math.min(...lngs), Math.max(...lngs)]
  return (
    <View style={{ height, borderRadius: 14, overflow: 'hidden' }}>
      <MapView
        ref={mapRef} provider="google" style={{ flex: 1 }} rotateEnabled={false} pitchEnabled={false}
        initialRegion={{
          latitude: (a + b) / 2, longitude: (o + e) / 2,
          latitudeDelta: Math.max((b - a) * 1.5, 0.03), longitudeDelta: Math.max((e - o) * 1.5, 0.03),
        }}
      >
        {agruparPuntos(puntos).map(g => {
          const sel = g.ids.some(i => elegidos.includes(i))
          return (
            <Marker key={`${g.clave}-${sel}-${g.favorito}`} coordinate={{ latitude: g.lat, longitude: g.lng }} onPress={() => onElegir(g.ids)} zIndex={sel ? 10 : 1}>
              <View style={{ backgroundColor: sel ? '#0f2b30' : g.favorito ? '#e11d48' : '#1a6470', borderRadius: 14, borderWidth: 2, borderColor: '#fff', paddingHorizontal: 9, paddingVertical: 5 }}>
                <Text style={{ color: '#fff', fontWeight: '700', fontSize: 12.5 }}>{g.favorito ? '♥ ' : ''}{g.etiqueta}</Text>
              </View>
            </Marker>
          )
        })}
      </MapView>
    </View>
  )
}

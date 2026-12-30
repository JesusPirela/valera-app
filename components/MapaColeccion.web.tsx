import { useEffect, useRef, useState } from 'react'
import { View, Text } from 'react-native'
import { agruparPuntos, type PropsMapaColeccion } from './MapaColeccion.tipos'

// Mapa de la colección (web) con Leaflet + OpenStreetMap. Como PropMapa: no se
// mueve hasta que lo tocan, para no robarse el scroll de la página.
export default function MapaColeccion({ puntos, elegidos, onElegir, height = 280 }: PropsMapaColeccion) {
  const cajaRef = useRef<any>(null)
  const mapRef = useRef<any>(null)
  const capaRef = useRef<any>(null)
  const elegirRef = useRef(onElegir)
  elegirRef.current = onElegir
  const [listo, setListo] = useState(false)
  const [activo, setActivo] = useState(false)
  const [falla, setFalla] = useState(false)

  useEffect(() => {
    let vivo = true
    let limpiar = () => {}
    if (!document.getElementById('leaflet-css')) {
      const l = document.createElement('link')
      l.id = 'leaflet-css'; l.rel = 'stylesheet'
      l.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css'
      document.head.appendChild(l)
    }
    const init = () => {
      const L = (window as any).L
      const el = cajaRef.current as HTMLElement | null
      if (!vivo || !L || !el || mapRef.current) return
      const map = L.map(el, { scrollWheelZoom: false, dragging: false })
      map.attributionControl.setPrefix(false)
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map)
      mapRef.current = map
      capaRef.current = L.layerGroup().addTo(map)
      const mover = (si: boolean) => {
        map.scrollWheelZoom[si ? 'enable' : 'disable'](); map.dragging[si ? 'enable' : 'disable'](); setActivo(si)
      }
      const alTocar = () => mover(true)
      const afuera = (e: MouseEvent) => { if (!el.contains(e.target as Node)) mover(false) }
      el.addEventListener('click', alTocar)
      document.addEventListener('click', afuera, true)
      limpiar = () => { el.removeEventListener('click', alTocar); document.removeEventListener('click', afuera, true) }
      setListo(true)
    }
    let s = document.getElementById('leaflet-js') as HTMLScriptElement | null
    const mal = () => { if (vivo) setFalla(true) }
    if ((window as any).L) init()
    else {
      if (!s) {
        s = document.createElement('script')
        s.id = 'leaflet-js'; s.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js'
        document.head.appendChild(s)
      }
      s.addEventListener('load', init); s.addEventListener('error', mal)
    }
    return () => {
      vivo = false
      s?.removeEventListener('load', init); s?.removeEventListener('error', mal)
      limpiar()
      mapRef.current?.remove(); mapRef.current = null
    }
  }, [])

  // Encuadre: solo cuando cambian las propiedades, no al marcar una favorita.
  const lugares = puntos.map(p => `${p.id}:${p.lat},${p.lng}`).join('|')
  useEffect(() => {
    const map = mapRef.current
    if (!listo || !map || !puntos.length) return
    map.invalidateSize()
    map.fitBounds(puntos.map(p => [p.lat, p.lng]), { padding: [46, 46], maxZoom: 14, animate: false })
  }, [listo, lugares])

  const marcados = elegidos.join('|')
  const favoritos = puntos.filter(p => p.favorito).map(p => p.id).join('|')
  useEffect(() => {
    const L = (window as any).L
    if (!listo || !capaRef.current) return
    capaRef.current.clearLayers()
    for (const g of agruparPuntos(puntos)) {
      const sel = g.ids.some(i => elegidos.includes(i))
      const fondo = sel ? '#0f2b30' : g.favorito ? '#e11d48' : '#1a6470'
      // La etiqueta solo lleva números: nada de la ficha entra como HTML.
      const icon = L.divIcon({
        className: '', iconSize: [0, 0],
        html: `<div style="position:absolute;transform:translate(-50%,-100%);background:${fondo};color:#fff;font:700 12.5px sans-serif;white-space:nowrap;padding:6px 10px;border-radius:14px;border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.35)">${g.favorito ? '♥ ' : ''}${g.etiqueta}</div>`,
      })
      L.marker([g.lat, g.lng], { icon, zIndexOffset: sel ? 1000 : 0, title: g.etiqueta })
        .on('click', () => elegirRef.current(g.ids)).addTo(capaRef.current)
    }
  }, [listo, lugares, marcados, favoritos])

  if (falla) return null
  return (
    <View style={{ width: '100%', height, borderRadius: 14, overflow: 'hidden', backgroundColor: '#dde8ee', isolation: 'isolate', zIndex: 0 } as any}>
      <View ref={cajaRef} style={{ width: '100%', height } as any} />
      {listo && !activo ? (
        <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, bottom: 8, alignItems: 'center', zIndex: 1000 } as any}>
          <Text style={{ color: '#fff', backgroundColor: 'rgba(0,0,0,0.6)', fontSize: 11.5, fontWeight: '700', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8, overflow: 'hidden' }}>
            Toca el mapa para moverlo
          </Text>
        </View>
      ) : null}
    </View>
  )
}

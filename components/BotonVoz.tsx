// Micrófono del buscador. En la web graba y manda el audio a transcribir; se
// toca para empezar y otra vez para terminar (se corta solo a los 15 s).
//
// La app del celular todavía no trae grabador (haría falta una versión nueva en
// las tiendas): ahí `onSinGrabadora` abre el teclado, que ya tiene su micrófono.
import { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Platform, StyleSheet, Text, TouchableOpacity } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { supabase } from '../lib/supabase'

const MAX_S = 15

type Props = {
  color: string
  onTexto: (texto: string) => void
  onAviso: (mensaje: string | null) => void
  onSinGrabadora: () => void
}

export default function BotonVoz({ color, onTexto, onAviso, onSinGrabadora }: Props) {
  const [estado, setEstado] = useState<'listo' | 'grabando' | 'pensando'>('listo')
  const [seg, setSeg] = useState(0)
  const rec = useRef<any>(null)
  const vivo = useRef(true)
  const ocupado = useRef(false)
  const reloj = useRef<ReturnType<typeof setInterval> | null>(null)

  const soltar = () => {
    if (reloj.current) { clearInterval(reloj.current); reloj.current = null }
    rec.current?.stream?.getTracks?.().forEach((t: any) => t.stop())
    rec.current = null
  }
  useEffect(() => {
    vivo.current = true
    return () => { vivo.current = false; soltar() }
  }, [])

  async function empezar() {
    const nav = Platform.OS === 'web' ? (globalThis as any).navigator : null
    const MR = (globalThis as any).MediaRecorder
    if (!nav?.mediaDevices?.getUserMedia || !MR) { onSinGrabadora(); return }
    if (ocupado.current) return
    ocupado.current = true
    onAviso(null)
    try {
      const stream = await nav.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
      if (!vivo.current) { stream.getTracks().forEach((t: any) => t.stop()); return }
      const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find(m => MR.isTypeSupported?.(m))
      const r = new MR(stream, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: 32000 })
      const trozos: any[] = []
      const inicio = Date.now()
      r.ondataavailable = (e: any) => { if (e.data?.size) trozos.push(e.data) }
      r.onstop = () => {
        const tipo = r.mimeType || mime || 'audio/webm'
        soltar()
        if (!vivo.current) return
        if (Date.now() - inicio < 700) {
          setEstado('listo')
          onAviso('Fue muy corto. Toca el micrófono, di lo que buscas y tócalo otra vez al terminar.')
          return
        }
        transcribir(new Blob(trozos, { type: tipo }))
      }
      rec.current = r
      r.start()
      setSeg(0)
      setEstado('grabando')
      reloj.current = setInterval(() => {
        const s = Math.floor((Date.now() - inicio) / 1000)
        setSeg(s)
        if (s >= MAX_S) parar()
      }, 250)
    } catch (e: any) {
      soltar()
      if (!vivo.current) return
      setEstado('listo')
      onAviso(e?.name === 'NotAllowedError'
        ? 'El navegador no tiene permiso para usar el micrófono. Actívalo en el candado, junto a la dirección de la página.'
        : e?.name === 'NotFoundError' ? 'No encontré un micrófono en este equipo.' : 'No se pudo abrir el micrófono. Intenta de nuevo.')
    } finally { ocupado.current = false }
  }

  function parar() {
    if (reloj.current) { clearInterval(reloj.current); reloj.current = null }
    if (rec.current?.state === 'recording') rec.current.stop()
  }

  async function transcribir(audio: Blob) {
    setEstado('pensando')
    try {
      const { data, error } = await supabase.functions.invoke('transcribir-busqueda', {
        body: audio, headers: { 'Content-Type': audio.type || 'audio/webm' },
      })
      if (!vivo.current) return
      if (error) {
        const cuerpo = await (error as any)?.context?.json?.().catch(() => null)
        onAviso(cuerpo?.error || 'No se pudo escuchar. Intenta de nuevo o escríbelo.')
      } else if (!data?.texto) onAviso('No se oyó nada. Acércate al micrófono e intenta de nuevo.')
      else onTexto(data.texto)
    } catch {
      if (vivo.current) onAviso('No se pudo escuchar. Revisa tu internet e intenta de nuevo.')
    } finally { if (vivo.current) setEstado('listo') }
  }

  const grabando = estado === 'grabando'
  return (
    <TouchableOpacity
      style={[st.btn, grabando && st.grabando]}
      onPress={grabando ? parar : empezar}
      disabled={estado === 'pensando'}
      hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
      accessibilityRole="button"
      accessibilityLabel={grabando ? 'Terminar de grabar' : 'Buscar con la voz'}
    >
      {estado === 'pensando' ? <ActivityIndicator size="small" color={color} />
        : grabando ? <><Ionicons name="stop" size={15} color="#fff" /><Text style={st.seg}>{seg}s</Text></>
        : <Ionicons name="mic" size={20} color={color} />}
    </TouchableOpacity>
  )
}

const st = StyleSheet.create({
  btn: { minWidth: 34, height: 34, borderRadius: 17, flexDirection: 'row', gap: 4, alignItems: 'center', justifyContent: 'center', marginLeft: 4 },
  grabando: { backgroundColor: '#d64545', paddingHorizontal: 11 },
  seg: { color: '#fff', fontSize: 12.5, fontWeight: '800', fontVariant: ['tabular-nums'] },
})

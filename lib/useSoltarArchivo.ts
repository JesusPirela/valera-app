// Arrastrar y soltar un archivo sobre un botón (solo web).
//
// Los botones de "subir video" solo abrían el selector; arrastrar un video
// encima no hacía nada (o el navegador abría el video en otra pestaña).
// Uso:  const zona = useSoltarArchivo(f => usarVideo(...), 'video/')
//       <View ref={zona.ref}> … {zona.encima && 'Suelta aquí'} </View>

import { useEffect, useRef, useState } from 'react'
import { Alert, Platform } from 'react-native'

export function useSoltarArchivo(onArchivo: (f: File) => void, acepta = 'video/', activo = true) {
  // Ref de función: si el botón aparece después (en un modal), se conecta entonces.
  const [nodo, setNodo] = useState<any>(null)
  const [encima, setEncima] = useState(false)
  const cb = useRef(onArchivo)
  cb.current = onArchivo

  useEffect(() => {
    if (Platform.OS !== 'web' || !activo || typeof window === 'undefined') return
    const el: HTMLElement | null = nodo
    if (!el || typeof el.addEventListener !== 'function') return

    let contador = 0   // dragenter/leave se disparan también en los hijos
    const entrar = (e: DragEvent) => { e.preventDefault(); contador++; setEncima(true) }
    const sobre = (e: DragEvent) => { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy' }
    const salir = () => { contador = Math.max(0, contador - 1); if (!contador) setEncima(false) }
    const soltar = (e: DragEvent) => {
      e.preventDefault(); e.stopPropagation(); contador = 0; setEncima(false)
      const f = e.dataTransfer?.files?.[0]
      if (!f) return
      if (acepta && !f.type.startsWith(acepta)) {
        const msg = acepta === 'video/' ? 'Ese archivo no es un video.' : 'Ese tipo de archivo no se acepta aquí.'
        if (Platform.OS === 'web') window.alert(msg); else Alert.alert(msg)
        return
      }
      cb.current(f)
    }
    // Fuera de la zona: que el navegador no abra el archivo en otra pestaña.
    const evitarAbrir = (e: DragEvent) => { if (e.dataTransfer?.types?.includes('Files')) e.preventDefault() }

    el.addEventListener('dragenter', entrar)
    el.addEventListener('dragover', sobre)
    el.addEventListener('dragleave', salir)
    el.addEventListener('drop', soltar)
    window.addEventListener('dragover', evitarAbrir)
    window.addEventListener('drop', evitarAbrir)
    return () => {
      el.removeEventListener('dragenter', entrar)
      el.removeEventListener('dragover', sobre)
      el.removeEventListener('dragleave', salir)
      el.removeEventListener('drop', soltar)
      window.removeEventListener('dragover', evitarAbrir)
      window.removeEventListener('drop', evitarAbrir)
    }
  }, [nodo, acepta, activo])

  return { ref: setNodo, encima }
}

/** Un File soltado, con la forma que devuelven los selectores de Expo en web. */
export function archivoComoAsset(f: File) {
  return { uri: URL.createObjectURL(f), name: f.name, mimeType: f.type || 'video/mp4', size: f.size, file: f }
}

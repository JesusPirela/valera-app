// Grabadora del celular para el micrófono del buscador (en la web graba el
// navegador, ver components/BotonVoz.tsx).
//
// expo-audio es código NATIVO: viene en la app desde la 1.1.0. Este archivo
// también llega por eas update a teléfonos con la 1.0.9, que no lo traen, y ahí
// importar 'expo-audio' truena. Por eso se carga solo después de comprobar que
// existe: NO lo pases a un import de arriba.
import { Platform } from 'react-native'
import { requireOptionalNativeModule } from 'expo'
import * as FileSystem from 'expo-file-system'
import type { AudioMode, AudioRecorder } from 'expo-audio'
import { supabase } from './supabase'

export const hayGrabadora = () =>
  Platform.OS !== 'web' && !!requireOptionalNativeModule('ExpoAudio')

export type Grabacion = {
  /** Termina y regresa el archivo; null si no alcanzó a grabar nada. */
  parar: () => Promise<string | null>
}

// Los tipos de la librería describen su versión web; aquí se usa la nativa.
type Audio = Omit<typeof import('expo-audio'), 'AudioModule' | 'setAudioModeAsync'> & {
  AudioModule: { AudioRecorder: new (opciones: object) => AudioRecorder }
  setAudioModeAsync: (modo: Partial<AudioMode>) => Promise<void>
}
const modulo = () => require('expo-audio') as Audio

// En iPhone, mientras se puede grabar, el sonido de los videos sale por el
// auricular y la música queda en pausa: al terminar se regresa a lo normal.
async function cerrarSesionAudio() {
  if (Platform.OS !== 'ios') return
  const a = modulo()
  await a.setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => {})
  await a.setIsAudioActiveAsync(false).catch(() => {})
}

export async function pedirPermiso(): Promise<'si' | 'no' | 'bloqueado'> {
  const p = await modulo().requestRecordingPermissionsAsync()
  return p.granted ? 'si' : p.canAskAgain ? 'no' : 'bloqueado'
}

export async function grabar(): Promise<Grabacion> {
  const a = modulo()
  // En iPhone va ANTES de crear la grabadora: ella copia el permiso al nacer.
  if (Platform.OS === 'ios') await a.setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true })
  const opciones = {
    ...a.RecordingPresets.HIGH_QUALITY, numberOfChannels: 1, bitRate: 64000, // 15 s ≈ 120 KB
  }
  let r: AudioRecorder | null = null
  try {
    r = new a.AudioModule.AudioRecorder({
      extension: opciones.extension, sampleRate: opciones.sampleRate,
      numberOfChannels: opciones.numberOfChannels, bitRate: opciones.bitRate,
      ...(Platform.OS === 'ios' ? opciones.ios : opciones.android),
    })
    await r.prepareToRecordAsync(opciones)
    r.record()
    // Android no avisa si el micrófono está ocupado (una llamada): solo no graba.
    if (!r.getStatus().isRecording) throw new Error('no empezó a grabar')
  } catch (e) {
    try { r?.release() } catch { /* ya estaba suelta */ }
    await cerrarSesionAudio()
    throw e
  }
  const rec = r
  let fin: Promise<string | null> | null = null
  return {
    parar: () => fin ??= (async () => {
      let uri: string | null = null
      try { await rec.stop(); uri = rec.uri || null } catch { /* Android truena si duró casi nada */ }
      try { rec.release() } catch { /* ya estaba suelta */ }
      await cerrarSesionAudio()
      return uri
    })(),
  }
}

export const borrarAudio = (uri: string | null) => {
  if (uri) FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {})
}

/** Manda el archivo a transcribir-busqueda y lo borra del teléfono. */
export async function transcribirArchivo(uri: string): Promise<{ texto?: string; error?: string }> {
  let reloj: ReturnType<typeof setTimeout> | undefined
  try {
    const { data } = await supabase.auth.getSession()
    const clave = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY!
    const r = await Promise.race([
      FileSystem.uploadAsync(`${process.env.EXPO_PUBLIC_SUPABASE_URL}/functions/v1/transcribir-busqueda`, uri, {
        httpMethod: 'POST',
        uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
        headers: { apikey: clave, Authorization: `Bearer ${data.session?.access_token ?? clave}`, 'Content-Type': 'audio/m4a' },
      }),
      new Promise<never>((_, no) => { reloj = setTimeout(() => no(new Error('tardó demasiado')), 25000) }),
    ])
    const j = JSON.parse(r.body || '{}')
    if (r.status >= 200 && r.status < 300) return { texto: j.texto ?? '' }
    return { error: j.error || 'No se pudo escuchar. Intenta de nuevo o escríbelo.' }
  } finally {
    clearTimeout(reloj)
    borrarAudio(uri)
  }
}

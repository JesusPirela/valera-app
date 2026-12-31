// La versión INSTALADA desde la tienda. No uses Constants.expoConfig.version para
// esto: después de un eas update trae la versión del paquete descargado, y un
// teléfono con la 1.0.9 diría que tiene la 1.1.0.
import Constants from 'expo-constants'
import { requireOptionalNativeModule } from 'expo'
import { Platform } from 'react-native'

export function versionInstalada(): string | null {
  const nativa = Platform.OS === 'web' ? null
    : (requireOptionalNativeModule('ExpoApplication') as any)?.nativeApplicationVersion
  return nativa ?? Constants.expoConfig?.version ?? null
}

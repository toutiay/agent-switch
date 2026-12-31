import { safeStorage } from 'electron'
import { createLocalAesFallbackSealer, type SecretSealer } from './vault'

export function createElectronSecretSealer(vaultPath: string): SecretSealer {
  if (safeStorage.isEncryptionAvailable()) {
    const kind =
      process.platform === 'win32'
        ? 'windows-dpapi'
        : process.platform === 'darwin'
          ? 'macos-keychain'
          : 'linux-secret-service'
    return {
      kind,
      seal(plain: string): Buffer {
        return safeStorage.encryptString(plain)
      },
      unseal(cipher: Buffer): string {
        return safeStorage.decryptString(cipher)
      }
    }
  }
  return createLocalAesFallbackSealer(vaultPath)
}

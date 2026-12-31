const CRED_TYPE_GENERIC = 1
const CRED_PERSIST_LOCAL_MACHINE = 2
const MAX_CRED_BYTES = 2560

type WinCredBindings = {
  read: (target: string) => Buffer | null
  write: (target: string, userName: string, blob: Buffer) => void
  remove: (target: string) => boolean
}

let cachedBindings: WinCredBindings | null = null

function loadBindings(): WinCredBindings {
  if (process.platform !== 'win32') {
    throw new Error('Windows Credential Manager is only available on win32.')
  }
  if (cachedBindings) return cachedBindings

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const koffi = require('koffi')
  const advapi32 = koffi.load('advapi32.dll')

  const FILETIME = koffi.struct('FILETIME', {
    dwLowDateTime: 'uint32',
    dwHighDateTime: 'uint32'
  })

  const CREDENTIALW = koffi.struct('CREDENTIALW', {
    Flags: 'uint32',
    Type: 'uint32',
    TargetName: 'str16',
    Comment: 'str16',
    LastWritten: FILETIME,
    CredentialBlobSize: 'uint32',
    CredentialBlob: 'uint8*',
    Persist: 'uint32',
    AttributeCount: 'uint32',
    Attributes: 'void*',
    TargetAlias: 'str16',
    UserName: 'str16'
  })

  const CredReadW = advapi32.func('bool __stdcall CredReadW(str16 TargetName, uint32 Type, uint32 Flags, _Out_ CREDENTIALW **Credential)')
  const CredWriteW = advapi32.func('bool __stdcall CredWriteW(CREDENTIALW *Credential, uint32 Flags)')
  const CredDeleteW = advapi32.func('bool __stdcall CredDeleteW(str16 TargetName, uint32 Type, uint32 Flags)')
  const CredFree = advapi32.func('void __stdcall CredFree(void *Buffer)')

  cachedBindings = {
    read(target: string): Buffer | null {
      const outPtr: [unknown] = [null]
      const ok = CredReadW(target, CRED_TYPE_GENERIC, 0, outPtr)
      if (!ok || !outPtr[0]) {
        return null
      }
      try {
        const cred = koffi.decode(outPtr[0], CREDENTIALW) as {
          CredentialBlobSize: number
          CredentialBlob: unknown
        }
        const size = cred.CredentialBlobSize
        if (!size || size <= 0 || size > MAX_CRED_BYTES || !cred.CredentialBlob) {
          return Buffer.alloc(0)
        }
        const bytes = koffi.decode(cred.CredentialBlob, koffi.array('uint8', size)) as Uint8Array
        return Buffer.from(bytes)
      } finally {
        CredFree(outPtr[0])
      }
    },
    write(target: string, userName: string, blob: Buffer): void {
      if (blob.length > MAX_CRED_BYTES) {
        throw new Error(`Credential exceeds Windows 2560-byte limit (${blob.length} bytes).`)
      }
      const ok = CredWriteW(
        {
          Flags: 0,
          Type: CRED_TYPE_GENERIC,
          TargetName: target,
          Comment: null,
          LastWritten: { dwLowDateTime: 0, dwHighDateTime: 0 },
          CredentialBlobSize: blob.length,
          CredentialBlob: blob,
          Persist: CRED_PERSIST_LOCAL_MACHINE,
          AttributeCount: 0,
          Attributes: null,
          TargetAlias: null,
          UserName: userName
        },
        0
      )
      if (!ok) {
        throw new Error(`CredWriteW failed for target "${target}".`)
      }
    },
    remove(target: string): boolean {
      return Boolean(CredDeleteW(target, CRED_TYPE_GENERIC, 0))
    }
  }
  return cachedBindings
}

export function readWindowsGenericCredential(target: string): Buffer | null {
  return loadBindings().read(target)
}

export function readWindowsGenericCredentialText(target: string): string | null {
  const buf = readWindowsGenericCredential(target)
  return buf === null ? null : buf.toString('utf8')
}

export function compareAndWriteWindowsGenericCredential(
  target: string,
  userName: string,
  nextContents: string,
  expectedContents: string | null
): void {
  const bindings = loadBindings()
  const existing = bindings.read(target)
  const existingText = existing === null ? null : existing.toString('utf8')
  if (expectedContents !== null && existingText !== expectedContents) {
    throw new Error('Windows credential changed externally during switch; please refresh and retry.')
  }
  bindings.write(target, userName, Buffer.from(nextContents, 'utf8'))
}

export function writeWindowsGenericCredential(
  target: string,
  userName: string,
  nextContents: string
): void {
  loadBindings().write(target, userName, Buffer.from(nextContents, 'utf8'))
}

export function deleteWindowsGenericCredential(target: string): boolean {
  return loadBindings().remove(target)
}

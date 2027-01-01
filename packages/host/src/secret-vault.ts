/**
 * OS-native encrypted-at-rest secret vault for Team Craft (`~/.dsh/team-craft/library/secrets.json`).
 *
 * Uses AES-256-GCM envelope encryption with an OS-protected 256-bit master key:
 * - Windows (`win32`): Windows DPAPI (`ProtectedData.Protect(..., CurrentUser)`) via PowerShell stdin/stdout
 *   (no native C++ addons, no secret bytes ever passed on argv/env, no console window flash).
 * - macOS (`darwin`): System Keychain via `/usr/bin/security` (key written over stdin via `-i`).
 * - Linux (`linux`): D-Bus Secret Service via `secret-tool` (key written over stdin).
 * - Headless fallback (e.g. Linux container without D-Bus): sibling `0600` `.secrets.key` file.
 *
 * Performance: Once the 32-byte master key is unwrapped/created once per process, subsequent reads and writes
 * run purely in-memory with Node `node:crypto` AES-256-GCM (< 0.1 ms, zero subprocess spawns).
 *
 * Backward compatibility: Legacy version 1 plaintext `secrets.json` files are read transparently and
 * automatically migrated to encrypted version 2 format on first read.
 */

import { spawn } from 'node:child_process'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { chmod, mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

export type SecretVaultScheme =
  | 'dpapi-aes256gcm'
  | 'keychain-aes256gcm'
  | 'libsecret-aes256gcm'
  | 'local-key-aes256gcm'

export interface EncryptedSecretsFile {
  readonly version: 2
  readonly scheme: SecretVaultScheme
  /** Present for `dpapi-aes256gcm`: base64 DPAPI CurrentUser-protected 32-byte master key. */
  readonly wrappedKey?: string
  /** Present for `keychain-aes256gcm`, `libsecret-aes256gcm`, `local-key-aes256gcm`. */
  readonly keyId?: string
  /** Base64 12-byte random IV (regenerated on every write). */
  readonly iv: string
  /** Base64 16-byte GCM authentication tag. */
  readonly tag: string
  /** Base64 AES-256-GCM ciphertext of UTF-8 JSON `{ "secrets": { ... } }`. */
  readonly ciphertext: string
}

export interface LegacyPlaintextSecretsFile {
  readonly version: 1
  readonly secrets: Readonly<Record<string, string>>
}

export interface SecretVaultBackend {
  /** Wrap a 32-byte key with Windows DPAPI (CurrentUser scope), returning base64 ciphertext. */
  dpapiProtect?(keyBase64: string): Promise<string>
  /** Unwrap a DPAPI base64 blob back to a 32-byte base64 key. */
  dpapiUnprotect?(wrappedBase64: string): Promise<string>
  /** Store a 32-byte base64 key in macOS Keychain under `keyId`. */
  keychainStore?(keyId: string, keyBase64: string): Promise<void>
  /** Load a 32-byte base64 key from macOS Keychain under `keyId`. */
  keychainLoad?(keyId: string): Promise<string>
  /** Store a 32-byte base64 key in Linux libsecret (`secret-tool`) under `keyId`. */
  libsecretStore?(keyId: string, keyBase64: string): Promise<void>
  /** Load a 32-byte base64 key from Linux libsecret (`secret-tool`) under `keyId`. */
  libsecretLoad?(keyId: string): Promise<string>
}

export interface SecretVaultOptions {
  readonly platform?: NodeJS.Platform
  readonly backend?: SecretVaultBackend
  readonly onWarning?: (message: string) => void
}

interface CachedEnvelopeKey {
  readonly scheme: SecretVaultScheme
  readonly key: Buffer
  readonly wrappedKey?: string
  readonly keyId?: string
}

const VAULT_AAD = Buffer.from('dsh-team-craft:secrets:v2', 'utf8')
const DPAPI_ENTROPY = 'dsh-team-craft-secret-vault-v2'
const KEYRING_SERVICE = 'dsh-team-craft-vault'
const SUBPROCESS_TIMEOUT_MS = 15_000
const MASTER_KEY_BYTES = 32
const IV_BYTES = 12
const SAFE_KEY_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/i

function resolvePowerShellExe(): string {
  const sysRoot = process.env.SystemRoot || process.env.WINDIR
  return sysRoot ? join(sysRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') : 'powershell.exe'
}

function runStdinCommand(
  command: string,
  args: readonly string[],
  stdinText?: string,
  timeoutMs = SUBPROCESS_TIMEOUT_MS,
): Promise<string> {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(command, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    })

    let stdout = ''
    let stderr = ''
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      child.kill()
      rejectPromise(new Error(`Secret backend command timed out after ${timeoutMs}ms`))
    }, timeoutMs)

    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', chunk => {
      stdout += chunk
    })
    child.stderr.on('data', chunk => {
      stderr += chunk
    })
    child.on('error', err => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      rejectPromise(err)
    })
    child.on('close', code => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (code === 0) {
        resolvePromise(stdout.trim())
      } else {
        rejectPromise(new Error(stderr.trim() || `Secret backend exited with code ${code ?? 'unknown'}`))
      }
    })

    if (stdinText !== undefined) {
      child.stdin.end(stdinText, 'utf8')
    } else {
      child.stdin.end()
    }
  })
}

const DEFAULT_BACKEND: Required<SecretVaultBackend> = {
  async dpapiProtect(keyBase64: string): Promise<string> {
    const script = [
      'Add-Type -AssemblyName System.Security',
      '$in = [Console]::In.ReadToEnd().Trim()',
      '$b = [Convert]::FromBase64String($in)',
      `$ent = [Text.Encoding]::UTF8.GetBytes('${DPAPI_ENTROPY}')`,
      '$out = [Security.Cryptography.ProtectedData]::Protect($b, $ent, [Security.Cryptography.DataProtectionScope]::CurrentUser)',
      '[Console]::Out.Write([Convert]::ToBase64String($out))',
    ].join('; ')
    return runStdinCommand(
      resolvePowerShellExe(),
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      keyBase64,
    )
  },

  async dpapiUnprotect(wrappedBase64: string): Promise<string> {
    const script = [
      'Add-Type -AssemblyName System.Security',
      '$in = [Console]::In.ReadToEnd().Trim()',
      '$b = [Convert]::FromBase64String($in)',
      `$ent = [Text.Encoding]::UTF8.GetBytes('${DPAPI_ENTROPY}')`,
      '$out = [Security.Cryptography.ProtectedData]::Unprotect($b, $ent, [Security.Cryptography.DataProtectionScope]::CurrentUser)',
      '[Console]::Out.Write([Convert]::ToBase64String($out))',
    ].join('; ')
    return runStdinCommand(
      resolvePowerShellExe(),
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      wrappedBase64,
    )
  },

  async keychainStore(keyId: string, keyBase64: string): Promise<void> {
    if (!SAFE_KEY_ID_RE.test(keyId)) throw new Error('Invalid vault keyId')
    // Use `security -i` interactive stdin so the secret key never appears in process argv.
    await runStdinCommand(
      '/usr/bin/security',
      ['-i'],
      `add-generic-password -U -s ${KEYRING_SERVICE} -a ${keyId} -w ${keyBase64}\n`,
    )
  },

  async keychainLoad(keyId: string): Promise<string> {
    if (!SAFE_KEY_ID_RE.test(keyId)) throw new Error('Invalid vault keyId')
    return runStdinCommand('/usr/bin/security', [
      'find-generic-password',
      '-s',
      KEYRING_SERVICE,
      '-a',
      keyId,
      '-w',
    ])
  },

  async libsecretStore(keyId: string, keyBase64: string): Promise<void> {
    if (!SAFE_KEY_ID_RE.test(keyId)) throw new Error('Invalid vault keyId')
    await runStdinCommand(
      'secret-tool',
      ['store', '--label=DSH Team Craft Secret Vault', 'service', KEYRING_SERVICE, 'account', keyId],
      keyBase64,
    )
  },

  async libsecretLoad(keyId: string): Promise<string> {
    if (!SAFE_KEY_ID_RE.test(keyId)) throw new Error('Invalid vault keyId')
    return runStdinCommand('secret-tool', ['lookup', 'service', KEYRING_SERVICE, 'account', keyId])
  },
}

async function existsFile(filePath: string): Promise<boolean> {
  try {
    return (await stat(filePath)).isFile()
  } catch {
    return false
  }
}

async function writeAtomicRestricted(filePath: string, content: string): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true })
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${randomBytes(4).toString('hex')}.tmp`
  await writeFile(tmpPath, content, 'utf8')
  if (process.platform !== 'win32') {
    await chmod(tmpPath, 0o600).catch(() => undefined)
  }
  await rename(tmpPath, filePath)
  if (process.platform !== 'win32') {
    await chmod(filePath, 0o600).catch(() => undefined)
  }
}

function decodeMasterKey(base64: string): Buffer {
  const key = Buffer.from(base64.trim(), 'base64')
  if (key.length !== MASTER_KEY_BYTES) {
    throw new Error(`Invalid master key length: expected ${MASTER_KEY_BYTES} bytes, got ${key.length}`)
  }
  return key
}

function sanitizeSecretsMap(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof v === 'string' && v.length > 0) out[k] = v
    }
  }
  return out
}

export class SecretVault {
  readonly secretsFile: string
  readonly localKeyFile: string
  private readonly platform: NodeJS.Platform
  private readonly backend: Required<SecretVaultBackend>
  private readonly onWarning: (message: string) => void
  private cachedKey?: CachedEnvelopeKey
  private keyInitInFlight?: Promise<CachedEnvelopeKey>

  constructor(secretsFile: string, options: SecretVaultOptions = {}) {
    this.secretsFile = secretsFile
    this.localKeyFile = join(dirname(secretsFile), '.secrets.key')
    this.platform = options.platform ?? process.platform
    this.backend = {
      dpapiProtect: options.backend?.dpapiProtect ?? DEFAULT_BACKEND.dpapiProtect,
      dpapiUnprotect: options.backend?.dpapiUnprotect ?? DEFAULT_BACKEND.dpapiUnprotect,
      keychainStore: options.backend?.keychainStore ?? DEFAULT_BACKEND.keychainStore,
      keychainLoad: options.backend?.keychainLoad ?? DEFAULT_BACKEND.keychainLoad,
      libsecretStore: options.backend?.libsecretStore ?? DEFAULT_BACKEND.libsecretStore,
      libsecretLoad: options.backend?.libsecretLoad ?? DEFAULT_BACKEND.libsecretLoad,
    }
    this.onWarning = options.onWarning ?? (msg => console.warn(`[dsh-team-craft] ${msg}`))
  }

  /** Clear cached master key (useful in tests to verify real unwrap from disk / OS backend). */
  clearMemoryCache(): void {
    this.cachedKey = undefined
  }

  private async readLocalKeyFile(expectedKeyId?: string): Promise<Buffer> {
    const raw = JSON.parse(await readFile(this.localKeyFile, 'utf8')) as { keyId?: unknown; key?: unknown }
    if (expectedKeyId && raw.keyId !== expectedKeyId) {
      throw new Error(`Local key id mismatch: expected ${expectedKeyId}`)
    }
    if (typeof raw.key !== 'string') throw new Error('Missing local vault key')
    return decodeMasterKey(raw.key)
  }

  private async writeLocalKeyFile(keyId: string, keyBase64: string): Promise<void> {
    await writeAtomicRestricted(this.localKeyFile, `${JSON.stringify({ version: 1, keyId, key: keyBase64 })}\n`)
  }

  private async unwrapEnvelopeKey(file: EncryptedSecretsFile): Promise<CachedEnvelopeKey> {
    if (
      this.cachedKey &&
      this.cachedKey.scheme === file.scheme &&
      (file.scheme === 'dpapi-aes256gcm'
        ? this.cachedKey.wrappedKey === file.wrappedKey
        : this.cachedKey.keyId === file.keyId)
    ) {
      return this.cachedKey
    }

    let key: Buffer
    if (file.scheme === 'dpapi-aes256gcm') {
      if (!file.wrappedKey) throw new Error('Missing DPAPI wrappedKey in secrets.json')
      key = decodeMasterKey(await this.backend.dpapiUnprotect(file.wrappedKey))
    } else if (file.scheme === 'keychain-aes256gcm') {
      if (!file.keyId) throw new Error('Missing Keychain keyId in secrets.json')
      key = decodeMasterKey(await this.backend.keychainLoad(file.keyId))
    } else if (file.scheme === 'libsecret-aes256gcm') {
      if (!file.keyId) throw new Error('Missing libsecret keyId in secrets.json')
      key = decodeMasterKey(await this.backend.libsecretLoad(file.keyId))
    } else if (file.scheme === 'local-key-aes256gcm') {
      if (!file.keyId) throw new Error('Missing local keyId in secrets.json')
      key = await this.readLocalKeyFile(file.keyId)
    } else {
      throw new Error(`Unsupported secret vault scheme: ${String((file as { scheme?: unknown }).scheme)}`)
    }

    const resolved: CachedEnvelopeKey = {
      scheme: file.scheme,
      key,
      ...(file.wrappedKey ? { wrappedKey: file.wrappedKey } : {}),
      ...(file.keyId ? { keyId: file.keyId } : {}),
    }
    this.cachedKey = resolved
    return resolved
  }

  private async createFreshEnvelopeKey(): Promise<CachedEnvelopeKey> {
    const key = randomBytes(MASTER_KEY_BYTES)
    const keyBase64 = key.toString('base64')
    const keyId = `vault-${randomBytes(8).toString('hex')}`

    if (this.platform === 'win32') {
      try {
        const wrappedKey = await this.backend.dpapiProtect(keyBase64)
        const resolved: CachedEnvelopeKey = { scheme: 'dpapi-aes256gcm', key, wrappedKey }
        this.cachedKey = resolved
        return resolved
      } catch (err) {
        this.onWarning(`Windows DPAPI unavailable (${err instanceof Error ? err.message : String(err)}); falling back to local key file`)
      }
    } else if (this.platform === 'darwin') {
      try {
        await this.backend.keychainStore(keyId, keyBase64)
        const resolved: CachedEnvelopeKey = { scheme: 'keychain-aes256gcm', key, keyId }
        this.cachedKey = resolved
        return resolved
      } catch (err) {
        this.onWarning(`macOS Keychain unavailable (${err instanceof Error ? err.message : String(err)}); falling back to 0600 local key file`)
      }
    } else if (this.platform === 'linux') {
      try {
        await this.backend.libsecretStore(keyId, keyBase64)
        const resolved: CachedEnvelopeKey = { scheme: 'libsecret-aes256gcm', key, keyId }
        this.cachedKey = resolved
        return resolved
      } catch (err) {
        this.onWarning(`Linux secret-tool unavailable (${err instanceof Error ? err.message : String(err)}); falling back to 0600 local key file`)
      }
    }

    await this.writeLocalKeyFile(keyId, keyBase64)
    const fallback: CachedEnvelopeKey = { scheme: 'local-key-aes256gcm', key, keyId }
    this.cachedKey = fallback
    return fallback
  }

  private async ensureWriteEnvelopeKey(): Promise<CachedEnvelopeKey> {
    if (this.cachedKey) return this.cachedKey
    if (this.keyInitInFlight) return this.keyInitInFlight

    this.keyInitInFlight = (async () => {
      if (await existsFile(this.secretsFile)) {
        try {
          const parsed = JSON.parse(await readFile(this.secretsFile, 'utf8')) as Partial<EncryptedSecretsFile>
          if (parsed?.version === 2 && parsed.scheme) {
            return await this.unwrapEnvelopeKey(parsed as EncryptedSecretsFile)
          }
        } catch {
          // If existing file is legacy v1 or corrupted/undecryptable, generate a fresh key below.
        }
      }
      return this.createFreshEnvelopeKey()
    })()

    try {
      return await this.keyInitInFlight
    } finally {
      this.keyInitInFlight = undefined
    }
  }

  private encryptPayload(envelopeKey: CachedEnvelopeKey, secrets: Readonly<Record<string, string>>): EncryptedSecretsFile {
    const iv = randomBytes(IV_BYTES)
    const cipher = createCipheriv('aes-256-gcm', envelopeKey.key, iv)
    cipher.setAAD(VAULT_AAD)
    const plaintext = Buffer.from(JSON.stringify({ secrets }), 'utf8')
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()])
    const tag = cipher.getAuthTag()
    return {
      version: 2,
      scheme: envelopeKey.scheme,
      ...(envelopeKey.wrappedKey ? { wrappedKey: envelopeKey.wrappedKey } : {}),
      ...(envelopeKey.keyId ? { keyId: envelopeKey.keyId } : {}),
      iv: iv.toString('base64'),
      tag: tag.toString('base64'),
      ciphertext: ciphertext.toString('base64'),
    }
  }

  private decryptPayload(envelopeKey: CachedEnvelopeKey, file: EncryptedSecretsFile): Record<string, string> {
    const iv = Buffer.from(file.iv, 'base64')
    const tag = Buffer.from(file.tag, 'base64')
    const ciphertext = Buffer.from(file.ciphertext, 'base64')
    const decipher = createDecipheriv('aes-256-gcm', envelopeKey.key, iv)
    decipher.setAAD(VAULT_AAD)
    decipher.setAuthTag(tag)
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8')
    const parsed = JSON.parse(plaintext) as { secrets?: unknown }
    return sanitizeSecretsMap(parsed?.secrets)
  }

  async read(options?: { readonly strict?: boolean }): Promise<Record<string, string>> {
    if (!(await existsFile(this.secretsFile))) return {}
    try {
      const parsed = JSON.parse(await readFile(this.secretsFile, 'utf8')) as
        | Partial<EncryptedSecretsFile>
        | Partial<LegacyPlaintextSecretsFile>

      if (parsed?.version === 2) {
        const enc = parsed as EncryptedSecretsFile
        if (!enc.scheme || typeof enc.iv !== 'string' || typeof enc.tag !== 'string' || typeof enc.ciphertext !== 'string') {
          throw new Error('Malformed encrypted secrets.json')
        }
        const envelopeKey = await this.unwrapEnvelopeKey(enc)
        return this.decryptPayload(envelopeKey, enc)
      }

      if (parsed && 'secrets' in parsed) {
        const legacy = sanitizeSecretsMap(parsed.secrets)
        // Transparently migrate legacy plaintext v1 secrets.json to encrypted v2 on first read.
        if (Object.keys(legacy).length > 0) {
          await this.write(legacy).catch(err => {
            this.onWarning(`Failed to auto-migrate legacy secrets.json: ${err instanceof Error ? err.message : String(err)}`)
          })
        }
        return legacy
      }

      return {}
    } catch (err) {
      if (options?.strict) throw err
      this.onWarning(`Failed to read/decrypt secrets.json (${err instanceof Error ? err.message : String(err)})`)
      return {}
    }
  }

  async write(secrets: Readonly<Record<string, string>>): Promise<void> {
    const clean = sanitizeSecretsMap(secrets)
    // Avoid creating an empty vault file (and invoking OS credential store) when no secrets exist yet.
    if (Object.keys(clean).length === 0 && !(await existsFile(this.secretsFile))) {
      return
    }
    const envelopeKey = await this.ensureWriteEnvelopeKey()
    const encrypted = this.encryptPayload(envelopeKey, clean)
    await writeAtomicRestricted(this.secretsFile, `${JSON.stringify(encrypted, null, 2)}\n`)
  }
}

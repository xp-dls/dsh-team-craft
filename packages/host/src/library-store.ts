/**
 * Host-global Asset Library Store (`~/.dsh/team-craft/library/`):
 * - Global reusable MCP assets (`mcp-assets.json`) with named accounts per service.
 * - Host-local encrypted secrets vault (`secrets.json`, OS-native AES-256-GCM envelope encryption via
 *   Windows DPAPI / macOS Keychain / Linux libsecret, NEVER written to project workspaces and NEVER
 *   returned in plaintext over RPC — only masked hints).
 * - Global reusable multi-file Skill assets (`skills/<id>/`), with the same strict path traversal,
 *   size, and file-count safeguards as RolePack skills.
 */

import { createHash } from 'node:crypto'
import { chmod, cp, mkdir, readdir, readFile, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import YAML from 'yaml'
import { SecretVault, type SecretVaultOptions } from './secret-vault.js'
import {
  assertInsideRoot,
  isSkillAssetTextPath,
  mcpJsonSchema,
  RESERVED_MCP_TEAM_NAME,
  sanitizePathSegment,
  SKILL_ASSET_IGNORED_SEGMENTS,
  SKILL_ASSET_MAX_FILE_BYTES,
  SKILL_ASSET_MAX_FILES_PER_SKILL,
  SKILL_ASSET_MAX_INLINE_EDIT_BYTES,
  SKILL_ASSET_MAX_TOTAL_BYTES,
  TeamCraftError,
  type LibraryMcpAsset,
  type LibraryMcpSecretSlot,
  type LibrarySkillAsset,
  type LibrarySkillInstallSource,
  type LibrarySnapshot,
  type McpServerConfig,
  type RoleSkillFileContent,
  type SkillAssetMeta,
  type SkillAssetUpsert,
} from '@magic-agents/dsh-team-craft/shared'

export interface LibraryMcpAssetSaveInput {
  readonly id: string
  readonly sourceId?: string
  readonly name: string
  readonly description?: string
  readonly presetKey?: 'github' | 'chrome-devtools' | 'playwright'
  readonly serverKey: string
  readonly config: McpServerConfig
  readonly secretSlots?: readonly Omit<LibraryMcpSecretSlot, 'configured' | 'maskedHint'>[]
  /** Map of `secretId` -> new plaintext value (`null` or empty string clears it; omitted leaves unchanged). */
  readonly secretValues?: Readonly<Record<string, string | null>>
  readonly mode?: 'create' | 'edit'
}

export interface LibrarySkillAssetSaveInput {
  readonly id: string
  readonly sourceId?: string
  readonly content: string
  readonly upsertFiles?: readonly SkillAssetUpsert[]
  readonly deleteFiles?: readonly string[]
  readonly mode?: 'create' | 'edit'
}

interface StoredMcpAssetRecord {
  readonly id: string
  readonly name: string
  readonly description?: string
  readonly presetKey?: 'github' | 'chrome-devtools' | 'playwright'
  readonly serverKey: string
  readonly config: McpServerConfig
  readonly secretSlots?: readonly Omit<LibraryMcpSecretSlot, 'configured' | 'maskedHint'>[]
  readonly updatedAt: string
}

interface StoredMcpAssetsFile {
  readonly version: 1
  readonly assets: readonly StoredMcpAssetRecord[]
}

interface StoredSkillSourcesFile {
  readonly version: 1
  readonly sources: Readonly<Record<string, LibrarySkillInstallSource>>
}

const ASSET_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/
const SAFE_SERVER_KEY_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/
const IGNORED_SEGMENTS = new Set<string>(SKILL_ASSET_IGNORED_SEGMENTS)

function maskSecretHint(secret: string): string {
  const trimmed = secret.trim()
  if (trimmed.length <= 4) return '••••'
  if (trimmed.length <= 10) return `${trimmed.slice(0, 2)}••••${trimmed.slice(-2)}`
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`
}

async function existsFile(filePath: string): Promise<boolean> {
  try {
    return (await stat(filePath)).isFile()
  } catch {
    return false
  }
}

async function existsDir(dirPath: string): Promise<boolean> {
  try {
    return (await stat(dirPath)).isDirectory()
  } catch {
    return false
  }
}

async function writeAtomicJson(filePath: string, data: unknown, restrictMode = false): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true })
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`
  await writeFile(tmpPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
  if (restrictMode && process.platform !== 'win32') {
    await chmod(tmpPath, 0o600).catch(() => undefined)
  }
  await rename(tmpPath, filePath)
  if (restrictMode && process.platform !== 'win32') {
    await chmod(filePath, 0o600).catch(() => undefined)
  }
}

function normalizeSkillRelPath(raw: string): string {
  const normalized = raw.trim().replace(/\\/g, '/').replace(/^(\.\/)+/, '').replace(/\/+/g, '/')
  if (!normalized || normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) {
    throw new TeamCraftError('library/invalid-skill-asset', `Invalid skill asset path: "${raw}"`)
  }
  const segments = normalized.split('/')
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..' || /[<>:"|?*\x00-\x1f]/.test(seg) || seg.endsWith('.') || seg.endsWith(' ')) {
      throw new TeamCraftError('library/invalid-skill-asset', `Invalid path segment "${seg}" in "${raw}"`)
    }
  }
  const joined = segments.join('/')
  if (segments[0]!.toLowerCase() === 'skill.md') {
    throw new TeamCraftError('library/invalid-skill-asset', 'SKILL.md must be edited via the main content field')
  }
  return joined
}

function parseSkillFrontmatter(markdown: string, fallbackName: string): { name: string; description: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(markdown)
  if (!match?.[1]) return { name: fallbackName, description: '' }
  try {
    const parsed = YAML.parse(match[1]) as { name?: unknown; description?: unknown } | null
    return {
      name: typeof parsed?.name === 'string' && parsed.name.trim() ? parsed.name.trim() : fallbackName,
      description: typeof parsed?.description === 'string' ? parsed.description.trim() : '',
    }
  } catch {
    return { name: fallbackName, description: '' }
  }
}

async function collectSkillAssets(skillDir: string): Promise<SkillAssetMeta[]> {
  const assets: SkillAssetMeta[] = []
  const walk = async (dir: string, relPrefix: string): Promise<void> => {
    const entries = await readdir(dir, { withFileTypes: true })
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      if (IGNORED_SEGMENTS.has(entry.name.toLowerCase())) continue
      const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name
      if (relPrefix === '' && entry.name.toLowerCase() === 'skill.md') continue
      const fullPath = join(dir, entry.name)
      if (entry.isDirectory()) {
        await walk(fullPath, relPath)
      } else if (entry.isFile()) {
        const info = await stat(fullPath)
        assets.push({
          relativePath: relPath,
          sizeBytes: info.size,
          isText: info.size <= SKILL_ASSET_MAX_INLINE_EDIT_BYTES && isSkillAssetTextPath(relPath),
        })
      }
    }
  }
  await walk(skillDir, '')
  return assets
}

async function computeDirHash(rootDir: string): Promise<string> {
  const hash = createHash('sha256')
  const walk = async (dir: string, relPrefix: string): Promise<void> => {
    const entries = await readdir(dir, { withFileTypes: true })
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      if (IGNORED_SEGMENTS.has(entry.name.toLowerCase())) continue
      const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name
      const fullPath = join(dir, entry.name)
      if (entry.isDirectory()) {
        hash.update(`dir:${relPath}\n`)
        await walk(fullPath, relPath)
      } else if (entry.isFile()) {
        hash.update(`file:${relPath}\n`)
        hash.update(await readFile(fullPath))
        hash.update('\n')
      }
    }
  }
  await walk(rootDir, '')
  return hash.digest('hex').slice(0, 16)
}

async function pruneEmptyParents(rootDir: string, startDir: string): Promise<void> {
  const rootResolved = resolve(rootDir)
  let current = resolve(startDir)
  while (current !== rootResolved && current.startsWith(rootResolved)) {
    const remaining = await readdir(current).catch(() => null)
    if (!remaining || remaining.length > 0) break
    await rmdir(current).catch(() => undefined)
    current = dirname(current)
  }
}

export class LibraryStore {
  readonly libraryRootDir: string
  readonly mcpAssetsFile: string
  readonly secretsFile: string
  readonly skillsRootDir: string
  readonly skillSourcesFile: string
  readonly vault: SecretVault

  constructor(libraryRootDir: string, vaultOptions?: SecretVaultOptions) {
    this.libraryRootDir = resolve(libraryRootDir)
    this.mcpAssetsFile = join(this.libraryRootDir, 'mcp-assets.json')
    this.secretsFile = join(this.libraryRootDir, 'secrets.json')
    this.skillsRootDir = join(this.libraryRootDir, 'skills')
    this.skillSourcesFile = join(this.libraryRootDir, 'skill-sources.json')
    this.vault = new SecretVault(this.secretsFile, vaultOptions)
  }

  private async readSkillSources(): Promise<Record<string, LibrarySkillInstallSource>> {
    if (!(await existsFile(this.skillSourcesFile))) return {}
    try {
      const parsed = JSON.parse(await readFile(this.skillSourcesFile, 'utf8')) as Partial<StoredSkillSourcesFile>
      if (parsed?.sources && typeof parsed.sources === 'object' && !Array.isArray(parsed.sources)) {
        return { ...parsed.sources }
      }
    } catch {
      // ignore corrupted metadata
    }
    return {}
  }

  private async writeSkillSources(sources: Readonly<Record<string, LibrarySkillInstallSource>>): Promise<void> {
    await writeAtomicJson(this.skillSourcesFile, { version: 1, sources } satisfies StoredSkillSourcesFile)
  }

  private async readSecretsMap(): Promise<Record<string, string>> {
    return this.vault.read()
  }

  private async writeSecretsMap(secrets: Record<string, string>): Promise<void> {
    await this.vault.write(secrets)
  }

  private async readStoredMcpAssets(): Promise<StoredMcpAssetRecord[]> {
    if (!(await existsFile(this.mcpAssetsFile))) return []
    try {
      const raw = JSON.parse(await readFile(this.mcpAssetsFile, 'utf8')) as Partial<StoredMcpAssetsFile>
      if (!Array.isArray(raw?.assets)) return []
      return raw.assets.filter(
        (item): item is StoredMcpAssetRecord =>
          Boolean(item && typeof item.id === 'string' && typeof item.serverKey === 'string' && item.config),
      )
    } catch {
      return []
    }
  }

  private computeMcpAssetHash(record: StoredMcpAssetRecord, secrets: Readonly<Record<string, string>>): string {
    const hash = createHash('sha256')
    hash.update(
      JSON.stringify({
        id: record.id,
        serverKey: record.serverKey,
        config: record.config,
        secretSlots: (record.secretSlots ?? []).map(slot => ({
          ...slot,
          // Hash the secret value so rotating a PAT marks bound members configStale without exposing plaintext.
          valueDigest: secrets[slot.secretId]
            ? createHash('sha256').update(secrets[slot.secretId]!).digest('hex').slice(0, 12)
            : '',
        })),
      }),
    )
    return hash.digest('hex').slice(0, 16)
  }

  private hydrateMcpAsset(record: StoredMcpAssetRecord, secrets: Readonly<Record<string, string>>): LibraryMcpAsset {
    const secretSlots = record.secretSlots?.map(slot => {
      const val = secrets[slot.secretId]
      return {
        ...slot,
        configured: Boolean(val),
        ...(val ? { maskedHint: maskSecretHint(val) } : {}),
      }
    })
    return {
      id: record.id,
      name: record.name,
      ...(record.description ? { description: record.description } : {}),
      ...(record.presetKey ? { presetKey: record.presetKey } : {}),
      serverKey: record.serverKey,
      config: record.config,
      ...(secretSlots && secretSlots.length > 0 ? { secretSlots } : {}),
      contentHash: this.computeMcpAssetHash(record, secrets),
      updatedAt: record.updatedAt,
    }
  }

  async listMcpAssets(): Promise<LibraryMcpAsset[]> {
    const [records, secrets] = await Promise.all([this.readStoredMcpAssets(), this.readSecretsMap()])
    return records
      .map(rec => this.hydrateMcpAsset(rec, secrets))
      .sort((a, b) => a.name.localeCompare(b.name))
  }

  /**
   * Resolve a single MCP asset's runtime `McpServerConfig` with host-vault secrets and
   * fallback host environment variables injected strictly in memory.
   */
  async resolveMcpAssetForRuntime(
    assetId: string,
    resolveEnvSecret: (key: string) => string | undefined,
    accountId?: string,
    options?: { readonly requireCredentials?: boolean },
  ): Promise<{ readonly asset: LibraryMcpAsset; readonly serverKey: string; readonly config: McpServerConfig } | null> {
    const [records, secrets] = await Promise.all([this.readStoredMcpAssets(), this.readSecretsMap()])
    const record = records.find(r => r.id === assetId)
    if (!record) return null
    const slots = (record.secretSlots ?? []).filter(slot => (slot.accountId ?? 'default') === (accountId ?? 'default'))
    if (!slots.length && (accountId || record.secretSlots?.length)) {
      throw new TeamCraftError('library/account-required', `Select a valid account for "${assetId}"`)
    }
    const asset = this.hydrateMcpAsset({ ...record, secretSlots: slots }, secrets)

    const env: Record<string, string> = {}
    if (record.config.env) {
      for (const [k, v] of Object.entries(record.config.env)) {
        env[k] = v.replace(/\$\{secret:([^}]+)\}/g, (_m, key: string) => resolveEnvSecret(key) ?? '')
      }
    }

    const headers: Record<string, string> = {}
    if (record.config.headers) {
      for (const [k, v] of Object.entries(record.config.headers)) {
        if (slots.some(s => s.target === 'header' && s.fieldName.toLowerCase() === k.toLowerCase())) continue
        const replaced = v.replace(/\$\{secret:([^}]+)\}/g, (_m, key: string) => resolveEnvSecret(key) ?? '')
        if (!v.includes('${secret:') || replaced.trim() !== '' && replaced.trim() !== 'Bearer') {
          headers[k] = replaced
        }
      }
    }

    for (const slot of slots) {
      const vaultValue = secrets[slot.secretId]?.trim()
      const envFallback = slot.fallbackEnvVar ? resolveEnvSecret(slot.fallbackEnvVar)?.trim() : undefined
      const effectiveSecret = vaultValue || envFallback
      if (options?.requireCredentials !== false && slot.accountId && !effectiveSecret) {
        throw new TeamCraftError('library/account-unavailable', `Credential unavailable for "${assetId}" (${slot.accountName})`)
      }
      const formatted = effectiveSecret ? `${slot.prefix ?? ''}${effectiveSecret}` : undefined
      if (slot.target === 'header') {
        if (formatted) headers[slot.fieldName] = formatted
        else delete headers[slot.fieldName]
      } else if (slot.target === 'env') {
        if (formatted) env[slot.fieldName] = formatted
        else delete env[slot.fieldName]
      }
    }

    const resolvedConfig: McpServerConfig = {
      ...record.config,
      ...(Object.keys(headers).length > 0 ? { headers } : record.config.headers ? { headers: {} } : {}),
      ...(Object.keys(env).length > 0 ? { env } : record.config.env ? { env: {} } : {}),
    }

    return { asset, serverKey: record.serverKey, config: resolvedConfig }
  }

  /** All fields of the selected account must be available, not those of unrelated accounts. */
  unavailableAccounts(asset: LibraryMcpAsset, resolveEnvSecret: (key: string) => string | undefined) {
    const missing = new Map<string, string>()
    for (const slot of asset.secretSlots ?? []) {
      if (!slot.configured && !(slot.fallbackEnvVar && resolveEnvSecret(slot.fallbackEnvVar)?.trim())) {
        missing.set(slot.accountId ?? 'default', slot.fallbackEnvVar ?? slot.fieldName)
      }
    }
    return missing
  }

  async isMcpAssetAuthReady(
    target: string | LibraryMcpAsset,
    resolveEnvSecret: (key: string) => string | undefined,
    accountId?: string,
  ): Promise<{ readonly ready: boolean; readonly missingSlot?: string }> {
    const asset = typeof target === 'string' ? (await this.listMcpAssets()).find(a => a.id === target) : target
    if (!asset) return { ready: false, missingSlot: String(target) }
    const missing = this.unavailableAccounts(asset, resolveEnvSecret)
    const slots = asset.secretSlots ?? []
    if (accountId && !slots.some(slot => (slot.accountId ?? 'default') === accountId)) {
      return { ready: false, missingSlot: accountId }
    }
    if (!slots.length || (accountId ? !missing.has(accountId) : slots.some(slot => !missing.has(slot.accountId ?? 'default')))) {
      return { ready: true }
    }
    return { ready: false, missingSlot: accountId ? missing.get(accountId) : missing.values().next().value }
  }

  async saveMcpAsset(input: LibraryMcpAssetSaveInput): Promise<LibraryMcpAsset> {
    const cleanId = input.id.trim().toLowerCase()
    if (!ASSET_ID_RE.test(cleanId)) {
      throw new TeamCraftError('library/invalid-id', `Invalid MCP asset id "${input.id}" (lowercase letters, digits, - or _)`)
    }
    const cleanName = input.name.trim()
    if (!cleanName) {
      throw new TeamCraftError('library/empty-name', 'MCP asset display name must not be empty')
    }
    const cleanServerKey = input.serverKey.trim()
    if (!SAFE_SERVER_KEY_RE.test(cleanServerKey) || cleanServerKey === RESERVED_MCP_TEAM_NAME || ['__proto__', 'constructor', 'prototype'].includes(cleanServerKey)) {
      throw new TeamCraftError('library/invalid-server-key', `Invalid or reserved MCP server key "${input.serverKey}"`)
    }

    const parsedConfig = mcpJsonSchema.safeParse({ mcpServers: { [cleanServerKey]: input.config } })
    if (!parsedConfig.success) {
      const issue = parsedConfig.error.issues[0]
      throw new TeamCraftError('library/invalid-mcp-config', `Invalid MCP config: ${issue?.message ?? 'schema mismatch'}`)
    }
    const validatedConfig = parsedConfig.data.mcpServers[cleanServerKey]!
    for (const fields of [validatedConfig.headers, validatedConfig.env]) {
      for (const [key, value] of Object.entries(fields ?? {})) {
        if (/(?:^|[-_])(?:authorization|token|api[-_]?key|secret|password|cookie)$/i.test(key) &&
            value.trim() && !/^(?:[\w-]+ +)?\$\{secret:[^}]+\}$/.test(value.trim())) {
          throw new TeamCraftError('library/inline-credential', 'Use a connected account for credentials')
        }
      }
    }

    const records = await this.readStoredMcpAssets()
    const sourceId = input.sourceId?.trim().toLowerCase()
    if (input.mode === 'create' && sourceId && sourceId !== cleanId) {
      throw new TeamCraftError('library/invalid-id', 'A new asset cannot replace another asset')
    }
    const existingIdx = records.findIndex(r => r.id === (sourceId ?? cleanId))
    if (input.mode === 'create' && records.some(r => r.id === cleanId)) {
      throw new TeamCraftError('library/already-exists', `MCP asset "${cleanId}" already exists`)
    }
    if (input.mode === 'edit' && existingIdx < 0) {
      throw new TeamCraftError('library/not-found', `MCP asset "${sourceId ?? cleanId}" does not exist`)
    }
    if (sourceId && sourceId !== cleanId && records.some(r => r.id === cleanId)) {
      throw new TeamCraftError('library/already-exists', `MCP asset "${cleanId}" already exists`)
    }

    const secrets = await this.readSecretsMap()
    const oldSlots = existingIdx >= 0 ? (records[existingIdx]!.secretSlots ?? []) : []
    const nextSlots = (input.secretSlots ?? []).map(slot => ({
      secretId: slot.secretId.trim(),
      ...(slot.accountId !== undefined ? {
        accountId: slot.accountId.trim(),
        accountName: slot.accountName?.trim(),
        accountLogin: slot.accountLogin?.trim(),
      } : {}),
      target: slot.target,
      fieldName: slot.fieldName.trim(),
      ...(slot.prefix !== undefined ? { prefix: slot.prefix } : {}),
      ...(slot.fallbackEnvVar?.trim() ? { fallbackEnvVar: slot.fallbackEnvVar.trim() } : {}),
    }))

    // Vault keys are unique to one asset and cannot be reused to read another account.
    const keptSecretIds = new Set<string>()
    const otherSecrets = new Set(records.flatMap((r, i) => i === existingIdx ? [] : (r.secretSlots ?? []).map(s => s.secretId)))
    const accounts = new Map<string, { name?: string; login?: string }>()
    for (const slot of nextSlots) {
      const id = slot.secretId
      const old = oldSlots.find(s => s.secretId === id)
      if (!id || ['__proto__', 'constructor', 'prototype'].includes(id) || keptSecretIds.has(id) ||
          otherSecrets.has(id) || (!old && Object.hasOwn(secrets, id)) ||
          (old && (old.accountId ?? 'default') !== (slot.accountId ?? 'default'))) {
        throw new TeamCraftError('library/invalid-secret', 'Invalid or duplicate credential reference')
      }
      keptSecretIds.add(id)
      if (slot.accountId !== undefined) {
        if (!ASSET_ID_RE.test(slot.accountId) || !slot.accountName || !slot.accountLogin ||
            !SAFE_SERVER_KEY_RE.test(slot.fieldName) || slot.target !== (validatedConfig.transport === 'stdio' ? 'env' : 'header') ||
            (slot.fallbackEnvVar && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(slot.fallbackEnvVar))) {
          throw new TeamCraftError('library/invalid-account', 'Invalid account name, login or credential field')
        }
        const prior = accounts.get(slot.accountId)
        if ((prior && (prior.name !== slot.accountName || prior.login !== slot.accountLogin)) ||
            (!prior && [...accounts.values()].some(a => a.name === slot.accountName))) {
          throw new TeamCraftError('library/duplicate-account', 'Use a unique account name')
        }
        accounts.set(slot.accountId, { name: slot.accountName, login: slot.accountLogin })
      }
    }
    if (accounts.size && nextSlots.some(slot => !slot.accountId)) {
      throw new TeamCraftError('library/invalid-account', 'Cannot mix named and anonymous slots')
    }
    let secretsMutated = false
    for (const old of oldSlots) {
      if (!keptSecretIds.has(old.secretId) && Object.hasOwn(secrets, old.secretId)) {
        delete secrets[old.secretId]
        secretsMutated = true
      }
    }

    // Apply secret value updates (only when explicitly supplied)
    if (input.secretValues) {
      for (const [secretId, rawVal] of Object.entries(input.secretValues)) {
        if (!keptSecretIds.has(secretId)) throw new TeamCraftError('library/invalid-secret', 'Unknown credential reference')
        if (rawVal === null || rawVal.trim() === '') {
          if (Object.hasOwn(secrets, secretId)) {
            delete secrets[secretId]
            secretsMutated = true
          }
        } else {
          secrets[secretId] = rawVal.trim()
          secretsMutated = true
        }
      }
    }

    if (input.presetKey === 'github' && !nextSlots.length) {
      throw new TeamCraftError('library/account-required', 'GitHub requires an account')
    }
    for (const slot of nextSlots) {
      if (slot.accountId && !secrets[slot.secretId] && !slot.fallbackEnvVar) {
        throw new TeamCraftError('library/account-required', 'Provide a token or host environment variable for each account')
      }
    }

    const now = new Date().toISOString()
    const nextRecord: StoredMcpAssetRecord = {
      id: cleanId,
      name: cleanName,
      ...(input.description?.trim() ? { description: input.description.trim() } : {}),
      ...(input.presetKey ? { presetKey: input.presetKey } : {}),
      serverKey: cleanServerKey,
      config: validatedConfig,
      ...(nextSlots.length > 0 ? { secretSlots: nextSlots } : {}),
      updatedAt: now,
    }

    const nextRecords =
      existingIdx >= 0
        ? records.map((r, i) => (i === existingIdx ? nextRecord : r))
        : [...records, nextRecord]

    if (secretsMutated) {
      await this.writeSecretsMap(secrets)
    }
    await writeAtomicJson(this.mcpAssetsFile, { version: 1, assets: nextRecords } satisfies StoredMcpAssetsFile)
    return this.hydrateMcpAsset(nextRecord, secrets)
  }

  async deleteMcpAsset(assetId: string): Promise<void> {
    const cleanId = assetId.trim().toLowerCase()
    const records = await this.readStoredMcpAssets()
    const target = records.find(r => r.id === cleanId)
    if (!target) {
      throw new TeamCraftError('library/not-found', `MCP asset "${assetId}" was not found`)
    }
    const nextRecords = records.filter(r => r.id !== cleanId)
    if (target.secretSlots?.length) {
      const secrets = await this.readSecretsMap()
      let mutated = false
      for (const slot of target.secretSlots) {
        if (Object.hasOwn(secrets, slot.secretId)) {
          delete secrets[slot.secretId]
          mutated = true
        }
      }
      if (mutated) {
        await this.writeSecretsMap(secrets)
      }
    }
    await writeAtomicJson(this.mcpAssetsFile, { version: 1, assets: nextRecords } satisfies StoredMcpAssetsFile)
  }

  async listSkillAssets(): Promise<LibrarySkillAsset[]> {
    if (!(await existsDir(this.skillsRootDir))) return []
    const [entries, sources] = await Promise.all([
      readdir(this.skillsRootDir, { withFileTypes: true }),
      this.readSkillSources(),
    ])
    const out: LibrarySkillAsset[] = []
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue
      const skillDir = assertInsideRoot(this.skillsRootDir, join(this.skillsRootDir, entry.name))
      const skillFile = join(skillDir, 'SKILL.md')
      if (!(await existsFile(skillFile))) continue
      const loaded = await this.loadSkillAssetFromDir(entry.name, skillDir, sources[entry.name])
      out.push(loaded)
    }
    return out.sort((a, b) => a.id.localeCompare(b.id))
  }

  async loadSkillAsset(assetId: string): Promise<LibrarySkillAsset | null> {
    const safeId = sanitizePathSegment(assetId)
    const skillDir = assertInsideRoot(this.skillsRootDir, join(this.skillsRootDir, safeId))
    if (!(await existsFile(join(skillDir, 'SKILL.md')))) return null
    const sources = await this.readSkillSources()
    return this.loadSkillAssetFromDir(safeId, skillDir, sources[safeId])
  }

  private async loadSkillAssetFromDir(
    id: string,
    skillDir: string,
    installSource?: LibrarySkillInstallSource,
  ): Promise<LibrarySkillAsset> {
    const skillFile = join(skillDir, 'SKILL.md')
    const [content, files, contentHash, info] = await Promise.all([
      readFile(skillFile, 'utf8'),
      collectSkillAssets(skillDir),
      computeDirHash(skillDir),
      stat(skillFile),
    ])
    const meta = parseSkillFrontmatter(content, id)
    return {
      id,
      name: meta.name,
      description: meta.description,
      skillDir,
      skillFile,
      content,
      files,
      contentHash,
      updatedAt: info.mtime.toISOString(),
      ...(installSource ? { installSource } : {}),
    }
  }

  /**
   * Atomically install or update a skill asset from a staged local directory (e.g. `npx skills add`).
   */
  async installSkillFromDirectory(input: {
    readonly id: string
    readonly sourceDir: string
    readonly installSource: Omit<LibrarySkillInstallSource, 'installedAt' | 'updatedAt'>
    readonly allowOverwrite?: boolean
  }): Promise<LibrarySkillAsset> {
    const safeId = sanitizePathSegment(input.id.trim())
    if (!safeId || safeId.startsWith('.')) {
      throw new TeamCraftError('library/invalid-id', `Invalid skill asset id "${input.id}"`)
    }
    if (!(await existsFile(join(input.sourceDir, 'SKILL.md')))) {
      throw new TeamCraftError('library/empty-skill', `Staged skill "${safeId}" is missing SKILL.md`)
    }

    await mkdir(this.skillsRootDir, { recursive: true })
    const targetDir = assertInsideRoot(this.skillsRootDir, join(this.skillsRootDir, safeId))
    const exists = await existsDir(targetDir)
    if (exists && !input.allowOverwrite) {
      throw new TeamCraftError('library/already-exists', `Skill asset "${safeId}" already exists`)
    }

    const backupDir = join(this.skillsRootDir, `.${safeId}.bak-${process.pid}-${Date.now()}`)
    let movedBackup = false
    try {
      if (exists) {
        await rename(targetDir, backupDir)
        movedBackup = true
      }
      await cp(input.sourceDir, targetDir, { recursive: true, force: true })
      if (movedBackup) {
        await rm(backupDir, { recursive: true, force: true }).catch(() => undefined)
      }
    } catch (err) {
      await rm(targetDir, { recursive: true, force: true }).catch(() => undefined)
      if (movedBackup) {
        await rename(backupDir, targetDir).catch(() => undefined)
      }
      throw err
    }

    const now = new Date().toISOString()
    const sources = await this.readSkillSources()
    const previous = sources[safeId]
    const nextSource: LibrarySkillInstallSource = {
      ...input.installSource,
      installedAt: previous?.installedAt ?? now,
      updatedAt: now,
    }
    sources[safeId] = nextSource
    await this.writeSkillSources(sources)
    return this.loadSkillAssetFromDir(safeId, targetDir, nextSource)
  }

  async saveSkillAsset(input: LibrarySkillAssetSaveInput): Promise<LibrarySkillAsset> {
    const safeId = sanitizePathSegment(input.id.trim())
    if (!safeId || safeId.startsWith('.')) {
      throw new TeamCraftError('library/invalid-id', `Invalid skill asset id "${input.id}"`)
    }
    if (!input.content.trim()) {
      throw new TeamCraftError('library/empty-skill', 'SKILL.md content must not be empty')
    }

    await mkdir(this.skillsRootDir, { recursive: true })
    const targetDir = assertInsideRoot(this.skillsRootDir, join(this.skillsRootDir, safeId))
    const safeSource = input.sourceId ? sanitizePathSegment(input.sourceId.trim()) : undefined
    const sourceDir = safeSource ? assertInsideRoot(this.skillsRootDir, join(this.skillsRootDir, safeSource)) : undefined

    const targetExists = await existsFile(join(targetDir, 'SKILL.md'))
    if (input.mode === 'create' && targetExists) {
      throw new TeamCraftError('library/already-exists', `Skill asset "${safeId}" already exists`)
    }
    if (input.mode === 'edit' && !(safeSource ? await existsFile(join(sourceDir!, 'SKILL.md')) : targetExists)) {
      throw new TeamCraftError('library/not-found', `Skill asset "${safeSource ?? safeId}" does not exist`)
    }
    if (safeSource && safeSource !== safeId && targetExists) {
      throw new TeamCraftError('library/already-exists', `Skill asset "${safeId}" already exists`)
    }

    // Validate byte budgets and paths upfront
    let totalBytes = 0
    const deleteFiles = (input.deleteFiles ?? []).map(normalizeSkillRelPath)
    const upsertFiles = (input.upsertFiles ?? []).map(item => {
      const relativePath = normalizeSkillRelPath(item.relativePath)
      const buf = item.encoding === 'base64' ? Buffer.from(item.content, 'base64') : Buffer.from(item.content, 'utf8')
      if (buf.byteLength > SKILL_ASSET_MAX_FILE_BYTES) {
        throw new TeamCraftError(
          'library/skill-asset-too-large',
          `Skill asset "${relativePath}" exceeds ${Math.round(SKILL_ASSET_MAX_FILE_BYTES / (1024 * 1024))} MB limit`,
        )
      }
      totalBytes += buf.byteLength
      if (totalBytes > SKILL_ASSET_MAX_TOTAL_BYTES) {
        throw new TeamCraftError(
          'library/skill-asset-too-large',
          `Total uploaded files exceed ${Math.round(SKILL_ASSET_MAX_TOTAL_BYTES / (1024 * 1024))} MB limit`,
        )
      }
      return { relativePath, buf }
    })

    // Rename in place cleanly via copy + remove
    if (sourceDir && safeSource !== safeId && (await existsDir(sourceDir))) {
      await cp(sourceDir, targetDir, { recursive: true, force: true })
      await rm(sourceDir, { recursive: true, force: true })
    }
    await mkdir(targetDir, { recursive: true })

    for (const relPath of deleteFiles) {
      const target = assertInsideRoot(targetDir, resolve(targetDir, relPath))
      await rm(target, { force: true })
      await pruneEmptyParents(targetDir, dirname(target))
    }
    for (const up of upsertFiles) {
      const target = assertInsideRoot(targetDir, resolve(targetDir, up.relativePath))
      await mkdir(dirname(target), { recursive: true })
      await writeFile(target, up.buf)
    }
    await writeFile(join(targetDir, 'SKILL.md'), input.content, 'utf8')

    const finalAssets = await collectSkillAssets(targetDir)
    if (finalAssets.length > SKILL_ASSET_MAX_FILES_PER_SKILL) {
      throw new TeamCraftError(
        'library/skill-too-many-files',
        `Skill "${safeId}" has ${finalAssets.length} files (limit: ${SKILL_ASSET_MAX_FILES_PER_SKILL})`,
      )
    }

    const sources = await this.readSkillSources()
    if (safeSource && safeSource !== safeId && sources[safeSource]) {
      sources[safeId] = sources[safeSource]!
      delete sources[safeSource]
      await this.writeSkillSources(sources)
    }
    return this.loadSkillAssetFromDir(safeId, targetDir, sources[safeId])
  }

  async readSkillAssetFile(assetId: string, relativePath: string): Promise<RoleSkillFileContent> {
    const safeId = sanitizePathSegment(assetId)
    const cleanRel = normalizeSkillRelPath(relativePath)
    const skillDir = assertInsideRoot(this.skillsRootDir, join(this.skillsRootDir, safeId))
    const targetPath = assertInsideRoot(skillDir, resolve(skillDir, cleanRel))
    const info = await stat(targetPath).catch(() => null)
    if (!info?.isFile()) {
      throw new TeamCraftError('library/skill-asset-not-found', `Skill file "${cleanRel}" not found`)
    }
    if (info.size > SKILL_ASSET_MAX_INLINE_EDIT_BYTES) {
      throw new TeamCraftError('library/skill-asset-too-large', `Skill file "${cleanRel}" exceeds inline edit limit`)
    }
    const buf = await readFile(targetPath)
    if (buf.includes(0) || !isSkillAssetTextPath(cleanRel)) {
      throw new TeamCraftError('library/skill-asset-binary', `Skill file "${cleanRel}" is binary and cannot be edited as text`)
    }
    return {
      relativePath: cleanRel,
      content: buf.toString('utf8'),
      sizeBytes: buf.byteLength,
    }
  }

  async deleteSkillAsset(assetId: string): Promise<void> {
    const safeId = sanitizePathSegment(assetId)
    const targetDir = assertInsideRoot(this.skillsRootDir, join(this.skillsRootDir, safeId))
    if (!(await existsDir(targetDir))) {
      throw new TeamCraftError('library/not-found', `Skill asset "${assetId}" was not found`)
    }
    await rm(targetDir, { recursive: true, force: true })
    const sources = await this.readSkillSources()
    if (sources[safeId]) {
      delete sources[safeId]
      await this.writeSkillSources(sources)
    }
  }

  async getSnapshot(): Promise<LibrarySnapshot> {
    const [mcpAssets, skillAssets] = await Promise.all([this.listMcpAssets(), this.listSkillAssets()])
    return { mcpAssets, skillAssets }
  }
}

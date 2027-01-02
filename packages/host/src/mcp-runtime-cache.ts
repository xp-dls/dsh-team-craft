/**
 * Cross-platform MCP runtime preparation, 3-tier npm package reuse
 * (global -> npm _npx cache -> Team Craft managed cache), single-flight
 * background prewarm, Windows stdio command normalization, and readiness probing.
 *
 * Keeps on-disk `mcp.json` portable and clean; all path/command rewrites happen
 * strictly in memory right before handing `LoadedRolePack.mcp` to runtime adapters.
 */

import { spawn } from 'node:child_process'
import { access, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, delimiter, dirname, extname, isAbsolute, join, resolve } from 'node:path'
import {
  assertInsideRoot,
  type McpJsonConfig,
  type McpRuntimeSource,
  type McpServerConfig,
  type McpServerStatusEntry,
  type McpStatusSnapshot,
} from '@magic-agents/dsh-team-craft/shared'

export interface ParsedNpxInvocation {
  readonly packageSpec: string
  readonly packageName: string
  readonly requestedVersion?: string
  readonly explicitBin?: string
  readonly binArgs: readonly string[]
}

export interface ResolvedMcpPackage {
  readonly source: 'global' | 'npx-cache' | 'managed-cache'
  readonly packageName: string
  readonly version?: string
  readonly packageDir: string
  readonly entryPath: string
  readonly mtimeMs: number
}

export interface McpRuntimeInstallResult {
  readonly version?: string
}

export type McpPackageInstaller = (req: {
  readonly targetDir: string
  readonly packageSpec: string
  readonly forceUpdate: boolean
}) => Promise<void>

export interface McpRuntimeManagerOptions {
  /** Root directory for Team Craft managed MCP cache (e.g. `~/.dsh/team-craft/mcp-runtime`). */
  readonly cacheRootDir: string
  readonly platform?: NodeJS.Platform
  readonly env?: Readonly<Record<string, string | undefined>>
  readonly globalNodeModulesDirs?: readonly string[]
  readonly npxCacheDirs?: readonly string[]
  readonly nodeExecutable?: string
  readonly npxCliPath?: string
  readonly chromePaths?: readonly string[]
  readonly playwrightBrowsersDirs?: readonly string[]
  readonly installer?: McpPackageInstaller
}

const SAFE_NPM_SPEC_RE = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*(?:@[a-z0-9][a-z0-9._+-]*)?$/i
const EXACT_SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/
const GITHUB_MCP_ENDPOINT = 'https://api.githubcopilot.com/mcp/'
const GITHUB_MCP_SECRET_HEADER = 'Bearer ${secret:GITHUB_MCP_TOKEN}'
const GITHUB_MCP_SECRET_KEY = 'GITHUB_MCP_TOKEN'

async function isFile(filePath: string): Promise<boolean> {
  try {
    return (await stat(filePath)).isFile()
  } catch {
    return false
  }
}

async function isDir(dirPath: string): Promise<boolean> {
  try {
    return (await stat(dirPath)).isDirectory()
  } catch {
    return false
  }
}

function splitPackageSpec(rawSpec: string): { packageName: string; requestedVersion?: string } | null {
  const spec = rawSpec.trim()
  if (!spec || spec.includes('..') || !SAFE_NPM_SPEC_RE.test(spec)) return null
  if (spec.startsWith('@')) {
    const slash = spec.indexOf('/')
    if (slash <= 1) return null
    const at = spec.indexOf('@', slash + 1)
    if (at === -1) return { packageName: spec }
    const packageName = spec.slice(0, at)
    const requestedVersion = spec.slice(at + 1)
    return packageName && requestedVersion ? { packageName, requestedVersion } : null
  }
  const at = spec.indexOf('@')
  if (at === -1) return { packageName: spec }
  const packageName = spec.slice(0, at)
  const requestedVersion = spec.slice(at + 1)
  return packageName && requestedVersion ? { packageName, requestedVersion } : null
}

/**
 * Parse `npx -y <pkg> [args...]` invocations into structured package metadata.
 * Returns `null` when the command is not `npx` or has an unsupported/unsafe package spec.
 */
export function parseNpxPackageInvocation(
  command: string,
  args?: readonly string[],
): ParsedNpxInvocation | null {
  const cmdBase = basename(command.trim()).toLowerCase()
  if (cmdBase !== 'npx' && cmdBase !== 'npx.cmd' && cmdBase !== 'npx.exe') {
    return null
  }
  const list = [...(args ?? [])]
  let idx = 0
  let flagPackage: string | undefined

  while (idx < list.length) {
    const token = list[idx]!
    if (token === '--') {
      idx += 1
      break
    }
    if (token === '-y' || token === '--yes' || token === '-q' || token === '--quiet' || token === '--no' || token === '--no-install' || token === '--prefer-offline') {
      idx += 1
      continue
    }
    if (token === '-p' || token === '--package') {
      if (idx + 1 >= list.length) return null
      flagPackage = list[idx + 1]
      idx += 2
      continue
    }
    if (token.startsWith('--package=')) {
      flagPackage = token.slice('--package='.length)
      idx += 1
      continue
    }
    if (token.startsWith('-')) {
      // Unknown npx option before package; bail out safely to fallback normalization.
      return null
    }
    break
  }

  if (flagPackage) {
    const split = splitPackageSpec(flagPackage)
    if (!split) return null
    const explicitBin = list[idx]
    const binArgs = explicitBin ? list.slice(idx + 1) : []
    return {
      packageSpec: flagPackage.trim(),
      packageName: split.packageName,
      ...(split.requestedVersion ? { requestedVersion: split.requestedVersion } : {}),
      ...(explicitBin ? { explicitBin } : {}),
      binArgs,
    }
  }

  const rawSpec = list[idx]
  if (!rawSpec) return null
  const split = splitPackageSpec(rawSpec)
  if (!split) return null
  return {
    packageSpec: rawSpec.trim(),
    packageName: split.packageName,
    ...(split.requestedVersion ? { requestedVersion: split.requestedVersion } : {}),
    binArgs: list.slice(idx + 1),
  }
}

export function sanitizeManagedCacheSlug(packageName: string, requestedVersion?: string): string {
  const versionSuffix = requestedVersion && EXACT_SEMVER_RE.test(requestedVersion) ? `-${requestedVersion}` : ''
  const raw = `${packageName}${versionSuffix}`
    .replace(/^@/, 'scope-')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
  return raw || 'mcp-pkg'
}

async function resolvePackageBinFromNodeModules(
  nodeModulesDir: string,
  packageName: string,
  source: ResolvedMcpPackage['source'],
  requestedVersion?: string,
  explicitBin?: string,
): Promise<ResolvedMcpPackage | null> {
  const pkgSegments = packageName.split('/')
  const pkgDir = assertInsideRoot(nodeModulesDir, join(nodeModulesDir, ...pkgSegments))
  const pkgJsonPath = join(pkgDir, 'package.json')
  let pkgRaw: string
  let pkgMtimeMs = 0
  try {
    const info = await stat(pkgJsonPath)
    if (!info.isFile()) return null
    pkgMtimeMs = info.mtimeMs
    pkgRaw = await readFile(pkgJsonPath, 'utf8')
  } catch {
    return null
  }

  let parsed: { name?: unknown; version?: unknown; bin?: unknown }
  try {
    parsed = JSON.parse(pkgRaw) as { name?: unknown; version?: unknown; bin?: unknown }
  } catch {
    return null
  }

  const installedVersion = typeof parsed.version === 'string' ? parsed.version.trim() : undefined
  if (requestedVersion && EXACT_SEMVER_RE.test(requestedVersion) && installedVersion !== requestedVersion) {
    return null
  }

  let relBin: string | undefined
  if (typeof parsed.bin === 'string') {
    relBin = parsed.bin
  } else if (parsed.bin && typeof parsed.bin === 'object' && !Array.isArray(parsed.bin)) {
    const binRecord = parsed.bin as Record<string, unknown>
    const unscopedName = packageName.includes('/') ? packageName.split('/').pop()! : packageName
    const preferredKeys = [explicitBin, unscopedName, ...Object.keys(binRecord)].filter(
      (k): k is string => typeof k === 'string' && k.length > 0,
    )
    for (const key of preferredKeys) {
      const candidate = binRecord[key]
      if (typeof candidate === 'string' && candidate.trim()) {
        relBin = candidate.trim()
        break
      }
    }
  }

  if (!relBin) return null
  let entryPath: string
  try {
    entryPath = assertInsideRoot(pkgDir, resolve(pkgDir, relBin))
  } catch {
    return null
  }
  if (!(await isFile(entryPath))) return null

  return {
    source,
    packageName,
    ...(installedVersion ? { version: installedVersion } : {}),
    packageDir: pkgDir,
    entryPath,
    mtimeMs: pkgMtimeMs,
  }
}

function getPathEntries(env: Readonly<Record<string, string | undefined>>): string[] {
  const raw = env.PATH ?? env.Path ?? env.path ?? ''
  return raw
    .split(delimiter)
    .map(p => p.trim().replace(/^"(.*)"$/, '$1'))
    .filter(Boolean)
}

async function resolveCommandOnPath(
  command: string,
  platform: NodeJS.Platform,
  env: Readonly<Record<string, string | undefined>>,
): Promise<string | null> {
  const trimmed = command.trim()
  if (!trimmed) return null

  const extensions =
    platform === 'win32'
      ? (extname(trimmed) ? [''] : ['.exe', '.cmd', '.bat', '.com', ''])
      : ['']

  if (isAbsolute(trimmed) || trimmed.includes('/') || trimmed.includes('\\')) {
    for (const ext of extensions) {
      const candidate = `${trimmed}${ext}`
      if (await isFile(candidate)) return candidate
    }
    return null
  }

  const dirs = getPathEntries(env)
  for (const dir of dirs) {
    for (const ext of extensions) {
      const candidate = join(dir, `${trimmed}${ext}`)
      if (await isFile(candidate)) return candidate
    }
  }
  return null
}

function isBrowserMcpPackage(packageName: string): 'chrome-devtools' | 'playwright' | null {
  const lower = packageName.toLowerCase()
  if (lower === 'chrome-devtools-mcp' || lower.endsWith('/chrome-devtools-mcp')) return 'chrome-devtools'
  if (lower === '@playwright/mcp' || lower === 'playwright-mcp') return 'playwright'
  return null
}

function isGithubPresetServer(server: McpServerConfig): boolean {
  return (
    server.transport !== 'stdio' &&
    server.url === GITHUB_MCP_ENDPOINT &&
    server.headers?.Authorization === GITHUB_MCP_SECRET_HEADER
  )
}

export class McpRuntimeManager {
  private readonly cacheRootDir: string
  private readonly platform: NodeJS.Platform
  private readonly env: Readonly<Record<string, string | undefined>>
  private readonly customGlobalDirs?: readonly string[]
  private readonly customNpxDirs?: readonly string[]
  private readonly customNodeExecutable?: string
  private readonly customNpxCliPath?: string
  private readonly customChromePaths?: readonly string[]
  private readonly customPlaywrightDirs?: readonly string[]
  private readonly installer: McpPackageInstaller

  private readonly inFlight = new Map<string, Promise<ResolvedMcpPackage>>()
  private readonly lastErrors = new Map<string, string>()
  private cachedNpmGlobalRoot: string | null | undefined

  constructor(options: McpRuntimeManagerOptions) {
    this.cacheRootDir = resolve(options.cacheRootDir)
    this.platform = options.platform ?? process.platform
    this.env = options.env ?? process.env
    this.customGlobalDirs = options.globalNodeModulesDirs
    this.customNpxDirs = options.npxCacheDirs
    this.customNodeExecutable = options.nodeExecutable
    this.customNpxCliPath = options.npxCliPath
    this.customChromePaths = options.chromePaths
    this.customPlaywrightDirs = options.playwrightBrowsersDirs
    this.installer = options.installer ?? (req => this.defaultInstallPackage(req))
  }

  private inflightKey(packageName: string, requestedVersion?: string): string {
    return `${packageName}@${requestedVersion && EXACT_SEMVER_RE.test(requestedVersion) ? requestedVersion : 'latest'}`
  }

  private async findNodeExecutable(): Promise<{ readonly command: string; readonly env?: Readonly<Record<string, string>> } | null> {
    if (this.customNodeExecutable) {
      return { command: this.customNodeExecutable }
    }
    const onPath = await resolveCommandOnPath('node', this.platform, this.env)
    if (onPath) {
      return { command: onPath }
    }
    if (process.execPath && (await isFile(process.execPath))) {
      return {
        command: process.execPath,
        ...(process.versions.electron ? { env: { ELECTRON_RUN_AS_NODE: '1' } } : {}),
      }
    }
    return null
  }

  private async findNpmCliScript(scriptName: 'npm-cli.js' | 'npx-cli.js'): Promise<string | null> {
    if (scriptName === 'npx-cli.js' && this.customNpxCliPath) {
      return (await isFile(this.customNpxCliPath)) ? this.customNpxCliPath : null
    }
    const candidates: string[] = []
    const nodeExec = await this.findNodeExecutable()
    if (nodeExec && !nodeExec.env?.ELECTRON_RUN_AS_NODE) {
      const nodeDir = dirname(nodeExec.command)
      candidates.push(
        join(nodeDir, 'node_modules', 'npm', 'bin', scriptName),
        join(dirname(nodeDir), 'lib', 'node_modules', 'npm', 'bin', scriptName),
      )
    }
    if (this.platform === 'win32') {
      if (this.env.APPDATA) {
        candidates.push(join(this.env.APPDATA, 'npm', 'node_modules', 'npm', 'bin', scriptName))
      }
      if (this.env.ProgramFiles) {
        candidates.push(join(this.env.ProgramFiles, 'nodejs', 'node_modules', 'npm', 'bin', scriptName))
      }
    }
    for (const candidate of candidates) {
      if (await isFile(candidate)) return candidate
    }
    return null
  }

  private async discoverGlobalNodeModulesDirs(): Promise<string[]> {
    if (this.customGlobalDirs) return [...this.customGlobalDirs]
    const dirs = new Set<string>()
    if (this.platform === 'win32') {
      if (this.env.APPDATA) dirs.add(join(this.env.APPDATA, 'npm', 'node_modules'))
      if (this.env.ProgramFiles) dirs.add(join(this.env.ProgramFiles, 'nodejs', 'node_modules'))
    } else {
      const home = homedir()
      dirs.add(join(home, '.npm-global', 'lib', 'node_modules'))
      dirs.add('/usr/local/lib/node_modules')
      dirs.add('/usr/lib/node_modules')
    }
    const nodeExec = await this.findNodeExecutable()
    if (nodeExec && !nodeExec.env?.ELECTRON_RUN_AS_NODE) {
      const nodeDir = dirname(nodeExec.command)
      dirs.add(join(nodeDir, 'node_modules'))
      dirs.add(join(dirname(nodeDir), 'lib', 'node_modules'))
    }
    if (this.cachedNpmGlobalRoot === undefined) {
      this.cachedNpmGlobalRoot = await this.queryNpmRootGlobal().catch(() => null)
    }
    if (this.cachedNpmGlobalRoot) dirs.add(this.cachedNpmGlobalRoot)
    return [...dirs]
  }

  private async queryNpmRootGlobal(): Promise<string | null> {
    const npmCli = await this.findNpmCliScript('npm-cli.js')
    const nodeExec = await this.findNodeExecutable()
    if (!npmCli || !nodeExec) return null
    return new Promise(resolvePromise => {
      const child = spawn(nodeExec.command, [npmCli, 'root', '-g'], {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
        env: { ...this.env, ...(nodeExec.env ?? {}) },
      })
      let out = ''
      const timer = setTimeout(() => {
        child.kill()
        resolvePromise(null)
      }, 4000)
      child.stdout?.on('data', chunk => {
        out += String(chunk)
      })
      child.on('error', () => {
        clearTimeout(timer)
        resolvePromise(null)
      })
      child.on('close', code => {
        clearTimeout(timer)
        const line = out.trim().split(/\r?\n/)[0]?.trim()
        resolvePromise(code === 0 && line ? line : null)
      })
    })
  }

  private discoverNpxCacheDirs(): string[] {
    if (this.customNpxDirs) return [...this.customNpxDirs]
    const dirs = new Set<string>()
    const envCache = this.env.NPM_CONFIG_CACHE ?? this.env.npm_config_cache
    if (envCache?.trim()) {
      dirs.add(join(envCache.trim(), '_npx'))
    }
    const home = homedir()
    if (this.platform === 'win32') {
      if (this.env.LOCALAPPDATA) {
        dirs.add(join(this.env.LOCALAPPDATA, 'npm-cache', '_npx'))
      }
      dirs.add(join(home, 'AppData', 'Local', 'npm-cache', '_npx'))
    }
    dirs.add(join(home, '.npm', '_npx'))
    return [...dirs]
  }

  private managedDirFor(packageName: string, requestedVersion?: string): string {
    const slug = sanitizeManagedCacheSlug(packageName, requestedVersion)
    return assertInsideRoot(this.cacheRootDir, join(this.cacheRootDir, slug))
  }

  /**
   * 3-tier read-only resolution:
   * 1. Global `node_modules`
   * 2. Existing npm `_npx` cache
   * 3. Team Craft managed cache (`~/.dsh/team-craft/mcp-runtime/<slug>`)
   *
   * If Team Craft's managed cache was explicitly updated more recently than `_npx`,
   * the newer managed cache entry takes precedence so manual updates take effect immediately.
   */
  async resolveCachedPackage(
    invocation: ParsedNpxInvocation,
    options?: { readonly preferManaged?: boolean },
  ): Promise<ResolvedMcpPackage | null> {
    const managedDir = this.managedDirFor(invocation.packageName, invocation.requestedVersion)
    const managedMatch = await resolvePackageBinFromNodeModules(
      join(managedDir, 'node_modules'),
      invocation.packageName,
      'managed-cache',
      invocation.requestedVersion,
      invocation.explicitBin,
    )
    if (options?.preferManaged && managedMatch) {
      return managedMatch
    }

    // Tier 1: Global npm installations
    const globalDirs = await this.discoverGlobalNodeModulesDirs()
    let globalMatch: ResolvedMcpPackage | null = null
    for (const dir of globalDirs) {
      if (!(await isDir(dir))) continue
      const match = await resolvePackageBinFromNodeModules(
        dir,
        invocation.packageName,
        'global',
        invocation.requestedVersion,
        invocation.explicitBin,
      )
      if (match) {
        globalMatch = match
        break
      }
    }
    if (globalMatch) {
      if (managedMatch && managedMatch.mtimeMs > globalMatch.mtimeMs) {
        return managedMatch
      }
      return globalMatch
    }

    // Tier 2: Existing npm `_npx` cache (reuse packages previously fetched via `npx`)
    let bestNpxMatch: ResolvedMcpPackage | null = null
    for (const npxRoot of this.discoverNpxCacheDirs()) {
      if (!(await isDir(npxRoot))) continue
      let entries
      try {
        entries = await readdir(npxRoot, { withFileTypes: true })
      } catch {
        continue
      }
      for (const entry of entries) {
        if (!entry.isDirectory()) continue
        const candidate = await resolvePackageBinFromNodeModules(
          join(npxRoot, entry.name, 'node_modules'),
          invocation.packageName,
          'npx-cache',
          invocation.requestedVersion,
          invocation.explicitBin,
        )
        if (candidate && (!bestNpxMatch || candidate.mtimeMs > bestNpxMatch.mtimeMs)) {
          bestNpxMatch = candidate
        }
      }
    }

    if (bestNpxMatch && managedMatch) {
      return managedMatch.mtimeMs >= bestNpxMatch.mtimeMs ? managedMatch : bestNpxMatch
    }
    return bestNpxMatch ?? managedMatch
  }

  private async defaultInstallPackage(req: {
    readonly targetDir: string
    readonly packageSpec: string
    readonly forceUpdate: boolean
  }): Promise<void> {
    await mkdir(req.targetDir, { recursive: true })
    const pkgJsonPath = join(req.targetDir, 'package.json')
    if (!(await isFile(pkgJsonPath))) {
      await writeFile(
        pkgJsonPath,
        JSON.stringify({ name: 'tc-mcp-cache', private: true, version: '0.0.0' }, null, 2) + '\n',
        'utf8',
      )
    }

    const nodeExec = await this.findNodeExecutable()
    const npmCli = await this.findNpmCliScript('npm-cli.js')

    const runNpmInstall = async (extraFlags: readonly string[]): Promise<void> => {
      const npmArgs = [
        'install',
        '--no-audit',
        '--no-fund',
        '--save=false',
        ...extraFlags,
        '--prefix',
        req.targetDir,
        req.packageSpec,
      ]

      let command: string
      let args: string[]
      let extraEnv: Record<string, string> = {}

      if (nodeExec && npmCli) {
        command = nodeExec.command
        args = [npmCli, ...npmArgs]
        extraEnv = { ...(nodeExec.env ?? {}) }
      } else {
        const npmBin = await resolveCommandOnPath('npm', this.platform, this.env)
        if (!npmBin) {
          throw new Error('Node.js / npm is not installed or not found on PATH.')
        }
        if (this.platform === 'win32' && /\.(?:cmd|bat)$/i.test(npmBin)) {
          command = this.env.ComSpec || 'cmd.exe'
          args = ['/d', '/s', '/c', npmBin, ...npmArgs]
        } else {
          command = npmBin
          args = npmArgs
        }
      }

      await new Promise<void>((resolvePromise, reject) => {
        const child = spawn(command, args, {
          cwd: req.targetDir,
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
          env: { ...this.env, ...extraEnv },
        })
        let stderr = ''
        const timer = setTimeout(() => {
          child.kill()
          reject(new Error(`Timed out installing MCP package "${req.packageSpec}" after 180s.`))
        }, 180_000)

        child.stderr?.on('data', chunk => {
          if (stderr.length < 4000) stderr += String(chunk)
        })
        child.on('error', err => {
          clearTimeout(timer)
          reject(err)
        })
        child.on('close', code => {
          clearTimeout(timer)
          if (code === 0) {
            resolvePromise()
          } else {
            reject(new Error(`npm install "${req.packageSpec}" failed (exit ${code}): ${stderr.trim() || 'unknown error'}`))
          }
        })
      })
    }

    try {
      await runNpmInstall([])
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      // Stale local npm packument caches (e.g. user `.npmrc` prefer-offline or recently published
      // transitive alpha deps like `@playwright/mcp` -> `playwright@*-alpha-*`) trigger ETARGET.
      // Retry once with `--prefer-online` to refresh registry metadata while reusing cached tarballs.
      if (/\b(?:ETARGET|notarget)\b/i.test(msg)) {
        await runNpmInstall(['--prefer-online'])
        return
      }
      throw err
    }
  }

  /**
   * Ensure an `npx` package is available locally without duplicating existing global / `_npx` installs
   * unless `forceUpdate` is requested. Protected by a single-flight lock per package spec.
   */
  async ensurePackageReady(
    invocation: ParsedNpxInvocation,
    options?: { readonly forceUpdate?: boolean },
  ): Promise<ResolvedMcpPackage> {
    const forceUpdate = options?.forceUpdate === true
    if (!forceUpdate) {
      const existing = await this.resolveCachedPackage(invocation)
      if (existing) return existing
    }

    const key = this.inflightKey(invocation.packageName, invocation.requestedVersion)
    const active = this.inFlight.get(key)
    if (active) return active

    const task = (async (): Promise<ResolvedMcpPackage> => {
      const targetDir = this.managedDirFor(invocation.packageName, invocation.requestedVersion)
      await mkdir(targetDir, { recursive: true })
      const installSpec =
        forceUpdate && !invocation.requestedVersion
          ? `${invocation.packageName}@latest`
          : invocation.packageSpec
      await this.installer({ targetDir, packageSpec: installSpec, forceUpdate })
      const resolved = await resolvePackageBinFromNodeModules(
        join(targetDir, 'node_modules'),
        invocation.packageName,
        'managed-cache',
        invocation.requestedVersion,
        invocation.explicitBin,
      )
      if (!resolved) {
        throw new Error(`Installed package "${invocation.packageName}", but could not locate its JS bin entry.`)
      }
      await writeFile(
        join(targetDir, 'meta.json'),
        JSON.stringify(
          {
            packageSpec: installSpec,
            packageName: invocation.packageName,
            version: resolved.version,
            entryPath: resolved.entryPath,
            updatedAt: new Date().toISOString(),
          },
          null,
          2,
        ) + '\n',
        'utf8',
      )
      this.lastErrors.delete(key)
      return resolved
    })()

    this.inFlight.set(key, task)
    try {
      return await task
    } catch (err) {
      this.lastErrors.set(key, err instanceof Error ? err.message : String(err))
      throw err
    } finally {
      if (this.inFlight.get(key) === task) {
        this.inFlight.delete(key)
      }
    }
  }

  /**
   * Remove Team Craft's managed local cache directory for a package spec.
   * Never touches global `node_modules` or npm's `_npx` cache.
   */
  async removeManagedPackageCache(invocation: ParsedNpxInvocation): Promise<boolean> {
    const key = this.inflightKey(invocation.packageName, invocation.requestedVersion)
    const active = this.inFlight.get(key)
    if (active) {
      await active.catch(() => undefined)
    }
    this.lastErrors.delete(key)
    const managedDir = this.managedDirFor(invocation.packageName, invocation.requestedVersion)
    if (!(await isDir(managedDir))) return false
    await rm(managedDir, { recursive: true, force: true })
    return true
  }

  /**
   * Fire-and-forget background prewarm triggered after saving a RolePack.
   * Skips packages already resolved from global or `_npx` cache to avoid duplicate installs.
   */
  prewarmEnabledServers(mcp: McpJsonConfig, enabled?: readonly string[]): void {
    for (const [name, server] of Object.entries(mcp.mcpServers)) {
      if (enabled && !enabled.includes(name)) continue
      if (server.transport !== 'stdio' || !server.command) continue
      const parsed = parseNpxPackageInvocation(server.command, server.args)
      if (!parsed) continue
      void this.ensurePackageReady(parsed, { forceUpdate: false }).catch(() => undefined)
    }
  }

  /**
   * Normalize a non-cached stdio command for Windows so downstream runtimes never hit `ENOENT`
   * when invoking `.cmd` / `.bat` shims without a shell.
   */
  async normalizeWindowsStdioCommand(
    server: McpServerConfig,
    parsedNpx?: ParsedNpxInvocation | null,
  ): Promise<McpServerConfig> {
    if (this.platform !== 'win32' || server.transport !== 'stdio' || !server.command) {
      return server
    }

    // Special case: uncached `npx` -> invoke `node.exe <npx-cli.js> ...` directly (no cmd.exe quoting issues).
    if (parsedNpx) {
      const nodeExec = await this.findNodeExecutable()
      const npxCli = await this.findNpmCliScript('npx-cli.js')
      if (nodeExec && npxCli) {
        return {
          ...server,
          command: nodeExec.command,
          args: [npxCli, ...(server.args ?? [])],
          ...(nodeExec.env ? { env: { ...nodeExec.env, ...(server.env ?? {}) } } : {}),
        }
      }
    }

    const resolved = await resolveCommandOnPath(server.command, this.platform, this.env)
    if (!resolved) return server

    const lowerExt = extname(resolved).toLowerCase()
    if (lowerExt === '.cmd' || lowerExt === '.bat') {
      const comSpec = this.env.ComSpec || 'cmd.exe'
      return {
        ...server,
        command: comSpec,
        args: ['/d', '/s', '/c', resolved, ...(server.args ?? [])],
      }
    }
    if (resolved !== server.command) {
      return { ...server, command: resolved }
    }
    return server
  }

  /**
   * Prepare `mcp.mcpServers` right before handing them to any of the 5 runtime adapters:
   * - Rewrites resolved `npx` packages (global / `_npx` / managed cache) to direct `node <bin.js>`
   * - Awaits any active single-flight prewarm for the package so runtimes don't time out cold-starting
   * - When `autoInstallOnMiss` is true, installs missing `npx` packages into managed cache first
   * - Applies Windows command normalization (`npx-cli.js` / `.exe` / `cmd.exe /d /s /c`) as fallback
   */
  async prepareRuntimeMcp(
    mcp: McpJsonConfig,
    options?: {
      readonly autoInstallOnMiss?: boolean
      readonly onWaitingPrewarm?: (serverName: string, packageSpec: string) => void
    },
  ): Promise<McpJsonConfig> {
    const out: Record<string, McpServerConfig> = {}
    const nodeExec = await this.findNodeExecutable()

    for (const [name, server] of Object.entries(mcp.mcpServers)) {
      if (server.transport !== 'stdio' || !server.command) {
        out[name] = server
        continue
      }

      const parsed = parseNpxPackageInvocation(server.command, server.args)
      if (parsed) {
        let resolved = await this.resolveCachedPackage(parsed)
        if (!resolved) {
          const key = this.inflightKey(parsed.packageName, parsed.requestedVersion)
          const pending = this.inFlight.get(key)
          if (pending) {
            options?.onWaitingPrewarm?.(name, parsed.packageSpec)
            resolved = await pending.catch(() => null)
          } else if (options?.autoInstallOnMiss) {
            options?.onWaitingPrewarm?.(name, parsed.packageSpec)
            resolved = await this.ensurePackageReady(parsed, { forceUpdate: false }).catch(() => null)
          }
        }
        if (resolved && nodeExec) {
          out[name] = {
            ...server,
            command: nodeExec.command,
            args: [resolved.entryPath, ...parsed.binArgs],
            ...(nodeExec.env ? { env: { ...nodeExec.env, ...(server.env ?? {}) } } : {}),
          }
          continue
        }
        out[name] = await this.normalizeWindowsStdioCommand(server, parsed)
        continue
      }

      out[name] = await this.normalizeWindowsStdioCommand(server, null)
    }

    return { mcpServers: out }
  }

  private async detectChromeAvailable(): Promise<boolean> {
    if (this.customChromePaths) {
      for (const p of this.customChromePaths) {
        if (await isFile(p)) return true
      }
      return false
    }
    const candidates: string[] = []
    if (this.platform === 'win32') {
      const pf = this.env.ProgramFiles || 'C:\\Program Files'
      const pf86 = this.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'
      const localApp = this.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')
      candidates.push(
        join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        join(localApp, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      )
    } else if (this.platform === 'darwin') {
      candidates.push(
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        '/Applications/Chromium.app/Contents/MacOS/Chromium',
        join(homedir(), 'Applications', 'Google Chrome.app', 'Contents', 'MacOS', 'Google Chrome'),
      )
    } else {
      for (const bin of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']) {
        if (await resolveCommandOnPath(bin, this.platform, this.env)) return true
      }
    }
    for (const candidate of candidates) {
      try {
        await access(candidate)
        return true
      } catch {
        // continue
      }
    }
    return false
  }

  private async detectPlaywrightBrowserAvailable(): Promise<boolean> {
    const dirs = this.customPlaywrightDirs
      ? [...this.customPlaywrightDirs]
      : [
          ...(this.env.PLAYWRIGHT_BROWSERS_PATH ? [this.env.PLAYWRIGHT_BROWSERS_PATH] : []),
          ...(this.platform === 'win32'
            ? [
                join(this.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'ms-playwright'),
              ]
            : this.platform === 'darwin'
              ? [join(homedir(), 'Library', 'Caches', 'ms-playwright')]
              : [join(homedir(), '.cache', 'ms-playwright')]),
        ]
    for (const dir of dirs) {
      if (!(await isDir(dir))) continue
      try {
        const entries = await readdir(dir, { withFileTypes: true })
        if (entries.some(e => e.isDirectory() && /^(?:chromium|chrome|firefox|webkit)/i.test(e.name))) {
          return true
        }
      } catch {
        // ignore unreadable dir
      }
    }
    return false
  }

  /**
   * Probe environment prerequisites and per-server readiness for the MCP UI (Phase 2).
   */
  async probeMcpStatus(
    mcp: McpJsonConfig,
    resolveSecret: (key: string) => string | undefined,
  ): Promise<McpStatusSnapshot> {
    const [nodeExec, chromeAvailable, playwrightBrowserAvailable] = await Promise.all([
      this.findNodeExecutable(),
      this.detectChromeAvailable(),
      this.detectPlaywrightBrowserAvailable(),
    ])
    const nodeAvailable = nodeExec !== null
    const githubTokenConfigured = Boolean(resolveSecret(GITHUB_MCP_SECRET_KEY)?.trim())

    const servers: Record<string, McpServerStatusEntry> = {}
    for (const [name, server] of Object.entries(mcp.mcpServers)) {
      if (isGithubPresetServer(server)) {
        servers[name] = {
          name,
          transport: server.transport,
          state: githubTokenConfigured ? 'ready' : 'needs-auth',
          source: 'remote',
          ...(githubTokenConfigured ? {} : { missingSecret: GITHUB_MCP_SECRET_KEY }),
        }
        continue
      }
      if (server.transport !== 'stdio') {
        servers[name] = {
          name,
          transport: server.transport,
          state: 'ready',
          source: 'remote',
        }
        continue
      }
      if (!server.command) {
        servers[name] = {
          name,
          transport: server.transport,
          state: 'error',
          source: 'missing',
        }
        continue
      }

      const parsed = parseNpxPackageInvocation(server.command, server.args)
      if (parsed) {
        const key = this.inflightKey(parsed.packageName, parsed.requestedVersion)
        const preparing = this.inFlight.has(key)
        const resolved = await this.resolveCachedPackage(parsed)
        const browserKind = isBrowserMcpPackage(parsed.packageName)
        const missingBrowser =
          browserKind === 'chrome-devtools'
            ? !chromeAvailable
            : browserKind === 'playwright'
              ? !chromeAvailable && !playwrightBrowserAvailable
              : false
        const lastError = this.lastErrors.get(key)

        let state: McpServerStatusEntry['state']
        if (preparing) {
          state = 'preparing'
        } else if (!nodeAvailable) {
          state = 'missing-dependency'
        } else if (missingBrowser) {
          state = 'missing-dependency'
        } else if (resolved) {
          state = 'ready'
        } else if (lastError) {
          state = 'error'
        } else {
          state = 'needs-cache'
        }

        servers[name] = {
          name,
          transport: server.transport,
          state,
          source: resolved ? resolved.source : 'missing',
          packageSpec: parsed.packageSpec,
          ...(resolved?.version ? { version: resolved.version } : {}),
          canPrepare: nodeAvailable,
          ...(missingBrowser ? { missingBrowser: true } : {}),
          ...(lastError && !resolved && !preparing ? { detail: lastError } : {}),
        }
        continue
      }

      const cmdPath = await resolveCommandOnPath(server.command, this.platform, this.env)
      servers[name] = {
        name,
        transport: server.transport,
        state: cmdPath ? 'ready' : 'missing-dependency',
        source: cmdPath ? 'command' : 'missing',
        ...(cmdPath ? {} : { detail: server.command }),
      }
    }

    return {
      platform: this.platform,
      nodeAvailable,
      chromeAvailable,
      playwrightBrowserAvailable,
      githubTokenConfigured,
      servers,
    }
  }
}

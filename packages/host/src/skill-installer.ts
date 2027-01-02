/**
 * Isolated `npx skills` installer & updater for featured Asset Library skills (e.g. Archify).
 *
 * Strategy:
 * 1. Primary: Runs `npx -y skills@latest add <source> --skill <name> --agent codex --copy --yes`
 *    inside a temporary staging directory under `<libraryRootDir>/.staging/` so it NEVER modifies
 *    the user's global `~/.agents/skills/` directory.
 * 2. Tier-1 fallback (Well-Known direct archive): When `skills` CLI hits its short (~30s) internal
 *    fetch timeout on large archives (e.g. Archify's 6.6 MB zip), fetches the exact same official
 *    `/.well-known/agent-skills/index.json` manifest, downloads ONLY the requested skill archive
 *    with a 120s timeout, verifies its official SHA-256 digest, and extracts it into staging.
 * 3. Tier-2 fallback: Retries `npx -y skills@latest add` against configured fallback sources
 *    (e.g. GitHub repo) with system proxy propagation.
 */

import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { delimiter, dirname, extname, isAbsolute, join, resolve } from 'node:path'
import {
  BUILTIN_SKILL_PRESETS,
  resolveExternalRuntimeEnv,
  TeamCraftError,
  type BuiltinSkillPreset,
  type BuiltinSkillPresetKey,
} from '@magic-agents/dsh-team-craft/shared'

export interface SkillPresetCommandRequest {
  readonly stageDir: string
  readonly source: string
  readonly skillName: string
  readonly useSystemProxy?: boolean
  readonly timeoutMs?: number
}

export type SkillPresetRunner = (req: SkillPresetCommandRequest) => Promise<void>

export type WellKnownArchiveDownloader = (req: {
  readonly stageDir: string
  readonly sourceBaseUrl: string
  readonly skillName: string
}) => Promise<void>

export interface SkillPresetInstallResult {
  readonly preset: BuiltinSkillPreset
  readonly stagedSkillDir: string
  readonly resolvedSource: string
  readonly version?: string
  readonly cleanup: () => Promise<void>
}

export interface LibrarySkillInstallerOptions {
  readonly stagingRootDir: string
  readonly platform?: NodeJS.Platform
  readonly env?: Readonly<Record<string, string | undefined>>
  readonly runner?: SkillPresetRunner
  readonly wellKnownDownloader?: WellKnownArchiveDownloader
  readonly timeoutMs?: number
  readonly archiveTimeoutMs?: number
}

const DEFAULT_NPX_TIMEOUT_MS = 60_000
const DEFAULT_ARCHIVE_TIMEOUT_MS = 120_000
const STALE_STAGE_MAX_AGE_MS = 10 * 60 * 1000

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
  const extensions = platform === 'win32' ? (extname(trimmed) ? [''] : ['.exe', '.cmd', '.bat', '.com', '']) : ['']
  if (isAbsolute(trimmed) || trimmed.includes('/') || trimmed.includes('\\')) {
    for (const ext of extensions) {
      const candidate = `${trimmed}${ext}`
      if (await isFile(candidate)) return candidate
    }
    return null
  }
  for (const dir of getPathEntries(env)) {
    for (const ext of extensions) {
      const candidate = join(dir, `${trimmed}${ext}`)
      if (await isFile(candidate)) return candidate
    }
  }
  return null
}

function resolvePowerShellExe(env: Readonly<Record<string, string | undefined>>): string {
  const sysRoot = env.SystemRoot || env.WINDIR
  return sysRoot ? join(sysRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') : 'powershell.exe'
}

async function findNodeAndNpxCli(
  platform: NodeJS.Platform,
  env: Readonly<Record<string, string | undefined>>,
): Promise<{ readonly node: string; readonly npxCli?: string; readonly extraEnv?: Record<string, string> } | null> {
  const onPath = await resolveCommandOnPath('node', platform, env)
  const node = onPath ?? (process.execPath && (await isFile(process.execPath)) ? process.execPath : null)
  if (!node) return null
  const isElectron = !onPath && Boolean(process.versions.electron)
  const extraEnv = isElectron ? { ELECTRON_RUN_AS_NODE: '1' } : undefined

  const candidates: string[] = []
  if (!isElectron) {
    const nodeDir = dirname(node)
    candidates.push(
      join(nodeDir, 'node_modules', 'npm', 'bin', 'npx-cli.js'),
      join(dirname(nodeDir), 'lib', 'node_modules', 'npm', 'bin', 'npx-cli.js'),
    )
  }
  if (platform === 'win32') {
    if (env.APPDATA) candidates.push(join(env.APPDATA, 'npm', 'node_modules', 'npm', 'bin', 'npx-cli.js'))
    if (env.ProgramFiles) candidates.push(join(env.ProgramFiles, 'nodejs', 'node_modules', 'npm', 'bin', 'npx-cli.js'))
  }
  for (const candidate of candidates) {
    if (await isFile(candidate)) return { node, npxCli: candidate, extraEnv }
  }
  return { node, extraEnv }
}

function stripAnsi(text: string): string {
  return text.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '').replace(/\r/g, '\n')
}

async function readStagedSkillVersion(skillDir: string): Promise<string | undefined> {
  for (const fileName of ['skill-release.json', 'package.json']) {
    try {
      const parsed = JSON.parse(await readFile(join(skillDir, fileName), 'utf8')) as { version?: unknown }
      if (typeof parsed.version === 'string' && parsed.version.trim()) {
        return parsed.version.trim()
      }
    } catch {
      // ignore missing/malformed metadata file
    }
  }
  return undefined
}

async function killProcessTree(platform: NodeJS.Platform, child: ReturnType<typeof spawn>): Promise<void> {
  if (platform === 'win32' && child.pid) {
    await new Promise<void>(resolveKill => {
      const killer = spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], {
        stdio: 'ignore',
        windowsHide: true,
      })
      const timer = setTimeout(() => resolveKill(), 5_000)
      killer.on('error', () => {
        clearTimeout(timer)
        resolveKill()
      })
      killer.on('close', () => {
        clearTimeout(timer)
        resolveKill()
      })
    })
  } else {
    try {
      child.kill('SIGTERM')
    } catch {
      // ignore
    }
  }
}

async function extractZipArchive(
  zipPath: string,
  destDir: string,
  platform: NodeJS.Platform,
  env: Readonly<Record<string, string | undefined>>,
): Promise<void> {
  await mkdir(destDir, { recursive: true })
  let command: string
  let args: string[]

  if (platform === 'win32') {
    const escapedZip = zipPath.replace(/'/g, "''")
    const escapedDest = destDir.replace(/'/g, "''")
    command = resolvePowerShellExe(env)
    args = [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-Command',
      `Expand-Archive -LiteralPath '${escapedZip}' -DestinationPath '${escapedDest}' -Force`,
    ]
  } else {
    const unzipBin = await resolveCommandOnPath('unzip', platform, env)
    if (unzipBin) {
      command = unzipBin
      args = ['-q', '-o', zipPath, '-d', destDir]
    } else {
      const pyBin = await resolveCommandOnPath('python3', platform, env)
      if (!pyBin) {
        throw new Error('Neither unzip nor python3 is available to extract the skill archive.')
      }
      command = pyBin
      args = ['-m', 'zipfile', '-e', zipPath, destDir]
    }
  }

  await new Promise<void>((resolvePromise, reject) => {
    const child = spawn(command, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      env: { ...env },
    })
    let stderr = ''
    const timer = setTimeout(() => {
      void killProcessTree(platform, child).finally(() => reject(new Error('Timed out extracting skill archive.')))
    }, 60_000)

    child.stderr?.on('data', chunk => {
      if (stderr.length < 2000) stderr += String(chunk)
    })
    child.on('error', err => {
      clearTimeout(timer)
      reject(err)
    })
    child.on('close', code => {
      clearTimeout(timer)
      if (code === 0) resolvePromise()
      else reject(new Error(`Archive extraction failed (exit ${code}): ${stderr.trim() || 'unknown error'}`))
    })
  })
}

export function getBuiltinSkillPreset(presetKey: BuiltinSkillPresetKey): BuiltinSkillPreset {
  const preset = BUILTIN_SKILL_PRESETS.find(p => p.key === presetKey)
  if (!preset) {
    throw new TeamCraftError('library/unknown-preset', `Unknown skill preset "${String(presetKey)}"`)
  }
  return preset
}

export class LibrarySkillInstaller {
  private readonly stagingRootDir: string
  private readonly platform: NodeJS.Platform
  private readonly env: Readonly<Record<string, string | undefined>>
  private readonly runner: SkillPresetRunner
  private readonly wellKnownDownloader: WellKnownArchiveDownloader
  private readonly timeoutMs: number
  private readonly archiveTimeoutMs: number
  private readonly inFlight = new Map<string, Promise<SkillPresetInstallResult>>()

  constructor(options: LibrarySkillInstallerOptions) {
    this.stagingRootDir = resolve(options.stagingRootDir)
    this.platform = options.platform ?? process.platform
    this.env = options.env ?? process.env
    this.timeoutMs = options.timeoutMs ?? DEFAULT_NPX_TIMEOUT_MS
    this.archiveTimeoutMs = options.archiveTimeoutMs ?? DEFAULT_ARCHIVE_TIMEOUT_MS
    this.runner = options.runner ?? (req => this.runNpxSkillsAdd(req))
    this.wellKnownDownloader = options.wellKnownDownloader ?? (req => this.downloadWellKnownArchive(req))
  }

  private async pruneStaleStagingDirs(): Promise<void> {
    if (!(await isDir(this.stagingRootDir))) return
    const now = Date.now()
    const entries = await readdir(this.stagingRootDir, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const fullPath = join(this.stagingRootDir, entry.name)
      const info = await stat(fullPath).catch(() => null)
      if (info && now - info.mtimeMs > STALE_STAGE_MAX_AGE_MS) {
        await rm(fullPath, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 }).catch(() => undefined)
      }
    }
  }

  private async runNpxSkillsAdd(req: SkillPresetCommandRequest): Promise<void> {
    const npxArgs = [
      '-y',
      'skills@latest',
      'add',
      req.source,
      '--skill',
      req.skillName,
      '--agent',
      'codex',
      '--copy',
      '--yes',
    ]

    const nodeInfo = await findNodeAndNpxCli(this.platform, this.env)
    let command: string
    let args: string[]
    let extraEnv: Record<string, string> = {}

    if (nodeInfo?.npxCli) {
      command = nodeInfo.node
      args = [nodeInfo.npxCli, ...npxArgs]
      extraEnv = { ...(nodeInfo.extraEnv ?? {}) }
    } else {
      const npxBin = await resolveCommandOnPath('npx', this.platform, this.env)
      if (!npxBin) {
        throw new Error('Node.js / npx is not installed or not found on PATH.')
      }
      if (this.platform === 'win32' && /\.(?:cmd|bat)$/i.test(npxBin)) {
        command = this.env.ComSpec || 'cmd.exe'
        args = ['/d', '/s', '/c', npxBin, ...npxArgs]
      } else {
        command = npxBin
        args = npxArgs
      }
    }

    const baseEnv = req.useSystemProxy
      ? await resolveExternalRuntimeEnv({ ...this.env } as NodeJS.ProcessEnv)
      : { ...this.env }
    const effectiveTimeout = req.timeoutMs ?? this.timeoutMs

    await new Promise<void>((resolvePromise, reject) => {
      let settled = false
      const child = spawn(command, args, {
        cwd: req.stageDir,
        windowsHide: true,
        // Use a closed pipe for stdin instead of 'ignore': npm/npx on Windows can stall when stdin is ignored.
        stdio: ['pipe', 'pipe', 'pipe'],
        env: {
          ...baseEnv,
          ...extraEnv,
          NO_COLOR: '1',
        },
      })
      child.stdin?.end()

      let output = ''
      const append = (chunk: unknown) => {
        output += String(chunk)
        if (output.length > 16_000) {
          output = output.slice(-8_000)
        }
      }
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        void killProcessTree(this.platform, child).finally(() => {
          reject(new Error(`Timed out installing skill "${req.skillName}" via npx after ${Math.round(effectiveTimeout / 1000)}s.`))
        })
      }, effectiveTimeout)

      child.stdout?.on('data', append)
      child.stderr?.on('data', append)
      child.on('error', err => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        reject(err)
      })
      child.on('close', code => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        if (code === 0) {
          resolvePromise()
        } else {
          const tail = stripAnsi(output)
            .split('\n')
            .map(l => l.trim())
            .filter(Boolean)
            .slice(-6)
            .join(' | ')
          reject(new Error(`npx skills add "${req.source}" failed (exit ${code}): ${tail || 'unknown error'}`))
        }
      })
    })
  }

  private async downloadUrlToFile(url: string, destPath: string, timeoutMs: number): Promise<void> {
    const proxyEnv = await resolveExternalRuntimeEnv({ ...this.env } as NodeJS.ProcessEnv)
    const curlBin =
      (this.platform === 'win32' && (await isFile(join(this.env.SystemRoot || 'C:\\Windows', 'System32', 'curl.exe')))
        ? join(this.env.SystemRoot || 'C:\\Windows', 'System32', 'curl.exe')
        : null) ?? (await resolveCommandOnPath('curl', this.platform, this.env))

    if (curlBin) {
      const secs = String(Math.max(10, Math.ceil(timeoutMs / 1000)))
      const runCurl = (env: Record<string, string | undefined>, extraArgs: readonly string[] = []) =>
        new Promise<void>((resolvePromise, reject) => {
          let settled = false
          const child = spawn(curlBin, ['-fsSL', '--max-time', secs, ...extraArgs, '-o', destPath, url], {
            stdio: ['ignore', 'ignore', 'pipe'],
            windowsHide: true,
            env,
          })
          let stderr = ''
          const timer = setTimeout(() => {
            if (settled) return
            settled = true
            void killProcessTree(this.platform, child).finally(() => reject(new Error(`curl timed out after ${secs}s`)))
          }, timeoutMs + 5_000)
          child.stderr?.on('data', chunk => {
            if (stderr.length < 1500) stderr += String(chunk)
          })
          child.on('error', err => {
            if (settled) return
            settled = true
            clearTimeout(timer)
            reject(err)
          })
          child.on('close', code => {
            if (settled) return
            settled = true
            clearTimeout(timer)
            if (code === 0) resolvePromise()
            else reject(new Error(`curl failed (exit ${code}): ${stderr.trim() || 'network error'}`))
          })
        })

      const hasProxy = Boolean(proxyEnv.HTTPS_PROXY || proxyEnv.https_proxy || proxyEnv.HTTP_PROXY || proxyEnv.http_proxy)
      try {
        await runCurl(proxyEnv)
        return
      } catch (err) {
        if (hasProxy) {
          await runCurl(this.env, ['--noproxy', '*'])
          return
        }
        throw err
      }
    }

    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) })
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`)
    }
    await writeFile(destPath, Buffer.from(await res.arrayBuffer()))
  }

  /**
   * Direct well-known archive download fallback: fetches the official `/.well-known/agent-skills/index.json`
   * manifest, downloads ONLY the requested skill zip with a generous timeout (proxy-aware via curl/fetch),
   * verifies SHA-256 digest, and extracts into `<stageDir>/.agents/skills/<skillName>`.
   */
  private async downloadWellKnownArchive(req: {
    readonly stageDir: string
    readonly sourceBaseUrl: string
    readonly skillName: string
  }): Promise<void> {
    const base = req.sourceBaseUrl.replace(/\/+$/, '')
    const indexUrl = `${base}/.well-known/agent-skills/index.json`
    const indexPath = join(req.stageDir, 'well-known-index.json')
    await this.downloadUrlToFile(indexUrl, indexPath, 25_000)

    let manifest: { skills?: Array<{ name?: unknown; type?: unknown; url?: unknown; digest?: unknown }> }
    try {
      manifest = JSON.parse(await readFile(indexPath, 'utf8')) as {
        skills?: Array<{ name?: unknown; type?: unknown; url?: unknown; digest?: unknown }>
      }
    } finally {
      await rm(indexPath, { force: true }).catch(() => undefined)
    }

    const entry = manifest.skills?.find(s => s.name === req.skillName)
    if (!entry || entry.type !== 'archive' || typeof entry.url !== 'string') {
      throw new Error(`Skill "${req.skillName}" archive entry not found in well-known index`)
    }

    const archiveUrl = new URL(entry.url, indexUrl).toString()
    if (!archiveUrl.startsWith('https://')) {
      throw new Error(`Refusing non-HTTPS skill archive URL: ${archiveUrl}`)
    }

    const zipPath = join(req.stageDir, `${req.skillName}.zip`)
    const extractDir = join(req.stageDir, '.agents', 'skills', req.skillName)
    await this.downloadUrlToFile(archiveUrl, zipPath, this.archiveTimeoutMs)

    try {
      if (typeof entry.digest === 'string' && entry.digest.startsWith('sha256:')) {
        const expected = entry.digest.slice('sha256:'.length).trim().toLowerCase()
        const zipBuf = await readFile(zipPath)
        const actual = createHash('sha256').update(zipBuf).digest('hex').toLowerCase()
        if (actual !== expected) {
          throw new Error(`Archive SHA-256 mismatch (expected ${expected.slice(0, 12)}, got ${actual.slice(0, 12)})`)
        }
      }
      await extractZipArchive(zipPath, extractDir, this.platform, this.env)
    } finally {
      await rm(zipPath, { force: true }).catch(() => undefined)
    }
  }

  /**
   * Download/stage a built-in featured skill in an isolated staging directory:
   * 1. `npx -y skills@latest add <primarySource>`
   * 2. Official well-known archive direct download (avoids `skills` CLI's 30s fetch abort on large zips)
   * 3. `npx -y skills@latest add <fallbackSource>` (with system proxy for GitHub)
   */
  async stagePreset(presetKey: BuiltinSkillPresetKey): Promise<SkillPresetInstallResult> {
    const preset = getBuiltinSkillPreset(presetKey)
    const active = this.inFlight.get(preset.key)
    if (active) return active

    const task = (async (): Promise<SkillPresetInstallResult> => {
      await mkdir(this.stagingRootDir, { recursive: true })
      await this.pruneStaleStagingDirs()
      const stageDir = join(this.stagingRootDir, `${preset.id}-${Date.now()}-${randomUUID().slice(0, 8)}`)
      await mkdir(stageDir, { recursive: true })

      const cleanup = async () => {
        await rm(stageDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 }).catch(() => undefined)
      }

      const errors: string[] = []
      let resolvedSource: string | undefined

      // Step 1: Primary source via `npx -y skills@latest add`
      try {
        await this.runner({
          stageDir,
          source: preset.source,
          skillName: preset.skillName,
          useSystemProxy: false,
          timeoutMs: this.timeoutMs,
        })
        resolvedSource = preset.source
      } catch (err) {
        errors.push(`npx(${preset.source}): ${err instanceof Error ? err.message : String(err)}`)
      }

      // Step 2: Direct well-known archive download (120s timeout + SHA-256 verification)
      if (!resolvedSource && preset.source.startsWith('https://') && !preset.source.includes('github.com')) {
        try {
          await this.wellKnownDownloader({
            stageDir,
            sourceBaseUrl: preset.source,
            skillName: preset.skillName,
          })
          resolvedSource = preset.source
        } catch (err) {
          errors.push(`well-known(${preset.source}): ${err instanceof Error ? err.message : String(err)}`)
        }
      }

      // Step 3: Fallback sources (e.g. GitHub repo via `npx skills add` with system proxy)
      if (!resolvedSource) {
        for (const fallback of preset.fallbackSources) {
          try {
            await this.runner({
              stageDir,
              source: fallback,
              skillName: preset.skillName,
              useSystemProxy: true,
              timeoutMs: this.timeoutMs,
            })
            resolvedSource = fallback
            break
          } catch (err) {
            errors.push(`npx(${fallback}): ${err instanceof Error ? err.message : String(err)}`)
          }
        }
      }

      if (!resolvedSource) {
        await cleanup()
        throw new TeamCraftError(
          'library/skill-install-failed',
          `Failed to install skill "${preset.name}":\n${errors.join('\n')}`,
        )
      }

      const candidateDirs = [
        join(stageDir, '.agents', 'skills', preset.skillName),
        join(stageDir, '.agents', 'skills', preset.skillName, preset.skillName),
        join(stageDir, '.codex', 'skills', preset.skillName),
        join(stageDir, preset.skillName),
      ]
      let stagedSkillDir: string | undefined
      for (const candidate of candidateDirs) {
        if ((await isDir(candidate)) && (await isFile(join(candidate, 'SKILL.md')))) {
          stagedSkillDir = candidate
          break
        }
      }
      if (!stagedSkillDir) {
        await cleanup()
        throw new TeamCraftError(
          'library/skill-install-failed',
          `Installed "${preset.name}", but could not locate ${preset.skillName}/SKILL.md in staging directory.`,
        )
      }

      const version = await readStagedSkillVersion(stagedSkillDir)
      return { preset, stagedSkillDir, resolvedSource, version, cleanup }
    })()

    this.inFlight.set(preset.key, task)
    try {
      return await task
    } finally {
      if (this.inFlight.get(preset.key) === task) {
        this.inFlight.delete(preset.key)
      }
    }
  }
}

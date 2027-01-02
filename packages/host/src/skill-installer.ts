/**
 * Isolated `npx skills` installer & updater for featured Asset Library skills (e.g. Archify).
 *
 * Runs `npx -y skills@latest add <source> --skill <name> --agent codex --copy --yes` inside a
 * temporary staging directory under `<libraryRootDir>/.staging/` so it NEVER modifies the user's
 * global `~/.agents/skills/` directory, then atomically swaps the resulting skill directory into
 * `<libraryRootDir>/skills/<id>/`.
 */

import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rm, stat } from 'node:fs/promises'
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
}

export type SkillPresetRunner = (req: SkillPresetCommandRequest) => Promise<void>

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
  readonly timeoutMs?: number
}

const DEFAULT_TIMEOUT_MS = 180_000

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
  private readonly timeoutMs: number
  private readonly inFlight = new Map<string, Promise<SkillPresetInstallResult>>()

  constructor(options: LibrarySkillInstallerOptions) {
    this.stagingRootDir = resolve(options.stagingRootDir)
    this.platform = options.platform ?? process.platform
    this.env = options.env ?? process.env
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    this.runner = options.runner ?? (req => this.runNpxSkillsAdd(req))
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

    await new Promise<void>((resolvePromise, reject) => {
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
      const killTree = () => {
        if (this.platform === 'win32' && child.pid) {
          spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore', windowsHide: true })
        } else {
          child.kill()
        }
      }
      const timer = setTimeout(() => {
        killTree()
        reject(new Error(`Timed out installing skill "${req.skillName}" via npx after ${Math.round(this.timeoutMs / 1000)}s.`))
      }, this.timeoutMs)

      child.stdout?.on('data', append)
      child.stderr?.on('data', append)
      child.on('error', err => {
        clearTimeout(timer)
        reject(err)
      })
      child.on('close', code => {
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

  /**
   * Download/stage a built-in featured skill via `npx -y skills@latest add` in an isolated staging
   * directory. Tries the primary source first (with one retry on transient partial discovery),
   * then falls back to configured mirror/GitHub sources.
   */
  async stagePreset(presetKey: BuiltinSkillPresetKey): Promise<SkillPresetInstallResult> {
    const preset = getBuiltinSkillPreset(presetKey)
    const active = this.inFlight.get(preset.key)
    if (active) return active

    const task = (async (): Promise<SkillPresetInstallResult> => {
      await mkdir(this.stagingRootDir, { recursive: true })
      const stageDir = join(this.stagingRootDir, `${preset.id}-${Date.now()}-${randomUUID().slice(0, 8)}`)
      await mkdir(stageDir, { recursive: true })

      const cleanup = async () => {
        await rm(stageDir, { recursive: true, force: true }).catch(() => undefined)
      }

      // Attempt primary source (direct, with one retry on transient partial discovery),
      // then fallback sources (with Windows system proxy propagated for git/GitHub).
      const attempts: Array<{ readonly source: string; readonly useSystemProxy: boolean }> = [
        { source: preset.source, useSystemProxy: false },
        ...preset.fallbackSources.map(source => ({ source, useSystemProxy: true })),
      ]
      const errors: string[] = []
      let resolvedSource: string | undefined

      for (const target of attempts) {
        const maxTries = target.source === preset.source ? 2 : 1
        let ok = false
        for (let attempt = 0; attempt < maxTries; attempt += 1) {
          try {
            await this.runner({
              stageDir,
              source: target.source,
              skillName: preset.skillName,
              useSystemProxy: target.useSystemProxy,
            })
            resolvedSource = target.source
            ok = true
            break
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err)
            errors.push(`${target.source}: ${msg}`)
            // Retry primary source only when well-known archive discovery partially missed the target skill
            if (!/SKILLS_NO_MATCHING_SKILLS|timeout|ECONNRESET|ETIMEDOUT/i.test(msg)) {
              break
            }
          }
        }
        if (ok) break
      }

      if (!resolvedSource) {
        await cleanup()
        throw new TeamCraftError(
          'library/skill-install-failed',
          `Failed to install skill "${preset.name}" via npx:\n${errors[errors.length - 1] ?? 'unknown error'}`,
        )
      }

      const candidateDirs = [
        join(stageDir, '.agents', 'skills', preset.skillName),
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
          `Installed "${preset.name}" via npx, but could not locate ${preset.skillName}/SKILL.md in staging directory.`,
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

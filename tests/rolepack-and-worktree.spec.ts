import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { assertInsideRoot, memberDirName, validateRolePackConfig } from '@magic-agents/dsh-team-craft/shared'
import { inspectHttpMcpTools, inspectStdioMcpTools, LibrarySkillInstaller, LibraryStore, McpRuntimeManager, McpToolInspector, parseNpxPackageInvocation, resolveMcpSecrets, RolePackStore, SecretVault, TeamCraftEngine, WorktreeManager } from '@magic-agents/dsh-team-craft/host'

const tempDirs: string[] = []

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    await rm(dir, { recursive: true, force: true })
  }
})

describe('RolePack validation, project override, and Windows path safety', () => {
  it('filters disabled MCPs before secret lookup and binds the GitHub token to the preset endpoint', () => {
    const github = {
      transport: 'http' as const, url: 'https://api.githubcopilot.com/mcp/',
      headers: { Authorization: 'Bearer ${secret:GITHUB_MCP_TOKEN}' },
    }
    const config = { mcpServers: {
      github, other: { ...github, url: 'https://example.org/mcp' },
      disabled: { transport: 'stdio' as const, command: 'docs', env: { KEY: '${secret:disabled}' } },
    } }
    const resolved = resolveMcpSecrets(config, key => {
      expect(key).toBe('GITHUB_MCP_TOKEN')
      return 'test-token'
    }, ['team', 'github', 'other'])
    expect(Object.keys(resolved.mcpServers)).toEqual(['github', 'other'])
    expect(resolved.mcpServers.github?.headers?.Authorization).toBe('Bearer test-token')
    expect(resolved.mcpServers.other?.headers).toEqual({})
    expect(github.headers.Authorization).toBe('Bearer ${secret:GITHUB_MCP_TOKEN}')
    expect(resolveMcpSecrets(config, () => undefined, ['github']).mcpServers.github?.headers).toEqual({})
  })

  it('sanitizes Windows NTFS colons and blocks path traversal', () => {
    expect(memberDirName('member:1234-abcd')).toBe('member-1234-abcd')
    expect(() => assertInsideRoot('F:\\root', 'F:\\root\\..\\outside')).toThrow(/Path traversal refused/)
  })

  it('rejects reserved "team" in mcp.json, missing mcp refs, and readonly + fs:write', () => {
    const badTeamMcp = validateRolePackConfig(
      {
        apiVersion: 'team-craft/v1',
        kind: 'Role',
        id: 'rev',
        name: 'Rev',
        description: 'Desc',
        charter: './AGENTS.md',
        runtime: { default: 'dsh', allowed: ['dsh'] },
        capabilities: { fs: 'write', shell: 'none', network: false, mcp: ['team', 'missing_srv'] },
        workspace: { mode: 'readonly', branchPrefix: 'tc/', cleanup: 'keep' },
      },
      {
        mcpServers: {
          team: { transport: 'stdio', command: 'node' },
        },
      },
    )
    expect(badTeamMcp.result.valid).toBe(false)
    expect(badTeamMcp.result.errors.some(e => e.includes('readonly'))).toBe(true)
    expect(badTeamMcp.result.errors.some(e => e.includes('reserved server "team"'))).toBe(true)
    expect(badTeamMcp.result.errors.some(e => e.includes('missing_srv'))).toBe(true)
  })

  it('supports global + project-level RolePacks where project overrides global and loads .agents/skills', async () => {
    const globalRoot = await makeTempDir('tc-global-roles-')
    const workspace = await makeTempDir('tc-project-ws-')
    const bundledRoles = resolve(import.meta.dirname, '..', 'roles')

    const store = new RolePackStore(globalRoot, bundledRoles)
    await store.ensureSeeded()

    const initial = await store.listEffectiveRoles(workspace, 'team-1')
    expect(initial.length).toBeGreaterThanOrEqual(1)
    expect(initial.every(r => r.scope === 'global')).toBe(true)
    const targetRoleId = initial[0]!.id

    // Save project-specific override for an existing bundled role with a project-specific skill
    await store.saveRolePack({
      roleId: targetRoleId,
      scope: 'project',
      workspacePath: workspace,
      roleYamlText: `apiVersion: team-craft/v1
kind: Role
id: ${targetRoleId}
name: Project Custom Role
description: Strict custom role for this specific repository
charter: ./AGENTS.md
runtime:
  default: antigravity
  allowed: [dsh, codex, antigravity]
capabilities:
  fs: read
  shell: readonly
  network: false
  mcp: [team]
skills:
  roots: [./skills]
  inheritWorkspaceSkills: true
workspace:
  mode: readonly
  branchPrefix: tc/
  cleanup: keep
budget:
  maxTurnsPerRun: 10
  maxTokensPerDay: 100000
`,
      charterText: '# Project Custom Role\nCheck project invariants.',
      mcpJsonText: '{"mcpServers":{}}',
      skills: [
        {
          name: 'repo-audit',
          content: '---\nname: repo-audit\ndescription: Project specific audit skill\n---\nCheck everything.',
        },
      ],
    })

    const effective = await store.listEffectiveRoles(workspace, 'team-1')
    const overridden = effective.find(r => r.id === targetRoleId)!
    expect(overridden.scope).toBe('project')
    expect(overridden.config.name).toBe('Project Custom Role')
    const savedSkill = overridden.skills.find(s => s.name === 'repo-audit')
    expect(savedSkill).toBeDefined()
    expect(savedSkill?.skillFile).toBe(join(resolve(workspace), '.team-craft', 'roles', targetRoleId, 'skills', 'repo-audit', 'SKILL.md'))

    const preview = store.buildMaterializationPreview(overridden, 'member:abc')
    expect(preview.dshPresetYaml).not.toContain('team-bridge')
    expect(preview.antigravityExcludeEntries).toContain('.agents/agents/tc-member-abc/')
  })

  it('ensureSeeded overwrites unmodified default roles on update while preserving user-modified default roles', async () => {
    const globalRoot = await makeTempDir('tc-seed-global-')
    const bundledRoot = await makeTempDir('tc-seed-bundled-')

    const writeTemplate = async (root: string, id: string, charter: string) => {
      const dir = join(root, id)
      await mkdir(dir, { recursive: true })
      await writeFile(
        join(dir, 'role.yaml'),
        `apiVersion: team-craft/v1\nkind: Role\nid: ${id}\nname: ${id}\ndescription: desc\ncharter: ./AGENTS.md\nruntime:\n  default: dsh\n  allowed: [dsh]\ncapabilities:\n  fs: read\n  shell: none\n  network: false\n  mcp: [team]\n`,
        'utf8',
      )
      await writeFile(join(dir, 'AGENTS.md'), charter, 'utf8')
      await writeFile(join(dir, 'mcp.json'), '{"mcpServers":{}}\n', 'utf8')
    }

    await writeTemplate(bundledRoot, 'role-a', '# Role A v1')
    await writeTemplate(bundledRoot, 'role-b', '# Role B v1')

    const store = new RolePackStore(globalRoot, bundledRoot)
    await store.ensureSeeded()
    expect(await readFile(join(globalRoot, 'role-a', 'AGENTS.md'), 'utf8')).toBe('# Role A v1')
    expect(await readFile(join(globalRoot, 'role-b', 'AGENTS.md'), 'utf8')).toBe('# Role B v1')

    // User customizes role-a; role-b remains untouched
    await writeFile(join(globalRoot, 'role-a', 'AGENTS.md'), '# Role A USER CUSTOMIZED', 'utf8')

    // Plugin updates bundled role-a & role-b to v2, and adds role-c
    await writeTemplate(bundledRoot, 'role-a', '# Role A v2')
    await writeTemplate(bundledRoot, 'role-b', '# Role B v2')
    await writeTemplate(bundledRoot, 'role-c', '# Role C v1')

    await store.ensureSeeded()

    // User-modified role-a is preserved; unmodified role-b is overwritten; new role-c is added
    expect(await readFile(join(globalRoot, 'role-a', 'AGENTS.md'), 'utf8')).toBe('# Role A USER CUSTOMIZED')
    expect(await readFile(join(globalRoot, 'role-b', 'AGENTS.md'), 'utf8')).toBe('# Role B v2')
    expect(await readFile(join(globalRoot, 'role-c', 'AGENTS.md'), 'utf8')).toBe('# Role C v1')
  })
})

describe('WorktreeManager anti-pollution via .git/info/exclude', () => {
  it('creates an isolated worktree under <project>/.team-craft/worktrees, hides managed files via info/exclude without editing .gitignore, and blocks dirty removal', async () => {
    const repo = await makeTempDir('tc-git-repo-')

    execFileSync('git', ['init', '-b', 'main'], { cwd: repo })
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repo })
    execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: repo })
    await writeFile(join(repo, 'README.md'), '# Repo\n', 'utf8')
    await writeFile(join(repo, '.gitignore'), 'node_modules/\n', 'utf8')
    execFileSync('git', ['add', '.'], { cwd: repo })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: repo })

    const manager = new WorktreeManager()
    const wt = await manager.ensureWorktree({
      teamId: 'team:1',
      memberId: 'member:alpha',
      workspacePath: repo,
      mode: 'worktree',
      branchPrefix: 'tc/',
    })

    expect(wt.path).toBe(join(resolve(repo), '.team-craft', 'worktrees', 'member-alpha'))
    expect(wt.branch).toBe('tc/team-1/member-alpha')
    // Main repo stays clean because .team-craft/worktrees/ is excluded via .git/info/exclude without modifying .gitignore
    expect((await readFile(join(repo, '.gitignore'), 'utf8')).replaceAll('\r\n', '\n')).toBe('node_modules/\n')
    expect(await manager.listBusinessDirtyFiles(repo)).toEqual([])

    const managedEntry = '.agents/agents/tc-member-alpha/'
    await manager.syncManagedExclude(wt.path, 'member-alpha', [managedEntry])

    // Write managed materialized file inside worktree
    await mkdir(join(wt.path, '.agents', 'agents', 'tc-member-alpha'), { recursive: true })
    await writeFile(join(wt.path, '.agents', 'agents', 'tc-member-alpha', 'agent.md'), '# agent', 'utf8')

    // .gitignore stays untouched AND git status stays completely clean!
    expect((await readFile(join(wt.path, '.gitignore'), 'utf8')).replaceAll('\r\n', '\n')).toBe('node_modules/\n')
    expect(await manager.listBusinessDirtyFiles(wt.path, [managedEntry])).toEqual([])
    await expect(manager.assertNoManagedPollutionInGit(wt.path, [managedEntry])).resolves.toBeUndefined()

    // Real uncommitted business edit prevents accidental worktree deletion
    await writeFile(join(wt.path, 'feature.ts'), 'export const x = 1\n', 'utf8')
    const removal = await manager.removeWorktree(repo, { ...wt, managedExcludeEntries: [managedEntry] }, 'member-alpha')
    expect(removal.removed).toBe(false)
    expect(removal.dirtyFiles).toContain('feature.ts')
  })

  it('only creates worktrees for independent Git repo roots in worktree/readonly mode, and migrates legacy external worktrees into project dir', async () => {
    const repo = await makeTempDir('tc-git-boundary-')
    const legacyRoot = await makeTempDir('tc-git-legacy-')
    const nonGitDir = await makeTempDir('tc-non-git-')

    execFileSync('git', ['init', '-b', 'main'], { cwd: repo })
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repo })
    execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: repo })
    await writeFile(join(repo, 'README.md'), '# Root Repo\n', 'utf8')
    const nestedSubdir = join(repo, 'nested-app')
    await mkdir(nestedSubdir, { recursive: true })
    await writeFile(join(nestedSubdir, 'index.txt'), 'sub', 'utf8')
    execFileSync('git', ['add', '.'], { cwd: repo })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: repo })

    const manager = new WorktreeManager()

    // 1. Nested subdirectory of a parent git repo must NOT create a worktree of the parent repo
    const nestedWt = await manager.ensureWorktree({
      teamId: 'team-nested',
      memberId: 'member-1',
      workspacePath: nestedSubdir,
      mode: 'worktree',
      branchPrefix: 'tc/',
    })
    expect(nestedWt.path).toBe(resolve(nestedSubdir))
    expect(nestedWt.branch).toBe('')
    expect(nestedWt.base).toBe('')

    // 2. Plain non-git directory stays at its own path and must NOT stamp fake 'HEAD' branch
    const nonGitWt = await manager.ensureWorktree({
      teamId: 'team-plain',
      memberId: 'member-1',
      workspacePath: nonGitDir,
      mode: 'worktree',
      branchPrefix: 'tc/',
    })
    expect(nonGitWt.path).toBe(resolve(nonGitDir))
    expect(nonGitWt.branch).toBe('')
    expect(nonGitWt.base).toBe('')

    // 3. Shared mode on a git repo root stays at repo root
    const sharedWt = await manager.ensureWorktree({
      teamId: 'team-root',
      memberId: 'member-shared',
      workspacePath: repo,
      mode: 'shared',
      branchPrefix: 'tc/',
    })
    expect(sharedWt.path).toBe(resolve(repo))

    // 4. Readonly mode on a git repo root creates worktree under <repo>/.team-craft/worktrees/<memberDir>
    const readonlyWt = await manager.ensureWorktree({
      teamId: 'team-root',
      memberId: 'member-ro',
      workspacePath: repo,
      mode: 'readonly',
      branchPrefix: 'tc/',
    })
    expect(readonlyWt.path).toBe(join(resolve(repo), '.team-craft', 'worktrees', 'member-ro'))

    // 5. Legacy external worktree (simulating old $DSH_HOME/team-craft/worktrees) migrates cleanly into project dir on rebuild
    const legacyWt = await manager.ensureWorktree({
      teamId: 'team-root',
      memberId: 'member-mig',
      workspacePath: repo,
      mode: 'worktree',
      branchPrefix: 'tc/',
      customWorktreeRoot: legacyRoot,
    })
    expect(legacyWt.path).toBe(join(resolve(legacyRoot), 'team-root', 'member-mig'))

    const migratedWt = await manager.ensureWorktree({
      teamId: 'team-root',
      memberId: 'member-mig',
      workspacePath: repo,
      mode: 'worktree',
      branchPrefix: 'tc/',
    })
    expect(migratedWt.path).toBe(join(resolve(repo), '.team-craft', 'worktrees', 'member-mig'))
    expect(migratedWt.branch).toBe(legacyWt.branch)
    expect(await manager.listBusinessDirtyFiles(repo)).toEqual([])
  })

  it('saves, discovers, reads, renames, and deletes multi-file skill assets safely', async () => {
    const globalRoot = await makeTempDir('tc-skill-global-')
    const workspace = await makeTempDir('tc-skill-ws-')
    const store = new RolePackStore(globalRoot)

    const roleYaml = `apiVersion: team-craft/v1
kind: Role
id: asset-role
name: Asset Role
description: Role with multi-file skills
charter: ./AGENTS.md
runtime:
  default: dsh
  allowed: [dsh]
capabilities:
  fs: read
  shell: readonly
  network: false
  mcp: [team]
skills:
  roots: [./skills]
  inheritWorkspaceSkills: true
workspace:
  mode: worktree
  branchPrefix: tc/
  cleanup: keep
budget:
  maxTurnsPerRun: 12
  maxTokensPerDay: 1000000
`
    const binPayload = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]).toString('base64')
    const created = await store.saveRolePack({
      roleId: 'asset-role',
      scope: 'project',
      workspacePath: workspace,
      roleYamlText: roleYaml,
      charterText: '# Charter\n',
      mcpJsonText: '{"mcpServers":{}}',
      mode: 'create',
      replaceSkills: true,
      skills: [
        {
          name: 'toolkit',
          content: '---\nname: toolkit\ndescription: Multi-file toolkit\n---\n# Toolkit\n',
          upsertFiles: [
            { relativePath: 'scripts/run.py', encoding: 'utf8', content: 'print("v1")\n' },
            { relativePath: 'assets/logo.png', encoding: 'base64', content: binPayload },
          ],
        },
      ],
    })

    const skill = created.skills.find(s => s.name === 'toolkit')!
    expect(skill.files).toEqual([
      { relativePath: 'assets/logo.png', sizeBytes: 6, isText: false },
      { relativePath: 'scripts/run.py', sizeBytes: 12, isText: true },
    ])

    // On-demand read works for text script, rejects binary and traversal
    const readPy = await store.readRoleSkillFile({
      roleId: 'asset-role',
      scope: 'project',
      workspacePath: workspace,
      skillDirName: 'toolkit',
      relativePath: 'scripts/run.py',
    })
    expect(readPy.content).toBe('print("v1")\n')
    await expect(
      store.readRoleSkillFile({
        roleId: 'asset-role',
        scope: 'project',
        workspacePath: workspace,
        skillDirName: 'toolkit',
        relativePath: 'assets/logo.png',
      }),
    ).rejects.toThrow(/binary/i)
    await expect(
      store.readRoleSkillFile({
        roleId: 'asset-role',
        scope: 'project',
        workspacePath: workspace,
        skillDirName: 'toolkit',
        relativePath: '../role.yaml',
      }),
    ).rejects.toThrow(/Invalid/)

    // Rename toolkit -> toolkit-v2 while preserving logo.png, editing run.py, adding guide.md, and deleting logo.png
    const updated = await store.saveRolePack({
      roleId: 'asset-role',
      scope: 'project',
      workspacePath: workspace,
      roleYamlText: roleYaml,
      charterText: '# Charter\n',
      mcpJsonText: '{"mcpServers":{}}',
      mode: 'edit',
      replaceSkills: true,
      skills: [
        {
          name: 'toolkit-v2',
          sourceName: 'toolkit',
          content: '---\nname: toolkit-v2\ndescription: Renamed toolkit\n---\n# Toolkit v2\n',
          upsertFiles: [
            { relativePath: 'scripts/run.py', encoding: 'utf8', content: 'print("v2")\n' },
            { relativePath: 'references/guide.md', encoding: 'utf8', content: '# Guide\n' },
          ],
          deleteFiles: ['assets/logo.png'],
        },
      ],
    })

    expect(updated.packHash).not.toBe(created.packHash)
    const renamed = updated.skills.find(s => s.name === 'toolkit-v2')!
    expect(renamed.files?.map(f => f.relativePath)).toEqual(['references/guide.md', 'scripts/run.py'])
    const diskPy = await readFile(join(renamed.skillDir, 'scripts', 'run.py'), 'utf8')
    expect(diskPy).toBe('print("v2")\n')
  })

  it('reuses global/_npx packages without duplicate installs, supports single-flight prewarm, and normalizes Windows stdio commands', async () => {
    // 1. parseNpxPackageInvocation handles scoped, unscoped, -p, and rejects unsafe specs
    expect(parseNpxPackageInvocation('npx', ['-y', 'chrome-devtools-mcp@latest', '--isolated'])).toEqual({
      packageSpec: 'chrome-devtools-mcp@latest',
      packageName: 'chrome-devtools-mcp',
      requestedVersion: 'latest',
      binArgs: ['--isolated'],
    })
    expect(parseNpxPackageInvocation('npx.cmd', ['-y', '@playwright/mcp@latest', '--isolated'])).toEqual({
      packageSpec: '@playwright/mcp@latest',
      packageName: '@playwright/mcp',
      requestedVersion: 'latest',
      binArgs: ['--isolated'],
    })
    expect(parseNpxPackageInvocation('npx', ['-y', '../evil'])).toBeNull()
    expect(parseNpxPackageInvocation('python', ['-m', 'mcp'])).toBeNull()

    const root = await makeTempDir('tc-mcp-cache-')
    const globalRoot = join(root, 'global-nm')
    const npxRoot = join(root, 'npm-cache', '_npx')
    const managedRoot = join(root, 'mcp-runtime')
    const binDir = join(root, 'bin')
    const fakeNode = join(binDir, 'node.exe')
    const fakeNpxCli = join(binDir, 'npx-cli.js')
    const fakeChrome = join(root, 'chrome.exe')
    const fakeToolCmd = join(binDir, 'custom-mcp.cmd')
    const fakeToolExe = join(binDir, 'uvx.exe')
    await mkdir(binDir, { recursive: true })
    await writeFile(fakeNode, '', 'utf8')
    await writeFile(fakeNpxCli, '// npx cli', 'utf8')
    await writeFile(fakeChrome, '', 'utf8')
    await writeFile(fakeToolCmd, '@echo off', 'utf8')
    await writeFile(fakeToolExe, '', 'utf8')

    // Populate Tier 2 (`_npx` cache) with chrome-devtools-mcp v0.10.0
    const npxPkgDir = join(npxRoot, 'hash-abc', 'node_modules', 'chrome-devtools-mcp')
    await mkdir(join(npxPkgDir, 'dist'), { recursive: true })
    await writeFile(
      join(npxPkgDir, 'package.json'),
      JSON.stringify({ name: 'chrome-devtools-mcp', version: '0.10.0', bin: { 'chrome-devtools-mcp': './dist/index.js' } }),
      'utf8',
    )
    await writeFile(join(npxPkgDir, 'dist', 'index.js'), '// chrome devtools mcp', 'utf8')

    // Populate Tier 1 (`global`) with @playwright/mcp v0.5.0
    const globalPwDir = join(globalRoot, '@playwright', 'mcp')
    await mkdir(globalPwDir, { recursive: true })
    await writeFile(
      join(globalPwDir, 'package.json'),
      JSON.stringify({ name: '@playwright/mcp', version: '0.5.0', bin: './cli.js' }),
      'utf8',
    )
    await writeFile(join(globalPwDir, 'cli.js'), '// playwright mcp', 'utf8')

    let installCalls = 0
    const manager = new McpRuntimeManager({
      cacheRootDir: managedRoot,
      platform: 'win32',
      env: { PATH: binDir, ComSpec: 'C:\\Windows\\System32\\cmd.exe' },
      globalNodeModulesDirs: [globalRoot],
      npxCacheDirs: [npxRoot],
      nodeExecutable: fakeNode,
      npxCliPath: fakeNpxCli,
      chromePaths: [fakeChrome],
      playwrightBrowsersDirs: [],
      installer: async ({ targetDir, packageSpec }) => {
        installCalls += 1
        const pkgName = packageSpec.startsWith('@')
          ? packageSpec.slice(0, packageSpec.indexOf('@', packageSpec.indexOf('/') + 1))
          : packageSpec.split('@')[0]!
        const pkgDir = join(targetDir, 'node_modules', ...pkgName.split('/'))
        await mkdir(pkgDir, { recursive: true })
        await writeFile(
          join(pkgDir, 'package.json'),
          JSON.stringify({ name: pkgName, version: '9.9.9', bin: './entry.js' }),
          'utf8',
        )
        await writeFile(join(pkgDir, 'entry.js'), '// managed entry', 'utf8')
      },
    })

    const mcpConfig = {
      mcpServers: {
        'chrome-devtools': {
          transport: 'stdio' as const,
          command: 'npx',
          args: ['-y', 'chrome-devtools-mcp@latest', '--isolated'],
        },
        playwright: {
          transport: 'stdio' as const,
          command: 'npx',
          args: ['-y', '@playwright/mcp@latest', '--isolated'],
        },
        uncached: {
          transport: 'stdio' as const,
          command: 'npx',
          args: ['-y', 'fresh-mcp-pkg@latest', '--port', '0'],
        },
        winCmd: {
          transport: 'stdio' as const,
          command: 'custom-mcp',
          args: ['--stdio'],
        },
        winExe: {
          transport: 'stdio' as const,
          command: 'uvx',
          args: ['mcp-server-fetch'],
        },
        github: {
          transport: 'http' as const,
          url: 'https://api.githubcopilot.com/mcp/',
          headers: { Authorization: 'Bearer ${secret:GITHUB_MCP_TOKEN}' },
        },
      },
    }

    // 2. Probe before any managed install: global + _npx reused, uncached needs-cache, github needs-auth
    const statusBefore = await manager.probeMcpStatus(mcpConfig, () => undefined)
    expect(statusBefore.chromeAvailable).toBe(true)
    expect(statusBefore.githubTokenConfigured).toBe(false)
    expect(statusBefore.servers['chrome-devtools']).toMatchObject({ state: 'ready', source: 'npx-cache', version: '0.10.0', canPrepare: true })
    expect(statusBefore.servers.playwright).toMatchObject({ state: 'ready', source: 'global', version: '0.5.0', canPrepare: true })
    expect(statusBefore.servers.uncached).toMatchObject({ state: 'needs-cache', source: 'missing', canPrepare: true })
    expect(statusBefore.servers.github).toMatchObject({ state: 'needs-auth', missingSecret: 'GITHUB_MCP_TOKEN' })

    // 3. ensurePackageReady does NOT duplicate global or _npx installs
    await manager.ensurePackageReady(parseNpxPackageInvocation('npx', ['-y', 'chrome-devtools-mcp@latest'])!)
    await manager.ensurePackageReady(parseNpxPackageInvocation('npx', ['-y', '@playwright/mcp@latest'])!)
    expect(installCalls).toBe(0)

    // 4. prepareRuntimeMcp rewrites cached npx to direct node.exe <entry.js>, uncached npx to node.exe <npx-cli.js>, .cmd -> cmd.exe, .exe -> abs path
    const prepared = await manager.prepareRuntimeMcp(mcpConfig)
    expect(prepared.mcpServers['chrome-devtools']?.command).toBe(fakeNode)
    expect(prepared.mcpServers['chrome-devtools']?.args).toEqual([join(npxPkgDir, 'dist', 'index.js'), '--isolated'])
    expect(prepared.mcpServers.playwright?.command).toBe(fakeNode)
    expect(prepared.mcpServers.playwright?.args).toEqual([join(globalPwDir, 'cli.js'), '--isolated'])
    expect(prepared.mcpServers.uncached?.command).toBe(fakeNode)
    expect(prepared.mcpServers.uncached?.args).toEqual([fakeNpxCli, '-y', 'fresh-mcp-pkg@latest', '--port', '0'])
    expect(prepared.mcpServers.winCmd?.command).toBe('C:\\Windows\\System32\\cmd.exe')
    expect(prepared.mcpServers.winCmd?.args).toEqual(['/d', '/s', '/c', fakeToolCmd, '--stdio'])
    expect(prepared.mcpServers.winExe?.command).toBe(fakeToolExe)

    // 5. Single-flight deduplication installs uncached package once, and forceUpdate updates chrome-devtools into managed cache
    const uncachedInv = parseNpxPackageInvocation('npx', ['-y', 'fresh-mcp-pkg@latest'])!
    const [r1, r2] = await Promise.all([
      manager.ensurePackageReady(uncachedInv),
      manager.ensurePackageReady(uncachedInv),
    ])
    expect(installCalls).toBe(1)
    expect(r1.source).toBe('managed-cache')
    expect(r2.entryPath).toBe(r1.entryPath)

    const updatedChrome = await manager.ensurePackageReady(
      parseNpxPackageInvocation('npx', ['-y', 'chrome-devtools-mcp@latest'])!,
      { forceUpdate: true },
    )
    expect(updatedChrome.source).toBe('managed-cache')
    expect(updatedChrome.version).toBe('9.9.9')
    const statusAfter = await manager.probeMcpStatus(mcpConfig, k => (k === 'GITHUB_MCP_TOKEN' ? 'ghp_test' : undefined))
    expect(statusAfter.servers['chrome-devtools']).toMatchObject({ state: 'ready', source: 'managed-cache', version: '9.9.9' })
    expect(statusAfter.servers.uncached).toMatchObject({ state: 'ready', source: 'managed-cache', version: '9.9.9' })
    expect(statusAfter.servers.github).toMatchObject({ state: 'ready', source: 'remote' })

    // 6. autoInstallOnMiss installs a never-seen default-role package on first session launch and rewrites to direct node <entry.js>
    const waited: string[] = []
    const autoPrepared = await manager.prepareRuntimeMcp(
      {
        mcpServers: {
          brandNew: {
            transport: 'stdio',
            command: 'npx',
            args: ['-y', 'default-role-mcp@latest', '--isolated'],
          },
        },
      },
      {
        autoInstallOnMiss: true,
        onWaitingPrewarm: (serverName, spec) => waited.push(`${serverName}:${spec}`),
      },
    )
    expect(waited).toEqual(['brandNew:default-role-mcp@latest'])
    expect(autoPrepared.mcpServers.brandNew?.command).toBe(fakeNode)
    expect(autoPrepared.mcpServers.brandNew?.args?.[0]).toContain('default-role-mcp')
    expect(autoPrepared.mcpServers.brandNew?.args?.[1]).toBe('--isolated')
  })

  it('manages global MCP/Skill assets with host-local secrets vault and never leaks plaintext secrets', async () => {
    const libRoot = await makeTempDir('tc-library-')
    const store = new LibraryStore(libRoot)

    // 1. Create two GitHub account instances sharing serverKey "github" (Option 1)
    const workGh = await store.saveMcpAsset({
      id: 'github-work',
      name: 'GitHub MCP (Work)',
      presetKey: 'github',
      serverKey: 'github',
      config: { transport: 'http', url: 'https://api.githubcopilot.com/mcp/' },
      secretSlots: [
        {
          secretId: 'mcp:github-work:Authorization',
          target: 'header',
          fieldName: 'Authorization',
          prefix: 'Bearer ',
          fallbackEnvVar: 'GITHUB_MCP_TOKEN',
        },
      ],
      secretValues: { 'mcp:github-work:Authorization': 'ghp_work_secret_9988' },
      mode: 'create',
    })
    const personalGh = await store.saveMcpAsset({
      id: 'github-personal',
      name: 'GitHub MCP (Personal)',
      presetKey: 'github',
      serverKey: 'github',
      config: { transport: 'http', url: 'https://api.githubcopilot.com/mcp/' },
      secretSlots: [
        {
          secretId: 'mcp:github-personal:Authorization',
          target: 'header',
          fieldName: 'Authorization',
          prefix: 'Bearer ',
          fallbackEnvVar: 'GITHUB_MCP_TOKEN',
        },
      ],
      secretValues: { 'mcp:github-personal:Authorization': 'ghp_personal_secret_1122' },
      mode: 'create',
    })

    // Returned metadata must mask secrets and mcp-assets.json must never contain plaintext tokens
    expect(workGh.secretSlots?.[0]?.configured).toBe(true)
    expect(workGh.secretSlots?.[0]?.maskedHint).toBe('ghp_••••9988')
    expect(JSON.stringify(workGh)).not.toContain('ghp_work_secret_9988')
    const rawAssetsJson = await readFile(store.mcpAssetsFile, 'utf8')
    expect(rawAssetsJson).not.toContain('ghp_work_secret_9988')
    expect(rawAssetsJson).not.toContain('ghp_personal_secret_1122')
    const rawSecretsJson = await readFile(store.secretsFile, 'utf8')
    expect(rawSecretsJson).not.toContain('ghp_work_secret_9988')
    expect(rawSecretsJson).not.toContain('ghp_personal_secret_1122')
    const parsedVault = JSON.parse(rawSecretsJson) as { version?: number; scheme?: string; wrappedKey?: string }
    expect(parsedVault.version).toBe(2)
    if (process.platform === 'win32') {
      expect(parsedVault.scheme).toBe('dpapi-aes256gcm')
      expect(typeof parsedVault.wrappedKey).toBe('string')
    }
    // Cold-start instance must decrypt the encrypted vault from disk via OS backend
    const coldStore = new LibraryStore(libRoot)
    const coldResolved = await coldStore.resolveMcpAssetForRuntime('github-work', () => undefined)
    expect(coldResolved?.config.headers?.Authorization).toBe('Bearer ghp_work_secret_9988')

    // Runtime resolution injects the right per-account token in memory
    const resolvedWork = await store.resolveMcpAssetForRuntime('github-work', () => undefined)
    const resolvedPersonal = await store.resolveMcpAssetForRuntime('github-personal', () => undefined)
    expect(resolvedWork?.serverKey).toBe('github')
    expect(resolvedWork?.config.headers?.Authorization).toBe('Bearer ghp_work_secret_9988')
    expect(resolvedPersonal?.config.headers?.Authorization).toBe('Bearer ghp_personal_secret_1122')

    // Rotating the secret changes contentHash so bound members are marked stale
    const rotated = await store.saveMcpAsset({
      id: 'github-work',
      sourceId: 'github-work',
      name: 'GitHub MCP (Work)',
      presetKey: 'github',
      serverKey: 'github',
      config: { transport: 'http', url: 'https://api.githubcopilot.com/mcp/' },
      secretSlots: [
        {
          secretId: 'mcp:github-work:Authorization',
          target: 'header',
          fieldName: 'Authorization',
          prefix: 'Bearer ',
          fallbackEnvVar: 'GITHUB_MCP_TOKEN',
        },
      ],
      secretValues: { 'mcp:github-work:Authorization': 'ghp_rotated_secret_7766' },
      mode: 'edit',
    })
    expect(rotated.contentHash).not.toBe(workGh.contentHash)
    expect(rotated.secretSlots?.[0]?.maskedHint).toBe('ghp_••••7766')

    // 2. Multi-file Skill asset CRUD, read, rename, delete
    const createdSkill = await store.saveSkillAsset({
      id: 'shared-pptx',
      content: '---\nname: shared-pptx\ndescription: Shared PPT builder\n---\n# Steps\n',
      upsertFiles: [{ relativePath: 'scripts/render.py', encoding: 'utf8', content: 'print("pptx")\n' }],
      mode: 'create',
    })
    expect(createdSkill.files.map(f => f.relativePath)).toEqual(['scripts/render.py'])
    const scriptContent = await store.readSkillAssetFile('shared-pptx', 'scripts/render.py')
    expect(scriptContent.content).toBe('print("pptx")\n')

    const renamedSkill = await store.saveSkillAsset({
      id: 'workbuddy-pptx',
      sourceId: 'shared-pptx',
      content: '---\nname: workbuddy-pptx\ndescription: Shared PPT builder\n---\n# Steps\n',
      mode: 'edit',
    })
    expect(renamedSkill.id).toBe('workbuddy-pptx')
    expect(renamedSkill.files.map(f => f.relativePath)).toEqual(['scripts/render.py'])

    await store.deleteSkillAsset('workbuddy-pptx')
    await store.deleteMcpAsset('github-personal')
    const snap = await store.getSnapshot()
    expect(snap.mcpAssets.map(a => a.id)).toEqual(['github-work'])
    expect(snap.skillAssets).toEqual([])
  })

  it('keeps account bindings through asset renames and protects active references', async () => {
    const engine = new TeamCraftEngine({
      dataDir: await makeTempDir('tc-account-host-'),
      bundledRolesDir: resolve(import.meta.dirname, '..', 'roles'),
      bridgeScriptPath: resolve(import.meta.dirname, '..', 'packages/bridge/src/cli.ts'),
      adapters: {},
    })
    await engine.start()
    try {
      const team = await engine.initTeam({
        workspaceId: 'account-test', name: 'Accounts', workMode: 'office', workspacePath: await makeTempDir('tc-account-ws-'),
      })
      const asset = {
        id: 'repo', name: 'Repo', serverKey: 'repo',
        config: { transport: 'http' as const, url: 'https://example.org/mcp' },
        secretSlots: ['dev', 'qa'].map(id => ({
          accountId: id, accountName: id, accountLogin: id, secretId: 'repo:' + id, target: 'header' as const,
          fieldName: 'Authorization', prefix: 'Bearer ',
        })),
      }
      await engine.saveLibraryMcpAsset({ ...asset, mode: 'create', secretValues: { 'repo:dev': 'dev-token', 'repo:qa': 'qa-token' } })
      const base = { teamId: team.id, roleId: 'senior-developer', roleScope: 'global' as const, runtime: 'dsh' as const, handle: 'tester' }
      const libraryBindings = { mcpAssetIds: ['repo'], skillAssetIds: [] }
      await expect(engine.addMember({ ...base, libraryBindings })).rejects.toThrow(/account/)
      const member = await engine.addMember({ ...base, libraryBindings: { ...libraryBindings, mcpAccountIds: { repo: 'dev' } } })
      const ref = { teamId: team.id, memberId: member.id }
      await engine.setMemberState({ ...ref, state: 'paused' })
      const updated = await engine.updateMember({ ...ref, libraryBindings: { ...libraryBindings, mcpAccountIds: { repo: 'qa' } } })
      expect(updated.libraryBindings?.mcpAccountIds).toEqual({ repo: 'qa' })
      await expect(engine.saveLibraryMcpAsset({ ...asset, mode: 'edit', secretSlots: asset.secretSlots.slice(0, 1) })).rejects.toThrow(/bound/)
      await engine.saveLibraryMcpAsset({ ...asset, sourceId: 'repo', id: 'renamed', mode: 'edit' })
      const saved = engine.store.listMembers(team.id).find(m => m.id === member.id)!
      expect(saved.libraryBindings?.mcpAccountIds).toEqual({ renamed: 'qa' })
      expect(JSON.stringify(saved)).not.toContain('qa-token')
      await expect(engine.deleteLibraryMcpAsset('renamed')).rejects.toThrow(/still used/)

      // Updating an unrelated skill binding must not fail when an env-backed account is temporarily unavailable,
      // and uppercase mcpAccountIds keys must normalize cleanly.
      const envAsset = await engine.saveLibraryMcpAsset({
        id: 'env-only',
        name: 'Env Only',
        serverKey: 'env-only',
        config: { transport: 'http', url: 'https://env-only.example.org/mcp' },
        secretSlots: [{
          accountId: 'a1', accountName: 'CI', accountLogin: 'ci-bot', secretId: 'env-only:a1',
          target: 'header', fieldName: 'Authorization', prefix: 'Bearer ', fallbackEnvVar: 'MISSING_CI_TOKEN_FOR_TEST',
        }],
        mode: 'create',
      })
      expect(envAsset.unavailableAccountIds).toEqual(['a1'])
      await engine.saveLibrarySkillAsset({
        id: 'extra-skill',
        content: '---\nname: extra-skill\ndescription: Extra\n---\n# Body\n',
        mode: 'create',
      })
      const envMember = await engine.addMember({
        ...base,
        handle: 'env-tester',
        libraryBindings: { mcpAssetIds: ['ENV-ONLY'], mcpAccountIds: { 'ENV-ONLY': 'a1' }, skillAssetIds: [] },
      })
      expect(envMember.libraryBindings?.mcpAccountIds).toEqual({ 'env-only': 'a1' })
      await engine.setMemberState({ teamId: team.id, memberId: envMember.id, state: 'paused' })
      const withSkill = await engine.updateMember({
        teamId: team.id,
        memberId: envMember.id,
        libraryBindings: { mcpAssetIds: ['env-only'], mcpAccountIds: { 'ENV-ONLY': 'a1' }, skillAssetIds: ['extra-skill'] },
      })
      expect(withSkill.libraryBindings?.skillAssetIds).toEqual(['extra-skill'])
      expect(withSkill.libraryBindings?.mcpAccountIds).toEqual({ 'env-only': 'a1' })
    } finally {
      await engine.stop()
    }
  })

  it('resolves only the selected account of a shared MCP and rejects invalid vault references', async () => {
    const store = new LibraryStore(await makeTempDir('tc-accounts-'))
    const input = {
      id: 'repo', name: 'Repo', serverKey: 'repo',
      config: { transport: 'http', url: 'https://example.org/mcp' },
      secretSlots: [
        { accountId: 'work', accountName: 'Work', accountLogin: 'user-a', secretId: 'mcp:repo:work',
          target: 'header', fieldName: 'Authorization', prefix: 'Bearer ' },
        { accountId: 'qa', accountName: 'Review', accountLogin: 'user-b', secretId: 'mcp:repo:qa',
          target: 'header', fieldName: 'Authorization', prefix: 'Bearer ', fallbackEnvVar: 'QA_KEY' },
      ],
    } as const
    const asset = await store.saveMcpAsset({ ...input, mode: 'create', secretValues: { 'mcp:repo:work': 'work-credential' } })
    const env = (key: string) => key === 'QA_KEY' ? 'review-credential' : undefined
    expect(JSON.stringify(asset)).not.toContain('work-credential')
    expect(await store.isMcpAssetAuthReady('repo', () => undefined)).toEqual({ ready: true })
    expect(await store.isMcpAssetAuthReady('repo', () => undefined, 'qa')).toEqual({ ready: false, missingSlot: 'QA_KEY' })
    await expect(store.saveMcpAsset({ ...input, mode: 'edit',
      config: { ...input.config, headers: { Authorization: 'Bearer inline-test' } },
    })).rejects.toThrow(/connected account/)
    const work = await store.resolveMcpAssetForRuntime('repo', env, 'work')
    expect(work?.config.headers).toEqual({ Authorization: 'Bearer work-credential' })
    expect((await store.resolveMcpAssetForRuntime('repo', env, 'qa'))?.config.headers).toEqual({ Authorization: 'Bearer review-credential' })
    await expect(store.resolveMcpAssetForRuntime('repo', env)).rejects.toThrow(/account/)
    await expect(store.resolveMcpAssetForRuntime('repo', env, 'missing')).rejects.toThrow(/account/)
    await expect(store.resolveMcpAssetForRuntime('repo', () => undefined, 'qa')).rejects.toThrow(/unavailable/)
    await expect(store.saveMcpAsset({ ...input, id: 'second', mode: 'create' })).rejects.toThrow(/credential reference/)
    await expect(store.saveMcpAsset({ ...input, mode: 'edit', secretValues: { other: 'not-allowed' } })).rejects.toThrow(/credential reference/)
    await store.saveMcpAsset({ ...input, mode: 'edit', secretValues: { 'mcp:repo:qa': 'rotated-review' } })
    expect((await store.resolveMcpAssetForRuntime('repo', env, 'work'))?.config).toEqual(work?.config)
    expect((await store.resolveMcpAssetForRuntime('repo', env, 'qa'))?.config.headers).toEqual({ Authorization: 'Bearer rotated-review' })
  })

  it('encrypts secrets.json with AES-256-GCM envelope, auto-migrates legacy v1 plaintext, rejects tampering, and caches OS master keys', async () => {
    // 1. Legacy v1 plaintext auto-migration (using real OS backend on current platform)
    const dir = await makeTempDir('tc-vault-migrate-')
    const secretsFile = join(dir, 'secrets.json')
    await writeFile(
      secretsFile,
      JSON.stringify({ version: 1, secrets: { 'mcp:legacy': 'ghp_legacy_plain_1234' } }),
      'utf8',
    )
    const vault = new SecretVault(secretsFile)
    const migrated = await vault.read({ strict: true })
    expect(migrated).toEqual({ 'mcp:legacy': 'ghp_legacy_plain_1234' })
    const afterDisk = await readFile(secretsFile, 'utf8')
    expect(afterDisk).not.toContain('ghp_legacy_plain_1234')
    const afterJson = JSON.parse(afterDisk) as { version: number; scheme: string; ciphertext: string; iv: string; tag: string }
    expect(afterJson.version).toBe(2)

    // Cold read with fresh SecretVault instance decrypts identically
    const coldVault = new SecretVault(secretsFile)
    expect(await coldVault.read({ strict: true })).toEqual({ 'mcp:legacy': 'ghp_legacy_plain_1234' })

    // 2. Tampering detection (GCM auth tag rejects modified ciphertext)
    const tampered = { ...afterJson, ciphertext: Buffer.from('corrupted-payload').toString('base64') }
    await writeFile(secretsFile, JSON.stringify(tampered), 'utf8')
    await expect(new SecretVault(secretsFile).read({ strict: true })).rejects.toThrow()

    // 3. macOS Keychain backend & in-memory master key caching (store/load called at most once per cold process)
    const macDir = await makeTempDir('tc-vault-mac-')
    const macKeychain = new Map<string, string>()
    let storeCalls = 0
    let loadCalls = 0
    const macBackend = {
      keychainStore: async (keyId: string, keyBase64: string) => {
        storeCalls += 1
        macKeychain.set(keyId, keyBase64)
      },
      keychainLoad: async (keyId: string) => {
        loadCalls += 1
        const hit = macKeychain.get(keyId)
        if (!hit) throw new Error('not found')
        return hit
      },
    }
    const macVault = new SecretVault(join(macDir, 'secrets.json'), { platform: 'darwin', backend: macBackend })
    await macVault.write({ 'mcp:a': 'secret-one' })
    await macVault.write({ 'mcp:a': 'secret-two', 'mcp:b': 'secret-three' })
    expect(await macVault.read({ strict: true })).toEqual({ 'mcp:a': 'secret-two', 'mcp:b': 'secret-three' })
    expect(storeCalls).toBe(1)
    expect(loadCalls).toBe(0)
    const macDisk = JSON.parse(await readFile(join(macDir, 'secrets.json'), 'utf8')) as { scheme: string; keyId: string }
    expect(macDisk.scheme).toBe('keychain-aes256gcm')
    expect(macKeychain.has(macDisk.keyId)).toBe(true)
    const coldMacVault = new SecretVault(join(macDir, 'secrets.json'), { platform: 'darwin', backend: macBackend })
    expect(await coldMacVault.read({ strict: true })).toEqual({ 'mcp:a': 'secret-two', 'mcp:b': 'secret-three' })
    expect(await coldMacVault.read({ strict: true })).toEqual({ 'mcp:a': 'secret-two', 'mcp:b': 'secret-three' })
    expect(loadCalls).toBe(1)

    // 4. Headless Linux fallback when secret-tool is unavailable -> local-key-aes256gcm (secrets.json still encrypted)
    const linuxDir = await makeTempDir('tc-vault-linux-')
    const warnings: string[] = []
    const linuxVault = new SecretVault(join(linuxDir, 'secrets.json'), {
      platform: 'linux',
      backend: {
        libsecretStore: async () => {
          throw new Error('D-Bus Secret Service unavailable')
        },
      },
      onWarning: msg => warnings.push(msg),
    })
    await linuxVault.write({ 'mcp:ci': 'ci-super-secret' })
    const linuxDisk = await readFile(join(linuxDir, 'secrets.json'), 'utf8')
    expect(linuxDisk).not.toContain('ci-super-secret')
    expect(JSON.parse(linuxDisk).scheme).toBe('local-key-aes256gcm')
    expect(warnings.some(w => w.includes('secret-tool'))).toBe(true)
    const coldLinuxVault = new SecretVault(join(linuxDir, 'secrets.json'), { platform: 'linux', onWarning: () => undefined })
    expect(await coldLinuxVault.read({ strict: true })).toEqual({ 'mcp:ci': 'ci-super-secret' })
  })

  it('discovers MCP tools and descriptions over stdio and Streamable HTTP and caches them on disk', async () => {
    const dir = await makeTempDir('tc-mcp-tools-')
    const fakeServer = join(dir, 'fake-mcp.mjs')
    await writeFile(
      fakeServer,
      [
        "import { createInterface } from 'node:readline'",
        'console.log("startup banner that must be ignored")',
        'const rl = createInterface({ input: process.stdin })',
        'rl.on("line", line => {',
        '  const msg = JSON.parse(line)',
        '  if (msg.method === "initialize") {',
        '    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2024-11-05", capabilities: { tools: {} } } }) + "\\n")',
        '  } else if (msg.method === "tools/list") {',
        '    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { tools: [{ name: "browser_navigate", description: "Navigate to a URL" }, { name: "browser_click", description: "Click an element" }] } }) + "\\n")',
        '  }',
        '})',
      ].join('\n'),
      'utf8',
    )

    const stdioTools = await inspectStdioMcpTools({
      transport: 'stdio',
      command: process.execPath,
      args: [fakeServer],
    })
    expect(stdioTools).toEqual([
      { name: 'browser_navigate', description: 'Navigate to a URL' },
      { name: 'browser_click', description: 'Click an element' },
    ])

    // Disk + memory caching via McpToolInspector
    const inspector = new McpToolInspector(dir)
    const first = await inspector.inspect({
      assetId: 'playwright',
      contentHash: 'h1',
      server: { transport: 'stdio', command: process.execPath, args: [fakeServer] },
    })
    expect(first.tools).toHaveLength(2)
    // Cold inspector reads cached tools without spawning a missing binary when contentHash matches
    const coldInspector = new McpToolInspector(dir)
    const cached = await coldInspector.inspect({
      assetId: 'playwright',
      contentHash: 'h1',
      server: { transport: 'stdio', command: 'nonexistent-cmd-should-not-run' },
    })
    expect(cached.tools).toEqual(stdioTools)

    // Streamable HTTP MCP (SSE response format)
    let calls = 0
    const httpTools = await inspectHttpMcpTools(
      { transport: 'http', url: 'https://mcp.example.org/mcp', headers: { Authorization: 'Bearer tok' } },
      {
        fetchImpl: (async (_url, init) => {
          calls += 1
          const body = JSON.parse(String(init?.body ?? '{}')) as { id?: number; method?: string }
          if (body.method === 'initialize') {
            return new Response(
              `event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2024-11-05' } })}\n\n`,
              { status: 200, headers: { 'content-type': 'text/event-stream', 'mcp-session-id': 'sess-1' } },
            )
          }
          if (body.method === 'notifications/initialized') {
            return new Response(null, { status: 202 })
          }
          return new Response(
            JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { tools: [{ name: 'list_issues', description: 'List repo issues' }] } }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          )
        }) as typeof fetch,
      },
    )
    expect(calls).toBe(3)
    expect(httpTools).toEqual([{ name: 'list_issues', description: 'List repo issues' }])
  })

  it('auto-cleans managed MCP cache directory on asset deletion only when zero assets or roles reference the package', async () => {
    const dataDir = await makeTempDir('tc-zero-ref-host-')
    const wsDir = await makeTempDir('tc-zero-ref-ws-')
    const engine = new TeamCraftEngine({
      dataDir,
      bundledRolesDir: resolve(import.meta.dirname, '..', 'roles'),
      bridgeScriptPath: resolve(import.meta.dirname, '..', 'packages/bridge/src/cli.ts'),
      adapters: {},
    })
    await engine.start()
    try {
      await engine.initTeam({
        workspaceId: 'zero-ref-ws',
        name: 'ZeroRef',
        workMode: 'office',
        workspacePath: wsDir,
      })

      // Seed a fake managed cache directory for `demo-zero-ref-mcp@latest`
      const managedDir = join(dataDir, 'mcp-runtime', 'demo-zero-ref-mcp')
      const pkgDir = join(managedDir, 'node_modules', 'demo-zero-ref-mcp')
      await mkdir(pkgDir, { recursive: true })
      await writeFile(
        join(pkgDir, 'package.json'),
        JSON.stringify({ name: 'demo-zero-ref-mcp', version: '1.0.0', bin: 'index.js' }),
        'utf8',
      )
      await writeFile(join(pkgDir, 'index.js'), '#!/usr/bin/env node\n', 'utf8')

      // 1. Two assets reference the same npm package
      const cfg = { transport: 'stdio' as const, command: 'npx', args: ['-y', 'demo-zero-ref-mcp@latest'] }
      await engine.saveLibraryMcpAsset({ id: 'demo-a', name: 'Demo A', serverKey: 'demo', config: cfg, mode: 'create' })
      await engine.saveLibraryMcpAsset({ id: 'demo-b', name: 'Demo B', serverKey: 'demo', config: cfg, mode: 'create' })

      // Deleting demo-a keeps managed cache because demo-b still references it
      await engine.deleteLibraryMcpAsset('demo-a')
      expect(await readFile(join(pkgDir, 'package.json'), 'utf8')).toContain('demo-zero-ref-mcp')

      // Deleting demo-b drops references to zero -> managed cache is automatically removed
      await engine.deleteLibraryMcpAsset('demo-b')
      await expect(readFile(join(pkgDir, 'package.json'), 'utf8')).rejects.toThrow()

      // 2. If a RolePack references the package, deleting the sole library asset preserves managed cache
      const team = engine.store.listTeams()[0]!
      await mkdir(pkgDir, { recursive: true })
      await writeFile(
        join(pkgDir, 'package.json'),
        JSON.stringify({ name: 'demo-zero-ref-mcp', version: '1.0.0', bin: 'index.js' }),
        'utf8',
      )
      await writeFile(join(pkgDir, 'index.js'), '#!/usr/bin/env node\n', 'utf8')
      await engine.saveRolePack(team.id, {
        roleId: 'role-uses-demo',
        scope: 'project',
        roleYamlText: [
          'apiVersion: team-craft/v1',
          'kind: Role',
          'id: role-uses-demo',
          'name: Role Uses Demo',
          'description: Uses demo MCP',
          'runtime:',
          '  default: dsh',
          '  allowed: [dsh]',
          'capabilities:',
          '  fs: read',
          '  shell: readonly',
          '  network: false',
          '  mcp: [team, demo]',
          'workspace:',
          '  mode: shared',
          '  branchPrefix: tc/',
          '  cleanup: keep',
          'limits:',
          '  maxTurnsPerRun: 8',
          '  dailyTokenBudget: 1000000',
          'charter: AGENTS.md',
        ].join('\n'),
        charterText: '# Role',
        mcpJsonText: JSON.stringify({ mcpServers: { demo: cfg } }),
        skills: [],
      })
      await engine.saveLibraryMcpAsset({ id: 'demo-c', name: 'Demo C', serverKey: 'demo', config: cfg, mode: 'create' })
      await engine.deleteLibraryMcpAsset('demo-c')
      expect(await readFile(join(pkgDir, 'package.json'), 'utf8')).toContain('demo-zero-ref-mcp')
    } finally {
      await engine.stop()
    }
  })

  it('installs and updates featured Archify skill via isolated npx staging with well-known archive fallback and atomic swap', async () => {
    const libRoot = await makeTempDir('tc-archify-lib-')
    const store = new LibraryStore(libRoot)
    let npxCalls = 0
    let wellKnownCalls = 0
    let currentVersion = '3.5.0'
    const sourcesTried: string[] = []

    const writeFakeArchify = async (stageDir: string, skillName: string) => {
      const skillDir = join(stageDir, '.agents', 'skills', skillName)
      await mkdir(join(skillDir, 'scripts'), { recursive: true })
      await writeFile(
        join(skillDir, 'SKILL.md'),
        `---\nname: archify\ndescription: Interactive diagrams v${currentVersion}\n---\n# Archify ${currentVersion}\n`,
        'utf8',
      )
      await writeFile(
        join(skillDir, 'skill-release.json'),
        JSON.stringify({ skillId: 'archify', version: currentVersion }),
        'utf8',
      )
      await writeFile(join(skillDir, 'scripts', 'build.mjs'), `export const v = "${currentVersion}"\n`, 'utf8')
    }

    const installer = new LibrarySkillInstaller({
      stagingRootDir: join(libRoot, '.staging'),
      runner: async ({ stageDir, source, skillName }) => {
        npxCalls += 1
        sourcesTried.push(source)
        // Simulate skills CLI 30s timeout dropping archify on first call -> triggers direct well-known fallback
        if (npxCalls === 1) {
          throw new Error('[SKILLS_NO_MATCHING_SKILLS] No matching skills found for: archify')
        }
        await writeFakeArchify(stageDir, skillName)
      },
      wellKnownDownloader: async ({ stageDir, skillName }) => {
        wellKnownCalls += 1
        await writeFakeArchify(stageDir, skillName)
      },
    })

    // 1. Initial install falls back cleanly to well-known direct archive when npx skills drops archify
    const staged1 = await installer.stagePreset('archify')
    let installed: Awaited<ReturnType<LibraryStore['installSkillFromDirectory']>>
    try {
      expect(staged1.version).toBe('3.5.0')
      installed = await store.installSkillFromDirectory({
        id: staged1.preset.id,
        sourceDir: staged1.stagedSkillDir,
        allowOverwrite: false,
        installSource: {
          presetKey: 'archify',
          provider: 'npx-skills',
          source: staged1.resolvedSource,
          skillName: 'archify',
          version: staged1.version,
          repository: staged1.preset.repository,
        },
      })
    } finally {
      await staged1.cleanup()
    }
    expect(sourcesTried).toEqual(['https://archify.si'])
    expect(wellKnownCalls).toBe(1)
    expect(installed.id).toBe('archify')
    expect(installed.installSource?.version).toBe('3.5.0')
    expect(installed.installSource?.presetKey).toBe('archify')
    expect(installed.files.map(f => f.relativePath)).toContain('scripts/build.mjs')

    // 2. Update via npx (allowOverwrite: true) succeeds directly on primary npx path and bumps version + contentHash
    currentVersion = '3.6.0'
    const staged2 = await installer.stagePreset('archify')
    let updated: Awaited<ReturnType<LibraryStore['installSkillFromDirectory']>>
    try {
      updated = await store.installSkillFromDirectory({
        id: staged2.preset.id,
        sourceDir: staged2.stagedSkillDir,
        allowOverwrite: true,
        installSource: {
          presetKey: 'archify',
          provider: 'npx-skills',
          source: staged2.resolvedSource,
          skillName: 'archify',
          version: staged2.version,
          repository: staged2.preset.repository,
        },
      })
    } finally {
      await staged2.cleanup()
    }
    expect(wellKnownCalls).toBe(1)
    expect(updated.installSource?.version).toBe('3.6.0')
    expect(updated.installSource?.installedAt).toBe(installed.installSource?.installedAt)
    expect(updated.contentHash).not.toBe(installed.contentHash)
    const listed = await store.listSkillAssets()
    expect(listed).toHaveLength(1)
    expect(listed[0]!.installSource?.version).toBe('3.6.0')

    // 3. Delete cleans up both skill directory and skill-sources.json entry
    await store.deleteSkillAsset('archify')
    expect(await store.listSkillAssets()).toEqual([])
  })
})

// @vitest-environment jsdom
import React from 'react'
import { parse } from 'yaml'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_TEAM_SETTINGS,
  validateRolePackConfig,
  type RunEvent,
  type RuntimeKind,
  type RuntimeModelsEntry,
  type TeamSnapshot,
} from '@magic-agents/dsh-team-craft/shared'
import { resolveUiLanguage, TeamCraftApp, type TeamCraftClientApi } from '@magic-agents/dsh-team-craft/client'

afterEach(() => {
  cleanup()
})

function buildFixtureSnapshot(): TeamSnapshot {
  const now = new Date().toISOString()
  return {
    version: 5,
    team: { id: 'team-1', workspaceId: 'ws-1', name: 'Core Repo Team', workspacePath: 'F:\\repo', createdAt: now },
    teams: [{ id: 'team-1', workspaceId: 'ws-1', name: 'Core Repo Team', workspacePath: 'F:\\repo', createdAt: now }],
    members: [
      {
        id: 'member-1',
        teamId: 'team-1',
        roleId: 'reviewer',
        roleScope: 'project',
        runtime: 'dsh',
        handle: 'rev',
        displayName: 'Reviewer',
        state: 'idle',
        configHash: 'abc123',
        configStale: false,
        binding: { runtime: 'dsh', sessionId: 'dsh-sess-1', presetId: 'tc-member-1' },
        dmThreadId: 'th-dm-1',
        consecutiveFailures: 0,
        todayTokens: 500,
        totalTokens: 1850,
        createdAt: now,
        updatedAt: now,
      },
    ],
    threads: [
      { id: 'th-main', teamId: 'team-1', kind: 'main', title: 'Main Stream', participants: [], closed: false, createdAt: now, updatedAt: now },
      { id: 'th-dm-1', teamId: 'team-1', kind: 'dm', title: 'rev', participants: ['human', 'member-1'], closed: false, createdAt: now, updatedAt: now },
      { id: 'th-sub', teamId: 'team-1', kind: 'discussion', title: 'Architecture Sync', participants: [], closed: false, createdAt: now, updatedAt: now },
    ],
    messages: [{ id: 'msg-1', teamId: 'team-1', threadId: 'th-main', author: 'human', body: 'Hello @rev', mentions: ['rev'], createdAt: now }],
    tasks: [],
    roles: [
      {
        id: 'reviewer',
        scope: 'project',
        packPath: 'F:\\repo\\.team-craft\\roles\\reviewer',
        packHash: 'abc123',
        config: {
          apiVersion: 'team-craft/v1',
          kind: 'Role',
          id: 'reviewer',
          name: 'Reviewer',
          description: 'Code reviewer',
          charter: './AGENTS.md',
          runtime: { default: 'dsh', allowed: ['dsh', 'codex', 'antigravity', 'claude', 'qoder'] },
          capabilities: { fs: 'read', shell: 'readonly', network: false, mcp: ['team'] },
          skills: { roots: ['./skills'], inheritWorkspaceSkills: true },
          workspace: { mode: 'worktree', branchPrefix: 'tc/', cleanup: 'keep' },
          budget: { maxTurnsPerRun: 12, maxTokensPerDay: 200000 },
        },
        roleYamlText: `apiVersion: team-craft/v1
kind: Role
id: reviewer
name: Reviewer
description: Code reviewer
runtime:
  default: dsh
  model: { codex: custom-model }
capabilities: { fs: read, shell: readonly }
budget: { maxTokensPerDay: 200000 }
# Keep local settings
x-custom: retained
`,
        charterContent: '# Reviewer Charter',
        mcp: { mcpServers: {} },
        mcpJsonText: '{\n  "mcpServers": {}\n}\n',
        skills: [
          {
            name: 'project-guide',
            description: 'Guide',
            skillDir: 'F:\\repo\\.team-craft\\roles\\reviewer\\skills\\project-guide',
            skillFile: 'F:\\repo\\.team-craft\\roles\\reviewer\\skills\\project-guide\\SKILL.md',
            source: 'role',
            content: '---\nname: project-guide\n---\nGuide body',
          },
        ],
        highRiskFlags: [],
        archived: false,
      },
      {
        id: 'unused-role',
        scope: 'project',
        packPath: 'F:\\repo\\.team-craft\\roles\\unused-role',
        packHash: 'def456',
        config: {
          apiVersion: 'team-craft/v1',
          kind: 'Role',
          id: 'unused-role',
          name: 'Unused Role',
          description: 'Can be archived or deleted',
          charter: './AGENTS.md',
          runtime: { default: 'dsh', allowed: ['dsh'] },
          capabilities: { fs: 'read', shell: 'none', network: false, mcp: ['team'] },
          skills: { roots: ['./skills'], inheritWorkspaceSkills: true },
          workspace: { mode: 'readonly', branchPrefix: 'tc/', cleanup: 'keep' },
          budget: { maxTurnsPerRun: 10, maxTokensPerDay: 100000 },
        },
        charterContent: '# Unused',
        mcp: { mcpServers: {} },
        skills: [],
        highRiskFlags: [],
        archived: false,
      },
      {
        id: 'archived-role',
        scope: 'project',
        packPath: 'F:\\repo\\.team-craft\\roles\\archived-role',
        packHash: 'ghi789',
        config: {
          apiVersion: 'team-craft/v1',
          kind: 'Role',
          id: 'archived-role',
          name: 'Archived Role',
          description: 'Must not be selectable in Members',
          charter: './AGENTS.md',
          runtime: { default: 'dsh', allowed: ['dsh'] },
          capabilities: { fs: 'read', shell: 'none', network: false, mcp: ['team'] },
          skills: { roots: ['./skills'], inheritWorkspaceSkills: true },
          workspace: { mode: 'readonly', branchPrefix: 'tc/', cleanup: 'keep' },
          budget: { maxTurnsPerRun: 10, maxTokensPerDay: 100000 },
        },
        charterContent: '# Archived',
        mcp: { mcpServers: {} },
        skills: [],
        highRiskFlags: [],
        archived: true,
      },
    ],
    runs: [],
    approvals: [
      {
        id: 'apr-1',
        teamId: 'team-1',
        runId: 'run-1',
        memberId: 'member-1',
        kind: 'shell_exec',
        action: 'run_command',
        summary: 'Run pnpm test',
        state: 'pending',
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        createdAt: now,
      },
    ],
    settings: { ...DEFAULT_TEAM_SETTINGS },
    tokenUsage: { todayTokens: 500, totalTokens: 2400 },
    health: {
      dshVersion: '0.4.0-rc.1',
      dshCompatible: true,
      bridgeEndpoint: 'http://127.0.0.1:45678',
      sqlitePath: 'F:\\team-craft.sqlite',
      sqliteOk: true,
      runtimes: {
        dsh: { runtime: 'dsh', available: true, version: '0.4.0-rc.1', capabilities: ['native-session'], checkedAt: now },
        codex: { runtime: 'codex', available: true, version: '0.171.0', capabilities: ['app-server'], checkedAt: now },
        antigravity: { runtime: 'antigravity', available: true, version: '1.5.25', capabilities: ['acp-v1'], checkedAt: now },
        claude: { runtime: 'claude', available: true, version: '2.1.356', mode: 'claude-stream-json', capabilities: ['stream-json-v2'], checkedAt: now },
        qoder: { runtime: 'qoder', available: true, version: '1.1.108', mode: 'qoder-acp', capabilities: ['acp-v1', 'effort-control'], checkedAt: now },
      },
    },
  }
}

function makeMockApi(snap: TeamSnapshot, overrides: Partial<TeamCraftClientApi> = {}): TeamCraftClientApi {
  return {
    listTeams: async () => [...snap.teams],
    initTeam: async () => snap.team,
    removeTeam: async () => {},
    snapshot: async () => snap,
    addMember: async () => snap.members[0]!,
    setMemberState: async () => snap.members[0]!,
    renameMember: async req => ({ ...snap.members[0]!, displayName: req.displayName }),
    updateMember: async req => ({
      ...snap.members[0]!,
      ...(req.runtime ? { runtime: req.runtime } : {}),
      ...(req.displayName ? { displayName: req.displayName } : {}),
      ...(req.modelOverride !== undefined ? { modelOverride: req.modelOverride || undefined } : {}),
      ...(req.reasoningEffort !== undefined ? { reasoningEffort: req.reasoningEffort || undefined } : {}),
      ...(req.avatar !== undefined ? { avatar: req.avatar || undefined } : {}),
    }),
    deleteMember: async () => {},
    rebuildMemberSession: async () => snap.members[0]!,
    createThread: async req => ({
      id: 'th-new',
      teamId: req.teamId,
      kind: req.kind ?? 'discussion',
      title: req.title,
      participants: ['human'],
      closed: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }),
    deleteThread: async () => {},
    postMessage: async () => snap.messages[0]!,
    createTask: async () => {
      throw new Error('unused')
    },
    updateTask: async () => {
      throw new Error('unused')
    },
    reviewTask: async () => {
      throw new Error('unused')
    },
    saveRolePack: async () => snap.roles[0]!,
    setRoleArchived: async () => snap.roles[1]!,
    deleteRolePack: async () => {},
    previewRolePack: async (_teamId, roleId, scope) => ({
      roleId,
      scope,
      dshPresetYaml: `id: tc-preview-${roleId}`,
      codexConfigPreview: `sandbox = "read-only"`,
      antigravityAgentMd: `name: tc-preview-${roleId}`,
      antigravityExcludeEntries: [],
      warnings: [],
    }),
    listRunEvents: async () => [],
    cancelRun: async () => {},
    decideApproval: async () => snap.approvals[0]!,
    emergencyStop: async () => {},
    resumeScheduling: async () => {},
    updateSettings: async () => snap.settings,
    getTaskDiff: async req => ({ taskId: req.taskId, diffText: '', truncated: false }),
    detectProjectVerificationCommands: async () => ({ commands: [] }),
    listRuntimeModels: async () => ({
      dsh: {
        runtime: 'dsh',
        models: [
          { id: 'deepseek/deepseek-chat', label: 'DeepSeek Chat', provider: 'deepseek', modelId: 'deepseek-chat', isDefault: true },
          { id: 'deepseek-reasoner', label: 'DeepSeek Reasoner', provider: 'deepseek', modelId: 'deepseek-reasoner' },
        ],
        fetchedAt: new Date().toISOString(),
      },
      codex: {
        runtime: 'codex',
        models: [{ id: 'gpt-6-luna', label: 'GPT-6-Luna', isDefault: true }],
        fetchedAt: new Date().toISOString(),
      },
      antigravity: {
        runtime: 'antigravity',
        models: [{ id: 'gemini-4-neon-high', label: 'Gemini 4 Neon (High)' }],
        fetchedAt: new Date().toISOString(),
      },
      claude: {
        runtime: 'claude',
        models: [
          {
            id: 'fable',
            label: 'Fable',
            isDefault: true,
            defaultReasoningEffort: 'high',
            supportedReasoningEfforts: [{ id: 'low' }, { id: 'medium' }, { id: 'high' }, { id: 'xhigh' }, { id: 'max' }],
          },
        ],
        fetchedAt: new Date().toISOString(),
      },
      qoder: {
        runtime: 'qoder',
        models: [
          {
            id: 'auto',
            label: 'Auto',
            isDefault: true,
            defaultReasoningEffort: 'high',
            supportedReasoningEfforts: [{ id: 'low' }, { id: 'medium' }, { id: 'high' }, { id: 'xhigh' }, { id: 'max' }],
          },
          {
            id: 'Qwen3.8-Max',
            label: 'Qwen3.8-Max',
            defaultReasoningEffort: 'high',
            supportedReasoningEfforts: [{ id: 'low' }, { id: 'medium' }, { id: 'high' }, { id: 'xhigh' }, { id: 'max' }],
          },
        ],
        fetchedAt: new Date().toISOString(),
      },
    }),
    probeHealth: async () => snap.health,
    pickDirectory: async () => null,
    ensureProjectSession: async () => ({ sessionId: null }),
    openNativeSession: vi.fn(),
    ...overrides,
  }
}

describe('TeamCraftApp Multi-Project Sidebar & Pages Web UI', () => {
  it('creates a role from structured fields and checks permissions and budget across tabs', async () => {
    const snap = buildFixtureSnapshot()
    const saveRolePack = vi.fn(async (_req: Parameters<TeamCraftClientApi['saveRolePack']>[0]) => snap.roles[0]!)
    render(<TeamCraftApp api={makeMockApi(snap, { saveRolePack })} initialTeamId="team-1" locale="en-US" />)
    fireEvent.click(await screen.findByRole('button', { name: 'More' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Roles & Members' }))
    fireEvent.click(await screen.findByRole('button', { name: /\+ Create RolePack/ }))
    const drawer = within(screen.getByRole('dialog'))
    const fill = (label: string, value: string) => fireEvent.change(drawer.getByLabelText(label), { target: { value } })
    const submit = () => fireEvent.click(drawer.getByRole('button', { name: 'Create RolePack' }))
    fill('Role ID', 'custom-auditor')
    fill('Role name', '  ')
    submit()
    expect(drawer.getByRole('alert').textContent).toMatch(/role name/)
    fill('Role name', '审计员: 安全 #1')
    fill('Responsibilities', 'Review changes')
    fill('Triad track', 'auditor')
    fill('Default runtime', 'codex')
    expect((drawer.getByRole('checkbox', { name: 'Codex CLI' }) as HTMLInputElement).disabled).toBe(true)
    fireEvent.click(drawer.getByRole('checkbox', { name: 'DSH Native' }))
    expect(drawer.queryByLabelText('Codex CLI model')).toBeNull()
    fireEvent.click(drawer.getByRole('button', { name: 'Policies' }))
    expect(drawer.queryByRole('button', { name: 'MCP servers' })).toBeNull()
    expect(drawer.queryByRole('button', { name: 'Role skills' })).toBeNull()
    fill('Codex Sandbox', 'read-only')
    fill('Workspace mode', 'readonly')
    fill('File access', 'write')
    submit()
    expect(drawer.getByRole('alert').textContent).toMatch(/read-only workspace/)
    fill('File access', 'read')
    fireEvent.click(drawer.getByLabelText('Allow network access'))
    fill('Daily token limit', '999')
    fireEvent.click(drawer.getByRole('button', { name: 'Basic info' }))
    submit()
    expect(drawer.getByRole('alert').textContent).toMatch(/whole number/)
    expect(saveRolePack).not.toHaveBeenCalled()
    fill('Daily token limit', '123456')
    submit()
    await waitFor(() => expect(saveRolePack).toHaveBeenCalledTimes(1))
    const payload = saveRolePack.mock.calls[0]![0]
    expect(payload).toMatchObject({ roleId: 'custom-auditor', mode: 'create', scope: 'project' })
    const config = parse(payload.roleYamlText)
    expect(validateRolePackConfig(config, JSON.parse(payload.mcpJsonText!)).result.errors).toEqual([])
    expect(config).toMatchObject({
      id: 'custom-auditor', name: '审计员: 安全 #1', description: 'Review changes', triadTrack: 'auditor',
      runtime: { default: 'codex', allowed: ['codex', 'antigravity', 'claude', 'qoder'],
        options: { codex: { sandbox: 'read-only' } } },
      workspace: { mode: 'readonly', branchPrefix: 'tc/' }, capabilities: { fs: 'read', network: true, mcp: ['team'] },
      budget: { maxTurnsPerRun: 12, maxTokensPerDay: 123456 },
    })
  })

  it('edits existing role fields while preserving custom settings and comments', async () => {
    const snap = buildFixtureSnapshot()
    const saveRolePack = vi.fn(async (_req: Parameters<TeamCraftClientApi['saveRolePack']>[0]) => snap.roles[0]!)
    render(<TeamCraftApp api={makeMockApi(snap, { saveRolePack })} initialTeamId="team-1" locale="en-US" />)
    fireEvent.click(await screen.findByRole('button', { name: 'More' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Roles & Members' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Edit role' }))
    const drawer = within(screen.getByRole('dialog'))
    expect(drawer.queryByLabelText('Codex CLI model')).toBeNull()
    fireEvent.change(drawer.getByLabelText('Role name'), { target: { value: 'New reviewer' } })
    fireEvent.click(drawer.getByRole('button', { name: 'Policies' }))
    fireEvent.change(drawer.getByLabelText('Codex Sandbox'), { target: { value: 'workspace-write' } })
    fireEvent.click(drawer.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() => expect(saveRolePack).toHaveBeenCalledTimes(1))
    const payload = saveRolePack.mock.calls[0]![0]
    expect(payload).toMatchObject({ roleId: 'reviewer', mode: 'edit' })
    expect(payload.roleYamlText).toContain('# Keep local settings')
    const config = parse(payload.roleYamlText)
    expect(validateRolePackConfig(config, JSON.parse(payload.mcpJsonText!)).result.errors).toEqual([])
    expect(config).toMatchObject({
      id: 'reviewer', name: 'New reviewer', 'x-custom': 'retained',
      runtime: { model: { codex: 'custom-model' }, options: { codex: { sandbox: 'workspace-write' } } },
      budget: { maxTokensPerDay: 200000 },
    })
  })

  it('adds MCP presets below the role list, validates custom batches and keeps disabled entries off', async () => {
    const snap = buildFixtureSnapshot()
    const saveRolePack = vi.fn(async (_req: Parameters<TeamCraftClientApi['saveRolePack']>[0]) => snap.roles[0]!)
    render(<TeamCraftApp api={makeMockApi(snap, { saveRolePack })} initialTeamId="team-1" locale="en-US" />)
    fireEvent.click(await screen.findByRole('button', { name: 'More' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Roles & Members' }))
    fireEvent.click(await screen.findByRole('button', { name: /\+ Create RolePack/ }))
    const drawer = within(screen.getByRole('dialog'))
    const click = (name: string) => fireEvent.click(drawer.getByRole('button', { name }))
    click('MCP')
    const headings = drawer.getAllByRole('heading').map(h => h.textContent)
    expect(headings.slice(-2)).toEqual(['Role MCP servers', 'Add MCP servers'])
    // Decision #2: GitHub preset is consolidated into Asset Library, not shown in RoleEditor catalog.
    expect(drawer.queryByRole('button', { name: 'Add GitHub MCP' })).toBeNull()
    expect(drawer.getByText(/Asset Library/)).toBeTruthy()
    click('Add Chrome DevTools MCP')
    click('Add Playwright MCP')
    expect(drawer.queryByRole('button', { name: 'Add Chrome DevTools MCP' })).toBeNull()
    fireEvent.click(drawer.getByRole('switch', { name: 'Enable Chrome DevTools MCP' }))
    click('Custom server')
    const input = drawer.getByRole('textbox', { name: 'mcp.json' })
    const fill = (value: string) => fireEvent.change(input, { target: { value } })
    fill('{')
    click('Apply to role')
    expect(drawer.getByRole('alert').textContent).toMatch(/Invalid JSON/)
    fill('{"mcpServers":{"missing":{"transport":"http"}}}')
    expect(drawer.getByRole('alert').textContent).toMatch(/URL/)
    fill('{"mcpServers":{"team":{"command":"bad"}}}')
    expect(drawer.getByRole('alert').textContent).toMatch(/team/)
    fill('{"mcpServers":{"playwright":{"command":"conflict"},"docs":{"command":"docs"}}}')
    click('Apply to role')
    expect(drawer.getByRole('alert').textContent).toMatch(/already exists/)
    fill('{"mcpServers":{"docs":{"command":"docs","extension":1},"temp":{"command":"temp"}}}')
    click('Format')
    click('Apply to role')
    click('Remove temp')
    click('Remove')
    click('mcp.json')
    click('Apply to role')
    expect((drawer.getByRole('switch', { name: 'Enable Chrome DevTools MCP' }) as HTMLInputElement).checked).toBe(false)
    click('Create RolePack')
    await waitFor(() => expect(saveRolePack).toHaveBeenCalledTimes(1))
    const payload = saveRolePack.mock.calls[0]![0]
    expect(parse(payload.roleYamlText).capabilities.mcp).toEqual(['team', 'playwright', 'docs'])
    const servers = JSON.parse(payload.mcpJsonText!).mcpServers
    expect(servers['chrome-devtools'].args).toContain('chrome-devtools-mcp@latest')
    expect(servers.playwright.args).toContain('@playwright/mcp@latest')
    expect(servers.docs.extension).toBe(1)
    expect(servers.temp).toBeUndefined()
  })

  it('edits MCP and role skills in the drawer and renames in place without changing the handle', async () => {
    const snap = buildFixtureSnapshot()
    const saveRolePack = vi.fn(async (_req: Parameters<TeamCraftClientApi['saveRolePack']>[0]) => snap.roles[0]!)
    const renameMember = vi.fn(async (req: Parameters<TeamCraftClientApi['renameMember']>[0]) =>
      ({ ...snap.members[0]!, displayName: req.displayName }))
    const api = makeMockApi(snap, { saveRolePack, renameMember })
    render(<TeamCraftApp api={api} initialTeamId="team-1" locale="en-US" />)
    fireEvent.click(await screen.findByRole('button', { name: 'More' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Roles & Members' }))
    const list = await screen.findByRole('region', { name: /Available RolePacks/ })
    expect(within(list).queryByRole('button', { name: /Edit role|Delete|^Archive$/ })).toBeNull()
    const archived = within(list).getByRole('button', { name: /^archived 1$/i })
    fireEvent.click(archived)
    expect(archived.getAttribute('aria-pressed')).toBe('true')
    expect(within(list).getByRole('button', { name: 'Archived Role (archived-role)' })).toBeTruthy()
    expect(within(list).queryByRole('button', { name: 'Reviewer (reviewer)' })).toBeNull()
    fireEvent.click(within(list).getByRole('button', { name: 'All 3' }))
    fireEvent.change(within(list).getByRole('searchbox'), { target: { value: 'project-guide' } })
    expect(within(list).getByRole('button', { name: 'Reviewer (reviewer)' })).toBeTruthy()
    expect(within(list).queryByRole('button', { name: /Unused Role/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Add MCP/ }))
    const drawer = within(screen.getByRole('dialog'))
    // The JSON editor stays closed until requested. The structured form is still available.
    expect(drawer.queryByRole('button', { name: /Sync/ })).toBeNull()
    expect(drawer.queryByRole('textbox', { name: 'mcp.json' })).toBeNull()
    fireEvent.click(drawer.getByRole('button', { name: 'Custom server' }))
    fireEvent.click(drawer.getByRole('button', { name: 'Add using form' }))
    fireEvent.change(drawer.getByLabelText('Server name'), { target: { value: 'team' } })
    fireEvent.change(drawer.getByLabelText('Command'), { target: { value: 'docs-server' } })
    fireEvent.click(drawer.getByText('Apply to role'))
    expect(drawer.getByRole('alert').textContent).toMatch(/team/)
    fireEvent.change(drawer.getByLabelText('Server name'), { target: { value: 'docs' } })
    fireEvent.click(drawer.getByText('Apply to role'))
    // Directly editing raw mcp.json also auto-syncs capabilities.mcp without any manual sync button
    fireEvent.click(drawer.getByRole('button', { name: 'mcp.json' }))
    const mcpTextarea = drawer.getByRole('textbox', { name: 'mcp.json' })
    fireEvent.change(mcpTextarea, {
      target: {
        value: JSON.stringify(
          {
            mcpServers: {
              docs: { transport: 'stdio', command: 'docs-server', args: [] },
              web: { transport: 'http', url: 'https://example.org/mcp' },
            },
          },
          null,
          2,
        ),
      },
    })
    fireEvent.click(drawer.getByText('Apply to role'))
    fireEvent.click(drawer.getByText('Save Changes'))
    await waitFor(() => expect(saveRolePack).toHaveBeenCalledTimes(1))
    const payload = saveRolePack.mock.calls[0]![0]
    expect(JSON.parse(payload.mcpJsonText!).mcpServers).toEqual({
      docs: { transport: 'stdio', command: 'docs-server', args: [] },
      web: { transport: 'http', url: 'https://example.org/mcp' },
    })
    expect(parse(payload.roleYamlText).capabilities.mcp).toEqual(['team', 'docs', 'web'])
    expect(payload.skills).toEqual([{ name: 'project-guide', content: snap.roles[0]!.skills[0]!.content }])

    fireEvent.click(await screen.findByRole('button', { name: /Add skill/ }))
    fireEvent.change(screen.getByLabelText('Skill directory'), { target: { value: 'check-docs' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create skill' }))
    fireEvent.change(screen.getByLabelText('SKILL.md'), { target: { value: '# Review docs' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() => expect(saveRolePack).toHaveBeenCalledTimes(2))
    expect(saveRolePack.mock.calls[1]![0].skills).toContainEqual({ name: 'check-docs', content: '# Review docs' })

    fireEvent.click(screen.getByRole('button', { name: /Members \(1\)/ }))
    const directory = screen.getByRole('region', { name: 'Team Members' })
    expect(within(directory).queryByRole('button', { name: /Pause$|Rename|Delete/ })).toBeNull()
    fireEvent.click(within(directory).getByRole('button', { name: /^archived 0$/i }))
    expect(within(directory).queryByRole('button', { name: /^@rev / })).toBeNull()
    // Right detail pane also clears when filter hides all members (never leaves stale actions for hidden member)
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull()
    fireEvent.click(within(directory).getByRole('button', { name: 'Online 1' }))
    expect(within(directory).getByRole('button', { name: /^@rev / })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    const input = screen.getByLabelText('Display Name')
    fireEvent.change(input, { target: { value: '   ' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(input.getAttribute('aria-invalid')).toBe('true')
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(screen.queryByLabelText('Display Name')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }))
    const next = screen.getByLabelText('Display Name')
    fireEvent.change(next, { target: { value: '  复核  ' } })
    fireEvent.keyDown(next, { key: 'Enter', isComposing: true })
    expect(renameMember).not.toHaveBeenCalled()
    fireEvent.keyDown(next, { key: 'Enter' })
    await waitFor(() => expect(renameMember).toHaveBeenCalledWith({
      teamId: 'team-1', memberId: 'member-1', displayName: '复核',
    }))
  })

  it('renders project sidebar (main + sub conversations), Team Management (Members/Roles/Runs), Tasks (with human member), Approvals, and Settings', async () => {
    const snap = buildFixtureSnapshot()
    const openNativeSession = vi.fn()
    const addMember = vi.fn(async req => ({
      ...snap.members[0]!,
      id: 'member-2',
      handle: req.handle,
      displayName: req.displayName ?? req.handle,
      modelOverride: req.modelOverride,
      memberScope: req.memberScope ?? 'project',
      dmThreadId: 'th-dm-member-2',
    }))
    const renameMember = vi.fn(async req => ({ ...snap.members[0]!, displayName: req.displayName }))
    const deleteMember = vi.fn(async () => {})
    const createTask = vi.fn(async req => ({
      id: 'task-created-1',
      teamId: req.teamId,
      title: req.title,
      description: req.description,
      acceptance: req.acceptance,
      status: 'open' as const,
      ownerMemberId: req.ownerMemberId,
      reviewerMemberId: req.reviewerMemberId,
      workspaceMode: 'worktree' as const,
      threadId: 'th-task-created-1',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }))
    const setMemberState = vi.fn(async req => ({ ...snap.members[0]!, state: req.state }))
    const rebuildMemberSession = vi.fn(async () => snap.members[0]!)
    const removeTeam = vi.fn(async () => {})
    const updateSettings = vi.fn(async (_teamId: string, patch: Partial<TeamSnapshot['settings']>) => ({
      ...snap.settings,
      ...patch,
    }))
    const saveWorkflowTemplate = vi.fn(async req => ({
      id: 'tpl-mobile-agile',
      name: req.name,
      description: req.description ?? '',
      builtin: false,
      content: req.content,
      defaultHumanGateMode: req.defaultHumanGateMode,
      defaultHumanGateDescription: req.defaultHumanGateDescription,
      updatedAt: new Date().toISOString(),
    }))
    const deleteWorkflowTemplate = vi.fn(async () => {})
    const saveProjectSpec = vi.fn(async req => ({ content: req.content }))
    const scanProjectSpec = vi.fn(async () => ({
      content: '# Project Specification: Core Repo Team\n\n- src/\n- docs/\n',
      summary: {
        dirCount: 2,
        fileCount: 5,
        isGitRepo: true,
        detectedStack: ['Node.js / TypeScript'],
        detectedCommands: ['`npm test` — vitest run'],
      },
    }))
    const previewRolePack = vi.fn(async (_teamId: string, roleId: string, scope: 'project' | 'global') => ({
      roleId,
      scope,
      dshPresetYaml: `id: tc-preview-${roleId}`,
      codexConfigPreview: `sandbox = "read-only"`,
      antigravityAgentMd: `name: tc-preview-${roleId}`,
      antigravityExcludeEntries: [],
      warnings: [],
    }))
    const onLeaveTeamCraft = vi.fn()
    const onToggleRightSidebar = vi.fn()
    const reviewTask = vi.fn(async req => ({
      id: req.taskId,
      teamId: req.teamId,
      title: 'Review & merge: Spec',
      description: 'Spec committed',
      acceptance: 'Verify',
      status: (req.approved ? 'done' : 'in_progress') as 'done' | 'in_progress',
      workspaceMode: 'worktree' as const,
      threadId: 'th-task-1',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }))
    const mergeTaskToMain = vi.fn(async req => ({
      id: req.taskId,
      teamId: req.teamId,
      title: 'Done Ready to Merge',
      description: 'Already approved',
      acceptance: 'Verify',
      status: 'done' as const,
      workspaceMode: 'worktree' as const,
      threadId: 'th-task-2',
      mergeCommitSha: 'abcdef123456',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }))
    const snapWithTasks: TeamSnapshot = {
      ...snap,
      tasks: [
        {
          id: 'task-review-1',
          teamId: 'team-1',
          title: 'Review & merge: Spec',
          description: 'Spec committed',
          acceptance: 'Verify',
          kind: 'review_merge',
          stage: 'review_merge',
          status: 'review',
          ownerMemberId: 'member-1',
          reviewerMemberId: 'human',
          sourceBranch: 'tc/team-1/member-1',
          sourceCommitSha: '1234567890abcdef',
          artifacts: ['docs/spec.md'],
          workspaceMode: 'worktree',
          threadId: 'th-task-1',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        {
          id: 'task-done-unmerged',
          teamId: 'team-1',
          title: 'Approved Feature Branch',
          description: 'Ready to merge',
          acceptance: 'Verify',
          kind: 'review_merge',
          status: 'done',
          ownerMemberId: 'member-1',
          reviewerMemberId: 'human',
          sourceBranch: 'tc/team-1/member-1',
          sourceCommitSha: 'fedcba0987654321',
          workspaceMode: 'worktree',
          threadId: 'th-task-2',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ],
    }
    const probeHealth = vi.fn(async () => snapWithTasks.health)
    const api = makeMockApi(snapWithTasks, {
      openNativeSession,
      probeHealth,
      addMember,
      renameMember,
      deleteMember,
      createTask,
      setMemberState,
      rebuildMemberSession,
      removeTeam,
      reviewTask,
      mergeTaskToMain,
      updateSettings,
      saveWorkflowTemplate,
      deleteWorkflowTemplate,
      saveProjectSpec,
      scanProjectSpec,
      previewRolePack,
    })

    render(React.createElement(TeamCraftApp, { api, initialTeamId: 'team-1', onLeaveTeamCraft, onToggleRightSidebar }))

    // Default conversation view shows Main Team Chat message, Back button, collapsible Projects section, and sub-conversation
    await waitFor(() => expect(screen.getByText((_c, el) => el !== null && el.getAttribute('data-tc-message-body') !== null && el.textContent === 'Hello @rev')).toBeTruthy())
    expect(screen.getByRole('button', { name: 'Back' })).toBeTruthy()
    expect(screen.getAllByText(/Architecture Sync/).length).toBeGreaterThanOrEqual(1)

    // Left sidebar shows Tasks, Approvals, and More by default; clicking More reveals Roles & Members, Project Specs, Runs, Settings & Health
    const nav = screen.getByRole('navigation', { name: 'Team Craft navigation' })
    const collapsedNavButtons = Array.from(nav.querySelectorAll('button')).map(btn => btn.textContent?.replace(/\d+$/, '').trim())
    expect(collapsedNavButtons).toEqual(['Tasks', 'Approvals', 'More'])
    fireEvent.click(screen.getByRole('button', { name: 'More' }))
    const expandedNavButtons = Array.from(nav.querySelectorAll('button')).map(btn => btn.textContent?.replace(/\d+$/, '').trim())
    expect(expandedNavButtons).toEqual(['Tasks', 'Approvals', 'More', 'Roles & Members', 'Project Specs', 'Runs', 'Settings & Health', 'Asset Library'])

    // Conversation header has NO thread switcher, NO New Chat, NO Refresh, and HAS Right Sidebar toggle button
    expect(screen.queryByLabelText('Thread:')).toBeNull()
    expect(screen.queryByRole('button', { name: '+ New Chat' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Toggle Right Sidebar' }))
    expect(onToggleRightSidebar).toHaveBeenCalledWith('team-1')

    // Sidebar conversations have no Delete button; member DM thread exposes '...' menu with Pause, Rebuild Session, Rename, Archive
    expect(screen.queryByRole('button', { name: /Delete conversation/ })).toBeNull()
    const memberMenuBtn = screen.getByRole('button', { name: 'Member conversation actions for rev' })

    fireEvent.click(memberMenuBtn)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Pause' }))
    await waitFor(() =>
      expect(setMemberState).toHaveBeenCalledWith({ teamId: 'team-1', memberId: 'member-1', state: 'paused' }),
    )

    fireEvent.click(memberMenuBtn)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rebuild Session' }))
    await waitFor(() => expect(rebuildMemberSession).toHaveBeenCalledWith('team-1', 'member-1'))

    fireEvent.click(memberMenuBtn)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }))
    const sidebarRenameInput = await screen.findByDisplayValue('Reviewer')
    fireEvent.change(sidebarRenameInput, { target: { value: 'Lead Reviewer' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(renameMember).toHaveBeenCalledWith({
        teamId: 'team-1',
        memberId: 'member-1',
        displayName: 'Lead Reviewer',
      }),
    )

    fireEvent.click(memberMenuBtn)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Archive' }))
    expect(screen.getByText(/restore it later via "Rebuild Session" in Roles & Members/i)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Archive Member' }))
    await waitFor(() =>
      expect(setMemberState).toHaveBeenCalledWith({ teamId: 'team-1', memberId: 'member-1', state: 'archived' }),
    )

    // Project header '...' menu exposes non-destructive Remove Project action with confirmation
    fireEvent.click(screen.getByRole('button', { name: 'Project actions for Core Repo Team' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove Project' }))
    expect(screen.getByText(/only unlinks the working directory from Team Craft metadata/i)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Remove Project' }))
    await waitFor(() => expect(removeTeam).toHaveBeenCalledWith({ teamId: 'team-1' }))

    // Projects section can collapse and expand
    const toggleProjectsBtn = screen.getByRole('button', { name: 'Toggle Projects section' })
    fireEvent.click(toggleProjectsBtn)
    expect(toggleProjectsBtn.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(toggleProjectsBtn)
    expect(toggleProjectsBtn.getAttribute('aria-expanded')).toBe('true')

    // Individual project card can collapse and hide its conversations, then expand again
    const toggleCardBtn = screen.getByRole('button', { name: 'Toggle conversations for Core Repo Team' })
    expect(toggleCardBtn.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(toggleCardBtn)
    expect(toggleCardBtn.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(toggleCardBtn)
    expect(toggleCardBtn.getAttribute('aria-expanded')).toBe('true')

    // Per-project '+' icon button opens Create Member Modal, blocks duplicate handle 'rev', and creates unique member
    fireEvent.click(screen.getByRole('button', { name: 'New Member (Core Repo Team)' }))
    const handleInput = await screen.findByLabelText('Member Handle (unique)')
    fireEvent.change(handleInput, { target: { value: 'rev' } })
    expect(screen.getByText(/already exists/)).toBeTruthy()
    fireEvent.change(handleInput, { target: { value: 'coder-2' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create Member' }))
    await waitFor(() => expect(addMember).toHaveBeenCalledWith(expect.objectContaining({ handle: 'coder-2', memberScope: 'project' })))

    // Navigate to Roles & Members: Roles tab is first and shown by default; top bar has no New Project / Refresh / Stop All
    fireEvent.click(screen.getByRole('button', { name: 'Roles & Members' }))
    expect(screen.queryByRole('button', { name: 'Stop All' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull()
    expect(screen.getByText('Today Tokens: 500')).toBeTruthy()
    expect(screen.getByText('Total Tokens: 2400')).toBeTruthy()
    // Overview tab does NOT redundantly mount Preview until the Preview sub-tab is selected
    expect(screen.queryByText('Runtime Materialization Preview')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Preview Materialization' })).toBeNull()
    const reviewerRow = screen.getByRole('button', { name: 'Reviewer (reviewer)' })
    fireEvent.click(reviewerRow)
    expect(reviewerRow.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }))
    expect(screen.getByText('Runtime Materialization Preview')).toBeTruthy()
    await waitFor(() => expect(previewRolePack).toHaveBeenCalledWith('team-1', 'reviewer', 'project'))
    expect(await screen.findByText('id: tc-preview-reviewer')).toBeTruthy()
    // Switch back to Capabilities overview tab -> Preview unmounts cleanly
    fireEvent.click(screen.getByRole('button', { name: 'Capabilities' }))
    expect(screen.queryByText('Runtime Materialization Preview')).toBeNull()
    // The role drawer stays inside the content area below the toolbar and disables top header navigation while open.
    expect(screen.queryByRole('form', { name: 'Create RolePack' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /\+ Create RolePack/ }))
    const createRoleDialog = screen.getByRole('dialog', { name: 'Create RolePack' })
    expect(screen.getByRole('group', { name: 'Roles' }).contains(createRoleDialog)).toBe(true)
    expect((screen.getByRole('button', { name: /Members \(1\)/ }) as HTMLButtonElement).disabled).toBe(true)
    expect(within(createRoleDialog).queryByText('role.yaml')).toBeNull()
    const charterEditor = within(createRoleDialog).getByLabelText('AGENTS.md (Charter)') as HTMLTextAreaElement
    expect(charterEditor.rows).toBe(16)
    expect(within(createRoleDialog).getByText('Role skills')).toBeTruthy()
    const createRoleIdInput = within(createRoleDialog).getByLabelText('Role ID') as HTMLInputElement
    expect(createRoleIdInput.disabled).toBe(false)
    expect(createRoleIdInput.value).toBe('custom-role')
    expect((within(createRoleDialog).getByLabelText('Role name') as HTMLInputElement).value).toBe('Project Specialist')
    // Pressing Escape on window closes the drawer cleanly
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Create RolePack' })).toBeNull()
    expect((screen.getByRole('button', { name: /Members \(1\)/ }) as HTMLButtonElement).disabled).toBe(false)

    expect((screen.getByRole('button', { name: 'Archive' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Unused Role (unused-role)' }))
    expect((screen.getByRole('button', { name: 'Archive' }) as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(reviewerRow)
    fireEvent.click(screen.getByRole('button', { name: 'Edit role' }))
    const roleDrawer = screen.getByRole('dialog', { name: 'Edit RolePack: reviewer' })
    expect(screen.getByRole('group', { name: 'Roles' }).contains(roleDrawer)).toBe(true)
    expect(reviewerRow.contains(roleDrawer)).toBe(false)
    const editRoleIdInput = within(roleDrawer).getByLabelText('Role ID') as HTMLInputElement
    expect(editRoleIdInput.disabled).toBe(true)
    expect(editRoleIdInput.value).toBe('reviewer')
    expect(within(roleDrawer).queryByLabelText('role.yaml')).toBeNull()
    expect((within(roleDrawer).getByLabelText('Role name') as HTMLInputElement).value).toBe('Reviewer')
    expect((within(roleDrawer).getByLabelText('AGENTS.md (Charter)') as HTMLTextAreaElement).rows).toBe(16)
    fireEvent.click(within(roleDrawer).getByText('Cancel'))
    expect(screen.queryByRole('dialog', { name: 'Edit RolePack: reviewer' })).toBeNull()

    // Switch to Members sub-tab inside Roles & Members
    fireEvent.click(screen.getByRole('button', { name: /Members \(1\)/ }))
    expect(screen.getByText('Today: 500 tokens')).toBeTruthy()
    expect(screen.getByText('Total: 1850 tokens')).toBeTruthy()
    expect(screen.getByText('1,850')).toBeTruthy()
    const openBtn = await screen.findByRole('button', { name: 'Open Native Session' })
    fireEvent.click(openBtn)
    expect(openNativeSession).toHaveBeenCalledWith('dsh-sess-1')

    // The add-member drawer shares the same boundary as the role drawer.
    expect(screen.queryByLabelText('Member handle')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /\+ Add Member/ }))
    const addMemberDialog = screen.getByRole('dialog', { name: 'Add Team Member' })
    expect(screen.getByRole('group', { name: 'Members' }).contains(addMemberDialog)).toBe(true)

    // Archived role is hidden from Members RolePack searchable dropdown
    const roleTrigger = within(addMemberDialog).getByRole('combobox', { name: 'RolePack' })
    fireEvent.click(roleTrigger)
    const roleListbox = screen.getByRole('listbox', { name: 'RolePack' })
    expect(roleListbox.textContent).toContain('Reviewer')
    expect(roleListbox.textContent).not.toContain('Archived Role')
    fireEvent.click(within(roleListbox).getByRole('option', { name: /Reviewer/ }))

    // Add Team Member modal includes Display Name and Model Override dropdown
    fireEvent.change(within(addMemberDialog).getByLabelText('Member handle'), { target: { value: 'impl-2' } })
    fireEvent.change(within(addMemberDialog).getByLabelText('Display Name'), { target: { value: 'Impl Two' } })
    fireEvent.click(within(addMemberDialog).getByRole('combobox', { name: 'Model Override' }))
    const modelListbox = screen.getByRole('listbox', { name: 'Model Override' })
    await waitFor(() => expect(within(modelListbox).getByRole('option', { name: /DeepSeek Reasoner/ })).toBeTruthy())
    fireEvent.click(within(modelListbox).getByRole('option', { name: /DeepSeek Reasoner/ }))
    fireEvent.click(within(addMemberDialog).getByRole('button', { name: 'Add Member' }))
    await waitFor(() =>
      expect(addMember).toHaveBeenCalledWith(
        expect.objectContaining({
          handle: 'impl-2',
          displayName: 'Impl Two',
          modelOverride: 'deepseek-reasoner',
        }),
      ),
    )
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add Team Member' })).toBeNull())

    // Rename member display name via modal
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }))
    const renameDialogInput = await screen.findByDisplayValue('Reviewer')
    fireEvent.change(renameDialogInput, { target: { value: 'Senior Reviewer' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(renameMember).toHaveBeenCalledWith({
        teamId: 'team-1',
        memberId: 'member-1',
        displayName: 'Senior Reviewer',
      }),
    )

    // Delete member shows permanent deletion confirmation warning and invokes deleteMember
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(screen.getByText(/permanently deleted and cannot be recovered/i)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Delete Permanently' }))
    await waitFor(() => expect(deleteMember).toHaveBeenCalledWith({ teamId: 'team-1', memberId: 'member-1' }))

    // Navigate to standalone Runs page from left sidebar
    fireEvent.click(screen.getByRole('button', { name: 'Runs' }))
    expect(screen.getByText('No runs recorded yet.')).toBeTruthy()

    // Navigate to Task Board (verify Human option, Approve & Merge to Main, and Merge to Main actions)
    fireEvent.click(screen.getByRole('button', { name: /Tasks/ }))
    expect(screen.getByRole('heading', { name: 'Open 0' })).toBeTruthy()
    // Creation stays inside the board, below the project selector.
    expect(screen.queryByLabelText('Task owner')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /\+ Create Task/ }))
    const taskDialog = screen.getByRole('dialog', { name: 'Create Task' })
    const ownerSelect = within(taskDialog).getByLabelText('Task owner') as HTMLSelectElement
    expect(ownerSelect.innerHTML).toContain('User (You)')
    const descField = within(taskDialog).getByLabelText('Task description')
    const acceptanceField = within(taskDialog).getByLabelText('Acceptance criteria')
    expect(descField.tagName).toBe('TEXTAREA')
    expect(acceptanceField.tagName).toBe('TEXTAREA')
    fireEvent.change(within(taskDialog).getByLabelText('Task title'), { target: { value: 'Design Auth API' } })
    const projectSelect = document.getElementById('tc-tasks-project-filter') as HTMLSelectElement
    expect(projectSelect.disabled).toBe(true)
    expect(projectSelect.closest('header')!.parentElement!.contains(taskDialog)).toBe(true)
    const reviewerSelect = within(taskDialog).getByLabelText('Task reviewer')
    fireEvent.change(ownerSelect, { target: { value: 'member-1' } })
    fireEvent.change(reviewerSelect, { target: { value: 'member-1' } })
    expect(within(taskDialog).getByRole('alert').textContent).toContain('Reviewer must be different')
    expect((within(taskDialog).getByRole('button', { name: 'Create Task' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(reviewerSelect, { target: { value: '' } })
    fireEvent.change(descField, { target: { value: 'Line 1\nLine 2 details' } })
    fireEvent.change(acceptanceField, { target: { value: '- Unit tests pass\n- Docs updated' } })
    fireEvent.click(within(taskDialog).getByRole('button', { name: 'Create Task' }))
    await waitFor(() =>
      expect(createTask).toHaveBeenCalledWith(
        expect.objectContaining({
          teamId: 'team-1',
          title: 'Design Auth API',
          description: 'Line 1\nLine 2 details',
          acceptance: '- Unit tests pass\n- Docs updated',
        }),
      ),
    )
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Create Task' })).toBeNull())
    fireEvent.click(screen.getByRole('button', { name: 'More actions' }))
    fireEvent.click(screen.getByRole('button', { name: 'Approve & Merge to Main' }))
    await waitFor(() =>
      expect(reviewTask).toHaveBeenCalledWith(
        expect.objectContaining({
          teamId: 'team-1',
          taskId: 'task-review-1',
          approved: true,
          mergeToMain: true,
        }),
      ),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Merge to Main' }))
    await waitFor(() =>
      expect(mergeTaskToMain).toHaveBeenCalledWith({
        teamId: 'team-1',
        taskId: 'task-done-unmerged',
      }),
    )

    // Navigate to Approvals
    fireEvent.click(screen.getByRole('button', { name: /Approvals/ }))
    expect(within(screen.getByRole('region', { name: 'Request details' })).getByText('Run pnpm test')).toBeTruthy()

    // Navigate to Project Specs page: defaults to Project Spec tab in read-only mode until Edit is clicked
    fireEvent.click(screen.getByRole('button', { name: 'Project Specs' }))
    expect(screen.getByRole('heading', { name: 'Project Spec' })).toBeTruthy()
    expect(screen.getByText('.team-craft/PROJECT.md')).toBeTruthy()
    const projectSpecEditor = screen.getByLabelText(
      'Project Specification (.team-craft/PROJECT.md)',
    ) as HTMLTextAreaElement
    const rescanBtn = screen.getByRole('button', { name: 'Rescan Workspace & Regenerate' }) as HTMLButtonElement
    expect(projectSpecEditor.disabled).toBe(true)
    expect(rescanBtn.disabled).toBe(true)
    expect(screen.queryByRole('button', { name: 'Save Project Spec' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    expect(projectSpecEditor.disabled).toBe(false)
    expect(rescanBtn.disabled).toBe(false)
    // Sub-tab switch & project selector are locked while editing to prevent losing unsaved changes
    expect((screen.getByRole('button', { name: 'Collaboration Spec' }) as HTMLButtonElement).disabled).toBe(true)
    const saveSpecBtn = screen.getByRole('button', { name: 'Save Project Spec' }) as HTMLButtonElement
    expect(saveSpecBtn.disabled).toBe(false)

    fireEvent.click(rescanBtn)
    await waitFor(() => expect(scanProjectSpec).toHaveBeenCalledWith({ teamId: 'team-1', persist: false }))
    await waitFor(() => expect(projectSpecEditor.value).toContain('# Project Specification: Core Repo Team'))
    fireEvent.click(saveSpecBtn)
    await waitFor(() =>
      expect(saveProjectSpec).toHaveBeenCalledWith(
        expect.objectContaining({
          teamId: 'team-1',
          content: expect.stringContaining('# Project Specification: Core Repo Team'),
        }),
      ),
    )
    await waitFor(() => expect(projectSpecEditor.disabled).toBe(true))
    expect(screen.queryByRole('button', { name: 'Save Project Spec' })).toBeNull()

    // Switch to Collaboration Spec sub-tab: starts read-only until Edit is clicked;
    // switching template auto-updates playbook content, selecting Custom clears playbook content,
    // Global Workflow Templates board is removed, and Human Confirmation Gate renders in its own inner card below the playbook
    fireEvent.click(screen.getByRole('button', { name: 'Collaboration Spec' }))
    expect(screen.getByText('Team Collaboration Workflow')).toBeTruthy()
    expect(screen.queryByText('Global Workflow Templates')).toBeNull()
    const templateSelect = screen.getByLabelText('Workflow Playbook Template') as HTMLSelectElement
    const playbookTextarea = screen.getByLabelText('Project Playbook (.team-craft/WORKFLOW.md)') as HTMLTextAreaElement
    const humanGateSelect = screen.getByLabelText('Human Confirmation Gate') as HTMLSelectElement
    const humanGateHeading = screen.getByRole('heading', { name: 'Human Confirmation Gate' })
    expect(templateSelect.compareDocumentPosition(playbookTextarea) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(playbookTextarea.compareDocumentPosition(humanGateHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(templateSelect.disabled).toBe(true)
    expect(playbookTextarea.disabled).toBe(true)
    expect(humanGateSelect.disabled).toBe(true)
    expect(screen.queryByRole('button', { name: 'Save Collaboration Spec' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    expect(templateSelect.disabled).toBe(false)
    expect(playbookTextarea.disabled).toBe(false)
    expect(humanGateSelect.disabled).toBe(false)
    const saveWorkflowBtn = screen.getByRole('button', { name: 'Save Collaboration Spec' }) as HTMLButtonElement
    expect(saveWorkflowBtn.disabled).toBe(false)

    fireEvent.change(templateSelect, { target: { value: 'custom' } })
    expect(playbookTextarea.value).toBe('')

    fireEvent.change(templateSelect, { target: { value: 'triad-contract' } })
    expect(playbookTextarea.value).toContain('Triad Contract Collaboration Playbook')
    expect(playbookTextarea.value).toContain('## Git, Worktree & Review/Merge Hygiene')
    // Non-custom human gate modes must not render the natural-language rule textarea
    expect(humanGateSelect.value).toBe('milestones')
    expect(Array.from(humanGateSelect.options).find(o => o.value === 'custom')?.textContent).toBe('Custom')
    expect(Array.from(humanGateSelect.options).find(o => o.value === 'milestones')?.textContent).toContain('Contract sign-off')
    expect(screen.queryByLabelText('Custom Human Confirmation Rules (natural-language criteria for members)')).toBeNull()

    fireEvent.change(humanGateSelect, { target: { value: 'exceptions_only' } })
    expect(screen.queryByLabelText('Custom Human Confirmation Rules (natural-language criteria for members)')).toBeNull()

    fireEvent.change(humanGateSelect, { target: { value: 'custom' } })
    fireEvent.change(screen.getByLabelText('Custom Human Confirmation Rules (natural-language criteria for members)'), {
      target: { value: 'Confirm DB migrations and release merges with @human' },
    })
    fireEvent.click(saveWorkflowBtn)
    await waitFor(() =>
      expect(updateSettings).toHaveBeenCalledWith(
        'team-1',
        expect.objectContaining({
          workflowTemplate: 'triad-contract',
          humanGateMode: 'custom',
          humanGateDescription: 'Confirm DB migrations and release merges with @human',
        }),
      ),
    )
    await waitFor(() => expect(templateSelect.disabled).toBe(true))
    expect(screen.queryByRole('button', { name: 'Save Collaboration Spec' })).toBeNull()

    fireEvent.change(screen.getByLabelText('Template Name'), { target: { value: 'Mobile Agile Flow' } })
    fireEvent.change(screen.getByLabelText('Template Description (optional)'), {
      target: { value: 'Reusable mobile delivery checklist' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save as Global Template' }))
    await waitFor(() =>
      expect(saveWorkflowTemplate).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Mobile Agile Flow',
          description: 'Reusable mobile delivery checklist',
          defaultHumanGateMode: 'custom',
          defaultHumanGateDescription: 'Confirm DB migrations and release merges with @human',
        }),
      ),
    )
    // Saving a global template in read-only mode does NOT falsely mutate the active project's selected template
    expect(templateSelect.value).toBe('triad-contract')

    // Navigate to Settings & Health: verify runtime settings & health only (specs live on Project Specs page)
    fireEvent.click(screen.getByRole('button', { name: 'Settings & Health' }))
    expect(screen.getByText('Runtime Health')).toBeTruthy()
    expect(screen.queryByText('Team Collaboration Workflow')).toBeNull()
    expect(document.querySelector('[data-harness-icon="codex"]')).toBeTruthy()
    expect(document.querySelector('[data-harness-icon="claude"]')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Max Concurrent Runs'), { target: { value: '6' } })
    fireEvent.change(screen.getByLabelText('External Runtime Idle Recycle (minutes)'), { target: { value: '12' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save Settings' }))
    await waitFor(() => expect(updateSettings).toHaveBeenCalledWith('team-1', expect.objectContaining({
      maxConcurrentRuns: 6, idleDisposeMs: 720000,
    })))
    expect(await screen.findByText('Settings saved.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Re-probe' }))
    await waitFor(() => expect(probeHealth).toHaveBeenCalledTimes(1))
  })

  it('keeps run output and events on the selected run while cancelling a different live run', async () => {
    const now = new Date().toISOString()
    const base = {
      teamId: 'team-1', memberId: 'member-1', startedAt: now, trigger: 'delivery', triggerByHuman: true,
      postedMessageIds: [], usage: { inputTokens: 70, outputTokens: 12 },
    }
    const snap: TeamSnapshot = {
      ...buildFixtureSnapshot(),
      runs: [
        { ...base, id: 'run-live', status: 'running' },
        { ...base, id: 'run-done', status: 'completed', finalOutput: 'Private result' },
      ],
    }
    const listRunEvents = vi.fn(async (runId: string): Promise<RunEvent[]> => [{
      seq: 1, teamId: base.teamId, memberId: base.memberId, runId, kind: 'status', at: now, payload: { runId },
    }])
    const cancelRun = vi.fn(async () => {})
    const api = makeMockApi(snap, { listRunEvents, cancelRun })
    render(React.createElement(TeamCraftApp, { api, initialTeamId: 'team-1', locale: 'en' }))
    fireEvent.click(await screen.findByRole('button', { name: 'More' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Runs' }))
    expect(await screen.findByText('{"runId":"run-live"}')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /run-done/ }))
    expect(await screen.findByText('{"runId":"run-done"}')).toBeTruthy()
    expect(screen.queryByText('{"runId":"run-live"}')).toBeNull()
    expect(screen.getByText('Private result')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(cancelRun).toHaveBeenCalledWith('team-1', 'run-live'))
    expect(screen.getByRole('button', { name: /run-done/ }).getAttribute('aria-pressed')).toBe('true')
  })

  it('surfaces errors in RunsPage and SettingsPage instead of throwing unhandled rejections', async () => {
    const now = new Date().toISOString()
    const snap: TeamSnapshot = {
      ...buildFixtureSnapshot(),
      runs: [
        {
          id: 'run-err',
          teamId: 'team-1',
          memberId: 'member-1',
          status: 'running',
          startedAt: now,
          trigger: 'delivery',
          triggerByHuman: true,
          postedMessageIds: [],
          usage: { inputTokens: 10, outputTokens: 5 },
        },
      ],
    }
    const api = makeMockApi(snap, {
      listRunEvents: vi.fn(async () => {
        throw new Error('events rpc failed')
      }),
      cancelRun: vi.fn(async () => {
        throw new Error('cancel rpc failed')
      }),
      updateSettings: vi.fn(async () => {
        throw new Error('save settings failed')
      }),
      probeHealth: vi.fn(async () => {
        throw new Error('probe health failed')
      }),
    })
    render(React.createElement(TeamCraftApp, { api, initialTeamId: 'team-1', locale: 'en' }))
    fireEvent.click(await screen.findByRole('button', { name: 'More' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Runs' }))
    expect(await screen.findByText('events rpc failed')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(await screen.findByText('cancel rpc failed')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Settings & Health' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save Settings' }))
    expect(await screen.findByText('save settings failed')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Re-probe' }))
    expect(await screen.findByText('probe health failed')).toBeTruthy()
  })

  it('matches DSH locale: Chinese locales render Chinese, English and other locales render English', async () => {
    expect(resolveUiLanguage('zh')).toBe('zh')
    expect(resolveUiLanguage('zh-CN')).toBe('zh')
    expect(resolveUiLanguage('zh-TW')).toBe('zh')
    expect(resolveUiLanguage('en')).toBe('en')
    expect(resolveUiLanguage('en-US')).toBe('en')
    expect(resolveUiLanguage('ja')).toBe('en')
    expect(resolveUiLanguage('de')).toBe('en')
    expect(resolveUiLanguage('fr')).toBe('en')
    expect(resolveUiLanguage(undefined)).toBe('en')

    const snap = buildFixtureSnapshot()
    const api = makeMockApi(snap)

    const { rerender } = render(React.createElement(TeamCraftApp, { api, initialTeamId: 'team-1', locale: 'zh-CN' }))

    await waitFor(() => expect(screen.getByText((_c, el) => el !== null && el.getAttribute('data-tc-message-body') !== null && el.textContent === 'Hello @rev')).toBeTruthy())
    expect(screen.getByRole('button', { name: '任务看板' })).toBeTruthy()
    expect(screen.getByRole('button', { name: /^审批队列/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: '更多' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '角色与成员' })).toBeNull()
    expect(screen.queryByRole('button', { name: '项目规范' })).toBeNull()
    expect(screen.queryByRole('button', { name: '运行日志' })).toBeNull()
    expect(screen.queryByRole('button', { name: '设置与健康' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '更多' }))
    expect(screen.getByRole('button', { name: '角色与成员' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '项目规范' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '运行日志' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '设置与健康' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '角色与成员' }))
    expect(screen.getByText('今日 Token：500')).toBeTruthy()
    expect(screen.getByText('总 Token：2400')).toBeTruthy()
    expect(screen.getByRole('button', { name: /角色 \(3\)/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '全部停止' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /成员 \(1\)/ }))
    expect(await screen.findByRole('button', { name: '打开原生会话' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '设置与健康' }))
    expect(screen.getByText('运行时健康状态')).toBeTruthy()

    // Switching DSH language to a non-Chinese language (e.g. Japanese) falls back to English immediately
    rerender(React.createElement(TeamCraftApp, { api, initialTeamId: 'team-1', locale: 'ja' }))
    expect(screen.getByRole('button', { name: 'Roles & Members' })).toBeTruthy()
    expect(screen.getByText('Runtime Health')).toBeTruthy()

    // New Project modal shows only one bottom Cancel button (no duplicate top-right Cancel)
    fireEvent.click(screen.getByRole('button', { name: 'New Project' }))
    await waitFor(() => expect(screen.getByText('New Project (Working Directory)')).toBeTruthy())
    expect(screen.getAllByRole('button', { name: 'Cancel' })).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  })

  it('hides archived member DM sub-conversations from the left sidebar', async () => {
    const base = buildFixtureSnapshot()
    const snap: TeamSnapshot = {
      ...base,
      members: [{ ...base.members[0]!, state: 'archived' }],
    }
    const api = makeMockApi(snap)

    render(React.createElement(TeamCraftApp, { api, initialTeamId: 'team-1' }))
    await waitFor(() => expect(screen.getByText((_c, el) => el !== null && el.getAttribute('data-tc-message-body') !== null && el.textContent === 'Hello @rev')).toBeTruthy())
    expect(screen.queryByRole('button', { name: 'Member conversation actions for rev' })).toBeNull()
    expect(screen.queryByRole('button', { name: /@ rev/ })).toBeNull()
  })

  it('uses native folder picker button with no default path when Add Working Directory Path is selected', async () => {
    const base = buildFixtureSnapshot()
    const pickDirectory = vi.fn(async () => 'F:\\picked-project')
    const initTeam = vi.fn(async req => ({
      id: 'team-picked',
      workspaceId: req.workspaceId,
      name: req.name,
      workspacePath: req.workspacePath,
      createdAt: new Date().toISOString(),
    }))
    const api = makeMockApi(base, {
      listTeams: async () => [],
      listWorkflowTemplates: async () => [
        {
          id: 'freeform',
          name: 'Freeform Collaboration',
          description: '',
          builtin: true,
          content: '# Freeform',
          updatedAt: new Date().toISOString(),
        },
        {
          id: 'tpl-custom-agile',
          name: '公司标准敏捷流',
          description: '跨项目自定义模板',
          builtin: false,
          content: '# Agile',
          updatedAt: new Date().toISOString(),
        },
      ],
      pickDirectory,
      initTeam,
    })

    render(
      React.createElement(TeamCraftApp, {
        api,
        locale: 'zh-CN',
        activeWorkspace: { id: 'ws-active', name: 'Active Repo', path: 'F:\\active-repo' },
        availableWorkspaces: [{ id: 'ws-active', name: 'Active Repo', path: 'F:\\active-repo' }],
      }),
    )

    // Wait for Init Workspace Team form
    await waitFor(() => expect(screen.getByText('初始化工作区团队')).toBeTruthy())

    // Workflow selector defaults to 'freeform' and also lists custom global templates
    const wfSelect = screen.getByLabelText('协作规范（初始化后可随时在「项目规范 → 协作规范」页修改）') as HTMLSelectElement
    expect(wfSelect.value).toBe('freeform')
    expect(wfSelect.innerHTML).toContain('公司标准敏捷流')

    // Label has no "（可选）" and custom option reads "添加工作目录路径"
    const wsSelect = screen.getByLabelText('快速选择 DSH 工作区') as HTMLSelectElement
    expect(screen.queryByText(/（可选）/)).toBeNull()
    expect(wsSelect.options[0]?.text).toBe('添加工作目录路径')
    expect(wsSelect.value).toBe('')

    // No default path prefilled; Workspace Path is rendered as a clickable folder picker button
    const pickerBtn = screen.getByRole('button', { name: '工作区路径' }) as HTMLButtonElement
    expect(pickerBtn.textContent).toContain('点击选择工作目录文件夹')
    expect(pickerBtn.textContent).not.toContain('F:\\active-repo')

    // Picking a DSH workspace shows its path, switching back to "添加工作目录路径" clears path & restores picker button
    fireEvent.change(wsSelect, { target: { value: 'ws-active' } })
    expect((screen.getByDisplayValue('F:\\active-repo') as HTMLInputElement).readOnly).toBe(true)
    fireEvent.change(wsSelect, { target: { value: '' } })
    const restoredPickerBtn = screen.getByRole('button', { name: '工作区路径' }) as HTMLButtonElement
    expect(restoredPickerBtn.textContent).toContain('点击选择工作目录文件夹')

    // Clicking the folder picker button invokes OS chooser, fills path & team name, chooses global template, and submits
    fireEvent.click(restoredPickerBtn)
    await waitFor(() => expect(pickDirectory).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(restoredPickerBtn.textContent).toContain('F:\\picked-project'))
    fireEvent.change(wfSelect, { target: { value: 'tpl-custom-agile' } })
    fireEvent.click(screen.getByRole('button', { name: '初始化团队' }))
    await waitFor(() =>
      expect(initTeam).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'picked-project',
          workspacePath: 'F:\\picked-project',
          workflowTemplate: 'tpl-custom-agile',
        }),
      ),
    )
  })

  it('supports Triad Contract verification settings in WorkflowPage and Evidence Review modal in TasksPage', async () => {
    const base = buildFixtureSnapshot()
    const now = new Date().toISOString()
    const updateSettings = vi.fn(async (_teamId: string, patch: Partial<TeamSnapshot['settings']>) => ({
      ...base.settings,
      ...patch,
    }))
    const getTaskDiff = vi.fn(async (req: { teamId: string; taskId: string }) => ({
      taskId: req.taskId,
      baseRef: 'main',
      targetRef: 'abc123456789',
      diffStat: {
        filesChanged: 2,
        insertions: 42,
        deletions: 5,
        files: [
          { path: 'src/auth.ts', insertions: 30, deletions: 5 },
          { path: 'tests/validator-auth.spec.ts', insertions: 12, deletions: 0 },
        ],
      },
      diffText: 'diff --git a/src/auth.ts b/src/auth.ts\n+export const verifyToken = () => true\n',
      truncated: false,
    }))
    const detectProjectVerificationCommands = vi.fn(async () => ({
      commands: ['npm run build', 'npm test'],
    }))

    const snapWithEvidence: TeamSnapshot = {
      ...base,
      tasks: [
        {
          id: 'task-triad-final',
          teamId: 'team-1',
          title: 'Final Audit: Auth Token Helper',
          description: 'Submit auth helper for human acceptance',
          acceptance: '1. verifyToken works\n2. Independent tests pass',
          kind: 'review_merge',
          stage: 'final_audit',
          status: 'review',
          ownerMemberId: 'member-1',
          reviewerMemberId: 'human',
          sourceBranch: 'tc/team-1/validator-1',
          sourceCommitSha: 'abc1234567890',
          workspaceMode: 'worktree',
          threadId: 'th-task-triad',
          verificationEvidence: {
            verifiedAt: now,
            verifiedBy: 'member-1',
            verifiedByHandle: 'validator-1',
            commitSha: 'abc1234567890',
            allPassed: true,
            commands: [
              { command: 'npm run build', exitCode: 0, passed: true, durationMs: 320, outputTail: 'build ok' },
              { command: 'npm test', exitCode: 0, passed: true, durationMs: 840, outputTail: '42 tests passed' },
            ],
            diffStat: {
              filesChanged: 2,
              insertions: 42,
              deletions: 5,
              files: [
                { path: 'src/auth.ts', insertions: 30, deletions: 5 },
                { path: 'tests/validator-auth.spec.ts', insertions: 12, deletions: 0 },
              ],
            },
            validatorTestFiles: ['tests/validator-auth.spec.ts'],
            checklist: [
              { item: 'verifyToken handles valid JWT', status: 'pass', evidence: 'tested in validator-auth.spec.ts' },
              { item: 'rejects expired token', status: 'pass', evidence: 'returns false on exp < now' },
            ],
            auditSummary: 'Implementation matches contract with zero scope drift; all Host verification checks passed.',
            risks: ['Clock skew tolerance currently fixed at 30s'],
          },
          createdAt: now,
          updatedAt: now,
        },
      ],
    }

    const api = makeMockApi(snapWithEvidence, {
      updateSettings,
      getTaskDiff,
      detectProjectVerificationCommands,
    })

    render(React.createElement(TeamCraftApp, { api, initialTeamId: 'team-1' }))
    await waitFor(() => expect(screen.getByText((_c, el) => el !== null && el.getAttribute('data-tc-message-body') !== null && el.textContent === 'Hello @rev')).toBeTruthy())

    // 1. Open More -> Project Specs -> Collaboration Spec, click Edit, switch to Triad Contract, configure commands + checkbox + debate rounds
    fireEvent.click(screen.getByRole('button', { name: 'More' }))
    fireEvent.click(screen.getByRole('button', { name: 'Project Specs' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Collaboration Spec' })).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Collaboration Spec' }))

    const tplSelect = screen.getByLabelText('Workflow Playbook Template') as HTMLSelectElement
    expect(tplSelect.disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    expect(tplSelect.disabled).toBe(false)
    fireEvent.change(tplSelect, { target: { value: 'triad-contract' } })

    await waitFor(() => expect(screen.getByLabelText(/Objective Verification Commands/)).toBeTruthy())
    const cmdsArea = screen.getByLabelText(/Objective Verification Commands/) as HTMLTextAreaElement
    await waitFor(() => expect(cmdsArea.value).toContain('npm run build'))
    fireEvent.change(cmdsArea, { target: { value: 'npm run typecheck\nnpm test' } })
    const reqTestsCheckbox = screen.getByLabelText(/Require independent Validator test files/) as HTMLInputElement
    expect(reqTestsCheckbox.checked).toBe(true)
    const maxDebateInput = screen.getByLabelText(/Max Intra-Role Debate Rounds/) as HTMLInputElement
    fireEvent.change(maxDebateInput, { target: { value: '3' } })

    fireEvent.click(screen.getByRole('button', { name: 'Save Collaboration Spec' }))
    await waitFor(() =>
      expect(updateSettings).toHaveBeenCalledWith(
        'team-1',
        expect.objectContaining({
          workflowTemplate: 'triad-contract',
          verificationCommands: ['npm run typecheck', 'npm test'],
          requireValidatorTests: true,
          maxDebateRounds: 3,
        }),
      ),
    )

    // 2. Open Tasks Board -> verify trust badges and Evidence Review modal
    fireEvent.click(screen.getByRole('button', { name: /^Tasks/ }))
    await waitFor(() => expect(screen.getByText('Final Audit: Auth Token Helper')).toBeTruthy())
    expect(screen.getByText('Verify PASS (2/2)')).toBeTruthy()
    expect(screen.getByText('2 files +42/-5')).toBeTruthy()
    expect(screen.getByText('Checklist 2/2')).toBeTruthy()
    expect(screen.getByText('1 validator test(s)')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Inspect Evidence / Diff' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/Implementation matches contract/)).toBeTruthy()
    expect(within(dialog).getByText(/Clock skew tolerance currently fixed at 30s/)).toBeTruthy()
    expect(within(dialog).getByText('verifyToken handles valid JWT')).toBeTruthy()
    expect(within(dialog).getByText('npm run build')).toBeTruthy()
    expect(within(dialog).getByText('Independent Validator Tests: tests/validator-auth.spec.ts')).toBeTruthy()
    await waitFor(() => expect(getTaskDiff).toHaveBeenCalledWith({ teamId: 'team-1', taskId: 'task-triad-final' }))
    await waitFor(() => expect(within(dialog).getByText(/verifyToken = \(\) => true/)).toBeTruthy())
  })

  it('unifies both Add Team Member modal titles to 添加团队成员 and switches runtime-discovered models in ModelOverrideDropdown', async () => {
    const base = buildFixtureSnapshot()
    const addMember = vi.fn(async req => ({
      ...base.members[0]!,
      id: 'member-new',
      handle: req.handle,
      runtime: req.runtime ?? 'dsh',
      modelOverride: req.modelOverride,
    }))
    const listRuntimeModels = vi.fn(async (req?: { runtime?: 'dsh' | 'codex' | 'antigravity'; refresh?: boolean }) => ({
      dsh: {
        runtime: 'dsh' as const,
        models: [{ id: 'deepseek/deepseek-chat', label: 'DeepSeek Chat', isDefault: true }],
        fetchedAt: new Date().toISOString(),
      },
      codex: {
        runtime: 'codex' as const,
        models: [
          { id: 'gpt-6-luna', label: 'GPT-6-Luna', isDefault: true },
          ...(req?.refresh ? [{ id: 'gpt-6-pro', label: 'GPT-6-Pro' }] : []),
        ],
        fetchedAt: new Date().toISOString(),
      },
      antigravity: {
        runtime: 'antigravity' as const,
        models: [{ id: 'gemini-4-neon-high', label: 'Gemini 4 Neon (High)' }],
        fetchedAt: new Date().toISOString(),
      },
      claude: {
        runtime: 'claude' as const,
        models: [{ id: 'fable', label: 'Fable', isDefault: true }],
        fetchedAt: new Date().toISOString(),
      },
      qoder: {
        runtime: 'qoder' as const,
        models: [{ id: 'auto', label: 'Auto', isDefault: true }],
        fetchedAt: new Date().toISOString(),
      },
    }))

    const api = makeMockApi(base, { addMember, listRuntimeModels })
    render(React.createElement(TeamCraftApp, { api, initialTeamId: 'team-1', locale: 'zh-CN' }))
    await waitFor(() => expect(screen.getByText((_c, el) => el !== null && el.getAttribute('data-tc-message-body') !== null && el.textContent === 'Hello @rev')).toBeTruthy())

    // 1. Sidebar '+' button opens CreateMemberModal with unified title '添加团队成员'
    fireEvent.click(screen.getByRole('button', { name: '新建成员 (Core Repo Team)' }))
    const sidebarModal = await screen.findByRole('dialog', { name: '添加团队成员' })
    expect(within(sidebarModal).getByRole('heading', { name: '添加团队成员' })).toBeTruthy()

    // Switch runtime to Codex CLI -> dropdown fetches Codex models, Refresh reloads, selecting option submits modelOverride
    fireEvent.change(within(sidebarModal).getByLabelText('Harness / 运行时'), { target: { value: 'codex' } })
    fireEvent.click(within(sidebarModal).getByRole('combobox', { name: '模型覆盖（可选）' }))
    const listbox = screen.getByRole('listbox', { name: '模型覆盖（可选）' })
    await waitFor(() => expect(within(listbox).getByRole('option', { name: /GPT-6-Luna/ })).toBeTruthy())

    fireEvent.click(within(listbox).getByRole('button', { name: '刷新' }))
    await waitFor(() => expect(listRuntimeModels).toHaveBeenCalledWith({ runtime: 'codex', refresh: true }))
    await waitFor(() => expect(within(listbox).getByRole('option', { name: /GPT-6-Pro/ })).toBeTruthy())
    fireEvent.click(within(listbox).getByRole('option', { name: /GPT-6-Pro/ }))

    fireEvent.change(within(sidebarModal).getByLabelText('成员代号（不可重复，同时作为对话名称）'), {
      target: { value: 'codex-pro' },
    })
    fireEvent.click(within(sidebarModal).getByRole('button', { name: '创建成员' }))
    await waitFor(() =>
      expect(addMember).toHaveBeenCalledWith(
        expect.objectContaining({
          handle: 'codex-pro',
          runtime: 'codex',
          modelOverride: 'gpt-6-pro',
        }),
      ),
    )

    // 2. Members page '+ 添加成员' modal also has unified title '添加团队成员' and supports custom model fallback
    fireEvent.click(screen.getByRole('button', { name: '更多' }))
    fireEvent.click(screen.getByRole('button', { name: '角色与成员' }))
    await waitFor(() => expect(screen.getByRole('button', { name: /成员 \(1\)/ })).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: /成员 \(1\)/ }))
    fireEvent.click(screen.getByRole('button', { name: /\+ 添加成员/ }))
    const membersModal = await screen.findByRole('dialog', { name: '添加团队成员' })
    expect(within(membersModal).getByRole('heading', { name: '添加团队成员' })).toBeTruthy()

    fireEvent.click(within(membersModal).getByRole('combobox', { name: '模型覆盖' }))
    const membersListbox = screen.getByRole('listbox', { name: '模型覆盖' })
    const searchInput = within(membersListbox).getByLabelText('搜索模型，或输入自定义模型 ID…')
    fireEvent.change(searchInput, { target: { value: 'custom/my-local-model' } })
    fireEvent.click(within(membersListbox).getByRole('option', { name: /使用自定义模型：「custom\/my-local-model」/ }))
    fireEvent.change(within(membersModal).getByLabelText('成员代号'), { target: { value: 'custom-dev' } })
    fireEvent.click(within(membersModal).getByRole('button', { name: '添加成员' }))
    await waitFor(() =>
      expect(addMember).toHaveBeenCalledWith(
        expect.objectContaining({
          handle: 'custom-dev',
          modelOverride: 'custom/my-local-model',
        }),
      ),
    )
  })

  it('groups member conversations with runtime icons, status labels and independent queue buttons', async () => {
    const base = buildFixtureSnapshot()
    const now = new Date().toISOString()
    const snap: TeamSnapshot = {
      ...base,
      members: [
        {
          ...base.members[0]!,
          id: 'member-dsh',
          handle: 'rev',
          displayName: 'Reviewer',
          runtime: 'dsh',
          state: 'idle',
          lastError: 'stale previous error',
          dmThreadId: 'th-dm-dsh',
        },
        {
          ...base.members[0]!,
          id: 'member-codex',
          handle: 'coder',
          displayName: '开发工程师',
          runtime: 'codex',
          state: 'running',
          pendingQueueCount: 3,
          dmThreadId: 'th-dm-codex',
        },
        {
          ...base.members[0]!,
          id: 'member-agy',
          handle: 'architect',
          displayName: '架构师',
          runtime: 'antigravity',
          state: 'running',
          dmThreadId: 'th-dm-agy',
        },
      ],
      threads: [
        base.threads[0]!,
        { id: 'th-dm-dsh', teamId: 'team-1', kind: 'dm', title: 'rev', participants: ['human', 'member-dsh'], closed: false, createdAt: now, updatedAt: now },
        { id: 'th-dm-codex', teamId: 'team-1', kind: 'dm', title: 'coder', participants: ['human', 'member-codex'], closed: false, createdAt: now, updatedAt: now },
        { id: 'th-dm-agy', teamId: 'team-1', kind: 'dm', title: 'architect', participants: ['human', 'member-agy'], closed: false, createdAt: now, updatedAt: now },
      ],
    }

    const api = makeMockApi(snap)
    render(React.createElement(TeamCraftApp, { api, initialTeamId: 'team-1', locale: 'zh-CN' }))
    await waitFor(() => expect(screen.getByText((_c, el) => el !== null && el.getAttribute('data-tc-message-body') !== null && el.textContent === 'Hello @rev')).toBeTruthy())

    // 1. DSH idle member: has DSH harness icon, no '@' prefix, no spinner/queue badge
    const revActionBtn = screen.getByRole('button', { name: '成员对话操作 rev' })
    const revRow = revActionBtn.closest('div')?.parentElement as HTMLElement
    expect(revRow.querySelector('[data-harness-icon="dsh"]')).toBeTruthy()
    expect(revRow.textContent).not.toContain('@')
    const revStatus = within(revRow).getByText('空闲')
    expect(revStatus).toBeTruthy()
    // Idle member must not leak stale lastError into its tooltip
    expect(revStatus.getAttribute('title')).toBe('空闲')
    expect(within(revRow).queryByRole('status')).toBeNull()
    expect(revRow.querySelector('[data-queue-count]')).toBeNull()
    // Member count heading is removed and members live inside the project child tree alongside chats
    expect(screen.queryByRole('heading', { name: /成员/ })).toBeNull()
    const projectTree = document.querySelector('[data-project-children="team-1"]') as HTMLElement
    expect(projectTree.contains(screen.getByRole('button', { name: '项目主对话' }))).toBe(true)
    expect(projectTree.contains(revRow)).toBe(true)

    // 2. Codex running member with 3 queued buckets: has Codex icon, no '@' prefix,
    //    and status to the left of the menu. Queue access remains separate from opening the conversation.
    const coderActionBtn = screen.getByRole('button', { name: '成员对话操作 coder' })
    const coderActionAnchor = coderActionBtn.parentElement as HTMLElement
    const coderRow = coderActionAnchor.parentElement as HTMLElement
    expect(coderRow.querySelector('[data-harness-icon="codex"]')).toBeTruthy()
    expect(coderRow.textContent).not.toContain('@')
    const coderStatus = coderActionAnchor.previousElementSibling as HTMLElement
    expect(coderStatus?.getAttribute('data-member-status')).toBe('coder')
    expect(within(coderStatus).getByRole('status', { name: 'coder 正在执行任务' })).toBeTruthy()
    expect(coderStatus.textContent).toBe('运行中')
    const queueBadge = within(coderRow).getByRole('button', { name: '排队中：3 个待执行任务桶' })
    expect(queueBadge.textContent).toBe('排队 3')
    expect(queueBadge.parentElement?.textContent).toContain('coder')
    const main = screen.getByRole('button', { name: '项目主对话' })
    fireEvent.click(queueBadge)
    const queue = await screen.findByRole('dialog', { name: '待执行任务桶：@coder' })
    expect(main.getAttribute('aria-current')).toBe('page')
    fireEvent.click(within(queue).getAllByRole('button', { name: '关闭' })[0]!)
    // Clicking the status label area of a member row also opens that member's conversation (no dead zone)
    fireEvent.click(coderStatus)
    const conversation = within(coderRow).getByRole('button', { name: '开发工程师 coder' })
    await waitFor(() => expect(conversation.getAttribute('aria-current')).toBe('page'))
    expect(main.hasAttribute('aria-current')).toBe(false)

    // 3. Antigravity running member with 0 queued buckets: has Antigravity icon, spinner, no queue badge
    const agyActionBtn = screen.getByRole('button', { name: '成员对话操作 architect' })
    const agyActionAnchor = agyActionBtn.parentElement as HTMLElement
    const agyRow = agyActionAnchor.parentElement as HTMLElement
    expect(agyRow.querySelector('[data-harness-icon="antigravity"]')).toBeTruthy()
    expect(agyRow.textContent).not.toContain('@')
    const agyStatus = agyActionAnchor.previousElementSibling as HTMLElement
    expect(agyStatus?.getAttribute('data-member-status')).toBe('architect')
    expect(within(agyStatus).getByRole('status', { name: 'architect 正在执行任务' })).toBeTruthy()
    expect(agyRow.querySelector('[data-queue-count]')).toBeNull()

    // Directory and selected member details share the sidebar state and indicator.
    fireEvent.click(screen.getByRole('button', { name: '更多' }))
    fireEvent.click(screen.getByRole('button', { name: '角色与成员' }))
    fireEvent.click(await screen.findByRole('button', { name: /成员 \(3\)/ }))
    const directory = await screen.findByRole('group', { name: '成员' })
    fireEvent.click(within(directory).getByRole('button', { name: /^@coder ·/ }))
    const statuses = directory.querySelectorAll('[data-member-status="coder"]')
    expect(statuses).toHaveLength(2)
    for (const status of statuses) {
      expect(status.getAttribute('data-state')).toBe('running')
      expect(status.className).toBe(coderStatus.className)
      expect(status.textContent).toBe('运行中')
    }
  })

  it('shows @member quick buttons and mention autocomplete only in Project Main Chat, not in member DM conversations', async () => {
    const base = buildFixtureSnapshot()
    const now = new Date().toISOString()
    const snap: TeamSnapshot = {
      ...base,
      messages: [],
      members: [
        {
          ...base.members[0]!,
          id: 'member-1',
          handle: 'product',
          displayName: '产品经理',
          runtime: 'dsh',
          dmThreadId: 'th-dm-product',
        },
        {
          ...base.members[0]!,
          id: 'member-2',
          handle: 'architect',
          displayName: '架构师',
          runtime: 'antigravity',
          dmThreadId: 'th-dm-architect',
        },
      ],
      threads: [
        base.threads[0]!,
        { id: 'th-dm-product', teamId: 'team-1', kind: 'dm', title: 'product', participants: ['human', 'member-1'], closed: false, createdAt: now, updatedAt: now },
        { id: 'th-dm-architect', teamId: 'team-1', kind: 'dm', title: 'architect', participants: ['human', 'member-2'], closed: false, createdAt: now, updatedAt: now },
      ],
    }

    const api = makeMockApi(snap)
    render(React.createElement(TeamCraftApp, { api, initialTeamId: 'team-1', locale: 'zh-CN' }))

    // 1. In Project Main Chat: empty-state @member buttons, composer footer @member chips, and '@' autocomplete all work
    await waitFor(() => expect(screen.getByRole('button', { name: '@product (DSH 原生)' })).toBeTruthy())
    expect(screen.getByRole('button', { name: '@architect (Antigravity ACP)' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '@product' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '@architect' })).toBeTruthy()

    const composer = screen.getByLabelText('消息输入框') as HTMLTextAreaElement
    fireEvent.change(composer, { target: { value: '@', selectionStart: 1 } })
    expect(screen.getByRole('listbox', { name: '提及团队成员或 @用户' })).toBeTruthy()

    // 2. Switch to member DM conversation ('product'): no @member quick buttons anywhere, no '@' mention popup
    fireEvent.click(screen.getByRole('button', { name: /产品经理.*product/ }))
    await waitFor(() =>
      expect(screen.getByText('与 product (产品经理) 的独立对话还没有消息，直接发送即可开始对话。')).toBeTruthy(),
    )
    expect(screen.queryByRole('button', { name: '@product (DSH 原生)' })).toBeNull()
    expect(screen.queryByRole('button', { name: '@architect (Antigravity ACP)' })).toBeNull()
    expect(screen.queryByRole('button', { name: '@product' })).toBeNull()
    expect(screen.queryByRole('button', { name: '@architect' })).toBeNull()
    expect(composer.placeholder).toBe('直接向 product (产品经理) 发送消息……')

    fireEvent.change(composer, { target: { value: '@', selectionStart: 1 } })
    expect(screen.queryByRole('listbox', { name: '提及团队成员或 @用户' })).toBeNull()
  })

  it('preserves unsaved Collaboration Spec template selection across background snapshot refreshes', async () => {
    let pollTick = 0
    const api = makeMockApi(buildFixtureSnapshot(), {
      snapshot: async () => {
        pollTick += 1
        const fresh = buildFixtureSnapshot()
        // Simulate an unrelated background update (e.g. member starts running, new version & fresh settings object)
        return {
          ...fresh,
          version: fresh.version + pollTick,
          members: fresh.members.map(m => ({ ...m, state: pollTick > 1 ? 'running' : 'idle' })),
          settings: { ...fresh.settings, workflowTemplate: 'freeform' },
        }
      },
    })

    const dataStore = new (await import('@magic-agents/dsh-team-craft/client')).TeamCraftDataStore(api)
    render(React.createElement(TeamCraftApp, { api, dataStore, initialTeamId: 'team-1', locale: 'zh-CN' }))
    await waitFor(() => expect(screen.getByText((_c, el) => el !== null && el.getAttribute('data-tc-message-body') !== null && el.textContent === 'Hello @rev')).toBeTruthy())

    // Open Project Specs -> Collaboration Spec (starts read-only)
    fireEvent.click(screen.getByRole('button', { name: '更多' }))
    fireEvent.click(screen.getByRole('button', { name: '项目规范' }))
    fireEvent.click(await screen.findByRole('button', { name: '协作规范' }))

    const templateSelect = (await screen.findByLabelText('协作规范模板')) as HTMLSelectElement
    expect(templateSelect.value).toBe('freeform')
    expect(templateSelect.disabled).toBe(true)

    // Enter edit mode and switch template to triad-contract (unsaved)
    fireEvent.click(screen.getByRole('button', { name: '编辑' }))
    expect(templateSelect.disabled).toBe(false)
    fireEvent.change(templateSelect, { target: { value: 'triad-contract' } })
    expect(templateSelect.value).toBe('triad-contract')

    // Trigger a background dataStore.refreshAll() returning a brand-new snapshot & settings object reference
    await dataStore.refreshAll()

    // Unsaved template selection must NOT snap back to freeform
    expect((screen.getByLabelText('协作规范模板') as HTMLSelectElement).value).toBe('triad-contract')

    // Clicking Cancel reverts unsaved changes and locks the form back to read-only
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect((screen.getByLabelText('协作规范模板') as HTMLSelectElement).value).toBe('freeform')
    expect((screen.getByLabelText('协作规范模板') as HTMLSelectElement).disabled).toBe(true)
  })

  it('hides Convert to Confirmation Task button and clears pending human-mention highlight after conversion & approval', async () => {
    const base = buildFixtureSnapshot()
    const now = new Date().toISOString()
    const msgBody = '@human 产品功能树已重建完成，请确认。'
    let currentTasks: TeamSnapshot['tasks'] = []

    const makeSnap = (): TeamSnapshot => ({
      ...base,
      messages: [
        {
          id: 'msg-human-mention',
          teamId: 'team-1',
          threadId: 'th-main',
          author: 'member-1',
          body: msgBody,
          mentions: ['human'],
          createdAt: now,
        },
      ],
      tasks: currentTasks,
    })

    const api = makeMockApi(makeSnap(), {
      snapshot: async () => makeSnap(),
      createTask: async req => {
        const created = {
          id: 'task-confirm-1',
          teamId: req.teamId,
          title: req.title,
          description: req.description,
          acceptance: req.acceptance,
          status: 'open' as const,
          ownerMemberId: req.ownerMemberId,
          reviewerMemberId: req.reviewerMemberId,
          workspaceMode: 'worktree' as const,
          threadId: 'th-task-confirm-1',
          createdAt: now,
          updatedAt: now,
        }
        currentTasks = [created]
        return created
      },
      updateTask: async req => {
        currentTasks = currentTasks.map(t => (t.id === req.taskId ? { ...t, status: req.status ?? t.status } : t))
        return currentTasks[0]!
      },
      reviewTask: async req => {
        currentTasks = currentTasks.map(t =>
          t.id === req.taskId ? { ...t, status: req.approved ? ('done' as const) : ('in_progress' as const) } : t,
        )
        return currentTasks[0]!
      },
    })

    render(React.createElement(TeamCraftApp, { api, initialTeamId: 'team-1', locale: 'zh-CN' }))

    // 1. Before conversion: shows '@用户 · 待确认' badge, '转为待确认任务' button, and sidebar '@1'
    await waitFor(() => expect(screen.getByText('@用户 · 待确认')).toBeTruthy())
    const convertBtn = screen.getByRole('button', { name: '转为待确认任务' })
    expect(screen.getByText('@1')).toBeTruthy()

    // 2. Click '转为待确认任务': button is removed, pending mention badge cleared, replaced by '已转为待确认任务'
    fireEvent.click(convertBtn)
    await waitFor(() => expect(screen.queryByRole('button', { name: '转为待确认任务' })).toBeNull())
    expect(screen.queryByText('@用户 · 待确认')).toBeNull()
    expect(screen.getByText('已转为待确认任务')).toBeTruthy()
    // Top confirmation card appears with '验收通过' button
    const approveBtn = await screen.findByRole('button', { name: '验收通过' })

    // 3. Approve the confirmation task: message shows '已确认' and sidebar '@1' badge disappears
    fireEvent.click(approveBtn)
    await waitFor(() => expect(screen.getByText('已确认')).toBeTruthy())
    expect(screen.queryByText('@1')).toBeNull()
  })

  it('hides task threads and member-to-member DM threads from sidebar, and displays member tasks & execution runs inside member private DM', async () => {
    const base = buildFixtureSnapshot()
    const now = new Date().toISOString()
    const listRunEvents = vi.fn(async (): Promise<RunEvent[]> => [
      { seq: 1, runId: 'run-prod-1', teamId: 'team-1', memberId: 'member-prod', kind: 'tool.call', payload: { name: 'tc_post' }, at: now },
    ])
    const snap: TeamSnapshot = {
      ...base,
      members: [
        {
          ...base.members[0]!,
          id: 'member-prod',
          handle: 'product',
          displayName: '产品经理',
          runtime: 'dsh',
          dmThreadId: 'th-dm-prod',
        },
        {
          ...base.members[0]!,
          id: 'member-arch',
          handle: 'architect',
          displayName: '架构师',
          runtime: 'antigravity',
          dmThreadId: 'th-dm-arch',
        },
      ],
      threads: [
        base.threads[0]!,
        { id: 'th-dm-prod', teamId: 'team-1', kind: 'dm', title: 'product', participants: ['human', 'member-prod'], closed: false, createdAt: now, updatedAt: now },
        { id: 'th-dm-arch', teamId: 'team-1', kind: 'dm', title: 'architect', participants: ['human', 'member-arch'], closed: false, createdAt: now, updatedAt: now },
        // Legacy stray threads that must NOT clutter the sidebar
        { id: 'th-dm-p2p', teamId: 'team-1', kind: 'dm', title: 'DM: @product <-> @architect', participants: ['member-prod', 'member-arch'], closed: false, createdAt: now, updatedAt: now },
        { id: 'th-task-1', teamId: 'team-1', kind: 'task', title: '架构评审：AI 网关产品功能树', participants: [], taskId: 'task-1', closed: false, createdAt: now, updatedAt: now },
      ],
      messages: [
        {
          id: 'msg-main-posted',
          teamId: 'team-1',
          threadId: 'th-main',
          author: 'member-prod',
          body: '@architect 请评审 AI 网关产品功能树',
          mentions: ['architect'],
          createdAt: now,
        },
      ],
      tasks: [
        {
          id: 'task-1',
          teamId: 'team-1',
          title: '重建 AI 网关产品功能树',
          description: '补齐功能描述与优先级',
          acceptance: '104 行完整',
          status: 'in_progress',
          ownerMemberId: 'member-prod',
          workspaceMode: 'worktree',
          threadId: 'th-main',
          artifacts: ['docs/prd.md'],
          createdAt: now,
          updatedAt: now,
        },
      ],
      runs: [
        {
          id: 'run-prod-1',
          teamId: 'team-1',
          memberId: 'member-prod',
          trigger: 'delivery:del-1',
          triggerByHuman: true,
          status: 'completed',
          startedAt: now,
          endedAt: now,
          usage: { inputTokens: 400, outputTokens: 120 },
          finalOutput: '已完成 Excel 功能树分析并同步给架构师。',
          postedMessageIds: ['msg-main-posted'],
        },
      ],
    }

    const api = makeMockApi(snap, { listRunEvents })
    render(React.createElement(TeamCraftApp, { api, initialTeamId: 'team-1', locale: 'zh-CN' }))
    await waitFor(() =>
      expect(
        screen.getByText(
          (_c, el) => el !== null && el.getAttribute('data-tc-message-body') !== null && el.textContent === '@architect 请评审 AI 网关产品功能树',
        ),
      ).toBeTruthy(),
    )

    // Stray member-to-member DM and task thread must NOT appear in sidebar
    expect(screen.queryByText(/DM: @product <-> @architect/)).toBeNull()
    expect(screen.queryByText(/架构评审：AI 网关产品功能树/)).toBeNull()

    // Open product's private conversation -> sticky member dock starts collapsed; expanding reveals compact member tasks
    fireEvent.click(screen.getByRole('button', { name: /产品经理.*product/ }))
    const tasksPill = await screen.findByRole('button', { name: '1 项任务' })
    expect(screen.queryByText('重建 AI 网关产品功能树')).toBeNull()
    fireEvent.click(tasksPill)
    expect(await screen.findByText('重建 AI 网关产品功能树')).toBeTruthy()
    expect(screen.getByText('任务执行')).toBeTruthy()
    expect(screen.getByText('已完成 Excel 功能树分析并同步给架构师。')).toBeTruthy()
    expect(screen.getByText('已同步到项目主对话')).toBeTruthy()
    expect(screen.getByText('520 tokens')).toBeTruthy()

    // Expanding Execution Steps fetches and renders run events inline
    fireEvent.click(screen.getByRole('button', { name: '查看执行步骤' }))
    await waitFor(() => expect(listRunEvents).toHaveBeenCalledWith('run-prod-1'))
    expect(await screen.findByText(/tc_post/)).toBeTruthy()
  })

  it('highlights and bolds @member mentions with 7 round-robin colors distinct from @human without falsely highlighting email addresses', async () => {
    const base = buildFixtureSnapshot()
    const handles = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7', 'm8']
    const members = handles.map((h, i) => ({
      ...base.members[0]!,
      id: `member-${i + 1}`,
      handle: h,
      displayName: `Member ${i + 1}`,
      dmThreadId: `th-dm-${i + 1}`,
      createdAt: `2026-12-16T00:00:0${i}.000Z`,
    }))
    const threads = [
      base.threads[0]!,
      ...members.map(m => ({
        id: m.dmThreadId!,
        teamId: 'team-1',
        kind: 'dm' as const,
        title: m.handle,
        participants: ['human', m.id],
        closed: false,
        createdAt: m.createdAt,
        updatedAt: m.createdAt,
      })),
    ]
    const snap: TeamSnapshot = {
      ...base,
      members,
      threads,
      messages: [
        {
          id: 'msg-mentions',
          teamId: 'team-1',
          threadId: 'th-main',
          author: 'member-1',
          body: '@human @m1 @m2 @m3 @m4 @m5 @m6 @m7 @m8 请同步，邮箱 dev@m1.com 忽略。',
          mentions: ['human', ...handles],
          createdAt: '2026-12-16T00:01:00.000Z',
        },
      ],
    }

    const api = makeMockApi(snap)
    const { container } = render(React.createElement(TeamCraftApp, { api, initialTeamId: 'team-1', locale: 'zh-CN' }))

    await waitFor(() => expect(container.querySelector('[data-mention-handle="m8"]')).toBeTruthy())
    const highlighted = Array.from(container.querySelectorAll('strong[data-mention-handle]')).map(el => ({
      handle: el.getAttribute('data-mention-handle'),
      color: el.getAttribute('data-mention-color'),
    }))
    expect(highlighted).toEqual([
      { handle: 'human', color: 'human' },
      { handle: 'm1', color: '0' },
      { handle: 'm2', color: '1' },
      { handle: 'm3', color: '2' },
      { handle: 'm4', color: '3' },
      { handle: 'm5', color: '4' },
      { handle: 'm6', color: '5' },
      { handle: 'm7', color: '6' },
      { handle: 'm8', color: '0' },
    ])
    // Sidebar member rows share the exact same 7-color round-robin slot as Main Chat @mentions
    const sidebarMemberColors = Array.from(container.querySelectorAll('[data-member-color]')).map(el =>
      el.getAttribute('data-member-color'),
    )
    expect(sidebarMemberColors).toEqual(['0', '1', '2', '3', '4', '5', '6', '0'])
    // Email address domain '@m1' must NOT be falsely highlighted
    expect(screen.getByText(/dev@m1\.com/)).toBeTruthy()
  })

  it('applies all three permission decisions to the selected request and moves results into history', async () => {
    const base = buildFixtureSnapshot()
    const first = base.approvals[0]!
    let approvals: TeamSnapshot['approvals'] = [
      first,
      { ...first, id: 'apr-2', kind: 'fs_write', action: 'write_file', summary: 'Write changelog', detail: { path: 'CHANGELOG.md' } },
      { ...first, id: 'apr-3', action: 'read_file', summary: 'Read manifest' },
    ]
    const decideApproval = vi.fn(async (req: Parameters<TeamCraftClientApi['decideApproval']>[0]) => {
      approvals = approvals.map(a => a.id === req.approvalId ? { ...a, state: req.decision, decidedBy: 'human' } : a)
      return approvals.find(a => a.id === req.approvalId)!
    })
    const api = makeMockApi(base, { snapshot: async () => ({ ...base, approvals }), decideApproval })
    render(React.createElement(TeamCraftApp, { api, initialTeamId: 'team-1', locale: 'en' }))
    fireEvent.click(await screen.findByRole('button', { name: /^Approvals/ }))
    fireEvent.click(await screen.findByRole('button', { name: /Write changelog/ }))
    const detail = () => screen.getByRole('region', { name: 'Request details' })
    expect(detail().textContent).toContain('CHANGELOG.md')
    for (const [summary, button, approvalId, decision] of [
      ['Write changelog', 'Allow Once', 'apr-2', 'approved_once'],
      ['Read manifest', 'Allow Always (Role)', 'apr-3', 'approved_always'],
      ['Run pnpm test', 'Deny', 'apr-1', 'denied'],
    ] as const) {
      await waitFor(() => expect(detail().textContent).toContain(summary))
      fireEvent.click(within(detail()).getByRole('button', { name: button }))
      expect(decideApproval).toHaveBeenLastCalledWith({ teamId: 'team-1', approvalId, decision })
      expect(await within(await screen.findByRole('table')).findByText(decision)).toBeTruthy()
    }
    expect(await screen.findByText('No pending approvals.')).toBeTruthy()
    expect(decideApproval).toHaveBeenCalledTimes(3)
  })

  it('refreshes an expired approval without sending a late permission grant', async () => {
    const base = buildFixtureSnapshot()
    const expired = { ...base.approvals[0]!, expiresAt: new Date(Date.now() - 1000).toISOString() }
    const decideApproval = vi.fn()
    let timedOut = false
    const api = makeMockApi(base, {
      snapshot: async () => ({ ...base, approvals: [timedOut ? { ...expired, state: 'timed_out' } : expired] }),
      decideApproval,
    })
    render(React.createElement(TeamCraftApp, { api, initialTeamId: 'team-1', locale: 'en' }))
    fireEvent.click(await screen.findByRole('button', { name: /^Approvals/ }))
    const allow = await screen.findByRole('button', { name: 'Allow Once' })
    timedOut = true
    fireEvent.click(allow)
    expect(await screen.findByText('timed_out')).toBeTruthy()
    expect(decideApproval).not.toHaveBeenCalled()
  })

  it('allows pausing in-progress tasks on Task Board, then resuming or removing paused tasks with confirmation', async () => {
    const base = buildFixtureSnapshot()
    const now = new Date().toISOString()
    let tasks: TeamSnapshot['tasks'] = [
      {
        id: 'task-active-1',
        teamId: 'team-1',
        title: 'AI 网关架构评审',
        description: '评审 104 行功能树',
        acceptance: '完成评审',
        status: 'in_progress',
        ownerMemberId: 'member-1',
        workspaceMode: 'worktree',
        threadId: 'th-main',
        createdAt: now,
        updatedAt: now,
      },
    ]

    const updateTask = vi.fn(async (req: { teamId: string; taskId: string; status?: TeamSnapshot['tasks'][number]['status'] }) => {
      tasks = tasks.map(t => (t.id === req.taskId ? { ...t, status: req.status ?? t.status } : t))
      return tasks[0]!
    })
    const deleteTask = vi.fn(async (req: { teamId: string; taskId: string }) => {
      tasks = tasks.filter(t => t.id !== req.taskId)
    })

    const api = makeMockApi(base, {
      snapshot: async () => ({ ...base, tasks }),
      updateTask,
      deleteTask,
    })

    render(React.createElement(TeamCraftApp, { api, initialTeamId: 'team-1', locale: 'zh-CN' }))
    fireEvent.click(await screen.findByRole('button', { name: /任务看板/ }))
    await waitFor(() => expect(screen.getByText('AI 网关架构评审')).toBeTruthy())

    const openActions = () => fireEvent.click(screen.getByRole('button', { name: '更多操作' }))
    openActions()
    // 1. In-progress task exposes '暂停' button (and NOT '恢复' / '移除')
    expect(screen.queryByRole('button', { name: '恢复' })).toBeNull()
    expect(screen.queryByRole('button', { name: '移除' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '暂停' }))
    await waitFor(() =>
      expect(updateTask).toHaveBeenCalledWith({ teamId: 'team-1', taskId: 'task-active-1', status: 'paused' }),
    )

    // 2. Once paused, shows '已暂停' badge + '恢复' & '移除' buttons
    await waitFor(() => expect(screen.getByText('已暂停')).toBeTruthy())
    expect(screen.getByRole('button', { name: '恢复' })).toBeTruthy()
    openActions()
    expect(screen.getByRole('button', { name: '移除' })).toBeTruthy()
    fireEvent.keyDown(document, { key: 'Escape' })

    // 3. Resume returns task to in_progress
    fireEvent.click(screen.getByRole('button', { name: '恢复' }))
    await waitFor(() =>
      expect(updateTask).toHaveBeenCalledWith({ teamId: 'team-1', taskId: 'task-active-1', status: 'in_progress' }),
    )
    await waitFor(() => expect(screen.queryByText('已暂停')).toBeNull())
    openActions()
    expect(screen.getByRole('button', { name: '暂停' })).toBeTruthy()

    // 4. Pause again and Remove via confirmation dialog
    fireEvent.click(screen.getByRole('button', { name: '暂停' }))
    await screen.findByText('已暂停')
    openActions()
    fireEvent.click(screen.getByRole('button', { name: '移除' }))
    const removeDialog = await screen.findByRole('dialog', { name: '移除任务' })
    fireEvent.click(within(removeDialog).getByRole('button', { name: '确认移除' }))
    await waitFor(() => expect(deleteTask).toHaveBeenCalledWith({ teamId: 'team-1', taskId: 'task-active-1' }))
    await waitFor(() => expect(screen.queryByText('AI 网关架构评审')).toBeNull())
  })

  it('supports Code vs Office work mode in New Project form and filters collaboration templates accordingly', async () => {
    const emptyBase = buildFixtureSnapshot()
    const pickDirectory = vi.fn(async () => 'F:\\office-workspace')
    const initTeam = vi.fn(async (req: { workspaceId: string; name: string; workspacePath: string; workMode?: string; workflowTemplate?: string }) => ({
      id: 'team-office-new',
      workspaceId: req.workspaceId,
      name: req.name,
      workspacePath: req.workspacePath,
      createdAt: new Date().toISOString(),
    }))
    const api = makeMockApi(emptyBase, {
      listTeams: async () => [],
      listWorkflowTemplates: async () => [
        {
          id: 'freeform',
          name: 'Freeform Collaboration',
          description: '',
          builtin: true,
          content: '# Freeform',
          updatedAt: new Date().toISOString(),
        },
        {
          id: 'software-delivery',
          name: 'Software Delivery',
          description: '',
          builtin: true,
          content: '# Software',
          updatedAt: new Date().toISOString(),
        },
        {
          id: 'parallel-research',
          name: 'Parallel Research & Synthesis',
          description: '',
          builtin: true,
          content: '# Research',
          updatedAt: new Date().toISOString(),
        },
        {
          id: 'triad-contract',
          name: 'Triad Contract',
          description: '',
          builtin: true,
          content: '# Triad',
          updatedAt: new Date().toISOString(),
        },
        {
          id: 'tpl-global-custom',
          name: '全局自定义流',
          description: '跨模式可见',
          builtin: false,
          content: '# Custom',
          defaultHumanGateMode: 'milestones',
          defaultHumanGateDescription: '',
          updatedAt: new Date().toISOString(),
        },
      ],
      pickDirectory,
      initTeam,
    })

    render(React.createElement(TeamCraftApp, { api, locale: 'zh-CN' }))
    await waitFor(() => expect(screen.getByText('初始化工作区团队')).toBeTruthy())

    const workModeSelect = screen.getByLabelText('工作模式') as HTMLSelectElement
    const wfSelect = screen.getByLabelText('协作规范（初始化后可随时在「项目规范 → 协作规范」页修改）') as HTMLSelectElement

    // Work Mode field must appear above Collaboration Spec field in DOM order
    expect(workModeSelect.compareDocumentPosition(wfSelect) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(workModeSelect.value).toBe('code')

    // Code mode options: freeform, triad-contract + custom global (NO hidden software-delivery / parallel-research)
    const codeOptionValues = Array.from(wfSelect.options).map(o => o.value)
    expect(codeOptionValues).toEqual(['freeform', 'triad-contract', 'tpl-global-custom'])

    // Switch to Office mode -> keeps compatible options (NO hidden software-delivery / parallel-research)
    fireEvent.change(workModeSelect, { target: { value: 'office' } })
    expect(workModeSelect.value).toBe('office')
    expect(wfSelect.value).toBe('freeform')

    // Office mode options: freeform, triad-contract + custom global (NO software-delivery, NO hidden parallel-research)
    const officeOptionValues = Array.from(wfSelect.options).map(o => o.value)
    expect(officeOptionValues).toEqual(['freeform', 'triad-contract', 'tpl-global-custom'])

    // Pick directory and submit -> sends workMode: 'office' with freeform
    fireEvent.click(screen.getByRole('button', { name: '工作区路径' }))
    await waitFor(() => expect(pickDirectory).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.getByRole('button', { name: '工作区路径' }).textContent).toContain('F:\\office-workspace'))
    fireEvent.click(screen.getByRole('button', { name: '初始化团队' }))

    await waitFor(() =>
      expect(initTeam).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'office-workspace',
          workspacePath: 'F:\\office-workspace',
          workMode: 'office',
          workflowTemplate: 'freeform',
        }),
      ),
    )
  })

  it('shows pause reason tooltip, clears member queued tasks from sidebar menu, and resumes paused member from DM banner', async () => {
    const base = buildFixtureSnapshot()
    let memberState: TeamSnapshot['members'][number]['state'] = 'paused'
    let memberLastError: string | undefined = 'Daily token budget (250000) exceeded'
    let memberQueueCount = 1

    const clearMemberQueue = vi.fn(async () => {
      memberQueueCount = 0
      return { cleared: 1 }
    })
    const setMemberState = vi.fn(async (req: { teamId: string; memberId: string; state: 'idle' | 'paused' | 'archived' }) => {
      memberState = req.state
      if (req.state === 'idle') memberLastError = undefined
      return { ...base.members[0]!, state: memberState, lastError: memberLastError }
    })

    const api = makeMockApi(base, {
      snapshot: async () => ({
        ...base,
        members: [
          {
            ...base.members[0]!,
            state: memberState,
            lastError: memberLastError,
            pendingQueueCount: memberQueueCount,
          },
        ],
      }),
      clearMemberQueue,
      setMemberState,
    })

    render(React.createElement(TeamCraftApp, { api, initialTeamId: 'team-1', locale: 'zh-CN' }))
    await waitFor(() => expect(screen.getByText('已暂停')).toBeTruthy())

    // 1. Hover title on sidebar paused badge shows exact reason
    const pausedBadge = screen.getByText('已暂停')
    expect(pausedBadge.getAttribute('title')).toContain('Daily token budget (250000) exceeded')

    // 2. Sidebar member "..." menu offers '清空积压队列 (1)' with confirmation dialog
    fireEvent.click(screen.getByRole('button', { name: /成员对话操作 rev/ }))
    const clearQueueItem = await screen.findByRole('menuitem', { name: '清空积压队列 (1)' })
    fireEvent.click(clearQueueItem)
    const confirmDialog = await screen.findByRole('alertdialog', { name: '清空积压队列' })
    fireEvent.click(within(confirmDialog).getByRole('button', { name: '确认清空' }))
    await waitFor(() => expect(clearMemberQueue).toHaveBeenCalledWith({ teamId: 'team-1', memberId: 'member-1' }))

    // 3. Opening member DM shows status banner with reason and allows one-click Resume
    fireEvent.click(screen.getByRole('button', { name: /(?:Reviewer.*rev|^rev$)/ }))
    await waitFor(() => expect(screen.getByText(/Daily token budget \(250000\) exceeded/)).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: '恢复' }))
    await waitFor(() =>
      expect(setMemberState).toHaveBeenCalledWith({ teamId: 'team-1', memberId: 'member-1', state: 'idle' }),
    )
    await waitFor(() => expect(screen.queryByText(/Daily token budget/)).toBeNull())
  })

  it('hides Merge to Main on non-Git / legacy HEAD tasks and allows waking or marking done stuck in-progress agent tasks', async () => {
    const base = buildFixtureSnapshot()
    const updateTask = vi.fn(async req => ({
      ...base.tasks[0]!,
      id: req.taskId,
      teamId: req.teamId,
      title: 'Architecture Review',
      description: 'Stuck in progress',
      acceptance: 'Complete review',
      status: req.status ?? 'in_progress',
      ownerMemberId: 'member-1',
      workspaceMode: 'shared' as const,
      threadId: 'th-main',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }))

    const nonGitSnap: TeamSnapshot = {
      ...base,
      workspaceIsGitRepo: false,
      members: [
        {
          ...base.members[0]!,
          state: 'idle',
          activeRunId: undefined,
          pendingQueueCount: 0,
        },
      ],
      tasks: [
        {
          id: 'task-stuck-1',
          teamId: 'team-1',
          title: 'Architecture Review',
          description: 'Review feature tree',
          acceptance: 'Complete review',
          status: 'in_progress',
          ownerMemberId: 'member-1',
          workspaceMode: 'shared',
          threadId: 'th-main',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        {
          id: 'task-legacy-head',
          teamId: 'team-1',
          title: 'Legacy Non-Git Completed Task',
          description: 'Contains historical HEAD branch without commitSha',
          acceptance: 'Done',
          status: 'done',
          ownerMemberId: 'member-1',
          reviewerMemberId: 'human',
          branch: 'HEAD',
          sourceBranch: 'HEAD',
          workspaceMode: 'shared',
          threadId: 'th-main',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ],
    }

    const api = makeMockApi(nonGitSnap, { updateTask })
    render(React.createElement(TeamCraftApp, { api, initialTeamId: 'team-1', locale: 'zh-CN' }))

    await waitFor(() => expect(screen.getByRole('button', { name: /任务看板/ })).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: /任务看板/ }))
    await waitFor(() => expect(screen.getByText('Architecture Review')).toBeTruthy())

    // Non-Git / legacy HEAD task must NOT render '合并到主分支' or '分支：HEAD'
    expect(screen.queryByRole('button', { name: '合并到主分支' })).toBeNull()
    expect(screen.queryByText(/分支：HEAD/)).toBeNull()

    // Stuck in-progress task with idle agent owner shows both '重新唤醒' and '标记完成'
    fireEvent.click(screen.getByRole('button', { name: '重新唤醒' }))
    await waitFor(() =>
      expect(updateTask).toHaveBeenCalledWith({
        teamId: 'team-1',
        taskId: 'task-stuck-1',
        wakeOwner: true,
      }),
    )

    fireEvent.click(screen.getByRole('button', { name: '更多操作' }))
    fireEvent.click(screen.getByRole('button', { name: '标记完成' }))
    await waitFor(() =>
      expect(updateTask).toHaveBeenCalledWith({
        teamId: 'team-1',
        taskId: 'task-stuck-1',
        status: 'done',
      }),
    )
  })

  it('supports inspecting pending delivery buckets from sidebar, collapsible sticky DM dock, MembersPage, and unified Task Detail modal', async () => {
    const base = buildFixtureSnapshot()
    const updateTask = vi.fn(async req => ({
      ...base.tasks[0]!,
      id: req.taskId,
      teamId: req.teamId,
      title: 'Long Architecture Task',
      description: 'Full detailed architecture description line 1\nLine 2 with extra details',
      acceptance: 'All 9 items reviewed',
      status: req.status ?? 'in_progress',
      ownerMemberId: 'member-1',
      workspaceMode: 'shared' as const,
      threadId: 'th-main',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }))

    const richSnap: TeamSnapshot = {
      ...base,
      workspaceIsGitRepo: false,
      members: [
        {
          ...base.members[0]!,
          state: 'idle',
          waitingDirLockBy: '@product',
          pendingQueueCount: 1,
          pendingBuckets: [
            {
              queueId: 'q-01',
              priority: 0,
              priorityLabel: 'P0',
              deliveryIds: ['del-1'],
              threadId: 'th-main',
              taskId: 'task-detail-1',
              fromHandles: ['human'],
              messageCount: 2,
              preview: 'Please finalize the gateway spec',
              createdAt: '2026-12-21T07:00:00.000Z',
            },
          ],
        },
      ],
      tasks: [
        {
          id: 'task-detail-1',
          teamId: 'team-1',
          title: 'Long Architecture Task',
          description: 'Full detailed architecture description line 1\nLine 2 with extra details',
          acceptance: 'All 9 items reviewed',
          artifacts: ['docs/research/spec.md', 'docs/research/tree.xlsx'],
          status: 'in_progress',
          ownerMemberId: 'member-1',
          workspaceMode: 'shared',
          threadId: 'th-main',
          createdAt: '2026-12-21T06:00:00.000Z',
          updatedAt: '2026-12-21T06:30:00.000Z',
        },
      ],
    }

    const api = makeMockApi(richSnap, { updateTask })
    render(React.createElement(TeamCraftApp, { api, initialTeamId: 'team-1', locale: 'zh-CN' }))

    // 1. Clicking sidebar queue count badge opens Pending Delivery Buckets modal
    const queueBtn = await screen.findByRole('button', { name: '排队中：1 个待执行任务桶' })
    fireEvent.click(queueBtn)
    const queueDialog = await screen.findByRole('dialog', { name: '待执行任务桶：@rev' })
    expect(within(queueDialog).getByText('P0')).toBeTruthy()
    expect(within(queueDialog).getByText('Please finalize the gateway spec')).toBeTruthy()
    expect(within(queueDialog).getByText(/排队等待目录锁（@product）/)).toBeTruthy()
    fireEvent.click(within(queueDialog).getAllByRole('button', { name: '关闭' })[0]!)
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '待执行任务桶：@rev' })).toBeNull())

    // 1b. MembersPage also displays pending delivery buckets in the member detail pane
    fireEvent.click(screen.getByRole('button', { name: '更多' }))
    fireEvent.click(screen.getByRole('button', { name: /角色与成员/ }))
    fireEvent.click(await screen.findByRole('button', { name: /^成员 \(/ }))
    fireEvent.click(await screen.findByRole('button', { name: '查看队列 (1)' }))
    expect(await screen.findByText('待执行任务桶（1）')).toBeTruthy()
    expect(screen.getByText('Please finalize the gateway spec')).toBeTruthy()

    // 2. Member DM top sticky dock starts collapsed; expanding shows queue buckets and switches to compact member tasks
    fireEvent.click(screen.getByRole('button', { name: /(?:Reviewer.*rev|^rev$)/ }))
    await waitFor(() => expect(screen.getByRole('button', { name: '待执行 1 桶' })).toBeTruthy())
    expect(screen.queryByText('Please finalize the gateway spec')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '待执行 1 桶' }))
    expect(await screen.findByText('Please finalize the gateway spec')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '成员任务 (1)' }))
    expect(await screen.findByText('Long Architecture Task')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /^收起/ }))
    await waitFor(() => expect(screen.queryByText('Long Architecture Task')).toBeNull())

    // 3. Task Board card is collapsed with artifact count badge and opens unified Task Detail & Actions modal
    fireEvent.click(screen.getByRole('button', { name: /任务看板/ }))
    await waitFor(() => expect(screen.getByText('Long Architecture Task')).toBeTruthy())
    expect(screen.getByText('2 个产物')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '查看详情' }))

    const detailDialog = await screen.findByRole('dialog', { name: /任务详情: Long Architecture Task/ })
    expect(within(detailDialog).getByText('All 9 items reviewed')).toBeTruthy()
    expect(within(detailDialog).getByText('docs/research/spec.md')).toBeTruthy()
    expect(within(detailDialog).getByText('docs/research/tree.xlsx')).toBeTruthy()
    fireEvent.click(within(detailDialog).getByRole('button', { name: '标记完成' }))
    await waitFor(() =>
      expect(updateTask).toHaveBeenCalledWith({
        teamId: 'team-1',
        taskId: 'task-detail-1',
        status: 'done',
      }),
    )
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /任务详情: Long Architecture Task/ })).toBeNull())

    // 4. SettingsPage uses 60/40 settingsGrid, displays per-runtime supported models, and exposes Shared Directory Concurrency Mode selector
    fireEvent.click(screen.getByRole('button', { name: /设置与健康/ }))
    const sharedDirSelect = (await screen.findByLabelText('共享目录并发策略')) as HTMLSelectElement
    expect(sharedDirSelect.value).toBe('parallel')
    fireEvent.change(sharedDirSelect, { target: { value: 'serialized' } })
    expect(sharedDirSelect.value).toBe('serialized')
    expect(document.querySelector('[data-tc-settings-grid]')).toBeTruthy()
    expect(document.querySelector('[data-tc-runtime-health="dsh"]')).toBeTruthy()
    expect(document.querySelector('[data-tc-runtime-health="codex"]')).toBeTruthy()
    expect(document.querySelector('[data-tc-runtime-health="antigravity"]')).toBeTruthy()
    expect(await screen.findByText('DeepSeek Chat')).toBeTruthy()
    expect(screen.getByText('DeepSeek Reasoner')).toBeTruthy()
    expect(screen.getByText('GPT-6-Luna')).toBeTruthy()
    expect(screen.getByText('Gemini 4 Neon (High)')).toBeTruthy()
  })

  it('deduplicates tc_handoff & system @human messages in StreamPage and shows empty custom HumanGate fallback hint in WorkflowPage', async () => {
    const base = buildFixtureSnapshot()
    const now = new Date().toISOString()
    const snap: TeamSnapshot = {
      ...base,
      settings: {
        ...base.settings,
        humanGateMode: 'custom',
        humanGateDescription: '',
      },
      tasks: [
        {
          id: 'task-human-confirm-1',
          teamId: 'team-1',
          threadId: 'th-main',
          title: 'PRD Sign-off',
          description: 'Please confirm PRD v1',
          acceptance: 'Human confirmation required',
          kind: 'work',
          status: 'review',
          ownerMemberId: 'member-1',
          reviewerMemberId: 'human',
          workspaceMode: 'worktree',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'task-human-legacy-2',
          teamId: 'team-1',
          threadId: 'th-main',
          title: 'Legacy Confirm',
          description: 'Different description text',
          acceptance: 'Human confirmation required',
          kind: 'work',
          status: 'done',
          ownerMemberId: 'member-1',
          reviewerMemberId: 'human',
          workspaceMode: 'worktree',
          createdAt: now,
          updatedAt: now,
        },
      ],
      messages: [
        {
          id: 'msg-handoff-linked',
          teamId: 'team-1',
          threadId: 'th-main',
          author: 'member-1',
          body: 'Handoff to @human on task `task-human-confirm-1`:\n\nPlease confirm PRD v1',
          mentions: ['human'],
          taskId: 'task-human-confirm-1',
          createdAt: now,
        },
        {
          id: 'msg-handoff-legacy',
          teamId: 'team-1',
          threadId: 'th-main',
          author: 'member-1',
          body: 'Handoff to @human on task `task-human-legacy-2`:\n\nLegacy summary body',
          mentions: ['human'],
          createdAt: now,
        },
        {
          id: 'msg-system-guardrail',
          teamId: 'team-1',
          threadId: 'th-main',
          author: 'system',
          body: '@human Auto-handoff guardrail reached (8/8).',
          mentions: ['human'],
          createdAt: now,
        },
        {
          id: 'msg-plain-human-ask',
          teamId: 'team-1',
          threadId: 'th-main',
          author: 'member-1',
          body: '@human Could you confirm budget cap before we proceed?',
          mentions: ['human'],
          createdAt: now,
        },
      ],
    }

    const api = makeMockApi(snap)
    render(React.createElement(TeamCraftApp, { api, initialTeamId: 'team-1', locale: 'zh-CN' }))

    // Only the plain unlinked @human message gets the "转为待确认任务" button (not the tc_handoff or system alert messages)
    await waitFor(() => expect(screen.getByText(/Could you confirm budget cap/)).toBeTruthy())
    const convertButtons = screen.getAllByRole('button', { name: '转为待确认任务' })
    expect(convertButtons).toHaveLength(1)
    expect(screen.getByText('已转为待确认任务')).toBeTruthy()
    expect(screen.getByText('已确认')).toBeTruthy()

    // WorkflowPage shows empty-custom fallback warning hint when custom description is blank
    fireEvent.click(screen.getByRole('button', { name: '更多' }))
    fireEvent.click(screen.getByRole('button', { name: '项目规范' }))
    fireEvent.click(await screen.findByRole('button', { name: '协作规范' }))
    expect(
      await screen.findByText(/当前未填写自定义确认规则，运行时将自动回退为「端到端自动推进」/),
    ).toBeTruthy()

    // RolesPage exposes Codex Sandbox selector (including danger-full-access for Windows Error 1385) synced with role.yaml
    fireEvent.click(screen.getByRole('button', { name: /角色与成员/ }))
    fireEvent.click(await screen.findByRole('button', { name: /新建角色/ }))
    expect(screen.getByLabelText('角色名称')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '策略与权限' }))
    const codexSandboxSelect = (await screen.findByLabelText('Codex 沙箱模式')) as HTMLSelectElement
    fireEvent.change(codexSandboxSelect, { target: { value: 'danger-full-access' } })
    expect(codexSandboxSelect.value).toBe('danger-full-access')
    expect(screen.queryByLabelText('role.yaml')).toBeNull()
  })

  it('supports selecting reasoning effort across DSH, Codex, and flattened Antigravity ACP models in both Add Member modals', async () => {
    const base = buildFixtureSnapshot()
    const addMember = vi.fn(async (req: Parameters<TeamCraftClientApi['addMember']>[0]) => ({
      ...base.members[0]!,
      id: `member-${req.handle}`,
      handle: req.handle,
      displayName: req.displayName ?? req.handle,
      runtime: req.runtime ?? 'dsh',
      modelOverride: req.modelOverride,
      reasoningEffort: req.reasoningEffort,
    }))
    const listRuntimeModels = vi.fn(async (): Promise<Readonly<Record<RuntimeKind, RuntimeModelsEntry>>> => ({
      dsh: {
        runtime: 'dsh' as const,
        models: [
          {
            id: 'deepseek/deepseek-reasoner',
            label: 'DeepSeek Reasoner',
            isDefault: true,
            defaultReasoningEffort: 'medium',
            supportedReasoningEfforts: [{ id: 'low' }, { id: 'medium' }, { id: 'high' }],
          },
        ],
        fetchedAt: new Date().toISOString(),
      },
      codex: {
        runtime: 'codex' as const,
        models: [
          {
            id: 'gpt-6-luna',
            label: 'GPT-6-Luna',
            isDefault: true,
            defaultReasoningEffort: 'medium',
            supportedReasoningEfforts: [{ id: 'minimal' }, { id: 'low' }, { id: 'medium' }, { id: 'high' }, { id: 'xhigh' }],
          },
        ],
        fetchedAt: new Date().toISOString(),
      },
      antigravity: {
        runtime: 'antigravity' as const,
        models: [
          {
            id: 'gemini-4-neon',
            label: 'Gemini Neon',
            isDefault: true,
            defaultReasoningEffort: 'high',
            supportedReasoningEfforts: [{ id: 'low' }, { id: 'medium' }, { id: 'high' }, { id: 'xhigh' }],
            reasoningVariantIds: {
              low: 'gemini-4-neon-low',
              medium: 'gemini-4-neon-medium',
              high: 'gemini-4-neon-high',
              xhigh: 'gemini-4-neon-xhigh',
            },
          },
          {
            id: 'claude-opus-5-5',
            label: 'Claude Opus 5.5',
            defaultReasoningEffort: 'medium',
            supportedReasoningEfforts: [{ id: 'low' }, { id: 'medium' }, { id: 'high' }],
            reasoningVariantIds: {
              low: 'claude-opus-5-5-low',
              medium: 'claude-opus-5-5-medium',
              high: 'claude-opus-5-5-high',
            },
          },
        ],
        fetchedAt: new Date().toISOString(),
      },
      claude: {
        runtime: 'claude' as const,
        models: [
          {
            id: 'fable',
            label: 'Fable',
            isDefault: true,
            defaultReasoningEffort: 'high',
            supportedReasoningEfforts: [{ id: 'low' }, { id: 'medium' }, { id: 'high' }, { id: 'xhigh' }, { id: 'max' }],
          },
        ],
        fetchedAt: new Date().toISOString(),
      },
      qoder: {
        runtime: 'qoder' as const,
        models: [
          {
            id: 'auto',
            label: 'Auto',
            isDefault: true,
            defaultReasoningEffort: 'high',
            supportedReasoningEfforts: [{ id: 'low' }, { id: 'medium' }, { id: 'high' }, { id: 'xhigh' }, { id: 'max' }],
          },
        ],
        fetchedAt: new Date().toISOString(),
      },
    }))

    const api = makeMockApi(base, { addMember, listRuntimeModels })
    render(React.createElement(TeamCraftApp, { api, initialTeamId: 'team-1', locale: 'zh-CN' }))
    await waitFor(() => expect(screen.getByText((_c, el) => el !== null && el.getAttribute('data-tc-message-body') !== null && el.textContent === 'Hello @rev')).toBeTruthy())

    // 1. Sidebar CreateMemberModal: switch to Antigravity -> pick Gemini Neon + xhigh, then switch to Claude Opus 5.5 (which lacks xhigh -> resets), then pick high
    fireEvent.click(screen.getByRole('button', { name: '新建成员 (Core Repo Team)' }))
    const sidebarModal = await screen.findByRole('dialog', { name: '添加团队成员' })
    fireEvent.change(within(sidebarModal).getByLabelText('Harness / 运行时'), { target: { value: 'antigravity' } })

    const effortSelect = within(sidebarModal).getByLabelText('推理强度（可选）') as HTMLSelectElement
    await waitFor(() => expect(Array.from(effortSelect.options).map(o => o.value)).toEqual(['', 'low', 'medium', 'high', 'xhigh']))
    fireEvent.change(effortSelect, { target: { value: 'xhigh' } })
    expect(effortSelect.value).toBe('xhigh')

    // Switch model to Claude Opus 5.5 (supports low/medium/high only) -> xhigh auto-resets to ''
    fireEvent.click(within(sidebarModal).getByRole('combobox', { name: '模型覆盖（可选）' }))
    const agyListbox = screen.getByRole('listbox', { name: '模型覆盖（可选）' })
    fireEvent.click(within(agyListbox).getByRole('option', { name: /Claude Opus 5\.5/ }))
    await waitFor(() => expect(Array.from(effortSelect.options).map(o => o.value)).toEqual(['', 'low', 'medium', 'high']))
    expect(effortSelect.value).toBe('')

    fireEvent.change(effortSelect, { target: { value: 'high' } })
    fireEvent.change(within(sidebarModal).getByLabelText('成员代号（不可重复，同时作为对话名称）'), { target: { value: 'agy-opus' } })
    fireEvent.click(within(sidebarModal).getByRole('button', { name: '创建成员' }))
    await waitFor(() =>
      expect(addMember).toHaveBeenCalledWith(
        expect.objectContaining({
          handle: 'agy-opus',
          runtime: 'antigravity',
          modelOverride: 'claude-opus-5-5',
          reasoningEffort: 'high',
        }),
      ),
    )

    // 2. MembersPage Add Member modal: works for DSH and Codex runtimes too
    fireEvent.click(screen.getByRole('button', { name: '更多' }))
    fireEvent.click(screen.getByRole('button', { name: '角色与成员' }))
    fireEvent.click(await screen.findByRole('button', { name: /成员 \(1\)/ }))
    fireEvent.click(screen.getByRole('button', { name: /\+ 添加成员/ }))
    const membersModal = await screen.findByRole('dialog', { name: '添加团队成员' })
    const membersEffort = within(membersModal).getByLabelText('推理强度（可选）') as HTMLSelectElement
    await waitFor(() => expect(Array.from(membersEffort.options).map(o => o.value)).toEqual(['', 'low', 'medium', 'high']))
    fireEvent.change(membersEffort, { target: { value: 'high' } })
    fireEvent.change(within(membersModal).getByLabelText('成员代号'), { target: { value: 'dsh-deep' } })
    fireEvent.click(within(membersModal).getByRole('button', { name: '添加成员' }))
    await waitFor(() =>
      expect(addMember).toHaveBeenCalledWith(
        expect.objectContaining({
          handle: 'dsh-deep',
          runtime: 'dsh',
          reasoningEffort: 'high',
        }),
      ),
    )
  })

  it('supports per-project collapse/expand, owner/reviewer drill-down filters, date range filter, and hides filters when collapsed on TasksPage', async () => {
    const base = buildFixtureSnapshot()
    const snap: TeamSnapshot = {
      ...base,
      members: [
        base.members[0]!,
        {
          ...base.members[0]!,
          id: 'member-2',
          handle: 'coder',
          displayName: '开发工程师',
          dmThreadId: 'th-dm-2',
        },
      ],
      tasks: [
        {
          id: 'task-filter-1',
          teamId: 'team-1',
          threadId: 'th-main',
          title: 'Alpha Auth Task',
          description: 'Build auth flow',
          acceptance: 'Tests pass',
          kind: 'work',
          status: 'open',
          ownerMemberId: 'member-1',
          reviewerMemberId: 'member-2',
          workspaceMode: 'worktree',
          createdAt: '2026-12-20T08:00:00.000Z',
          updatedAt: '2026-12-20T08:00:00.000Z',
        },
        {
          id: 'task-filter-2',
          teamId: 'team-1',
          threadId: 'th-main',
          title: 'Beta Docs Task',
          description: 'Write docs',
          acceptance: 'Docs reviewed',
          kind: 'work',
          status: 'review',
          ownerMemberId: 'member-2',
          reviewerMemberId: 'human',
          workspaceMode: 'worktree',
          createdAt: '2026-12-23T08:00:00.000Z',
          updatedAt: '2026-12-23T08:00:00.000Z',
        },
      ],
    }
    const api = makeMockApi(snap)
    render(React.createElement(TeamCraftApp, { api, initialTeamId: 'team-1', locale: 'zh-CN' }))
    await waitFor(() => expect(screen.getByText((_c, el) => el !== null && el.getAttribute('data-tc-message-body') !== null && el.textContent === 'Hello @rev')).toBeTruthy())

    fireEvent.click(screen.getByRole('button', { name: /任务看板/ }))
    const projectSection = await waitFor(() => {
      const el = document.querySelector('[data-tc-tasks-project="team-1"]') as HTMLElement | null
      expect(el).toBeTruthy()
      return el!
    })
    // Expanded by default: 4 kanban columns + filter buttons visible
    expect(projectSection.querySelectorAll('[data-tc-kanban-col]').length).toBe(4)
    expect(within(projectSection).getByText('Alpha Auth Task')).toBeTruthy()
    expect(within(projectSection).getByText('Beta Docs Task')).toBeTruthy()
    expect(within(projectSection).getByRole('button', { name: '筛选条件' })).toBeTruthy()
    expect(within(projectSection).getByRole('button', { name: '日期' })).toBeTruthy()

    // 1. Open '筛选条件' -> drill into '负责人' -> search 'coder' -> select @coder
    fireEvent.click(within(projectSection).getByRole('button', { name: '筛选条件' }))
    const filterDialog = screen.getByRole('dialog', { name: 'Core Repo Team 筛选条件' })
    fireEvent.click(within(filterDialog).getByRole('button', { name: /负责人/ }))
    const searchInput = within(filterDialog).getByLabelText('筛选或输入成员名...')
    fireEvent.change(searchInput, { target: { value: 'coder' } })
    fireEvent.click(within(filterDialog).getByRole('option', { name: /@coder/ }))
    expect(within(projectSection).queryByText('Alpha Auth Task')).toBeNull()
    expect(within(projectSection).getByText('Beta Docs Task')).toBeTruthy()

    // Clear criteria filter
    fireEvent.click(within(filterDialog).getByRole('button', { name: '清除筛选' }))
    expect(within(projectSection).getByText('Alpha Auth Task')).toBeTruthy()
    expect(within(projectSection).getByText('Beta Docs Task')).toBeTruthy()

    // Also test '评审人' filter -> select @coder (matches Alpha Auth Task only)
    fireEvent.click(within(filterDialog).getByRole('button', { name: /评审人/ }))
    fireEvent.click(within(filterDialog).getByRole('option', { name: /@coder/ }))
    expect(within(projectSection).getByText('Alpha Auth Task')).toBeTruthy()
    expect(within(projectSection).queryByText('Beta Docs Task')).toBeNull()
    fireEvent.click(within(filterDialog).getByRole('button', { name: '清除筛选' }))

    // 2. Open '日期' popover -> choose custom range 2026-12-22 ~ 2026-12-23 -> matches Beta Docs Task only
    fireEvent.click(within(projectSection).getByRole('button', { name: '日期' }))
    const dateDialog = screen.getByRole('dialog', { name: 'Core Repo Team 日期' })
    fireEvent.change(within(dateDialog).getByLabelText('Core Repo Team 开始日期'), { target: { value: '2026-12-22' } })
    fireEvent.change(within(dateDialog).getByLabelText('Core Repo Team 结束日期'), { target: { value: '2026-12-23' } })
    expect(within(projectSection).queryByText('Alpha Auth Task')).toBeNull()
    expect(within(projectSection).getByText('Beta Docs Task')).toBeTruthy()
    fireEvent.click(within(dateDialog).getByRole('button', { name: '完成' }))

    // 3. Collapse project section -> kanban & filter buttons hidden, summary badges & expand button visible
    fireEvent.click(within(projectSection).getByRole('button', { name: '收起' }))
    expect(projectSection.querySelectorAll('[data-tc-kanban-col]').length).toBe(0)
    expect(projectSection.querySelector('[data-tc-project-filters="team-1"]')).toBeNull()
    expect(within(projectSection).getByRole('button', { name: '展开' })).toBeTruthy()
    expect(within(projectSection).getByText('待验收 1')).toBeTruthy()

    // Expand again -> columns & filter buttons restored
    fireEvent.click(within(projectSection).getByRole('button', { name: '展开' }))
    expect(projectSection.querySelectorAll('[data-tc-kanban-col]').length).toBe(4)
    expect(projectSection.querySelector('[data-tc-project-filters="team-1"]')).toBeTruthy()

    // 4. ApprovalsPage also supports per-project collapse/expand and separate scrollable pending/history modules
    fireEvent.click(screen.getByRole('button', { name: /审批队列/ }))
    const approvalSection = await waitFor(() => {
      const el = document.querySelector('[data-tc-approvals-project="team-1"]') as HTMLElement | null
      expect(el).toBeTruthy()
      return el!
    })
    expect(approvalSection.querySelectorAll('[data-tc-approval-module]').length).toBe(2)
    fireEvent.click(within(approvalSection).getByRole('button', { name: '收起' }))
    expect(approvalSection.querySelectorAll('[data-tc-approval-module]').length).toBe(0)
    expect(within(approvalSection).getByRole('button', { name: '展开' })).toBeTruthy()
    expect(within(approvalSection).getByText('待审批（1）')).toBeTruthy()
    fireEvent.click(within(approvalSection).getByRole('button', { name: '展开' }))
    expect(approvalSection.querySelectorAll('[data-tc-approval-module]').length).toBe(2)
  })

  it('offers 8 illustrated cartoon avatars in Add Member modals, renders two-line sidebar member rows with handle fallback, and shows unified avatar + runtime badge in sidebar and StreamPage', async () => {
    const base = buildFixtureSnapshot()
    const now = new Date().toISOString()
    const snap: TeamSnapshot = {
      ...base,
      members: [
        {
          ...base.members[0]!,
          id: 'member-named',
          handle: 'product',
          displayName: '产品经理',
          runtime: 'dsh',
          avatar: 'bunny',
          dmThreadId: 'th-dm-named',
        },
        {
          ...base.members[0]!,
          id: 'member-handle-only',
          handle: 'coder',
          displayName: 'coder',
          runtime: 'codex',
          avatar: 'fox',
          dmThreadId: 'th-dm-handle',
        },
      ],
      threads: [
        base.threads[0]!,
        { id: 'th-dm-named', teamId: 'team-1', kind: 'dm', title: 'product', participants: ['human', 'member-named'], closed: false, createdAt: now, updatedAt: now },
        { id: 'th-dm-handle', teamId: 'team-1', kind: 'dm', title: 'coder', participants: ['human', 'member-handle-only'], closed: false, createdAt: now, updatedAt: now },
      ],
      messages: [
        {
          id: 'msg-h1',
          teamId: 'team-1',
          threadId: 'th-main',
          author: 'human',
          body: 'Hello team!',
          mentions: [],
          createdAt: now,
        },
        {
          id: 'msg-m1',
          teamId: 'team-1',
          threadId: 'th-main',
          author: 'member-named',
          body: 'On it @coder',
          mentions: ['coder'],
          createdAt: now,
        },
      ],
    }
    const addMember = vi.fn(async (req: Parameters<TeamCraftClientApi['addMember']>[0]) => ({
      ...base.members[0]!,
      id: `member-${req.handle}`,
      handle: req.handle,
      displayName: req.displayName ?? req.handle,
      runtime: req.runtime ?? 'dsh',
      avatar: req.avatar,
    }))
    const api = makeMockApi(snap, { addMember })
    render(React.createElement(TeamCraftApp, { api, initialTeamId: 'team-1', locale: 'zh-CN' }))
    await waitFor(() => expect(screen.getByText('Hello team!')).toBeTruthy())

    // 1. Sidebar renders two-line named row (产品经理 + product) and handle-only row (coder without duplicate line),
    //    each with illustrated avatar + bottom-right runtime corner badge
    const namedBtn = screen.getByRole('button', { name: /产品经理/ })
    expect(namedBtn.querySelector('[data-member-avatar="bunny"]')).toBeTruthy()
    expect(namedBtn.querySelector('[data-harness-icon="dsh"]')).toBeTruthy()
    expect(within(namedBtn).getByText('产品经理')).toBeTruthy()
    expect(within(namedBtn.parentElement!).getByText('product')).toBeTruthy()

    const handleOnlyBtn = screen.getByRole('button', { name: /^coder$/ })
    expect(handleOnlyBtn.parentElement!.textContent).toBe('coder')
    expect(handleOnlyBtn.querySelector('[data-member-avatar="fox"]')).toBeTruthy()
    expect(handleOnlyBtn.querySelector('[data-harness-icon="codex"]')).toBeTruthy()

    // 2. Main Chat renders human avatar on the right side and member avatar on the left side
    const humanAvatar = document.querySelector('[data-member-avatar="human"]') as HTMLElement | null
    expect(humanAvatar).toBeTruthy()
    expect(humanAvatar?.closest('[data-message-side]')?.getAttribute('data-message-side')).toBe('right')
    const memberAvatars = Array.from(document.querySelectorAll('[data-member-avatar="bunny"]'))
    expect(memberAvatars.length).toBeGreaterThanOrEqual(2)
    expect(memberAvatars.some(el => el.closest('[data-message-side]')?.getAttribute('data-message-side') === 'left')).toBe(true)

    // 3. CreateMemberModal exposes all 8 illustrated avatar choices and submits chosen avatar
    fireEvent.click(screen.getByRole('button', { name: '新建成员 (Core Repo Team)' }))
    const modal = await screen.findByRole('dialog', { name: '添加团队成员' })
    const avatarGroup = within(modal).getByRole('radiogroup', { name: '成员头像' })
    const avatarOptions = within(avatarGroup).getAllByRole('radio')
    expect(avatarOptions.length).toBe(8)

    fireEvent.click(within(avatarGroup).getByRole('radio', { name: '围巾水獭' }))
    fireEvent.change(within(modal).getByLabelText('成员代号（不可重复，同时作为对话名称）'), { target: { value: 'qa-otter' } })
    fireEvent.click(within(modal).getByRole('button', { name: '创建成员' }))
    await waitFor(() =>
      expect(addMember).toHaveBeenCalledWith(
        expect.objectContaining({
          handle: 'qa-otter',
          avatar: 'otter',
        }),
      ),
    )

    // 4. SettingsPage shows Claude Code CLI (2.1.356) runtime health + supported models,
    //    and CreateMemberModal supports selecting Claude Code CLI + model + effort ('max')
    fireEvent.click(screen.getByRole('button', { name: '更多' }))
    fireEvent.click(screen.getByRole('button', { name: '设置与健康' }))
    const claudeHealthCard = await waitFor(() => {
      const el = document.querySelector('[data-tc-runtime-health="claude"]') as HTMLElement | null
      expect(el).toBeTruthy()
      return el!
    })
    expect(within(claudeHealthCard).getByText('Claude Code CLI')).toBeTruthy()
    expect(within(claudeHealthCard).getByText('2.1.356')).toBeTruthy()
    expect(within(claudeHealthCard).getByText('Fable')).toBeTruthy()

    const qoderHealthCard = document.querySelector('[data-tc-runtime-health="qoder"]') as HTMLElement | null
    expect(qoderHealthCard).toBeTruthy()
    expect(within(qoderHealthCard!).getByText('Qoder CN CLI')).toBeTruthy()
    expect(within(qoderHealthCard!).getByText('1.1.108')).toBeTruthy()
    expect(within(qoderHealthCard!).getByText('Qwen3.8-Max')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '新建成员 (Core Repo Team)' }))
    const claudeModal = await screen.findByRole('dialog', { name: '添加团队成员' })
    fireEvent.change(within(claudeModal).getByLabelText('Harness / 运行时'), { target: { value: 'claude' } })
    const claudeEffort = within(claudeModal).getByLabelText('推理强度（可选）') as HTMLSelectElement
    await waitFor(() => expect(Array.from(claudeEffort.options).map(o => o.value)).toEqual(['', 'low', 'medium', 'high', 'xhigh', 'max']))
    fireEvent.change(claudeEffort, { target: { value: 'max' } })
    fireEvent.change(within(claudeModal).getByLabelText('成员代号（不可重复，同时作为对话名称）'), { target: { value: 'claude-dev' } })
    fireEvent.click(within(claudeModal).getByRole('button', { name: '创建成员' }))
    await waitFor(() =>
      expect(addMember).toHaveBeenCalledWith(
        expect.objectContaining({
          handle: 'claude-dev',
          runtime: 'claude',
          reasoningEffort: 'max',
        }),
      ),
    )
  })

  it('shows Edit member button only when paused in Members tab and Sidebar menu, locks 4 identity fields, and submits updates', async () => {
    const base = buildFixtureSnapshot()
    const now = new Date().toISOString()
    let members: TeamSnapshot['members'] = [
      {
        ...base.members[0]!,
        id: 'member-1',
        handle: 'coder',
        displayName: 'Coder',
        state: 'idle',
        runtime: 'dsh',
        avatar: 'cyber-cat',
        dmThreadId: 'th-dm-coder',
      },
      {
        ...base.members[0]!,
        id: 'member-2',
        handle: 'reviewer',
        displayName: 'Reviewer',
        state: 'paused',
        runtime: 'codex',
        avatar: 'fox',
        modelOverride: 'gpt-5.4',
        reasoningEffort: 'medium',
        dmThreadId: 'th-dm-reviewer',
      },
    ]
    const threads: TeamSnapshot['threads'] = [
      ...base.threads.filter(th => th.kind === 'main'),
      {
        id: 'th-dm-coder',
        teamId: 'team-1',
        kind: 'dm',
        title: 'coder',
        participants: ['human', 'member-1'],
        closed: false,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'th-dm-reviewer',
        teamId: 'team-1',
        kind: 'dm',
        title: 'reviewer',
        participants: ['human', 'member-2'],
        closed: false,
        createdAt: now,
        updatedAt: now,
      },
    ]

    const updateMember = vi.fn(
      async (req: {
        teamId: string
        memberId: string
        runtime?: TeamSnapshot['members'][number]['runtime']
        displayName?: string
        modelOverride?: string
        reasoningEffort?: string
        avatar?: string
      }) => {
        members = members.map(m =>
          m.id === req.memberId
            ? {
                ...m,
                ...(req.runtime ? { runtime: req.runtime } : {}),
                ...(req.displayName ? { displayName: req.displayName } : {}),
                modelOverride: req.modelOverride || undefined,
                reasoningEffort: req.reasoningEffort || undefined,
                avatar: req.avatar || undefined,
              }
            : m,
        )
        return members.find(m => m.id === req.memberId)!
      },
    )

    const api = makeMockApi(base, {
      snapshot: async () => ({ ...base, members, threads }),
      updateMember,
    })

    render(React.createElement(TeamCraftApp, { api, initialTeamId: 'team-1', locale: 'zh-CN' }))
    await waitFor(() => expect(screen.getByRole('button', { name: '成员对话操作 coder' })).toBeTruthy())

    // 1. Sidebar `...` menu for IDLE member (`coder`) MUST NOT show `编辑`
    fireEvent.click(screen.getByRole('button', { name: '成员对话操作 coder' }))
    const idleMenu = await screen.findByRole('menu')
    expect(within(idleMenu).queryByRole('menuitem', { name: '编辑' })).toBeNull()
    expect(within(idleMenu).getByRole('menuitem', { name: '暂停' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '成员对话操作 coder' }))

    // 2. Sidebar `...` menu for PAUSED member (`reviewer`) MUST show `编辑`
    fireEvent.click(screen.getByRole('button', { name: '成员对话操作 reviewer' }))
    const pausedMenu = await screen.findByRole('menu')
    const sidebarEditItem = within(pausedMenu).getByRole('menuitem', { name: '编辑' })
    fireEvent.click(sidebarEditItem)

    // 3. Edit modal locks 4 fields (scope, project, handle, role) and allows editing runtime, displayName, avatar, model, effort
    const editDialog = await screen.findByRole('dialog', { name: '编辑团队成员' })
    expect((within(editDialog).getByLabelText('成员归属') as HTMLSelectElement).disabled).toBe(true)
    expect((within(editDialog).getByLabelText('所属项目') as HTMLSelectElement).disabled).toBe(true)
    expect((within(editDialog).getByLabelText('成员代号（不可重复，同时作为对话名称）') as HTMLInputElement).disabled).toBe(true)
    expect((within(editDialog).getByLabelText('角色') as HTMLSelectElement).disabled).toBe(true)

    const harnessSelect = within(editDialog).getByLabelText('Harness / 运行时') as HTMLSelectElement
    expect(harnessSelect.disabled).toBe(false)
    fireEvent.change(harnessSelect, { target: { value: 'claude' } })

    const displayInput = within(editDialog).getByLabelText('显示名称（可选）') as HTMLInputElement
    fireEvent.change(displayInput, { target: { value: '代码评审专家' } })

    const avatarGroup = within(editDialog).getByRole('radiogroup', { name: '成员头像' })
    // Must pre-select reviewer's existing avatar (`fox` = 元气橘狐), NOT default to the first avatar (`cyber-cat`)
    expect(within(avatarGroup).getByRole('radio', { name: '元气橘狐' }).getAttribute('aria-checked')).toBe('true')
    expect(within(avatarGroup).getByRole('radio', { name: '蓝调机甲猫' }).getAttribute('aria-checked')).toBe('false')
    fireEvent.click(within(avatarGroup).getByRole('radio', { name: '眼镜羊驼' }))

    const effortSelect = within(editDialog).getByLabelText('推理强度（可选）') as HTMLSelectElement
    await waitFor(() => expect(Array.from(effortSelect.options).map(o => o.value)).toContain('xhigh'))
    fireEvent.change(effortSelect, { target: { value: 'xhigh' } })

    fireEvent.click(within(editDialog).getByRole('button', { name: '保存修改' }))
    await waitFor(() =>
      expect(updateMember).toHaveBeenCalledWith({
        teamId: 'team-1',
        memberId: 'member-2',
        runtime: 'claude',
        displayName: '代码评审专家',
        modelOverride: '',
        reasoningEffort: 'xhigh',
        avatar: 'alpaca',
      }),
    )
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '编辑团队成员' })).toBeNull())

    // 4. Members tab in Roles & Members page: ONLY paused member (`reviewer`) shows `编辑` button; idle member (`coder`) does NOT
    fireEvent.click(screen.getByRole('button', { name: '更多' }))
    fireEvent.click(screen.getByRole('button', { name: '角色与成员' }))
    fireEvent.click(await screen.findByRole('button', { name: /^成员(?:\s*\(\d+\)|（\d+）|$)/ }))
    await waitFor(() => expect(screen.getByText('@reviewer')).toBeTruthy())

    expect(screen.queryByRole('button', { name: '编辑成员' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /^@reviewer ·/ }))
    const editButtons = screen.getAllByRole('button', { name: '编辑成员' })
    expect(editButtons.length).toBe(1)

    fireEvent.click(editButtons[0]!)
    const pageEditDialog = await screen.findByRole('dialog', { name: '编辑团队成员' })
    expect(screen.getByRole('group', { name: '成员' }).contains(pageEditDialog)).toBe(true)
    expect((within(pageEditDialog).getByLabelText('成员代号（不可重复，同时作为对话名称）') as HTMLInputElement).value).toBe('reviewer')
    expect((within(pageEditDialog).getByLabelText('Harness / 运行时') as HTMLSelectElement).value).toBe('claude')
    expect((within(pageEditDialog).getByLabelText('显示名称（可选）') as HTMLInputElement).value).toBe('代码评审专家')
    // Must reflect the newly saved avatar (`alpaca` = 眼镜羊驼)
    const pageAvatarGroup = within(pageEditDialog).getByRole('radiogroup', { name: '成员头像' })
    expect(within(pageAvatarGroup).getByRole('radio', { name: '眼镜羊驼' }).getAttribute('aria-checked')).toBe('true')
  })

  it('guards Task Board drawers, invalid date ranges, portaled action menu, and Approvals edge cases', async () => {
    const base = buildFixtureSnapshot()
    const now = new Date().toISOString()
    const decideApproval = vi.fn(async (req: Parameters<TeamCraftClientApi['decideApproval']>[0]) => ({
      ...base.approvals[0]!,
      id: req.approvalId,
      state: req.decision,
      decidedBy: 'human',
    }))
    let resolveUpdate!: () => void
    const updateTask = vi.fn(
      () =>
        new Promise<TeamSnapshot['tasks'][number]>(resolve => {
          resolveUpdate = () => resolve(snap.tasks[0]!)
        }),
    )
    const snap: TeamSnapshot = {
      ...base,
      tasks: [
        {
          id: 'task-1',
          teamId: 'team-1',
          threadId: 'th-main',
          title: 'Active Task One',
          description: 'First task',
          acceptance: '',
          status: 'in_progress',
          ownerMemberId: 'member-1',
          workspaceMode: 'shared',
          artifacts: [],
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'task-2',
          teamId: 'team-1',
          threadId: 'th-main',
          title: 'Inspectable Task Two',
          description: 'Second task',
          acceptance: '',
          status: 'open',
          ownerMemberId: 'member-1',
          workspaceMode: 'shared',
          artifacts: [],
          createdAt: now,
          updatedAt: now,
        },
      ],
      approvals: [
        {
          ...base.approvals[0]!,
          id: 'apr-unknown-kind',
          kind: 'custom_unknown_kind' as TeamSnapshot['approvals'][number]['kind'],
          expiresAt: 'invalid-date-string',
          summary: 'Unknown kind with unparseable expiry',
        },
        {
          ...base.approvals[0]!,
          id: 'apr-clock-skew',
          expiresAt: new Date(Date.now() - 5000).toISOString(),
          summary: 'Locally expired but still pending on host',
        },
      ],
    }
    const api = makeMockApi(snap, { decideApproval, updateTask })
    render(React.createElement(TeamCraftApp, { api, initialTeamId: 'team-1', locale: 'en' }))

    // 1. Task Board: invalid date range does not empty board or leave an invalid chip on Escape
    fireEvent.click(await screen.findByRole('button', { name: /Tasks/ }))
    expect(await screen.findByText('Active Task One')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Date' }))
    const dateDialog = await screen.findByRole('dialog', { name: 'Core Repo Team Date' })
    fireEvent.change(within(dateDialog).getByLabelText('Core Repo Team Start date'), {
      target: { value: '2026-04-10' },
    })
    fireEvent.change(within(dateDialog).getByLabelText('Core Repo Team End date'), {
      target: { value: '2026-04-01' },
    })
    expect(within(dateDialog).getByRole('alert').textContent).toContain('End date cannot be earlier')
    expect((within(dateDialog).getByRole('button', { name: 'Done' }) as HTMLButtonElement).disabled).toBe(true)
    // Task remains visible (invalid range was not pushed to live filter)
    expect(screen.getByText('Active Task One')).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByText(/2026-04-10 – 2026-04-01/)).toBeNull()

    // 2. Create Task drawer ignores IME Escape (isComposing: true) and closes on normal Escape
    fireEvent.click(screen.getByRole('button', { name: /\+ Create Task/ }))
    expect(screen.getByRole('dialog', { name: 'Create Task' })).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape', isComposing: true })
    expect(screen.getByRole('dialog', { name: 'Create Task' })).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Create Task' })).toBeNull()

    // 3. More actions menu portals to document.body and busy task does not lock inspecting sibling card
    const moreBtn = screen.getByRole('button', { name: 'More actions' })
    fireEvent.click(moreBtn)
    const pauseBtn = screen.getByRole('button', { name: 'Pause' })
    expect(pauseBtn.closest('[data-task-card="task-1"]')).toBeNull()
    fireEvent.click(pauseBtn)
    expect((screen.getByRole('button', { name: 'Inspectable Task Two' }) as HTMLButtonElement).disabled).toBe(false)
    resolveUpdate()
    await waitFor(() => expect(updateTask).toHaveBeenCalledTimes(1))

    // 4. Approvals: unknown kind does not crash, invalid expiresAt still calls decideApproval,
    //    and locally-expired item that remains pending shows an explicit notice
    fireEvent.click(screen.getByRole('button', { name: /^Approvals/ }))
    const detail = await screen.findByRole('region', { name: 'Request details' })
    expect(detail.textContent).toContain('Unknown kind with unparseable expiry')
    fireEvent.click(within(detail).getByRole('button', { name: 'Allow Once' }))
    await waitFor(() =>
      expect(decideApproval).toHaveBeenCalledWith({
        teamId: 'team-1',
        approvalId: 'apr-unknown-kind',
        decision: 'approved_once',
      }),
    )

    fireEvent.click(screen.getByRole('button', { name: /Locally expired but still pending on host/ }))
    const skewDetail = screen.getByRole('region', { name: 'Request details' })
    fireEvent.click(within(skewDetail).getByRole('button', { name: 'Allow Once' }))
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toContain('expired on the local clock')
  })

  it('recovers from malformed roleYamlText, trims fields, prunes empty options, validates default runtime, and locks fields while saving', async () => {
    const base = buildFixtureSnapshot()
    let resolveSave!: () => void
    const saveRolePack = vi.fn(
      (_req: Parameters<TeamCraftClientApi['saveRolePack']>[0]) =>
        new Promise<TeamSnapshot['roles'][number]>(resolve => {
          resolveSave = () => resolve(base.roles[0]!)
        }),
    )
    const badRole: TeamSnapshot['roles'][number] = {
      ...base.roles[0]!,
      roleYamlText: '::not valid yaml::: [',
      config: {
        ...base.roles[0]!.config,
        charter: '  ./CHARTER.md  ',
        workspace: {
          ...base.roles[0]!.config.workspace,
          branchPrefix: '  feat/  ',
        },
        skills: {
          ...base.roles[0]!.config.skills,
          roots: ['  ./skills  ', '', '  ./extra  '],
        },
        runtime: {
          default: 'claude',
          allowed: ['dsh', 'codex'],
          model: { codex: '  gpt-5.4  ', dsh: '   ' },
        },
      },
    }
    const snap: TeamSnapshot = { ...base, roles: [badRole] }
    render(<TeamCraftApp api={makeMockApi(snap, { saveRolePack })} initialTeamId="team-1" locale="en-US" />)

    fireEvent.click(await screen.findByRole('button', { name: 'More' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Roles & Members' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Edit role' }))
    const drawer = within(screen.getByRole('dialog'))

    // Low-value internal path & unused fields are no longer exposed in the form
    expect(drawer.queryByLabelText('Charter file path')).toBeNull()
    expect(drawer.queryByLabelText('Branch prefix')).toBeNull()
    expect(drawer.queryByLabelText('Max turns per run')).toBeNull()
    expect(drawer.queryByLabelText(/Skill search paths/)).toBeNull()
    // Custom charter filename from existing role.yaml is still reflected on the tab label
    expect(drawer.getByRole('button', { name: 'CHARTER.md' })).toBeTruthy()

    // 1. Recovered from corrupted roleYamlText without crashing; mismatched default runtime is shown and caught on save
    expect((drawer.getByLabelText('Default runtime') as HTMLSelectElement).value).toBe('claude')
    fireEvent.click(drawer.getByRole('button', { name: 'Save Changes' }))
    expect(drawer.getByRole('alert').textContent).toMatch(/default runtime must be enabled/i)
    expect(saveRolePack).not.toHaveBeenCalled()

    // Fix default runtime, test trimming
    fireEvent.change(drawer.getByLabelText('Default runtime'), { target: { value: 'codex' } })
    fireEvent.change(drawer.getByLabelText('Role name'), { target: { value: '  Trimmed Reviewer  ' } })

    // 2. Policies: setting option then resetting to default prunes empty nested maps; empty token limit is rejected safely
    fireEvent.click(drawer.getByRole('button', { name: 'Policies' }))
    fireEvent.change(drawer.getByLabelText('Codex Sandbox'), { target: { value: 'read-only' } })
    fireEvent.change(drawer.getByLabelText('Codex Sandbox'), { target: { value: '' } })
    fireEvent.change(drawer.getByLabelText('Daily token limit'), { target: { value: '' } })
    fireEvent.click(drawer.getByRole('button', { name: 'Save Changes' }))
    expect(drawer.getByRole('alert').textContent).toMatch(/whole number/)
    fireEvent.change(drawer.getByLabelText('Daily token limit'), { target: { value: '250000' } })

    // 3. Submit locks form inputs while in flight and produces clean YAML preserving & trimming hidden fields
    fireEvent.click(drawer.getByRole('button', { name: 'Save Changes' }))
    expect((drawer.getByLabelText('Role name') as HTMLInputElement).matches(':disabled')).toBe(true)
    resolveSave()
    await waitFor(() => expect(saveRolePack).toHaveBeenCalledTimes(1))
    const savedConfig = parse(saveRolePack.mock.calls[0]![0].roleYamlText)
    expect(savedConfig.name).toBe('Trimmed Reviewer')
    expect(savedConfig.charter).toBe('./CHARTER.md')
    expect(savedConfig.workspace.branchPrefix).toBe('feat/')
    expect(savedConfig.runtime.model).toEqual({ codex: 'gpt-5.4' })
    expect(savedConfig.runtime.options).toBeUndefined()
    expect(savedConfig.skills.roots).toEqual(['./skills', './extra'])
    expect(savedConfig.budget.maxTokensPerDay).toBe(250000)
  })

  it('defaults inactive projects to collapsed in multi-project sidebar, allows multi-expand, and reveals sticky fuzzy member search after scrolling past 10 members', async () => {
    const base = buildFixtureSnapshot()
    const now = new Date().toISOString()
    const team1 = base.team
    const team2 = {
      id: 'team-2',
      workspaceId: 'ws-2',
      name: 'Secondary Service',
      workspacePath: 'F:\\repo-two',
      createdAt: now,
    }
    const manyMembers: TeamSnapshot['members'] = Array.from({ length: 12 }, (_, idx) => {
      const num = idx + 1
      return {
        ...base.members[0]!,
        id: `member-many-${num}`,
        handle: `dev-${num}`,
        displayName: `成员星辰${num}`,
        state: num === 1 ? 'running' : 'idle',
        dmThreadId: `th-dm-${num}`,
      }
    })
    const manyThreads: TeamSnapshot['threads'] = [
      base.threads[0]!,
      ...manyMembers.map(m => ({
        id: m.dmThreadId!,
        teamId: team1.id,
        kind: 'dm' as const,
        title: m.handle,
        participants: ['human', m.id],
        closed: false,
        createdAt: now,
        updatedAt: now,
      })),
    ]
    const snap1: TeamSnapshot = {
      ...base,
      team: team1,
      teams: [team1, team2],
      members: manyMembers,
      threads: manyThreads,
    }
    const snap2: TeamSnapshot = {
      ...base,
      team: team2,
      teams: [team1, team2],
      members: [
        {
          ...base.members[0]!,
          id: 'member-t2-1',
          teamId: team2.id,
          handle: 'ops',
          displayName: '运维助手',
          state: 'running',
          dmThreadId: 'th-t2-dm-1',
        },
      ],
      threads: [
        { id: 'th-t2-main', teamId: team2.id, kind: 'main', title: 'Main Stream', participants: [], closed: false, createdAt: now, updatedAt: now },
        { id: 'th-t2-dm-1', teamId: team2.id, kind: 'dm', title: 'ops', participants: ['human', 'member-t2-1'], closed: false, createdAt: now, updatedAt: now },
      ],
    }

    const api = makeMockApi(snap1, {
      listTeams: async () => [team1, team2],
      snapshot: async tid => (tid === team2.id ? snap2 : snap1),
    })

    render(<TeamCraftApp api={api} initialTeamId={team1.id} locale="zh-CN" />)

    // 1. Multi-project default collapse: active project (team-1) is expanded with path shown; team-2 starts collapsed with running signal
    const card1 = await waitFor(() => {
      const el = document.querySelector('[data-project-card="team-1"]') as HTMLElement | null
      expect(el).toBeTruthy()
      return el!
    })
    const card2 = document.querySelector('[data-project-card="team-2"]') as HTMLElement
    expect(card1.getAttribute('data-collapsed')).toBe('false')
    expect(card1.getAttribute('data-active')).toBe('true')
    expect(within(card1).getByText('F:\\repo')).toBeTruthy()
    expect(card2.getAttribute('data-collapsed')).toBe('true')
    expect(within(card2).getByRole('status', { name: '「Secondary Service」中有成员正在运行' })).toBeTruthy()
    expect(within(card2).queryByText('运维助手')).toBeNull()

    // User can manually expand team-2 while keeping team-1 open
    fireEvent.click(within(card2).getByRole('button', { name: '展开或收起「Secondary Service」的对话列表' }))
    expect(card2.getAttribute('data-collapsed')).toBe('false')
    expect(card1.getAttribute('data-collapsed')).toBe('false')
    expect(within(card2).getByText('运维助手')).toBeTruthy()

    // 2. Member list scroll > 10 members reveals sticky fuzzy search box; scrolling back to top hides it
    const membersScroll = card1.querySelector('[data-project-members-scroll="team-1"]') as HTMLElement
    expect(card1.querySelector('[data-project-member-search="team-1"]')).toBeNull()

    // Slight scroll (< 10 members) does not reveal search box
    Object.defineProperty(membersScroll, 'scrollTop', { value: 100, writable: true, configurable: true })
    fireEvent.scroll(membersScroll)
    expect(card1.querySelector('[data-project-member-search="team-1"]')).toBeNull()

    // Scroll past 10 members reveals sticky search box
    Object.defineProperty(membersScroll, 'scrollTop', { value: 320, writable: true, configurable: true })
    fireEvent.scroll(membersScroll)
    const searchInput = within(card1).getByRole('textbox', { name: '搜索「Core Repo Team」中的成员' })
    expect(searchInput).toBeTruthy()

    // Fuzzy search by member display name ("星12" -> "成员星辰12")
    fireEvent.change(searchInput, { target: { value: '星12' } })
    expect(within(membersScroll).getByText('成员星辰12')).toBeTruthy()
    expect(within(membersScroll).queryByText('成员星辰1')).toBeNull()

    // Fuzzy search by member ID/handle ("dv11" -> "dev-11") and click to open
    fireEvent.change(searchInput, { target: { value: 'dv11' } })
    const matchBtn = within(membersScroll).getByRole('button', { name: '成员星辰11 dev-11' })
    expect(matchBtn).toBeTruthy()
    fireEvent.click(matchBtn)
    await waitFor(() => expect(matchBtn.getAttribute('aria-current')).toBe('page'))

    // Cancel filter restores all members; when scrollTop is at top, search box hides
    Object.defineProperty(membersScroll, 'scrollTop', { value: 0, writable: true, configurable: true })
    fireEvent.click(within(card1).getByRole('button', { name: '取消筛选' }))
    expect(within(membersScroll).getByText('成员星辰1')).toBeTruthy()
    expect(card1.querySelector('[data-project-member-search="team-1"]')).toBeNull()

    // Reveal again without typing, then scroll back to top -> search box disappears
    Object.defineProperty(membersScroll, 'scrollTop', { value: 340, writable: true, configurable: true })
    fireEvent.scroll(membersScroll)
    expect(card1.querySelector('[data-project-member-search="team-1"]')).toBeTruthy()
    Object.defineProperty(membersScroll, 'scrollTop', { value: 0, writable: true, configurable: true })
    fireEvent.scroll(membersScroll)
    expect(card1.querySelector('[data-project-member-search="team-1"]')).toBeNull()
  })

  it('manages skill files in the new role drawer, confirms replacements, and separates skill removal from file deletion', async () => {
    const snap = buildFixtureSnapshot()
    const saveRolePack = vi.fn(async (_req: Parameters<TeamCraftClientApi['saveRolePack']>[0]) => snap.roles[0]!)
    render(<TeamCraftApp api={makeMockApi(snap, { saveRolePack })} initialTeamId="team-1" locale="en-US" />)
    fireEvent.click(await screen.findByRole('button', { name: 'More' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Roles & Members' }))
    fireEvent.click(await screen.findByRole('button', { name: /Create RolePack/ }))
    const drawer = within(screen.getByRole('dialog'))
    const click = (name: string | RegExp) => fireEvent.click(drawer.getByRole('button', { name }))
    const modal = () => within(drawer.getByRole('dialog'))
    click(/^Skills/)
    click('Collapse file tree')
    expect(drawer.queryByRole('group', { name: 'Files' })).toBeNull()
    click('Show file tree')
    click('Skill actions')
    click('Remove entire skill')
    expect(modal().getByText(/including SKILL.md/)).toBeTruthy()
    fireEvent.click(modal().getByRole('button', { name: 'Cancel' }))
    expect(drawer.getByLabelText('SKILL.md')).toBeTruthy()
    click('Skill actions')
    click('Remove entire skill')
    fireEvent.click(modal().getByRole('button', { name: 'Remove entire skill' }))
    expect(drawer.getByText('No role skills')).toBeTruthy()
    click('Add skill')
    fireEvent.change(modal().getByLabelText('Skill directory'), { target: { value: 'notes' } })
    click('Create skill')
    click('New file')
    const path = modal().getByLabelText('File name or relative path')
    fireEvent.change(path, { target: { value: 'scripts/guide.md' } })
    fireEvent.keyDown(path, { key: 'Enter' })
    await drawer.findByLabelText('scripts/guide.md')
    const upload = drawer.getByLabelText('Upload files')
    fireEvent.change(upload, { target: { files: [new File(['# Replace'], 'guide.md')] } })
    expect((modal().getByRole('combobox') as HTMLSelectElement).value).toBe('scripts')
    click('Add to skill')
    await modal().findByText(/Path already in use/)
    fireEvent.click(modal().getByRole('checkbox'))
    click('Add to skill')
    await drawer.findByDisplayValue('# Replace')
    const folderFile = new File(['run'], 'example.sh')
    Object.defineProperty(folderFile, 'webkitRelativePath', { value: 'examples/example.sh' })
    fireEvent.change(drawer.getByLabelText('Upload folder'), { target: { files: [folderFile] } })
    click('Add to skill')
    await drawer.findByLabelText('scripts/examples/example.sh')
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(modal().getByText(/discard all unsaved changes/)).toBeTruthy()
    fireEvent.click(modal().getByRole('button', { name: 'Cancel' }))
    expect(saveRolePack).not.toHaveBeenCalled()
    click('Create RolePack')
    await waitFor(() => expect(saveRolePack).toHaveBeenCalledTimes(1))
    expect(saveRolePack.mock.calls[0]![0].skills).toEqual([{
      name: 'notes', content: expect.stringContaining('name: notes'),
      upsertFiles: [
        { relativePath: 'scripts/examples/example.sh', encoding: 'utf8', content: 'run' },
        { relativePath: 'scripts/guide.md', encoding: 'utf8', content: '# Replace' },
      ],
    }])
  })

  it('supports uploading skill folder/assets, creating and inline-editing skill text scripts/docs in RoleEditor', async () => {
    const base = buildFixtureSnapshot()
    const saveRolePack = vi.fn(async (_req: Parameters<TeamCraftClientApi['saveRolePack']>[0]) => base.roles[0]!)
    const readRoleSkillFile = vi.fn(async (req: { relativePath: string }) => ({
      relativePath: req.relativePath,
      content: 'print("from disk")\n',
      sizeBytes: 19,
    }))
    const roleWithAssets: TeamSnapshot['roles'][number] = {
      ...base.roles[0]!,
      skills: [
        {
          name: 'data-kit',
          description: 'Data toolkit',
          skillDir: 'F:\\repo\\.team-craft\\roles\\reviewer\\skills\\data-kit',
          skillFile: 'F:\\repo\\.team-craft\\roles\\reviewer\\skills\\data-kit\\SKILL.md',
          source: 'role',
          content: '---\nname: data-kit\ndescription: Data toolkit\n---\n# Data Kit\n',
          files: [
            { relativePath: 'scripts/analyze.py', sizeBytes: 19, isText: true },
            { relativePath: 'assets/template.bin', sizeBytes: 128, isText: false },
            { relativePath: 'obsolete.md', sizeBytes: 19, isText: true },
          ],
        },
      ],
    }
    const snap: TeamSnapshot = { ...base, roles: [roleWithAssets] }
    render(
      <TeamCraftApp
        api={makeMockApi(snap, { saveRolePack, readRoleSkillFile })}
        initialTeamId="team-1"
        locale="en-US"
      />,
    )

    fireEvent.click(await screen.findByRole('button', { name: 'More' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Roles & Members' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Edit role' }))
    const drawer = within(screen.getByRole('dialog'))
    fireEvent.click(drawer.getByRole('button', { name: /^Skills/ }))

    // A failed lazy read must never expose a blank editor that could overwrite the file.
    readRoleSkillFile.mockRejectedValueOnce(new Error('File unavailable'))
    expect(drawer.getByText('Files · 4')).toBeTruthy()
    expect(drawer.queryByRole('button', { name: 'Delete SKILL.md' })).toBeNull()
    fireEvent.click(drawer.getByRole('button', { name: 'scripts' }))
    fireEvent.click(drawer.getByRole('button', { name: 'analyze.py' }))
    await waitFor(() =>
      expect(readRoleSkillFile).toHaveBeenCalledWith({
        teamId: 'team-1',
        roleId: 'reviewer',
        scope: 'project',
        skillDirName: 'data-kit',
        relativePath: 'scripts/analyze.py',
      }),
    )
    await drawer.findByText(/File unavailable/)
    expect(drawer.queryByLabelText('scripts/analyze.py')).toBeNull()
    fireEvent.click(drawer.getByRole('button', { name: 'Retry' }))
    await drawer.findByDisplayValue('print("from disk")')
    fireEvent.click(drawer.getByRole('button', { name: /SKILL.md Entry/ }))
    fireEvent.click(drawer.getByRole('button', { name: 'analyze.py' }))
    const pyEditor = (await drawer.findByLabelText('scripts/analyze.py')) as HTMLTextAreaElement
    expect(pyEditor.value).toBe('print("from disk")\n')
    expect(readRoleSkillFile).toHaveBeenCalledTimes(2)
    fireEvent.change(pyEditor, { target: { value: 'print("edited inline")\n' } })

    // Both edited text files and untouched binary files must be deleted from disk on save.
    fireEvent.click(drawer.getByRole('button', { name: 'obsolete.md' }))
    fireEvent.change(await drawer.findByLabelText('obsolete.md'), { target: { value: '# Obsolete' } })
    fireEvent.click(drawer.getByRole('button', { name: 'Delete obsolete.md' }))
    fireEvent.click(drawer.getByRole('button', { name: 'Delete file' }))
    fireEvent.click(drawer.getByRole('button', { name: 'assets' }))
    fireEvent.click(drawer.getByRole('button', { name: 'template.bin' }))
    expect(drawer.getByText(/Binary or large file/)).toBeTruthy()
    fireEvent.click(drawer.getByRole('button', { name: 'Delete assets/template.bin' }))
    fireEvent.click(drawer.getByRole('button', { name: 'Delete file' }))
    expect(drawer.queryByRole('button', { name: 'template.bin' })).toBeNull()

    // 3. Create a new reference markdown file inline and write content
    fireEvent.click(drawer.getByRole('button', { name: 'New file' }))
    const newFileInput = drawer.getByLabelText('File name or relative path')
    fireEvent.change(newFileInput, { target: { value: '../oops.md' } })
    fireEvent.click(drawer.getByRole('button', { name: 'Create and edit' }))
    expect(await drawer.findByText(/Invalid relative file path/)).toBeTruthy()
    fireEvent.change(newFileInput, { target: { value: 'references/guide.md' } })
    fireEvent.click(drawer.getByRole('button', { name: 'Create and edit' }))
    const mdEditor = (await drawer.findByLabelText('references/guide.md')) as HTMLTextAreaElement
    fireEvent.change(mdEditor, { target: { value: '# Reference Guide\n' } })

    // 4. Rename data-kit -> data-kit-v2 and import a second skill folder containing SKILL.md + a script file
    fireEvent.click(drawer.getByRole('button', { name: 'Skill actions' }))
    fireEvent.click(drawer.getByRole('button', { name: 'Rename skill' }))
    fireEvent.change(drawer.getByLabelText('Skill directory'), { target: { value: 'data-kit-v2' } })
    fireEvent.click(drawer.getByRole('button', { name: 'Rename skill' }))
    const folderInput = drawer.getByLabelText('Import folder') as HTMLInputElement
    const skillMdFile = new File(['---\nname: my-imported\ndescription: Imported\n---\n# Imported\n'], 'SKILL.md', {
      type: 'text/markdown',
    })
    Object.defineProperty(skillMdFile, 'webkitRelativePath', { value: 'my-imported/SKILL.md' })
    const scriptFile = new File(['echo ok\n'], 'run.sh', { type: 'text/plain' })
    Object.defineProperty(scriptFile, 'webkitRelativePath', { value: 'my-imported/scripts/run.sh' })
    fireEvent.change(folderInput, { target: { files: [skillMdFile, scriptFile] } })
    fireEvent.click(within(drawer.getByRole('dialog')).getByRole('button', { name: 'Import folder' }))
    await drawer.findByText('my-imported')
    fireEvent.click(drawer.getByRole('button', { name: 'scripts' }))
    expect(drawer.getByRole('button', { name: 'run.sh Modified' })).toBeTruthy()
    fireEvent.click(drawer.getByRole('button', { name: 'Switch skill' }))
    fireEvent.click(drawer.getByRole('button', { name: /data-kit-v2/ }))
    expect((drawer.getByLabelText('references/guide.md') as HTMLTextAreaElement).value).toBe('# Reference Guide\n')

    // 5. Save and verify delta payload (sourceName on rename, upsertFiles, deleteFiles)
    fireEvent.click(drawer.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() => expect(saveRolePack).toHaveBeenCalledTimes(1))
    const savedSkills = saveRolePack.mock.calls[0]![0].skills!
    expect(savedSkills).toHaveLength(2)
    expect(savedSkills[0]).toMatchObject({
      name: 'data-kit-v2',
      sourceName: 'data-kit',
      deleteFiles: ['obsolete.md', 'assets/template.bin'],
      upsertFiles: [
        { relativePath: 'references/guide.md', encoding: 'utf8', content: '# Reference Guide\n' },
        { relativePath: 'scripts/analyze.py', encoding: 'utf8', content: 'print("edited inline")\n' },
      ],
    })
    expect(savedSkills[1]).toMatchObject({
      name: 'my-imported',
      upsertFiles: [{ relativePath: 'scripts/run.sh', encoding: 'utf8', content: 'echo ok\n' }],
    })
  })

  it('displays MCP readiness badges and runs one-click preinstall/update in McpEditor', async () => {
    const snap = buildFixtureSnapshot()
    const probeMcpStatus = vi.fn(async (req?: { mcpJsonText?: string }) => {
      const parsed = JSON.parse(req?.mcpJsonText || '{"mcpServers":{}}') as { mcpServers?: Record<string, unknown> }
      const keys = Object.keys(parsed.mcpServers ?? {})
      const servers: Record<string, {
        readonly name: string
        readonly transport: 'stdio' | 'http' | 'streamable-http'
        readonly state: 'ready' | 'needs-cache' | 'needs-auth'
        readonly source: 'npx-cache' | 'managed-cache' | 'remote' | 'missing'
        readonly version?: string
        readonly canPrepare?: boolean
        readonly missingSecret?: string
      }> = {}
      if (keys.includes('github')) {
        servers.github = { name: 'github', transport: 'http', state: 'needs-auth', source: 'remote', missingSecret: 'GITHUB_MCP_TOKEN' }
      }
      if (keys.includes('chrome-devtools')) {
        servers['chrome-devtools'] = { name: 'chrome-devtools', transport: 'stdio', state: 'needs-cache', source: 'missing', canPrepare: true }
      }
      if (keys.includes('playwright')) {
        servers.playwright = { name: 'playwright', transport: 'stdio', state: 'ready', source: 'npx-cache', version: '0.5.0', canPrepare: true }
      }
      return {
        platform: 'win32',
        nodeAvailable: true,
        chromeAvailable: true,
        playwrightBrowserAvailable: false,
        githubTokenConfigured: false,
        servers,
      }
    })
    const prepareMcpCache = vi.fn(async (_req: { mcpJsonText: string; serverName?: string; forceUpdate?: boolean }) => ({
      platform: 'win32',
      nodeAvailable: true,
      chromeAvailable: true,
      playwrightBrowserAvailable: false,
      githubTokenConfigured: false,
      servers: {
        github: { name: 'github', transport: 'http' as const, state: 'needs-auth' as const, source: 'remote' as const, missingSecret: 'GITHUB_MCP_TOKEN' },
        'chrome-devtools': { name: 'chrome-devtools', transport: 'stdio' as const, state: 'ready' as const, source: 'managed-cache' as const, version: '0.12.0', canPrepare: true },
        playwright: { name: 'playwright', transport: 'stdio' as const, state: 'ready' as const, source: 'npx-cache' as const, version: '0.5.0', canPrepare: true },
      },
    }))

    render(<TeamCraftApp api={makeMockApi(snap, { probeMcpStatus, prepareMcpCache })} initialTeamId="team-1" locale="en-US" />)
    fireEvent.click(await screen.findByRole('button', { name: 'More' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Roles & Members' }))
    fireEvent.click(await screen.findByRole('button', { name: /\+ Create RolePack/ }))
    const drawer = within(screen.getByRole('dialog'))
    fireEvent.click(drawer.getByRole('button', { name: 'MCP' }))
    fireEvent.click(drawer.getByRole('button', { name: 'Add Chrome DevTools MCP' }))
    fireEvent.click(drawer.getByRole('button', { name: 'Add Playwright MCP' }))

    expect(await drawer.findByText('Not preinstalled (auto-downloads on first run)')).toBeTruthy()
    expect(await drawer.findByText('Ready · local npx cache v0.5.0')).toBeTruthy()

    fireEvent.click(drawer.getByRole('button', { name: 'Preinstall Chrome DevTools MCP' }))
    await waitFor(() => expect(prepareMcpCache).toHaveBeenCalledTimes(1))
    expect(prepareMcpCache.mock.calls[0]![0]).toMatchObject({ serverName: 'chrome-devtools', forceUpdate: false })
    expect(await drawer.findByText('Ready · managed cache v0.12.0')).toBeTruthy()
    expect(drawer.getByRole('button', { name: 'Update cached Chrome DevTools MCP' })).toBeTruthy()
  })

  it('switches a paused member to another account on the same service without copying credentials', async () => {
    const base = buildFixtureSnapshot()
    const bindings = { mcpAssetIds: ['repo'], mcpAccountIds: { repo: 'dev' }, skillAssetIds: [] }
    const member = { ...base.members[0]!, state: 'paused' as const, libraryBindings: bindings }
    const snap = { ...base, members: [member] }
    const updateMember = vi.fn(async () => member)
    const listLibraryAssets = async () => ({ library: {
      mcpAssets: [{
        id: 'repo', serverKey: 'repo', name: 'Repo', updatedAt: '', contentHash: '',
        config: { transport: 'http' as const, url: 'https://example.org/mcp' },
        secretSlots: ['dev', 'qa'].map(id => ({
          accountId: id, accountName: id, accountLogin: id + '-user', secretId: 'mcp:' + id,
          fieldName: 'Authorization', target: 'header' as const, configured: true,
        })),
      }], skillAssets: [],
    } })
    render(<TeamCraftApp api={makeMockApi(snap, { listLibraryAssets, updateMember })} initialTeamId="team-1" locale="zh-CN" />)
    fireEvent.click(await screen.findByRole('button', { name: '成员对话操作 ' + member.handle }))
    fireEvent.click(await screen.findByRole('menuitem', { name: '编辑' }))
    const drawer = within(await screen.findByRole('dialog', { name: '编辑团队成员' }))
    fireEvent.click(drawer.getByRole('button', { name: '选择 MCP 服务' }))
    const select = await drawer.findByLabelText('选择账号 · Repo')
    expect(select).toHaveProperty('value', 'dev')
    fireEvent.change(select, { target: { value: 'qa' } })
    expect(updateMember).not.toHaveBeenCalled()
    fireEvent.click(drawer.getByRole('button', { name: '保存修改' }))
    await waitFor(() => expect(updateMember).toHaveBeenCalledWith(expect.objectContaining({
      libraryBindings: { ...bindings, mcpAccountIds: { repo: 'qa' } },
    })))
    expect(bindings.mcpAccountIds.repo).toBe('dev')
  })

  it('creates a preset and edits multiple account credentials in page without rebinding members', async () => {
    const snap = buildFixtureSnapshot()
    type Save = NonNullable<TeamCraftClientApi['saveLibraryMcpAsset']>
    const assets: Awaited<ReturnType<Save>>[] = []
    const saveLibraryMcpAsset = vi.fn(async (req: Parameters<Save>[0]) => {
      const saved = { id: req.id, name: req.name, serverKey: req.serverKey, presetKey: req.presetKey, config: req.config,
        secretSlots: req.secretSlots?.map(s => ({ ...s, configured: true, maskedHint: '••••' })),
        updatedAt: new Date().toISOString(), contentHash: 'test' }
      assets[0] = saved
      return saved
    })
    const listLibraryAssets = async () => ({ library: { mcpAssets: assets.slice(), skillAssets: [] } })
    render(<TeamCraftApp api={makeMockApi(snap, { listLibraryAssets, saveLibraryMcpAsset })} initialTeamId="team-1" locale="en-US" />)
    fireEvent.click(await screen.findByRole('button', { name: 'More' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Asset Library' }))
    const add = await screen.findByRole('button', { name: 'Add GitHub MCP' })
    await waitFor(() => expect(add).toHaveProperty('disabled', false))
    fireEvent.click(add)
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Create connection' }))
    expect(saveLibraryMcpAsset).not.toHaveBeenCalled()
    function fill(label: string) {
      fireEvent.change(screen.getByLabelText('Account name'), { target: { value: label } })
      fireEvent.change(screen.getByLabelText(/Account ID/), { target: { value: label + '-user' } })
      fireEvent.change(screen.getByLabelText('Access Token / API Key'), { target: { value: label + '-secret' } })
    }
    fill('work')
    fireEvent.click(screen.getByRole('button', { name: 'Create connection' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }))
    fireEvent.click(screen.getByRole('button', { name: 'Add account' }))
    fill('review')
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() => expect(saveLibraryMcpAsset).toHaveBeenCalledTimes(2))
    const update = saveLibraryMcpAsset.mock.calls[1]![0]
    expect(update.secretSlots?.map(a => a.accountName)).toEqual(['work', 'review'])
    expect(update.secretSlots?.[0]?.accountId).toEqual(saveLibraryMcpAsset.mock.calls[0]![0].secretSlots?.[0]?.accountId)
    expect(Object.values(update.secretValues!)).toEqual(['review-secret'])
    expect(JSON.stringify(update.config)).not.toContain('secret')
  })

  it('manages multi-account GitHub MCPs and Skill assets in Asset Library and enforces Option 1 serverKey mutual exclusion on members', async () => {
    const snap = buildFixtureSnapshot()
    const mcpAssets = [
      {
        id: 'github-work',
        name: 'GitHub MCP (Work)',
        presetKey: 'github' as const,
        serverKey: 'github',
        config: { transport: 'http' as const, url: 'https://api.githubcopilot.com/mcp/' },
        secretSlots: [
          {
            secretId: 'mcp:github-work:Authorization',
            target: 'header' as const,
            fieldName: 'Authorization',
            prefix: 'Bearer ',
            fallbackEnvVar: 'GITHUB_MCP_TOKEN',
            configured: true,
            maskedHint: 'ghp_••••9988',
          },
        ],
        contentHash: 'aaaa1111',
        updatedAt: new Date().toISOString(),
      },
      {
        id: 'github-personal',
        name: 'GitHub MCP (Personal)',
        presetKey: 'github' as const,
        serverKey: 'github',
        config: { transport: 'http' as const, url: 'https://api.githubcopilot.com/mcp/' },
        secretSlots: [
          {
            accountId: 'private', accountName: 'Personal', accountLogin: 'alice',
            secretId: 'mcp:github-personal:Authorization',
            target: 'header' as const,
            fieldName: 'Authorization',
            prefix: 'Bearer ',
            fallbackEnvVar: 'GITHUB_MCP_TOKEN',
            configured: true,
            maskedHint: 'ghp_••••1122',
          },
        ],
        contentHash: 'bbbb2222',
        updatedAt: new Date().toISOString(),
      },
    ]
    const skillAssets = [
      {
        id: 'workbuddy-pptx',
        name: 'workbuddy-pptx',
        description: 'Reusable PPT builder skill',
        skillDir: '/lib/skills/workbuddy-pptx',
        skillFile: '/lib/skills/workbuddy-pptx/SKILL.md',
        content: '---\nname: workbuddy-pptx\ndescription: Reusable PPT builder skill\n---\n# Steps\n',
        files: [{ relativePath: 'scripts/render.py', sizeBytes: 120, isText: true }],
        contentHash: 'cccc3333',
        updatedAt: new Date().toISOString(),
      },
    ]

    const listLibraryAssets = vi.fn(async () => ({
      library: { mcpAssets, skillAssets },
      mcpStatus: {
        platform: 'win32',
        nodeAvailable: true,
        chromeAvailable: true,
        playwrightBrowserAvailable: false,
        githubTokenConfigured: true,
        servers: {
          'github-work': { name: 'github-work', transport: 'http' as const, state: 'ready' as const, source: 'remote' as const },
          'github-personal': { name: 'github-personal', transport: 'http' as const, state: 'ready' as const, source: 'remote' as const },
        },
      },
    }))
    const addMember = vi.fn(async (req: Parameters<TeamCraftClientApi['addMember']>[0]) => ({
      ...snap.members[0]!,
      id: 'member-new-1',
      handle: req.handle,
      displayName: req.displayName ?? req.handle,
      libraryBindings: req.libraryBindings,
    }))

    render(<TeamCraftApp api={makeMockApi(snap, { listLibraryAssets, addMember })} initialTeamId="team-1" locale="en-US" />)
    fireEvent.click(await screen.findByRole('button', { name: 'More' }))

    // Service details are separate pages. Credentials and member references are read-only here.
    fireEvent.click(await screen.findByRole('button', { name: 'Asset Library' }))
    fireEvent.click(await screen.findByRole('button', { name: /GitHub MCP \(Work\)/ }))
    expect(await screen.findByText(/ghp_••••9988/)).toBeTruthy()
    expect(screen.queryByText('Read only')).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Back · Asset Library' }))
    expect(screen.queryByRole('button', { name: /workbuddy-pptx/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /^Skills \(1\)/ }))
    fireEvent.click(await screen.findByRole('button', { name: /workbuddy-pptx/ }))
    expect(screen.getByLabelText('SKILL.md')).toHaveProperty('readOnly', true)
    fireEvent.click(screen.getByRole('button', { name: 'Back · Asset Library' }))
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    fireEvent.click(screen.getByRole('button', { name: 'New Skill Asset' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    const skillEditor = within(screen.getByRole('form', { name: 'Create Skill Asset' }))
    expect(skillEditor.getAllByRole('button', { name: 'Import folder' })).toHaveLength(1)
    fireEvent.click(skillEditor.getByRole('button', { name: 'New file' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.change(skillEditor.getByLabelText('File name or relative path'), { target: { value: 'scripts/check.py' } })
    fireEvent.click(skillEditor.getByRole('button', { name: 'Create and edit' }))
    expect(await skillEditor.findByLabelText('scripts/check.py')).toBeTruthy()
    fireEvent.click(skillEditor.getByRole('button', { name: 'Cancel' }))
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))

    // 2. Navigate to Roles & Members -> Members tab, open Add Member drawer, verify Option 1 mutual exclusion on serverKey "github"
    fireEvent.click(screen.getByRole('button', { name: 'Roles & Members' }))
    expect(screen.queryByRole('button', { name: /^Asset Library \(/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /^Members/ }))
    fireEvent.click(await screen.findByRole('button', { name: /\+ Add Member/ }))
    const drawer = within(screen.getByRole('dialog'))
    fireEvent.change(drawer.getByLabelText(/Member handle/i), { target: { value: 'alice' } })
    fireEvent.click(drawer.getByRole('button', { name: 'Select MCP Servers' }))
    const work = await drawer.findByLabelText(/Choose account · GitHub MCP \(Work\)/)
    const personal = drawer.getByLabelText(/Choose account · GitHub MCP \(Personal\)/)
    fireEvent.change(work, { target: { value: 'default' } })
    expect(work).toHaveProperty('value', 'default')
    fireEvent.change(personal, { target: { value: 'private' } })
    expect(personal).toHaveProperty('value', 'private')
    expect(work).toHaveProperty('value', '')
    fireEvent.click(drawer.getByRole('button', { name: 'Select Skills' }))
    fireEvent.click(drawer.getByRole('button', { name: 'Select workbuddy-pptx' }))
    fireEvent.click(drawer.getByRole('button', { name: 'Add Member' }))
    await waitFor(() => expect(addMember).toHaveBeenCalledTimes(1))
    expect(addMember.mock.calls[0]![0].libraryBindings).toEqual({
      mcpAssetIds: ['github-personal'],
      mcpAccountIds: { 'github-personal': 'private' },
      skillAssetIds: ['workbuddy-pptx'],
    })
  })

  it('handles wrapped mcpServers JSON, http-to-stdio slot migration, multi-account creation, preset ID collision, and role skills in member detail', async () => {
    const baseSnap = buildFixtureSnapshot()
    const snap: TeamSnapshot = {
      ...baseSnap,
      roles: [
        {
          ...baseSnap.roles[0]!,
          skills: [
            {
              name: 'role-checklist',
              description: 'Built-in role skill',
              skillDir: '/roles/senior-developer/skills/role-checklist',
              skillFile: '/roles/senior-developer/skills/role-checklist/SKILL.md',
              source: 'role',
              content: '# Checklist',
            },
          ],
        },
        ...baseSnap.roles.slice(1),
      ],
    }
    const existingCustomGithub = {
      id: 'github',
      name: 'Custom GitHub Mirror',
      serverKey: 'gh-mirror',
      config: { transport: 'http' as const, url: 'https://mirror.example.org/mcp' },
      contentHash: 'custom11',
      updatedAt: new Date().toISOString(),
    }
    const savedAssets: Array<import('@magic-agents/dsh-team-craft/shared').LibraryMcpAsset> = [existingCustomGithub]
    const saveLibraryMcpAsset = vi.fn(async (input: Parameters<NonNullable<TeamCraftClientApi['saveLibraryMcpAsset']>>[0]) => {
      const saved = {
        ...input,
        secretSlots: input.secretSlots?.map(slot => ({
          ...slot,
          configured: Boolean(input.secretValues?.[slot.secretId]),
          maskedHint: input.secretValues?.[slot.secretId] ? '••••' : undefined,
        })),
        updatedAt: new Date().toISOString(),
        contentHash: 'hash-' + input.id,
      }
      savedAssets.push(saved)
      return saved
    })
    const listLibraryAssets = async () => ({ library: { mcpAssets: savedAssets.slice(), skillAssets: [] } })

    render(<TeamCraftApp api={makeMockApi(snap, { listLibraryAssets, saveLibraryMcpAsset })} initialTeamId="team-1" locale="en-US" />)

    // 1. Member detail renders role-owned skills even without libraryBindings
    fireEvent.click(await screen.findByRole('button', { name: 'More' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Roles & Members' }))
    fireEvent.click(screen.getByRole('button', { name: /^Members/ }))
    expect(await screen.findByText(/Skill: role-checklist · Role/)).toBeTruthy()

    // 2. Asset Library: GitHub preset avoids ID collision with existing custom "github" asset and allows adding 2 accounts during create
    fireEvent.click(await screen.findByRole('button', { name: 'Asset Library' }))
    const addGh = await screen.findByRole('button', { name: 'Add GitHub MCP' })
    await waitFor(() => expect(addGh).toHaveProperty('disabled', false))
    fireEvent.click(addGh)
    expect((screen.getByLabelText('Asset ID') as HTMLInputElement).value).toBe('github-2')
    fireEvent.change(screen.getByLabelText('Account name'), { target: { value: 'primary' } })
    fireEvent.change(screen.getByLabelText(/Account ID/), { target: { value: 'alice' } })
    fireEvent.change(screen.getByLabelText('Access Token / API Key'), { target: { value: 'ghp_one' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add account' }))
    fireEvent.change(screen.getByLabelText('Account name'), { target: { value: 'secondary' } })
    fireEvent.change(screen.getByLabelText(/Account ID/), { target: { value: 'bob' } })
    fireEvent.change(screen.getByLabelText('Access Token / API Key'), { target: { value: 'ghp_two' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create connection' }))
    await waitFor(() => expect(saveLibraryMcpAsset).toHaveBeenCalledTimes(1))
    expect(saveLibraryMcpAsset.mock.calls[0]![0].id).toBe('github-2')
    expect(saveLibraryMcpAsset.mock.calls[0]![0].secretSlots?.map(s => s.accountName)).toEqual(['primary', 'secondary'])

    // 3. Custom MCP: enable auth first (HTTP defaults), then paste wrapped mcpServers stdio JSON with mismatched key -> parses & migrates slot to env/API_KEY/empty prefix
    fireEvent.click(await screen.findByRole('button', { name: 'Back · Asset Library' }))
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    fireEvent.click(screen.getByRole('button', { name: 'Custom MCP' }))
    fireEvent.change(screen.getByLabelText('Display Name'), { target: { value: 'Local CLI MCP' } })
    fireEvent.change(screen.getByLabelText('Asset ID'), { target: { value: 'local-cli' } })
    fireEvent.click(screen.getByLabelText('Use account credentials'))
    fireEvent.change(screen.getByLabelText('mcp.json'), {
      target: {
        value: JSON.stringify({ mcpServers: { 'other-key': { command: 'npx', args: ['-y', 'demo-mcp'] } } }),
      },
    })
    fireEvent.change(screen.getByLabelText('Account name'), { target: { value: 'default' } })
    fireEvent.change(screen.getByLabelText(/Account ID/), { target: { value: 'cli-user' } })
    fireEvent.change(screen.getByLabelText('Access Token / API Key'), { target: { value: 'cli_secret' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create connection' }))
    await waitFor(() => expect(saveLibraryMcpAsset).toHaveBeenCalledTimes(2))
    const customCall = saveLibraryMcpAsset.mock.calls[1]![0]
    expect(customCall.config).toEqual({ transport: 'stdio', command: 'npx', args: ['-y', 'demo-mcp'] })
    expect(customCall.secretSlots?.[0]).toMatchObject({ target: 'env', fieldName: 'API_KEY', prefix: '' })
  })

  it('places Asset Library below Settings & Health, shows member-only notice, auto-preinstalls created stdio MCPs, and displays discovered tools', async () => {
    const snap = buildFixtureSnapshot()
    const assets: Array<import('@magic-agents/dsh-team-craft/shared').LibraryMcpAsset> = []
    let ready = false

    const makeStatus = () => ({
      platform: 'win32',
      nodeAvailable: true,
      chromeAvailable: true,
      playwrightBrowserAvailable: true,
      githubTokenConfigured: false,
      servers: Object.fromEntries(
        assets.map(a => [
          a.id,
          {
            name: a.id,
            transport: a.config.transport,
            state: ready ? ('ready' as const) : ('needs-cache' as const),
            source: ready ? ('managed-cache' as const) : ('missing' as const),
            version: ready ? '0.0.88' : undefined,
            canPrepare: true,
          },
        ]),
      ),
    })

    const saveLibraryMcpAsset = vi.fn(async (input: Parameters<NonNullable<TeamCraftClientApi['saveLibraryMcpAsset']>>[0]) => {
      const saved = { ...input, updatedAt: new Date().toISOString(), contentHash: 'pw-hash-1' }
      assets.push(saved)
      return saved
    })
    const prepareMcpCache = vi.fn(async () => {
      ready = true
      return makeStatus()
    })
    const inspectLibraryMcpTools = vi.fn(async ({ assetId }: { assetId: string }) => ({
      assetId,
      contentHash: 'pw-hash-1',
      discoveredAt: new Date().toISOString(),
      tools: [
        { name: 'browser_navigate', description: 'Navigate to a URL in Playwright' },
        { name: 'browser_snapshot', description: 'Capture accessibility snapshot' },
      ],
    }))
    const deleteLibraryMcpAsset = vi.fn(async ({ assetId }: { assetId: string }) => {
      const idx = assets.findIndex(a => a.id === assetId)
      if (idx >= 0) assets.splice(idx, 1)
    })
    const listLibraryAssets = async () => ({
      library: { mcpAssets: assets.slice(), skillAssets: [] },
      mcpStatus: makeStatus(),
    })

    render(
      <TeamCraftApp
        api={makeMockApi(snap, { listLibraryAssets, saveLibraryMcpAsset, deleteLibraryMcpAsset, prepareMcpCache, inspectLibraryMcpTools })}
        initialTeamId="team-1"
        locale="en-US"
      />,
    )

    // 1. Sidebar More menu has Asset Library directly below Settings & Health
    fireEvent.click(await screen.findByRole('button', { name: 'More' }))
    const moreButtons = Array.from(document.querySelectorAll('button')).map(b => b.textContent?.trim())
    const settingsIdx = moreButtons.indexOf('Settings & Health')
    const libraryIdx = moreButtons.indexOf('Asset Library')
    expect(settingsIdx).toBeGreaterThan(-1)
    expect(libraryIdx).toBe(settingsIdx + 1)

    // 2. Asset Library displays tab-specific MCP notice, no Refresh button, no Custom MCP featured card, and tab-scoped search
    fireEvent.click(screen.getByRole('button', { name: 'Asset Library' }))
    expect(await screen.findByRole('note')).toHaveProperty(
      'textContent',
      expect.stringContaining('MCP servers in the Asset Library can only be attached to individual members'),
    )
    expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Add Custom MCP' })).toBeNull()
    expect(screen.getByRole('searchbox', { name: 'Search MCP servers…' })).toBeTruthy()

    // 3. Clicking the featured Playwright MCP card body opens its setup page; going back and clicking "+" directly installs -> auto-preinstall -> tools
    expect(screen.queryByRole('heading', { level: 3, name: 'Featured' })).toBeNull()
    const pwCardTitle = await screen.findByText('Playwright MCP')
    fireEvent.click(pwCardTitle)
    expect(await screen.findByRole('button', { name: 'Create connection' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Back · Asset Library' }))

    const addPw = await screen.findByRole('button', { name: 'Add Playwright MCP' })
    await waitFor(() => expect(addPw).toHaveProperty('disabled', false))
    fireEvent.click(addPw)

    await waitFor(() => expect(prepareMcpCache).toHaveBeenCalledWith({ libraryAssetId: 'playwright', forceUpdate: false }))
    await waitFor(() => expect(inspectLibraryMcpTools).toHaveBeenCalledWith({ assetId: 'playwright', forceRefresh: false }))
    expect(await screen.findByText('browser_navigate')).toBeTruthy()
    expect(screen.getByText('Navigate to a URL in Playwright')).toBeTruthy()
    expect(screen.getByText('browser_snapshot')).toBeTruthy()

    // Installed Playwright MCP appears only once (no duplicate preset card) when returning to catalog
    fireEvent.click(screen.getByRole('button', { name: 'Back · Asset Library' }))
    expect(screen.getAllByText('Playwright MCP')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: /Playwright MCP/ }))

    // 4. Verify section order (no Connected accounts for accountless MCP: Linked members -> Tools -> Connection)
    const sectionHeadings = Array.from(document.querySelectorAll('h3')).map(h => h.textContent?.trim())
    expect(sectionHeadings).toEqual(['Linked members 0', 'Tools 2', 'Connection settings'])

    // 5. Delete action sits inside "..." menu next to Edit and opens a confirmation modal dialog
    fireEvent.click(screen.getByRole('button', { name: 'More actions' }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    const confirmDialog = await screen.findByRole('dialog')
    expect(within(confirmDialog).getByText(/Delete MCP asset "Playwright MCP"/)).toBeTruthy()
    fireEvent.click(within(confirmDialog).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(deleteLibraryMcpAsset).toHaveBeenCalledWith({ assetId: 'playwright' }))
  })

  it('offers featured Archify skill preset in Asset Library with npx install and update', async () => {
    const snap = buildFixtureSnapshot()
    const skills: Array<import('@magic-agents/dsh-team-craft/shared').LibrarySkillAsset> = []
    let version = '3.5.0'

    const installLibrarySkillPreset = vi.fn(async ({ presetKey, forceUpdate }: { presetKey: 'archify'; forceUpdate?: boolean }) => {
      if (forceUpdate) version = '3.6.0'
      const now = new Date().toISOString()
      const asset: import('@magic-agents/dsh-team-craft/shared').LibrarySkillAsset = {
        id: 'archify',
        name: 'archify',
        description: 'Interactive diagrams and one-page explainers',
        skillDir: '/lib/skills/archify',
        skillFile: '/lib/skills/archify/SKILL.md',
        content: `---\nname: archify\ndescription: Interactive diagrams v${version}\n---\n# Archify ${version}\n`,
        files: [{ relativePath: 'scripts/build.mjs', sizeBytes: 120, isText: true }],
        contentHash: `hash-${version}`,
        updatedAt: now,
        installSource: {
          presetKey,
          provider: 'npx-skills',
          source: 'https://archify.si',
          skillName: 'archify',
          version,
          repository: 'https://github.com/tt-a1i/archify',
          installedAt: now,
          updatedAt: now,
        },
      }
      const idx = skills.findIndex(s => s.id === asset.id)
      if (idx >= 0) skills[idx] = asset
      else skills.push(asset)
      return asset
    })

    const listLibraryAssets = async () => ({
      library: { mcpAssets: [], skillAssets: skills.slice() },
    })

    render(
      <TeamCraftApp
        api={makeMockApi(snap, { listLibraryAssets, installLibrarySkillPreset })}
        initialTeamId="team-1"
        locale="en-US"
      />,
    )

    fireEvent.click(await screen.findByRole('button', { name: 'More' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Asset Library' }))
    fireEvent.click(await screen.findByRole('button', { name: /^Skills \(0\)/ }))
    // Skills tab shows skill-specific duplicate-name warning, Add menu button (no standalone New Skill Asset button), and skill-scoped search
    expect(await screen.findByRole('note')).toHaveProperty(
      'textContent',
      expect.stringContaining('~/.agents/skills'),
    )
    expect(screen.getByRole('button', { name: 'Add' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'New Skill Asset' })).toBeNull()
    expect(screen.getByRole('searchbox', { name: 'Search skills…' })).toBeTruthy()

    // Clicking the Archify card body opens its preset detail page without installing; going back and clicking "+" triggers npx install directly
    expect(screen.queryByRole('heading', { level: 3, name: 'Featured' })).toBeNull()
    const archifyTitle = await screen.findByText('Archify')
    fireEvent.click(archifyTitle)
    expect(await screen.findByText('https://github.com/tt-a1i/archify')).toBeTruthy()
    expect(installLibrarySkillPreset).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Back · Asset Library' }))

    const installBtn = await screen.findByRole('button', { name: 'Install via npx Archify' })
    await waitFor(() => expect(installBtn).toHaveProperty('disabled', false))
    fireEvent.click(installBtn)

    await waitFor(() => expect(installLibrarySkillPreset).toHaveBeenCalledWith({ presetKey: 'archify', forceUpdate: false }))
    expect(await screen.findByText(/npx skills · v3\.5\.0/)).toBeTruthy()

    // Detail page offers "Update via npx" which invokes forceUpdate: true
    fireEvent.click(screen.getByRole('button', { name: 'Update via npx' }))
    await waitFor(() => expect(installLibrarySkillPreset).toHaveBeenCalledWith({ presetKey: 'archify', forceUpdate: true }))
    expect(await screen.findByText(/npx skills · v3\.6\.0/)).toBeTruthy()
  })
})

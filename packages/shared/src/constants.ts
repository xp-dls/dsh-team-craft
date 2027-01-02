/** Core protocol constants, tool names, and default policies for DSH Team Craft. */

export const PLUGIN_PACKAGE_NAME = '@magic-agents/dsh-team-craft'
export const PLUGIN_VERSION = '0.1.0'
export const DSH_COMPAT_RANGE = '>=0.2.2-rc.5 <0.5.0'

/**
 * Check whether a DSH runtime version satisfies `DSH_COMPAT_RANGE` (`>=0.2.2-rc.5 <0.5.0`).
 * Supports standard semver strings as well as build-suffixed labels such as `0.4.0-rc.1-ffc697b`.
 */
export function isDshVersionCompatible(version: string): boolean {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(version.trim())
  if (!match) return false
  const major = Number(match[1])
  const minor = Number(match[2])
  const patch = Number(match[3])
  const prerelease = match[4]
  if (major !== 0 || minor < 2 || minor >= 5) return false
  if (minor >= 3) return true
  // minor === 2: require >= 0.2.2-rc.5
  if (patch < 2) return false
  if (patch > 2) return true
  if (!prerelease) return true
  const rcMatch = /^rc\.(\d+)(?:$|[.-])/.exec(prerelease)
  if (rcMatch) {
    return Number(rcMatch[1]) >= 5
  }
  const tag = prerelease.split('.')[0]
  return tag !== undefined && tag > 'rc'
}
export const LEDGER_SCHEMA_VERSION = 1
export const LEDGER_RULES_VERSION = 1
export const HUMAN_ACTOR_ID = 'human'
export const HUMAN_MENTION_ALIASES: ReadonlySet<string> = new Set(['human', 'user', '用户'])

export const TC_TOOL_NAMES = Object.freeze([
  'tc_context',
  'tc_inbox',
  'tc_post',
  'tc_reply',
  'tc_dm',
  'tc_task_list',
  'tc_task_create',
  'tc_task_claim',
  'tc_task_update',
  'tc_handoff',
  'tc_status',
  'tc_memory_read',
  'tc_memory_write',
  'tc_team_summary',
  'tc_queue_claim',
  'tc_verify_run',
  'tc_blackboard_post',
] as const)

/**
 * Cooperative file-lease tools mounted ONLY for members working in a shared physical directory
 * (non-Git or `shared` mode). Independent Git worktree members never mount these tools.
 */
export const TC_SHARED_DIR_TOOL_NAMES = Object.freeze([
  'tc_file_lock',
  'tc_file_unlock',
] as const)

export const TC_ALL_TOOL_NAMES = Object.freeze([
  ...TC_TOOL_NAMES,
  ...TC_SHARED_DIR_TOOL_NAMES,
] as const)

export type TcToolName = (typeof TC_ALL_TOOL_NAMES)[number]

/**
 * Tools registered unconditionally on the Host plane by DSH's built-in
 * `@deepseek-ai/dsh-tool-agent-team` or competing team bundles.
 * Must always be excluded from Team Craft DSH member sessions.
 */
export const DSH_CONFLICTING_TEAM_TOOLS: ReadonlySet<string> = new Set([
  'team_task_create',
  'team_task_get',
  'team_task_list',
  'team_task_update',
  'spawn_teammate',
  'send_message',
  'list_agents',
  'wait_agent',
  'interrupt_agent',
  'team_inbox',
  'team_thread',
  'team_attention',
  'team_message',
  'team_dm',
  'team_task',
  'team_view',
  'team_subscription',
  'team_reminder',
  'team_worker',
])

export const DSH_FS_READ_TOOLS = Object.freeze(['read', 'read_image', 'glob', 'grep', 'list_dir', 'working_directory'] as const)
export const DSH_FS_WRITE_TOOLS = Object.freeze(['edit', 'write'] as const)
export const DSH_SHELL_TOOLS = Object.freeze(['pwsh', 'bash'] as const)
export const DSH_WEB_TOOLS = Object.freeze(['web_search', 'web_fetch'] as const)
export const DSH_SKILL_TOOLS = Object.freeze(['skill'] as const)

export const RESERVED_MCP_TEAM_NAME = 'team'

export const SKILL_ASSET_MAX_FILE_BYTES = 5 * 1024 * 1024
export const SKILL_ASSET_MAX_TOTAL_BYTES = 20 * 1024 * 1024
export const SKILL_ASSET_MAX_FILES_PER_SKILL = 1000
export const SKILL_ASSET_MAX_INLINE_EDIT_BYTES = 256 * 1024

export interface BuiltinSkillPreset {
  readonly key: 'archify'
  readonly id: 'archify'
  readonly name: string
  readonly repository: string
  /** Primary `npx skills` source (HTTPS well-known endpoint), with GitHub repo fallback. */
  readonly source: string
  readonly fallbackSources: readonly string[]
  readonly skillName: string
}

export const BUILTIN_SKILL_PRESETS: readonly BuiltinSkillPreset[] = [
  {
    key: 'archify',
    id: 'archify',
    name: 'Archify',
    repository: 'https://github.com/tt-a1i/archify',
    source: 'https://archify.si',
    fallbackSources: ['https://github.com/tt-a1i/archify'],
    skillName: 'archify',
  },
] as const
export const SKILL_ASSET_IGNORED_SEGMENTS = Object.freeze([
  '.git',
  'node_modules',
  '__pycache__',
  '.ds_store',
  'thumbs.db',
  '.svn',
  '.hg',
] as const)

const SKILL_ASSET_TEXT_EXTS = new Set([
  'md', 'markdown', 'txt', 'py', 'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs',
  'sh', 'bash', 'zsh', 'ps1', 'bat', 'cmd', 'json', 'jsonc', 'yaml', 'yml',
  'toml', 'ini', 'cfg', 'conf', 'env', 'xml', 'html', 'htm', 'css', 'scss',
  'less', 'svg', 'sql', 'csv', 'tsv', 'r', 'rb', 'go', 'rs', 'java', 'kt',
  'c', 'h', 'cpp', 'hpp', 'cs', 'php', 'lua', 'pl', 'graphql', 'gql', 'proto',
  'vue', 'svelte', 'dockerfile', 'makefile',
])

const SKILL_ASSET_TEXT_BASENAMES = new Set([
  'dockerfile', 'makefile', 'readme', 'license', 'changelog', '.gitignore', '.editorconfig',
])

export function isSkillAssetTextPath(relativePath: string): boolean {
  const base = relativePath.split('/').pop()?.toLowerCase() ?? ''
  if (!base) return false
  if (SKILL_ASSET_TEXT_BASENAMES.has(base)) return true
  const dot = base.lastIndexOf('.')
  if (dot <= 0 || dot === base.length - 1) return false
  return SKILL_ASSET_TEXT_EXTS.has(base.slice(dot + 1))
}

export const MANAGED_EXCLUDE_START = '# team-craft managed start'
export const MANAGED_EXCLUDE_END = '# team-craft managed end'

export const DEFAULT_TEAM_SETTINGS = Object.freeze({
  maxConcurrentRuns: 4,
  defaultRuntime: 'dsh' as const,
  idleDisposeMs: 30 * 60 * 1000,
  approvalTimeoutMs: 10 * 60 * 1000,
  maxConsecutiveFailures: 3,
  defaultMaxTurnsPerRun: 12,
  defaultMaxTokensPerDay: 10_000_000,
  logRetentionDays: 14,
  worktreeRoot: '',
  sharedDirLockMode: 'parallel' as const,
  emergencyStopped: false,
  workMode: 'code' as const,
  workflowTemplate: 'freeform' as const,
  humanGateMode: 'milestones' as const,
  humanGateDescription: '',
  maxAutoHandoffHops: 8,
  maxTaskRejections: 3,
  workflowContent: '',
  verificationCommands: [] as readonly string[],
  requireValidatorTests: false,
  maxDebateRounds: 2,
})

export const VALID_MEMBER_TRANSITIONS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  provisioning: ['idle', 'error', 'archived'],
  idle: ['running', 'paused', 'error', 'archived'],
  running: ['idle', 'waiting_approval', 'error', 'paused', 'archived'],
  waiting_approval: ['running', 'idle', 'error', 'paused', 'archived'],
  paused: ['idle', 'archived'],
  error: ['idle', 'paused', 'archived'],
  archived: ['idle'],
})

export const VALID_TASK_TRANSITIONS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  open: ['in_progress', 'blocked', 'done'],
  in_progress: ['paused', 'review', 'blocked', 'open', 'done'],
  paused: ['in_progress', 'open', 'done'],
  blocked: ['open', 'in_progress'],
  review: ['done', 'in_progress', 'blocked'],
  done: ['open'],
})

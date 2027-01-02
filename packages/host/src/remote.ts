/**
 * Typert Remote descriptor for `@magic-agents/dsh-team-craft` (`./remote`).
 * Consumed by Client `ctx.remote.$mount(teamCraftRemote)` and Host `./typert`.
 */

import { z } from 'zod'
import { createTypertRemoteInfo } from '@deepseek-ai/dsh-typert-protocol/remote-info'

const anyObjSchema = () => z.record(z.string(), z.unknown())
const anyValSchema = () => z.unknown()

function directMethod(
  methodName: string,
  description: string,
  hasRequestParam: boolean,
) {
  return {
    service: 'teamCraft',
    description,
    implementation: methodName,
    invocation: { kind: 'direct' as const },
    parameters: hasRequestParam
      ? [
          {
            name: 'req',
            source: 'json' as const,
            codec: {
              mode: 'strict' as const,
              typeSymbol: `@magic-agents/dsh-team-craft#${methodName}Request`,
              create: anyObjSchema,
              jsonSchema: { type: 'object', additionalProperties: true },
            },
            strictCodec: {
              mode: 'strict' as const,
              typeSymbol: `@magic-agents/dsh-team-craft#${methodName}Request`,
              create: anyObjSchema,
              jsonSchema: { type: 'object', additionalProperties: true },
            },
          },
        ]
      : [],
    result: {
      mode: 'strict' as const,
      typeSymbol: `@magic-agents/dsh-team-craft#${methodName}Result`,
      create: anyValSchema,
      jsonSchema: {},
    },
  }
}

export const TYPERT_REMOTE = createTypertRemoteInfo(
  {
    package: '@magic-agents/dsh-team-craft',
    methods: {
      'teamCraft/listTeams': directMethod('listTeams', 'List all initialized workspace teams.', false),
      'teamCraft/initTeam': directMethod('initTeam', 'Initialize a team for a workspace.', true),
      'teamCraft/removeTeam': directMethod('removeTeam', 'Unlink a project workspace from Team Craft metadata while preserving all project data.', true),
      'teamCraft/snapshot': directMethod('snapshot', 'Read the full projection snapshot for a team.', true),
      'teamCraft/changes': directMethod('changes', 'Wait for projection changes on a team.', true),
      'teamCraft/addMember': directMethod('addMember', 'Add a standing team member.', true),
      'teamCraft/setMemberState': directMethod('setMemberState', 'Pause, resume, or archive a member.', true),
      'teamCraft/clearMemberQueue': directMethod('clearMemberQueue', 'Discard all pending queued deliveries for a member.', true),
      'teamCraft/renameMember': directMethod('renameMember', 'Rename a member display name.', true),
      'teamCraft/updateMember': directMethod('updateMember', 'Update runtime, model, reasoning effort, avatar, or display name of a paused member.', true),
      'teamCraft/deleteMember': directMethod('deleteMember', 'Permanently delete a team member and its dedicated conversation.', true),
      'teamCraft/rebuildMemberSession': directMethod('rebuildMemberSession', 'Rebuild a member runtime session.', true),
      'teamCraft/createThread': directMethod('createThread', 'Create an additional conversation thread in a project team.', true),
      'teamCraft/deleteThread': directMethod('deleteThread', 'Permanently delete a non-main conversation thread and its messages.', true),
      'teamCraft/postMessage': directMethod('postMessage', 'Post a human message into a thread.', true),
      'teamCraft/createTask': directMethod('createTask', 'Create a task with owner and reviewer.', true),
      'teamCraft/updateTask': directMethod('updateTask', 'Update task status, owner, or reviewer.', true),
      'teamCraft/deleteTask': directMethod('deleteTask', 'Permanently remove a paused task.', true),
      'teamCraft/reviewTask': directMethod('reviewTask', 'Approve or request changes on a task (optionally merging into main branch).', true),
      'teamCraft/mergeTaskToMain': directMethod('mergeTaskToMain', 'Safely merge a task commit/branch into the project main branch.', true),
      'teamCraft/ensureProjectSession': directMethod('ensureProjectSession', 'Ensure a lightweight DSH anchor session bound to the project working directory.', true),
      'teamCraft/saveRolePack': directMethod('saveRolePack', 'Create or update a global or project RolePack.', true),
      'teamCraft/readRoleSkillFile': directMethod('readRoleSkillFile', 'Read an editable text asset file inside a RolePack skill directory.', true),
      'teamCraft/setRoleArchived': directMethod('setRoleArchived', 'Archive or restore an unassociated RolePack.', true),
      'teamCraft/deleteRolePack': directMethod('deleteRolePack', 'Delete an unassociated RolePack.', true),
      'teamCraft/previewRolePack': directMethod('previewRolePack', 'Preview 3-runtime materialization for a RolePack.', true),
      'teamCraft/probeMcpStatus': directMethod('probeMcpStatus', 'Probe local MCP cache, browser dependencies, and secret readiness.', true),
      'teamCraft/prepareMcpCache': directMethod('prepareMcpCache', 'Preinstall or update managed local MCP runtime cache for npx servers.', true),
      'teamCraft/inspectLibraryMcpTools': directMethod('inspectLibraryMcpTools', 'Inspect tools and descriptions exposed by an installed global MCP library asset.', true),
      'teamCraft/listLibraryAssets': directMethod('listLibraryAssets', 'List global reusable MCP and Skill library assets with masked secret status.', true),
      'teamCraft/saveLibraryMcpAsset': directMethod('saveLibraryMcpAsset', 'Create or update a global MCP library asset and its host-local secrets.', true),
      'teamCraft/deleteLibraryMcpAsset': directMethod('deleteLibraryMcpAsset', 'Delete an unreferenced global MCP library asset.', true),
      'teamCraft/saveLibrarySkillAsset': directMethod('saveLibrarySkillAsset', 'Create or update a global multi-file Skill library asset.', true),
      'teamCraft/installLibrarySkillPreset': directMethod('installLibrarySkillPreset', 'Install or update a built-in featured Skill asset (e.g. Archify) via npx into the global library.', true),
      'teamCraft/readLibrarySkillFile': directMethod('readLibrarySkillFile', 'Read an editable text file inside a global Skill library asset.', true),
      'teamCraft/deleteLibrarySkillAsset': directMethod('deleteLibrarySkillAsset', 'Delete an unreferenced global Skill library asset.', true),
      'teamCraft/listRunEvents': directMethod('listRunEvents', 'Read incremental run events for a run.', true),
      'teamCraft/cancelRun': directMethod('cancelRun', 'Cancel an active run.', true),
      'teamCraft/decideApproval': directMethod('decideApproval', 'Approve or deny a pending runtime permission request.', true),
      'teamCraft/emergencyStop': directMethod('emergencyStop', 'Stop scheduling and cancel all running runs.', true),
      'teamCraft/resumeScheduling': directMethod('resumeScheduling', 'Resume team scheduling after emergency stop.', true),
      'teamCraft/updateSettings': directMethod('updateSettings', 'Update team concurrency, budget, and runtime settings.', true),
      'teamCraft/listWorkflowTemplates': directMethod('listWorkflowTemplates', 'List built-in and globally saved custom workflow templates.', false),
      'teamCraft/saveWorkflowTemplate': directMethod('saveWorkflowTemplate', 'Save a custom global workflow template reusable across all projects.', true),
      'teamCraft/deleteWorkflowTemplate': directMethod('deleteWorkflowTemplate', 'Delete a globally saved custom workflow template.', true),
      'teamCraft/saveProjectSpec': directMethod('saveProjectSpec', 'Save project directory & document placement specification (.team-craft/PROJECT.md).', true),
      'teamCraft/scanProjectSpec': directMethod('scanProjectSpec', 'Scan current project workspace directories and files to auto-generate PROJECT.md.', true),
      'teamCraft/getTaskDiff': directMethod('getTaskDiff', 'Retrieve bounded git diff and diffstat for a task commit or branch.', true),
      'teamCraft/detectProjectVerificationCommands': directMethod('detectProjectVerificationCommands', 'Detect suggested verification commands for a workspace directory.', true),
      'teamCraft/probeHealth': directMethod('probeHealth', 'Probe DSH, Codex, Antigravity, Bridge, and SQLite health.', false),
      'teamCraft/listRuntimeModels': directMethod('listRuntimeModels', 'List cached or freshly discovered models supported by each runtime (DSH, Codex, Antigravity).', true),
    },
  },
  z as never,
)

export default TYPERT_REMOTE

/**
 * Built-in & globally saved custom project collaboration workflow templates,
 * `.team-craft/WORKFLOW.md` persistence, and bounded prompt summary formatting.
 */

import { randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  assertInsideRoot,
  sanitizePathSegment,
  TeamCraftError,
  type BuiltinWorkflowTemplateId,
  type HumanGateMode,
  type TeamSettings,
  type WorkflowTemplateId,
  type WorkflowTemplateRecord,
} from '@magic-agents/dsh-team-craft/shared'

export const WORKFLOW_FILE_REL_PATH = '.team-craft/WORKFLOW.md'

const RESERVED_TEMPLATE_IDS = new Set<string>(['freeform', 'software-delivery', 'parallel-research', 'triad-contract', 'custom'])
// Temporarily hidden from user-facing selectors while remaining resolvable for legacy projects.
const HIDDEN_BUILTIN_TEMPLATE_IDS = new Set<string>(['parallel-research', 'software-delivery'])

const FREEFORM_TEMPLATE = `# Team Collaboration Playbook (Freeform — Bounded Mesh)

## Collaboration Topology (Lead Convergence + Direct Peer Collaboration)
- **Direct Peer-to-Peer Collaboration (No Relay Through the Lead)**: Whenever your work depends on a technical fact, domain boundary, terminology alignment, or quick cross-check from another specialist in the \`Teammates\` roster, contact that specialist directly in Project Main Chat via \`@handle\` (or create a focused sub-task via \`tc_task_create\` / \`tc_handoff\` directly to them). Do NOT ask the task initiator/lead to relay questions you can resolve directly with the right peer.
- **Lead Ownership & Convergence**: The member who initiated the overarching goal (or was first addressed by the user) acts as the **Lead** responsible for overall scope decomposition, resolving cross-role tradeoffs, and assembling the final delivery.
- **Fast Disagreement Escalation (1–2 Rounds Max)**: Peer-to-peer debates over scope, priority, or conflicting requirements must converge within 1–2 exchanges. If still unresolved, summarize both positions concisely and escalate to the Lead for a binding decision instead of looping.
- **Single-Writer Discipline on Shared Master Deliverables**: Shared master artifacts (e.g., master spreadsheets, primary PRDs, final slide decks) should be written by their designated owner (using \`tc_file_lock\` in shared directories). Other specialists contribute via separate review/notes files or Main Chat conclusions unless ownership is explicitly handed off.
- **Single Final Closeout to User**: Only the Lead aggregates all verified outputs and initiates the final acceptance handoff (\`tc_handoff(toHandle: "human", ...)\`) once the whole goal is complete — individual specialists close their own sub-tasks back to the assigner instead of submitting separate partial deliverables to the user.

## Task & Git Hygiene
- Check the \`Teammates\` roster in each prompt before delegating or asking for help.
- Break multi-step work into tracked tasks via \`tc_task_create\` when multiple members are involved; avoid creating duplicate tasks for work already tracked on \`tc_task_list\`.
- In Git worktree projects, always \`git commit\` completed deliverables on your branch before calling \`tc_handoff\` or \`tc_task_update(action: "submit")\`.
- Artifact commits and merges require a dedicated review & merge task (\`tc_handoff(createReviewTask: true)\` or \`tc_task_create(kind: "review_merge")\`) assigned to another teammate or \`@human\`. Authors may never self-review.
`

const FREEFORM_NO_GIT_TEMPLATE = `# Team Collaboration Playbook (Freeform — Bounded Mesh)

## Collaboration Topology (Lead Convergence + Direct Peer Collaboration)
- **Direct Peer-to-Peer Collaboration (No Relay Through the Lead)**: Whenever your work depends on a technical fact, domain boundary, terminology alignment, or quick cross-check from another specialist in the \`Teammates\` roster, contact that specialist directly in Project Main Chat via \`@handle\` (or create a focused sub-task via \`tc_task_create\` / \`tc_handoff\` directly to them). Do NOT ask the task initiator/lead to relay questions you can resolve directly with the right peer.
- **Lead Ownership & Convergence**: The member who initiated the overarching goal (or was first addressed by the user) acts as the **Lead** responsible for overall scope decomposition, resolving cross-role tradeoffs, and assembling the final delivery.
- **Fast Disagreement Escalation (1–2 Rounds Max)**: Peer-to-peer debates over scope, priority, or conflicting requirements must converge within 1–2 exchanges. If still unresolved, summarize both positions concisely and escalate to the Lead for a binding decision instead of looping.
- **Single-Writer Discipline on Shared Master Deliverables**: Shared master artifacts (e.g., master spreadsheets, primary PRDs, final slide decks) should be written by their designated owner (using \`tc_file_lock\` / \`tc_file_unlock\` before modifying shared files). Other specialists contribute via separate review/notes files or Main Chat conclusions unless ownership is explicitly handed off.
- **Single Final Closeout to User**: Only the Lead aggregates all verified outputs and initiates the final acceptance handoff (\`tc_handoff(toHandle: "human", ...)\`) once the whole goal is complete — individual specialists close their own sub-tasks back to the assigner instead of submitting separate partial deliverables to the user.

## Task & Deliverable Hygiene
- Check the \`Teammates\` roster in each prompt before delegating or asking for help.
- Break multi-step work into tracked tasks via \`tc_task_create\` when multiple members are involved; avoid creating duplicate tasks for work already tracked on \`tc_task_list\`.
- Save all completed deliverables cleanly at their designated workspace paths and list them in \`artifacts\` before calling \`tc_handoff\` or \`tc_task_update(action: "submit")\`.
- Deliverable reviews require a dedicated review task (\`tc_handoff(createReviewTask: true, artifacts: [...])\`) assigned to another teammate or \`@human\`. Authors may never self-review.
`

const SOFTWARE_DELIVERY_TEMPLATE = `# Software Delivery Collaboration Playbook

## Stages & Handoff Order
1. **Requirements & Product Design (\`prd\`)** — Product Manager
   - Produce \`docs/prd.md\` with user stories, scope, edge cases, and acceptance criteria.
   - Commit deliverables on your worktree branch and create a review/handoff to \`@human\` (if milestone gate applies) or Architect.
2. **Architecture & Task Decomposition (\`architecture\`)** — Architect
   - Read upstream PRD from the handed-off commit (\`git show <commitSha>:docs/prd.md\` or merge the approved commit).
   - Produce \`docs/system_design.md\` and decompose implementation into ordered tasks via \`tc_task_create\` with \`dependsOn\`, \`stage: "dev"\`, and clear \`acceptance\`.
   - Commit design artifacts and request review/handoff to \`@human\` (if milestone gate applies) or Engineers.
3. **Implementation (\`dev\`)** — Software Engineer(s)
   - Claim unblocked tasks via \`tc_task_claim\`, implement code + unit tests in your own worktree branch, and \`git commit\` all changes.
   - Hand off to QA / Reviewer with \`tc_handoff(createReviewTask: true, artifacts: [...])\` so commit review & merge is tracked.
4. **Verification & QA (\`qa\`)** — QA / Reviewer
   - Inspect the handed-off commit (\`git diff\` / test execution in your worktree).
   - If defects exist: call \`tc_task_update(action: "request_changes")\` and hand back to the Engineer with reproducible findings.
   - If verification passes: approve the review task and hand off to Product Manager for functional acceptance (\`stage: "acceptance"\`).
5. **Functional Acceptance & Release (\`acceptance\`)** — Product Manager
   - Verify delivered behavior against \`docs/prd.md\` acceptance criteria.
   - If gaps exist: reject back to Engineer/Architect with concrete gaps.
   - If accepted: submit final delivery and merge review to \`@human\` via \`tc_handoff(toHandle: "human", createReviewTask: true)\`.

## Git Sync & Review Rules
- Every stage deliverable MUST be saved via \`git commit\` before handoff (no uncommitted files left behind).
- Commits and merges MUST go through a dedicated \`review_merge\` task reviewed by \`@human\` or another non-author member.
- Downstream teammates read/sync upstream commits locally using the \`sourceBranch\` / \`sourceCommitSha\` recorded in the handoff/task.
`

const PARALLEL_RESEARCH_TEMPLATE = `# Parallel Research & Synthesis Playbook

## Stages & Handoff Order
1. **Scoping & Decomposition (\`scoping\`)** — Lead Coordinator
   - Split the topic into independent research tracks using \`tc_task_create\` (one task per specialist).
   - Mention each specialist via \`tc_handoff\` or \`tc_post\` with clear output paths (e.g., \`reports/<topic>.md\`).
2. **Parallel Specialist Analysis (\`research\`)** — Domain Specialists
   - Work in parallel on assigned tracks; write concise evidence-backed findings to your assigned artifact path and \`git commit\` (when in a Git worktree).
   - Hand off committed artifacts back to the Lead Coordinator with \`tc_handoff(createReviewTask: true, artifacts: [...])\`.
3. **Synthesis & Quality Review (\`synthesis\`)** — Lead Coordinator / Reviewer
   - Cross-check specialist commits, resolve contradictions, synthesize the unified final report, and commit it.
   - Submit the final deliverable for \`@human\` confirmation via \`tc_handoff(toHandle: "human", createReviewTask: true)\`.
`

const TRIAD_CONTRACT_TEMPLATE = `# Triad Contract Collaboration Playbook (Auditor / Builder / Validator)

## Core Principle
Shield \`@human\` from noisy intermediate chatter. Human review occurs ONLY at two crisp gates:
1. **Upfront Contract Sign-Off (\`contract\`)** — Auditor defines scope, non-goals, and objectively testable acceptance criteria and gets \`@human\` approval.
2. **Evidence-Backed Final Acceptance (\`final_audit\`)** — Auditor verifies the Validator's checklist & preserved evidence, performs real spot-check executions, and submits Host-verified command results, real \`git diff --stat\`, structured acceptance checklist, concise \`auditSummary\` (with spot-check findings), and explicit \`risks\` to \`@human\`.

## Stages & Handoff Order
1. **Contract Definition (\`contract\`)** — Auditor (\`triad-auditor\`)
   - Intake \`@human\` requirements, clarify ambiguities, write a concrete contract & itemized acceptance checklist (e.g. \`docs/contract.md\`), \`git commit\`, and hand off to \`@human\` (\`tc_handoff(toHandle: "human", nextStage: "contract", createReviewTask: true)\`).
   - After \`@human\` approves the contract, the Auditor may dispatch/create or hand off \`build\` tasks either by **\`@\`-mentioning teammates in Project Main Chat** (\`tc_post\` / \`tc_handoff\`) OR by calling **\`tc_task_create(stage: "build", ownerHandle: "<builder>", notifyOwner: true)\`**.
   - For large or multi-module contracts, **decompose the work into multiple clear, scoped subtasks** (with explicit boundaries, deliverable paths, acceptance criteria, and \`dependsOn\` where ordered) and assign them across different Builders.
2. **Implementation (\`build\`)** — Builder (\`triad-builder\`)
   - Implement strictly against the approved contract in your own worktree branch, run local self-checks, \`git commit\`, and hand off to Validator (\`tc_handoff(toHandle: "<validator>", nextStage: "validate", createReviewTask: true, artifacts: [...])\`).
   - Each Builder owns distinct subtasks; Builders may discuss technical coordination or interface boundaries in Project Main Chat (no Builder-to-Builder \`debateRound\` handoffs). If Builders cannot reach consensus on a dispute, summarize both positions and escalate to the task assigner (Auditor) for a binding ruling.
3. **Adversarial Validation (\`validate\`)** — Validator (\`triad-validator\`)
   - Independently inspect the Builder's commit against every acceptance criterion, probing edge cases, negative cases, and regressions.
   - **Preserve ALL verification evidence** throughout validation (independent test files/scripts, executed commands and outputs/exit codes, logs, screenshots/snapshots, sample inputs/outputs, file/data check records) in traceable workspace paths (e.g. \`docs/qa/\`, \`tests/\`) and \`git commit\` them.
   - When \`requireValidatorTests\` is enabled (or appropriate), author independent test file(s) and commit them.
   - Run mandatory Host objective verification via \`tc_verify_run(requestId, taskId, validatorTestFiles: [...])\`.
   - Produce a **Verification Manifest / Checklist** for the Auditor that maps every acceptance criterion 1-to-1 to its verification method, verdict (\`pass\` / \`warn\` / \`fail\`), and matching preserved evidence (exact paths, outputs, or test references).
   - If any command fails or any checklist item is \`fail\`: reject (\`tc_task_update(action: "request_changes", checklist: [...])\`) back to Builder with concrete reproduction evidence.
   - Only when all configured verification commands pass and zero checklist items fail: approve and hand off to Auditor (\`nextStage: "final_audit"\`, with matched \`checklist\`, evidence \`artifacts\`, and \`validatorTestFiles\`).
4. **Final Audit & Human Acceptance (\`final_audit\`)** — Auditor (\`triad-auditor\`)
   - Cross-check the Validator's Verification Manifest / Checklist and all preserved evidence (plus Host-recorded \`verificationEvidence\`: \`allPassed: true\`, \`diffStat\`, \`checklist\`, \`validatorTestFiles\`) item-by-item against the contract's acceptance criteria to verify complete 1-to-1 alignment.
   - **Independently spot-check (抽查) a subset of verification results by actually executing them** (re-running selected test/verification commands, invoking \`tc_verify_run\`, or directly running checks against deliverables) to confirm real execution matches the verification checklist.
   - If any evidence is missing/mismatched or any spot-check diverges from the checklist, reject (\`tc_task_update(action: "request_changes")\`) back to Validator/Builder with exact discrepancies.
   - Record the spot-check scope & outcomes in \`auditSummary\`, and submit to \`@human\` via \`tc_handoff(toHandle: "human", nextStage: "final_audit", createReviewTask: true, checklist: [...], auditSummary: "...", risks: [...])\`.

## Same-Stage Intra-Role Collaboration & Dispute Ruling
- If a role track has **1 active member**, execute directly with zero extra debate overhead.
- If **Auditor** or **Validator** has **2+ active members** in the same stage, use Lead + Challenger review (\`debateRound: 1..maxDebateRounds\`) to challenge blind spots and converge into ONE unified deliverable.
- **Builder track**: Builders own distinct subtasks and may coordinate in Project Main Chat, but never run Builder-to-Builder \`debateRound\` handoffs.
- **Unresolved Dispute Escalation**: Whenever same-role members in the same stage have a dispute and **cannot reach consensus** (including after reaching \`maxDebateRounds\`), stop looping, summarize each position concisely with evidence, and **submit it to the task assigner** (\`@<assigner>\` in Project Main Chat — Auditor for Builder/Validator disputes, or \`@human\` for Auditor disputes) **for a binding ruling**.

## Shared Blackboard Discipline
- Broadcast interface/schema changes or critical pitfalls via \`tc_blackboard_post(topic, summary, breaking: true)\` so teammates receive active alerts.

## Git, Worktree & Review/Merge Hygiene
- **Isolated Worktree Branches**: Every member works exclusively inside their own isolated Git worktree branch — never commit directly to the main branch or edit files inside another teammate's worktree.
- **Mandatory \`git commit\` Before Handoff / Submit**: Before calling \`tc_handoff\` or \`tc_task_update(action: "submit")\`, ALWAYS \`git add\` and \`git commit\` all completed deliverables (contract documents, source code, independent validator tests, and preserved verification evidence) on your branch so zero uncommitted or untracked deliverable files are left behind.
- **Cross-Worktree Commit Relay**: Downstream teammates (Builder reading the signed contract, Validator auditing Builder's implementation, Auditor spot-checking Validator's tests & evidence) inspect or sync upstream changes via the \`sourceBranch\` / \`sourceCommitSha\` recorded on the task/handoff (\`git show <commitSha>:<path>\`, \`git diff\`, or \`git merge <commitSha>\`) without modifying the main branch.
- **Dedicated \`review_merge\` Tasks & No Self-Review**: Every stage deliverable commit and merge MUST go through a dedicated \`review_merge\` task (\`tc_handoff(createReviewTask: true, artifacts: [...])\` or \`tc_task_create(kind: "review_merge")\`) reviewed by another non-author teammate or \`@human\`. Authors may never review or approve their own commits; final merge into the project main branch is triggered by \`@human\` on the Task Board after \`final_audit\` approval.
`

const TRIAD_CONTRACT_NO_GIT_TEMPLATE = `# Triad Contract Collaboration Playbook (Auditor / Builder / Validator)

## Core Principle
Shield \`@human\` from noisy intermediate chatter. Human review occurs ONLY at two crisp gates:
1. **Upfront Contract Sign-Off (\`contract\`)** — Auditor defines scope, non-goals, and objectively testable acceptance criteria and gets \`@human\` approval.
2. **Evidence-Backed Final Acceptance (\`final_audit\`)** — Auditor verifies the Validator's checklist & preserved evidence, performs real spot-check executions, and submits verified results, structured acceptance checklist, concise \`auditSummary\` (with spot-check findings), and explicit \`risks\` to \`@human\`.

## Stages & Handoff Order
1. **Contract Definition (\`contract\`)** — Auditor (\`triad-auditor\`)
   - Intake \`@human\` requirements, clarify ambiguities, write a concrete contract & itemized acceptance checklist (e.g. \`docs/contract.md\`), save it cleanly in the workspace, and hand off to \`@human\` (\`tc_handoff(toHandle: "human", nextStage: "contract", createReviewTask: true, artifacts: ["docs/contract.md"])\`).
   - After \`@human\` approves the contract, the Auditor may dispatch/create or hand off \`build\` tasks either by **\`@\`-mentioning teammates in Project Main Chat** (\`tc_post\` / \`tc_handoff\`) OR by calling **\`tc_task_create(stage: "build", ownerHandle: "<builder>", notifyOwner: true)\`**.
   - For large or multi-module contracts, **decompose the work into multiple clear, scoped subtasks** (with explicit boundaries, deliverable paths, acceptance criteria, and \`dependsOn\` where ordered) and assign them across different Builders.
2. **Implementation (\`build\`)** — Builder (\`triad-builder\`)
   - Implement strictly against the approved contract at the designated workspace paths (acquire \`tc_file_lock\` / \`tc_file_unlock\` before modifying shared master files), run local self-checks, save all deliverables cleanly, and hand off to Validator (\`tc_handoff(toHandle: "<validator>", nextStage: "validate", createReviewTask: true, artifacts: [...])\`).
   - Each Builder owns distinct subtasks; Builders may discuss technical coordination or interface boundaries in Project Main Chat (no Builder-to-Builder \`debateRound\` handoffs). If Builders cannot reach consensus on a dispute, summarize both positions and escalate to the task assigner (Auditor) for a binding ruling.
3. **Adversarial Validation (\`validate\`)** — Validator (\`triad-validator\`)
   - Independently inspect the Builder's deliverables in the workspace against every acceptance criterion, probing edge cases, negative cases, and regressions.
   - **Preserve ALL verification evidence** throughout validation (independent test files/scripts, executed commands and outputs/exit codes, logs, screenshots/snapshots, sample inputs/outputs, file/data check records) in traceable workspace paths (e.g. \`docs/qa/\`, \`tests/\`).
   - When \`requireValidatorTests\` is enabled (or appropriate), author independent test file(s) in the workspace.
   - When verification commands are configured (or executable checks apply), run Host objective verification via \`tc_verify_run(requestId, taskId, validatorTestFiles: [...])\`.
   - Produce a **Verification Manifest / Checklist** for the Auditor that maps every acceptance criterion 1-to-1 to its verification method, verdict (\`pass\` / \`warn\` / \`fail\`), and matching preserved evidence (exact paths, outputs, or test references).
   - If any command fails or any checklist item is \`fail\`: reject (\`tc_task_update(action: "request_changes", checklist: [...])\`) back to Builder with concrete reproduction evidence.
   - Only when all configured verification commands pass and zero checklist items fail: approve and hand off to Auditor (\`nextStage: "final_audit"\`, with matched \`checklist\`, evidence \`artifacts\`, and \`validatorTestFiles\`).
4. **Final Audit & Human Acceptance (\`final_audit\`)** — Auditor (\`triad-auditor\`)
   - Cross-check the Validator's Verification Manifest / Checklist and all preserved evidence (plus Host-recorded \`verificationEvidence\`: \`allPassed\`, \`checklist\`, \`validatorTestFiles\`) item-by-item against the contract's acceptance criteria to verify complete 1-to-1 alignment.
   - **Independently spot-check (抽查) a subset of verification results by actually executing them** (re-running selected test/verification commands, invoking \`tc_verify_run\`, or directly running checks against deliverable files/outputs) to confirm real execution matches the verification checklist.
   - If any evidence is missing/mismatched or any spot-check diverges from the checklist, reject (\`tc_task_update(action: "request_changes")\`) back to Validator/Builder with exact discrepancies.
   - Record the spot-check scope & outcomes in \`auditSummary\`, and submit to \`@human\` via \`tc_handoff(toHandle: "human", nextStage: "final_audit", createReviewTask: true, checklist: [...], auditSummary: "...", risks: [...])\`.

## Same-Stage Intra-Role Collaboration & Dispute Ruling
- If a role track has **1 active member**, execute directly with zero extra debate overhead.
- If **Auditor** or **Validator** has **2+ active members** in the same stage, use Lead + Challenger review (\`debateRound: 1..maxDebateRounds\`) to challenge blind spots and converge into ONE unified deliverable.
- **Builder track**: Builders own distinct subtasks and may coordinate in Project Main Chat, but never run Builder-to-Builder \`debateRound\` handoffs.
- **Unresolved Dispute Escalation**: Whenever same-role members in the same stage have a dispute and **cannot reach consensus** (including after reaching \`maxDebateRounds\`), stop looping, summarize each position concisely with evidence, and **submit it to the task assigner** (\`@<assigner>\` in Project Main Chat — Auditor for Builder/Validator disputes, or \`@human\` for Auditor disputes) **for a binding ruling**.

## Shared Blackboard Discipline
- Broadcast interface/schema changes or critical pitfalls via \`tc_blackboard_post(topic, summary, breaking: true)\` so teammates receive active alerts.
`

export const BUILTIN_WORKFLOW_TEMPLATES: Readonly<Record<Exclude<BuiltinWorkflowTemplateId, 'custom'>, string>> =
  Object.freeze({
    freeform: FREEFORM_TEMPLATE,
    'software-delivery': SOFTWARE_DELIVERY_TEMPLATE,
    'parallel-research': PARALLEL_RESEARCH_TEMPLATE,
    'triad-contract': TRIAD_CONTRACT_TEMPLATE,
  })

export const BUILTIN_WORKFLOW_TEMPLATES_NO_GIT: Readonly<
  Record<Exclude<BuiltinWorkflowTemplateId, 'custom'>, string>
> = Object.freeze({
  freeform: FREEFORM_NO_GIT_TEMPLATE,
  'software-delivery': SOFTWARE_DELIVERY_TEMPLATE,
  'parallel-research': PARALLEL_RESEARCH_TEMPLATE,
  'triad-contract': TRIAD_CONTRACT_NO_GIT_TEMPLATE,
})

export interface WorkflowTemplateResolveOptions {
  /** When false, returns non-Git variants (omitting Git-specific descriptions) for `freeform` and `triad-contract`. Defaults to true. */
  readonly isGitRepo?: boolean
}

export const BUILTIN_WORKFLOW_TEMPLATE_RECORDS: readonly WorkflowTemplateRecord[] = Object.freeze([
  {
    id: 'freeform',
    name: 'Freeform Collaboration',
    description:
      'Bounded-mesh peer-to-peer collaboration: specialists collaborate directly across roles while the lead converges tradeoffs and final delivery.',
    builtin: true,
    content: FREEFORM_TEMPLATE,
    defaultHumanGateMode: 'exceptions_only',
    defaultHumanGateDescription: '',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'software-delivery',
    name: 'Software Delivery (PRD → Arch → Dev → QA → Acceptance)',
    description: 'End-to-end 5-stage software engineering pipeline with dependencies and review_merge tasks.',
    builtin: true,
    content: SOFTWARE_DELIVERY_TEMPLATE,
    defaultHumanGateMode: 'milestones',
    defaultHumanGateDescription: '',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'parallel-research',
    name: 'Parallel Research & Synthesis',
    description: 'Coordinator splits independent research tracks across specialists and synthesizes verified reports.',
    builtin: true,
    content: PARALLEL_RESEARCH_TEMPLATE,
    defaultHumanGateMode: 'exceptions_only',
    defaultHumanGateDescription: '',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'triad-contract',
    name: 'Triad Contract (Auditor → Builder → Validator → Final Audit)',
    description:
      'High-trust 3-role workflow with upfront contract sign-off, Host objective verification (tc_verify_run), independent validator tests, elastic Auditor/Validator debate, and evidence-backed human acceptance.',
    builtin: true,
    content: TRIAD_CONTRACT_TEMPLATE,
    defaultHumanGateMode: 'milestones',
    defaultHumanGateDescription: '',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
])

export function getBuiltinWorkflowTemplate(
  template: WorkflowTemplateId,
  options?: WorkflowTemplateResolveOptions,
): string {
  const isGitRepo = options?.isGitRepo ?? true
  const table = isGitRepo ? BUILTIN_WORKFLOW_TEMPLATES : BUILTIN_WORKFLOW_TEMPLATES_NO_GIT
  if (
    template === 'freeform' ||
    template === 'software-delivery' ||
    template === 'parallel-research' ||
    template === 'triad-contract'
  ) {
    return table[template]
  }
  return table.freeform
}

function slugifyTemplateId(rawId: string | undefined, name: string): string {
  const candidate = (rawId ?? '').trim()
  if (candidate) {
    const normalized = candidate.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '')
    if (!normalized) {
      throw new TeamCraftError(
        'workflow/invalid-template-id',
        'Template ID must contain lowercase letters, digits, "-" or "_".',
      )
    }
    return sanitizePathSegment(normalized)
  }
  const fromName = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
  return sanitizePathSegment(fromName ? `tpl-${fromName}` : `tpl-${randomUUID().slice(0, 8)}`)
}

export async function listWorkflowTemplates(
  templatesDir: string,
  options?: WorkflowTemplateResolveOptions,
): Promise<WorkflowTemplateRecord[]> {
  const isGitRepo = options?.isGitRepo ?? true
  const custom: WorkflowTemplateRecord[] = []
  try {
    const entries = await readdir(templatesDir, { withFileTypes: true })
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue
      try {
        const raw = await readFile(join(templatesDir, entry.name), 'utf8')
        const parsed = JSON.parse(raw) as Partial<WorkflowTemplateRecord>
        if (!parsed.id || !parsed.name || typeof parsed.content !== 'string') continue
        if (RESERVED_TEMPLATE_IDS.has(parsed.id)) continue
        custom.push({
          id: String(parsed.id),
          name: String(parsed.name),
          description: String(parsed.description ?? ''),
          builtin: false,
          content: parsed.content,
          ...(parsed.defaultHumanGateMode ? { defaultHumanGateMode: parsed.defaultHumanGateMode } : {}),
          ...(parsed.defaultHumanGateDescription !== undefined
            ? { defaultHumanGateDescription: String(parsed.defaultHumanGateDescription) }
            : {}),
          updatedAt: String(parsed.updatedAt ?? new Date().toISOString()),
        })
      } catch {
        // Ignore malformed custom template file
      }
    }
  } catch {
    // Directory does not exist yet -> built-ins only
  }
  custom.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  const visibleBuiltins = BUILTIN_WORKFLOW_TEMPLATE_RECORDS.filter(t => !HIDDEN_BUILTIN_TEMPLATE_IDS.has(t.id)).map(
    tpl =>
      isGitRepo
        ? tpl
        : {
            ...tpl,
            content: getBuiltinWorkflowTemplate(tpl.id, { isGitRepo: false }),
          },
  )
  return [...visibleBuiltins, ...custom]
}

export async function getWorkflowTemplate(
  templatesDir: string,
  templateId: string,
  options?: WorkflowTemplateResolveOptions,
): Promise<WorkflowTemplateRecord | undefined> {
  const isGitRepo = options?.isGitRepo ?? true
  const builtin = BUILTIN_WORKFLOW_TEMPLATE_RECORDS.find(t => t.id === templateId)
  if (builtin) {
    return isGitRepo
      ? builtin
      : {
          ...builtin,
          content: getBuiltinWorkflowTemplate(builtin.id, { isGitRepo: false }),
        }
  }
  const all = await listWorkflowTemplates(templatesDir, options)
  return all.find(t => t.id === templateId)
}

export interface SaveWorkflowTemplateInput {
  readonly id?: string
  readonly name: string
  readonly description?: string
  readonly content: string
  readonly defaultHumanGateMode?: HumanGateMode
  readonly defaultHumanGateDescription?: string
}

export async function saveCustomWorkflowTemplate(
  templatesDir: string,
  input: SaveWorkflowTemplateInput,
): Promise<WorkflowTemplateRecord> {
  const name = input.name.trim()
  const content = input.content.trim()
  if (!name) {
    throw new TeamCraftError('workflow/invalid-template', 'Workflow template name must not be empty.')
  }
  if (!content) {
    throw new TeamCraftError('workflow/invalid-template', 'Workflow template content must not be empty.')
  }
  const id = slugifyTemplateId(input.id, name)
  if (RESERVED_TEMPLATE_IDS.has(id)) {
    throw new TeamCraftError(
      'workflow/reserved-template-id',
      `Template ID "${id}" is reserved for a built-in template; choose another ID.`,
    )
  }

  await mkdir(templatesDir, { recursive: true })
  const record: WorkflowTemplateRecord = {
    id,
    name,
    description: (input.description ?? '').trim(),
    builtin: false,
    content: input.content,
    ...(input.defaultHumanGateMode ? { defaultHumanGateMode: input.defaultHumanGateMode } : {}),
    ...(input.defaultHumanGateDescription !== undefined
      ? { defaultHumanGateDescription: input.defaultHumanGateDescription.trim() }
      : {}),
    updatedAt: new Date().toISOString(),
  }
  const targetFile = assertInsideRoot(templatesDir, join(templatesDir, `${id}.json`))
  await writeFile(targetFile, `${JSON.stringify(record, null, 2)}\n`, 'utf8')
  return record
}

export async function deleteCustomWorkflowTemplate(templatesDir: string, id: string): Promise<void> {
  const cleaned = id.trim()
  if (!cleaned || RESERVED_TEMPLATE_IDS.has(cleaned)) {
    throw new TeamCraftError('workflow/cannot-delete-builtin', `Built-in template "${cleaned}" cannot be deleted.`)
  }
  const safeId = sanitizePathSegment(cleaned)
  const targetFile = assertInsideRoot(templatesDir, join(templatesDir, `${safeId}.json`))
  await rm(targetFile, { force: true })
}

export function describeHumanGatePolicy(
  mode: HumanGateMode,
  customDescription?: string,
  workflowTemplate?: WorkflowTemplateId,
): string {
  if (mode === 'milestones') {
    if (workflowTemplate === 'triad-contract') {
      return 'Milestones Gate (Triad Contract): Pause and request `@human` confirmation (`tc_handoff` to `human`) ONLY at two crisp gates: (1) upfront Contract sign-off (`stage: "contract"`) and (2) evidence-backed Final Audit acceptance (`stage: "final_audit"`). Do NOT mention `@human` for intermediate build or validation handoffs.'
    }
    return 'Milestones Gate: Pause and request `@human` confirmation (`tc_handoff` to `human`) ONLY at major milestones (e.g. PRD approval, architecture sign-off, final delivery/merge acceptance) before advancing; do NOT mention `@human` for routine peer-to-peer handoffs.'
  }
  if (mode === 'exceptions_only') {
    return 'Exceptions-Only Gate: Advance automatically across stages end-to-end; do NOT mention `@human` for routine peer-to-peer work. Request `@human` confirmation (`tc_handoff` to `human`) ONLY when blocked, ambiguous, high-risk, or exceeding rejection/hop limits.'
  }
  const note = (customDescription ?? '').trim()
  if (!note) {
    return 'Exceptions-Only Gate (auto-fallback because custom criteria are empty): Advance automatically across stages end-to-end; do NOT mention `@human` or request human confirmation for routine intermediate work. Request `@human` confirmation (`tc_handoff` to `human`) ONLY when blocked, facing unresolvable ambiguity, performing high-risk destructive actions, or hitting guardrail limits.'
  }
  return `Custom Natural-Language Gate: Evaluate the user-defined criteria below strictly and initiate a \`@human\` confirmation task (\`tc_handoff\` to \`human\`) ONLY when those criteria are met; do NOT mention \`@human\` casually outside those criteria.\nUser Human-Gate Criteria: ${note}`
}

export async function readTeamWorkflowContent(
  workspacePath: string,
  settings: TeamSettings,
  templatesDir?: string,
  options?: WorkflowTemplateResolveOptions,
): Promise<string> {
  const filePath = join(workspacePath, '.team-craft', 'WORKFLOW.md')
  try {
    const raw = await readFile(filePath, 'utf8')
    if (raw.trim().length > 0) return raw
  } catch {
    // Fall back to settings or template
  }
  if (settings.workflowContent && settings.workflowContent.trim().length > 0) {
    return settings.workflowContent
  }
  const effectiveOptions: WorkflowTemplateResolveOptions =
    options !== undefined
      ? options
      : settings.workspaceIsGitRepo !== undefined
        ? { isGitRepo: settings.workspaceIsGitRepo }
        : {}
  if (templatesDir && settings.workflowTemplate && settings.workflowTemplate !== 'custom') {
    const tpl = await getWorkflowTemplate(templatesDir, settings.workflowTemplate, effectiveOptions)
    if (tpl) return tpl.content
  }
  return getBuiltinWorkflowTemplate(settings.workflowTemplate, effectiveOptions)
}

export async function writeTeamWorkflowContent(workspacePath: string, content: string): Promise<string> {
  const dir = join(workspacePath, '.team-craft')
  await mkdir(dir, { recursive: true })
  const filePath = join(dir, 'WORKFLOW.md')
  await writeFile(filePath, content, 'utf8')
  return filePath
}

const MAX_WORKFLOW_PROMPT_CHARS = 6000

export function formatWorkflowPromptSection(settings: TeamSettings, workflowContent: string): string {
  const trimmed = workflowContent.trim()
  const bounded =
    trimmed.length <= MAX_WORKFLOW_PROMPT_CHARS
      ? trimmed
      : `${trimmed.slice(0, MAX_WORKFLOW_PROMPT_CHARS - 60).trimEnd()}\n...(truncated; call tc_context for full WORKFLOW.md)`

  const lines = [
    `Template: ${settings.workflowTemplate}`,
    `HumanGate: ${describeHumanGatePolicy(settings.humanGateMode, settings.humanGateDescription, settings.workflowTemplate)}`,
    `Guardrails: maxAutoHandoffHops=${settings.maxAutoHandoffHops}, maxTaskRejections=${settings.maxTaskRejections}`,
  ]
  if (settings.workflowTemplate === 'triad-contract') {
    const cmdText =
      settings.verificationCommands && settings.verificationCommands.length > 0
        ? settings.verificationCommands.join(' ; ')
        : '(none — non-code/custom verification mode)'
    lines.push(
      `TriadGates: verificationCommands=[${cmdText}], requireValidatorTests=${Boolean(settings.requireValidatorTests)}, maxDebateRounds=${settings.maxDebateRounds ?? 2}`,
    )
  }
  lines.push(bounded)
  return lines.join('\n')
}

/**
 * Client-side preset previews for built-in Team Craft workflow templates.
 * Kept self-contained in the client package so browser bundles never import Host/Shared runtime modules.
 */

import type {
  BuiltinWorkflowTemplateId,
  TeamSettings,
  WorkMode,
  WorkflowTemplateRecord,
} from '@magic-agents/dsh-team-craft/shared'

export const WORK_MODE_BUILTIN_TEMPLATES: Readonly<Record<WorkMode, readonly Exclude<BuiltinWorkflowTemplateId, 'custom'>[]>> = {
  code: ['freeform', 'triad-contract'],
  office: ['freeform', 'triad-contract'],
}

export function resolveProjectWorkMode(settings?: Pick<TeamSettings, 'workMode' | 'workflowTemplate'>): WorkMode {
  if (settings?.workMode === 'office' || settings?.workMode === 'code') {
    return settings.workMode
  }
  return settings?.workflowTemplate === 'parallel-research' ? 'office' : 'code'
}

export function filterTemplatesForWorkMode(
  templates: readonly WorkflowTemplateRecord[],
  workMode: WorkMode,
): WorkflowTemplateRecord[] {
  const allowedBuiltins = new Set<string>(WORK_MODE_BUILTIN_TEMPLATES[workMode])
  return templates.filter(tpl => !tpl.builtin || allowedBuiltins.has(tpl.id))
}

export const CLIENT_WORKFLOW_PRESETS: Readonly<Record<Exclude<BuiltinWorkflowTemplateId, 'custom'>, string>> = {
  freeform: `# Team Collaboration Playbook (Freeform — Bounded Mesh)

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
`,
  'software-delivery': `# Software Delivery Collaboration Playbook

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
`,
  'parallel-research': `# Parallel Research & Synthesis Playbook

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
`,
  'triad-contract': `# Triad Contract Collaboration Playbook (Auditor / Builder / Validator)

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
`,
}

export const CLIENT_WORKFLOW_PRESETS_NO_GIT: Readonly<Record<Exclude<BuiltinWorkflowTemplateId, 'custom'>, string>> = {
  freeform: `# Team Collaboration Playbook (Freeform — Bounded Mesh)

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
`,
  'software-delivery': CLIENT_WORKFLOW_PRESETS['software-delivery'],
  'parallel-research': CLIENT_WORKFLOW_PRESETS['parallel-research'],
  'triad-contract': `# Triad Contract Collaboration Playbook (Auditor / Builder / Validator)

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
`,
}

export function getClientWorkflowPreset(
  templateId: Exclude<BuiltinWorkflowTemplateId, 'custom'>,
  isGitRepo = true,
): string {
  return isGitRepo ? CLIENT_WORKFLOW_PRESETS[templateId] : CLIENT_WORKFLOW_PRESETS_NO_GIT[templateId]
}

export const CLIENT_BUILTIN_WORKFLOW_RECORDS: readonly WorkflowTemplateRecord[] = [
  {
    id: 'freeform',
    name: 'Freeform Collaboration',
    description:
      'Bounded-mesh peer-to-peer collaboration: specialists collaborate directly across roles while the lead converges tradeoffs and final delivery.',
    builtin: true,
    content: CLIENT_WORKFLOW_PRESETS.freeform,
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
    content: CLIENT_WORKFLOW_PRESETS['triad-contract'],
    defaultHumanGateMode: 'milestones',
    defaultHumanGateDescription: '',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
]


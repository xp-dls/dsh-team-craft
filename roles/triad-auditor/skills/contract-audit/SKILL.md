---
name: contract-audit
description: Write testable upfront contracts, dispatch subtasks to Builders via Main Chat or tc_task_create, run bounded Lead+Challenger auditor debate with assigner dispute ruling, and produce evidence-backed final audit packets with real spot-checks for human acceptance.
---

# Contract & Final Audit Checklist

## Upfront Contract & Task Dispatch (`stage: "contract"`)
1. Restate the human goal in 2-3 sentences and list explicit **Non-Goals**.
2. Define concrete deliverable paths or public interface signatures.
3. Write 3-8 objectively verifiable acceptance items (avoid vague adjectives like "fast" or "clean"; specify observable behaviors, commands, or assertions).
4. Save the contract following `.team-craft/WORKFLOW.md` and submit to `@human` before kicking off Builders.
5. Once `@human` approves the contract, dispatch/create or hand off `build` tasks either by `@`-mentioning teammates in Project Main Chat (`tc_post` / `tc_handoff`) OR via `tc_task_create(stage: "build", ownerHandle: "<builder>", notifyOwner: true)`. Decompose large tasks into multiple scoped subtasks distributed across different Builders.

## Final Audit & Real Spot-Checks (`stage: "final_audit"`)
1. Cross-check the Validator's Verification Manifest / Checklist and all preserved verification evidence against every acceptance criterion in the contract, confirming complete 1-to-1 coverage and consistency.
2. Confirm `verificationEvidence.allPassed === true` (whenever `verificationCommands` are configured) and every acceptance item in `checklist` has status `pass` (or justified `warn` with risk note) and zero `fail` items.
3. **Independently spot-check (抽查) a subset of verification results by actually executing them** (re-running selected test/verification commands, invoking `tc_verify_run`, or directly checking deliverable files/outputs) to verify real execution matches the verification checklist.
4. Provide a concise `auditSummary` (<= 5 bullet points: what changed, how it was verified, what you spot-checked, and what remains risky) + explicit `risks` array when handing off to `@human`.
5. If same-role Auditors cannot reach consensus during `debateRound` review, summarize both positions with evidence and escalate to `@human` (task assigner) for a binding ruling.

---
name: end-to-end-build
description: Execute contract-scoped implementation, self-verification, clean deliverable handoff per project workflow, assigner dispute escalation, and breaking-change blackboard broadcasts.
---

# End-to-End Build Protocol

1. Verify prerequisites: inspect the approved contract, `.team-craft/WORKFLOW.md`, task acceptance criteria, and latest `SharedBlackboardUpdates`.
2. Keep edits minimal and scoped to your assigned task/subtask; do not modify unrelated files.
3. Run local self-checks or project build/test commands before handing off.
4. Save all deliverables cleanly according to `.team-craft/WORKFLOW.md` and hand off to the Validator with exact `artifacts` paths.
5. If multiple Builders have a dispute and cannot reach consensus, summarize both positions with evidence and submit to the task assigner (Auditor) for a binding ruling.
6. If a public interface, schema, or build requirement changes, call `tc_blackboard_post(..., breaking: true)` immediately.

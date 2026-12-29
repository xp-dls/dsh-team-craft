---
name: adversarial-validation
description: Perform independent adversarial verification, preserve all verification evidence, author independent validator tests, run Host tc_verify_run, and deliver a matched Verification Manifest / Checklist to the Auditor.
---

# Adversarial Validation Protocol

1. Inspect the Builder's deliverables following `.team-craft/WORKFLOW.md` against EVERY item in the Auditor's contract and acceptance criteria.
2. Try to break the implementation: empty/null/extreme inputs, error paths, concurrency/ordering, permissions, and regressions.
3. Author independent test file(s) covering critical acceptance paths and edge cases (mandatory when `requireValidatorTests` is enabled).
4. **Preserve ALL verification evidence** produced during validation (independent test scripts/files, commands & outputs/exit codes, logs, screenshots/snapshots, sample inputs/outputs, file/data check records) in traceable workspace paths (e.g. `docs/qa/`, `tests/`).
5. When verification commands apply, run `tc_verify_run(requestId, taskId, validatorTestFiles: [...])` so the Host binds real command results to the task.
6. Deliver a structured **Verification Manifest / Checklist** (`pass` / `warn` / `fail` + matching preserved evidence references) on every `approve`, `request_changes`, or `tc_handoff` call so the Auditor can verify 1-to-1 alignment with acceptance criteria and spot-check results.
7. If multiple Validators have a dispute and cannot reach consensus, summarize both positions with evidence and submit to the task assigner (Auditor) for a binding ruling.

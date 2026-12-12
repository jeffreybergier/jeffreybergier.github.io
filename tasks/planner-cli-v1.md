# Planner CLI V1 implementation

Contract: `docs/planner-cli-v1.md`, including the user's approved expansion to
to-dos and full timed/all-day scheduling.

Build order: parser/storage fixture tests → repository CLI and shared encrypted
file helpers → secure launcher tests/integration → README and planner skill →
full checks, read-only real smoke test, review, focused commits.

- [x] Reproduce missing structured CLI behavior with failing encrypted-fixture tests.
- [x] Implement day reads, daily-slot set/update/delete, and verified JSON results.
- [x] Implement ordinary-event CRUD, date moves, end times, and explicit all-day conversions.
- [x] Implement to-do CRUD, difficulty/due-date changes, completion/reopening.
- [x] Preserve legacy maintenance commands and share file-integrity/replacement helpers.
- [x] Test invalid inputs, missing entries, wrong credentials/schema, no-ops, rollback,
      replacement failure, and private-error redaction.
- [x] Extend chezmoi launcher; test literal argument forwarding, help/preflight,
      credential failures, locking, fixed service description, and legacy commands.
- [x] Document examples and safety rules in README, CLI contract, and planner skill.
- [x] Apply only the two managed targets and log the configuration change.
- [x] Run full planner tests, launcher tests, both-profile rendering, and diff checks.
- [x] Read-only real launcher smoke test; check unchanged ciphertext and journal privacy.
- [x] Review final diffs and commit only task-owned files in each repository.

Verification: 31 planner tests, 4 isolated launcher tests, both-profile rendering,
Jekyll build through Podman Compose, and real read/legacy-verify smoke checks.
The real ciphertext hash was unchanged. Journal lifecycle messages were present,
without private record fields. A mutation test in an isolated copy inverted the
no-op guard and was caught by the slot regression test. Final review covered
correctness, readability, architecture, security, and performance; no unresolved
blocking findings.

No schema migration, new dependencies, automatic publication, or mutation of the
real planner database is part of implementation verification.

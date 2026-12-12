# Planner CLI — V1 specification

## Objective

Let a local coding model read and change planner entries without writing SQL,
handling credentials, converting Japan time to UTC, or building verification
scripts. Extend the existing `planner-update` entry point; retain its advanced
`verify`, `edit`, and `rotate-demo` commands for compatibility.

This specification records the CLI design discussed and approved in conversation.
The command details and acceptance criteria below are the implementation contract.

## Scope and command contract

All dates are explicit ISO calendar dates (`YYYY-MM-DD`). All CLI times are
24-hour Japan time (`HH:MM`, Asia/Tokyo). No relative-date interpretation occurs
inside the CLI. Output is JSON, including an `ok` field; `--help` is plain text.

```sh
planner-update --help
planner-update day 2026-12-13
planner-update slot set 2026-12-13 lunch --title 'そば' --time 14:30 --confirmed
planner-update slot update 2026-12-13 dinner --time 19:30
planner-update slot update 2026-12-13 dinner --unconfirmed
planner-update slot update 2026-12-13 lunch --clear-time
planner-update slot delete 2026-12-13 lunch
planner-update event add 2026-12-13 --title 'Appointment' --time 15:00 --unconfirmed
planner-update event update 42 --time 16:00
planner-update event delete 42
```

- Daily slots are `work_departure`, `lunch`, and `dinner`. They are addressed by
  date and kind, never by a guessed row ID.
- `day` returns the three named slots (missing ones are `null`) and ordinary
  events with stable IDs, titles, confirmation states, Japan-local times, and
  saved details. It is read-only and must not rewrite ciphertext.
- `slot set` creates or updates a slot. It requires `--title`. New entries also
  require an explicit `--confirmed` or `--unconfirmed`; existing entries retain
  their confirmation state if neither is supplied.
- `slot update` requires an existing slot. `event update` and `event delete`
  require an existing ordinary event ID, not a daily slot's ID. A missing entry
  is an actionable error, never a silent success.
- `event add` creates an ordinary event, requiring a date, title, and explicit
  confirmation state. A start time is optional.
- Updates preserve all omitted fields. Supported optional fields are `--title`,
  `--time`, `--location`, `--notes`, `--confirmed`, and `--unconfirmed`.
  `--clear-time`, `--clear-location`, and `--clear-notes` explicitly remove values.
  Empty titles, duplicate flags, unknown flags, conflicting options, invalid
  dates/times/IDs, and empty updates are rejected before credential retrieval
  when possible.
- Date changes, end-time edits, and all-day-range edits are deferred. Reject a
  start-time change if existing end/range data would become inconsistent; do not
  discard existing fields to make the operation succeed.
- Deletes require a precise date/kind or event ID. There is no bulk delete.
- Each mutation returns `changed`, the saved entry (or the deleted entry), and
  Japan-local time metadata. Validate the resulting row after mutation. A no-op
  returns `changed: false` without replacing the encrypted file.
- Expected failures return nonzero with a concise, useful error. Never include
  credentials, raw SQL, raw database dumps, or internal exceptions in errors.

Example successful mutation result:

```json
{"ok":true,"changed":true,"entry":{"id":42,"date":"2026-12-13","kind":"lunch","title":"そば","time":"14:30","timezone":"Asia/Tokyo","confirmed":true}}
```

## Implementation boundaries

- `scripts/planner.js`: command parsing, help, structured output, and CLI entry.
- `scripts/planner_store.js`: parameterized reads/mutations, local-time conversion,
  transactions, and postcondition checks for V3 databases.
- Share existing encryption, integrity checking, and atomic replacement behavior
  with `scripts/update_planner.js`; do not create a divergent crypto implementation.
- `~/.local/bin/planner-update`: retain systemd, 1Password, stdin credential
  delivery, and operation locking. Forward structured commands without shell
  evaluation. Help/argument errors must work without retrieving credentials.
- Edit the launcher and planner skill through their chezmoi source paths, then
  preview and apply only those targets. Repository scripts must have no systemd
  or 1Password dependency and remain testable with fictional credentials.
- Private results must reach the invoking terminal without persistence in the
  systemd journal. Do not write plaintext database copies or credential files.
- Reject unsupported database versions without modifying ciphertext. Preserve
  legacy updater commands and encrypted format; no schema migration is needed.
- No automatic commit, push, or deployment inside the CLI. The coding agent
  follows the existing commit workflow and explicitly reports publication state.

## Documentation

Update the website README and the existing `planner` skill (the skill serving
`jeffreybergier.github.io`). The normal recipe is: read the day, use a structured
command with an explicit date, inspect the returned saved entry, commit only the
encrypted data file, and report whether it was published. SQL remains an advanced
maintenance escape hatch, not the default recipe. Log the launcher change and
its rationale in `~/CONFIG.md`.

## Style and dependencies

Use the repository's CommonJS JavaScript style, Node built-ins, existing sql.js,
and parameterized SQLite queries. Add no dependencies. Keep parsing and storage
behavior separately testable. Never construct SQL from model-provided strings.

## Verification commands

```sh
node --test scripts/test_planner*.cjs
git diff --check
# Run from ~/.local/share/chezmoi after changing managed source:
bash profile-tests/render.sh
```

Use the existing Podman Compose service for a Jekyll build if source changes
require it. Validate launcher shell syntax and test the launcher with stubs or
fictional data before a real read-only `planner-update day` smoke check.

## Acceptance criteria and implementation order

1. Write failing tests for parsing, dates/times, explicit confirmation, missing
   entries, field preservation, no-ops, and day reads.
2. Implement the repository CLI/store and cover successful and failed operations
   against encrypted fictional fixtures. Test all slot commands and ordinary
   event add/update/delete, duplicate slots, Unicode and quotes, atomic failure,
   wrong credentials, unchanged ciphertext on reads/no-ops/failures, and UTC/Japan
   date boundaries. Run existing planner tests as regression coverage.
3. Extend the secure launcher through chezmoi. Verify argument forwarding, early
   help/errors, locking, and the absence of private output in service logs.
4. Update README, skill, and configuration log; run checks and review the diff.
5. Commit focused changes separately in the website and chezmoi repositories.
   Leave the real planner data unchanged during implementation and verification.

## Deferred

To-do CRUD, natural-language date parsing, generic SQL reads, bulk mutations,
rescheduling dates, end-time/all-day-range editing, automatic publishing, and a
new agent framework are not needed for the meal/work-slot workflow.

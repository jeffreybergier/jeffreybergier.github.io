# Planner CLI — V1

## Objective and scope

Provide an easy, deterministic interface for models to read and change daily
slots, ordinary events, and to-dos without SQL, UTC conversion, or credential
handling. Includes complete timed and all-day scheduling, not only meal slots.
The existing `verify`, `edit`, and `rotate-demo` commands remain available.

## Command contract

`planner-update --help` lists the complete interface. Dates are explicit calendar
dates (`YYYY-MM-DD`, years 1900–9998); times are 24-hour Japan times (`HH:MM`,
Asia/Tokyo). There is no natural-language date interpretation. Commands return
JSON with `ok`; mutations also return `changed` and the saved/deleted `entry`.
Expected CLI failures produce actionable JSON on stderr and a nonzero exit.
Launcher/credential/locking failures can produce plain stderr diagnostics.
Help is plain text and does not access credentials.

```sh
planner-update day 2026-12-13
planner-update slot set 2026-12-13 lunch --title 'そば' --time 14:30 --confirmed
planner-update slot add 2026-12-13 meal_planning --title 'Prepare pickles' --unconfirmed
planner-update slot update 10 --time 19:30
planner-update slot delete 10

planner-update event add 2026-12-13 --title 'Appointment' --time 15:00 --end-time 16:00 --unconfirmed
planner-update event update 42 --date 2026-12-14 --time 16:00 --end-time 17:00
planner-update event update 42 --all-day --through 2026-12-16
planner-update event update 42 --timed --time 10:00 --end-time 11:00
planner-update event delete 42

planner-update todo list --status open
planner-update todo add --title 'Buy soba' --due 2026-12-13 --difficulty med
planner-update todo update 7 --notes 'Shopping list' --clear-due
planner-update todo complete 7
planner-update todo reopen 7
planner-update todo delete 7
```

### Daily slots

- Kinds: `work_departure`, `lunch`, `meal_planning`, `dinner`. Several entries can share a date/kind. Add by date/kind; update and delete by ID from a read.
- `add` creates a fresh entry and upgrades the schema if needed. `set` creates or updates only when unambiguous. Legacy update/delete by date/kind works only for exactly one match. See [meal planning](planner-meals.md) for week patches.
- `set` requires a title. New entries require `--confirmed` or `--unconfirmed`.
  Existing entries retain confirmation if neither is supplied.
- Optional editable fields: title, time, end time/date, location, notes,
  confirmation. Omitted fields remain unchanged.

### Events and scheduling

- Ordinary events are addressed by stable numeric IDs; event commands cannot
  edit or delete daily slots by ID. `event update ID --as-meal-planning` moves a known ordinary event into the planning column.
- `event add` requires a date, title, and explicit confirmation state. It accepts
  the same optional fields as slots, plus all-day scheduling.
- `event update --date` moves an event, retaining its local times and duration
  unless additional end/start options override them.
- `--end-time` normally uses the current saved end date, or the entry date for a
  new end. `--end-date` explicitly handles overnight or multi-day timed events.
- `--all-day --through DATE` converts an entry to an all-day range. `--through`
  is inclusive; the database's exclusive end date is an internal detail.
  Without `--through`, new all-day entries cover one day and existing all-day
  entries retain their range. Editing `--through` alone is valid for an already
  all-day event.
- `--timed --time HH:MM` explicitly converts an all-day event back to timed,
  removing the old all-day range. A bare time change on an all-day entry fails.
- `--clear-end` removes a timed end. `--clear-time` produces an untimed entry;
  it also requires `--clear-end` if a timed end exists. All-day type changes
  must use the explicit conversion flags.
- `--clear-location` and `--clear-notes` remove optional text values. An empty
  title, contradictory flags, invalid date/time, or end before start fails.

### Reads and to-dos

- `day` returns an array per daily column (empty when none), plus ordinary events
  occupying that date, including overlapping timed/all-day ranges. In a column, timed entries
  precede untimed entries. In the ordinary-event list, all-day and untimed entries come first.
- Entries include original timestamps and convenient Japan-local time fields.
- To-dos support title, notes, due date, and difficulty (`low`, `med`, `hard`;
  default `med`). Use `--clear-due` and `--clear-notes` to remove values.
- `todo list` defaults to all tasks; `--status open|completed|all` filters them.
  `complete` stamps completion once, `reopen` removes it. Repeating either is a
  no-op. CRUD and completion commands verify the affected entry.

## Architecture and security boundaries

- `scripts/planner.js`: parsing, preflight validation, help, JSON output.
- `scripts/planner_store.js`: parameterized reads/mutations, date/time conversion,
  saved-entry verification. The CLI reads V3 through V6; adding multi-entry slots or applying a changing meal patch can upgrade the schema to V6.
- `scripts/planner_file.js`: in-memory transactions, shared integrity checks and
  atomic replacement. Uses the existing encryption implementation; no new format.
- `scripts/update_planner.js`: retains legacy maintenance operations, sharing
  integrity/replacement helpers with the CLI.
- `~/.local/bin/planner-update`: secure systemd/1Password bridge. Credentials
  arrive on stdin; all operations use the existing lock. Preflight/help do not
  retrieve credentials. Fixed service description avoids logging private command
  arguments; `--pipe` sends result data to the caller, not journald.
- Read operations, no-ops, and failed mutations leave ciphertext unchanged. A
  successful mutation is verified in memory and after encryption before rename.
  No plaintext database or credential files are created.
- Raw internal errors, SQL, passphrases, and record values are never included in
  error messages. Normal command results intentionally include requested records.
- No automatic commit, push, or deployment. Agent documentation distinguishes
  local updates from publication.

## Project style and checks

Use CommonJS JavaScript, Node built-ins, and existing sql.js. No new dependencies.
Model-controlled values are bound parameters; SQL identifiers are fixed in code.

```sh
node --test scripts/test_planner*.cjs
git diff --check
# From ~/.local/share/chezmoi:
node --test profile-tests/planner-update.cjs
bash -n dot_local/bin/executable_planner-update
bash profile-tests/render.sh
```

Use fictional encrypted fixtures for all mutation tests. Cover parsing, dates,
time zones and boundaries, field preservation, missing entries, confirmations,
slot uniqueness, type conversions, range validation, to-do completion, no-ops,
rollback and atomic replacement failures, invalid credentials/schema, and redacted
errors. Launcher tests stub the service/credential transport and check literal
argument forwarding, help/preflight, locks, credentials, and legacy commands.
A real launcher smoke test is read-only, with ciphertext hash comparison and a
journal privacy check.

## Delivery and boundaries

Implementation order: failing tests → repository CLI/store → secure launcher →
README and planner skill → checks/review → focused commits in both repositories.
Launcher and skill edits go through chezmoi source, diff, and per-target apply;
record the launcher configuration change in `~/CONFIG.md`. Keep real planner
contents unchanged while implementing and testing.

Deferred: natural-language dates, bulk mutations, generic SQL reads, automatic
publishing, and a new agent framework. To-do CRUD and complete scheduling are
included in this V1 per the user's scope clarification.

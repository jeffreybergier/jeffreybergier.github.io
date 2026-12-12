# Spec: KumaUsa Planner — V1

Status: implemented

## Objective

Replace the unlocked page's demo table dump with a read-only agenda and to-do list. Keep the existing password prompt, encrypted SQLite format, and unattended updater. Develop and preview with fictional data only.

## SQLite schema

| Table | Fields |
| --- | --- |
| `events` | `id` integer primary key; `title` required text; `location`, `notes` optional text; `starts_at_utc`, `ends_at_utc` for timed events; `start_date`, `end_date_exclusive` for all-day events; `confirmed` boolean, stored as `0` (prospective, default) or `1` (confirmed). |
| `todos` | `id` integer primary key; `title` required text; `notes` optional text; `due_date` optional local calendar date; `completed_at_utc` nullable (null means open); `difficulty` required text constrained to `low`, `med`, or `hard` (default `med`). |

Both tables have required `created_at_utc` and `updated_at_utc` timestamps. SQLite sets both on insert and refreshes only `updated_at_utc` when a row is edited, including when a to-do is marked complete. The agenda and to-do list do not display these metadata fields in V1.

An event uses exactly one pair of start/end fields, with end after start. Store UTC timestamps as `YYYY-MM-DDTHH:MM:SSZ` and calendar dates as `YYYY-MM-DD`. The exclusive end of a one-day event is the next date. A date-only event or deadline must not move across midnight when viewed in another time zone. Reject blank titles and mixed or incomplete event ranges. Use `PRAGMA user_version = 1` to identify the schema; preserve the existing encryption envelope version.

## Unlocked UI

- **Agenda:** Group upcoming and in-progress events by date; put all-day events first, then timed events in start order. Put past events in a collapsed **Completed events** section, grouped by the last day of each event, newest date first. A past event keeps its Confirmed or Prospective label. Display a date range for multi-day events. Format timed events in the browser's time zone and show the zone near the heading.
- **To-dos:** Show open items first, with overdue dates labeled and undated items after dated items. Show difficulty as a text badge (Low, Med, or Hard) without changing date sort order. Put completed items in a collapsed, expandable section. Do not display controls that imply the page can edit the database.
- Stack the two sections on narrow screens. Use semantic lists, headings, and text labels; show useful empty states. Display an actionable message if the database schema is unsupported.
- **Unlock:** Mount the passphrase form only in a secure HTTPS context, or on trusted loopback for development. Otherwise offer an HTTPS link. This is a client-side guard, not an HTTP redirect or protection against a modified HTTP page.

## Implementation and verification

- Keep the Jekyll page in `source/unlisted/planner.html` and the client-side logic in `source/assets/js/`; use the existing sql.js/WebCrypto dependency and render database strings as text, not HTML.
- Add versioned schema SQL and a clearly fictional fixture under `scripts/`. Use the existing `~/.local/bin/planner-update edit` workflow to seed the encrypted demo blob. Do not commit a plaintext database, actual private data, or credentials.
- Run `node --test scripts/test_planner*.cjs`. Cover valid and invalid event ranges, UTC events crossing local midnight, multi-day all-day events, confirmed/prospective events, overdue/undated/completed tasks, valid/default/invalid difficulty, creation and update timestamps on both tables, missing/empty tables, and the existing encryption checks.
- Build Jekyll per `source/AGENTS.md`. Preview with `podman compose up serve` at `http://localhost:9090/unlisted/planner.html`: verify desktop and narrow layouts, successful unlock and fake content, and no agenda or task content on a wrong passphrase.

## Boundaries

- Always: keep encryption and the updater compatible; use fake fixture data only; verify before replacing the encrypted asset.
- Ask first: import real data, add dependencies, or publish the site.
- Deferred: month grid, recurrence, reminders, sync, and in-browser editing.

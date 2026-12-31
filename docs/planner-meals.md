# Planner meals (V6)

The calendar is read-only in the browser. It shows today in Japan, the previous 6 days, and the next 21 days by default. Use **以降の日付を表示** to see scheduled dates beyond that window. **Meal planning**, between Lunch and Dinner, shows saved, dated tasks such as pickle prep, extra shopping, and order or delivery reminders. Empty planning cells are neutral; unconfirmed entries for today or later show in red with a `未確定` label. All daily columns can show multiple entries, timed first, and all entries appear in the event list. Any entry with notes has a triangle that expands an indented panel directly below it in that list. A daily-column control opens and closes the same panel. Notes are plain text with clickable `http://` and `https://` URLs. Entries without notes have no triangle.

`events` is the only calendar table. `meal_planning` is an event kind, not a separate table. There is no weekly record and no generated reminder schedule. A week is a Monday–Sunday JST read of the calendar. An agent can use the household rhythm to propose dates, but only saved entries are rendered.

## Local test mode

```sh
node scripts/planner_preview.js
# Open http://127.0.0.1:9091/ (Ctrl-C stops the server).
node --test scripts/test_planner*.cjs
```

The loopback-only server shares the production renderer and generates fictional SQLite bytes in memory by default. It doesn't need credentials. Its loader is outside `source/`; it isn't part of the Pages artifact. Restart after editing scripts or CSS.

For an authorized preview of real calendar entries, run this on refAInery:

```sh
planner-update preview
# Optional: inclusive date range (1–31 days), plus one or more draft meal patches.
planner-update preview 2027-01-03 2027-01-17 --meal-week 2027-01-04 /absolute/private/plan.json
```

The wrapper opens the encrypted database in memory in one short-lived systemd service. The browser server receives only the selected calendar snapshot (not credentials, the full database, or to-dos), and creates test SQLite in memory. It prints a private loopback URL on a free port. Open it locally; Ctrl-C stops the preview and its URL expires. Neither command writes plaintext SQLite to disk. Do not forward or publish this URL or its data. Promote only reviewed edits through the secure updater; never promote the cropped test copy.

## Reading and editing on refAInery

```sh
planner-update day 2027-01-03
planner-update slot add 2027-01-03 meal_planning --title 'Make tsukemono for next week' --unconfirmed
planner-update slot update ID --time 17:00
planner-update slot delete ID
planner-update event update ID --as-meal-planning  # give an existing reminder a place in the Meal planning column
planner-update meal week 2027-01-04
planner-update meal preview 2027-01-04 /absolute/private/plan.json
planner-update meal apply 2027-01-04 /absolute/private/plan.json
```

`day.slots` has one **array** per kind, possibly empty. `slot add` always creates. Legacy `slot set DATE KIND` can create or update a single match; legacy `slot update/delete DATE KIND` works only when there is exactly one match. Use IDs from a read; never guess. Confirmation means the entry is confirmed, not that a shopping task is complete or that dinner was eaten.

### Batch JSON example (fictional)

```json
{
  "planning": [
    {"date": "2027-01-03", "title": "Make tsukemono · みょうが＆キャベツ", "confirmed": false},
    {"date": "2027-01-05", "title": "Coop delivery", "confirmed": true}
  ],
  "dinners": [
    {
      "date": "2027-01-05",
      "title": "八宝菜",
      "time": "19:30",
      "confirmed": false,
      "notes": "漬物：みょうが＆キャベツ\n味噌汁：玉ねぎ・ニラ・あさり\n冷奴。卵はコンビニで。"
    }
  ]
}
```

- `planning` entries belong on the actual date (within the target week or the preceding week). Explicit new entries require `date`, `title`, and `confirmed`; `time` and `notes` are optional. A sole existing entry with the same date and title is updated. To reuse or edit an existing entry, give `id` and its date; an ordinary event identified this way is reclassified without duplication. Verify the store's actual order cutoff and package use-by before recording either as confirmed.
- `dinners` entries use the same simple fields and must fall within the target week. Use `id` when there are multiple dinners. Omit `title`, `time`, or `confirmed` to keep an existing value. For a missing slot supply a title and explicit confirmation. Use `slot add` to create additional dinners on the same date.
- The only notes field is `notes`, a plain string. Omit it to preserve existing text, or use `null` to clear it. If adding to an existing note, read it and include the original text in the replacement. Clearing notes never removes the dinner; use `slot delete ID` for that. Write shopping and meal outcomes as text, or save a separate dated `meal_planning` entry for a shopping errand.
- Keep plan JSON private and outside the checkout. `meal preview` returns `wouldChange` and the proposed result without saving. The response includes `planningEntries` so entries in the preceding week can also be reviewed. `meal apply` is atomic. All changing writes through `planner-update` automatically re-encrypt and verify the database in systemd; reads, previews, and no-ops don't rewrite ciphertext. Run `planner-update verify` before staging a data-only change. There is no manual decrypt/re-encrypt step.

### Migrating the database and the spreadsheet

A first changing batch or `slot add` upgrades V3–V5 to V6. V4's explicitly stored reminders are preserved as dated planning entries; saved weekly notes, batch names, and shopping are preserved in a Monday reference entry. Generated defaults are not migrated. V6 appends readable lines from earlier dinner payloads to existing notes (including recipe URLs), then drops `meal_json`. Existing entry IDs and confirmation flags stay intact. The browser can still read the older schema. Ship a V6-compatible reader with or before a V6 database.

For a one-time spreadsheet cutover, compare a fresh private export to the calendar and stage dated patches. Keep newer entries when the sources disagree; don't add home-cooked details to a restaurant or party. Don't mark a cart ordered or a historical meal eaten without evidence. Verify the patches in the test copy, then apply only approved changes. Leave stock, order history, and non-meal `Main` data in the archive. No ongoing sync.

## Publish guard

Install the tracked hook once per checkout with `git config --local core.hooksPath .githooks`. If the checkout already uses custom hooks, chain `node scripts/validate_planner_commit.js` into the existing pre-commit hook instead. The guard checks the **staged Git index**, requires the encrypted envelope at the canonical path, and rejects staged SQLite databases and sidecars. Don't bypass the hook.

Run `node scripts/validate_planner_publish.js --source-only` and, after a normal Jekyll build, `node scripts/validate_planner_publish.js --site source/_site`. Actions runs both checks and rechecks the downloaded artifact before deployment. These checks reject accidental plaintext disclosure; without a password, they don't authenticate AES-GCM ciphertext. `planner-update verify` does that locally. CI needs no production key, and a deploy failure cannot retract a Git push.

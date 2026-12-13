# Planner meals (V6)

The calendar is read-only in the browser. **Meal planning**, between Lunch and Dinner, shows saved, dated tasks such as pickle prep, extra shopping, and order or delivery reminders. Empty planning cells are neutral, and planning entries do not appear in the audit below the day. All daily columns can show multiple entries, timed first. Any entry with notes has a triangle that expands an indented notes panel directly below the event in the audit, or below the item in its column if it has no audit entry. Both controls open and close the same panel. Notes are plain text with clickable `http://` and `https://` URLs. Entries without notes have no triangle.

`events` is the only calendar table. `meal_planning` is an event kind, not a separate table. There is no weekly record and no generated reminder schedule. A week is a Monday–Sunday JST read of the calendar. An agent can use the household rhythm to propose dates, but only saved entries are rendered.

## Local test mode

```sh
node scripts/planner_preview.js
# Open http://127.0.0.1:9091/ (Ctrl-C stops the server).
node --test scripts/test_planner*.cjs
```

The loopback-only server shares the production renderer and generates fictional SQLite bytes in memory by default. It doesn't need credentials. Its loader is outside `source/`; it isn't part of the Pages artifact. Restart after editing scripts or CSS.

For an explicitly authorized private test copy, pipe a small range of successful `day` responses from refAInery to the preview process, one per line. Add `--meal-week MONDAY /absolute/private/plan.json` for each draft to apply only to the copy:

```sh
(
  calendar=$(for day in 2027-01-03 2027-01-04 2027-01-05; do planner-update day "$day" || exit; done) || exit
  printf '%s\n' "$calendar" | node scripts/planner_preview.js --calendar-stdin --meal-week 2027-01-04 /absolute/private/plan.json
)
```

Open the private URL printed on port 9092. It grants access for the server's lifetime; keep it local. Do not bind or forward the server to the network, save the plaintext SQLite, share captures, or send it to CI. It contains only the supplied calendar days, not the full planner or its to-dos. Promote only reviewed changes through the secure updater, never the cropped test copy.

## Reading and editing on refAInery

```sh
planner-update day 2027-01-03
planner-update slot add 2027-01-03 meal_planning --title 'Make tsukemono for next week' --unconfirmed
planner-update slot update ID --time 17:00
planner-update slot delete ID
planner-update event update ID --as-meal-planning  # move a known existing reminder out of the audit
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
- Keep plan JSON private and outside the checkout. `preview` returns `wouldChange` and the proposed result without saving. The response includes `planningEntries` so entries in the preceding week can also be reviewed. `apply` is atomic within each patch; reads, previews, and no-ops don't rewrite ciphertext.

### Migrating the database and the spreadsheet

A first changing batch or `slot add` upgrades V3–V5 to V6. V4's explicitly stored reminders are preserved as dated planning entries; saved weekly notes, batch names, and shopping are preserved in a Monday reference entry. Generated defaults are not migrated. V6 appends readable lines from earlier dinner payloads to existing notes (including recipe URLs), then drops `meal_json`. Existing entry IDs and confirmation flags stay intact. The browser can still read the older schema. Ship a V6-compatible reader with or before a V6 database.

For a one-time spreadsheet cutover, compare a fresh private export to the calendar and stage dated patches. Keep newer entries when the sources disagree; don't add home-cooked details to a restaurant or party. Don't mark a cart ordered or a historical meal eaten without evidence. Verify the patches in the test copy, then apply only approved changes. Leave stock, order history, and non-meal `Main` data in the archive. No ongoing sync.

## Publish guard

Run `node scripts/validate_planner_publish.js --source-only` and, after a normal Jekyll build, `node scripts/validate_planner_publish.js --site source/_site`. This checks format and the exact built artifact, not AES-GCM authenticity. Run before pushing; rejecting a deploy cannot retract a Git push. CI needs no production key.

# Planner meals (V4)

The browser is read-only. The existing Dinner column shows one slot per date; a slot with meal details expands in the same day. Weekly reminders appear on their actual Japan dates, even when they refer to the following week. Purchasing and the iCloud calendar are separate systems.

## Local test mode

```sh
node scripts/planner_preview.js
# Open http://127.0.0.1:9091/ (Ctrl-C stops the server).
node --test scripts/test_planner*.cjs
```

This is a separate loopback server sharing the production calendar and WASM. By default it generates fictional SQLite bytes in memory, doesn't read the encrypted file, and never needs credentials. Its loader is outside `source/`; it isn't a production query parameter or a Pages artifact. Restart after editing scripts or CSS. For the full Jekyll site, see `compose.yml` and the repository README.

For an explicitly authorized preview with a small date range of real events, use the secure updater on refAInery to supply successful `day` JSON responses on stdin, one per line. For example (replace these fictional dates):

```sh
calendar=$(for day in 2027-01-04 2027-01-05; do planner-update day "$day" || exit; done) || exit
printf '%s\n' "$calendar" | node scripts/planner_preview.js --calendar-stdin
unset calendar
```

Open the private URL printed on port 9092. Add `--meal-week MONDAY /absolute/private/plan.json` to the same command for each reviewed draft week to overlay. The patch uses the same checks as `planner-update meal preview`, but modifies only the in-memory copy. Omit `dinner` when enriching an existing slot so its time, title, and confirmation are preserved. Keep the URL local; it grants access for the lifetime of the server. Do not bind this mode to the network, share captures, redirect the data into files, or enroll it in CI. The server keeps the test SQLite in memory only and the private route is not a production artifact. This is a calendar snapshot, not a backup: it contains only the supplied events and slots, not the full database or its to-dos. Apply only reviewed changes through the secure updater when promoting them; never replace the live database with the cropped preview.

## Reading and editing (refAInery)

```sh
planner-update meal week 2027-01-04
planner-update meal preview 2027-01-04 /absolute/private/path/week.json
planner-update meal apply 2027-01-04 /absolute/private/path/week.json
```

Use a Monday in JST. Keep the JSON in a private directory outside the checkout; never commit it. `preview` reports `wouldChange` and returns the proposed week without changing the encrypted file. `apply` is one transaction. The first changing apply upgrades V3 to V4; reads, previews, and no-ops don't upgrade or rewrite ciphertext. Existing readers in this checkout support both versions. Deploy that compatible reader before distributing a V4 database separately; older V3-only readers can't read V4. Existing events, to-dos, and dinner confirmations are retained.

Example patch (fictional):

```json
{
  "week": {
    "pickleBatch": "みょうが＆キャベツ",
    "notes": "Check use-by on the package.",
    "buy": ["Tofu"],
    "gates": {
      "coopDeadline": {"date": "2026-12-31", "time": "02:00"},
      "greenbeans": {"date": "2027-01-01"}
    }
  },
  "dinners": {
    "2027-01-05": {
      "dinner": {"title": "八宝菜", "time": "19:30", "confirmed": false},
      "details": {
        "pickles": "みょうが＆キャベツ",
        "soup": "玉ねぎ・ニラ・あさり",
        "side": "冷奴",
        "main": "八宝菜",
        "buy": ["Eggs from the konbini"],
        "status": "planned"
      }
    }
  }
}
```

- Every dinner key must be within the selected week. For an existing slot, omit `dinner` to keep its title, reservations, location, and notes. A new slot requires `dinner.title` and `dinner.confirmed`. To remove a dinner, use `slot delete DATE dinner`; clearing meal details never deletes its slot.
- Meal fields: `pickles`, `soup`, `side`, `main`, `buy`, `notes`, and `status` (`planned`, `eaten`, or `skipped`). Confirmation and meal status are independent. Nothing automatically marks dinner as eaten. `buy` takes a list; repeated identical entries are displayed once in the weekly shopping rollup. Use the weekly `buy` list for items not attached to a dinner.
- Omitted fields are preserved. Use `null` to clear an optional field, all `details`, or the `week` settings. `dinner.time: null` clears the slot's start and end. `buy: []` clears a shopping list.
- Gate keys: `coopDecision`, `coopDeadline`, `greenbeans`, `picklePrep`, `delivery`, `useBy`. Give a JST date and optional `HH:MM`, `null` to hide one, or `"default"` to remove an override. Defaults are Monday, Wednesday, and Saturday of the prior week, and Tuesday delivery plus one day for use-by; Greenbeans has no default. `delivery: null` also suppresses derived use-by. Change the deadline to Thursday `02:00` only when confirmed on the order page; always rely on the printed package date for food safety. The CLI shows defaults for any week; the calendar draws gates only when that week's settings are saved.

## One-time spreadsheet cutover

1. Take a fresh private export and keep it outside Git. `Main` contains non-meal scheduling and to-dos; preserve it in the archive, don't bulk import it with meal data. Leave stock and order history in the archive in V1.
2. For each week to migrate, compare `Calendar` and `Planner` to `planner-update meal week MONDAY`. Keep the live slot when plans disagree; don't attach home-cooked details to a restaurant or party. Import old meal plans as plans, not as evidence they were eaten. Gate-only and pickle-only rows need no fake Dinner entry. Treat unverified seasonal delivery dates as tentative or hide the reminder until confirmed.
3. Run `meal preview` for each private patch. After review, apply and verify each week. Open the encrypted calendar and compare the weekly shopping, actual gate dates, and existing Dinner entries. Publish only the verified ciphertext with the compatible browser code. Do not push unrelated commits.
4. Use the encrypted planner for all future meal state. Preserve the sheet as an archive, not a second source of truth; no ongoing sync. Keep recipe candidates and stable grocery workflows in the private PIM references.

## Publish guard

`node scripts/validate_planner_publish.js --source-only` and, after a normal Jekyll build, `node scripts/validate_planner_publish.js --site source/_site`. This checks format and the exact built artifact, not AES-GCM authenticity. Run before pushing; rejecting a deploy cannot retract a Git push. No production key is used or needed in CI.

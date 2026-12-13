# jeffreybergier.github.io

Jekyll source lives in `source/`.

### Open an Altivec Shell

`docker compose run --rm altivec-intelligence`

### Serve Jekyll

`podman compose up serve`

Open `http://localhost:9090`. Docker users can substitute `docker` for `podman`
in these commands.

Preview startup uses the checked-in restaurant snapshot without contacting
Tabelog. It checks installed gems first, installing only if dependencies are
missing. After an initial successful online launch, the same command works
without Wi-Fi, provided the container image and gem cache are still present.
`podman compose down` preserves the cache; `down --volumes` does not.

If restaurant names or locations are missing, startup fails promptly rather
than attempting network requests. Refresh the snapshot while online (below).
Remote restaurant images and other externally hosted browser resources still
require connectivity; this makes the local server start offline, not every
external resource available offline.

### Preview the Planner with Fictional Data

Run `node scripts/planner_preview.js`, then open `http://127.0.0.1:9091/`.
The loopback preview uses an in-memory synthetic database: no production
passphrase, database copy, or generated fixture in the checkout. For a private
copy of real calendar entries on refAInery, run `planner-update preview`.
It reads through systemd and keeps test SQLite in memory. See
[meal planning and publishing checks](docs/planner-meals.md).

### Update the Encrypted Planner

Install the checked-in pre-commit guard once per checkout (`git config --local
core.hooksPath .githooks`); if you already use custom hooks, chain
`node scripts/validate_planner_commit.js` instead. It checks staged bytes, not the
working tree. GitHub Actions separately validates the Pages build before deploy.

On refAInery, `~/.local/bin/planner-update` (managed by chezmoi) runs the CLI
through a locked one-shot user service and reads its passphrase from 1Password.
Never supply credentials on the command line or write a plaintext database.
Normal operations need **no SQL**. Dates are explicit `YYYY-MM-DD`; all times
are **24-hour Japan time**. See the [CLI contract](docs/planner-cli-v1.md).

```sh
planner-update --help
planner-update day 2027-01-04
planner-update slot set 2027-01-04 lunch --title 'そば' --time 14:30 --confirmed
planner-update slot add 2027-01-03 meal_planning --title 'Make tsukemono for next week' --unconfirmed
planner-update slot update ID --time 13:00
planner-update slot delete ID

planner-update event add 2027-01-04 --title 'Appointment' --time 15:00 --end-time 16:00 --unconfirmed
planner-update event update 42 --date 2027-01-05 --time 16:00 --end-time 17:00
planner-update event update 42 --all-day --through 2027-01-07
planner-update event update 42 --timed --time 10:00 --end-time 11:00
planner-update event delete 42

planner-update todo list --status open
planner-update todo add --title 'Buy soba' --due 2027-01-04 --difficulty med
planner-update todo update 7 --notes 'Shopping list' --clear-due
planner-update todo complete 7
planner-update todo reopen 7
planner-update todo delete 7
```

IDs above are fictional: read the day or task list to obtain real IDs. Slot
kinds are `work_departure`, `lunch`, and `dinner`. `set` creates or updates;
`update` requires an existing entry. New slots/events require explicit
`--confirmed` or `--unconfirmed`. Omitted fields remain unchanged, including
confirmation when only changing a time. Use `--clear-time`, `--clear-end`,
`--clear-location`, `--clear-notes`, and `--clear-due` to remove optional values.
If an end exists, removing the start also requires `--clear-end`.

For overnight events, use `--end-time HH:MM --end-date YYYY-MM-DD`. Moving an
event's `--date` preserves its local times and duration. All-day `--through` is
the **inclusive** last date; omit it for a new single-day event. Use explicit
`--all-day` / `--timed --time HH:MM` to convert types. Tasks default to `med`
difficulty; allowed values are `low`, `med`, and `hard`. Task lists accept
`--status all|open|completed` (default `all`).

Commands return JSON. Mutations report `changed` and the verified saved entry;
errors exit nonzero. Reads, no-ops, and failed changes do not rewrite ciphertext.
After a successful change, commit only `source/assets/data/planner.db.enc`.
Pushing `main` publishes the data; a local commit is not a deployment.

Advanced maintenance still supports `planner-update verify`,
`planner-update edit /path/outside/the/repo/edit.sql`, and `rotate-demo`.
SQL files must contain SQLite statements, not dot commands or transaction
controls; remove private temporary SQL files after use. `rotate-demo` only
converts the original public fixture, not an already-private database.

The structured CLI supports schemas V3 through V6. See [meal planning (V6)](docs/planner-meals.md), [V3](docs/planner-v3.md), and
[V1](docs/planner-v1.md). For a fresh database, initialize with
`scripts/planner_schema.sql`, then apply `scripts/planner_migrate_v2.sql` and
`scripts/planner_migrate_v3.sql` once each via the maintenance updater. The
fictional `scripts/planner_demo.sql` belongs only in a fresh demo, never a real planner.

Run the regression suite with `node --test scripts/test_planner*.cjs`.

### Refresh Restaurant Cards

While online, use the cached toolchain image:

```sh
podman compose run --rm --no-deps serve -lc \
  'ruby ../scripts/cache_restaurant_cards.rb --refresh'
```

Or, with Ruby installed locally:
`ruby scripts/cache_restaurant_cards.rb --refresh`

This updates `source/_data/restaurant_cards.yml`, a checked-in metadata snapshot
used by Jekyll. Commit the snapshot when adding restaurants or refreshing their
metadata. Deployment uses `ruby scripts/cache_restaurant_cards.rb --offline`:
it makes no Tabelog requests and fails before publishing if required names or
locations are missing. Editorial statuses, tags, and `dateAdded` always come
from `source/_data/restaurants.yml`. Every restaurant requires a quoted ISO date,
for example `dateAdded: "2026-11-01"`. Set it when adding an entry and preserve
it when changing status, tags, or refreshing metadata. The snapshot validator
rejects missing or invalid dates. `cached_at` remains the metadata-fetch time,
not the added date.

Existing dates were backfilled from Git history, including the original Apple
Notes import and later URL migrations. See [date provenance](docs/restaurant-dates.md)
for the reconstruction rules and date breakdown.

Run the offline snapshot regression tests with:

```sh
ruby scripts/test_restaurant_snapshot.rb
```

### Restaurant Filters

The restaurant page is built as static HTML with one card per restaurant.
`source/assets/js/restaurant-filters.js` adds single-select status and prefecture
filters, plus multi-select municipality buttons. Click a municipality to toggle
it on/off; results match **any** selected municipality. **すべて** clears the
municipality selection, as does changing the prefecture. With none selected,
all municipalities in the current prefecture are shown. The buttons use native
checkboxes for keyboard/assistive-technology support (Tab to focus, Space to
toggle).

A sort toggle offers **Tabelog rating** (highest first, the default) or **date
added** (newest first). Sorting applies across all matching cards, not just within
geographic groups. Same-day additions use rating as a
tiebreaker; equal ratings retain the original static order. Each card displays
its added date, location, and visit status.

Selections are stored in the URL query parameters `status`, `region`, `locality`,
and `sort` (`rating` or `dateAdded`); region/locality values use the Japanese names
from the cached data. Multiple municipalities use repeated parameters, e.g.
`?region=東京都&locality=中央区&locality=千代田区`. Older single-municipality
links still work; duplicate or invalid locality values are ignored. Clearing
the municipality selection removes all `locality` parameters. Selections survive
reloads and browser Back/Forward. Missing/invalid sort parameters fall back to
rating. Without JavaScript, all cards remain readable in their original status/location
groups, sorted by rating within each group. Images for unselected cards are
deferred until those cards are first selected.

With the preview server running, run the browser regression checks using
Playwright (installed outside the checkout):

```sh
npm install --prefix /tmp/jeffburg-filter-tests playwright
/tmp/jeffburg-filter-tests/node_modules/.bin/playwright install chromium
NODE_PATH=/tmp/jeffburg-filter-tests/node_modules \
  node scripts/test_restaurant_filters.cjs http://localhost:8081
```

Use the preview server's actual port (normally 9090). To use an installed browser
instead of downloading one, set `CHROMIUM_PATH=/usr/bin/chromium` when running
the test. Tests block external requests and cover sorting (including same-day
ties), multi-selection/toggling/reset, filtering, URL/reload/history, keyboard
interaction, narrow-screen layout, deferred images, and the no-JavaScript fallback.

Bundler installs gems under `/cache/bundle/install` in the Compose-managed
`cache` volume. Keeping that cache off the macOS bind mount avoids git hardlink
failures under Colima.

If you previously hit a `fatal: hardlink different from source` error, remove
the old host-mounted Bundler cache once:

`rm -rf ~/.altivec/.bundle/jeffreybergier.github.io`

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

### Update the Encrypted Planner

On refAInery, `~/.local/bin/planner-update` (managed by chezmoi) runs the updater
as a one-shot user service. It reads the passphrase from 1Password; do not pass
it on the command line or put it in a file. The planner database is decrypted
and edited in memory. Only the verified ciphertext replaces the previous file.

```sh
~/.local/bin/planner-update verify
~/.local/bin/planner-update edit /path/outside/the/repo/edit.sql
node --test scripts/test_planner*.cjs
```

The edit file must contain SQLite statements, not `sqlite3` dot commands or
transaction controls. Keep it out of the repo and remove it after use if it
contains private data. After a successful edit, commit only
`source/assets/data/planner.db.enc` and push to `main` to publish the data. The
`rotate-demo` command is only for converting the original public fixture; it
cannot rotate a database that already uses the real passphrase.

See [V3](docs/planner-v3.md) for unified calendar entries and
[V1](docs/planner-v1.md) for to-do fields. `scripts/planner_schema.sql` initializes
V1. Apply `scripts/planner_migrate_v2.sql` then `scripts/planner_migrate_v3.sql`
once each through `planner-update edit`. `scripts/planner_demo.sql` is a
fictional V1 seed; run it before migrating a fresh demo database, never on a real planner.

To add or revise a daily slot, use `planner-update edit` with SQL like this
(fictional example; use `0` for an unconfirmed plan):

```sql
INSERT INTO events (date, kind, title, confirmed)
VALUES ('2027-01-04', 'lunch', 'Provided by work', 1)
ON CONFLICT (date, kind) WHERE kind <> 'event' DO UPDATE SET
  title = excluded.title, confirmed = excluded.confirmed;
```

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

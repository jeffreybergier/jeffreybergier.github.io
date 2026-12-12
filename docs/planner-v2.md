# KumaUsa Planner V2 — Daily plan

After unlock, show a Daily plan above the existing agenda and to-dos. Show the six previous dates, Today, and the next fourteen dates in chronological order, using Japan calendar dates even if the agenda uses a different time zone. Mark Today with a divider and mute the past without hiding its status text.

Each date always shows Leave for work, Lunch, and Dinner. A missing slot reads **Not decided**. A saved slot shows its label and, if not confirmed, **Unconfirmed**. Both unresolved states are red for Today and future dates. Confirmed slots use normal text. Examples of confirmed labels include `08:10`, `Day off`, `Provided by work`, a named Coop kit that's been ordered, or a restaurant that's been reserved.

`scripts/planner_migrate_v2.sql` adds `daily_slots(date, slot, label, confirmed)` to V1 and sets `PRAGMA user_version = 2`. Dates are ISO `YYYY-MM-DD`, `slot` is `work_departure`, `lunch`, or `dinner`, and `(date, slot)` is the primary key. Labels must not be blank. Confirmation is `0` or `1` and defaults to `0`. V1 exports still open and display all slots as missing. Neither migration nor preview imports real plans or changes existing events or to-dos. The page remains read-only and uses the same encryption envelope.

Verify with `node --test scripts/test_planner*.cjs` and the Compose preview (`podman compose up serve`). Check the Japan midnight/month boundary, missing and unconfirmed warnings, the Today divider, muted past, and readable layout on a narrow screen. Use only fictional data in fixtures.

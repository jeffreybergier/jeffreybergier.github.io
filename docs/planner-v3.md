# KumaUsa Planner V3 — Unified calendar entries

Keep the V2 calendar layout and window, but store work departures, lunch, dinner and ordinary events in `events`. Each entry has a Japan date, kind, title, optional location and notes, and a confirmation flag. Keep one of each daily slot per date; ordinary events may coexist. Missing slots are UI placeholders, not database rows.

A start timestamp may stand alone; an end timestamp requires an earlier start. A date with neither timestamp is a date-only entry (“Time not set”) unless it has an exclusive end date, which marks an all-day event or range. Timed entries keep UTC instants; their planning date is the Japan date of the start. Slots display any supplied time and details in their column, never repeated in the ordinary event list.

Apply `scripts/planner_migrate_v3.sql` to V2 through the encrypted updater. Preserve existing event IDs, timestamps and all-day ranges, turn V2 daily slots into typed events, and leave to-dos and the encryption envelope unchanged. The generic migration does not parse free-text titles or notes. The reader still accepts V1 and V2 exports. Verify migrations, slot uniqueness, optional times, and rendering with `node --test scripts/test_planner*.cjs`.

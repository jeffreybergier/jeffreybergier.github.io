-- Apply once to V2 inside the planner updater's transaction.
CREATE TABLE events_v3 (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL DEFAULT 'event' CHECK (kind IN ('event', 'work_departure', 'lunch', 'dinner')),
  date TEXT NOT NULL CHECK (date(date, '+0 days') IS date),
  title TEXT NOT NULL CHECK (trim(title, char(9,10,11,12,13,32)) <> ''),
  location TEXT,
  notes TEXT,
  starts_at_utc TEXT CHECK (starts_at_utc IS NULL OR strftime('%Y-%m-%dT%H:%M:%SZ', starts_at_utc, '+0 seconds') IS starts_at_utc),
  ends_at_utc TEXT CHECK (ends_at_utc IS NULL OR strftime('%Y-%m-%dT%H:%M:%SZ', ends_at_utc, '+0 seconds') IS ends_at_utc),
  end_date_exclusive TEXT CHECK (date(end_date_exclusive, '+0 days') IS end_date_exclusive),
  confirmed INTEGER NOT NULL DEFAULT 0 CHECK (confirmed IN (0, 1)),
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  CHECK (starts_at_utc IS NULL OR date(starts_at_utc, '+9 hours') IS date),
  CHECK (ends_at_utc IS NULL OR (starts_at_utc IS NOT NULL AND ends_at_utc > starts_at_utc)),
  CHECK (end_date_exclusive IS NULL OR (kind = 'event' AND starts_at_utc IS NULL AND end_date_exclusive > date))
) STRICT;

INSERT INTO events_v3 (id, date, title, location, notes, starts_at_utc, ends_at_utc, end_date_exclusive,
  confirmed, created_at_utc, updated_at_utc)
SELECT id, COALESCE(start_date, date(starts_at_utc, '+9 hours')), title, location, notes, starts_at_utc,
  ends_at_utc, end_date_exclusive, confirmed, created_at_utc, updated_at_utc FROM events;

INSERT INTO events_v3 (date, kind, title, confirmed)
SELECT date, slot, label, confirmed FROM daily_slots ORDER BY date, slot;

DROP TABLE daily_slots;
DROP TABLE events;
ALTER TABLE events_v3 RENAME TO events;
CREATE UNIQUE INDEX events_slot_per_date ON events(date, kind) WHERE kind <> 'event';

CREATE TRIGGER events_touch
AFTER UPDATE OF kind, date, title, location, notes, starts_at_utc, ends_at_utc, end_date_exclusive, confirmed ON events
BEGIN
  UPDATE events SET updated_at_utc = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = NEW.id;
END;

PRAGMA user_version = 3;

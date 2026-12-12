-- V1 schema. Apply once inside the planner updater's transaction.
CREATE TABLE events (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL CHECK (trim(title, char(9,10,11,12,13,32)) <> ''),
  location TEXT,
  notes TEXT,
  starts_at_utc TEXT CHECK (starts_at_utc IS NULL OR strftime('%Y-%m-%dT%H:%M:%SZ', starts_at_utc, '+0 seconds') IS starts_at_utc),
  ends_at_utc TEXT CHECK (ends_at_utc IS NULL OR strftime('%Y-%m-%dT%H:%M:%SZ', ends_at_utc, '+0 seconds') IS ends_at_utc),
  start_date TEXT CHECK (date(start_date, '+0 days') IS start_date),
  end_date_exclusive TEXT CHECK (date(end_date_exclusive, '+0 days') IS end_date_exclusive),
  confirmed INTEGER NOT NULL DEFAULT 0 CHECK (confirmed IN (0, 1)),
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  CHECK (
    (starts_at_utc IS NOT NULL AND ends_at_utc IS NOT NULL AND ends_at_utc > starts_at_utc
      AND start_date IS NULL AND end_date_exclusive IS NULL)
    OR
    (start_date IS NOT NULL AND end_date_exclusive IS NOT NULL AND end_date_exclusive > start_date
      AND starts_at_utc IS NULL AND ends_at_utc IS NULL)
  )
) STRICT;

CREATE TABLE todos (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL CHECK (trim(title, char(9,10,11,12,13,32)) <> ''),
  notes TEXT,
  due_date TEXT CHECK (date(due_date, '+0 days') IS due_date),
  completed_at_utc TEXT CHECK (completed_at_utc IS NULL OR strftime('%Y-%m-%dT%H:%M:%SZ', completed_at_utc, '+0 seconds') IS completed_at_utc),
  difficulty TEXT NOT NULL DEFAULT 'med' CHECK (difficulty IN ('low', 'med', 'hard')),
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
) STRICT;

CREATE TRIGGER events_touch
AFTER UPDATE OF title, location, notes, starts_at_utc, ends_at_utc, start_date, end_date_exclusive, confirmed ON events
BEGIN
  UPDATE events SET updated_at_utc = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = NEW.id;
END;

CREATE TRIGGER todos_touch
AFTER UPDATE OF title, notes, due_date, completed_at_utc, difficulty ON todos
BEGIN
  UPDATE todos SET updated_at_utc = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = NEW.id;
END;

PRAGMA user_version = 1;

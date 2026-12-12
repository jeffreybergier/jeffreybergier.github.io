-- Apply once to V1 inside the planner updater's transaction.
CREATE TABLE daily_slots (
  date TEXT NOT NULL CHECK (date(date, '+0 days') IS date),
  slot TEXT NOT NULL CHECK (slot IN ('work_departure', 'lunch', 'dinner')),
  label TEXT NOT NULL CHECK (trim(label, char(9,10,11,12,13,32)) <> ''),
  confirmed INTEGER NOT NULL DEFAULT 0 CHECK (confirmed IN (0, 1)),
  PRIMARY KEY (date, slot)
) STRICT;

PRAGMA user_version = 2;

-- Apply to V4 inside the updater transaction. Preserve existing IDs and notes.
CREATE TABLE events_v5 (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL DEFAULT 'event' CHECK (kind IN ('event', 'work_departure', 'lunch', 'dinner', 'meal_planning')),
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
  meal_json TEXT CHECK (meal_json IS NULL OR (kind = 'dinner' AND json_valid(meal_json) AND json_type(meal_json) = 'object')),
  CHECK (starts_at_utc IS NULL OR date(starts_at_utc, '+9 hours') IS date),
  CHECK (ends_at_utc IS NULL OR (starts_at_utc IS NOT NULL AND ends_at_utc > starts_at_utc)),
  CHECK (end_date_exclusive IS NULL OR (kind IN ('event', 'meal_planning') AND starts_at_utc IS NULL AND end_date_exclusive > date))
) STRICT;

INSERT INTO events_v5 SELECT id, kind, date, title, location, notes, starts_at_utc, ends_at_utc,
  end_date_exclusive, confirmed, created_at_utc, updated_at_utc, meal_json FROM events;
DROP TABLE events;
ALTER TABLE events_v5 RENAME TO events;
CREATE INDEX events_by_date_kind ON events(date, kind);
CREATE TRIGGER events_touch
AFTER UPDATE OF kind, date, title, location, notes, starts_at_utc, ends_at_utc, end_date_exclusive, confirmed, meal_json ON events
BEGIN
  UPDATE events SET updated_at_utc = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = NEW.id;
END;

-- V4 stored weekly facts, not scheduled actions. Preserve them as a Monday
-- reference entry; do not invent a prep day, order deadline, or delivery.
INSERT INTO events (kind, date, title, notes)
SELECT 'meal_planning', w.monday, 'Meal plan for week of ' || w.monday,
  trim(COALESCE('Pickle batch: ' || json_extract(w.plan_json, '$.pickleBatch') || char(10), '') ||
    COALESCE((SELECT 'Shopping: ' || group_concat(value, ' · ') || char(10) FROM json_each(w.plan_json, '$.buy')), '') ||
    COALESCE(json_extract(w.plan_json, '$.notes'), ''))
FROM meal_weeks AS w
WHERE json_type(w.plan_json, '$.pickleBatch') = 'text' OR json_type(w.plan_json, '$.notes') = 'text'
   OR json_array_length(w.plan_json, '$.buy') > 0;

WITH overrides AS (
  SELECT w.monday, CASE gate.key
    WHEN 'coopDecision' THEN 'Decide Coop mains' WHEN 'coopDeadline' THEN 'Coop order deadline'
    WHEN 'greenbeans' THEN 'Greenbeans order' WHEN 'picklePrep' THEN 'Make pickle batch'
    WHEN 'delivery' THEN 'Coop delivery' WHEN 'useBy' THEN 'Coop kit use-by' END AS label,
    json_extract(gate.value, '$.date') AS day, json_extract(gate.value, '$.time') AS time
  FROM meal_weeks AS w, json_each(w.plan_json, '$.gates') AS gate WHERE gate.type = 'object'
)
INSERT INTO events (kind, date, title, starts_at_utc)
SELECT 'meal_planning', day, label || ' · for week of ' || monday,
  CASE WHEN time IS NOT NULL THEN strftime('%Y-%m-%dT%H:%M:%SZ', day || 'T' || time || ':00+09:00') END
FROM overrides WHERE label IS NOT NULL AND day IS NOT NULL;

DROP TABLE meal_weeks;
PRAGMA user_version = 5;

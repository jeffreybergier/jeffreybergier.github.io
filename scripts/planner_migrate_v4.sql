-- V4 adds optional meal details without changing existing dinner slots.
ALTER TABLE events ADD COLUMN meal_json TEXT CHECK (
  meal_json IS NULL OR (kind = 'dinner' AND json_valid(meal_json) AND json_type(meal_json) = 'object')
);
CREATE TABLE meal_weeks (
  monday TEXT PRIMARY KEY NOT NULL CHECK (
    date(monday, '+0 days') IS monday AND strftime('%w', monday) = '1'
  ),
  plan_json TEXT NOT NULL CHECK (json_valid(plan_json) AND json_type(plan_json) = 'object')
) STRICT;
CREATE TRIGGER meals_touch AFTER UPDATE OF meal_json ON events BEGIN
  UPDATE events SET updated_at_utc = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = NEW.id;
END;
PRAGMA user_version = 4;

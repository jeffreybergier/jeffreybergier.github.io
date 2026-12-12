-- Fictional preview entries only. Seed a fresh V1 database once.
DROP TABLE IF EXISTS hello; -- Retire the previous hello-world fixture.

INSERT INTO events (title, location, notes, start_date, end_date_exclusive, confirmed) VALUES
  ('Kuma & Usa art weekend', 'Cloudberry Studio', 'A fictional two-day event.', date('now', 'localtime'), date('now', 'localtime', '+2 days'), 1),
  ('Paper lantern festival', NULL, NULL, date('now', 'localtime', '+8 days'), date('now', 'localtime', '+9 days'), 0);

INSERT INTO events (title, location, starts_at_utc, ends_at_utc, confirmed) VALUES
  ('Moon-viewing picnic', 'Imaginary Hill', strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '+2 days'), strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '+2 days', '+90 minutes'), 0),
  ('Book swap', 'Acorn Library', strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '+4 days'), strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '+4 days', '+60 minutes'), 1);

INSERT INTO todos (title, notes, due_date, difficulty, completed_at_utc) VALUES
  ('Sketch a festival poster', 'Try a midnight-blue background.', date('now', 'localtime', '-1 day'), 'hard', NULL),
  ('Pack a picnic blanket', NULL, date('now', 'localtime', '+1 day'), 'low', NULL),
  ('Pick a book for the swap', NULL, NULL, 'med', NULL),
  ('Choose the lantern colors', NULL, NULL, 'low', strftime('%Y-%m-%dT%H:%M:%SZ', 'now'));

-- Past events for the Completed section.
INSERT INTO events (title, start_date, end_date_exclusive, confirmed) VALUES
  ('Cloudberry open studio', date('now', 'localtime', '-6 days'), date('now', 'localtime', '-4 days'), 0);
INSERT INTO events (title, starts_at_utc, ends_at_utc, confirmed) VALUES
  ('Illustration workshop', strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-3 days'), strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-3 days', '+2 hours'), 1);

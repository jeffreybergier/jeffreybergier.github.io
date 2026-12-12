# Implementation plan: KumaUsa Planner V1

Spec: `docs/planner-v1.md`.

Keep the encrypted envelope and launcher unchanged. Add a versioned SQLite schema with a synthetic seed, then wire the existing unlock flow to explicitly query and render the two tables. Dates and ordering are tested separately from the DOM so time-zone and day-boundary cases are deterministic. Apply schema and fixtures to the local demo blob only after fixture tests pass; build and preview before committing. See `tasks/todo.md` for checkpoints.

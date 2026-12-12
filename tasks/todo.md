# Planner V1 build checklist

- [x] Schema and fake fixture (`scripts/planner_*.sql`, `scripts/test_planner_view.cjs`): enforce date/difficulty rules and update metadata; prove against vendored sql.js.
- [x] Unlocked UI (`source/unlisted/planner.html`, `source/assets/js/planner*.js`, `source/assets/css/planner.css`): show the agenda and to-do sections, test sorting, unsupported schemas, and safe text rendering.
- [x] Preview: apply the fixture through `planner-update`, verify ciphertext, build Jekyll, and check the page at desktop and phone widths with test-only credentials.

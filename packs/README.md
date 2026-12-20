# Location packs

Contributed data describing places: prices, housing, healthcare tables, taxes, inflation series and care costs. Layout: `packs/<country>/<region>/<city>/`, with each level falling back to its parent. Every value carries `source`, `sourceUrl`, `asOf` and `licence`, and every file a `validUntil` after which the app switches it off (Decision 62).

Packs are data. Nothing here is executed. `pnpm pack:check` validates every file in CI and the application validates again at start-up.

See `CONTRIBUTING.md` for how to add a place.

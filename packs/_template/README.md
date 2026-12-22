# Pack template

Copy this directory to `packs/<country>/<region>/<city>/` (or `packs/<country>/<region>/`, or `packs/<country>/`) and fill each file. Delete any optional file you have no sourced data for; the place then falls back to its parent for that file.

Files, one per kind, all described by the JSON Schemas in `packages/packs/schema/`:

- `pack.json` (required): id, name, country, region, parentId, currency, asOf, maintainers, licence, taxJurisdiction. The id is the directory path (`us/ca/fremont`); parentId is the id with its last segment removed (`us/ca`), or null for a country.
- `prices.json`: price levels relative to the US national average = 1.00.
- `housing.json`: purchase price, rent by bedrooms, property-tax rule, insurance, maintenance, appreciation.
- `healthcare.json`: the system in force and its tables (marketplace rating areas, age curve and plans; subsidy tables; 65+ premiums, surcharge brackets and supplemental rates; the typical yearly out-of-pocket care cost by age group; private rates by age).
- `inflation.json`: the lived preset by category, the official rate, optional historical series.
- `taxes.json`: income-tax tables by year for one jurisdiction.
- `ltc.json`: long-term-care monthly cost medians.
- `social-insurance.json`: retirement-benefit claiming, taxation and required-distribution rules (country packs only).
- `returns.json`: the reference return table and the equity-share presets (country packs only).
- `facts.json`: the facts that matter in this region, by name: `{ "facts": [ { "key": "home:tax", "why": "one plain sentence" } ] }`. Listing a fact switches it on: a fact the planner would otherwise fill with a default is asked instead, and the `why` is shown beside it. Keys are coverage fact names (`FACT_KEYS` in `apps/web/src/state/coverage.ts`); every key must have a question in the default guide, and only a fact the planner can assume is worth listing. No question wording here: guides hold the words.

Every data file starts with `validUntil`, the last day it may be used: when the publisher's next edition is due plus a short margin, at most 36 months after the pack's `asOf` (Decision 62). Past that day the app switches the file off and reads the parent instead. `sectionsValidUntil` names an earlier day for one top-level section when its publisher runs on a different calendar.

Every value is `{ value, source, sourceUrl, asOf, licence, note? }`. `source` is the publisher and document title, `sourceUrl` is https, `asOf` is the date of the figure, `licence` is one of the allowlist in `packages/packs/src/types.ts`.

The template is rejected by `pnpm pack:check` on purpose: every `source` reads `PLACEHOLDER: publisher and title` and every `sourceUrl` points at `example.com`. Replace them all and the check passes. Run `pnpm pack:check` before opening the pull request; it prints each problem as `file#path: message`.

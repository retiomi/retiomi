# @planner/packs

The location-pack layer: the JSON Schemas that describe a pack, the validator that enforces them plus the content rules a schema cannot express, and the two loaders (Node and browser) that refuse to hand out a pack that fails. The fallback resolver (`src/resolve.ts`) walks city, region, then country (there are no global defaults), and records which level answered.

Packs are data. Nothing in a pack is executed, templated or interpreted. The validator runs in CI (`pnpm pack:check`) and again inside every loader at start-up, so a pack that reaches the tree by any other path still fails to load.

## Using it

```ts
import { validatePack, fetchPacks, formatIssue } from '@planner/packs';
import { loadPackDir } from '@planner/packs/node';

const report = validatePack({ 'pack.json': text, 'prices.json': text }, { now: '2026-11-02' });
// report = { ok, errors: [{ file, path, message }], warnings: [...] }

const { packs } = loadPackDir('packs', { now });            // Node: throws PackLoadError naming every failing file#path
const { packs } = await fetchPacks('/packs', ids, { now });  // browser: same contract over fetch
```

`now` is always passed in; the package never reads the clock, so the same files give the same answer in a test, in CI and in the browser.

## Adding a pack

The steps are in `packs/_template/README.md`; licensing and review are in `CONTRIBUTING.md`.

## Content rules the validator enforces

- Closed schemas: an unknown field anywhere is an error (`schema/*.schema.json`, `additionalProperties: false` throughout).
- Provenance on every leaf: `source`, `sourceUrl`, `asOf`, `licence`, with the licence on the allowlist in `src/types.ts`. Commercial or copyrighted datasets cannot ship. Empty or placeholder provenance (`TODO`, `PLACEHOLDER`, `example.com`) is rejected.
- Sanity bands: price indexes 0.2 to 5 (1.00 = US national average), rates 0 to 100 percent, monthly premiums 0 to 20,000, ages 0 to 120, table years 1990 to 2100, and so on per field.
- Safety: https URLs only (no `http:`, `javascript:`, `data:` anywhere); no control, bidirectional-override or zero-width characters in any key or value; files no larger than 2 MB; nesting no deeper than 12 levels; only `.json` (and `.md`) files in a pack directory; text that reads as an instruction to an assistant is rejected because pack text is shown to the model as quoted data.
- Chain: `parentId` must be the id's path prefix and must resolve to a loaded pack; the id must match the directory path or the requested id.
- Staleness: any `asOf` older than 24 months relative to `now` is a warning, not an error. The UI shows it.

## Layout

- `schema/` the JSON Schemas, one per file kind plus `common.schema.json` for shared definitions.
- `src/schemas.ts` file kinds, file names, `schemaFor(kind)`.
- `src/validate.ts` `validatePack`, `assemblePack`, `checkChain`, `formatIssue`.
- `src/load.ts` `buildPackSet` and `PackLoadError`, shared by both loaders.
- `src/node.ts` `loadPackDir`, `readPackFiles` (filesystem; imported as `@planner/packs/node`).
- `src/fetch.ts` `fetchPacks` (browser).
- `test/fixtures/good/` a synthetic three-level chain; `test/fixtures/bad/` one defect per directory.

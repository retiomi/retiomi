# Web app

The single-page app: forms, dashboard and (next build) the assistant conversation, all over one plan that is stored only in the browser.

## What it does

- Loads the location packs from `/packs` at start-up and validates every file with the same validator CI runs. A bad pack stops the app with the file and path named; no figure is shown until the packs are right.
- Loads `/theme/theme.json` from the deployment and applies it as CSS custom properties. With no theme the neutral placeholder renders. A theme whose text and background colours fall below 4.5:1 is rejected naming the token, and the placeholder is shown with a banner. Light and dark both come from the theme; the household can override the system choice.
- Keeps the whole household (every scenario, the fact-card history, memory, decisions, open questions) as one object in an encrypted vault in IndexedDB. The passphrase is the only key; the app locks after 24 hours without input; a backup file is the only recovery. Export and import move that file; clear and import ask for confirmation and offer an export first.
- Runs the engine in a web worker: the projection, 1,000 Monte Carlo paths, sensitivity, the lever pricing and the fill-to-bracket helper. Results are cached by a hash of the plan and the parameters.
- Shows three panels: topics on the left (with completion and open-question counts), the conversation in the middle, the preview on the right (dashboard or the topic's forms). The preview can go wide or full screen; the left panel collapses to icons; sizes persist; under 768px the panels become tabs.

## How a change happens

Every write to a plan is a fact card: `propose(card)` then `commit(cardId)` or `reject(cardId)`. A form edit proposes and commits in one step but leaves the same record. The assistant, when it arrives, will only ever propose. The store (`src/state/store.ts`) is the one place that writes a plan.

## Where things are

- `src/state/` the store, dotted-path reads and writes, topics.
- `src/worker/` the worker protocol, the handler, the page-side client, `engine-api.ts` (the only module that calls the engine).
- `src/packs/` start-up loading and the location picker.
- `src/theme/` schema, placeholder, contrast check, applying tokens.
- `src/storage/` the session (vault, auto-lock, write-through), landing page, lock screen, export/import/clear.
- `src/layout/` the three-panel shell and the topics list.
- `src/charts/` hand-rolled SVG charts, each with a hidden table.
- `src/dashboard/` headline cards, sanity line, the six panels, why-this-number, levers, decisions, open questions, comparison.
- `src/forms/` the field registry (every plan field, by hand from the engine model), the generic form, entity lists, presets, fill to bracket.
- `src/conversation/ConversationPanel.tsx` the slot the assistant fills in the next build.
- `src/example/household.ts` the synthetic example household (the engine fixture), the demo's quickest start.

## Running it

- `pnpm -F @planner/web dev` with the proxy on port 8080 (the dev server forwards `/api`, `/packs` and `/theme`).
- `pnpm -F @planner/web build` writes `dist/`, which the proxy serves.
- `pnpm vitest run apps/web` runs the unit tests (store, worker, theme, charts, registry parity, session).
- `pnpm -F @planner/web e2e` builds nothing itself: run the build first, then it starts three fixture servers (placeholder theme, a fixture theme, a bad-contrast theme) over `dist/` and the repository's packs and runs the Playwright suite in headless Chromium.

## Dollars

Every headline shows today's dollars large and the future-dollar figure beneath it, both labelled with the deflator. Every chart draws today's dollars as the primary series and offers the future figure as a secondary line or hover value. There is no today/future toggle anywhere, and the E2E suite asserts that none exists.

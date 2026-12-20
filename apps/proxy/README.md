# Proxy

The one server in the system. It does three things and holds no database:

1. Serves the built web app (`WEB_DIST`) with a single-page fallback, and the public location packs (`PACKS_DIR`) as read-only JSON.
2. Forwards assistant calls to the model provider with the deployer's key, so the key never reaches the page.
3. Meters that key: a per-install daily and monthly allowance plus a hard ceiling for the whole process, all in memory.

A household's data never passes through here except inside the assistant request on its way to the provider, and nothing from that request is written or logged.

## Running it

```
pnpm -F @planner/proxy build
MODEL_PROVIDER_KEY=... node apps/proxy/dist/server.js
```

Or `pnpm -F @planner/proxy dev` for a watch mode. Without `MODEL_PROVIDER_KEY` the server still runs; the assistant route answers 503 "assistant not configured; bring your own key" and the web app keeps working with forms and the engine.

## Configuration (environment)

Every variable is validated at start-up; a bad value stops the process and names the variable.

- `PORT` (8080)
- `WEB_DIST` (`../web/dist` relative to this package). When the directory is missing the server logs a warning and page routes answer 503; the API still works.
- `PACKS_DIR` (`../../packs`). Must exist.
- `PROVIDER` (`anthropic`): `anthropic`, `openai` or `gemini`. The provider the deployer's key belongs to.
- `MODEL_PROVIDER_KEY` (unset): the deployer's key. From Secret Manager in the reference deployment.
- `KEY_SOURCE` (unset): a JavaScript module that supplies the deployment's key instead (see Key source below). Must exist when set.
- `MODEL_SMALL`, `MODEL_STRONG`: model ids for the two tiers. Defaults per provider: Anthropic `claude-haiku-5-5` / `claude-sonnet-5-5`; OpenAI `gpt-6-luna` / `gpt-6-astra`; Gemini `gemini-3.8-flash` / `gemini-3.1-pro-preview`.
- `ALLOWANCE_DAILY` (40), `ALLOWANCE_MONTHLY` (400): metered calls per install id. `ALLOWANCE_DEPLOYMENT` (20000): total metered calls per process lifetime.
- `THEME_DIR` (unset): a directory holding `theme.json` and logo or icon files, served at `/theme/*`. Unset means `/theme/theme.json` is 404 and the web app uses its placeholder.
- `GUIDE_DIR` (unset): a directory holding an adviser guide `overlay.json` (schema `intake-guide-overlay/1`, see `apps/web/src/guide/overlay.ts`), served at `/guide/*`. Unset means `/guide/overlay.json` is 404 and the web app uses the shipped intake guide.
- `LOG_LEVEL` (`info`): `debug`, `info`, `warn`, `error`.
- `CONFORMANCE_FILE` (`apps/proxy/conformance.json`): written by the conformance run below.
- `APP_VERSION` (package version): reported by `/api/health`.

## Key source

Every call on the deployment's allowance takes its key from a key source (spec Decision 95, `src/key-source.ts`). A source has three synchronous functions:

- `hasKey()`: whether it can offer a key at all, without taking one. `/api/config` reports it as `assistantAvailable`.
- `keyFor(provider, tried)`: `{ key, label }` or `undefined`. `tried` lists the labels this request has already used. A label is a short name unique within the source, and is what logs show: 1 to 32 letters, digits, dots, dashes or underscores. An empty key, a label that is not such a name, one that contains the key, or one already tried is refused and treated as no key.
- `failed(label, failure)`: the provider refused that key. `failure` is the classification only, `{ kind: 'account-limit', until? }` or `{ kind: 'key-rejected' }`, never the provider's text.

When the provider answers that the account is spent or the key is refused, the proxy calls `failed`, asks again with the label added to `tried`, and sends the same request again with the next key, inside the same request's time limit. The allowance, the deployment ceiling and a statement file's session count the request once however many keys it tries. When the source has no further key the answer is `provider-limit` if any tried key was spent (with the earliest date any of them gave, none if none gave one), `provider-key` if every one was refused, and `not-configured` if there was no key at the first ask. A household's own key never goes through the source and is never followed by a deployment key. Each refused deployment key writes a `key-failed` warn line with its label and the classification.

The shipped source wraps `MODEL_PROVIDER_KEY`, labelled `default`, and offers it only while nothing has been tried, so a deployment with one key answers exactly as before. A deployer may set `KEY_SOURCE` to a module whose default export takes the environment and returns a source or a promise of one; it is loaded once at start-up, and a module that is missing, throws while loading or returns something without the three functions stops the proxy from starting.

## Routes

- `GET /api/health` -> `{ ok: true, version }`
- `GET /api/config` -> `{ provider, models: { small, strong }, providerModels: { <provider>: { small, strong } }, assistantAvailable, allowances: { daily, monthly }, themeAvailable, guideAvailable, providersPassing, version }`. Nothing secret.
- `GET /packs/<path>.json` -> the pack file. Only `.json` is served, no listings, traversal refused.
- `GET /theme/<file>` -> `theme.json` and image or font files from `THEME_DIR`.
- `GET /guide/<file>.json` -> the adviser guide overlay from `GUIDE_DIR`. Only `.json` is served, no listings, traversal refused.
- `POST /api/assistant` -> one model completion. Headers: `X-Install-Id` (required, 16 to 64 url-safe characters), `X-Turn-Id` (optional, 8 to 64 url-safe characters: the household message this call serves; the tool rounds of one turn count once against the daily and monthly allowances, up to 9 calls within 5 minutes, while every call counts against the deployment ceiling), `X-Provider-Key` (optional, the user's own key, forwarded unmetered and never logged), `X-Provider` (optional, only with the key). Body:

```
{ tier: 'small' | 'strong', messages: Message[], tools?: ToolDef[], system?: string, maxTokens?: number, model?: string }
Message     = { role: 'user' | 'assistant', content: Part[], opaque?: string }
Part        = { type: 'text', text }
            | { type: 'tool_use', id, name, input }
            | { type: 'tool_result', toolUseId, content: string, isError?: boolean }
ToolDef     = { name, description, inputSchema }
Response    = { message: Message, stopReason: 'end' | 'tool_use' | 'max_tokens', usage: { inputTokens, outputTokens }, model }
```

`opaque` is provider state (reasoning items, thought signatures) that the client must echo back with the assistant message it came with. `model` is honoured only with a bring-your-own key.

Errors: 400 `{ error: 'install-id' | 'request' | 'provider' | 'model' }`, 403 `{ error: 'cross-origin' }`, 413 `{ error: 'body-too-large' }`, 429 `{ error: 'budget', resetsAt }`, 502 `{ error: 'provider', providerStatus }`, 503 `{ error: 'not-configured' | 'deployment-ceiling' }`, and 503 `{ error: 'provider-limit', ownKey, until? }` or `{ error: 'provider-key', ownKey }` when the provider says the account is spent or the key is refused. Those two cannot be fixed by retrying; `ownKey` says whether it was the household's key or the deployment's (Decision 54).

- `POST /api/statement` -> the transaction rows on one ten-page range of one PDF statement, read by the strong slot (spec Decision 93). Body limit 16 MB; the provider wait is 240 seconds. Headers as on the assistant route, without `X-Turn-Id`. Body, closed at every level:

```
{ file: { mediaType: 'application/pdf', data: <base64> }, range: <index from zero>, expected: { provider, model }, model?: string }
Response = { rows: [{ date, description, amount, kind }], account: { lastFour } | null, period: { from, to } | null,
             printedTotals: { purchases, payments } | null, pages, range: { from, to }, complete }
```

The request carries no instruction and no schema: both are in `src/statement-schema.ts`. `expected` is the destination the household agreed to; when the strong slot (or, with an own key, that key's provider and model) is a different one the answer is 409 `{ error: 'destination-changed', provider, model }` and nothing is forwarded. The proxy parses the file, reads the page count from it, and sends only the pages of the range asked for. `pages` and `range` (page numbers from one) are the proxy's own figures; `complete` is the model's.

Errors, beyond those of the assistant route: 409 `destination-changed`; 422 `not-a-pdf`, 422 `pdf-protected`, 413 `{ error: 'too-many-pages', pages, limit }`, 400 `{ error: 'no-such-range', pages, ranges }`, all before anything is sent; 429 `{ error: 'statement-calls', limit }` and `{ error: 'statement-files', limit }`; and a failed range, which the page may ask for once more: 502 `range-schema`, 502 `range-cut-off`, 502 `{ error: 'range-refused', providerStatus }`, 504 `range-timeout`, each carrying `pages`, the file's page count. An `amount` is never negative except for a `transfer` into the account.

Every response carries strict security headers (CSP allowing self, data: images and the Google Fonts origins; no CORS). A request with a foreign `Origin` is refused.

## Metering

One `Map` from install id to counts for the current UTC day and month, plus a process counter. A refused call is not counted and does not reach the provider. Entries from earlier months are pruned. The map holds no household data. A statement file is one unit however many ranges it has: per install, a session for each file keyed by the SHA-256 of its bytes, opened by the first request (one unit), ended thirty minutes after its last, allowing twelve provider calls, with at most five open at once; every call counts against the process counter. With an own key nothing is metered. The reference deployment runs one instance so this counter is correct (spec Decision 41).

## Logging

One JSON line per assistant call: route, status, tier, duration, the first six characters of the install id, provider, the deployment key's label and token counts. The statement route logs route, status, duration, page count, range, the deployment key's label and token counts, never the file, a row, a description, the account digits or the file's fingerprint. Never a body, a prompt or a key. `test/privacy.test.ts` asserts this against a captured log and spies on every file write.

## Providers

`src/providers/` holds one adapter per provider over Node's `fetch`: Anthropic Messages, OpenAI Responses, Gemini generateContent. Each translates tool definitions, tool calls and results, a forced tool call (the Anthropic adapter asks for the tool instead, since claude-sonnet-5-5 refuses a forced choice), a PDF document part, the system prompt, stop reasons and usage to and from the neutral shape above.

The conformance suite (`src/conformance/suite.ts`, fixtures under `test/conformance/fixtures/<provider>/`) runs six fixed transcripts against hand-authored recordings of each provider's documented response shape; the statement transcript's fixture also pins the wire request (the document part and the tool choice). `pnpm vitest run apps/proxy/test/conformance` is the CI check; `node apps/proxy/dist/conformance/run.js` (after a build) writes `conformance.json`, which the server reads so `/api/config` lists only the providers that passed.

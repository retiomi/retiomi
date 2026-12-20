# Security

Household data never reaches the server: it lives in the user's browser, encrypted with the user's passphrase. The server serves static files and public data and forwards assistant calls; it has no database.

If you find a vulnerability, open a private security advisory on this repository rather than a public issue. We acknowledge within three working days.

Supply-chain rules for contributed data are in `CONTRIBUTING.md` and enforced by `pnpm pack:check` in CI and again by the application at start-up.

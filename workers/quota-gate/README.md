# B2T-OCR Quota Gate (prototype)

This isolated Worker prototype implements a single global Durable Object quota gate.

## Current scope

- SQLite-backed counters and reservations inside one Durable Object.
- Atomic reservation using `ctx.storage.transactionSync()`.
- Global singleton name: `b2t-ocr-global-quota`.
- Endpoints: `POST /reserve`, `/mark-sent`, `/complete`, `/fail`, `/release`, `/release-expired`, `/outbox`, `/ack-outbox`; the Worker also exposes `/sync-d1`.
- Tehran-day accounting (UTC+03:30).
- Transactional event outbox inside Durable Object SQLite; events are retained until acknowledged.
- Idempotent `POST /sync-d1` endpoint and a one-minute scheduled retry for retained outbox events.
- D1 audit-event schema migration: `migrations/0001_usage_events.sql`.
- Integration tests use a separate local D1 database; the production D1 binding now targets the existing `b2t-ocr-usage` database; the migration has not yet been applied.
- Limits are defined in `src/index.js`.

## Not connected yet

This prototype is not connected to Groq, the existing D1 database, or the OCR page. The Worker requires a Bearer token and fails closed when `QUOTA_GATE_TOKEN` is missing or shorter than 32 characters. The authenticated API has strict input validation and explicit handling for confirmed versus uncertain provider failures. D1 synchronization is tested against an isolated local database, but the production migration has not yet been applied to the existing database. End-to-end Groq/OCR integration remains incomplete. Do not deploy it publicly or use it with real traffic.

## Tests

From this directory, run the unit and Durable Object integration tests:

```sh
npm test
```

GitHub Actions also runs these tests when quota-gate files change on this prototype branch.

The test suite covers quota constants, token estimates, time-window boundaries, Durable Object SQLite transactions, concurrent reservations, unknown-reservation reconciliation, and the authentication boundary. Vitest uses an isolated local D1 database defined in `wrangler.test.toml` and a dummy test-only token supplied through `vitest.config.js`; neither is a production credential.

## Production D1 migration

The production `wrangler.toml` now points to the existing `b2t-ocr-usage` database. The migration only adds the new `usage_events` audit table and its indexes; it does not alter the existing `usage_counters` or `usage_reservations` tables.

After reviewing the SQL file, apply it from this directory with:

```sh
npx wrangler d1 migrations apply b2t-ocr-usage --remote
```

Do not deploy the Worker until the migration is confirmed and the production `QUOTA_GATE_TOKEN` secret has been set.

## Authentication setup

For any future deployment, create a strong random secret of at least 32 characters and set it with Wrangler (never commit it or put it in `wrangler.toml`):

```sh
npx wrangler secret put QUOTA_GATE_TOKEN
```

The Worker returns `503 service_not_configured` if the secret is absent and `401 unauthorized` for missing or incorrect Bearer credentials.

## Local development

From this directory:

```sh
npx wrangler dev
```

Do not deploy until the security and integration work is complete.

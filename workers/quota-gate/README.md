# B2T-OCR Quota Gate (prototype)

This isolated Worker prototype implements a single global Durable Object quota gate.

## Current scope

- SQLite-backed counters and reservations inside one Durable Object.
- Atomic reservation using `ctx.storage.transactionSync()`.
- Global singleton name: `b2t-ocr-global-quota`.
- Endpoints: `POST /reserve`, `/mark-sent`, `/complete`, `/release`, `/release-expired`.
- Tehran-day accounting (UTC+03:30).
- Limits are defined in `src/index.js`.

## Not connected yet

This prototype is not connected to Groq, the existing D1 database, or the OCR page. It has no authentication and must not be deployed publicly or used with real traffic until authentication, request validation, failure handling, tests, and D1 reconciliation are implemented.

## Local development

From this directory:

```sh
npx wrangler dev
```

Do not deploy until the security and integration work is complete.

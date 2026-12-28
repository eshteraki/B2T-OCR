# Isolated Cloudflare Workers Free setup — 2026-12-28

## Approval and safety boundary

The user explicitly approved creating and preparing one new isolated Worker on Workers Free on 2026-12-28.

Create only:
- Worker name: `b2t-ocr-miniapp-bridge`
- Entry point: `bridge-worker/src/index.js`
- Development branch: `feature/unified-mobile-miniapp`

Do not edit, delete, route, or redeploy the existing `b2t-ocr-quota-worker`, D1 database, or any production Worker. Do not select Workers Paid, enable paid products, add billing, create KV/D1/R2/DO/Queue resources, or configure a custom domain/route. Keep `workers.dev` only.

## Exact settings

Non-secret variables:
- `ALLOWED_ORIGIN` = `https://eshteraki.github.io`
- `MAX_BODY_BYTES` = `2000000`

Secrets (enter privately in Cloudflare; never paste into chat or source):
- `TBC_SUBMIT_WEBHOOK_URL` = the private webhook URL the user already generated with `/miniapp_api_link`.
- `BRIDGE_SHARED_SECRET` = the exact same value already configured in the TBC `.env` as `BRIDGE_SHARED_SECRET`. Do not generate a different value on one side.

Worker CPU limit:
- Must remain Workers Free, 10 ms CPU/request.
- The checked-in `wrangler.toml` pins `cpu_ms = 10`.
- Do not use any Paid plan setting or increase.

## Dashboard creation path

1. Open Cloudflare Dashboard → **Workers & Pages** → **Create** → **Create Worker**.
2. Name it exactly `b2t-ocr-miniapp-bridge`. Keep the default `workers.dev` hostname. Do not add a custom domain or route.
3. Create the Worker only after verifying the account remains on Workers Free. Do not click any Upgrade/Subscribe/Paid option.
4. Open the Worker editor / Quick Edit. Replace the starter source with the complete contents of:
   `bridge-worker/src/index.js` on branch `feature/unified-mobile-miniapp`.
5. In Worker **Settings → Variables and Secrets**, add the two non-secret variables and two secrets exactly as listed above. Enter secret values directly from the user's private TBC bot message / TBC `.env`; do not share them with ChatGPT.
6. In Worker **Settings → Limits** (or the CPU limit setting if shown), verify CPU remains 10 ms. Do not request an increase.
7. Save/deploy this new isolated Worker only. This deploy is authorized by the user's approval, but only after all settings above are confirmed.
8. Test the public health/unknown route and CORS preflight. A valid POST requires a fresh authenticated Telegram Mini App `initData`; do not fake a successful handoff using a test credential.

## Expected initial smoke tests

- `GET /anything` from browser / curl without Origin: 403 or the expected route guard; no secrets are returned.
- `OPTIONS /api/handoff` with Origin `https://eshteraki.github.io` and requested headers `content-type, x-telegram-init-data`: 204.
- Same preflight with a foreign Origin: 403.
- `POST /api/handoff` with correct Origin but missing initData: 401.
- No valid user handoff is attempted until a fresh Telegram Mini App session and TBC receiver readiness are confirmed.

## Important limitation

ChatGPT currently has no connected Cloudflare account-management/deployment tool in this workspace. The repository code and runbook can be prepared here, but the account-specific Worker creation, secret entry, and deployment must be performed in the user's Cloudflare dashboard. The user must not paste the private webhook URL or shared secret into chat.

The initial source/CI checks do not prove that Ed25519 verification fits the 10 ms CPU budget in Cloudflare production. After deployment, inspect CPU time in Worker metrics and stop testing if requests exceed Free limits. Do not upgrade to Paid.

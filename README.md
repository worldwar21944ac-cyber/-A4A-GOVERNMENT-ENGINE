# A4A Government Governance Engine

A clean, isolated Cloudflare Workers + D1 governance-event pipeline. It does not modify or depend on existing media, payment, or Void Technology workers.

## Five A's
1. **Automated:** schema validation, deterministic checks, event normalization.
2. **Algorithm:** explicit policy classification and state transitions.
3. **AI:** advisory-only; model output cannot authorize or execute actions.
4. **Autonomous:** retry-safe ingestion, idempotency, bounded processing, fault isolation.
5. **And / Awareness:** audit history, provenance, human approval records, refusal reasons.

## Boundary
Administrative audit/workflow software only. Not an emergency dispatch system, identity authority, payment settlement system, surveillance system, or live government control plane. It cannot issue commands to city infrastructure. Consequential actions remain human-governed external processes.

## API
- GET /health — database readiness.
- POST /v1/events — submit an event (Bearer ADMIN_TOKEN).
- GET /v1/events/:id — retrieve event and audit history (Bearer token).
- GET /v1/audit?limit=50 — paginated recent audit rows (Bearer token).
- POST /v1/webhooks/stripe — verify Stripe signature, deduplicate event ID, record notification. A webhook is not treated as proof of a completed order and never initiates a transfer.

## Deploy
1. Create a dedicated D1 database and apply migrations/0001_init.sql.
2. Replace the placeholder database ID in wrangler.toml.
3. Set secrets with `npx wrangler secret put ADMIN_TOKEN` and `npx wrangler secret put STRIPE_WEBHOOK_SECRET`.
4. Run `npm install`, `npm test`, `npm run typecheck`, then `npx wrangler deploy`.

Local tests and deployment are separate. This repository build does not claim that a Cloudflare database was provisioned or a production Worker deployed.

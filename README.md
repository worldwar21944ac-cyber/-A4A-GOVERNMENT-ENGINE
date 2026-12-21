# A4A Government Engine

A Cloudflare Workers + D1 administrative governance API. The existing A4A staging Worker is retained; this repository is its source-controlled implementation.

## A4A operating doctrine

| Layer | v1 implementation |
|---|---|
| Automated | Authenticated event intake, schema checks, duplicate suppression, audit writes |
| Algorithm | Deterministic policy evaluation, finite-state transition rules, priority ordering, signal hysteresis |
| AI | Advisory diagnostic contract only; no model provider is connected in this build |
| Autonomous | Idempotent event intake and deterministic lease-candidate selection; no distributed consensus or autonomous external actions |
| And / Awareness | Human-review holds, explicit refusal outcomes, audit trail, authority separation |

## API

- GET /health — checks Worker and D1 availability.
- POST /v1/events — ingest a validated event. Requires an Authorization bearer token.
- GET /v1/events/:id — retrieve event and audit history. Requires bearer token.
- GET /v1/audit?limit=50 — retrieve recent audit records. Requires bearer token.

## Governance boundary

This is an administrative workflow and audit service, not a live government control plane. It does not dispatch emergency services, surveil people, identify individuals, enforce laws, deploy public infrastructure controls, or move money. Consequential event types are held for a separate human process. Advisory findings carry no authorization.

Identity limitation: v1 checks a bearer service token and validates the actor fields' shape and role allow-list. Actor ID and role are supplied in the request; they are not cryptographically verified against a government identity provider. Do not treat these fields as proof of a person's identity or legal authority.

Autonomy limitation: deterministic lease selection is a pure helper, not a distributed leader-election protocol. Production failover, durable leases, rollback orchestration, external identity integration, and model-backed anomaly analysis are not claimed as implemented.

## Staging setup

1. Bind the existing staging Worker to a dedicated A4A D1 database using the DB binding.
2. Apply migrations/0001_init.sql.
3. Set ADMIN_TOKEN as a Worker secret.
4. Run npm install, npm run typecheck, and npm test.
5. Deploy only to the existing staging Worker after the executive approval boundary is respected.

No production deployment, payment integration, or external government-system connection is part of this repository scope.

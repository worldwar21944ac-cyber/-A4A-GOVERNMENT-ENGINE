# A4A Government Engine

Source-controlled implementation of the existing Cloudflare staging evaluator. It preserves the existing A4A evaluation contract and adds authenticated, idempotent D1 event/audit intake.

## Existing A4A evaluation contract

- POST /v1/evaluate — evaluation-only request; returns a five-layer trace and optional leader-candidate selection.
- GET /health — reports staging mode, D1 readiness, KV binding presence, and external_actions=false.
- Three consecutive valid samples are required to pass debounce.
- Role/action lanes are allow-listed.
- Signature and location flags are required inputs to the simulation; they are scenario claims, not verified credentials.
- Priority requests require the human_authorized scenario flag.
- Latency above 25 ms triggers a reset refusal.
- Successful output is SIMULATED_ONLY. No public-system command or external action is executed.

## A4A operating doctrine

| Layer | Current scope |
|---|---|
| Automated | Input limits, schema validation, debounce, latency refusal, idempotent event intake |
| Algorithm | Role/action rules, deterministic refusal codes, finite-state helper, queue ordering, hysteresis |
| AI | Rule-based advisory score only; no model provider is connected |
| Autonomous | Simulation-only execution result and candidate leader selection; no distributed consensus |
| And / Awareness | Human-authorization gate, refusal trace, authenticated audit/event API |

## Governance API

- POST /v1/events — authenticated event intake. Requires Authorization: Bearer token.
- GET /v1/events/:id — event and audit history. Requires bearer token.
- GET /v1/audit?limit=50 — recent audit rows. Requires bearer token.

## Identity and authority limitations

The public evaluation route is a simulation interface. Fields such as signature_valid, location_verified, and human_authorized are caller-supplied scenario inputs and are not evidence of a real person's identity, location, or legal authorization. The event API uses a service bearer token, but actor_id and actor_role remain caller-supplied claims. A cryptographically verified identity-provider integration is not yet implemented.

The current leader selection is deterministic ranking of a supplied node snapshot, not a distributed consensus protocol or durable lease. Rollback orchestration, queue-backed recovery, predictive model diagnostics, and real AI analysis remain future acceptance items.

## Staging boundary

Use the existing a4a-government-engine-staging Worker and its existing A4A KV namespace. Bind a dedicated staging D1 database as DB and apply migrations/0001_init.sql. Keep APP_ENV set to staging-evaluation-only. No production cutover, payment rail, government identity provider, dispatch, enforcement, surveillance, or public infrastructure control is included.

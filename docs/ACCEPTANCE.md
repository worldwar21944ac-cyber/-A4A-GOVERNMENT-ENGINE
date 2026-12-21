# A4A v1 Acceptance Criteria

## Source-controlled v1 scope
- [x] Preserve the existing staging evaluator's /v1/evaluate contract.
- [x] Three-sample debounce gate.
- [x] Role/action lane allow-list and explicit refusal codes.
- [x] Human-authorization scenario gate for REQUEST actions.
- [x] Latency ceiling and reset refusal.
- [x] Deterministic candidate ranking from heartbeat, quarantine, uptime, and latency inputs.
- [x] Successful evaluation is marked SIMULATED_ONLY; no external action is executed.
- [x] Input schema and request-size validation.
- [x] Authenticated event/audit API source code.
- [x] Idempotent event key and transactional D1 event/audit batch source code.
- [x] D1 migration for event and audit records.
- [x] Finite-state, priority, hysteresis, and advisory diagnostic helpers.
- [x] Repository instructions, delivery ledger, and CI workflow.

## Verified
- [x] GitHub Actions A4A CI run #20 completed successfully.
- [x] npm install completed successfully using published Workers Types v5 and Vitest 5.1.2.
- [x] npm run typecheck passed.
- [x] npm test passed: 6 tests across 1 test file.
- [x] npm audit reported 0 vulnerabilities.
- [x] Local TypeScript strict check and 15 Node assertions passed.
- [x] SQLite execution of the D1 migration created governance_events and audit_log.

## Not yet accepted as deployed behavior
- [ ] Dedicated staging D1 creation (Cloudflare account rejected creation at its 10-database limit).
- [ ] D1 binding on the existing A4A staging Worker.
- [ ] Remote migration and live /health verification.
- [ ] Worker source deployment to the existing staging Worker.
- [ ] Cryptographic actor identity/role verification through an approved identity provider.
- [ ] Human approval workflow backed by verified identity; current human_authorized input is simulation data only.
- [ ] Durable leader leases, distributed failover, retries, dead-letter recovery, and rollback orchestration.
- [ ] Model-backed AI anomaly analysis and predictive diagnostics.

## Acceptance rule
Source-code tests are not proof of deployed behavior. Cloudflare resource creation, bindings, migrations, Worker deployment, secrets, and live endpoint checks require separate evidence in the delivery ledger.

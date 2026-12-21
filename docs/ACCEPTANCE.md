# A4A v1 Acceptance Criteria
## In scope
- [x] Authenticated API event intake.
- [x] Event envelope validation.
- [x] Deterministic policy classification.
- [x] Human-review hold for consequential event classes.
- [x] Duplicate event suppression.
- [x] Append-only audit record insertion.
- [x] Deterministic finite-state transition rules.
- [x] Priority ordering with stable tie breakers.
- [x] Signal hysteresis helper.
- [x] Advisory diagnostic result explicitly carrying no authorization.
- [x] Deterministic lease-candidate selection helper.

## Not yet accepted as complete
- [ ] Cryptographic actor identity / role verification through an approved identity provider.
- [ ] Persisted event state-transition API and human approval workflow.
- [ ] Durable leader leases and distributed failover coordination.
- [ ] Queue-backed retries, dead-letter handling, and replay tooling.
- [ ] Model-backed anomaly analysis and predictive diagnostics.
- [ ] Rollback orchestration for reversible application changes.
- [ ] D1 staging binding, remote migration, and live /health verification.
- [ ] Staging API integration tests against the deployed Worker.

## Acceptance rule
A checked source-code item is not proof of deployed behavior. Remote migration, Worker deployment, secrets, and live endpoint checks must each have separate evidence in the delivery ledger.

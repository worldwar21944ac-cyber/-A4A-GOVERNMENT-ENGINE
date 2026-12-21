# A4A Repository Instructions
- Preserve the existing A4A Cloudflare staging Worker and its account; do not create a second Worker or repository.
- Keep staging and production separated. Never deploy to production or change public routes without explicit executive approval.
- Treat actor IDs and roles in request bodies as unverified claims unless a future identity-provider integration cryptographically validates them.
- AI outputs are advisory only. They cannot authorize, approve, dispatch, enforce, identify, surveil, transfer funds, or alter public infrastructure.
- All consequential operations must remain in a human-review state.
- Keep event processing idempotent and deterministic. Record decisions, refusals, and errors in the audit log.
- Never add live payment rails or external government integrations without separate approval.
- Update docs/ACCEPTANCE.md and docs/DELIVERY-LEDGER.md when implementation status changes.
- Run tests and type checks before proposing a staging deployment. Report commands and actual results; never claim an unrun test passed.

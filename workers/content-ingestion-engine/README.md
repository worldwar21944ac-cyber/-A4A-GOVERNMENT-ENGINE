# A4A Content Ingestion Engine

## Production target

This Worker is configured to reuse the existing Cloudflare D1 database:

- Database: `12roundsmedia`
- Database ID: `9739850e-67f3-4754-aa7e-0a0329679fea`
- Worker: `content-ingestion-engine`
- Source: Google Sheets HMAC-signed ingestion, Canva export, and authenticated R2 multipart uploads
- CMS behavior: Webflow items are created as drafts only. Ingestion never publishes live content.

No new D1 database is created by this repository.

## Current release gates

1. **R2 account access is unavailable in the inspected Cloudflare accounts.** The R2 API returns error 10042 (enable R2 through the Cloudflare Dashboard). Do not create a replacement bucket. Bind the existing `endway-r2` bucket only after R2 is enabled and the bucket is confirmed in the target account.
2. **Secrets must be provisioned as Worker secrets**, never committed:
   - `INGEST_HMAC_SECRET`
   - `GATEWAY_SHARED_SECRET`
   - `CANVA_ACCESS_TOKEN`
   - `WEBFLOW_TOKEN` (optional until CMS draft delivery is enabled)
3. `WEBFLOW_ACTS_COLLECTION_ID` is a non-secret Worker variable and must reference the actual Acts collection. `WEBFLOW_TOKEN` is a secret. CMS sync remains disabled until both are configured.
4. The Worker is not production-deployed by this branch. Do not deploy until the additive D1 migration has been reviewed and the R2 binding decision is resolved.

## Existing database migration

The migration is additive and creates only the content-domain tables:

- `media_acts`
- `repurposing_queue`
- `ingest_nonces`

It does not alter the existing finance, banking, payments, or audit tables in `12roundsmedia`.

After reviewing the SQL and confirming a current D1 backup/export, apply it to the existing database:

```bash
cd workers/content-ingestion-engine
npx wrangler d1 migrations apply 12roundsmedia --remote
```

Do not run `wrangler d1 create`.

## Worker deployment configuration

`wrangler.toml` binds `DB` to the existing `12roundsmedia` database. The R2 binding is deliberately omitted until Cloudflare confirms the existing bucket is available. Without R2, the Worker fails closed with `MEDIA_STORAGE_NOT_CONFIGURED` for R2/Canva media routes; Sheets-to-D1 ingestion can still operate after migration and secret setup.

When the existing R2 bucket is available, add its verified binding to `wrangler.toml`:

```toml
[[r2_buckets]]
binding = "VAULT_R2"
bucket_name = "endway-r2"
```

Then add secrets with Wrangler (values must be supplied privately):

```bash
npx wrangler secret put INGEST_HMAC_SECRET
npx wrangler secret put GATEWAY_SHARED_SECRET
npx wrangler secret put CANVA_ACCESS_TOKEN
npx wrangler secret put WEBFLOW_TOKEN
# Set WEBFLOW_ACTS_COLLECTION_ID as a Worker variable after the real collection exists.
```

The gateway secret must be sent only by the trusted internal gateway. Never put it in browser code or a query string.

## Google Sheets contract

Script Properties:

- `INGEST_HMAC_SECRET`: same value as the Worker secret
- `WORKER_INGEST_URL`: production Worker HTTPS URL ending in `/ingest/sheets`

Sheet layout (header row 6, data from row 7):

| Column | Field |
|---|---|
| B | `act_id` |
| C | `franchise` |
| D | `sequence_order` |
| E | `title` |
| F | `synopsis` |
| G | `owning_entity` |
| H | `source_format` |
| I | `r2_source_key` |
| J | `target_channel` |

The Apps Script sends batches of at most 100 rows. Each request is HMAC-signed over timestamp, nonce, and exact request body. The Worker rejects expired timestamps, invalid signatures, and reused nonces.

## Release and rights controls

- Existing act ownership is immutable. A conflicting entity assignment is rejected.
- Media source format and R2 key must be supplied together.
- R2 completion verifies stored object metadata against the owning act.
- Canva export requests must supply the owning entity and match the act record.
- `sync_license_granted` and `ai_training_permitted` remain hard-locked to zero in the queue.
- Ingested assets enter `pending_review`.
- Webflow sync creates drafts only. There is no automatic live-publish path in this Worker.
- The Worker writes an `ingest_payload_sha256` digest only. It does **not** write a `punch_attestation_sha256` or mark an asset `VERIFIED`.
- Independent `ruby-verifier` service binding is not yet confirmed in the inspected Cloudflare Worker inventory. Verification remains `PENDING` until that verifier is located, connected, and returns its own attestation.
- A PUNCH verification result is not legal publication approval or a sync license.

## Validation

The repository includes a CI type-check and Wrangler dry-run. A successful build is not a substitute for an end-to-end production test against the actual Sheets, R2, Canva, D1, and Webflow accounts.

export interface Env {
  DB: D1Database;
  VAULT_R2: R2Bucket;
  INGEST_HMAC_SECRET: string;
  WEBFLOW_TOKEN?: string;
  WEBFLOW_ACTS_COLLECTION_ID?: string;
  WEBFLOW_SYNC_MODE?: "draft" | "live";
}

type OwningEntity =
  | "12 Rounds Media LLC"
  | "Void Technology Corp."
  | "Knockout Universal Music Publishing LLC";

type SourceFormat = "WAV_48K" | "PRORES_422" | "PPTX_DECK";

interface IngestActPayload {
  act_id: string;
  franchise: string;
  sequence_order: number;
  title: string;
  synopsis: string;
  owning_entity: OwningEntity;
  source_format?: SourceFormat;
  r2_source_key?: string;
  target_channel?: string;
}

const ENTITIES: OwningEntity[] = [
  "12 Rounds Media LLC",
  "Void Technology Corp.",
  "Knockout Universal Music Publishing LLC",
];

const FORMATS: SourceFormat[] = ["WAV_48K", "PRORES_422", "PPTX_DECK"];

function hex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function sha256(value: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
}

async function verifyHmac(rawBody: string, signatureHex: string, secret: string): Promise<boolean> {
  if (!/^[a-f0-9]{64}$/i.test(signatureHex) || !secret) return false;
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const expected = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(rawBody)));
  const supplied = new Uint8Array(signatureHex.match(/.{2}/g)!.map((v) => parseInt(v, 16)));
  let diff = expected.length ^ supplied.length;
  for (let i = 0; i < expected.length; i++) diff |= expected[i] ^ (supplied[i] ?? 0);
  return diff === 0;
}

function validateRows(value: unknown): IngestActPayload[] {
  if (!value || typeof value !== "object" || !Array.isArray((value as { rows?: unknown }).rows)) {
    throw new Error("Expected JSON object with rows array");
  }
  const rows = (value as { rows: unknown[] }).rows;
  if (rows.length < 1 || rows.length > 100) throw new Error("Batch size must be 1–100");
  return rows.map((v) => {
    if (!v || typeof v !== "object") throw new Error("Invalid row");
    const r = v as Record<string, unknown>;
    const required = ["act_id", "franchise", "title", "synopsis", "owning_entity"];
    for (const k of required) if (typeof r[k] !== "string" || !String(r[k]).trim()) throw new Error(`Missing ${k}`);
    if (!Number.isInteger(r.sequence_order) || Number(r.sequence_order) < 0) throw new Error("sequence_order must be a non-negative integer");
    if (!ENTITIES.includes(r.owning_entity as OwningEntity)) throw new Error("Entity isolation check failed");
    if (r.source_format && !FORMATS.includes(r.source_format as SourceFormat)) throw new Error("Unsupported source_format");
    if (r.r2_source_key && (typeof r.r2_source_key !== "string" || r.r2_source_key.startsWith("/") || r.r2_source_key.includes(".."))) {
      throw new Error("Invalid R2 object key");
    }
    return r as unknown as IngestActPayload;
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (request.method !== "POST" || url.pathname !== "/ingest/sheets") {
      return new Response("Not Found", { status: 404 });
    }
    if (!env.INGEST_HMAC_SECRET) return Response.json({ error: "Ingestion secret is not configured" }, { status: 503 });
    const rawBody = await request.text();
    if (rawBody.length > 1_000_000) return Response.json({ error: "Payload too large" }, { status: 413 });
    if (!(await verifyHmac(rawBody, request.headers.get("X-Punch-Signature") || "", env.INGEST_HMAC_SECRET))) {
      return Response.json({ error: "Invalid HMAC signature" }, { status: 401 });
    }

    let rows: IngestActPayload[];
    try { rows = validateRows(JSON.parse(rawBody)); }
    catch (e) { return Response.json({ error: e instanceof Error ? e.message : "Invalid payload" }, { status: 400 }); }

    const statements: D1PreparedStatement[] = [];
    const actIds: string[] = [];
    for (const row of rows) {
      const attestation = await sha256(JSON.stringify({
        act_id: row.act_id, owning_entity: row.owning_entity, title: row.title,
        sequence_order: row.sequence_order, synopsis: row.synopsis, r2_source_key: row.r2_source_key ?? null
      }));
      statements.push(env.DB.prepare(
        `INSERT INTO media_acts (act_id, franchise, sequence_order, title, synopsis, owning_entity, punch_attestation_sha256)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(act_id) DO UPDATE SET franchise=excluded.franchise,
         sequence_order=excluded.sequence_order, title=excluded.title, synopsis=excluded.synopsis,
         owning_entity=excluded.owning_entity, punch_attestation_sha256=excluded.punch_attestation_sha256,
         updated_at=datetime('now')`
      ).bind(row.act_id, row.franchise, row.sequence_order, row.title, row.synopsis, row.owning_entity, attestation));

      if (row.source_format && row.r2_source_key) {
        const jobId = `JOB-${row.act_id}-${row.target_channel || "KBBR_101_2"}`;
        statements.push(env.DB.prepare(
          `INSERT INTO repurposing_queue (job_id, act_id, source_format, target_channel, r2_source_key, status,
           punch_attestation_sha256, sync_license_granted, ai_training_permitted)
           VALUES (?, ?, ?, ?, ?, 'pending_review', ?, 0, 0)
           ON CONFLICT(job_id) DO UPDATE SET r2_source_key=excluded.r2_source_key,
           punch_attestation_sha256=excluded.punch_attestation_sha256, status='pending_review',
           updated_at=datetime('now')`
        ).bind(jobId, row.act_id, row.source_format, row.target_channel || "KBBR_101_2", row.r2_source_key, attestation));
      }
      actIds.push(row.act_id);
    }

    await env.DB.batch(statements);

    // CMS sync is opt-in and draft-first. Never publish automatically by default.
    let webflowSynced = false;
    let webflowMode = "disabled";
    if (env.WEBFLOW_TOKEN && env.WEBFLOW_ACTS_COLLECTION_ID) {
      webflowMode = env.WEBFLOW_SYNC_MODE === "live" ? "live" : "draft";
      const endpoint = `https://api.webflow.com/v2/collections/${env.WEBFLOW_ACTS_COLLECTION_ID}/items${webflowMode === "live" ? "/live" : ""}`;
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { Authorization: `Bearer ${env.WEBFLOW_TOKEN}`, "Content-Type": "application/json" },
        body: JSON.stringify({ items: rows.map((r) => ({
          isArchived: false, isDraft: webflowMode !== "live",
          fieldData: { name: r.title, slug: r.act_id.toLowerCase(), "act-code": r.act_id,
            "sequence-order": r.sequence_order, "franchise-pillar": r.franchise,
            "story-read": r.synopsis }
        })) })
      });
      webflowSynced = response.ok;
      if (!response.ok) return Response.json({ status: "ingested", count: actIds.length, act_ids: actIds,
        webflow_synced: false, webflow_mode: webflowMode, webflow_error: await response.text() }, { status: 502 });
    }
    return Response.json({ status: "ingested", count: actIds.length, act_ids: actIds,
      webflow_synced: webflowSynced, webflow_mode: webflowMode });
  }
};

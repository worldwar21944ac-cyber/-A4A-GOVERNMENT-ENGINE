export interface Env {
  DB: D1Database;
  VAULT_R2: R2Bucket;
  INGEST_HMAC_SECRET: string;
  WEBFLOW_TOKEN?: string;
  WEBFLOW_ACTS_COLLECTION_ID?: string;
  GATEWAY_SHARED_SECRET: string;
  CANVA_ACCESS_TOKEN: string;
}

type OwningEntity =
  | "12 Rounds Media LLC"
  | "Void Technology Corp."
  | "Knockout Universal Music Publishing LLC";

type SourceFormat = "WAV_48K" | "PRORES_422" | "PPTX_DECK" | "CANVA_PNG" | "CANVA_PDF" | "CANVA_MP4";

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

const FORMATS: SourceFormat[] = ["WAV_48K", "PRORES_422", "PPTX_DECK", "CANVA_PNG", "CANVA_PDF", "CANVA_MP4"];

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
    if (Boolean(r.source_format) !== Boolean(r.r2_source_key)) throw new Error("source_format and r2_source_key must be supplied together");
    if (r.r2_source_key && (typeof r.r2_source_key !== "string" || r.r2_source_key.length > 1024 || r.r2_source_key.startsWith("/") || r.r2_source_key.includes(".."))) {
      throw new Error("Invalid R2 object key");
    }
    if (r.target_channel !== undefined && (typeof r.target_channel !== "string" || !/^[A-Z0-9_-]{1,64}$/.test(r.target_channel))) {
      throw new Error("Invalid target_channel");
    }
    return r as unknown as IngestActPayload;
  });
}

function constantTimeTextEqual(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const aa = encoder.encode(a);
  const bb = encoder.encode(b);
  let diff = aa.length ^ bb.length;
  const n = Math.max(aa.length, bb.length);
  for (let i = 0; i < n; i++) diff |= (aa[i] ?? 0) ^ (bb[i] ?? 0);
  return diff === 0;
}

function gatewayAuthorized(request: Request, env: Env): boolean {
  const supplied = request.headers.get("X-Gateway-Secret") || "";
  return Boolean(env.GATEWAY_SHARED_SECRET) && constantTimeTextEqual(supplied, env.GATEWAY_SHARED_SECRET);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    // All R2 and Canva operations are internal-only. Keep the gateway secret in Worker secrets.
    if (url.pathname.startsWith("/r2/multipart/") || url.pathname.startsWith("/canva/export")) {
      if (!gatewayAuthorized(request, env)) return Response.json({ error: "Unauthorized" }, { status: 401 });
      if (!env.VAULT_R2) return Response.json({ error: "Media storage is not configured", code: "MEDIA_STORAGE_NOT_CONFIGURED" }, { status: 503 });
    }

    if (request.method === "POST" && url.pathname === "/r2/multipart/create") {
      let body: { key: string; contentType: string; act_id: string; owning_entity: OwningEntity };
      try { body = await request.json() as typeof body; } catch { return Response.json({ error: "Invalid JSON" }, { status: 400 }); }
      if (typeof body.key !== "string" || !body.key || body.key.length > 1024 || body.key.startsWith("/") || body.key.includes("..") || typeof body.contentType !== "string" || !body.contentType || typeof body.act_id !== "string" || !body.act_id || !ENTITIES.includes(body.owning_entity)) {
        return Response.json({ error: "Invalid multipart metadata" }, { status: 400 });
      }
      const act = await env.DB.prepare("SELECT owning_entity FROM media_acts WHERE act_id = ?").bind(body.act_id).first<{ owning_entity: string }>();
      if (!act || act.owning_entity !== body.owning_entity) return Response.json({ error: "Act/entity mismatch" }, { status: 409 });
      const allowedTypes = ["audio/wav", "audio/x-wav", "video/quicktime", "video/mp4", "application/vnd.openxmlformats-officedocument.presentationml.presentation"];
      if (!allowedTypes.includes(body.contentType.toLowerCase())) return Response.json({ error: "Unsupported media content type" }, { status: 415 });
      const upload = await env.VAULT_R2.createMultipartUpload(body.key, {
        httpMetadata: { contentType: body.contentType },
        customMetadata: { act_id: body.act_id, owning_entity: body.owning_entity, sync_license_granted: "0", ai_training_permitted: "0" }
      });
      return Response.json({ key: upload.key, uploadId: upload.uploadId });
    }

    if (request.method === "PUT" && url.pathname === "/r2/multipart/part") {
      const key = url.searchParams.get("key") || "";
      const uploadId = url.searchParams.get("uploadId") || "";
      const partNumber = Number(url.searchParams.get("partNumber"));
      if (!key || key.startsWith("/") || key.includes("..") || !uploadId || !Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10000 || !request.body) {
        return Response.json({ error: "Invalid multipart part request" }, { status: 400 });
      }
      const part = await env.VAULT_R2.resumeMultipartUpload(key, uploadId).uploadPart(partNumber, request.body);
      return Response.json({ partNumber: part.partNumber, etag: part.etag });
    }

    if (request.method === "POST" && url.pathname === "/r2/multipart/complete") {
      let body: { key: string; uploadId: string; parts: R2UploadedPart[]; act_id: string; source_format: SourceFormat; target_channel?: string };
      try { body = await request.json() as typeof body; } catch { return Response.json({ error: "Invalid JSON" }, { status: 400 }); }
      if (typeof body.key !== "string" || !body.key || body.key.length > 1024 || body.key.startsWith("/") || body.key.includes("..") || typeof body.uploadId !== "string" || !body.uploadId || !Array.isArray(body.parts) || !body.parts.length || typeof body.act_id !== "string" || !body.act_id || !FORMATS.includes(body.source_format)) {
        return Response.json({ error: "Invalid multipart completion payload" }, { status: 400 });
      }
      const act = await env.DB.prepare("SELECT owning_entity FROM media_acts WHERE act_id = ?").bind(body.act_id).first<{ owning_entity: string }>();
      if (!act) return Response.json({ error: "Unknown act_id" }, { status: 404 });
      const obj = await env.VAULT_R2.resumeMultipartUpload(body.key, body.uploadId).complete(body.parts);
      const stored = await env.VAULT_R2.head(body.key);
      if (!stored || stored.customMetadata?.act_id !== body.act_id || stored.customMetadata?.owning_entity !== act.owning_entity ||
          stored.customMetadata?.sync_license_granted !== "0" || stored.customMetadata?.ai_training_permitted !== "0") {
        return Response.json({ error: "R2 object provenance or entity metadata mismatch" }, { status: 409 });
      }
      const channel = body.target_channel || "KBBR_101_2";
      const jobId = "JOB-" + (await sha256(body.act_id + ":" + channel + ":" + body.key));
      const ingestHash = await sha256(`${body.key}:${obj.etag}:${body.act_id}`);
      await env.DB.prepare(
        `INSERT INTO repurposing_queue (job_id, act_id, source_format, target_channel, r2_source_key, status, ingest_payload_sha256, sync_license_granted, ai_training_permitted)
         VALUES (?, ?, ?, ?, ?, 'pending_review', ?, 0, 0)
         ON CONFLICT(job_id) DO UPDATE SET r2_source_key=excluded.r2_source_key, ingest_payload_sha256=excluded.ingest_payload_sha256, punch_attestation_sha256=NULL, verification_status='PENDING',
         status='pending_review', publication_approved=0, approved_by=NULL, approved_at=NULL, updated_at=datetime('now')`
      ).bind(jobId, body.act_id, body.source_format, channel, body.key, ingestHash).run();
      return Response.json({ status: "completed_pending_review", key: obj.key, size: obj.size, job_id: jobId, ingest_sha256: ingestHash });
    }

    if (request.method === "DELETE" && url.pathname === "/r2/multipart/abort") {
      const key = url.searchParams.get("key") || "";
      const uploadId = url.searchParams.get("uploadId") || "";
      if (!key || key.startsWith("/") || key.includes("..") || !uploadId) return Response.json({ error: "Invalid abort request" }, { status: 400 });
      await env.VAULT_R2.resumeMultipartUpload(key, uploadId).abort();
      return Response.json({ status: "aborted", key });
    }

    if (request.method === "POST" && url.pathname === "/canva/export") {
      if (!env.CANVA_ACCESS_TOKEN) return Response.json({ error: "Canva token is not configured" }, { status: 503 });
      let body: { design_id: string; format?: "png" | "pdf" | "mp4"; act_id: string; owning_entity: OwningEntity; target_channel?: string };
      try { body = await request.json() as typeof body; } catch { return Response.json({ error: "Invalid JSON" }, { status: 400 }); }
      const format = body.format || "png";
      if (!body.design_id || !body.act_id || !ENTITIES.includes(body.owning_entity) || !["png", "pdf", "mp4"].includes(format)) return Response.json({ error: "Invalid Canva export payload" }, { status: 400 });
      const act = await env.DB.prepare("SELECT owning_entity FROM media_acts WHERE act_id = ?").bind(body.act_id).first<{ owning_entity: string }>();
      if (!act) return Response.json({ error: "Unknown act_id" }, { status: 404 });
      if (act.owning_entity !== body.owning_entity) return Response.json({ error: "Act/entity mismatch" }, { status: 409 });
      const start = await fetch("https://api.canva.com/rest/v1/exports", {
        method: "POST", headers: { Authorization: `Bearer ${env.CANVA_ACCESS_TOKEN}`, "Content-Type": "application/json" },
        body: JSON.stringify({ design_id: body.design_id, format: { type: format } })
      });
      if (!start.ok) return Response.json({ error: "Canva export start failed", detail: await start.text() }, { status: 502 });
      const started = await start.json() as { job?: { id?: string } };
      const exportId = started.job?.id;
      if (!exportId) return Response.json({ error: "Canva did not return an export job ID" }, { status: 502 });
      let exportUrl: string | undefined;
      for (let attempt = 0; attempt < 8; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 1500));
        const poll = await fetch(`https://api.canva.com/rest/v1/exports/${encodeURIComponent(exportId)}`, {
          headers: { Authorization: `Bearer ${env.CANVA_ACCESS_TOKEN}` }
        });
        if (!poll.ok) continue;
        const data = await poll.json() as { job?: { status?: string; urls?: string[]; error?: { message?: string } } };
        if (data.job?.status === "success" && data.job.urls?.length) { exportUrl = data.job.urls[0]; break; }
        if (data.job?.status === "failed") return Response.json({ error: "Canva export failed", detail: data.job.error?.message }, { status: 502 });
      }
      if (!exportUrl) return Response.json({ status: "processing", export_id: exportId }, { status: 202 });
      const asset = await fetch(exportUrl);
      if (!asset.ok || !asset.body) return Response.json({ error: "Canva export download failed" }, { status: 502 });
      const r2Key = `canva/${body.act_id}/${body.design_id}.${format}`;
      const mime: Record<string, string> = { png: "image/png", pdf: "application/pdf", mp4: "video/mp4" };
      await env.VAULT_R2.put(r2Key, asset.body, { httpMetadata: { contentType: mime[format] },
        customMetadata: { act_id: body.act_id, owning_entity: body.owning_entity, design_id: body.design_id, sync_license_granted: "0", ai_training_permitted: "0" } });
      const channel = body.target_channel || "CANVA_CAROUSEL";
      const jobId = "JOB-" + (await sha256(body.act_id + ":" + channel + ":" + r2Key));
      const ingestHash = await sha256(`${r2Key}:${body.design_id}:${exportId}`);
      await env.DB.prepare(
        `INSERT INTO repurposing_queue (job_id, act_id, source_format, target_channel, r2_source_key, status, ingest_payload_sha256, sync_license_granted, ai_training_permitted)
         VALUES (?, ?, 'PPTX_DECK', ?, ?, 'pending_review', ?, 0, 0)
         ON CONFLICT(job_id) DO UPDATE SET r2_source_key=excluded.r2_source_key, ingest_payload_sha256=excluded.ingest_payload_sha256, punch_attestation_sha256=NULL, verification_status='PENDING',
         status='pending_review', publication_approved=0, approved_by=NULL, approved_at=NULL, updated_at=datetime('now')`
      ).bind(jobId, body.act_id, "CANVA_" + format.toUpperCase(), channel, r2Key, ingestHash).run();
      return Response.json({ status: "exported_to_r2_pending_review", r2_key: r2Key, job_id: jobId, ingest_sha256: ingestHash });
    }

    if (request.method === "POST" && url.pathname === "/canva/export/status") {
      if (!env.CANVA_ACCESS_TOKEN) return Response.json({ error: "Canva token is not configured" }, { status: 503 });
      let body: { export_id: string; design_id: string; format: "png" | "pdf" | "mp4"; act_id: string; owning_entity: OwningEntity; target_channel?: string };
      try { body = await request.json() as typeof body; } catch { return Response.json({ error: "Invalid JSON" }, { status: 400 }); }
      if (!body.export_id || !body.design_id || !body.act_id || !ENTITIES.includes(body.owning_entity) || !["png", "pdf", "mp4"].includes(body.format)) {
        return Response.json({ error: "Invalid Canva status payload" }, { status: 400 });
      }
      const act = await env.DB.prepare("SELECT owning_entity FROM media_acts WHERE act_id = ?").bind(body.act_id).first<{ owning_entity: string }>();
      if (!act) return Response.json({ error: "Unknown act_id" }, { status: 404 });
      if (act.owning_entity !== body.owning_entity) return Response.json({ error: "Act/entity mismatch" }, { status: 409 });
      const poll = await fetch(`https://api.canva.com/rest/v1/exports/${encodeURIComponent(body.export_id)}`, {
        headers: { Authorization: `Bearer ${env.CANVA_ACCESS_TOKEN}` }
      });
      if (!poll.ok) return Response.json({ error: "Canva status request failed", detail: await poll.text() }, { status: 502 });
      const data = await poll.json() as { job?: { status?: string; urls?: string[]; error?: { message?: string } } };
      if (data.job?.status === "failed") return Response.json({ error: "Canva export failed", detail: data.job.error?.message }, { status: 502 });
      if (data.job?.status !== "success" || !data.job.urls?.length) return Response.json({ status: "processing", export_id: body.export_id }, { status: 202 });
      const asset = await fetch(data.job.urls[0]);
      if (!asset.ok || !asset.body) return Response.json({ error: "Canva export download failed" }, { status: 502 });
      const r2Key = `canva/${body.act_id}/${body.design_id}.${body.format}`;
      const mime: Record<string, string> = { png: "image/png", pdf: "application/pdf", mp4: "video/mp4" };
      await env.VAULT_R2.put(r2Key, asset.body, { httpMetadata: { contentType: mime[body.format] },
        customMetadata: { act_id: body.act_id, owning_entity: body.owning_entity, design_id: body.design_id, sync_license_granted: "0", ai_training_permitted: "0" } });
      const channel = body.target_channel || "CANVA_CAROUSEL";
      const jobId = "JOB-" + (await sha256(body.act_id + ":" + channel + ":" + r2Key));
      const ingestHash = await sha256(`${r2Key}:${body.design_id}:${body.export_id}`);
      await env.DB.prepare(
        `INSERT INTO repurposing_queue (job_id, act_id, source_format, target_channel, r2_source_key, status, ingest_payload_sha256, sync_license_granted, ai_training_permitted)
         VALUES (?, ?, 'PPTX_DECK', ?, ?, 'pending_review', ?, 0, 0)
         ON CONFLICT(job_id) DO UPDATE SET r2_source_key=excluded.r2_source_key, ingest_payload_sha256=excluded.ingest_payload_sha256, punch_attestation_sha256=NULL, verification_status='PENDING',
         status='pending_review', publication_approved=0, approved_by=NULL, approved_at=NULL, updated_at=datetime('now')`
      ).bind(jobId, body.act_id, "CANVA_" + body.format.toUpperCase(), channel, r2Key, ingestHash).run();
      return Response.json({ status: "exported_to_r2_pending_review", r2_key: r2Key, job_id: jobId, ingest_sha256: ingestHash });
    }

    if (request.method !== "POST" || url.pathname !== "/ingest/sheets") {
      return new Response("Not Found", { status: 404 });
    }
    if (!env.INGEST_HMAC_SECRET) return Response.json({ error: "Ingestion secret is not configured" }, { status: 503 });
    const rawBody = await request.text();
    if (rawBody.length > 1_000_000) return Response.json({ error: "Payload too large" }, { status: 413 });
    const timestamp = request.headers.get("X-Punch-Timestamp") || "";
    const nonce = request.headers.get("X-Punch-Nonce") || "";
    const timestampSeconds = Number(timestamp);
    const nowSeconds = Math.floor(Date.now() / 1000);
    if (!/^\d{10}$/.test(timestamp) || !Number.isSafeInteger(timestampSeconds) ||
        Math.abs(nowSeconds - timestampSeconds) > 300 || !/^[A-Za-z0-9_-]{16,128}$/.test(nonce)) {
      return Response.json({ error: "Missing, expired, or invalid request timestamp/nonce" }, { status: 401 });
    }
    const signedBody = timestamp + "." + nonce + "." + rawBody;
    if (!(await verifyHmac(signedBody, request.headers.get("X-Punch-Signature") || "", env.INGEST_HMAC_SECRET))) {
      return Response.json({ error: "Invalid HMAC signature" }, { status: 401 });
    }

    let rows: IngestActPayload[];
    try { rows = validateRows(JSON.parse(rawBody)); }
    catch (e) { return Response.json({ error: e instanceof Error ? e.message : "Invalid payload" }, { status: 400 }); }

    const nonceInsert = await env.DB.prepare(
      "INSERT OR IGNORE INTO ingest_nonces (nonce, received_at) VALUES (?, datetime('now'))"
    ).bind(nonce).run();
    if (nonceInsert.meta.changes !== 1) return Response.json({ error: "Request nonce has already been used" }, { status: 409 });

    const existing = await env.DB.prepare(
      "SELECT act_id, owning_entity FROM media_acts WHERE act_id IN (" + rows.map(() => "?").join(",") + ")"
    ).bind(...rows.map((row) => row.act_id)).all<{ act_id: string; owning_entity: string }>();
    const existingEntities = new Map((existing.results || []).map((row) => [row.act_id, row.owning_entity]));
    for (const row of rows) {
      const existingEntity = existingEntities.get(row.act_id);
      if (existingEntity && existingEntity !== row.owning_entity) {
        return Response.json({ error: "Act ownership is immutable; entity mismatch", act_id: row.act_id }, { status: 409 });
      }
    }

    const statements: D1PreparedStatement[] = [];
    const actIds: string[] = [];
    for (const row of rows) {
      const ingestHash = await sha256(JSON.stringify({
        act_id: row.act_id, owning_entity: row.owning_entity, title: row.title,
        sequence_order: row.sequence_order, synopsis: row.synopsis, r2_source_key: row.r2_source_key ?? null
      }));
      statements.push(env.DB.prepare(
        `INSERT INTO media_acts (act_id, franchise, sequence_order, title, synopsis, owning_entity, ingest_payload_sha256)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(act_id) DO UPDATE SET franchise=excluded.franchise,
         sequence_order=excluded.sequence_order, title=excluded.title, synopsis=excluded.synopsis,
         ingest_payload_sha256=excluded.ingest_payload_sha256, punch_attestation_sha256=NULL, verification_status='PENDING',
         updated_at=datetime('now')
         WHERE media_acts.owning_entity = excluded.owning_entity`
      ).bind(row.act_id, row.franchise, row.sequence_order, row.title, row.synopsis, row.owning_entity, ingestHash));

      if (row.source_format && row.r2_source_key) {
        const jobId = "JOB-" + (await sha256(row.act_id + ":" + (row.target_channel || "KBBR_101_2") + ":" + row.r2_source_key));
        statements.push(env.DB.prepare(
          `INSERT INTO repurposing_queue (job_id, act_id, source_format, target_channel, r2_source_key, status,
           ingest_payload_sha256, sync_license_granted, ai_training_permitted)
           VALUES (?, ?, ?, ?, ?, 'pending_review', ?, 0, 0)
           ON CONFLICT(job_id) DO UPDATE SET r2_source_key=excluded.r2_source_key,
           ingest_payload_sha256=excluded.ingest_payload_sha256, punch_attestation_sha256=NULL, verification_status='PENDING', status='pending_review',
           updated_at=datetime('now')`
        ).bind(jobId, row.act_id, row.source_format, row.target_channel || "KBBR_101_2", row.r2_source_key, ingestHash));
      }
      actIds.push(row.act_id);
    }

    await env.DB.batch(statements);

    const cmsPending = await env.DB.prepare(
      "SELECT act_id, franchise, sequence_order, title, synopsis FROM media_acts WHERE act_id IN (" +
      rows.map(() => "?").join(",") + ") AND webflow_item_id IS NULL"
    ).bind(...rows.map((row) => row.act_id)).all<{
      act_id: string; franchise: string; sequence_order: number; title: string; synopsis: string;
    }>();

    // CMS delivery is always draft-only. Public publishing is a separate approval action.
    let webflowSynced = false;
    const webflowMode = env.WEBFLOW_TOKEN && env.WEBFLOW_ACTS_COLLECTION_ID ? "draft" : "disabled";
    if (env.WEBFLOW_TOKEN && env.WEBFLOW_ACTS_COLLECTION_ID) {
      if (!cmsPending.results.length) {
        webflowSynced = true;
      } else {
        const endpoint = `https://api.webflow.com/v2/collections/${env.WEBFLOW_ACTS_COLLECTION_ID}/items`;
        const response = await fetch(endpoint, {
          method: "POST",
          headers: { Authorization: `Bearer ${env.WEBFLOW_TOKEN}`, "Content-Type": "application/json" },
          body: JSON.stringify({ items: cmsPending.results.map((r) => ({
            isArchived: false, isDraft: true,
            fieldData: { name: r.title, slug: r.act_id.toLowerCase(), "act-code": r.act_id,
              "sequence-order": r.sequence_order, "franchise-pillar": r.franchise,
              "story-read": r.synopsis }
          })) })
        });
        if (!response.ok) return Response.json({ status: "ingested", count: actIds.length, act_ids: actIds,
          webflow_synced: false, webflow_mode: webflowMode, webflow_error: await response.text() }, { status: 502 });
        const created = await response.json() as { items?: Array<{ id?: string }> };
        if (!Array.isArray(created.items) || created.items.length !== cmsPending.results.length ||
            created.items.some((item) => !item.id)) {
          return Response.json({ status: "ingested", count: actIds.length, act_ids: actIds,
            webflow_synced: false, webflow_mode: webflowMode, webflow_error: "Webflow response did not include one item ID per submitted draft" }, { status: 502 });
        }
        await env.DB.batch(created.items.map((item, index) =>
          env.DB.prepare("UPDATE media_acts SET webflow_item_id = ?, updated_at = datetime('now') WHERE act_id = ? AND webflow_item_id IS NULL")
            .bind(item.id, cmsPending.results[index].act_id)
        ));
        webflowSynced = true;
      }
    }
    return Response.json({ status: "ingested", count: actIds.length, act_ids: actIds,
      webflow_synced: webflowSynced, webflow_mode: webflowMode });
  }
};

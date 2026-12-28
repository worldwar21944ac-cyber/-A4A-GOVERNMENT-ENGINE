import { electLeader, evaluateA4A, evaluatePolicy, validateEvaluationInput, validateEventInput, type EventInput } from "./governance";
export interface Env { DB: D1Database; A4A_AUDIT: KVNamespace; ADMIN_TOKEN: string; APP_ENV: string }
type Outcome = "ALLOW" | "DENY" | "HOLD" | "INFO" | "ERROR";
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body, null, 2), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
function equal(a: string, b: string): boolean { const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b); if (x.length !== y.length) return false; let diff = 0; for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i]; return diff === 0; }
function authorized(request: Request, env: Env): boolean { const h = request.headers.get("authorization") ?? ""; return Boolean(env.ADMIN_TOKEN) && equal(h.startsWith("Bearer ") ? h.slice(7) : "", env.ADMIN_TOKEN); }
async function ingestEvent(request: Request, env: Env): Promise<Response> {
  if (!authorized(request, env)) return json({ error: "UNAUTHORIZED" }, 401);
  const raw = await request.text(); if (raw.length > 32768) return json({ error: "BODY_TOO_LARGE" }, 413);
  let body: unknown; try { body = JSON.parse(raw); } catch { return json({ error: "INVALID_JSON" }, 400); }
  if (!validateEventInput(body)) return json({ error: "INVALID_EVENT_SCHEMA" }, 422);
  const event: EventInput = body, decision = evaluatePolicy(event.actor_role, event.event_type);
  const insert = env.DB.prepare("INSERT OR IGNORE INTO governance_events(event_id,event_type,actor_id,actor_role,subject_ref,state,payload_json) VALUES(?,?,?,?,?,?,?)")
    .bind(event.event_id, event.event_type, event.actor_id, event.actor_role, event.subject_ref ?? null, decision.state, JSON.stringify(event.payload ?? {}));
  const audit = env.DB.prepare("INSERT INTO audit_log(event_id,actor_id,actor_role,action,outcome,reason_code,details_json) SELECT ?,?,?,?,CASE WHEN changes()=1 THEN ? ELSE 'INFO' END,CASE WHEN changes()=1 THEN ? ELSE 'DUPLICATE_EVENT_ID_NOOP' END,? ")
    .bind(event.event_id, event.actor_id, event.actor_role, "EVENT_INGEST", decision.outcome, decision.reason, JSON.stringify({ event_type: event.event_type, state: decision.state }));
  const results = await env.DB.batch([insert, audit]);
  const inserted = (results[0]?.meta?.changes ?? 0) === 1;
  return json({ status: inserted ? decision.state : "DUPLICATE_IGNORED", event_id: event.event_id, reason: inserted ? decision.reason : "DUPLICATE_EVENT_ID_NOOP" }, inserted ? 201 : 200);
}
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") {
      try {
        await env.DB.prepare("SELECT 1").first();
        return json({ service: "A4A Government Engine", status: "ok", mode: "staging-evaluation-only", environment: env.APP_ENV, database: "ready", storage_binding: Boolean(env.A4A_AUDIT), external_actions: false });
      } catch { return json({ service: "A4A Government Engine", status: "degraded", database: "unavailable", external_actions: false }, 503); }
    }
    if (request.method === "POST" && url.pathname === "/v1/evaluate") {
      const raw = await request.text(); if (raw.length > 32768) return json({ error: "BODY_TOO_LARGE" }, 413);
      let body: unknown; try { body = JSON.parse(raw); } catch { return json({ error: "INVALID_JSON" }, 400); }
      if (!validateEvaluationInput(body)) return json({ error: "INVALID_EVALUATION_INPUT" }, 422);
      const result = evaluateA4A(body);
      const nodes = body.nodes as Array<{ node_id: string; heartbeat_alive: boolean; quarantined: boolean; latency_ms: number; uptime_score: number }> | undefined;
      return json({ engine: "A4A", mode: "evaluation-only", result, leader_election: nodes ? electLeader(nodes) : null });
    }
    if (request.method === "POST" && url.pathname === "/v1/events") return ingestEvent(request, env);
    if (request.method === "GET" && url.pathname === "/v1/audit") {
      if (!authorized(request, env)) return json({ error: "UNAUTHORIZED" }, 401);
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") ?? "50") || 50));
      const rows = await env.DB.prepare("SELECT * FROM audit_log ORDER BY audit_id DESC LIMIT ?").bind(limit).all();
      return json({ records: rows.results ?? [], limit });
    }
    const match = url.pathname.match(/^\/v1\/events\/([\w.:\-]{1,128})$/);
    if (request.method === "GET" && match) {
      if (!authorized(request, env)) return json({ error: "UNAUTHORIZED" }, 401);
      const event = await env.DB.prepare("SELECT * FROM governance_events WHERE event_id = ?").bind(match[1]).first();
      if (!event) return json({ error: "NOT_FOUND" }, 404);
      const audit = await env.DB.prepare("SELECT * FROM audit_log WHERE event_id = ? ORDER BY audit_id").bind(match[1]).all();
      return json({ event, audit: audit.results ?? [] });
    }
    return json({ error: "NOT_FOUND", routes: ["GET /health", "POST /v1/evaluate", "POST /v1/events", "GET /v1/audit"] }, 404);
  },
};

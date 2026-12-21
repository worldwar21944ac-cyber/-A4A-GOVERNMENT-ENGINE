import { evaluatePolicy, validateEventInput, type EventInput } from "./governance";
export interface Env { DB: D1Database; ADMIN_TOKEN: string; APP_ENV: string }
type Outcome = "ALLOW" | "DENY" | "HOLD" | "INFO" | "ERROR";
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
function constantTimeEqual(a: string, b: string): boolean { const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b); if (x.length !== y.length) return false; let diff = 0; for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i]; return diff === 0; }
function authorized(request: Request, env: Env): boolean { const header = request.headers.get("authorization") ?? ""; const supplied = header.startsWith("Bearer ") ? header.slice(7) : ""; return Boolean(env.ADMIN_TOKEN) && constantTimeEqual(supplied, env.ADMIN_TOKEN); }
async function writeAudit(db: D1Database, eventId: string | null, actorId: string, actorRole: string, action: string, outcome: Outcome, reasonCode: string, details: Record<string, unknown> = {}): Promise<void> {
  await db.prepare("INSERT INTO audit_log(event_id,actor_id,actor_role,action,outcome,reason_code,details_json) VALUES(?,?,?,?,?,?,?)").bind(eventId, actorId, actorRole, action, outcome, reasonCode, JSON.stringify(details)).run();
}
async function ingestEvent(request: Request, env: Env): Promise<Response> {
  if (!authorized(request, env)) return json({ error: "UNAUTHORIZED" }, 401);
  let body: unknown; try { body = await request.json(); } catch { return json({ error: "INVALID_JSON" }, 400); }
  if (!validateEventInput(body)) return json({ error: "INVALID_EVENT_SCHEMA" }, 422);
  const event: EventInput = body, decision = evaluatePolicy(event.actor_role, event.event_type);
  const insert = await env.DB.prepare("INSERT OR IGNORE INTO governance_events(event_id,event_type,actor_id,actor_role,subject_ref,state,payload_json) VALUES(?,?,?,?,?,?,?)")
    .bind(event.event_id, event.event_type, event.actor_id, event.actor_role, event.subject_ref ?? null, decision.state, JSON.stringify(event.payload ?? {})).run();
  if ((insert.meta?.changes ?? 0) === 0) {
    await writeAudit(env.DB, event.event_id, event.actor_id, event.actor_role, "EVENT_INGEST", "INFO", "DUPLICATE_EVENT_ID_NOOP");
    return json({ status: "DUPLICATE_IGNORED", event_id: event.event_id });
  }
  await writeAudit(env.DB, event.event_id, event.actor_id, event.actor_role, "EVENT_INGEST", decision.outcome, decision.reason, { event_type: event.event_type, state: decision.state });
  return json({ status: decision.state, event_id: event.event_id, reason: decision.reason }, 201);
}
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") {
      try { await env.DB.prepare("SELECT 1").first(); return json({ status: "ok", service: "a4a-government-engine", environment: env.APP_ENV, database: "ready" }); }
      catch { return json({ status: "degraded", database: "unavailable" }, 503); }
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
    return json({ error: "NOT_FOUND" }, 404);
  },
};

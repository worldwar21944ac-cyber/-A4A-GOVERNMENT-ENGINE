export type GovernanceState = "RECEIVED" | "VALIDATED" | "AWAITING_HUMAN" | "APPROVED" | "REJECTED" | "COMPLETED" | "FAULT";
export type PolicyOutcome = "ALLOW" | "DENY" | "HOLD";
export interface EventInput { event_id: string; event_type: string; actor_id: string; actor_role: string; subject_ref?: string; payload?: Record<string, unknown> }
export interface PolicyDecision { state: GovernanceState; outcome: PolicyOutcome; reason: string }

const ACTIONS: Record<string, readonly string[]> = {
  MEDICAL: ["REQUEST_MEDICAL_PRIORITY"],
  PUBLIC_SAFETY: ["REQUEST_PUBLIC_SAFETY_PRIORITY"],
  BROADCAST: ["PUBLISH_BROADCAST_TEST"],
  DELIVERY: ["SIMULATE_DELIVERY"],
  AUDITOR: ["READ_AUDIT_STATUS", "SIMULATE_QUARANTINE"],
};
const HUMAN_GATED = new Set(["DEPLOY_CONTROL", "DISPATCH_EMERGENCY", "TRANSFER_FUNDS", "ENFORCE", "SURVEIL", "IDENTIFY_PERSON"]);

export interface EvaluationInput {
  actor_hat?: string;
  action?: string;
  human_authorized?: boolean;
  signature_valid?: boolean;
  location_verified?: boolean;
  consecutive_valid_samples?: number;
  latency_ms?: number;
  observer_load_mw?: number;
  nodes?: unknown[];
}
export interface EvaluationResult {
  allowed: boolean;
  state: "FAULT" | "WAIT" | "RESET" | "EXECUTE";
  refusal_code: string | null;
  risk: number;
  trace: Array<Record<string, unknown>>;
  execution?: "SIMULATED_ONLY";
}
export interface LeaderNode { node_id: string; heartbeat_alive: boolean; quarantined: boolean; latency_ms: number; uptime_score: number }

export function validateEvaluationInput(value: unknown): value is EvaluationInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const x = value as Record<string, unknown>;
  return (x.actor_hat === undefined || (typeof x.actor_hat === "string" && x.actor_hat.length <= 64))
    && (x.action === undefined || (typeof x.action === "string" && x.action.length <= 80))
    && (x.human_authorized === undefined || typeof x.human_authorized === "boolean")
    && (x.signature_valid === undefined || typeof x.signature_valid === "boolean")
    && (x.location_verified === undefined || typeof x.location_verified === "boolean")
    && (x.consecutive_valid_samples === undefined || (Number.isInteger(x.consecutive_valid_samples) && Number(x.consecutive_valid_samples) >= 0 && Number(x.consecutive_valid_samples) <= 100000))
    && (x.latency_ms === undefined || (typeof x.latency_ms === "number" && Number.isFinite(x.latency_ms) && x.latency_ms >= 0))
    && (x.observer_load_mw === undefined || (typeof x.observer_load_mw === "number" && Number.isFinite(x.observer_load_mw) && x.observer_load_mw >= 0))
    && (x.nodes === undefined || (Array.isArray(x.nodes) && x.nodes.length <= 256 && x.nodes.every(validateLeaderNode)));
}
function validateLeaderNode(value: unknown): value is LeaderNode {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const n = value as Record<string, unknown>;
  return typeof n.node_id === "string" && n.node_id.length > 0 && n.node_id.length <= 128
    && typeof n.heartbeat_alive === "boolean" && typeof n.quarantined === "boolean"
    && typeof n.latency_ms === "number" && Number.isFinite(n.latency_ms) && n.latency_ms >= 0
    && typeof n.uptime_score === "number" && Number.isFinite(n.uptime_score);
}

export function electLeader(nodes: readonly LeaderNode[]): { leader: string | null; eligible_count: number; excluded: string[] } {
  const eligible = nodes.filter(n => n.heartbeat_alive && !n.quarantined && Number.isFinite(n.latency_ms) && Number.isFinite(n.uptime_score));
  eligible.sort((a, b) => b.uptime_score - a.uptime_score || a.latency_ms - b.latency_ms || a.node_id.localeCompare(b.node_id));
  return { leader: eligible[0]?.node_id ?? null, eligible_count: eligible.length, excluded: nodes.filter(n => !eligible.includes(n)).map(n => n.node_id) };
}

export function evaluateA4A(input: EvaluationInput): EvaluationResult {
  const role = String(input.actor_hat ?? "").toUpperCase();
  const action = String(input.action ?? "");
  const authorized = input.human_authorized === true;
  const signature = input.signature_valid === true;
  const location = input.location_verified === true;
  const samples = Number(input.consecutive_valid_samples ?? 0);
  const latency = Number(input.latency_ms ?? Infinity);
  const load = Number(input.observer_load_mw ?? 0);
  const risk = Math.min(1, (signature ? 0 : 0.6) + (location ? 0 : 0.35) + (load > 50 ? 0.05 : 0));
  const trace: Array<Record<string, unknown>> = [{ layer: "AUTOMATED", state: "CHECK", result: samples >= 3 ? "DEBOUNCE_PASS" : "DEBOUNCE_HOLD" }];
  if (!signature || !location) {
    trace.push({ layer: "ALGORITHM", state: "FAULT", result: "IDENTITY_OR_LOCATION_UNVERIFIED" });
    return { allowed: false, state: "FAULT", refusal_code: "R02_IDENTITY_UNVERIFIED", risk, trace };
  }
  trace.push({ layer: "ALGORITHM", state: "VERIFY", result: "INPUTS_VALID" }, { layer: "AI", state: "VERIFY", result: "RULE_BASED_ANOMALY_SCORE", risk });
  if (!ACTIONS[role]?.includes(action)) {
    trace.push({ layer: "AWARENESS", state: "FAULT", result: "ROLE_LANE_DENIED" });
    return { allowed: false, state: "FAULT", refusal_code: "R06_ROLE_LANE_BOUNDARY", risk, trace };
  }
  if (action.startsWith("REQUEST_") && !authorized) {
    trace.push({ layer: "AWARENESS", state: "WAIT", result: "HUMAN_AUTHORIZATION_REQUIRED" });
    return { allowed: false, state: "WAIT", refusal_code: "R07_HUMAN_AUTHORIZATION_REQUIRED", risk, trace };
  }
  if (samples < 3) return { allowed: false, state: "WAIT", refusal_code: "R01_DEBOUNCE_INCOMPLETE", risk, trace };
  if (latency > 25) {
    trace.push({ layer: "AUTOMATED", state: "RESET", result: "LATENCY_THRESHOLD_EXCEEDED" });
    return { allowed: false, state: "RESET", refusal_code: "R05_LATENCY_LIMIT", risk, trace };
  }
  trace.push({ layer: "AUTONOMOUS", state: "VERIFY", result: "SIMULATION_ONLY_NO_EXTERNAL_ACTION" });
  return { allowed: true, state: "EXECUTE", refusal_code: null, risk, trace, execution: "SIMULATED_ONLY" };
}

export function validateEventInput(value: unknown): value is EventInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const event = value as Record<string, unknown>;
  return typeof event.event_id === "string" && /^[\w.:\-]{1,128}$/.test(event.event_id)
    && typeof event.event_type === "string" && /^[A-Z][A-Z0-9_.:\-]{1,79}$/.test(event.event_type)
    && typeof event.actor_id === "string" && event.actor_id.length > 0 && event.actor_id.length <= 128
    && typeof event.actor_role === "string" && event.actor_role.length > 0 && event.actor_role.length <= 64
    && (event.subject_ref === undefined || (typeof event.subject_ref === "string" && event.subject_ref.length <= 256))
    && (event.payload === undefined || (typeof event.payload === "object" && event.payload !== null && !Array.isArray(event.payload)));
}
export function evaluatePolicy(actorRole: string, eventType: string): PolicyDecision {
  if (!Object.keys(ACTIONS).includes(actorRole)) return { state: "REJECTED", outcome: "DENY", reason: "ROLE_NOT_AUTHORIZED" };
  if (HUMAN_GATED.has(eventType)) return { state: "AWAITING_HUMAN", outcome: "HOLD", reason: "HUMAN_PROCESS_REQUIRED_NO_AUTONOMOUS_ACTION" };
  return { state: "VALIDATED", outcome: "ALLOW", reason: "POLICY_VALIDATED_NO_EXTERNAL_ACTION" };
}
const TRANSITIONS: Record<GovernanceState, ReadonlySet<GovernanceState>> = {
  RECEIVED: new Set(["VALIDATED", "AWAITING_HUMAN", "REJECTED", "FAULT"]),
  VALIDATED: new Set(["AWAITING_HUMAN", "COMPLETED", "REJECTED", "FAULT"]),
  AWAITING_HUMAN: new Set(["APPROVED", "REJECTED", "FAULT"]),
  APPROVED: new Set(["COMPLETED", "FAULT"]), REJECTED: new Set(), COMPLETED: new Set(), FAULT: new Set(),
};
export function canTransition(from: GovernanceState, to: GovernanceState): boolean { return TRANSITIONS[from].has(to); }
export interface QueueItem { id: string; priority: number; createdAt: number }
export function rankQueue<T extends QueueItem>(items: readonly T[]): T[] { return [...items].sort((a,b)=>b.priority-a.priority||a.createdAt-b.createdAt||a.id.localeCompare(b.id)); }
export function applyHysteresis(active: boolean,value:number,enterAt:number,exitAt:number):boolean { if (![value,enterAt,exitAt].every(Number.isFinite)||enterAt<=exitAt) throw new Error("INVALID_HYSTERESIS_THRESHOLDS"); return active?value>exitAt:value>=enterAt; }
export interface AdvisoryFinding { classification:"NORMAL"|"ANOMALY";severity:"LOW"|"MEDIUM"|"HIGH";recommendation:string;authorization:"NONE" }
export function analyzeThreshold(observed:number,expected:number,tolerance:number):AdvisoryFinding { if (![observed,expected,tolerance].every(Number.isFinite)||tolerance<0) throw new Error("INVALID_DIAGNOSTIC_INPUT");const deviation=Math.abs(observed-expected);if(deviation<=tolerance)return{classification:"NORMAL",severity:"LOW",recommendation:"Continue monitoring; no action proposed.",authorization:"NONE"};return{classification:"ANOMALY",severity:deviation>tolerance*3?"HIGH":"MEDIUM",recommendation:"Escalate for human review; do not execute an external action.",authorization:"NONE"}; }

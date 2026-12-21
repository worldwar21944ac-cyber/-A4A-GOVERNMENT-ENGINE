export type GovernanceState = "RECEIVED" | "VALIDATED" | "AWAITING_HUMAN" | "APPROVED" | "REJECTED" | "COMPLETED" | "FAULT";
export type PolicyOutcome = "ALLOW" | "DENY" | "HOLD";
export interface EventInput { event_id: string; event_type: string; actor_id: string; actor_role: string; subject_ref?: string; payload?: Record<string, unknown> }
export interface PolicyDecision { state: GovernanceState; outcome: PolicyOutcome; reason: string }
const ALLOWED_ROLES = new Set(["CIVIC_CLERK", "AUDITOR", "REVIEWER", "SYSTEM"]);
const HUMAN_GATED_ACTIONS = new Set(["DEPLOY_CONTROL", "DISPATCH_EMERGENCY", "TRANSFER_FUNDS", "ENFORCE", "SURVEIL", "IDENTIFY_PERSON"]);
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
  if (!ALLOWED_ROLES.has(actorRole)) return { state: "REJECTED", outcome: "DENY", reason: "ROLE_NOT_AUTHORIZED" };
  if (HUMAN_GATED_ACTIONS.has(eventType)) return { state: "AWAITING_HUMAN", outcome: "HOLD", reason: "HUMAN_PROCESS_REQUIRED_NO_AUTONOMOUS_ACTION" };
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
export function rankQueue<T extends QueueItem>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => b.priority - a.priority || a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}
export function applyHysteresis(active: boolean, value: number, enterAt: number, exitAt: number): boolean {
  if (![value, enterAt, exitAt].every(Number.isFinite) || enterAt <= exitAt) throw new Error("INVALID_HYSTERESIS_THRESHOLDS");
  return active ? value > exitAt : value >= enterAt;
}
export interface AdvisoryFinding { classification: "NORMAL" | "ANOMALY"; severity: "LOW" | "MEDIUM" | "HIGH"; recommendation: string; authorization: "NONE" }
export function analyzeThreshold(observed: number, expected: number, tolerance: number): AdvisoryFinding {
  if (![observed, expected, tolerance].every(Number.isFinite) || tolerance < 0) throw new Error("INVALID_DIAGNOSTIC_INPUT");
  const deviation = Math.abs(observed - expected);
  if (deviation <= tolerance) return { classification: "NORMAL", severity: "LOW", recommendation: "Continue monitoring; no action proposed.", authorization: "NONE" };
  return { classification: "ANOMALY", severity: deviation > tolerance * 3 ? "HIGH" : "MEDIUM", recommendation: "Escalate for human review; do not execute an external action.", authorization: "NONE" };
}
export interface LeaderCandidate { nodeId: string; leaseExpiresAt: number }
export function electLeaseHolder(candidates: readonly LeaderCandidate[], now: number): string | null {
  if (!Number.isFinite(now)) throw new Error("INVALID_CLOCK");
  return candidates.filter(c => c.nodeId.length > 0 && c.leaseExpiresAt > now).map(c => c.nodeId).sort((a, b) => a.localeCompare(b))[0] ?? null;
}

import { describe, expect, it } from "vitest";
import { analyzeThreshold, applyHysteresis, canTransition, electLeader, evaluateA4A, evaluatePolicy, rankQueue, validateEvaluationInput, validateEventInput } from "../src/governance";
describe("A4A deployed evaluation behavior", () => {
  const valid = { actor_hat: "MEDICAL", action: "REQUEST_MEDICAL_PRIORITY", human_authorized: true, signature_valid: true, location_verified: true, consecutive_valid_samples: 3, latency_ms: 12, observer_load_mw: 20 };
  it("preserves the three-sample debounce and simulation-only execution", () => {
    expect(evaluateA4A(valid)).toMatchObject({ allowed: true, state: "EXECUTE", execution: "SIMULATED_ONLY", refusal_code: null });
    expect(evaluateA4A({ ...valid, consecutive_valid_samples: 2 })).toMatchObject({ allowed: false, state: "WAIT", refusal_code: "R01_DEBOUNCE_INCOMPLETE" });
  });
  it("refuses unverified inputs and unauthorized role/action pairs", () => {
    expect(evaluateA4A({ ...valid, signature_valid: false })).toMatchObject({ state: "FAULT", refusal_code: "R02_IDENTITY_UNVERIFIED" });
    expect(evaluateA4A({ ...valid, actor_hat: "VISITOR" })).toMatchObject({ state: "FAULT", refusal_code: "R06_ROLE_LANE_BOUNDARY" });
  });
  it("requires human authorization for priority requests and enforces latency ceiling", () => {
    expect(evaluateA4A({ ...valid, human_authorized: false })).toMatchObject({ state: "WAIT", refusal_code: "R07_HUMAN_AUTHORIZATION_REQUIRED" });
    expect(evaluateA4A({ ...valid, latency_ms: 26 })).toMatchObject({ state: "RESET", refusal_code: "R05_LATENCY_LIMIT" });
  });
  it("elects only live, non-quarantined nodes using uptime, latency, then node ID", () => {
    expect(electLeader([
      { node_id: "b", heartbeat_alive: true, quarantined: false, latency_ms: 10, uptime_score: 9 },
      { node_id: "a", heartbeat_alive: true, quarantined: false, latency_ms: 10, uptime_score: 9 },
      { node_id: "c", heartbeat_alive: false, quarantined: false, latency_ms: 1, uptime_score: 10 },
      { node_id: "d", heartbeat_alive: true, quarantined: true, latency_ms: 1, uptime_score: 10 },
    ])).toMatchObject({ leader: "a", eligible_count: 2, excluded: ["c", "d"] });
  });
  it("validates evaluation and event envelopes", () => {
    expect(validateEvaluationInput(valid)).toBe(true);
    expect(validateEvaluationInput({ ...valid, nodes: [{ node_id: "x" }] })).toBe(false);
    expect(validateEventInput({ event_id: "evt-1", event_type: "PERMIT_REVIEW", actor_id: "clerk-7", actor_role: "MEDICAL" })).toBe(true);
    expect(validateEventInput({ event_id: "evt-1", event_type: "bad type", actor_id: "x", actor_role: "MEDICAL" })).toBe(false);
  });
  it("keeps deterministic state, queue, hysteresis and advisory helpers", () => {
    expect(canTransition("AWAITING_HUMAN", "APPROVED")).toBe(true);
    expect(canTransition("COMPLETED", "APPROVED")).toBe(false);
    expect(rankQueue([{ id: "b", priority: 5, createdAt: 10 }, { id: "a", priority: 5, createdAt: 10 }, { id: "c", priority: 8, createdAt: 20 }]).map(x => x.id)).toEqual(["c", "a", "b"]);
    expect(applyHysteresis(false, 10, 10, 5)).toBe(true);
    expect(applyHysteresis(true, 5, 10, 5)).toBe(false);
    expect(analyzeThreshold(15, 10, 2)).toMatchObject({ classification: "ANOMALY", authorization: "NONE" });
  });
});

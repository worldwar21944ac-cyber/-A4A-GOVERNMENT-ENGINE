import { describe, expect, it } from "vitest";
import { analyzeThreshold, applyHysteresis, canTransition, electLeaseHolder, evaluatePolicy, rankQueue, validateEventInput } from "../src/governance";
describe("A4A deterministic governance core", () => {
  it("validates event envelopes and rejects malformed fields", () => {
    expect(validateEventInput({ event_id: "evt-1", event_type: "PERMIT_REVIEW", actor_id: "clerk-7", actor_role: "CIVIC_CLERK", payload: { case_ref: "case-1" } })).toBe(true);
    expect(validateEventInput({ event_id: "evt-1", event_type: "bad type", actor_id: "x", actor_role: "AUDITOR" })).toBe(false);
    expect(validateEventInput({ event_id: "evt-1", event_type: "OK", actor_id: "x", actor_role: "AUDITOR", payload: [] })).toBe(false);
  });
  it("denies unknown roles and holds consequential operations for human review", () => {
    expect(evaluatePolicy("VISITOR", "PERMIT_REVIEW").state).toBe("REJECTED");
    expect(evaluatePolicy("AUDITOR", "DISPATCH_EMERGENCY")).toMatchObject({ state: "AWAITING_HUMAN", outcome: "HOLD" });
    expect(evaluatePolicy("CIVIC_CLERK", "PERMIT_REVIEW").state).toBe("VALIDATED");
  });
  it("allows only declared finite-state transitions", () => {
    expect(canTransition("AWAITING_HUMAN", "APPROVED")).toBe(true);
    expect(canTransition("COMPLETED", "APPROVED")).toBe(false);
    expect(canTransition("REJECTED", "RECEIVED")).toBe(false);
  });
  it("ranks work deterministically with stable tie breakers", () => {
    expect(rankQueue([{ id: "b", priority: 5, createdAt: 10 }, { id: "a", priority: 5, createdAt: 10 }, { id: "c", priority: 8, createdAt: 20 }]).map(x => x.id)).toEqual(["c", "a", "b"]);
  });
  it("uses enter and exit thresholds to prevent signal chatter", () => {
    expect(applyHysteresis(false, 10, 10, 5)).toBe(true);
    expect(applyHysteresis(true, 7, 10, 5)).toBe(true);
    expect(applyHysteresis(true, 5, 10, 5)).toBe(false);
  });
  it("produces advisory diagnostics without granting authority", () => {
    expect(analyzeThreshold(15, 10, 2)).toMatchObject({ classification: "ANOMALY", severity: "MEDIUM", authorization: "NONE" });
    expect(analyzeThreshold(10, 10, 2).classification).toBe("NORMAL");
  });
  it("selects a deterministic unexpired lease candidate", () => {
    expect(electLeaseHolder([{ nodeId: "node-b", leaseExpiresAt: 200 }, { nodeId: "node-a", leaseExpiresAt: 200 }, { nodeId: "node-c", leaseExpiresAt: 99 }], 100)).toBe("node-a");
    expect(electLeaseHolder([], 100)).toBeNull();
  });
});

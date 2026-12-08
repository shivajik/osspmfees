import { test } from "node:test";
import assert from "node:assert/strict";
import { assembleState, splitState, BUCKETS } from "./parts";

function sampleState() {
  const entries = (prefix: string, n: number) =>
    Array.from({ length: n }, (_, i) => [`${prefix}_${(i * 7919) % 10007}`, { id: `${prefix}_${i}`, n: i, nested: { a: [i, "x"] } }]);
  return {
    receiptCounter: 1234,
    voucherCounter: 55,
    institutes: entries("inst", 3),
    students: entries("stu", 500),
    feePayments: entries("pay", 900),
    feeAssignments: entries("fa", 0),
    refreshTokens: [] as unknown[],
    auditLogs: Array.from({ length: 50 }, (_, i) => ({
      id: `aud_${i}`, action: "x", createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, 50 - i)).toISOString(),
    })),
  };
}

const roundTrip = (state: Record<string, unknown>) => {
  const { header, parts } = splitState(state);
  return assembleState(JSON.parse(JSON.stringify(header)), new Map(parts.map((p) => [p.id, p.json])));
};

test("split + assemble gives back exactly the same state, in the same order", () => {
  const state = sampleState();
  assert.deepEqual(roundTrip(state), JSON.parse(JSON.stringify(state)));
});

test("adding one receipt changes only a couple of parts", () => {
  const before = sampleState();
  const after = sampleState();
  after.feePayments.push(["pay_new", { id: "pay_new", n: -1, nested: { a: [0, "y"] } }]);
  after.receiptCounter += 1;
  after.auditLogs.unshift({ id: "aud_new", action: "fee.collect", createdAt: "2026-02-01T00:00:00.000Z" });
  after.auditLogs.pop(); // the log is capped, so the oldest entry drops off

  const a = new Map(splitState(before).parts.map((p) => [p.id, p.hash]));
  const changed = splitState(after).parts.filter((p) => a.get(p.id) !== p.hash).map((p) => p.id);
  // one payment bucket + at most two audit buckets (the new and the dropped entry)
  assert.ok(changed.length <= 3, `changed: ${changed.join(", ")}`);
  assert.ok(changed.some((id) => id.startsWith("feePayments#")));
  assert.deepEqual(roundTrip(after), JSON.parse(JSON.stringify(after)));
});

test("empty and missing collections survive the round trip", () => {
  const state = { receiptCounter: 1, students: [], auditLogs: [] };
  assert.deepEqual(roundTrip(state), state);
  const { parts } = splitState(state);
  assert.equal(parts.filter((p) => p.id.startsWith("students#")).length, BUCKETS);
});

test("a missing part is reported instead of silently dropping data", () => {
  const { header, parts } = splitState(sampleState());
  const map = new Map(parts.map((p) => [p.id, p.json]));
  map.delete(parts.find((p) => p.id.startsWith("feePayments#"))!.id);
  assert.throws(() => assembleState(header, map), /missing/);
});

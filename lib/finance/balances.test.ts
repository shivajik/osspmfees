import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { store } from "@/lib/db/store";
import { balanceAsOf, expenseBalances } from "@/lib/finance/balances";

const I = "inst_x";
beforeEach(() => {
  store.accounts.clear(); store.feePayments.clear(); store.expenses.clear();
  store.accounts.set("cash", { id: "cash", instituteId: I, name: "Cash", type: "CASH", openingBal: 1000, currentBal: 0, createdAt: "2026-06-01T00:00:00.000Z" });
});

function pay(id: string, day: string, amount: number, voided = false) {
  store.feePayments.set(id, {
    id, instituteId: I, assignmentId: "a", studentId: "s", receiptNo: id, amount, mode: "CASH", accountId: "cash",
    paidAt: `${day}T00:00:00.000Z`, recordedAt: `${day}T10:00:00.000Z`, createdBy: "u", createdByName: "U",
    ...(voided ? { voidedAt: day, voidedBy: "u", voidedByName: "U", voidReason: "x" } : {}),
  });
}
function spend(id: string, day: string, amount: number, createdAt = `${day}T12:00:00.000Z`) {
  store.expenses.set(id, {
    id, instituteId: I, categoryId: "c", voucherNo: id, description: id, amount,
    spentAt: `${day}T00:00:00.000Z`, mode: "CASH", accountId: "cash", status: "PAID", createdAt, createdBy: "u",
  });
}

test("opening / closing balance per expense, in date order", () => {
  pay("r1", "2026-11-01", 5000);
  spend("e1", "2026-11-02", 700);
  pay("r2", "2026-11-03", 2000);
  pay("rv", "2026-11-03", 999, true); // reversed — ignored
  spend("e2", "2026-11-04", 300);
  // entered later but dated earlier: lands between r1 and e1
  spend("e0", "2026-11-01", 100, "2026-11-20T09:00:00.000Z");

  const b = expenseBalances(I);
  assert.deepEqual(b.get("e0"), { opening: 6000, closing: 5900 });
  assert.deepEqual(b.get("e1"), { opening: 5900, closing: 5200 });
  assert.deepEqual(b.get("e2"), { opening: 7200, closing: 6900 });
});

test("previous balance = cash + bank at the start of a day", () => {
  pay("r1", "2026-10-30", 5000);
  spend("e1", "2026-10-31", 700);
  pay("r2", "2026-11-03", 2000);
  assert.equal(balanceAsOf(I, "2026-11-01"), 1000 + 5000 - 700);
  assert.equal(balanceAsOf(I, "2026-12-01"), 1000 + 5000 - 700 + 2000);
});

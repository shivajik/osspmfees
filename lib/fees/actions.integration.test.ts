/**
 * End-to-end tests of the fee server actions against the real store, with only
 * the session (who is logged in) and persistence (Supabase save) mocked.
 * Covers the client confirmation sheet scenarios plus security / abuse cases.
 */
import { test, mock, beforeEach } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = path.resolve(import.meta.dirname, "../..");
const file = (p: string) => pathToFileURL(path.join(root, p)).href;

type U = { id: string; name: string; email: string; role: string; instituteId: string | null };
let currentUser: U;
const admin: U = { id: "u_admin", name: "Admin", email: "a@x", role: "INSTITUTE_ADMIN", instituteId: "inst_a" };
const cashier: U = { id: "u_cash", name: "Cashier", email: "c@x", role: "CASHIER", instituteId: "inst_a" };
const viewer: U = { id: "u_view", name: "Viewer", email: "v@x", role: "VIEWER", instituteId: "inst_a" };
const otherSchool: U = { id: "u_other", name: "Other", email: "o@x", role: "INSTITUTE_ADMIN", instituteId: "inst_b" };

mock.module(file("lib/auth/session.ts"), { namedExports: { requireUser: async () => currentUser } });
mock.module(file("lib/db/persistence.ts"), { namedExports: { saveStore: async () => {}, loadStore: async () => {} } });

const { store } = await import("@/lib/db/store");
const A = await import("@/app/(app)/fees/actions");
const S = await import("@/lib/db/store");

const now = new Date().toISOString();
const today = now.slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

function fd(o: Record<string, string | number>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, String(v));
  return f;
}

function reset() {
  for (const k of ["institutes", "academicYears", "classes", "batches", "students", "feeStructures", "feeAssignments", "feePayments", "accounts", "transactions"] as const) {
    (store[k] as Map<string, unknown>).clear();
  }
  store.auditLogs.length = 0;
  for (const inst of ["inst_a", "inst_b"]) {
    store.accounts.set(`cash_${inst}`, { id: `cash_${inst}`, instituteId: inst, name: "Cash", type: "CASH", openingBal: 0, currentBal: 0, createdAt: now });
  }
  store.academicYears.set("ay_old", { id: "ay_old", instituteId: "inst_a", name: "2024-25", startDate: "2024-06-01", endDate: "2025-05-31", isActive: false, createdAt: now });
  store.academicYears.set("ay_cur", { id: "ay_cur", instituteId: "inst_a", name: "2025-26", startDate: "2025-06-01", endDate: "2026-05-31", isActive: true, createdAt: now });
  store.classes.set("c10", { id: "c10", instituteId: "inst_a", name: "Class 10", createdAt: now });
  for (const [id, name] of [["s1", "Ramesh"], ["s2", "Sita"]]) {
    store.students.set(id, { id, instituteId: "inst_a", admissionNo: id, name, classId: "c10", batchId: "b", academicYearId: "ay_cur", status: "ACTIVE", createdAt: now });
  }
  store.feeStructures.set("fs10", {
    id: "fs10", instituteId: "inst_a", academicYearId: "ay_cur", classId: "c10", name: "Grade 10 Fees", totalAmount: 6000,
    items: [{ head: "Admission fee", amount: 5000 }, { head: "I unit test", amount: 300 }, { head: "I term exam", amount: 700 }],
    createdAt: now,
  });
  currentUser = admin;
}
beforeEach(reset);

async function setupOldYear(studentId = "s1", amount = 1000) {
  const r = await A.setupStudentFees(fd({ studentId, mode: "CUSTOM", academicYearId: "ay_old", items: `Tuition fee:${amount}` }));
  assert.ok(r.assignmentId, r.error);
  return r.assignmentId!;
}
async function assignCurrent(studentId = "s1") {
  const r = await A.assignFees(fd({ feeStructureId: "fs10", studentId, carryForward: "on" }));
  assert.equal(r.error, undefined);
  return Array.from(store.feeAssignments.values()).find((a) => a.studentId === studentId && a.feeStructureId === "fs10")!;
}
function collect(assignmentId: string, heads: { head: string; amount: number }[], extra: Record<string, string | number> = {}) {
  const amount = heads.reduce((s, h) => s + h.amount, 0) - Number(extra.discount ?? 0);
  return A.collectFee(fd({ assignmentId, amount, mode: "CASH", accountId: "cash_inst_a", feeHeads: JSON.stringify(heads), ...extra }));
}
const cash = () => store.accounts.get("cash_inst_a")!.currentBal;

// --- PDF 4: previous year balance ------------------------------------------------

test("previous-year dues carry forward once and are settled first", async () => {
  const oldId = await setupOldYear();
  assert.ok((await collect(oldId, [{ head: "Tuition fee", amount: 400 }])).paymentId);
  const cur = await assignCurrent();
  const old = store.feeAssignments.get(oldId)!;

  assert.equal(old.carriedForwardTo, cur.id);
  assert.equal(S.assignmentBalance(old), 0);
  assert.equal(cur.previousBalance, 600);
  assert.equal(S.assignmentBalance(cur), 6600);
  // The old year cannot be collected against any more.
  assert.match((await collect(oldId, [{ head: "Tuition fee", amount: 100 }])).error ?? "", /carried forward/);

  const r = await collect(cur.id, [{ head: "Previous year balance", amount: 600 }, { head: "Admission fee", amount: 400 }]);
  const p = store.feePayments.get(r.paymentId!)!;
  assert.equal(p.appliedToPrevious, 600);
  assert.equal(p.appliedToCurrent, 400);
  assert.equal(S.assignmentBalance(cur), 5600);
});

test("carry-forward runs only once even if assigned again", async () => {
  await setupOldYear();
  const cur = await assignCurrent();
  await A.assignFees(fd({ feeStructureId: "fs10", studentId: "s1", carryForward: "on" }));
  assert.equal(store.feeAssignments.get(cur.id)!.previousBalance, 1000);
});

// --- PDF 5: partial payments + head allocation -----------------------------------

test("partial payments by head, then full settlement marks PAID", async () => {
  const cur = await assignCurrent("s2");
  await collect(cur.id, [{ head: "Admission fee", amount: 2000 }]);
  await collect(cur.id, [{ head: "Admission fee", amount: 3000 }, { head: "I unit test", amount: 300 }]);
  assert.equal(cur.status, "PARTIAL");
  assert.deepEqual(S.assignmentHeadOutstanding(cur).filter((h) => h.amount > 0), [{ head: "I term exam", amount: 700 }]);
  await collect(cur.id, [{ head: "I term exam", amount: 700 }]);
  assert.equal(cur.status, "PAID");
  assert.equal(S.assignmentBalance(cur), 0);
  assert.equal(cash(), 6000);
});

test("rejects over-collection, unknown heads, tampered totals and overpayment", async () => {
  const cur = await assignCurrent("s2");
  assert.match((await collect(cur.id, [{ head: "I unit test", amount: 301 }])).error ?? "", /exceeds/);
  assert.match((await collect(cur.id, [{ head: "Board exam fees", amount: 100 }])).error ?? "", /not charged/);
  // Tampered request: heads say 500 but amount says 100.
  const t = await A.collectFee(fd({ assignmentId: cur.id, amount: 100, mode: "CASH", accountId: "cash_inst_a", feeHeads: JSON.stringify([{ head: "Admission fee", amount: 500 }]) }));
  assert.match(t.error ?? "", /add up/);
  assert.match((await A.collectFee(fd({ assignmentId: cur.id, amount: 7000, mode: "CASH", accountId: "cash_inst_a", feeHeads: "[]" }))).error ?? "", /exceeds/);
  assert.match((await A.collectFee(fd({ assignmentId: cur.id, amount: -5, mode: "CASH", accountId: "cash_inst_a", feeHeads: "[]" }))).error ?? "", /./);
  assert.match((await A.collectFee(fd({ assignmentId: cur.id, amount: 100, mode: "CASH", accountId: "cash_inst_a", feeHeads: "not json" }))).error ?? "", /Invalid fee head/);
  assert.equal(store.feePayments.size, 0);
  assert.equal(cash(), 0);
});

test("payment date: backdated accepted, future and too-old rejected", async () => {
  const cur = await assignCurrent("s2");
  const r = await collect(cur.id, [{ head: "I unit test", amount: 100 }], { paidOn: daysAgo(3) });
  assert.equal(store.feePayments.get(r.paymentId!)!.paidAt.slice(0, 10), daysAgo(3));
  assert.match((await collect(cur.id, [{ head: "I unit test", amount: 100 }], { paidOn: daysAgo(-1) })).error ?? "", /future/);
  assert.match((await collect(cur.id, [{ head: "I unit test", amount: 100 }], { paidOn: daysAgo(400) })).error ?? "", /days old/);
  assert.ok((await collect(cur.id, [{ head: "I unit test", amount: 100 }], { paidOn: today })).paymentId);
});

test("cheque payments need cheque details; discount is not cash", async () => {
  const cur = await assignCurrent("s2");
  assert.match((await collect(cur.id, [{ head: "I unit test", amount: 300 }], { mode: "CHEQUE" })).error ?? "", /Cheque number/);
  const r = await collect(cur.id, [{ head: "Admission fee", amount: 1000 }], { discount: 200, discountReason: "Sibling" });
  assert.ok(r.paymentId, r.error);
  assert.equal(cash(), 800);
  assert.equal(S.assignmentBalance(cur), 5000);
});

// --- PDF 3: conditional TC fee ------------------------------------------------------

test("TC fee: add, block duplicates on every path, collect, block removal", async () => {
  const cur = await assignCurrent("s2");
  assert.equal((await A.addFeeCharge(fd({ assignmentId: cur.id, head: "TC fees", amount: 200, reason: "TC requested" })))?.error, undefined);
  assert.equal(S.assignmentBalance(cur), 6200);
  assert.match((await A.addFeeCharge(fd({ assignmentId: cur.id, head: "TC fees", amount: 200 })))?.error ?? "", /already charged/);
  // The bug found in manual testing: a second TC via "custom fees for this student".
  const dup = await A.setupStudentFees(fd({ studentId: "s2", mode: "CUSTOM", academicYearId: "ay_cur", items: "TC fees:200" }));
  assert.match(dup.error ?? "", /already charged/);
  // Same head twice in one custom entry is also refused.
  const twice = await A.setupStudentFees(fd({ studentId: "s1", mode: "CUSTOM", academicYearId: "ay_cur", items: "TC fees:200, TC fees:200" }));
  assert.match(twice.error ?? "", /added twice/);
  // A different year is fine.
  assert.ok((await A.setupStudentFees(fd({ studentId: "s2", mode: "CUSTOM", academicYearId: "ay_old", items: "TC fees:200" }))).assignmentId);

  await collect(cur.id, [{ head: "TC fees", amount: 200 }]);
  const chargeId = cur.extraItems![0].id;
  assert.match((await A.removeFeeCharge(fd({ assignmentId: cur.id, chargeId })))?.error ?? "", /already collected/);
});

test("removing an uncollected charge restores the balance; re-pricing keeps charges", async () => {
  const cur = await assignCurrent("s2");
  await A.addFeeCharge(fd({ assignmentId: cur.id, head: "Board exam fees", amount: 500 }));
  // Editing the structure must not wipe the student's extra charge.
  await A.updateStructure(fd({ id: "fs10", name: "Grade 10 Fees", totalAmount: 6500, classId: "c10", academicYearId: "ay_cur", items: "Admission fee:5500, I unit test:300, I term exam:700" }));
  assert.equal(cur.totalPayable, 7000);
  await A.removeFeeCharge(fd({ assignmentId: cur.id, chargeId: cur.extraItems![0].id }));
  assert.equal(cur.totalPayable, 6500);
  assert.equal(cur.extraItems!.length, 0);
});

test("custom head needs a reason", async () => {
  const cur = await assignCurrent("s2");
  assert.match((await A.addFeeCharge(fd({ assignmentId: cur.id, head: "Bus fine", amount: 50 })))?.error ?? "", /reason/);
  assert.equal((await A.addFeeCharge(fd({ assignmentId: cur.id, head: "Bus fine", amount: 50, reason: "Lost pass" })))?.error, undefined);
});

// --- PDF 6: audit, edit, reversal ---------------------------------------------------

test("edit keeps history and never changes the amount", async () => {
  const cur = await assignCurrent("s2");
  const { paymentId } = await collect(cur.id, [{ head: "Admission fee", amount: 1000 }]);
  await A.updatePayment(fd({ paymentId: paymentId!, amount: 99999, mode: "UPI", reference: "UTR1", reason: "Wrong mode" }));
  const p = store.feePayments.get(paymentId!)!;
  assert.equal(p.amount, 1000);
  assert.equal(p.mode, "UPI");
  assert.equal(p.history?.[0].mode, "CASH");
  assert.equal(cur.totalPaid, 1000);
  assert.ok(store.auditLogs.some((l) => l.action === "fee.payment_update"));
});

test("reversal restores balance, debits the account, keeps the record, and is one-time", async () => {
  const cur = await assignCurrent("s2");
  const { paymentId } = await collect(cur.id, [{ head: "Admission fee", amount: 1000 }]);
  assert.match((await A.reversePayment(fd({ paymentId: paymentId!, reason: "" })))?.error ?? "", /reason/);
  assert.equal((await A.reversePayment(fd({ paymentId: paymentId!, reason: "Cheque bounced" })))?.error, undefined);

  const p = store.feePayments.get(paymentId!)!;
  assert.ok(p.voidedAt);
  assert.equal(cur.totalPaid, 0);
  assert.equal(cur.status, "PENDING");
  assert.equal(cash(), 0);
  assert.ok(Array.from(store.transactions.values()).some((t) => t.direction === "DEBIT" && t.amount === 1000));
  // The reversed head is owed again and can be collected.
  assert.equal(S.assignmentHeadOutstanding(cur).find((h) => h.head === "Admission fee")!.amount, 5000);
  assert.match((await A.reversePayment(fd({ paymentId: paymentId!, reason: "again" })))?.error ?? "", /already reversed/);
  assert.match((await A.updatePayment(fd({ paymentId: paymentId!, mode: "UPI" })))?.error ?? "", /reversed/);
});

test("reversing a discount-only receipt adjusts the discount, not cash", async () => {
  const cur = await assignCurrent("s2");
  const { paymentId } = await collect(cur.id, [{ head: "I unit test", amount: 300 }], { discount: 300, discountReason: "Staff ward" });
  assert.equal(cur.collectionDiscount, 300);
  await A.reversePayment(fd({ paymentId: paymentId!, reason: "Not approved" }));
  assert.equal(cur.collectionDiscount, 0);
  assert.equal(cash(), 0);
  assert.equal(Array.from(store.transactions.values()).length, 0);
});

test("a carried-forward year is frozen: no reversal, no new charges", async () => {
  const oldId = await setupOldYear();
  const { paymentId } = await collect(oldId, [{ head: "Tuition fee", amount: 400 }]);
  await assignCurrent();
  assert.match((await A.reversePayment(fd({ paymentId: paymentId!, reason: "test" })))?.error ?? "", /carried forward/);
  assert.match((await A.addFeeCharge(fd({ assignmentId: oldId, head: "TC fees", amount: 200 })))?.error ?? "", /closed/);
});

// --- Security: roles and tenant isolation -------------------------------------------

test("cashier can collect and edit but cannot reverse or change charges; viewer cannot collect", async () => {
  const cur = await assignCurrent("s2");
  currentUser = cashier;
  const { paymentId } = await collect(cur.id, [{ head: "Admission fee", amount: 500 }]);
  assert.ok(paymentId);
  assert.match((await A.reversePayment(fd({ paymentId: paymentId!, reason: "test" })))?.error ?? "", /Not authorized/);
  assert.match((await A.addFeeCharge(fd({ assignmentId: cur.id, head: "TC fees", amount: 200 })))?.error ?? "", /Not authorized/);
  currentUser = viewer;
  assert.match((await collect(cur.id, [{ head: "Admission fee", amount: 500 }])).error ?? "", /Not authorized/);
});

test("another school cannot touch this school's fees, receipts or accounts", async () => {
  const cur = await assignCurrent("s2");
  const { paymentId } = await collect(cur.id, [{ head: "Admission fee", amount: 500 }]);
  currentUser = otherSchool;
  assert.match((await collect(cur.id, [{ head: "Admission fee", amount: 100 }], { accountId: "cash_inst_b" })).error ?? "", /not found/);
  assert.match((await A.reversePayment(fd({ paymentId: paymentId!, reason: "hack" })))?.error ?? "", /not found/);
  assert.match((await A.updatePayment(fd({ paymentId: paymentId!, mode: "UPI" })))?.error ?? "", /not found/);
  assert.match((await A.addFeeCharge(fd({ assignmentId: cur.id, head: "TC fees", amount: 1 })))?.error ?? "", /not found/);
  // Using this school's assignment with the other school's account is refused too.
  currentUser = admin;
  assert.match((await collect(cur.id, [{ head: "Admission fee", amount: 100 }], { accountId: "cash_inst_b" })).error ?? "", /Invalid account/);
});

test("every money-changing action is audit logged", async () => {
  const cur = await assignCurrent("s2");
  const { paymentId } = await collect(cur.id, [{ head: "Admission fee", amount: 500 }]);
  await A.addFeeCharge(fd({ assignmentId: cur.id, head: "TC fees", amount: 200 }));
  await A.reversePayment(fd({ paymentId: paymentId!, reason: "test" }));
  const actions = store.auditLogs.map((l) => l.action);
  for (const a of ["fee.collect", "fee_charge.add", "fee.payment_reverse"]) assert.ok(actions.includes(a), a);
});

// --- Simple counter form (one amount, set freely per student) ---------------------

test("simple form: any amount per student, carried dues added, nothing else recorded", async () => {
  await setupOldYear("s2", 800);
  const r = await A.setupStudentFees(fd({ studentId: "s2", mode: "CUSTOM", academicYearId: "ay_cur", items: "School fees:5000", carryForward: "on" }));
  const a = store.feeAssignments.get(r.assignmentId!)!;
  assert.equal(a.totalPayable, 5000);
  assert.equal(a.discount, 0);
  assert.equal(a.discountReason, undefined);
  assert.equal(a.previousBalance, 800);
  assert.equal(S.assignmentBalance(a), 5800);
  assert.match((await collect(a.id, [{ head: "Previous year balance", amount: 800 }, { head: "School fees", amount: 5001 }])).error ?? "", /exceeds/);
  assert.ok((await collect(a.id, [{ head: "Previous year balance", amount: 800 }, { head: "School fees", amount: 5000 }])).paymentId);
  assert.equal(a.status, "PAID");
});

// --- Set fee for a student (no structure) and fees at enrolment ---------------------

const St = await import("@/app/(app)/students/actions");

test("set fee only: one amount, no structure, nothing paid", async () => {
  const r = await A.setStudentFee(fd({ studentId: "s1", amount: 5000 }));
  assert.ok(r.assignmentId, r.error);
  const a = store.feeAssignments.get(r.assignmentId!)!;
  assert.equal(a.feeStructureId, "");
  assert.equal(a.academicYearId, "ay_cur"); // defaults to the current year
  assert.equal(S.assignmentBalance(a), 5000);
  assert.equal(r.paymentId, undefined);
});

test("set fee with already-paid: receipt created, cash credited, old dues cleared first", async () => {
  await setupOldYear("s1", 800);
  const r = await A.setStudentFee(fd({ studentId: "s1", amount: 5000, paid: 2000 }));
  assert.ok(r.paymentId, r.error);
  const a = store.feeAssignments.get(r.assignmentId!)!;
  const p = store.feePayments.get(r.paymentId!)!;
  assert.equal(p.amount, 2000);
  assert.deepEqual(p.feeHeadBreakup, [{ head: "Previous year balance", amount: 800 }, { head: "Tuition fee", amount: 1200 }]);
  assert.equal(S.assignmentBalance(a), 3800);
  assert.equal(cash(), 2000);
});

test("set fee rejects bad input and saves nothing", async () => {
  assert.match((await A.setStudentFee(fd({ studentId: "s1", amount: 0 }))).error ?? "", /fee/i);
  assert.match((await A.setStudentFee(fd({ studentId: "s1", amount: 1000, paid: 1500 }))).error ?? "", /more than the fee/);
  assert.match((await A.setStudentFee(fd({ studentId: "s1", amount: 1000, paid: 100, mode: "CHEQUE" }))).error ?? "", /cheque/i);
  assert.match((await A.setStudentFee(fd({ studentId: "nope", amount: 1000 }))).error ?? "", /not found/);
  assert.equal(store.feeAssignments.size, 0);
  assert.equal(store.feePayments.size, 0);
  currentUser = cashier;
  assert.match((await A.setStudentFee(fd({ studentId: "s1", amount: 1000 }))).error ?? "", /Not authorized/);
  currentUser = otherSchool;
  assert.match((await A.setStudentFee(fd({ studentId: "s1", amount: 1000 }))).error ?? "", /not found/);
});

test("enrol with fee and already-paid creates student, fee and receipt", async () => {
  store.batches.set("b10", { id: "b10", instituteId: "inst_a", classId: "c10", academicYearId: "ay_cur", name: "10-A", createdAt: now });
  const base = { name: "New Kid", classId: "c10", batchId: "b10", academicYearId: "ay_cur" };
  const r = await St.createStudent(fd({ ...base, admissionNo: "201", items: "Admission fee:3000, Tuition fee:2000", feePaid: 1000 }));
  assert.ok(r && r.studentId && !r.error, r?.error);
  const a = Array.from(store.feeAssignments.values()).find((x) => x.studentId === r!.studentId)!;
  assert.equal(S.assignmentBalance(a), 4000);

  // No fee typed → student only, fees left for later.
  const r2 = await St.createStudent(fd({ ...base, admissionNo: "202" }));
  assert.ok(r2?.studentId);
  assert.equal(Array.from(store.feeAssignments.values()).filter((x) => x.studentId === r2!.studentId).length, 0);

  // Paid more than fee → refused before the student is created.
  const r3 = await St.createStudent(fd({ ...base, admissionNo: "203", items: "Tuition fee:1000", feePaid: 2000 }));
  assert.match(r3?.error ?? "", /more than the fee/);
  assert.ok(!Array.from(store.students.values()).some((s) => s.admissionNo === "203"));
});

// --- Fee heads: each head once, everywhere ------------------------------------------

test("set fee with heads: total is the sum, each head collectable on its own", async () => {
  const r = await A.setStudentFee(fd({ studentId: "s1", items: "Admission fee:3000, I unit test:300, I term exam:700" }));
  const a = store.feeAssignments.get(r.assignmentId!)!;
  assert.equal(S.assignmentBalance(a), 4000);
  assert.deepEqual(S.assignmentHeadOutstanding(a).map((h) => h.head), ["Admission fee", "I unit test", "I term exam"]);
});

test("duplicate heads are refused in every fee form (case and spacing ignored)", async () => {
  const dupItems = "Admission fee:1000, admission  FEE :500";
  const msg = /added twice/;
  assert.match((await A.createStructure(fd({ name: "Dup", totalAmount: 1500, classId: "c10", academicYearId: "ay_cur", items: dupItems })))?.error ?? "", msg);
  assert.match((await A.updateStructure(fd({ id: "fs10", name: "Grade 10 Fees", totalAmount: 1500, classId: "c10", academicYearId: "ay_cur", items: dupItems })))?.error ?? "", msg);
  assert.equal(store.feeStructures.get("fs10")!.items.length, 3); // unchanged
  assert.match((await A.setupStudentFees(fd({ studentId: "s1", mode: "CUSTOM", academicYearId: "ay_cur", items: dupItems }))).error ?? "", msg);
  assert.match((await A.setStudentFee(fd({ studentId: "s1", items: dupItems }))).error ?? "", msg);
  const ok = await A.setStudentFee(fd({ studentId: "s1", items: "Tuition fee:1000" }));
  assert.match((await A.updateAssignment(fd({ assignmentId: ok.assignmentId!, feeStructureId: "", items: dupItems, discount: 0 })))?.error ?? "", msg);
  assert.equal(store.feeAssignments.size, 1);
});

test("fee structure total always equals its heads", async () => {
  await A.createStructure(fd({ name: "Grade 9", totalAmount: 99999, classId: "c10", academicYearId: "ay_old", items: "Tuition fee:4000, I unit test:300" }));
  const fs = Array.from(store.feeStructures.values()).find((f) => f.name === "Grade 9")!;
  assert.equal(fs.totalAmount, 4300);
});

// --- Other fees typed at the counter --------------------------------------------

test("other fees: charged and paid on one receipt, cash and dues stay right, reversal removes them", async () => {
  const a = await assignCurrent();
  const r = await collect(a.id, [{ head: "Admission fee", amount: 1000 }], {
    otherFees: JSON.stringify([{ head: "ID card", amount: 50 }, { head: "Uniform", amount: 800 }]),
  });
  assert.ok(r.paymentId, r.error);
  const p = store.feePayments.get(r.paymentId!)!;
  assert.equal(p.amount, 1850);
  assert.equal(cash(), 1850);
  assert.equal(a.totalPayable, 6850);
  assert.equal(a.totalPaid, 1850);
  assert.equal(S.assignmentBalance(a), 5000);
  assert.deepEqual(S.assignmentHeadOutstanding(a).filter((h) => h.head === "ID card" || h.head === "Uniform").map((h) => h.amount), [0, 0]);

  // same other fee again, or one that clashes with a structure head, is refused
  assert.match((await collect(a.id, [], { otherFees: JSON.stringify([{ head: "id card", amount: 50 }]) })).error ?? "", /already a fee head/);
  assert.match((await collect(a.id, [], { otherFees: JSON.stringify([{ head: "X", amount: 5 }]) })).error ?? "", /name/);

  const rev = await A.reversePayment(fd({ paymentId: p.id, reason: "wrong entry" }));
  assert.equal(rev?.error, undefined);
  assert.equal(cash(), 0);
  assert.equal(a.totalPaid, 0);
  assert.equal(a.totalPayable, 6000);
  assert.equal(S.assignmentBalance(a), 6000);
});

test("other fees can be collected from a fully paid student", async () => {
  const a = await assignCurrent();
  await collect(a.id, [{ head: "Admission fee", amount: 5000 }, { head: "I unit test", amount: 300 }, { head: "I term exam", amount: 700 }]);
  assert.equal(S.assignmentBalance(a), 0);
  const r = await A.collectFee(fd({ assignmentId: a.id, amount: 0, mode: "CASH", accountId: "cash_inst_a", feeHeads: "[]", otherFees: JSON.stringify([{ head: "TC fees", amount: 200 }]) }));
  assert.ok(r.paymentId, r.error);
  assert.equal(cash(), 6200);
  assert.equal(S.assignmentBalance(a), 0);
  assert.equal(a.status, "PAID");
});

test("set fee with a typed previous-year balance: it is due and settled first", async () => {
  const r = await A.setStudentFee(fd({ studentId: "s2", academicYearId: "ay_cur", items: "Tuition fee:3000", previousBalance: 1200, paid: 1000, mode: "CASH" }));
  assert.ok(r.paymentId, r.error);
  const a = store.feeAssignments.get(r.assignmentId!)!;
  assert.equal(a.previousBalance, 1200);
  assert.equal(S.assignmentBalance(a), 3200);
  assert.equal(S.previousDue(a), 200);
});

// --- Division-wise fee structure ---------------------------------------------------

test("a structure for one division is assigned only to that division", async () => {
  store.batches.set("bA", { id: "bA", instituteId: "inst_a", classId: "c10", academicYearId: "ay_cur", name: "A", createdAt: now });
  store.batches.set("bB", { id: "bB", instituteId: "inst_a", classId: "c10", academicYearId: "ay_cur", name: "B", createdAt: now });
  store.students.get("s1")!.batchId = "bA";
  store.students.get("s2")!.batchId = "bB";

  const r = await A.createStructure(fd({ name: "10 A Science", classId: "c10", batchId: "bA", academicYearId: "ay_cur", totalAmount: 9000, items: "Tuition fee:9000" }));
  assert.equal(r?.error, undefined);
  const fs = Array.from(store.feeStructures.values()).find((f) => f.name === "10 A Science")!;
  assert.equal(fs.batchId, "bA");

  const assigned = await A.assignFees(fd({ feeStructureId: fs.id }));
  assert.equal(assigned.created, 1);
  const owners = Array.from(store.feeAssignments.values()).filter((a) => a.feeStructureId === fs.id).map((a) => a.studentId);
  assert.deepEqual(owners, ["s1"]);

  // a division from another class is refused
  store.classes.set("c9", { id: "c9", instituteId: "inst_a", name: "Class 9", createdAt: now });
  store.batches.set("b9", { id: "b9", instituteId: "inst_a", classId: "c9", academicYearId: "ay_cur", name: "A", createdAt: now });
  const bad = await A.createStructure(fd({ name: "Wrong", classId: "c10", batchId: "b9", academicYearId: "ay_cur", totalAmount: 100, items: "Tuition fee:100" }));
  assert.match(bad?.error ?? "", /division/);
});

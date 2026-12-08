/**
 * In-memory data store for preview / demo.
 * Replace with Prisma-backed repositories in production — the shape mirrors prisma/schema.prisma.
 */
import { hashSync } from "bcryptjs";
import { uid } from "@/lib/utils";
import { ROLES, type Role } from "@/lib/auth/rbac";
import { headOutstanding, PREVIOUS_BALANCE_HEAD, type HeadAmount } from "@/lib/fees/rules";
import { CONDITIONAL_FEE_HEADS } from "@/lib/fee-heads";

export interface Institute {
  id: string;
  name: string;
  code: string;
  address?: string;
  phone?: string;
  email?: string;
  status: "ACTIVE" | "SUSPENDED";
  createdAt: string;
  updatedAt: string;
}

export interface User {
  id: string;
  email: string;
  name: string;
  phone?: string;
  passwordHash: string;
  role: Role;
  instituteId: string | null;
  active: boolean;
  failedLoginCount: number;
  lockedUntil: number | null;
  /** Forces a password change on next login (seeded accounts, admin-assigned temp passwords). */
  mustChangePassword: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AcademicYear {
  id: string; instituteId: string; name: string;
  startDate: string; endDate: string; isActive: boolean; createdAt: string;
}
export interface ClassRecord {
  id: string; instituteId: string; name: string; code?: string; createdAt: string;
}
export interface Batch {
  id: string; instituteId: string; classId: string; academicYearId: string; name: string; createdAt: string;
}
export interface Student {
  id: string; instituteId: string; admissionNo: string; name: string;
  guardianName?: string; phone?: string; email?: string;
  classId: string; batchId: string; academicYearId: string;
  status: "ACTIVE" | "INACTIVE"; createdAt: string;
}

export interface FeeStructure {
  id: string; instituteId: string; academicYearId: string; classId: string;
  /** Only this division (section) of the class; empty = every division. */
  batchId?: string;
  name: string; totalAmount: number; dueDate?: string;
  items: { head: string; amount: number }[];
  createdAt: string;
}
export interface FeeAssignment {
  id: string; instituteId: string; studentId: string;
  /** Shared fee structure this student is charged under — empty for custom fees. */
  feeStructureId: string;
  /**
   * Fees defined for this one student instead of a shared structure. Village
   * schools rarely have a class-wide structure, so the counter can set the
   * heads per student; `feeStructureId` is empty when these are in use.
   */
  customName?: string;
  customItems?: { head: string; amount: number }[];
  /**
   * Conditional charges added to this one student on top of the structure or
   * custom heads — e.g. TC fees once a Transfer Certificate is requested.
   */
  extraItems?: FeeCharge[];
  /** Denormalised for year-wise ledgers (copied from the fee structure). */
  academicYearId?: string;
  discount: number;
  /** Who approved / applied the discount. */
  discountBy?: string; discountByName?: string; discountReason?: string;
  /** Outstanding carried forward from earlier academic years at assignment time. */
  previousBalance?: number;
  /** Assignment ids whose balance was rolled into previousBalance. */
  carriedFrom?: string[];
  /** Set on an old assignment once its balance was carried into a newer year. */
  carriedForwardTo?: string;
  totalPayable: number; totalPaid: number;
  /** Total concessions granted at the collection counter (part of totalPaid). */
  collectionDiscount?: number;
  status: "PENDING" | "PARTIAL" | "PAID"; createdAt: string; updatedAt?: string;
}
export interface FeeCharge {
  id: string; head: string; amount: number; reason?: string;
  addedAt: string; addedBy: string; addedByName: string;
}
export type PaymentMode = "CASH" | "BANK" | "CARD" | "UPI" | "CHEQUE" | "ONLINE";
export interface ChequeDetails {
  chequeNo: string; chequeDate: string; bankName: string; branch?: string;
}
export interface FeePayment {
  id: string; instituteId: string; assignmentId: string; studentId: string;
  receiptNo: string; amount: number; mode: PaymentMode; accountId?: string;
  /** Fee type head this payment was collected against (summary of the breakup). */
  feeHead?: string;
  /** Per-head split when a payment settles multiple fee heads at once. */
  feeHeadBreakup?: { head: string; amount: number }[];

  /** Split of this payment across carried-forward dues and the current year. */
  appliedToPrevious?: number; appliedToCurrent?: number;
  /** Concession granted at the counter — settles dues without cash movement. */
  discount?: number; discountBy?: string; discountByName?: string; discountReason?: string;
  cheque?: ChequeDetails;
  reference?: string; paidAt: string; createdBy: string; createdByName: string;
  updatedAt?: string; updatedBy?: string; updatedByName?: string;
  /** When the receipt was keyed in; `paidAt` is when the money was received. */
  recordedAt?: string;
  /** Prior values of every edit, oldest first — receipts are never silently changed. */
  history?: { at: string; by: string; byName: string; mode: PaymentMode; reference?: string; chequeNo?: string; reason?: string }[];
  /** Set when the receipt was reversed. A reversed receipt no longer counts toward any total. */
  voidedAt?: string; voidedBy?: string; voidedByName?: string; voidReason?: string;
}

/**
 * A receipt for money taken from anyone without a fee record — e.g. a student
 * who left two years ago and comes back for a TC. Kept apart from FeePayment
 * so student balances and fee reports are never touched by it.
 */
export interface OtherReceipt {
  id: string; instituteId: string; receiptNo: string;
  /** Who paid, as typed at the counter. */
  name: string; className?: string; phone?: string;
  items: { head: string; amount: number }[];
  amount: number; mode: PaymentMode; accountId: string;
  cheque?: ChequeDetails; reference?: string;
  paidAt: string; recordedAt: string; createdBy: string; createdByName: string;
  voidedAt?: string; voidedBy?: string; voidedByName?: string; voidReason?: string;
}

export interface ExpenseCategory {
  id: string; instituteId: string; name: string; createdAt: string; updatedAt?: string;
}
export interface Expense {
  id: string; instituteId: string; categoryId: string;
  voucherNo: string; description: string; amount: number;
  spentAt: string; mode: PaymentMode; accountId?: string;
  cheque?: ChequeDetails;
  status: "PAID" | "DRAFT"; createdAt: string; createdBy: string;
  updatedAt?: string; updatedBy?: string; updatedByName?: string;
}


export interface Account {
  id: string; instituteId: string; name: string;
  type: "BANK" | "CASH"; bankName?: string; accountNo?: string; ifsc?: string;
  openingBal: number; currentBal: number; createdAt: string;
}
export interface Transaction {
  id: string; instituteId: string; accountId: string;
  direction: "CREDIT" | "DEBIT"; amount: number; balanceAfter: number;
  reference?: string; paymentId?: string; expenseId?: string; otherReceiptId?: string;
  occurredAt: string; createdAt: string;
}

export interface AuditLog {
  id: string; instituteId: string | null; actorId: string; actorEmail: string;
  action: string; entity: string; entityId?: string;
  meta?: Record<string, unknown>; ip?: string; createdAt: string;
}

export type Store = {
  institutes: Map<string, Institute>;
  users: Map<string, User>;
  refreshTokens: Map<string, { userId: string; createdAt: number }>;
  passwordResets: Map<string, { userId: string; expiresAt: number; usedAt: number | null }>;
  academicYears: Map<string, AcademicYear>;
  classes: Map<string, ClassRecord>;
  batches: Map<string, Batch>;
  students: Map<string, Student>;
  feeStructures: Map<string, FeeStructure>;
  feeAssignments: Map<string, FeeAssignment>;
  feePayments: Map<string, FeePayment>;
  otherReceipts: Map<string, OtherReceipt>;
  expenseCategories: Map<string, ExpenseCategory>;
  expenses: Map<string, Expense>;
  accounts: Map<string, Account>;
  transactions: Map<string, Transaction>;
  receiptCounter: number;
  voucherCounter: number;
  auditLogs: AuditLog[];
};

/** A Map that counts its writes, so indexes built from it know when they are stale. */
export class VersionedMap<K, V> extends Map<K, V> {
  version = 0;
  set(k: K, v: V) { this.version++; return super.set(k, v); }
  delete(k: K) { this.version++; return super.delete(k); }
  clear() { this.version++; super.clear(); }
}

const g = globalThis as unknown as { __ledgerly_store?: Store };

function seed(): Store {
  const now = new Date().toISOString();

  const institutes = new Map<string, Institute>();
  const users = new Map<string, User>();
  const academicYears = new Map<string, AcademicYear>();
  const classes = new Map<string, ClassRecord>();
  const batches = new Map<string, Batch>();
  const students = new Map<string, Student>();
  const feeStructures = new Map<string, FeeStructure>();
  const feeAssignments = new Map<string, FeeAssignment>();
  const feePayments = new Map<string, FeePayment>();
  const expenseCategories = new Map<string, ExpenseCategory>();
  const expenses = new Map<string, Expense>();
  const accounts = new Map<string, Account>();
  const transactions = new Map<string, Transaction>();

  const pw = hashSync("Password123!", 10);

  // OSSPM Mandal — Om Shivkrupa Shikshan Prasarak Mandal branches
  // Source: https://www.osspmandal.com/branches
  const osspmBranches: Array<{ code: string; name: string; address: string }> = [
    { code: "VGGSS", name: "Late. Vimalbai G. Gaikwad Secondary School", address: "Gaikwad Jalgaon, Tq. Shevgaon, Dist. Ahilyanagar" },
    { code: "KDSS",  name: "Late. Kishanrao Dhanve Secondary School",   address: "Bharadi, Tq. Ambad, Dist. Jalna" },
    { code: "SSR",   name: "Secondary School, Rui",                     address: "Rui, Tq. Ambad, Dist. Jalna" },
    { code: "SSSS",  name: "Shree Shaneshwar Secondary School",         address: "Limbe Jalgaon, Tq. Gangapur, Dist. Chhatrapati Sambhajinagar" },
    { code: "OBM",   name: "Om Balak Mandir",                           address: "Sahakar Nagar, Chhatrapati Sambhajinagar" },
    { code: "OSS",   name: "Om Secondary School",                       address: "Sahakar Nagar, Chhatrapati Sambhajinagar" },
    { code: "GPES",  name: "Late. Gangadhar Patil English School",      address: "Gaikwad Jalgaon, Tq. Shevgaon, Dist. Ahilyanagar" },
    { code: "SESR",  name: "Sai English School, Rui",                   address: "Rui, Tq. Ambad, Dist. Jalna" },
    { code: "THS",   name: "The Tesla High School",                     address: "Deolai Area, Chhatrapati Sambhajinagar" },
    { code: "VGHSS", name: "Late. Vimalbai G. Gaikwad Sec & Higher Secondary School", address: "Gaikwad Jalgaon, Tq. Shevgaon, Dist. Ahilyanagar" },
    { code: "AJC",   name: "Adarsh Junior College",                     address: "Gaikwad Jalgaon, Tq. Shevgaon, Dist. Ahilyanagar" },
    { code: "SSHSS", name: "Shree Shaneshwar Higher Secondary School",  address: "Limbe Jalgaon, Tq. Gangapur, Dist. Chhatrapati Sambhajinagar" },
  ];

  const mk = (email: string, name: string, role: Role, instituteId: string | null): User => ({
    id: `usr_${email.replace(/[^a-z0-9]/gi, "_").toLowerCase()}`,
    email, name, passwordHash: pw, role, instituteId,
    active: true, failedLoginCount: 0, lockedUntil: null, mustChangePassword: true,
    createdAt: now, updatedAt: now,
  });

  // Super admin for OSSPM Mandal
  const superUser = mk("super@osspmandal.com", "OSSPM Super Admin", ROLES.SUPER_ADMIN, null);
  users.set(superUser.id, superUser);

  for (const b of osspmBranches) {
    const id = `inst_${b.code.toLowerCase()}`;
    institutes.set(id, {
      id, name: b.name, code: b.code,
      address: b.address, email: `${b.code.toLowerCase()}@osspmandal.com`,
      phone: undefined,
      status: "ACTIVE", createdAt: now, updatedAt: now,
    });

    const slug = b.code.toLowerCase();
    const branchUsers: User[] = [
      mk(`admin.${slug}@osspmandal.com`,      `${b.name} — Admin`,      ROLES.INSTITUTE_ADMIN, id),
      mk(`accountant.${slug}@osspmandal.com`, `${b.name} — Accountant`, ROLES.ACCOUNTANT,      id),
      mk(`cashier.${slug}@osspmandal.com`,    `${b.name} — Cashier`,    ROLES.CASHIER,         id),
    ];
    branchUsers.forEach((u) => users.set(u.id, u));

    // Minimal per-institute scaffolding: an active academic year + a cash account
    const ayId = `ay_${slug}_2526`;
    academicYears.set(ayId, {
      id: ayId, instituteId: id, name: "2025-26",
      startDate: "2025-06-01", endDate: "2026-05-31", isActive: true, createdAt: now,
    });
    const cashId = `ac_${slug}_cash`;
    accounts.set(cashId, {
      id: cashId, instituteId: id, name: "Cash in Hand",
      type: "CASH", openingBal: 0, currentBal: 0, createdAt: now,
    });
  }

  return {
    institutes, users, refreshTokens: new Map(), passwordResets: new Map(),
    academicYears, classes, batches, students,
    feeStructures, feeAssignments, feePayments, otherReceipts: new Map(),
    expenseCategories, expenses, accounts, transactions,
    receiptCounter: 1000, voucherCounter: 500,
    auditLogs: [],
  };
}

export const store: Store = g.__ledgerly_store ?? (g.__ledgerly_store = seed());
// A process that started before other receipts existed has no map for them yet.
store.otherReceipts ??= new Map();
// Payments live in a write-counting map so the per-assignment index stays correct.
if (!(store.feePayments instanceof VersionedMap)) store.feePayments = new VersionedMap(store.feePayments);

type StoreState = Omit<Store, "receiptCounter" | "voucherCounter" | "auditLogs"> & {
  receiptCounter: number;
  voucherCounter: number;
  auditLogs: AuditLog[];
};

const mapKeys: Array<keyof Omit<StoreState, "receiptCounter" | "voucherCounter" | "auditLogs">> = [
  "institutes", "users", "refreshTokens", "passwordResets", "academicYears", "classes",
  "batches", "students", "feeStructures", "feeAssignments", "feePayments", "otherReceipts",
  "expenseCategories", "expenses", "accounts", "transactions",
];

export function exportStoreState(): Record<string, unknown> {
  const state: Record<string, unknown> = {
    receiptCounter: store.receiptCounter,
    voucherCounter: store.voucherCounter,
    auditLogs: store.auditLogs,
  };
  for (const key of mapKeys) {
    const map = store[key] as Map<string, unknown>;
    state[key] = Array.from(map.entries());
  }
  return state;
}

export function importStoreState(value: unknown): void {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const state = value as Record<string, unknown>;
  for (const key of mapKeys) {
    const entries = state[key];
    if (Array.isArray(entries)) {
      (store[key] as Map<string, unknown>).clear();
      for (const entry of entries) {
        if (Array.isArray(entry) && entry.length === 2 && typeof entry[0] === "string") {
          let record = entry[1];
          // Legacy snapshots predate `mustChangePassword`; default missing
          // values to true so accounts persisted before this field existed
          // are still forced to rotate off the shared seed password.
          if (key === "users" && record && typeof record === "object" && typeof (record as User).mustChangePassword !== "boolean") {
            record = { ...(record as User), mustChangePassword: true };
          }
          (store[key] as Map<string, unknown>).set(entry[0], record);
        }
      }
    }
  }
  if (typeof state.receiptCounter === "number") store.receiptCounter = state.receiptCounter;
  if (typeof state.voucherCounter === "number") store.voucherCounter = state.voucherCounter;
  if (Array.isArray(state.auditLogs)) store.auditLogs = state.auditLogs as AuditLog[];
}

export function findUserByEmail(email: string): User | undefined {
  for (const u of store.users.values()) if (u.email.toLowerCase() === email.toLowerCase()) return u;
}

export function scopeByInstitute<T extends { instituteId: string }>(rows: Iterable<T>, instituteId: string | null): T[] {
  const arr = Array.from(rows);
  if (instituteId === null) return arr;
  return arr.filter((r) => r.instituteId === instituteId);
}

export function pushAudit(entry: Omit<AuditLog, "id" | "createdAt">) {
  store.auditLogs.unshift({ ...entry, id: uid("aud"), createdAt: new Date().toISOString() });
  if (store.auditLogs.length > 500) store.auditLogs.length = 500;
}

export function nextReceiptNo(): string {
  store.receiptCounter += 1;
  return `RCP-${store.receiptCounter}`;
}
export function nextVoucherNo(): string {
  store.voucherCounter += 1;
  return `VCH-${store.voucherCounter}`;
}

// ---------------------------------------------------------------------------
// Fee ledger helpers (previous balance / year-wise dues)
// ---------------------------------------------------------------------------

export interface AssignmentFees {
  name: string;
  totalAmount: number;
  items: { head: string; amount: number }[];
  /** True when the fees are defined on the assignment rather than a shared structure. */
  custom: boolean;
}

/**
 * What a student is charged, from whichever source applies — the shared fee
 * structure, or the per-student heads captured at the counter.
 */
export function assignmentFees(a: FeeAssignment): AssignmentFees {
  const base = baseFees(a);
  const extras = (a.extraItems ?? []).map((e) => ({ head: e.head, amount: e.amount }));
  return {
    ...base,
    totalAmount: base.totalAmount + extraChargesTotal(a),
    items: [...base.items, ...extras],
  };
}

/** Structure or per-student heads only — conditional extra charges excluded. */
export function baseFees(a: FeeAssignment): AssignmentFees {
  const fs = store.feeStructures.get(a.feeStructureId);
  if (fs) return { name: fs.name, totalAmount: fs.totalAmount, items: fs.items, custom: false };
  const items = a.customItems ?? [];
  return {
    name: a.customName || "Custom fees",
    // Fall back to the stored payable for assignments written before heads existed.
    totalAmount: items.length
      ? items.reduce((sum, i) => sum + i.amount, 0)
      : a.totalPayable + a.discount - extraChargesTotal(a),
    items,
    custom: true,
  };
}

export function extraChargesTotal(a: FeeAssignment): number {
  return (a.extraItems ?? []).reduce((sum, e) => sum + e.amount, 0);
}

/** Reversed receipts stay on record for audit but never count toward totals. */
export function isActivePayment(p: FeePayment): boolean {
  return !p.voidedAt;
}

/**
 * Payments grouped by assignment. Reports call `assignmentPayments` several
 * times for every assignment; scanning every receipt each time made a report
 * cost (assignments × receipts). Rebuilt whenever the payments map changes
 * (add, delete, reload). Reversals flip `voidedAt` in place, so activity is
 * checked on every read instead of being baked into the index.
 */
let paymentIndex: { map: Map<string, FeePayment>; version: number; byAssignment: Map<string, FeePayment[]> } | null = null;
function paymentsByAssignment(): Map<string, FeePayment[]> {
  const map = store.feePayments;
  const version = map instanceof VersionedMap ? map.version : -1;
  if (paymentIndex && version >= 0 && paymentIndex.map === map && paymentIndex.version === version) return paymentIndex.byAssignment;
  const byAssignment = new Map<string, FeePayment[]>();
  for (const p of map.values()) {
    const list = byAssignment.get(p.assignmentId);
    if (list) list.push(p); else byAssignment.set(p.assignmentId, [p]);
  }
  paymentIndex = { map, version, byAssignment };
  return byAssignment;
}

/** Active payments on an assignment. */
export function assignmentPayments(assignmentId: string): FeePayment[] {
  return (paymentsByAssignment().get(assignmentId) ?? []).filter(isActivePayment);
}

/**
 * True when a receipt is only for fees typed at the counter (TC, ID card…):
 * every rupee on it is one of the charges it added, with no discount. Such a
 * receipt should not show the student's yearly payable / paid / balance.
 */
export function isOtherFeeOnlyReceipt(p: FeePayment, a: FeeAssignment | undefined): boolean {
  if (!a || (p.discount ?? 0) > 0 || p.amount <= 0) return false;
  const added = (a.extraItems ?? [])
    .filter((e) => e.reason === `Collected on receipt ${p.receiptNo}`)
    .reduce((sum, e) => sum + e.amount, 0);
  return added === p.amount;
}

/** Concessions granted at the collection counter on active receipts. */
export function counterDiscount(a: FeeAssignment): number {
  return assignmentPayments(a.id).reduce((sum, p) => sum + (p.discount ?? 0), 0);
}

/** Every concession on an assignment: set on the fee + given at the counter. */
export function totalDiscount(a: FeeAssignment): number {
  return a.discount + counterDiscount(a);
}

/** Carried-forward dues on an assignment that are still unpaid. */
export function previousDue(a: FeeAssignment): number {
  return Math.max(0, (a.previousBalance ?? 0) - a.totalPaid);
}

/** Per-head amounts still owed, previous-year balance first. */
export function assignmentHeadOutstanding(a: FeeAssignment): HeadAmount[] {
  const fees = assignmentFees(a);
  // A structure total can exceed its listed heads (or a legacy assignment may
  // have none); expose the remainder so the full balance stays collectable.
  const residual = fees.totalAmount - fees.items.reduce((sum, i) => sum + i.amount, 0);
  const charged = residual > 0 ? [...fees.items, { head: "Other fees", amount: residual }] : fees.items;
  return headOutstanding(
    charged,
    assignmentPayments(a.id).map((p) => (p.feeHeadBreakup ?? []).filter((h) => h.head !== PREVIOUS_BALANCE_HEAD)),
    previousDue(a),
  );
}

/** Academic year of an assignment, falling back to its fee structure. */
export function assignmentYearId(a: FeeAssignment): string {
  return a.academicYearId ?? store.feeStructures.get(a.feeStructureId)?.academicYearId ?? "";
}

/** Current-year payable + carried-forward previous balance. */
export function grossPayable(a: FeeAssignment): number {
  return a.totalPayable + (a.previousBalance ?? 0);
}

/**
 * What the student actually owes after every concession: gross payable minus
 * counter discounts (fee-level discounts are already out of `totalPayable`).
 */
export function netPayable(a: FeeAssignment): number {
  return Math.max(0, grossPayable(a) - counterDiscount(a));
}

/** Money actually received — `totalPaid` also counts counter discounts. */
export function cashPaid(a: FeeAssignment): number {
  return Math.max(0, a.totalPaid - counterDiscount(a));
}

/** Outstanding on an assignment (0 once the balance has been carried forward). */
export function assignmentBalance(a: FeeAssignment): number {
  if (a.carriedForwardTo) return 0;
  return Math.max(0, grossPayable(a) - a.totalPaid);
}

export function assignmentStatusFor(a: FeeAssignment): "PENDING" | "PARTIAL" | "PAID" {
  if (a.totalPaid <= 0) return "PENDING";
  return a.totalPaid >= grossPayable(a) ? "PAID" : "PARTIAL";
}

/** Chronological sort key for an academic year (start date, then name). */
export function yearSortKey(yearId: string): string {
  const y = store.academicYears.get(yearId);
  return `${y?.startDate ?? "9999"}-${y?.name ?? yearId}`;
}

export interface LedgerRow {
  assignment: FeeAssignment;
  yearId: string;
  yearName: string;
  structureName: string;
  previousBalance: number;
  currentFees: number;
  discount: number;
  grossPayable: number;
  paid: number;
  balance: number;
  carriedForward: boolean;
}

/** Year-wise fee ledger for a student, oldest year first. */
/**
 * Conditional heads (TC, board, eligibility) already charged to a student in an
 * academic year, across every assignment — structure, custom and extra charges.
 * Lower-cased for comparison.
 */
export function conditionalHeadsCharged(studentId: string, yearId: string): Set<string> {
  const conditional = new Set(CONDITIONAL_FEE_HEADS.map((h) => h.toLowerCase()));
  const out = new Set<string>();
  for (const a of store.feeAssignments.values()) {
    if (a.studentId !== studentId || assignmentYearId(a) !== yearId) continue;
    for (const i of assignmentFees(a).items) {
      const h = i.head.toLowerCase();
      if (conditional.has(h)) out.add(h);
    }
  }
  return out;
}

export function studentLedger(studentId: string): LedgerRow[] {
  return Array.from(store.feeAssignments.values())
    .filter((a) => a.studentId === studentId)
    .sort((a, b) => yearSortKey(assignmentYearId(a)).localeCompare(yearSortKey(assignmentYearId(b))))
    .map((a) => {
      const yearId = assignmentYearId(a);
      return {
        assignment: a,
        yearId,
        yearName: store.academicYears.get(yearId)?.name ?? "—",
        structureName: assignmentFees(a).name,
        previousBalance: a.previousBalance ?? 0,
        currentFees: a.totalPayable,
        discount: a.discount,
        grossPayable: grossPayable(a),
        paid: a.totalPaid,
        balance: assignmentBalance(a),
        carriedForward: !!a.carriedForwardTo,
      };
    });
}

/**
 * Open assignments from academic years earlier than `yearId` whose balance has
 * not yet been carried forward — these become the "previous balance".
 */
export function openPriorAssignments(studentId: string, yearId: string): FeeAssignment[] {
  const key = yearSortKey(yearId);
  return Array.from(store.feeAssignments.values()).filter((a) => {
    if (a.studentId !== studentId) return false;
    if (a.carriedForwardTo) return false;
    const ay = assignmentYearId(a);
    if (!ay || ay === yearId) return false;
    if (yearSortKey(ay).localeCompare(key) >= 0) return false;
    return assignmentBalance(a) > 0;
  });
}

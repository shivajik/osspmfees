/**
 * "Where did this amount come from?" — the breakdown shown when a report
 * amount is clicked. Every builder returns plain data (no JSX) so it can be
 * loaded on demand by a server action and rendered by the client popup.
 */
import {
  assignmentBalance,
  assignmentFees,
  assignmentPayments,
  assignmentYearId,
  cashPaid,
  counterDiscount,
  isActivePayment,
  netPayable,
  scopeByInstitute,
  store,
  type FeeAssignment,
  type FeePayment,
} from "@/lib/db/store";
import { formatCurrency, formatDate } from "@/lib/utils";
import { PREVIOUS_BALANCE_HEAD } from "@/lib/fees/rules";
import { countedPreviousBalance, filterAssignments, studentHeadRows } from "./fee-heads";

export type Tone = "muted" | "good" | "warn" | "info";
export type Cell = string | { text: string; href?: string; tone?: Tone; bold?: boolean };
export interface Section {
  heading?: string;
  note?: string;
  columns: string[];
  rows: Cell[][];
  total?: Cell[];
}
export interface Explanation {
  title: string;
  description?: string;
  /** Headline figures, e.g. Charged − Discount = Payable. */
  summary?: { label: string; value: string; tone?: Tone }[];
  sections: Section[];
}

/** Everything a clickable amount can ask about. Filters mirror the report's. */
export type ExplainKey =
  | { kind: "student"; studentId: string; yearId?: string }
  | { kind: "assignmentDiscount"; assignmentId: string }
  | { kind: "collection"; from?: string; to?: string; instituteId?: string; classId?: string }
  | { kind: "students"; metric: "payable" | "received" | "balance"; classId?: string; yearId?: string; instituteId?: string; onlyDues?: boolean }
  | { kind: "head"; head?: string; metric: "charged" | "discount" | "received" | "pending"; classId?: string; yearId?: string; instituteId?: string }
  | { kind: "discounts"; classId?: string; yearId?: string; instituteId?: string }
  | { kind: "expenses"; categoryId?: string; instituteId?: string }
  | { kind: "ledger"; type: "BANK" | "CASH"; instituteId?: string };

const rs = (v: number) => formatCurrency(v);
const money = (v: number, tone?: Tone, bold?: boolean): Cell => ({ text: rs(v), tone, bold });
const link = (text: string, href: string, bold?: boolean): Cell => ({ text, href, bold });
const sumBy = <T,>(xs: T[], f: (x: T) => number) => xs.reduce((s, x) => s + f(x), 0);
const ledgerHref = (studentId: string) => `/fees/students/${studentId}`;
const receiptHref = (id: string) => `/fees/receipts/${id}`;
const className = (classId?: string) => (classId ? store.classes.get(classId)?.name ?? "" : "");
const yearName = (id?: string) => (id ? store.academicYears.get(id)?.name ?? "" : "");
const instName = (id?: string | null) => (id ? store.institutes.get(id)?.name ?? "" : "");
const filterText = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(" · ");

function headsOf(p: FeePayment) {
  return p.feeHeadBreakup?.length ? p.feeHeadBreakup.map((h) => `${h.head} ${rs(h.amount)}`).join(", ") : p.feeHead || "Fee";
}

/** Group amounts by a label, biggest first, as a two-column section. */
function grouped<T>(heading: string, label: string, xs: T[], key: (x: T) => string, amount: (x: T) => number, tone?: Tone): Section {
  const m = new Map<string, { n: number; v: number }>();
  for (const x of xs) {
    const k = key(x) || "—";
    const g = m.get(k) ?? { n: 0, v: 0 };
    g.n += 1; g.v += amount(x);
    m.set(k, g);
  }
  const rows = Array.from(m, ([k, g]) => ({ k, ...g })).sort((a, b) => b.v - a.v);
  return {
    heading,
    columns: [label, "Count", "Amount"],
    rows: rows.map((r) => [r.k, String(r.n), money(r.v, tone)]),
    total: ["Total", String(sumBy(rows, (r) => r.n)), money(sumBy(rows, (r) => r.v), tone, true)],
  };
}

export function explain(key: ExplainKey, scope: string | null): Explanation {
  switch (key.kind) {
    case "student": return student(key.studentId, key.yearId, scope);
    case "assignmentDiscount": return assignmentDiscount(key.assignmentId, scope);
    case "collection": return collection(key, scope);
    case "students": return students(key, scope);
    case "head": return head(key, scope);
    case "discounts": return discounts(key, scope);
    case "expenses": return expenses(key.categoryId, scope);
    case "ledger": return ledger(key.type, scope);
  }
}

const notFound = (title = "Not found"): Explanation => ({ title, sections: [] });

/** One student: per year how fees → discount → payable → paid → balance, and every receipt. */
function student(studentId: string, yearId: string | undefined, scope: string | null): Explanation {
  const s = store.students.get(studentId);
  if (!s || (scope && s.instituteId !== scope)) return notFound();
  const assignments = filterAssignments(
    Array.from(store.feeAssignments.values()).filter((a) => a.studentId === s.id),
    { yearId },
  ).sort((a, b) => yearName(assignmentYearId(a)).localeCompare(yearName(assignmentYearId(b))));

  const perYear = assignments.map((a) => {
    const fees = assignmentFees(a);
    const counter = counterDiscount(a);
    return { a, fees, counter, prev: a.previousBalance ?? 0, payable: netPayable(a), received: cashPaid(a), balance: assignmentBalance(a) };
  });
  // Headline figures come from the report's own row, so they always match the
  // amount that was clicked.
  const row = studentHeadRows(assignments).rows[0];
  const included = new Set(assignments.map((a) => a.id));
  const previous = sumBy(assignments, (a) => countedPreviousBalance(a, included));
  const payments = assignments.flatMap((a) => assignmentPayments(a.id)).sort((x, y) => x.paidAt.localeCompare(y.paidAt));
  const tot = (f: (r: (typeof perYear)[number]) => number) => sumBy(perYear, f);

  return {
    title: `${s.name} — how the amounts are worked out`,
    description: filterText(`Admission #${s.admissionNo}`, className(s.classId), yearName(yearId) || "All years"),
    summary: [
      { label: "Fees charged", value: rs(tot((r) => r.fees.totalAmount)) },
      ...(previous > 0 ? [{ label: "+ Previous year balance", value: rs(previous) }] : []),
      { label: "− Discount", value: rs(tot((r) => r.a.discount + r.counter)), tone: "info" },
      { label: "= Payable", value: rs(row?.payable ?? 0) },
      { label: "− Received (cash)", value: rs(row?.received ?? 0), tone: "good" },
      { label: "= Balance", value: rs(row?.balance ?? 0), tone: "warn" },
    ],
    sections: [
      ...perYear.map((r): Section => ({
        heading: `${yearName(assignmentYearId(r.a)) || "Year"} — fees charged by head${r.a.carriedForwardTo ? " (balance carried forward to next year)" : ""}`,
        columns: ["Fee head", "Amount"],
        rows: [
          ...r.fees.items.map((i): Cell[] => [i.head, money(i.amount)]),
          ...(r.fees.totalAmount - sumBy(r.fees.items, (i) => i.amount) > 0
            ? [["Other fees", money(r.fees.totalAmount - sumBy(r.fees.items, (i) => i.amount))] as Cell[]] : []),
          ...(r.prev > 0 ? [[
            countedPreviousBalance(r.a, included) > 0 ? PREVIOUS_BALANCE_HEAD : `${PREVIOUS_BALANCE_HEAD} (carried from the year above)`,
            money(r.prev),
          ] as Cell[]] : []),
          ...(r.a.discount > 0 ? [[{ text: `Discount on assignment${r.a.discountReason ? ` (${r.a.discountReason})` : ""} — by ${r.a.discountByName ?? "—"}`, tone: "info" as Tone }, money(-r.a.discount, "info")]] : []),
          ...(r.counter > 0 ? [[{ text: "Discount at counter (see receipts below)", tone: "info" as Tone }, money(-r.counter, "info")]] : []),
          ["Payable", money(r.payable, undefined, true)],
          ["Received (cash)", money(r.received, "good")],
        ],
        total: ["Balance", money(r.balance, "warn", true)],
      })),
      {
        heading: "Receipts (money received)",
        columns: ["Date", "Receipt #", "Fee heads", "Mode", "Discount", "Cash received"],
        rows: payments.map((p) => [
          formatDate(p.paidAt), link(p.receiptNo, receiptHref(p.id)), headsOf(p), p.mode,
          p.discount ? money(p.discount, "info") : "—", money(p.amount, "good"),
        ]),
        total: ["Total", "", "", "", money(sumBy(payments, (p) => p.discount ?? 0), "info"), money(sumBy(payments, (p) => p.amount), "good", true)],
      },
    ],
  };
}

/** One assignment's total discount: the assignment discount plus each counter receipt. */
function assignmentDiscount(assignmentId: string, scope: string | null): Explanation {
  const a = store.feeAssignments.get(assignmentId);
  if (!a || (scope && a.instituteId !== scope)) return notFound();
  const s = store.students.get(a.studentId);
  const fees = assignmentFees(a);
  const counter = assignmentPayments(a.id).filter((p) => (p.discount ?? 0) > 0);
  const total = a.discount + sumBy(counter, (p) => p.discount ?? 0);
  return {
    title: `Discount — ${s?.name ?? "Student"}`,
    description: filterText(s && `Admission #${s.admissionNo}`, className(s?.classId), yearName(assignmentYearId(a))),
    summary: [
      { label: "Fees charged", value: rs(fees.totalAmount) },
      ...((a.previousBalance ?? 0) > 0 ? [{ label: "+ Previous year balance", value: rs(a.previousBalance ?? 0) }] : []),
      { label: "− Total discount", value: rs(total), tone: "info" },
      { label: "= Payable", value: rs(netPayable(a)) },
    ],
    sections: [{
      heading: "Each discount given",
      columns: ["Given", "Date", "Receipt #", "Approved by", "Reason", "Amount"],
      rows: [
        ...(a.discount > 0 ? [["On fee assignment", "—", "—", a.discountByName ?? "—", a.discountReason ?? "—", money(a.discount, "info")] as Cell[]] : []),
        ...counter.map((p): Cell[] => [
          "At counter", formatDate(p.paidAt), link(p.receiptNo, receiptHref(p.id)),
          p.discountByName ?? p.createdByName ?? "—", p.discountReason ?? "—", money(p.discount ?? 0, "info"),
        ]),
      ],
      total: ["Total", "", "", "", "", money(total, "info", true)],
    }],
  };
}

function scopedAssignments(scope: string | null, k: { classId?: string; yearId?: string; instituteId?: string }): FeeAssignment[] {
  return filterAssignments(scopeByInstitute(store.feeAssignments.values(), k.instituteId || scope), { classId: k.classId, yearId: k.yearId });
}

/** Receipts in a date range: by mode, by collector, by class, then each receipt. */
function collection(k: { from?: string; to?: string; instituteId?: string; classId?: string }, scope: string | null): Explanation {
  const ps = scopeByInstitute(store.feePayments.values(), k.instituteId || scope)
    .filter(isActivePayment)
    .filter((p) => {
      const d = p.paidAt.slice(0, 10);
      return (!k.from || d >= k.from) && (!k.to || d <= k.to);
    })
    .filter((p) => !k.classId || store.students.get(p.studentId)?.classId === k.classId)
    .sort((a, b) => a.paidAt.localeCompare(b.paidAt) || a.receiptNo.localeCompare(b.receiptNo, undefined, { numeric: true }));
  const total = sumBy(ps, (p) => p.amount);
  const range = k.from && k.to ? (k.from === k.to ? formatDate(k.from) : `${formatDate(k.from)} – ${formatDate(k.to)}`) : "All dates";
  const cls = (p: FeePayment) => className(store.students.get(p.studentId)?.classId) || "—";
  return {
    title: `Collection — ${range}`,
    description: filterText(instName(k.instituteId), className(k.classId), `${ps.length} receipt${ps.length === 1 ? "" : "s"}`),
    summary: [
      { label: "Cash received", value: rs(total), tone: "good" },
      { label: "Counter discount (not cash)", value: rs(sumBy(ps, (p) => p.discount ?? 0)), tone: "info" },
    ],
    sections: [
      grouped("By payment mode", "Mode", ps, (p) => p.mode, (p) => p.amount, "good"),
      grouped("By collector", "Collected by", ps, (p) => p.createdByName || store.users.get(p.createdBy)?.name || "—", (p) => p.amount, "good"),
      grouped("By class", "Class", ps, cls, (p) => p.amount, "good"),
      {
        heading: "Each receipt",
        columns: ["Date", "Receipt #", "Student", "Class", "Fee heads", "Mode", "Amount"],
        rows: ps.map((p) => {
          const s = store.students.get(p.studentId);
          return [
            formatDate(p.paidAt), link(p.receiptNo, receiptHref(p.id)),
            s ? link(`${s.name} (${s.admissionNo})`, ledgerHref(s.id)) : "—", cls(p), headsOf(p), p.mode, money(p.amount, "good"),
          ];
        }),
        total: ["Total", "", "", "", "", "", money(total, "good", true)],
      },
    ],
  };
}

const METRIC_LABEL = { payable: "Payable", received: "Received", balance: "Balance", charged: "Charged", discount: "Discount", pending: "Pending" } as const;

/** Students behind a class / filter total (payable, received or balance). */
function students(k: Extract<ExplainKey, { kind: "students" }>, scope: string | null): Explanation {
  const { rows: all } = studentHeadRows(scopedAssignments(scope, k));
  const rows = all.filter((r) => (k.onlyDues ? r.balance > 0 : true)).filter((r) => r[k.metric] > 0)
    .sort((a, b) => b[k.metric] - a[k.metric]);
  const tone: Tone | undefined = k.metric === "received" ? "good" : k.metric === "balance" ? "warn" : undefined;
  return {
    title: `${METRIC_LABEL[k.metric]} — ${className(k.classId) || "all classes"}`,
    description: filterText(instName(k.instituteId), yearName(k.yearId) || "All years", `${rows.length} student${rows.length === 1 ? "" : "s"}`),
    summary: [
      { label: "Payable", value: rs(sumBy(rows, (r) => r.payable)) },
      { label: "− Received", value: rs(sumBy(rows, (r) => r.received)), tone: "good" },
      { label: "= Balance", value: rs(sumBy(rows, (r) => r.balance)), tone: "warn" },
    ],
    sections: [
      ...(k.classId ? [] : [grouped("By class", "Class", rows, (r) => r.className, (r) => r[k.metric], tone)]),
      {
        heading: "Each student",
        note: "Click a student's name to open their full fee ledger.",
        columns: ["Admission #", "Student", "Class", "Payable", "Received", "Balance"],
        rows: rows.map((r) => [
          r.adm, link(r.name, ledgerHref(r.id)), r.className,
          money(r.payable, undefined, k.metric === "payable"), money(r.received, "good", k.metric === "received"), money(r.balance, "warn", k.metric === "balance"),
        ]),
        total: ["", "Total", "", money(sumBy(rows, (r) => r.payable)), money(sumBy(rows, (r) => r.received), "good"), money(sumBy(rows, (r) => r.balance), "warn", true)],
      },
    ],
  };
}

/** Students behind a fee-head figure (one head, or all heads when head is empty). */
function head(k: Extract<ExplainKey, { kind: "head" }>, scope: string | null): Explanation {
  const { rows: all } = studentHeadRows(scopedAssignments(scope, k));
  const pick = (m: Record<string, number>) => (k.head ? m[k.head] ?? 0 : sumBy(Object.values(m), (v) => v));
  const rows = all.map((r) => ({
    r,
    charged: pick(r.chargedByHead), discount: pick(r.discountByHead),
    received: pick(r.receivedByHead), pending: pick(r.pendingByHead),
  })).filter((x) => x[k.metric] > 0).sort((a, b) => b[k.metric] - a[k.metric]);
  const t = (f: (x: (typeof rows)[number]) => number) => sumBy(rows, f);
  return {
    title: `${METRIC_LABEL[k.metric]} — ${k.head || "all fee heads"}`,
    description: filterText(instName(k.instituteId), className(k.classId) || "All classes", yearName(k.yearId) || "All years", `${rows.length} student${rows.length === 1 ? "" : "s"}`),
    sections: [
      ...(k.classId ? [] : [grouped("By class", "Class", rows, (x) => x.r.className, (x) => x[k.metric])]),
      {
        heading: "Each student",
        columns: ["Admission #", "Student", "Class", "Charged", "Discount", "Received", "Pending"],
        rows: rows.map((x) => [
          x.r.adm, link(x.r.name, ledgerHref(x.r.id)), x.r.className,
          money(x.charged), money(x.discount, "info"), money(x.received, "good"), money(x.pending, "warn"),
        ]),
        total: ["", "Total", "", money(t((x) => x.charged)), money(t((x) => x.discount), "info"), money(t((x) => x.received), "good"), money(t((x) => x.pending), "warn")],
      },
    ],
  };
}

/** Every discount under the filter: by source, approver, reason, class — then each entry. */
function discounts(k: Extract<ExplainKey, { kind: "discounts" }>, scope: string | null): Explanation {
  type Entry = { a: FeeAssignment; source: string; date: string; receipt?: FeePayment; by: string; reason: string; amount: number };
  const entries: Entry[] = [];
  for (const a of scopedAssignments(scope, k)) {
    if (a.discount > 0) entries.push({ a, source: "On fee assignment", date: "", by: a.discountByName ?? "—", reason: a.discountReason ?? "—", amount: a.discount });
    for (const p of assignmentPayments(a.id)) {
      if ((p.discount ?? 0) > 0) entries.push({ a, source: "At counter", date: p.paidAt, receipt: p, by: p.discountByName ?? p.createdByName ?? "—", reason: p.discountReason ?? "—", amount: p.discount ?? 0 });
    }
  }
  const stu = (e: Entry) => store.students.get(e.a.studentId);
  return {
    title: "Total discount — where it came from",
    description: filterText(instName(k.instituteId), className(k.classId) || "All classes", yearName(k.yearId) || "All years"),
    sections: [
      grouped("By where it was given", "Given", entries, (e) => e.source, (e) => e.amount, "info"),
      grouped("By approver", "Approved by", entries, (e) => e.by, (e) => e.amount, "info"),
      grouped("By reason", "Reason", entries, (e) => e.reason, (e) => e.amount, "info"),
      ...(k.classId ? [] : [grouped("By class", "Class", entries, (e) => className(stu(e)?.classId) || "—", (e) => e.amount, "info")]),
      {
        heading: "Each discount",
        columns: ["Student", "Class", "Given", "Date", "Receipt #", "Approved by", "Reason", "Amount"],
        rows: entries.map((e) => {
          const s = stu(e);
          return [
            s ? link(`${s.name} (${s.admissionNo})`, ledgerHref(s.id)) : "—", className(s?.classId), e.source,
            e.date ? formatDate(e.date) : "—", e.receipt ? link(e.receipt.receiptNo, receiptHref(e.receipt.id)) : "—",
            e.by, e.reason, money(e.amount, "info"),
          ];
        }),
        total: ["Total", "", "", "", "", "", "", money(sumBy(entries, (e) => e.amount), "info", true)],
      },
    ],
  };
}

/** Expense vouchers for one category (or all, grouped by category). */
function expenses(categoryId: string | undefined, scope: string | null): Explanation {
  const es = scopeByInstitute(store.expenses.values(), scope)
    .filter((e) => !categoryId || e.categoryId === categoryId)
    .sort((a, b) => a.spentAt.localeCompare(b.spentAt));
  const cat = (id: string) => store.expenseCategories.get(id)?.name ?? "—";
  return {
    title: `Expenses — ${categoryId ? cat(categoryId) : "all categories"}`,
    description: `${es.length} voucher${es.length === 1 ? "" : "s"}`,
    sections: [
      ...(categoryId ? [] : [grouped("By category", "Category", es, (e) => cat(e.categoryId), (e) => e.amount)]),
      grouped("By payment mode", "Mode", es, (e) => e.mode, (e) => e.amount),
      {
        heading: "Each voucher",
        columns: ["Date", "Voucher #", "Category", "Description", "Mode", "Amount"],
        rows: es.map((e) => [formatDate(e.spentAt), e.voucherNo, cat(e.categoryId), e.description, e.mode, money(e.amount)]),
        total: ["Total", "", "", "", "", money(sumBy(es, (e) => e.amount), undefined, true)],
      },
    ],
  };
}

/** Cash / bank balance: opening + credits − debits, per account. */
function ledger(type: "BANK" | "CASH", scope: string | null): Explanation {
  const accounts = scopeByInstitute(store.accounts.values(), scope).filter((a) => a.type === type);
  const txns = scopeByInstitute(store.transactions.values(), scope);
  const rows = accounts.map((a) => {
    const ts = txns.filter((t) => t.accountId === a.id);
    const credit = sumBy(ts.filter((t) => t.direction === "CREDIT"), (t) => t.amount);
    const debit = sumBy(ts.filter((t) => t.direction === "DEBIT"), (t) => t.amount);
    return { a, credit, debit };
  });
  return {
    title: `${type === "CASH" ? "Cash" : "Bank"} balance — how it is made up`,
    description: "Opening balance + money in − money out = current balance",
    sections: [{
      heading: "Each account",
      columns: ["Account", "Opening", "+ In (credits)", "− Out (debits)", "Current balance"],
      rows: rows.map((r) => [r.a.name, money(r.a.openingBal), money(r.credit, "good"), money(r.debit, "warn"), money(r.a.currentBal, undefined, true)]),
      total: ["Total", money(sumBy(rows, (r) => r.a.openingBal)), money(sumBy(rows, (r) => r.credit), "good"), money(sumBy(rows, (r) => r.debit), "warn"), money(sumBy(rows, (r) => r.a.currentBal), undefined, true)],
    }],
  };
}

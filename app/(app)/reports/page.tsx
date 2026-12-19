import { redirect } from "next/navigation";
import Link from "next/link";
import { requireUser } from "@/lib/auth/session";
import { PERMISSIONS, hasPermission, permissionsForRole } from "@/lib/auth/rbac";
import { scopeByInstitute, store, isActivePayment } from "@/lib/db/store";
import { PageHeader } from "@/components/page-header";
import { DataTable } from "@/components/ui/table";
import { Card, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { formatCurrency, formatDate, cn } from "@/lib/utils";
import { Download } from "lucide-react";
import { DateParam, InstituteFilter, ParamFilter } from "./_filters";
import { Explain } from "./_explain";
import type { ExplainKey } from "@/lib/reports/explain";
import { receiptRows, todayIST } from "@/lib/reports/receipts";
import { discountRows } from "@/lib/reports/discounts";
import { ledgerMismatches, ledgerRows } from "@/lib/reports/ledger";
import { otherFeeRows, otherReceipts } from "@/lib/reports/other-fees";
import {
  classRows, compareClassNames, filterAssignments, headRows, studentHeadRows,
  type StudentHeadRow,
} from "@/lib/reports/fee-heads";

/** Tabs built from fee assignments — these honour the class / year filters. */
const FEE_TABS: Tab[] = ["classwise", "student", "headwise", "pending", "discount"];

type Tab = "daily" | "receipts" | "other" | "monthly" | "classwise" | "student" | "headwise" | "pending" | "discount" | "expense" | "cashbook" | "bank";

const TABS: { key: Tab; label: string; needs?: string }[] = [
  { key: "daily", label: "Daily collection" },
  { key: "receipts", label: "Daily detailed (receipts)" },
  { key: "other", label: "Other fees" },
  { key: "monthly", label: "Monthly collection" },
  { key: "classwise", label: "Class-wise" },
  { key: "student", label: "Student-wise" },
  { key: "headwise", label: "Fee head-wise" },
  { key: "pending", label: "Pending fees" },
  { key: "discount", label: "Discounts" },
  { key: "expense", label: "Expense summary" },
  { key: "cashbook", label: "Cash book" },
  { key: "bank", label: "Bank ledger" },
];

const instituteName = (id: string) => store.institutes.get(id)?.name ?? "—";

/** Who took the money, and under which role — one entry per distinct collector. */
function collectorsFor(payments: { createdBy: string; createdByName: string }[]) {
  const seen = new Map<string, string>();
  for (const p of payments) {
    const u = store.users.get(p.createdBy);
    const name = p.createdByName || u?.name || "—";
    if (!seen.has(name)) seen.set(name, u?.role ?? "");
  }
  return Array.from(seen, ([name, role]) => ({ name, role }));
}

function Collectors({ people }: { people: { name: string; role: string }[] }) {
  if (people.length === 0) return <span className="text-[var(--color-fg-subtle)]">—</span>;
  return (
    <div className="flex flex-col gap-0.5">
      {people.map((p) => (
        <div key={p.name} className="flex items-center gap-1.5">
          <span className="text-sm">{p.name}</span>
          {p.role && (
            <span className="text-[10px] uppercase tracking-wide text-[var(--color-fg-subtle)]">
              {p.role.replace("_", " ")}
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

export default async function ReportsPage({
  searchParams,
}: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireUser();
  const perms = permissionsForRole(user.role);
  if (!hasPermission(perms, PERMISSIONS.REPORT_VIEW)) redirect("/dashboard");
  const sp = await searchParams;
  const pick = (k: string) => {
    const v = sp[k];
    return (Array.isArray(v) ? v[0] : v) ?? "";
  };
  const tab = (TABS.find((t) => t.key === pick("tab"))?.key ?? "daily") as Tab;

  // Institute admins stay pinned to their own tenant; a super admin can narrow to
  // one institute, or leave it on All and read the institute column instead.
  const requested = pick("instituteId");
  const chosen = !user.instituteId && store.institutes.has(requested) ? requested : null;
  const scope = user.instituteId ?? chosen;
  const showInstitute = !scope;
  const instituteOptions = user.instituteId
    ? []
    : Array.from(store.institutes.values()).map((i) => ({ id: i.id, name: i.name }));

  const payments = scopeByInstitute(store.feePayments.values(), scope).filter(isActivePayment);
  // TC / certificate money from the Other fee counter — shown beside student fees, never mixed in.
  const others = otherReceipts(scope);
  const expenses = scopeByInstitute(store.expenses.values(), scope);
  const classId = pick("classId");
  const yearId = pick("yearId");
  const assignments = filterAssignments(scopeByInstitute(store.feeAssignments.values(), scope), { classId, yearId });
  const classOptions = scopeByInstitute(store.classes.values(), scope)
    .map((c) => ({ id: c.id, name: showInstituteName(c.instituteId, c.name, !scope) }))
    .sort((a, b) => compareClassNames(a.name, b.name));
  const yearOptions = scopeByInstitute(store.academicYears.values(), scope)
    .map((y) => ({ id: y.id, name: showInstituteName(y.instituteId, y.name, !scope) }))
    .sort((a, b) => b.name.localeCompare(a.name));
  const feeTab = FEE_TABS.includes(tab);
  // Receipt-wise report: defaults to today when no dates are picked.
  const from = /^\d{4}-\d{2}-\d{2}$/.test(pick("from")) ? pick("from") : todayIST();
  const to = /^\d{4}-\d{2}-\d{2}$/.test(pick("to")) ? pick("to") : from;
  const txns = scopeByInstitute(store.transactions.values(), scope);
  const accounts = scopeByInstitute(store.accounts.values(), scope);

  // Filters carried into each amount's breakdown popup.
  const ctx: Ctx = { f: { instituteId: chosen ?? undefined, classId: classId || undefined, yearId: yearId || undefined } };

  const qs = (extra: Record<string, string>) =>
    new URLSearchParams({
      ...(chosen ? { instituteId: chosen } : {}),
      ...(classId ? { classId } : {}),
      ...(yearId ? { yearId } : {}),
      ...(tab === "receipts" || tab === "other" || extra.tab === "receipts" || extra.tab === "other" ? { from, to } : {}),
      ...extra,
    }).toString();

  return (
    <>
      <PageHeader
        title="Reports"
        description={
          scope
            ? `Analytics and statements for ${instituteName(scope)}.`
            : "Analytics, ledgers and exportable statements across all institutes."
        }
        actions={
          <div className="flex flex-wrap gap-2">
            <ExportLink href={`/api/reports/export?${qs({ tab, format: "csv" })}`} label="CSV" />
            <ExportLink href={`/api/reports/export?${qs({ tab, format: "xlsx" })}`} label="Excel" />
            <ExportLink href={`/api/reports/export?${qs({ tab, format: "pdf" })}`} label="PDF" />
          </div>
        }
      />

      <div className="mb-4 flex flex-wrap gap-x-1 border-b border-[var(--color-border)]">
        {TABS.map((t) => (
          <Link
            key={t.key}
            href={`/reports?${qs({ tab: t.key })}`}
            className={cn(
              "-mb-px shrink-0 whitespace-nowrap border-b-2 px-3 py-2 text-sm",
              tab === t.key
                ? "border-[var(--color-brand)] text-[var(--color-brand)] font-medium"
                : "border-transparent text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]",
            )}
          >
            {t.label}
          </Link>
        ))}
      </div>

      {instituteOptions.length > 0 && <InstituteFilter institutes={instituteOptions} />}
      {(tab === "receipts" || tab === "other") && (
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <DateParam param="from" label="From" value={from} />
          <DateParam param="to" label="To" value={to} />
          {tab === "receipts" && <ParamFilter param="classId" allLabel="Class: All" options={classOptions} />}
        </div>
      )}
      {feeTab && (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <ParamFilter param="classId" allLabel="Class: All" options={classOptions} />
          <ParamFilter param="yearId" allLabel="Academic year: All" options={yearOptions} />
        </div>
      )}

      {tab === "daily" && <Daily payments={payments} others={others} showInstitute={showInstitute} ctx={ctx} />}
      {tab === "other" && <OtherFees scope={scope} from={from} to={to} showInstitute={showInstitute} />}
      {tab === "receipts" && <Receipts scope={scope} from={from} to={to} classId={classId} showInstitute={showInstitute} ctx={ctx} />}
      {tab === "monthly" && <Monthly payments={payments} others={others} showInstitute={showInstitute} ctx={ctx} />}
      {tab === "classwise" && <ClassWise assignments={assignments} showInstitute={showInstitute} ctx={ctx} />}
      {tab === "student" && <StudentWise assignments={assignments} showInstitute={showInstitute} ctx={ctx} />}
      {tab === "headwise" && <HeadWise assignments={assignments} ctx={ctx} />}
      {tab === "pending" && <Pending assignments={assignments} showInstitute={showInstitute} ctx={ctx} />}
      {tab === "discount" && <Discounts assignments={assignments} payments={payments} showInstitute={showInstitute} ctx={ctx} />}
      {tab === "expense" && <ExpenseSummary expenses={expenses} showInstitute={showInstitute} ctx={ctx} />}
      {tab === "cashbook" && <Ledger accounts={accounts} txns={txns} type="CASH" showInstitute={showInstitute} ctx={ctx} />}
      {tab === "bank" && <Ledger accounts={accounts} txns={txns} type="BANK" showInstitute={showInstitute} ctx={ctx} />}
    </>
  );
}

type Ctx = { f: { instituteId?: string; classId?: string; yearId?: string } };

/** An amount that pops up its breakdown. */
const X = ({ k, children, className }: { k: ExplainKey; children: React.ReactNode; className?: string }) => <Explain k={k} className={className}>{children}</Explain>;



function groupBy<T>(arr: T[], keyFn: (t: T) => string): Record<string, T[]> {
  return arr.reduce((acc, x) => {
    const k = keyFn(x);
    (acc[k] ??= []).push(x);
    return acc;
  }, {} as Record<string, T[]>);
}

/** Institute column, shown only when the view spans more than one institute. */
function instituteColumn<T extends { instituteId: string }>(show: boolean) {
  return show
    ? [{
        key: "institute",
        header: "Institute",
        render: (r: T) => <span className="text-[var(--color-fg-muted)]">{instituteName(r.instituteId)}</span>,
      }]
    : [];
}

type Payments = ReturnType<typeof scopeByInstitute<import("@/lib/db/store").FeePayment>>;
type Assignments = ReturnType<typeof scopeByInstitute<import("@/lib/db/store").FeeAssignment>>;

/**
 * Collections grouped by period — split per institute when nothing is scoped.
 * Student fees and other-fee receipts (TC etc.) are totalled in separate columns.
 */
type Others = ReturnType<typeof otherReceipts>;
function periodRows(payments: Payments, others: Others, showInstitute: boolean, cut: number) {
  const key = (p: { paidAt: string; instituteId: string }) =>
    showInstitute ? `${p.paidAt.slice(0, cut)}|${p.instituteId}` : p.paidAt.slice(0, cut);
  const g = groupBy(payments, key);
  const og = groupBy(others, key);
  return Array.from(new Set([...Object.keys(g), ...Object.keys(og)]))
    .map((id) => {
      const ps = g[id] ?? [];
      const os = og[id] ?? [];
      const first = ps[0] ?? os[0];
      const total = ps.reduce((s, p) => s + p.amount, 0);
      const other = os.reduce((s, p) => s + p.amount, 0);
      return {
        id,
        period: first.paidAt.slice(0, cut),
        instituteId: first.instituteId,
        count: ps.length,
        otherCount: os.length,
        collectors: collectorsFor([...ps, ...os]),
        total, other, grand: total + other,
      };
    })
    .sort((a, b) =>
      b.period.localeCompare(a.period) ||
      instituteName(a.instituteId).localeCompare(instituteName(b.instituteId)),
    );
}

/** Link to the Other fees tab for a date range. */
function OtherLink({ from, to, instituteId, children }: { from: string; to: string; instituteId?: string; children: React.ReactNode }) {
  const q = new URLSearchParams({ tab: "other", from, to, ...(instituteId ? { instituteId } : {}) });
  return <Link href={`/reports?${q}`} className="underline decoration-dotted underline-offset-4 hover:decoration-solid">{children}</Link>;
}

function Daily({ payments, others, showInstitute, ctx }: { payments: Payments; others: Others; showInstitute: boolean; ctx: Ctx }) {
  const rows = periodRows(payments, others, showInstitute, 10);
  const total = rows.reduce((s, r) => s + r.total, 0);
  const other = rows.reduce((s, r) => s + r.other, 0);
  const inst = (r: { instituteId: string }) => (showInstitute ? r.instituteId : ctx.f.instituteId);
  return (
    <>
      <SummaryLine label="Total collected (student fees)" value={formatCurrency(total)} k={{ kind: "collection", instituteId: ctx.f.instituteId }} />
      {other > 0 && <p className="-mt-2 mb-4 text-xs text-[var(--color-fg-muted)]">Plus {formatCurrency(other)} other fees (TC etc.) — see the Other fees column.</p>}
      <DataTable rowKey={(r) => r.id} rows={rows} empty="No collections"
        columns={[
          { key: "day", header: "Date", render: (r) => formatDate(r.period) },
          ...instituteColumn<(typeof rows)[number]>(showInstitute),
          { key: "count", header: "Receipts", render: (r) => <X k={coll(ctx, r.period, r.period, r.instituteId, showInstitute)}>{r.count}</X> },
          { key: "by", header: "Collected by", render: (r) => <Collectors people={r.collectors} /> },
          { key: "total", header: "Student fees", render: (r) => <X k={coll(ctx, r.period, r.period, r.instituteId, showInstitute)} className="font-semibold">{formatCurrency(r.total)}</X> },
          { key: "other", header: "Other fees", render: (r) => (r.other ? <OtherLink from={r.period} to={r.period} instituteId={inst(r)}>{formatCurrency(r.other)}</OtherLink> : money(0)) },
          { key: "grand", header: "Total", render: (r) => <span className="font-semibold">{formatCurrency(r.grand)}</span> },
        ]}
      />
    </>
  );
}

/** Every receipt in the date range — who paid, receipt no., heads, mode, collector. */
function Receipts({ scope, from, to, classId, showInstitute, ctx }: {
  scope: string | null; from: string; to: string; classId: string; showInstitute: boolean; ctx: Ctx;
}) {
  const key: ExplainKey = { kind: "collection", from, to, classId: classId || undefined, instituteId: ctx.f.instituteId };
  const st = (receiptId: string): ExplainKey => ({ kind: "student", studentId: store.feePayments.get(receiptId)?.studentId ?? "" });
  const rows = receiptRows(scope, from, to, classId);
  const total = rows.reduce((s, r) => s + r.amount, 0);
  const byMode = Object.entries(groupBy(rows, (r) => r.mode))
    .map(([m, rs]) => `${m}: ${formatCurrency(rs.reduce((s, r) => s + r.amount, 0))}`)
    .join(" · ");
  return (
    <>
      <Card className="mb-4">
        <CardHeader>
          <div>
            <CardTitle>Total collected</CardTitle>
            <CardDescription>
              {from === to ? formatDate(from) : `${formatDate(from)} – ${formatDate(to)}`} · {rows.length} receipt{rows.length === 1 ? "" : "s"}{byMode ? ` · ${byMode}` : ""}
            </CardDescription>
          </div>
        </CardHeader>
        <p className="text-3xl font-semibold"><X k={key}>{formatCurrency(total)}</X></p>
      </Card>
      <DataTable rowKey={(r) => r.id} rows={rows} empty="No receipts on these dates"
        columns={[
          { key: "date", header: "Date", render: (r) => <span className="whitespace-nowrap">{formatDate(r.date)}</span> },
          ...instituteColumn<(typeof rows)[number]>(showInstitute),
          { key: "rcp", header: "Receipt #", render: (r) => (
            <Link href={`/fees/receipts/${r.id}`} className="font-mono text-xs text-[var(--color-brand)] hover:underline">{r.receiptNo}</Link>
          )},
          { key: "student", header: "Student", render: (r) => (
            <div><X k={st(r.id)} className="font-medium">{r.student}</X><div className="text-xs text-[var(--color-fg-muted)]">{[r.adm, r.className].filter(Boolean).join(" · ")}</div></div>
          ), footer: "Total" },
          { key: "heads", header: "Fee heads", render: (r) => <span className="text-xs">{r.heads}</span> },
          { key: "mode", header: "Mode", render: (r) => <Badge tone="info">{r.mode}</Badge> },
          { key: "disc", header: "Discount", render: (r) => (r.discount ? formatCurrency(r.discount) : <span className="text-[var(--color-fg-subtle)]">—</span>), footer: formatCurrency(rows.reduce((s, r) => s + r.discount, 0)) },
          { key: "amt", header: "Amount", render: (r) => <X k={st(r.id)} className="font-semibold">{formatCurrency(r.amount)}</X>, footer: <X k={key}>{formatCurrency(total)}</X> },
          { key: "by", header: "Collected by", render: (r) => <span className="text-xs">{r.collectedBy}</span> },
        ]}
      />
    </>
  );
}

/** The receipts tab for a date range — the receipts that make up a collection total. */
function coll(ctx: Ctx, from: string, to: string, instituteId: string, showInstitute: boolean): ExplainKey {
  return { kind: "collection", from, to, instituteId: showInstitute ? instituteId : ctx.f.instituteId };
}
const monthEnd = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  return `${ym}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
};

function Monthly({ payments, others, showInstitute, ctx }: { payments: Payments; others: Others; showInstitute: boolean; ctx: Ctx }) {
  const rows = periodRows(payments, others, showInstitute, 7);
  const total = rows.reduce((s, r) => s + r.total, 0);
  const other = rows.reduce((s, r) => s + r.other, 0);
  const inst = (r: { instituteId: string }) => (showInstitute ? r.instituteId : ctx.f.instituteId);
  return (
    <>
      <SummaryLine label="Total collected (student fees)" value={formatCurrency(total)} k={{ kind: "collection", instituteId: ctx.f.instituteId }} />
      {other > 0 && <p className="-mt-2 mb-4 text-xs text-[var(--color-fg-muted)]">Plus {formatCurrency(other)} other fees (TC etc.) — see the Other fees column.</p>}
      <DataTable rowKey={(r) => r.id} rows={rows} empty="No collections"
        columns={[
          { key: "month", header: "Month", render: (r) => r.period },
          ...instituteColumn<(typeof rows)[number]>(showInstitute),
          { key: "count", header: "Receipts", render: (r) => <X k={coll(ctx, `${r.period}-01`, monthEnd(r.period), r.instituteId, showInstitute)}>{r.count}</X> },
          { key: "by", header: "Collected by", render: (r) => <Collectors people={r.collectors} /> },
          { key: "total", header: "Student fees", render: (r) => <X k={coll(ctx, `${r.period}-01`, monthEnd(r.period), r.instituteId, showInstitute)} className="font-semibold">{formatCurrency(r.total)}</X> },
          { key: "other", header: "Other fees", render: (r) => (r.other ? <OtherLink from={`${r.period}-01`} to={monthEnd(r.period)} instituteId={inst(r)}>{formatCurrency(r.other)}</OtherLink> : money(0)) },
          { key: "grand", header: "Total", render: (r) => <span className="font-semibold">{formatCurrency(r.grand)}</span> },
        ]}
      />
    </>
  );
}

/** Other-fee receipts (TC, certificates…) in the date range — kept apart from student fees. */
function OtherFees({ scope, from, to, showInstitute }: { scope: string | null; from: string; to: string; showInstitute: boolean }) {
  const rows = otherFeeRows(scope, from, to);
  const total = rows.reduce((s, r) => s + r.amount, 0);
  return (
    <>
      <Card className="mb-4">
        <CardHeader>
          <div>
            <CardTitle>Other fees collected</CardTitle>
            <CardDescription>
              {from === to ? formatDate(from) : `${formatDate(from)} – ${formatDate(to)}`} · {rows.length} receipt{rows.length === 1 ? "" : "s"} · not part of any student&apos;s fees
            </CardDescription>
          </div>
        </CardHeader>
        <p className="text-3xl font-semibold">{formatCurrency(total)}</p>
      </Card>
      <DataTable rowKey={(r) => r.id} rows={rows} empty="No other-fee receipts on these dates"
        columns={[
          { key: "date", header: "Date", render: (r) => <span className="whitespace-nowrap">{formatDate(r.date)}</span> },
          ...instituteColumn<(typeof rows)[number]>(showInstitute),
          { key: "rcp", header: "Receipt #", render: (r) => (
            <Link href={`/fees/other/${r.id}`} className="font-mono text-xs text-[var(--color-brand)] hover:underline">{r.receiptNo}</Link>
          )},
          { key: "name", header: "Name", render: (r) => <span className="font-medium">{r.name}</span> },
          { key: "cls", header: "Class", render: (r) => r.className || <span className="text-[var(--color-fg-subtle)]">—</span> },
          { key: "part", header: "Particulars", render: (r) => <span className="text-xs">{r.particulars}</span>, footer: "Total" },
          { key: "mode", header: "Mode", render: (r) => <Badge tone="info">{r.mode}</Badge> },
          { key: "amt", header: "Amount", render: (r) => <span className="font-semibold">{formatCurrency(r.amount)}</span>, footer: formatCurrency(total) },
          { key: "by", header: "Collected by", render: (r) => <span className="text-xs">{r.collectedBy}</span> },
        ]}
      />
    </>
  );
}

const showInstituteName = (instituteId: string, name: string, withInstitute: boolean) =>
  withInstitute ? `${name} — ${instituteName(instituteId)}` : name;

const money = (v: number) => (v ? formatCurrency(v) : <span className="text-[var(--color-fg-subtle)]">—</span>);
const sum = <T,>(rows: T[], f: (r: T) => number) => rows.reduce((s, r) => s + f(r), 0);

/** Head breakdown as compact "Head: ₹x" lines. */
function HeadList({ byHead, k }: { byHead: Record<string, number>; k?: (head: string) => ExplainKey }) {
  const items = Object.entries(byHead).filter(([, v]) => v > 0);
  if (!items.length) return <span className="text-[var(--color-fg-subtle)]">—</span>;
  return (
    <div className="flex flex-col gap-0.5 text-xs">
      {items.map(([h, v]) => (
        <div key={h}><span className="text-[var(--color-fg-muted)]">{h}:</span> {k ? <X k={k(h)}>{formatCurrency(v)}</X> : formatCurrency(v)}</div>
      ))}
    </div>
  );
}

function ClassWise({ assignments, showInstitute, ctx }: { assignments: Assignments; showInstitute: boolean; ctx: Ctx }) {
  const { rows: students } = studentHeadRows(assignments);
  const rows = classRows(students, showInstitute);
  // Class row → that class's students (student-wise sheet, or only those with dues).
  const cls = (r: (typeof rows)[number] | null, metric: "payable" | "received" | "balance", onlyDues = false): ExplainKey => ({
    kind: "students", metric, onlyDues, yearId: ctx.f.yearId,
    classId: r ? r.id.split("|")[0] : ctx.f.classId,
    instituteId: r && showInstitute ? r.instituteId : ctx.f.instituteId,
  });
  return (
    <>
      <SummaryLine label="Total outstanding" value={formatCurrency(sum(rows, (r) => r.balance))} k={cls(null, "balance", true)} />
      <DataTable rowKey={(r) => r.id} rows={rows} empty="No fees assigned"
        columns={[
          ...instituteColumn<(typeof rows)[number]>(showInstitute),
          { key: "cls", header: "Class", render: (r) => <span className="font-medium">{r.className}</span>, footer: "Total" },
          { key: "st", header: "Students", render: (r) => <X k={cls(r, "payable")}>{r.students}</X>, footer: sum(rows, (r) => r.students) },
          { key: "pst", header: "With dues", render: (r) => <X k={cls(r, "balance", true)}>{r.pendingStudents}</X>, footer: sum(rows, (r) => r.pendingStudents) },
          { key: "pay", header: "Payable", render: (r) => <X k={cls(r, "payable")}>{formatCurrency(r.payable)}</X>, footer: <X k={cls(null, "payable")}>{formatCurrency(sum(rows, (r) => r.payable))}</X> },
          { key: "rec", header: "Received", render: (r) => <X k={cls(r, "received")} className="text-emerald-600">{formatCurrency(r.received)}</X>, footer: <X k={cls(null, "received")}>{formatCurrency(sum(rows, (r) => r.received))}</X> },
          { key: "bal", header: "Balance", render: (r) => <X k={cls(r, "balance", true)} className="font-semibold text-amber-600">{formatCurrency(r.balance)}</X>, footer: <X k={cls(null, "balance", true)}>{formatCurrency(sum(rows, (r) => r.balance))}</X> },
          { key: "heads", header: "Pending by head", render: (r) => <HeadList byHead={r.pendingByHead} k={(h) => ({ kind: "head", head: h, metric: "pending", classId: r.id.split("|")[0], yearId: ctx.f.yearId, instituteId: showInstitute ? r.instituteId : ctx.f.instituteId })} /> },
        ]}
      />
    </>
  );
}

/** Register-style sheet: one row per student, one column per fee head received. */
function StudentWise({ assignments, showInstitute, ctx }: { assignments: Assignments; showInstitute: boolean; ctx: Ctx }) {
  const st = (id: string): ExplainKey => ({ kind: "student", studentId: id, yearId: ctx.f.yearId });
  const all = (metric: "payable" | "received" | "balance"): ExplainKey => ({ kind: "students", metric, ...ctx.f });
  const hd = (head: string): ExplainKey => ({ kind: "head", head, metric: "received", ...ctx.f });
  const { heads, rows } = studentHeadRows(assignments);
  const receivedHeads = heads.filter((h) => rows.some((r) => r.receivedByHead[h]));
  const numbered = rows.map((r, i) => ({ ...r, sr: i + 1 }));
  return (
    <>
      <p className="mb-2 text-xs text-[var(--color-fg-muted)]">Head columns show the amount received against each fee head.</p>
      <DataTable rowKey={(r) => r.id} rows={numbered} empty="No students"
        columns={[
          { key: "sr", header: "Sr", render: (r) => r.sr },
          ...instituteColumn<(typeof numbered)[number]>(showInstitute),
          { key: "cls", header: "Class", render: (r) => r.className },
          { key: "name", header: "Student", render: (r) => (
            <div><X k={st(r.id)} className="font-medium">{r.name}</X><div className="font-mono text-xs text-[var(--color-fg-muted)]">{r.adm}</div></div>
          ), footer: "Total" },
          { key: "pay", header: "Payable", render: (r) => <X k={st(r.id)}>{formatCurrency(r.payable)}</X>, footer: <X k={all("payable")}>{formatCurrency(sum(rows, (r) => r.payable))}</X> },
          ...receivedHeads.map((h) => ({
            key: `h:${h}`, header: h,
            render: (r: StudentHeadRow) => (r.receivedByHead[h] ? <X k={st(r.id)}>{formatCurrency(r.receivedByHead[h])}</X> : money(0)),
            footer: <X k={hd(h)}>{formatCurrency(sum(rows, (r) => r.receivedByHead[h] ?? 0))}</X>,
          })),
          { key: "rec", header: "Received", render: (r) => <X k={st(r.id)} className="text-emerald-600">{formatCurrency(r.received)}</X>, footer: <X k={all("received")}>{formatCurrency(sum(rows, (r) => r.received))}</X> },
          { key: "bal", header: "Balance", render: (r) => <X k={st(r.id)} className="font-semibold text-amber-600">{formatCurrency(r.balance)}</X>, footer: <X k={all("balance")}>{formatCurrency(sum(rows, (r) => r.balance))}</X> },
          { key: "notes", header: "Reference / note", render: (r) => (r.notes.length
            ? <div className="flex flex-col gap-0.5 text-xs">{r.notes.map((n, i) => <div key={i}>{n}</div>)}</div>
            : <span className="text-[var(--color-fg-subtle)]">—</span>) },
        ]}
      />
    </>
  );
}

function HeadWise({ assignments, ctx }: { assignments: Assignments; ctx: Ctx }) {
  const { heads, rows: students } = studentHeadRows(assignments);
  const rows = headRows(heads, students);
  // Head amount → the students it is made of.
  type M = "charged" | "discount" | "received" | "pending";
  const brk = (head: string, metric: M): ExplainKey => ({ kind: "head", head, metric, ...ctx.f });
  const cell = (head: string, metric: M, v: number, className?: string) =>
    v ? <X k={brk(head, metric)} className={className}>{formatCurrency(v)}</X> : money(0);
  const foot = (metric: M, v: number) => <X k={brk("", metric)}>{formatCurrency(v)}</X>;
  return (
    <>
      <SummaryLine label="Pending across all heads" value={formatCurrency(sum(rows, (r) => r.pending))} k={brk("", "pending")} />
      <DataTable rowKey={(r) => r.head} rows={rows} empty="No fee heads"
        columns={[
          { key: "head", header: "Fee head", render: (r) => <span className="font-medium">{r.head}</span>, footer: "Total" },
          { key: "chg", header: "Charged", render: (r) => cell(r.head, "charged", r.charged), footer: foot("charged", sum(rows, (r) => r.charged)) },
          { key: "disc", header: "Discount", render: (r) => cell(r.head, "discount", r.discount, "text-sky-600"), footer: foot("discount", sum(rows, (r) => r.discount)) },
          { key: "rec", header: "Received", render: (r) => cell(r.head, "received", r.received, "text-emerald-600"), footer: foot("received", sum(rows, (r) => r.received)) },
          { key: "pend", header: "Pending", render: (r) => cell(r.head, "pending", r.pending, "font-semibold text-amber-600"), footer: foot("pending", sum(rows, (r) => r.pending)) },
          { key: "st", header: "Students pending", render: (r) => (r.students ? <X k={brk(r.head, "pending")}>{r.students}</X> : "—") },
        ]}
      />
      <p className="mt-2 text-xs text-[var(--color-fg-muted)]">
        Charged is before discounts; Discount is concessions given at the counter (not money received). &quot;Unallocated&quot; is money received on receipts that were not split by head.
      </p>
    </>
  );
}

/** Students with dues, grouped class by class with the heads still owed. */
function Pending({ assignments, showInstitute, ctx }: { assignments: Assignments; showInstitute: boolean; ctx: Ctx }) {
  const st = (id: string): ExplainKey => ({ kind: "student", studentId: id, yearId: ctx.f.yearId });
  const cls = (c: { id: string; instituteId: string } | null, metric: "payable" | "received" | "balance"): ExplainKey => ({
    kind: "students", metric, onlyDues: true, yearId: ctx.f.yearId,
    classId: c ? c.id.split("|")[0] : ctx.f.classId,
    instituteId: c && showInstitute ? c.instituteId : ctx.f.instituteId,
  });
  const { rows: all } = studentHeadRows(assignments);
  const rows = all.filter((r) => r.balance > 0);
  const classes = classRows(rows, showInstitute);
  const total = sum(rows, (r) => r.balance);
  return (
    <>
      <SummaryLine label="Total outstanding" value={formatCurrency(total)} k={cls(null, "balance")} />
      {rows.length === 0 && (
        <p className="py-16 text-center text-sm text-[var(--color-fg-muted)]">Nothing pending — great!</p>
      )}
      <div className="flex flex-col gap-6">
        {classes
          .sort((x, y) => (showInstitute ? instituteName(x.instituteId).localeCompare(instituteName(y.instituteId)) : 0) || compareClassNames(x.className, y.className))
          .map((c, i, arr) => {
          const list = rows.filter((r) => (showInstitute ? `${r.classId}|${r.instituteId}` : r.classId) === c.id);
          // School name once, as a heading above its first class.
          const firstOfSchool = showInstitute && (i === 0 || arr[i - 1].instituteId !== c.instituteId);
          const school = classes.filter((x) => x.instituteId === c.instituteId);
          return (
            <section key={c.id}>
              {firstOfSchool && (
                <h2 className="mb-3 mt-4 flex flex-wrap items-baseline gap-x-3 border-b border-[var(--color-border)] pb-2 text-lg font-semibold">
                  {instituteName(c.instituteId)}
                  <span className="text-sm font-normal text-[var(--color-fg-muted)]">
                    <X k={{ kind: "students", metric: "balance", onlyDues: true, yearId: ctx.f.yearId, classId: ctx.f.classId, instituteId: c.instituteId }}>{formatCurrency(sum(school, (x) => x.balance))}</X> pending
                  </span>
                </h2>
              )}
              <h3 className="mb-2 flex flex-wrap items-baseline gap-x-3 text-sm font-semibold">
                {c.className}
                <span className="text-xs font-normal text-[var(--color-fg-muted)]">
                  {list.length} student{list.length === 1 ? "" : "s"} · <X k={cls(c, "balance")}>{formatCurrency(c.balance)}</X> pending
                </span>
              </h3>
              <DataTable rowKey={(r) => r.id} rows={list} empty="—"
                columns={[
                  { key: "adm", header: "Admission #", render: (r) => <span className="font-mono text-xs">{r.adm}</span> },
                  { key: "name", header: "Student", render: (r) => <X k={st(r.id)} className="font-medium">{r.name}</X>, footer: "Class total" },
                  { key: "pay", header: "Payable", render: (r) => <X k={st(r.id)}>{formatCurrency(r.payable)}</X>, footer: <X k={cls(c, "payable")}>{formatCurrency(c.payable)}</X> },
                  { key: "rec", header: "Received", render: (r) => <X k={st(r.id)}>{formatCurrency(r.received)}</X>, footer: <X k={cls(c, "received")}>{formatCurrency(c.received)}</X> },
                  { key: "bal", header: "Balance", render: (r) => <X k={st(r.id)} className="font-semibold text-amber-600">{formatCurrency(r.balance)}</X>, footer: <X k={cls(c, "balance")}>{formatCurrency(c.balance)}</X> },
                  { key: "heads", header: "Pending heads", render: (r) => <HeadList byHead={r.pendingByHead} k={() => st(r.id)} /> },
                ]}
              />
            </section>
          );
        })}
      </div>
    </>
  );
}


/**
 * Every concession granted, from both places one can be given: a flat discount
 * on the assignment, and a counter discount recorded on a receipt.
 */
function Discounts({
  assignments, payments, showInstitute, ctx,
}: {
  assignments: Assignments;
  payments: Payments;
  showInstitute: boolean;
  ctx: Ctx;
}) {
  const brk = (r: { studentId: string; assignmentIds: string[] }): ExplainKey =>
    r.assignmentIds.length === 1
      ? { kind: "assignmentDiscount", assignmentId: r.assignmentIds[0] }
      : { kind: "student", studentId: r.studentId, yearId: ctx.f.yearId };
  const allKey: ExplainKey = { kind: "discounts", ...ctx.f };
  const rows = discountRows(assignments, payments);
  const total = rows.reduce((sum, r) => sum + r.total, 0);
  const students = rows.length;

  return (
    <>
      <Card className="mb-4">
        <CardHeader>
          <div>
            <CardTitle>Total discount given</CardTitle>
            <CardDescription>{students} student{students === 1 ? "" : "s"}</CardDescription>
          </div>
        </CardHeader>
        <p className="text-3xl font-semibold text-sky-600"><X k={allKey}>{formatCurrency(total)}</X></p>
      </Card>
      <DataTable rowKey={(r) => r.id} rows={rows} empty="No discounts given"
        columns={[
          ...instituteColumn<(typeof rows)[number]>(showInstitute),
          { key: "adm", header: "Admission #", render: (r) => <span className="font-mono text-xs">{r.adm}</span> },
          { key: "name", header: "Student", render: (r) => (
            <div>
              <X k={{ kind: "student", studentId: r.studentId, yearId: ctx.f.yearId }} className="font-medium">{r.name}</X>
              <div className="text-xs text-[var(--color-fg-muted)]">{[r.cls, r.years.join(", ")].filter(Boolean).join(" · ")}</div>
            </div>
          )},
          { key: "struct", header: "On assignment", render: (r) => r.structure > 0 ? <X k={brk(r)}>{formatCurrency(r.structure)}</X> : <span className="text-[var(--color-fg-subtle)]">—</span> },
          { key: "counter", header: "At counter", render: (r) => r.counter > 0 ? <X k={brk(r)}>{formatCurrency(r.counter)}</X> : <span className="text-[var(--color-fg-subtle)]">—</span>, footer: "Total" },
          { key: "total", header: "Total discount", render: (r) => <X k={brk(r)} className="font-semibold text-sky-600">{formatCurrency(r.total)}</X>, footer: <X k={allKey}>{formatCurrency(total)}</X> },
          { key: "by", header: "Approved by", render: (r) => <Collectors people={r.approvers} /> },
          { key: "why", header: "Reason", render: (r) => (
            r.reasons.length ? <span className="text-xs">{r.reasons.join(" · ")}</span> : <span className="text-[var(--color-fg-subtle)]">—</span>
          )},
        ]}
      />
    </>
  );
}

function ExpenseSummary({
  expenses, showInstitute, ctx,
}: {
  expenses: ReturnType<typeof scopeByInstitute<import("@/lib/db/store").Expense>>;
  showInstitute: boolean;
  ctx: Ctx;
}) {
  const ek = (categoryId?: string, instituteId?: string): ExplainKey => ({ kind: "expenses", categoryId, instituteId: instituteId ?? ctx.f.instituteId });
  const g = groupBy(expenses, (e) => (showInstitute ? `${e.categoryId}|${e.instituteId}` : e.categoryId));
  const rows = Object.entries(g).map(([id, es]) => ({
    id,
    instituteId: es[0].instituteId,
    category: store.expenseCategories.get(es[0].categoryId)?.name ?? "—",
    count: es.length,
    total: es.reduce((s, e) => s + e.amount, 0),
  })).sort((a, b) => b.total - a.total);
  const total = rows.reduce((s, r) => s + r.total, 0);
  return (
    <>
      <SummaryLine label="Total expenses" value={formatCurrency(total)} k={ek()} />
      <DataTable rowKey={(r) => r.id} rows={rows} empty="No expenses"
        columns={[
          ...instituteColumn<(typeof rows)[number]>(showInstitute),
          { key: "cat", header: "Category", render: (r) => <span className="font-medium">{r.category}</span> },
          { key: "count", header: "Vouchers", render: (r) => <X k={ek(r.id.split("|")[0], showInstitute ? r.instituteId : undefined)}>{r.count}</X> },
          { key: "total", header: "Amount", render: (r) => <X k={ek(r.id.split("|")[0], showInstitute ? r.instituteId : undefined)} className="font-semibold">{formatCurrency(r.total)}</X> },
        ]}
      />
    </>
  );
}

function Ledger({
  accounts, txns, type, showInstitute, ctx,
}: {
  accounts: ReturnType<typeof scopeByInstitute<import("@/lib/db/store").Account>>;
  txns: ReturnType<typeof scopeByInstitute<import("@/lib/db/store").Transaction>>;
  type: "BANK" | "CASH";
  showInstitute: boolean;
  ctx: Ctx;
}) {
  const accIds = new Set(accounts.filter((a) => a.type === type).map((a) => a.id));
  const rows = ledgerRows(txns.filter((t) => accIds.has(t.accountId)));
  const balance = accounts.filter((a) => a.type === type).reduce((s, a) => s + a.currentBal, 0);
  const mismatches = ledgerMismatches(accounts.filter((a) => a.type === type));
  return (
    <>
      <SummaryLine label={`${type} balance`} value={formatCurrency(balance)} k={{ kind: "ledger", type, instituteId: ctx.f.instituteId }} />
      {mismatches.length > 0 && (
        <div className="mb-4 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          <p className="font-semibold">Balance does not match the entries below</p>
          {mismatches.map((m) => (
            <p key={m.account.id} className="mt-1">
              {showInstitute ? `${instituteName(m.account.instituteId)} — ` : ""}{m.account.name}: saved balance {formatCurrency(m.account.currentBal)}, entries add up to {formatCurrency(m.fromEntries)} (difference {formatCurrency(m.diff)}).
            </p>
          ))}
          <p className="mt-1 text-xs">The Balance column follows the entries. Usually caused by an expense edited before this was fixed.</p>
        </div>
      )}
      <DataTable rowKey={(r) => r.id} rows={rows} empty="No transactions"
        columns={[
          { key: "date", header: "Date", render: (r) => formatDate(r.occurredAt) },
          ...instituteColumn<(typeof rows)[number]>(showInstitute),
          { key: "acc", header: "Account", render: (r) => store.accounts.get(r.accountId)?.name ?? "—" },
          { key: "ref", header: "Reference", render: (r) => <span className="text-xs">{r.reference ?? "—"}</span> },
          { key: "dir", header: "Type", render: (r) => <Badge tone={r.direction === "CREDIT" ? "success" : "warning"}>{r.direction}</Badge> },
          { key: "amt", header: "Amount", render: (r) => <span className={r.direction === "CREDIT" ? "text-emerald-600 font-semibold" : "text-amber-700 font-semibold"}>{r.direction === "CREDIT" ? "+" : "-"}{formatCurrency(r.amount)}</span> },
          { key: "bal", header: "Balance", render: (r) => formatCurrency(r.runningBal) },
        ]}
      />
    </>
  );
}

function SummaryLine({ label, value, k }: { label: string; value: string; k?: ExplainKey }) {
  return (
    <Card className="mb-4">
      <CardHeader><div><CardTitle>{label}</CardTitle><CardDescription>Current filter</CardDescription></div></CardHeader>
      <p className="text-3xl font-semibold">{k ? <X k={k}>{value}</X> : value}</p>
      {k && <p className="mt-1 text-xs text-[var(--color-fg-muted)]">Click any underlined amount to see how it adds up.</p>}
    </Card>
  );
}

function ExportLink({ href, label }: { href: string; label: string }) {
  return (
    <Link
      href={href}
      className="inline-flex h-9 items-center gap-2 rounded-md border border-[var(--color-border-strong)] px-3 text-sm font-medium hover:bg-[var(--color-surface-2)]"
    >
      <Download className="h-4 w-4" /> {label}
    </Link>
  );
}

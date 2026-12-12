import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/session";
import { PERMISSIONS, hasPermission, permissionsForRole } from "@/lib/auth/rbac";
import {
  scopeByInstitute, store, assignmentYearId, grossPayable, assignmentBalance, counterDiscount, totalDiscount, assignmentFees, netPayable, cashPaid } from "@/lib/db/store";
import { PageHeader } from "@/components/page-header";
import { DataTable } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { formatCurrency, formatDate } from "@/lib/utils";
import {
  AssignFeesButton, NewStructureButton, SetStudentFeeButton,
  EditAssignmentButton, EditStructureButton, EditPaymentButton, ReversePaymentButton,
} from "./_actions";
import Link from "next/link";
import { CreditCard, Plus } from "lucide-react";
import { otherFeeRows, otherReceipts } from "@/lib/reports/other-fees";

/** Fee head filter value that lists standalone other-fee receipts (TC etc.). */
const OTHER_FEE = "__other";
import { todayIST } from "@/lib/reports/receipts";
import { DeleteButton } from "@/components/delete-button";
import { Card, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { ListToolbar } from "@/components/list-toolbar";
import { Pagination } from "@/components/pagination";
import { parseListParams, paginate } from "@/lib/list-params";
import { headRows, studentHeadRows } from "@/lib/reports/fee-heads";

export default async function FeesPage({
  searchParams,
}: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireUser();
  const perms = permissionsForRole(user.role);
  if (!hasPermission(perms, PERMISSIONS.FEE_READ)) redirect("/dashboard");

  const sp = await searchParams;
  const scope = user.instituteId;
  const params = parseListParams(sp, { filterKeys: scope ? ["status", "academicYearId", "classId", "discount", "feeHead"] : ["status", "academicYearId", "classId", "discount", "feeHead", "instituteId"] });

  const showOther = params.filters.feeHead === OTHER_FEE;
  const canCollect = hasPermission(perms, PERMISSIONS.FEE_COLLECT) && !!scope;
  const canAdjust = hasPermission(perms, PERMISSIONS.FEE_ADJUST) && !!scope;
  const canWriteStructure = hasPermission(perms, PERMISSIONS.FEE_STRUCTURE_WRITE) && !!scope;

  const allAssignments = scopeByInstitute(store.feeAssignments.values(), scope);
  const instituteName = (id: string) => store.institutes.get(id)?.name ?? "—";
  const instituteOptions = scope ? [] : Array.from(store.institutes.values()).map((i) => ({ id: i.id, name: i.name }));
  const q = params.q.toLowerCase();
  const assignments = allAssignments.filter((a) => {
    if (params.filters.instituteId && a.instituteId !== params.filters.instituteId) return false;
    if (params.filters.status && a.status !== params.filters.status) return false;
    if (params.filters.academicYearId && assignmentYearId(a) !== params.filters.academicYearId) return false;
    const s = store.students.get(a.studentId);
    if (params.filters.classId && s?.classId !== params.filters.classId) return false;
    if (params.filters.discount === "yes" && totalDiscount(a) <= 0) return false;
    if (params.filters.discount === "no" && totalDiscount(a) > 0) return false;
    if (params.filters.feeHead && !assignmentFees(a).items.some((i) => i.head === params.filters.feeHead)) return false;
    if (!q) return true;
    return (
      (s?.name ?? "").toLowerCase().includes(q) ||
      (s?.admissionNo ?? "").toLowerCase().includes(q)
    );
  });
  const pageData = paginate(assignments, params.page, params.pageSize);
  const headOptions = Array.from(new Set(allAssignments.flatMap((a) => assignmentFees(a).items.map((i) => i.head))))
    .sort((a, b) => a.localeCompare(b));
  const structures = scopeByInstitute(store.feeStructures.values(), scope);
  const payments = scopeByInstitute(store.feePayments.values(), scope)
    .sort((a, b) => b.paidAt.localeCompare(a.paidAt))
    .slice(0, 10);
  const classes = scope ? scopeByInstitute(store.classes.values(), scope) : Array.from(store.classes.values());
  const years = scope ? scopeByInstitute(store.academicYears.values(), scope) : Array.from(store.academicYears.values());
  const optionLabel = (name: string, instituteId: string) => (scope ? name : `${name} — ${instituteName(instituteId)}`);
  const classOptions = classes.map((c) => ({ id: c.id, name: optionLabel(c.name, c.instituteId) }));
  const divisionOptions = (scope ? scopeByInstitute(store.batches.values(), scope) : [])
    .map((b) => ({ id: b.id, name: b.name, classId: b.classId, academicYearId: b.academicYearId }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const divisionName = (batchId?: string) => (batchId ? store.batches.get(batchId)?.name : undefined);
  const yearOptions = years.map((y) => ({ id: y.id, name: optionLabel(y.name, y.instituteId), isActive: y.isActive }));
  const studentOptions = (scope ? scopeByInstitute(store.students.values(), scope) : [])
    .filter((s) => s.status === "ACTIVE")
    .map((s) => ({
      id: s.id,
      name: s.name,
      admissionNo: s.admissionNo,
      className: store.classes.get(s.classId)?.name ?? "—",
    }));

  const structureOptions = structures.map((fs) => ({
    id: fs.id,
    name: fs.name,
    className: [store.classes.get(fs.classId)?.name ?? "—", divisionName(fs.batchId) ? `Div ${divisionName(fs.batchId)}` : ""].filter(Boolean).join(" · "),
    yearName: store.academicYears.get(fs.academicYearId)?.name ?? "—",
    totalAmount: fs.totalAmount,
  }));

  const totalPayable = assignments.reduce((s, a) => s + netPayable(a), 0);
  const totalPaid = assignments.reduce((s, a) => s + cashPaid(a), 0);
  const totalPrevious = assignments.reduce((s, a) => s + (a.previousBalance ?? 0), 0);
  const totalDiscountGiven = assignments.reduce((s, a) => s + totalDiscount(a), 0);
  const totalOutstanding = assignments.reduce((s, a) => s + assignmentBalance(a), 0);
  // Standalone other-fee receipts (TC etc.): kept apart from student fees, so
  // they get their own card and never change the figures above.
  const others = otherReceipts(scope ?? (params.filters.instituteId || null));
  const totalOther = others.reduce((s, r) => s + r.amount, 0);

  // "Other fee" picked in the Fee head filter: list those receipts instead of
  // student fees. Year, class and search still narrow the list.
  const year = params.filters.academicYearId ? store.academicYears.get(params.filters.academicYearId) : undefined;
  const className = params.filters.classId ? store.classes.get(params.filters.classId)?.name ?? "" : "";
  const otherRows = showOther
    ? otherFeeRows(scope ?? (params.filters.instituteId || null), year?.startDate.slice(0, 10) ?? "", year?.endDate.slice(0, 10) ?? "")
      .filter((r) => (!year || r.instituteId === year.instituteId)
        && (!className || r.className.trim().toLowerCase() === className.trim().toLowerCase())
        && (!q || r.name.toLowerCase().includes(q) || r.receiptNo.toLowerCase().includes(q)))
    : [];
  const otherPage = paginate(otherRows, params.page, params.pageSize);
  const otherHeads = new Map<string, number>();
  otherRows.forEach((r) => {
    const rec = store.otherReceipts.get(r.id);
    rec?.items.forEach((i) => otherHeads.set(i.head, (otherHeads.get(i.head) ?? 0) + i.amount));
  });
  const topOtherHeads = Array.from(otherHeads.entries()).sort((a, b) => b[1] - a[1]).slice(0, 3);

  // A fee head is picked: show that head's own figures, worked out exactly as
  // the head-wise report does, so the two screens always agree.
  const head = showOther ? "" : params.filters.feeHead;
  const headTotal = head ? headRows([head], studentHeadRows(assignments).rows)[0] : null;
  const headFor = (a: (typeof assignments)[number]) => {
    const r = studentHeadRows([a]).rows[0];
    return {
      charged: r?.chargedByHead[head!] ?? 0,
      discount: r?.discountByHead[head!] ?? 0,
      received: r?.receivedByHead[head!] ?? 0,
      pending: r?.pendingByHead[head!] ?? 0,
    };
  };

  return (
    <>
      <PageHeader
        title="Fee collection"
        description="Year-wise fees assigned to students, with carried-forward previous balances, discounts and receipts."
        actions={
          <div className="flex flex-wrap gap-2">
            {canWriteStructure && scope && (
              <SetStudentFeeButton students={studentOptions} years={yearOptions} />
            )}
            {canWriteStructure && (
              <AssignFeesButton
                structures={structureOptions}
                students={studentOptions}
              />
            )}
            {canWriteStructure && (
              <NewStructureButton classes={classOptions} years={yearOptions} divisions={divisionOptions} />
            )}
            {canCollect && (
              <Link
                href="/fees/other"
                className="inline-flex h-9 items-center justify-center gap-2 rounded-md border border-[var(--color-border)] bg-[var(--color-surface-2)] px-4 text-sm font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-border)]"
              >
                <Plus className="h-4 w-4" />Other fee
              </Link>
            )}
          </div>
        }
      />

      {showOther ? (
      <div className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Card>
          <CardHeader><div><CardTitle>Other fees collected</CardTitle><CardDescription>TC etc. · not in student fees</CardDescription></div></CardHeader>
          <p className="text-2xl font-semibold text-violet-600">{formatCurrency(otherRows.reduce((s, r) => s + r.amount, 0))}</p>
        </Card>
        <Card>
          <CardHeader><div><CardTitle>Receipts</CardTitle><CardDescription>Reversed receipts left out</CardDescription></div></CardHeader>
          <p className="text-2xl font-semibold">{otherRows.length}</p>
        </Card>
        <Card>
          <CardHeader><div><CardTitle>By particular</CardTitle><CardDescription>Largest first</CardDescription></div></CardHeader>
          {topOtherHeads.length === 0 ? (
            <p className="text-sm text-[var(--color-fg-muted)]">—</p>
          ) : (
            <ul className="space-y-0.5 text-sm">
              {topOtherHeads.map(([h, amt]) => (
                <li key={h} className="flex justify-between gap-2"><span>{h}</span><span className="font-medium">{formatCurrency(amt)}</span></li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      ) : headTotal ? (
      <div className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Card>
          <CardHeader><div><CardTitle>{head} charged</CardTitle><CardDescription>Before discount</CardDescription></div></CardHeader>
          <p className="text-2xl font-semibold">{formatCurrency(headTotal.charged)}</p>
        </Card>
        <Card>
          <CardHeader><div><CardTitle>Discount</CardTitle><CardDescription>On {head} at the counter</CardDescription></div></CardHeader>
          <p className="text-2xl font-semibold text-sky-600">{formatCurrency(headTotal.discount)}</p>
        </Card>
        <Card>
          <CardHeader><div><CardTitle>Received</CardTitle><CardDescription>Paid against {head}</CardDescription></div></CardHeader>
          <p className="text-2xl font-semibold text-emerald-600">{formatCurrency(headTotal.received)}</p>
        </Card>
        <Card>
          <CardHeader><div><CardTitle>Pending</CardTitle><CardDescription>{head} yet to collect</CardDescription></div></CardHeader>
          <p className="text-2xl font-semibold text-amber-600">{formatCurrency(headTotal.pending)}</p>
        </Card>
        <Card>
          <CardHeader><div><CardTitle>Students pending</CardTitle><CardDescription>With {head} due</CardDescription></div></CardHeader>
          <p className="text-2xl font-semibold">{headTotal.students}</p>
        </Card>
      </div>
      ) : (
      <div className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <Card>
          <CardHeader><div><CardTitle>Total payable</CardTitle><CardDescription>After discount, incl. previous balance</CardDescription></div></CardHeader>
          <p className="text-2xl font-semibold">{formatCurrency(totalPayable)}</p>
        </Card>
        <Card>
          <CardHeader><div><CardTitle>Previous balance</CardTitle><CardDescription>Carried forward</CardDescription></div></CardHeader>
          <p className="text-2xl font-semibold text-orange-600">{formatCurrency(totalPrevious)}</p>
        </Card>
        <Card>
          <CardHeader><div><CardTitle>Discount</CardTitle><CardDescription>Concessions given</CardDescription></div></CardHeader>
          <p className="text-2xl font-semibold text-sky-600">{formatCurrency(totalDiscountGiven)}</p>
        </Card>
        <Card>
          <CardHeader><div><CardTitle>Collected</CardTitle><CardDescription>Received to date</CardDescription></div></CardHeader>
          <p className="text-2xl font-semibold text-emerald-600">{formatCurrency(totalPaid)}</p>
        </Card>
        <Card>
          <CardHeader><div><CardTitle>Outstanding</CardTitle><CardDescription>Yet to collect</CardDescription></div></CardHeader>
          <p className="text-2xl font-semibold text-amber-600">{formatCurrency(totalOutstanding)}</p>
        </Card>
        <Card>
          <CardHeader><div><CardTitle>Other fees</CardTitle><CardDescription>TC etc. · {others.length} receipts, not in student fees</CardDescription></div></CardHeader>
          <Link
            href={`/reports?tab=other&from=2000-01-01&to=${todayIST()}${!scope && params.filters.instituteId ? `&instituteId=${params.filters.instituteId}` : ""}`}
            className="text-2xl font-semibold text-violet-600 hover:underline"
          >
            {formatCurrency(totalOther)}
          </Link>
        </Card>
      </div>
      )}

      {allAssignments.length === 0 && (
        <Card className="mb-6">
          <CardHeader><div><CardTitle>How fee collection works</CardTitle><CardDescription>Two steps — no fee structure needed</CardDescription></div></CardHeader>
          <ol className="list-decimal space-y-1 pl-5 text-sm text-[var(--color-fg-muted)]">
            <li><span className="font-medium text-[var(--color-fg)]">Set fee for a student</span> — type what they pay for the year, and anything already paid.</li>
            <li><span className="font-medium text-[var(--color-fg)]">Collect</span> the rest whenever they pay, from the table below or “Collect fees”.</li>
          </ol>
          <p className="mt-2 text-xs text-[var(--color-fg-subtle)]">Same fee for a whole class? Use “Fee structure” and “Assign fees” instead.</p>
          {canWriteStructure && scope && (
            <div className="mt-4">
              <SetStudentFeeButton students={studentOptions} years={yearOptions} />
            </div>
          )}
        </Card>
      )}

      <div className="mb-2 text-sm font-medium">Fees assigned to students</div>
      <ListToolbar
        placeholder="Search by student name or admission #…"
        filters={[
          ...(scope ? [] : [{ key: "instituteId", label: "Institute", options: instituteOptions.map((i) => ({ value: i.id, label: i.name })) }]),
          {
            key: "academicYearId", label: "Academic year",
            options: yearOptions.map((y) => ({ value: y.id, label: y.name })),
          },
          {
            key: "classId", label: "Class",
            options: classOptions.map((c) => ({ value: c.id, label: c.name })),
          },
          {
            key: "feeHead", label: "Fee head",
            options: [...headOptions.map((h) => ({ value: h, label: h })), { value: OTHER_FEE, label: "Other fee (TC etc.)" }],
          },
          {
            key: "discount", label: "Discount",
            options: [{ value: "yes", label: "With discount" }, { value: "no", label: "No discount" }],
          },
          {
            key: "status", label: "Status",
            options: [
              { value: "PENDING", label: "Pending" },
              { value: "PARTIAL", label: "Partial" },
              { value: "PAID", label: "Paid" },
            ],
          },
        ]}
      />
      {showOther ? (
      <>
      <DataTable
        rowKey={(r) => r.id}
        rows={otherPage.rows}
        empty="No other-fee receipts match your filters"
        columns={[
          { key: "date", header: "Date", render: (r) => formatDate(r.date) },
          ...(scope ? [] : [{ key: "institute", header: "Institute", render: (r: (typeof otherRows)[number]) => instituteName(r.instituteId) }]),
          { key: "no", header: "Receipt #", render: (r) => (
            <Link href={`/fees/other/${r.id}`} className="font-medium text-[var(--color-brand)] hover:underline">{r.receiptNo}</Link>
          )},
          { key: "name", header: "Name", render: (r) => <span className="font-medium">{r.name}</span> },
          { key: "class", header: "Class", render: (r) => r.className || "—" },
          { key: "items", header: "Particulars", render: (r) => r.particulars },
          { key: "mode", header: "Mode", render: (r) => <Badge tone="info">{r.mode}</Badge> },
          { key: "amount", header: "Amount", render: (r) => <span className="font-semibold">{formatCurrency(r.amount)}</span> },
          { key: "by", header: "Collected by", render: (r) => <span className="text-xs text-[var(--color-fg-muted)]">{r.collectedBy}</span> },
        ]}
      />
      <Pagination page={otherPage.page} totalPages={otherPage.totalPages} total={otherPage.total} pageSize={otherPage.pageSize} />
      </>
      ) : (
      <>
      <DataTable
        rowKey={(r) => r.id}
        rows={pageData.rows}
        empty="No fee assignments match your filters"
        columns={[
          ...(scope ? [] : [{
            key: "institute",
            header: "Institute",
            render: (r: (typeof assignments)[number]) => instituteName(r.instituteId),
          }]),
          { key: "stu", header: "Student", render: (r) => {
            const s = store.students.get(r.studentId);
            return (
              <div>
                <Link href={`/fees/students/${r.studentId}`} className="font-medium text-[var(--color-brand)] hover:underline">
                  {s?.name ?? "—"}
                </Link>
                <div className="text-xs text-[var(--color-fg-muted)] font-mono">{s?.admissionNo}</div>
              </div>
            );
          }},
          { key: "year", header: "Year", render: (r) => store.academicYears.get(assignmentYearId(r))?.name ?? "—" },
          { key: "fs", header: "Structure", render: (r) => assignmentFees(r).name },
          ...(head ? [{
            key: "head",
            header: head,
            render: (r: (typeof assignments)[number]) => {
              const h = headFor(r);
              return (
                <div className="text-xs">
                  <div>Charged <span className="font-medium">{formatCurrency(h.charged)}</span></div>
                  {h.discount > 0 && <div className="text-sky-600">Discount {formatCurrency(h.discount)}</div>}
                  <div className="text-emerald-600">Paid {formatCurrency(h.received)}</div>
                  <div className="font-medium text-amber-600">Pending {formatCurrency(h.pending)}</div>
                </div>
              );
            },
          }] : []),
          { key: "prev", header: "Previous balance", render: (r) => (
            <span className={(r.previousBalance ?? 0) > 0 ? "font-medium text-orange-600" : "text-[var(--color-fg-subtle)]"}>
              {formatCurrency(r.previousBalance ?? 0)}
            </span>
          )},
          { key: "disc", header: "Discount", render: (r) => (
            totalDiscount(r) > 0 ? (
              <div>
                <div className="font-medium text-sky-600">− {formatCurrency(totalDiscount(r))}</div>
                {r.discount > 0 && (
                  <div className="text-xs text-[var(--color-fg-muted)]">
                    by {r.discountByName ?? "—"}{r.discountReason ? ` · ${r.discountReason}` : ""}
                  </div>
                )}
                {counterDiscount(r) > 0 && (
                  <div className="text-xs text-[var(--color-fg-muted)]">{formatCurrency(counterDiscount(r))} at counter</div>
                )}
              </div>
            ) : <span className="text-[var(--color-fg-subtle)]">—</span>
          )},
          { key: "payable", header: "Total due", render: (r) => (
            <div>
              <div className="font-medium">{formatCurrency(netPayable(r))}</div>
              {totalDiscount(r) > 0 && <div className="text-xs text-[var(--color-fg-subtle)] line-through">{formatCurrency(grossPayable(r) + r.discount)}</div>}
              <div className="text-xs text-[var(--color-fg-muted)]">This year {formatCurrency(r.totalPayable)}</div>
            </div>
          )},
          { key: "paid", header: "Paid", render: (r) => <span className="text-emerald-600">{formatCurrency(cashPaid(r))}</span> },
          { key: "bal", header: "Balance", render: (r) => <span className="text-amber-600 font-medium">{formatCurrency(assignmentBalance(r))}</span> },
          { key: "status", header: "Status", render: (r) => (
            r.carriedForwardTo
              ? <Badge tone="neutral">CARRIED FORWARD</Badge>
              : <Badge tone={r.status === "PAID" ? "success" : r.status === "PARTIAL" ? "info" : "warning"}>{r.status}</Badge>
          )},
          { key: "action", header: "", render: (r) => (
            <div className="flex items-center justify-end gap-1">
              {canWriteStructure && (
                <EditAssignmentButton
                  structures={structureOptions}
                  assignment={{
                    id: r.id,
                    studentName: store.students.get(r.studentId)?.name ?? "",
                    feeStructureId: r.feeStructureId,
                    structureTotal: assignmentFees(r).totalAmount,
                    customName: r.customName,
                    customItems: r.customItems,
                    discount: r.discount,
                    discountReason: r.discountReason,
                    discountByName: r.discountByName,
                    previousBalance: r.previousBalance ?? 0,
                    totalPaid: r.totalPaid,
                  }}
                />
              )}
              {canCollect && r.status !== "PAID" && !r.carriedForwardTo ? (
                <Link
                  href={`/fees/collect/${r.id}`}
                  className="inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-[var(--color-border)] bg-[var(--color-surface-2)] px-3 text-xs font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-border)]"
                >
                  <CreditCard className="h-3.5 w-3.5" />Collect
                </Link>
              ) : null}
              {canWriteStructure && (
                <DeleteButton
                  kind="feeAssignment" id={r.id}
                  label={`${store.students.get(r.studentId)?.name ?? "assignment"} — ${assignmentFees(r).name}`}
                  what="fee assignment"
                />
              )}
            </div>
          )},
        ]}
      />
      <Pagination page={pageData.page} totalPages={pageData.totalPages} total={pageData.total} pageSize={pageData.pageSize} />
      </>
      )}

      <div className="mt-8 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader><div><CardTitle>Recent receipts</CardTitle><CardDescription>Last 10 payments</CardDescription></div></CardHeader>
          {payments.length === 0 ? (
            <p className="text-xs text-[var(--color-fg-muted)]">No payments yet.</p>
          ) : (
            <ul className="divide-y divide-[var(--color-border)] text-sm">
              {payments.map((p) => {
                const s = store.students.get(p.studentId);
                return (
                  <li key={p.id} className="flex items-center justify-between gap-2 py-2">
                    <div>
                      <Link href={`/fees/receipts/${p.id}`} className="font-medium text-[var(--color-brand)] hover:underline">{p.receiptNo}</Link>
                      <div className="text-xs text-[var(--color-fg-muted)]">
                        {s?.name} · {p.mode}{p.cheque ? ` · cheque #${p.cheque.chequeNo}` : ""}
                      </div>
                      {p.voidedAt && <div className="text-xs font-medium text-red-600">Reversed · {p.voidReason}</div>}
                      {(p.appliedToPrevious ?? 0) > 0 && (
                        <div className="text-xs text-orange-600">{formatCurrency(p.appliedToPrevious ?? 0)} adjusted to previous balance</div>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="text-right">
                        <div className={p.voidedAt ? "font-semibold line-through text-[var(--color-fg-muted)]" : "font-semibold"}>{formatCurrency(p.amount)}</div>
                        <div className="text-xs text-[var(--color-fg-subtle)]">{formatDate(p.paidAt)}</div>
                      </div>
                      {canCollect && !p.voidedAt && (
                        <EditPaymentButton
                          payment={{ id: p.id, receiptNo: p.receiptNo, amount: p.amount, mode: p.mode, reference: p.reference, cheque: p.cheque }}
                        />
                      )}
                      {canAdjust && !p.voidedAt && (
                        <ReversePaymentButton payment={{ id: p.id, receiptNo: p.receiptNo, amount: p.amount, discount: p.discount }} />
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
        <Card>
          <CardHeader><div><CardTitle>Fee structures</CardTitle><CardDescription>Class-level fee templates</CardDescription></div></CardHeader>
          {structures.length === 0 ? (
            <p className="text-xs text-[var(--color-fg-muted)]">No structures defined.</p>
          ) : (
            <ul className="divide-y divide-[var(--color-border)] text-sm">
              {structures.map((fs) => (
                <li key={fs.id} className="flex items-center justify-between gap-2 py-2">
                  <div>
                    <div className="font-medium">{fs.name}</div>
                    <div className="text-xs text-[var(--color-fg-muted)]">
                      {store.classes.get(fs.classId)?.name}{divisionName(fs.batchId) ? ` · Div ${divisionName(fs.batchId)}` : " · All divisions"} · {store.academicYears.get(fs.academicYearId)?.name} · {fs.items.length} heads
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="font-semibold">{formatCurrency(fs.totalAmount)}</div>
                    {canWriteStructure && (
                      <EditStructureButton
                        structure={{
                          id: fs.id, name: fs.name, totalAmount: fs.totalAmount,
                          classId: fs.classId, batchId: fs.batchId, academicYearId: fs.academicYearId, items: fs.items,
                        }}
                        classes={classOptions}
                        years={yearOptions}
                        divisions={divisionOptions}
                      />
                    )}
                    {canWriteStructure && (
                      <DeleteButton kind="feeStructure" id={fs.id} label={fs.name} what="fee structure" />
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}

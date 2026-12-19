import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import { PERMISSIONS, hasPermission, permissionsForRole } from "@/lib/auth/rbac";
import { scopeByInstitute, store, isActivePayment } from "@/lib/db/store";
import { otherReceipts } from "@/lib/reports/other-fees";

export interface SearchHit {
  kind: "Student" | "Receipt" | "Other fee" | "Transaction";
  title: string;
  sub: string;
  href: string;
}

const LIMIT = 8;

/**
 * Header search. Every word typed must appear somewhere in the record (name,
 * admission no., phone, class, receipt no., reference, cheque no., amount…),
 * in any order and any case.
 */
export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return new NextResponse("Unauthorized", { status: 401 });
  const perms = permissionsForRole(user.role);
  const q = (new URL(req.url).searchParams.get("q") ?? "").trim().toLowerCase();
  const words = q.split(/\s+/).filter(Boolean);
  if (!words.length) return NextResponse.json({ hits: [] });

  const scope = user.instituteId ?? null;
  const multi = !scope;
  const inst = (id: string) => (multi ? store.institutes.get(id)?.name ?? "" : "");
  const match = (...parts: (string | number | undefined | null)[]) => {
    const hay = parts.filter((p) => p !== undefined && p !== null && p !== "").join(" ").toLowerCase();
    return words.every((w) => hay.includes(w));
  };
  const join = (...p: (string | undefined)[]) => p.filter(Boolean).join(" · ");
  const hits: SearchHit[] = [];

  const canFees = hasPermission(perms, PERMISSIONS.FEE_READ) || hasPermission(perms, PERMISSIONS.STUDENT_READ);
  if (canFees) {
    let n = 0;
    for (const s of scopeByInstitute(store.students.values(), scope)) {
      const cls = store.classes.get(s.classId)?.name;
      if (!match(s.name, s.admissionNo, s.phone, s.guardianName, s.email, cls, inst(s.instituteId))) continue;
      hits.push({ kind: "Student", title: s.name, sub: join(s.admissionNo, cls, s.phone, inst(s.instituteId)), href: `/fees/students/${s.id}` });
      if (++n >= LIMIT) break;
    }

    n = 0;
    const pays = scopeByInstitute(store.feePayments.values(), scope).filter(isActivePayment)
      .sort((a, b) => b.paidAt.localeCompare(a.paidAt));
    for (const p of pays) {
      const s = store.students.get(p.studentId);
      if (!match(p.receiptNo, p.reference, p.cheque?.chequeNo, p.amount, p.mode, s?.name, s?.admissionNo, inst(p.instituteId))) continue;
      hits.push({
        kind: "Receipt", title: `${p.receiptNo} — ₹${p.amount}`,
        sub: join(s?.name, p.paidAt.slice(0, 10), p.mode, p.reference, inst(p.instituteId)),
        href: `/fees/receipts/${p.id}`,
      });
      if (++n >= LIMIT) break;
    }

    n = 0;
    for (const r of otherReceipts(scope).sort((a, b) => b.paidAt.localeCompare(a.paidAt))) {
      if (!match(r.receiptNo, r.name, r.className, r.phone, r.reference, r.amount, r.items.map((i) => i.head).join(" "), inst(r.instituteId))) continue;
      hits.push({
        kind: "Other fee", title: `${r.receiptNo} — ₹${r.amount}`,
        sub: join(r.name, r.paidAt.slice(0, 10), r.items.map((i) => i.head).join(", "), inst(r.instituteId)),
        href: `/fees/other/${r.id}`,
      });
      if (++n >= LIMIT) break;
    }
  }

  if (hasPermission(perms, PERMISSIONS.BANK_READ)) {
    let n = 0;
    const txns = scopeByInstitute(store.transactions.values(), scope)
      .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
    for (const t of txns) {
      const acc = store.accounts.get(t.accountId);
      if (!match(t.reference, t.amount, t.direction, acc?.name, inst(t.instituteId))) continue;
      const href = t.paymentId ? `/fees/receipts/${t.paymentId}`
        : t.otherReceiptId ? `/fees/other/${t.otherReceiptId}`
        : `/reports?tab=${acc?.type === "BANK" ? "bank" : "cashbook"}${multi ? `&instituteId=${t.instituteId}` : ""}`;
      hits.push({
        kind: "Transaction", title: `${t.direction === "CREDIT" ? "+" : "-"}₹${t.amount} — ${t.reference ?? acc?.name ?? ""}`,
        sub: join(t.occurredAt.slice(0, 10), acc?.name, inst(t.instituteId)),
        href,
      });
      if (++n >= LIMIT) break;
    }
  }

  return NextResponse.json({ hits });
}

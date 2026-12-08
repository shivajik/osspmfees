import { notFound } from "next/navigation";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { requireUser } from "@/lib/auth/session";
import { PERMISSIONS, hasPermission, permissionsForRole } from "@/lib/auth/rbac";
import { store } from "@/lib/db/store";
import { findFresh } from "@/lib/db/persistence";
import { formatCurrency, formatDate } from "@/lib/utils";
import { PrintButton } from "../../receipts/[id]/_print";
import { ReverseOtherButton } from "../_reverse";

export default async function OtherReceiptPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const r = await findFresh(() => store.otherReceipts.get(id));
  if (!r || (user.instituteId && r.instituteId !== user.instituteId)) notFound();
  const institute = store.institutes.get(r.instituteId);
  const account = store.accounts.get(r.accountId);
  const canReverse = hasPermission(permissionsForRole(user.role), PERMISSIONS.FEE_ADJUST) && !!user.instituteId && !r.voidedAt;

  return (
    <div>
      <div className="no-print mb-4 flex items-center justify-between">
        <Link href="/fees/other" className="inline-flex items-center gap-1.5 text-sm text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]">
          <ArrowLeft className="h-4 w-4" /> Back to other fees
        </Link>
        <div className="flex items-center gap-2">
          {canReverse && <ReverseOtherButton id={r.id} receiptNo={r.receiptNo} amount={r.amount} />}
          <PrintButton />
        </div>
      </div>

      <div className="card mx-auto max-w-3xl p-8">
        {r.voidedAt && (
          <div className="mb-6 rounded-md border-2 border-red-600 p-3 text-sm text-red-600">
            <div className="font-bold uppercase tracking-wide">Reversed — not valid as proof of payment</div>
            <div className="text-xs">On {formatDate(r.voidedAt)} by {r.voidedByName}: {r.voidReason}</div>
          </div>
        )}
        <div className="flex items-start justify-between border-b border-[var(--color-border)] pb-6">
          <div>
            <div className="text-xl font-semibold">{institute?.name}</div>
            <div className="text-xs text-[var(--color-fg-muted)]">{institute?.address}</div>
            <div className="text-xs text-[var(--color-fg-muted)]">{institute?.phone} · {institute?.email}</div>
          </div>
          <div className="text-right">
            <div className="text-xs uppercase tracking-widest text-[var(--color-fg-subtle)]">Receipt</div>
            <div className="mt-1 font-mono text-lg font-semibold">{r.receiptNo}</div>
            <div className="text-xs text-[var(--color-fg-muted)]">{formatDate(r.paidAt)}</div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-6 py-6 text-sm">
          <div>
            <div className="text-xs uppercase text-[var(--color-fg-subtle)]">Received from</div>
            <div className="mt-1 font-semibold">{r.name}</div>
            {r.className && <div className="text-xs text-[var(--color-fg-muted)]">Class: {r.className}</div>}
            {r.phone && <div className="text-xs text-[var(--color-fg-muted)]">Mobile: {r.phone}</div>}
          </div>
          <div>
            <div className="text-xs uppercase text-[var(--color-fg-subtle)]">Payment</div>
            <div className="mt-1 text-xs text-[var(--color-fg-muted)]">Mode: <span className="font-medium text-[var(--color-fg)]">{r.mode}</span></div>
            {r.cheque && <div className="text-xs text-[var(--color-fg-muted)]">Cheque #{r.cheque.chequeNo} · {r.cheque.bankName}</div>}
            {account && <div className="text-xs text-[var(--color-fg-muted)]">Account: {account.name}</div>}
            {r.reference && <div className="text-xs text-[var(--color-fg-muted)]">Ref: <span className="font-mono">{r.reference}</span></div>}
            <div className="text-xs text-[var(--color-fg-muted)]">Cashier: {r.createdByName}</div>
          </div>
        </div>

        <table className="w-full text-sm">
          <thead className="bg-[var(--color-surface-2)] text-xs uppercase text-[var(--color-fg-muted)]">
            <tr><th className="px-3 py-2 text-left font-medium">Particulars</th><th className="px-3 py-2 text-right font-medium">Amount</th></tr>
          </thead>
          <tbody>
            {r.items.map((i) => (
              <tr key={i.head} className="border-t border-[var(--color-border)]">
                <td className="px-3 py-3 font-medium">{i.head}</td>
                <td className="px-3 py-3 text-right font-semibold">{formatCurrency(i.amount)}</td>
              </tr>
            ))}
            <tr className="border-t border-[var(--color-border)] bg-[var(--color-surface-2)]">
              <td className="px-3 py-3 text-right text-xs font-medium uppercase text-[var(--color-fg-muted)]">Total received</td>
              <td className="px-3 py-3 text-right text-lg font-bold">{formatCurrency(r.amount)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}

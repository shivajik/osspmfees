import { redirect } from "next/navigation";
import Link from "next/link";
import { requireUser } from "@/lib/auth/session";
import { PERMISSIONS, hasPermission, permissionsForRole } from "@/lib/auth/rbac";
import { scopeByInstitute, store } from "@/lib/db/store";
import { compareClassNames } from "@/lib/reports/fee-heads";
import { PageHeader } from "@/components/page-header";
import { Card, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { formatCurrency, formatDate } from "@/lib/utils";
import { OtherFeeForm } from "./_form";

/** Other-fee counter: TC / certificates for anyone, no student record needed. */
export default async function OtherFeesPage() {
  const user = await requireUser();
  if (!hasPermission(permissionsForRole(user.role), PERMISSIONS.FEE_COLLECT)) redirect("/fees");
  const scope = user.instituteId;
  if (!scope) redirect("/fees");

  const accounts = scopeByInstitute(store.accounts.values(), scope).map((a) => ({ id: a.id, name: a.name, type: a.type }));
  const classes = scopeByInstitute(store.classes.values(), scope).map((c) => c.name).sort(compareClassNames);
  const recent = scopeByInstitute(store.otherReceipts.values(), scope)
    .sort((a, b) => b.recordedAt.localeCompare(a.recordedAt))
    .slice(0, 15);

  return (
    <>
      <PageHeader
        title="Other fee receipt"
        description="TC, certificates, forms — for anyone, even a student who left years ago and is not in the system. It does not change any student's fees."
      />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2"><OtherFeeForm accounts={accounts} classes={classes} /></div>
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Recent other-fee receipts</CardTitle>
              <CardDescription>All of them are in Reports → Other fees.</CardDescription>
            </div>
          </CardHeader>
          {recent.length === 0 ? (
            <p className="text-xs text-[var(--color-fg-muted)]">None yet.</p>
          ) : (
            <ul className="divide-y divide-[var(--color-border)] text-sm">
              {recent.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <Link href={`/fees/other/${r.id}`} className="font-medium text-[var(--color-brand)] hover:underline">{r.receiptNo}</Link>
                    <div className="truncate text-xs text-[var(--color-fg-muted)]">
                      {r.name}{r.className ? ` · ${r.className}` : ""} · {r.items.map((i) => i.head).join(", ")} · {formatDate(r.paidAt)}
                    </div>
                  </div>
                  <span className={r.voidedAt ? "font-semibold line-through text-[var(--color-fg-muted)]" : "font-semibold"}>{formatCurrency(r.amount)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}

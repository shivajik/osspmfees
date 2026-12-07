import { scopeByInstitute, store, type OtherReceipt } from "@/lib/db/store";

export const isActiveOther = (r: OtherReceipt) => !r.voidedAt;

export interface OtherFeeRow {
  id: string;
  instituteId: string;
  date: string;
  receiptNo: string;
  name: string;
  className: string;
  particulars: string;
  mode: string;
  amount: number;
  collectedBy: string;
}

/** Active other-fee receipts in a scope (all of them, any date). */
export function otherReceipts(scope: string | null): OtherReceipt[] {
  return scopeByInstitute(store.otherReceipts.values(), scope).filter(isActiveOther);
}

/** One row per active other-fee receipt between `from` and `to` (YYYY-MM-DD), newest first. */
export function otherFeeRows(scope: string | null, from: string, to: string): OtherFeeRow[] {
  return otherReceipts(scope)
    .filter((r) => {
      const d = r.paidAt.slice(0, 10);
      return (!from || d >= from) && (!to || d <= to);
    })
    .map((r) => {
      const u = store.users.get(r.createdBy);
      const name = r.createdByName || u?.name || "";
      return {
        id: r.id,
        instituteId: r.instituteId,
        date: r.paidAt.slice(0, 10),
        receiptNo: r.receiptNo,
        name: r.name,
        className: r.className ?? "",
        particulars: r.items.map((i) => `${i.head} ${i.amount}`).join(", "),
        mode: r.mode,
        amount: r.amount,
        collectedBy: u?.role ? `${name} (${u.role.replace("_", " ")})` : name,
      };
    })
    .sort((a, b) => b.date.localeCompare(a.date) || b.receiptNo.localeCompare(a.receiptNo, undefined, { numeric: true }));
}

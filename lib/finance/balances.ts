import { isActivePayment, store } from "@/lib/db/store";

type Movement = { accountId: string; at: string; seq: string; amount: number; expenseId?: string };

/**
 * Every real money movement per account — fee receipts in, expenses out — in
 * date order. Reversed receipts are left out (their reversal cancels them).
 * Built from the records themselves so back-dated entries land on the right day.
 */
function movements(instituteId: string | null): Movement[] {
  const inScope = (id: string) => instituteId === null || id === instituteId;
  const list: Movement[] = [];
  for (const p of store.feePayments.values()) {
    if (!inScope(p.instituteId) || !p.accountId || !isActivePayment(p) || p.amount <= 0) continue;
    list.push({ accountId: p.accountId, at: p.paidAt, seq: p.recordedAt ?? p.paidAt, amount: p.amount });
  }
  for (const e of store.expenses.values()) {
    if (!inScope(e.instituteId) || !e.accountId || e.status !== "PAID") continue;
    list.push({ accountId: e.accountId, at: e.spentAt, seq: e.createdAt, amount: -e.amount, expenseId: e.id });
  }
  // Same day: money in before money out, then in the order it was entered.
  return list.sort((a, b) =>
    a.at.slice(0, 10).localeCompare(b.at.slice(0, 10)) || (b.amount > 0 ? 1 : 0) - (a.amount > 0 ? 1 : 0) || a.seq.localeCompare(b.seq));
}

export interface ExpenseBalance { opening: number; closing: number }

/** Account balance just before and just after each expense (keyed by expense id). */
export function expenseBalances(instituteId: string | null): Map<string, ExpenseBalance> {
  const running = new Map<string, number>();
  const out = new Map<string, ExpenseBalance>();
  for (const m of movements(instituteId)) {
    const before = running.get(m.accountId) ?? store.accounts.get(m.accountId)?.openingBal ?? 0;
    const after = before + m.amount;
    running.set(m.accountId, after);
    if (m.expenseId) out.set(m.expenseId, { opening: before, closing: after });
  }
  return out;
}

/** Cash + bank balance of the institute(s) at the start of a day (YYYY-MM-DD). */
export function balanceAsOf(instituteId: string | null, day: string): number {
  let total = 0;
  for (const a of store.accounts.values()) {
    if (instituteId === null || a.instituteId === instituteId) total += a.openingBal;
  }
  for (const m of movements(instituteId)) {
    if (m.at.slice(0, 10) < day) total += m.amount;
  }
  return total;
}

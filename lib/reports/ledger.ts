import { store, type Account, type Transaction } from "@/lib/db/store";

const order = (a: Transaction, b: Transaction) =>
  a.occurredAt.localeCompare(b.occurredAt) || a.createdAt.localeCompare(b.createdAt);

/**
 * Ledger rows newest first, each with its account's running balance in date order.
 *
 * Worked forward from the account's opening balance through every entry, so the
 * column is what the entries themselves add up to. (The stored `balanceAfter` is
 * a snapshot from when an entry was keyed in and does not fit back-dated entries.)
 */
export function ledgerRows(txns: Transaction[]): (Transaction & { runningBal: number })[] {
  const bal = new Map<string, number>();
  const rows = [...txns].sort(order).map((t) => {
    const prev = bal.get(t.accountId) ?? store.accounts.get(t.accountId)?.openingBal ?? 0;
    const cur = prev + (t.direction === "CREDIT" ? t.amount : -t.amount);
    bal.set(t.accountId, cur);
    return { ...t, runningBal: cur };
  });
  return rows.reverse();
}

/**
 * Accounts whose saved current balance differs from opening + credits − debits —
 * money moved without a ledger entry. Should always be empty.
 */
export function ledgerMismatches(accounts: Account[]): { account: Account; fromEntries: number; diff: number }[] {
  const out: { account: Account; fromEntries: number; diff: number }[] = [];
  for (const a of accounts) {
    let fromEntries = a.openingBal;
    for (const t of store.transactions.values()) {
      if (t.accountId === a.id) fromEntries += t.direction === "CREDIT" ? t.amount : -t.amount;
    }
    const diff = Math.round((a.currentBal - fromEntries) * 100) / 100;
    if (diff !== 0) out.push({ account: a, fromEntries, diff });
  }
  return out;
}

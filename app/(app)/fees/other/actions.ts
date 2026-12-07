"use server";
import { z } from "zod";
import { requireUser } from "@/lib/auth/session";
import { PERMISSIONS, hasPermission, permissionsForRole } from "@/lib/auth/rbac";
import { nextReceiptNo, pushAudit, store } from "@/lib/db/store";
import { duplicateHead, parsePaymentDate } from "@/lib/fees/rules";
import { uid } from "@/lib/utils";
import { saveStore } from "@/lib/db/persistence";

const schema = z.object({
  name: z.string().trim().min(2, "Enter the name of the person paying").max(80),
  className: z.string().trim().max(60).optional().or(z.literal("")),
  phone: z.string().trim().max(20).optional().or(z.literal("")),
  items: z.string().max(4000),
  mode: z.enum(["CASH", "BANK", "CARD", "UPI", "CHEQUE", "ONLINE"]),
  accountId: z.string().min(1, "Choose an account"),
  reference: z.string().trim().max(80).optional().or(z.literal("")),
  paidOn: z.string().max(10).optional().or(z.literal("")),
  chequeNo: z.string().max(40).optional().or(z.literal("")),
  chequeDate: z.string().max(30).optional().or(z.literal("")),
  chequeBank: z.string().max(80).optional().or(z.literal("")),
  chequeBranch: z.string().max(80).optional().or(z.literal("")),
});

/**
 * Records money taken from someone with no fee record (TC for an old student,
 * a certificate, a form fee…). It gets a normal receipt number and goes into
 * the cash / bank ledger, but never touches any student's fees or balance.
 */
export async function createOtherReceipt(fd: FormData): Promise<{ error?: string; id?: string }> {
  const user = await requireUser();
  if (!hasPermission(permissionsForRole(user.role), PERMISSIONS.FEE_COLLECT)) return { error: "Not authorized" };
  if (!user.instituteId) return { error: "Institute scope required" };

  const parsed = schema.safeParse(Object.fromEntries(fd));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid" };
  const d = parsed.data;

  let items: { head: string; amount: number }[];
  try {
    const raw = JSON.parse(d.items || "[]") as { head?: unknown; amount?: unknown }[];
    items = (Array.isArray(raw) ? raw : [])
      .map((r) => ({ head: String(r.head ?? "").trim().replace(/\s+/g, " ").slice(0, 60), amount: Number(r.amount) }))
      .filter((r) => r.head || r.amount);
  } catch {
    return { error: "Invalid particulars" };
  }
  if (items.length === 0) return { error: "Add at least one particular, e.g. TC" };
  for (const i of items) {
    if (i.head.length < 2) return { error: "Type a name for each particular" };
    if (!Number.isInteger(i.amount) || i.amount <= 0 || i.amount > 10_000_000) return { error: `Enter a whole-rupee amount for ${i.head}` };
  }
  const dup = duplicateHead(items);
  if (dup) return { error: `${dup} is listed twice — combine it into one line` };

  const account = store.accounts.get(d.accountId);
  if (!account || account.instituteId !== user.instituteId) return { error: "Invalid account" };

  let cheque;
  if (d.mode === "CHEQUE") {
    if (!d.chequeNo || !d.chequeDate || !d.chequeBank) return { error: "Cheque number, cheque date and bank name are required for cheque payments" };
    cheque = { chequeNo: d.chequeNo, chequeDate: new Date(d.chequeDate).toISOString(), bankName: d.chequeBank, branch: d.chequeBranch || undefined };
  }
  const paidOn = parsePaymentDate(d.paidOn || undefined);
  if (paidOn.error) return { error: paidOn.error };

  const amount = items.reduce((s, i) => s + i.amount, 0);
  const now = new Date().toISOString();
  const id = uid("oth");
  const receiptNo = nextReceiptNo();

  store.otherReceipts.set(id, {
    id, instituteId: user.instituteId, receiptNo,
    name: d.name, className: d.className || undefined, phone: d.phone || undefined,
    items, amount, mode: d.mode, accountId: account.id, cheque,
    reference: d.reference || undefined,
    paidAt: paidOn.iso!, recordedAt: now, createdBy: user.id, createdByName: user.name,
  });

  account.currentBal += amount;
  const txnId = uid("txn");
  store.transactions.set(txnId, {
    id: txnId, instituteId: user.instituteId, accountId: account.id,
    direction: "CREDIT", amount, balanceAfter: account.currentBal,
    reference: `Other fee ${receiptNo} — ${d.name}`, otherReceiptId: id,
    occurredAt: paidOn.iso!, createdAt: now,
  });

  pushAudit({
    instituteId: user.instituteId, actorId: user.id, actorEmail: user.email,
    action: "otherfee.collect", entity: "OtherReceipt", entityId: id,
    meta: { receiptNo, name: d.name, className: d.className || null, items, amount, mode: d.mode, paidAt: paidOn.iso },
  });
  await saveStore();
  return { id };
}

const reverseSchema = z.object({
  id: z.string().min(1),
  reason: z.string().trim().min(3, "Give a reason").max(160),
});

/** Reverses an other-fee receipt: kept on record, money debited back out of the account. */
export async function reverseOtherReceipt(fd: FormData): Promise<{ error?: string } | void> {
  const user = await requireUser();
  if (!hasPermission(permissionsForRole(user.role), PERMISSIONS.FEE_ADJUST)) return { error: "Not authorized" };
  if (!user.instituteId) return { error: "Institute scope required" };
  const parsed = reverseSchema.safeParse(Object.fromEntries(fd));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid" };

  const r = store.otherReceipts.get(parsed.data.id);
  if (!r || r.instituteId !== user.instituteId) return { error: "Receipt not found" };
  if (r.voidedAt) return { error: "This receipt is already reversed" };

  const now = new Date().toISOString();
  const acc = store.accounts.get(r.accountId);
  if (acc && acc.instituteId === user.instituteId) {
    acc.currentBal -= r.amount;
    const txnId = uid("txn");
    store.transactions.set(txnId, {
      id: txnId, instituteId: user.instituteId, accountId: acc.id,
      direction: "DEBIT", amount: r.amount, balanceAfter: acc.currentBal,
      reference: `Reversal ${r.receiptNo}`, otherReceiptId: r.id, occurredAt: now, createdAt: now,
    });
  }
  r.voidedAt = now; r.voidedBy = user.id; r.voidedByName = user.name; r.voidReason = parsed.data.reason;

  pushAudit({
    instituteId: user.instituteId, actorId: user.id, actorEmail: user.email,
    action: "otherfee.reverse", entity: "OtherReceipt", entityId: r.id,
    meta: { receiptNo: r.receiptNo, amount: r.amount, reason: parsed.data.reason },
  });
  await saveStore();
}

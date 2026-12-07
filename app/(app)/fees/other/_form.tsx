"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/input";
import { withMinDelay } from "@/lib/utils";
import { createOtherReceipt } from "./actions";

type Mode = "CASH" | "BANK" | "CARD" | "UPI" | "CHEQUE" | "ONLINE";
const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;
const SUGGESTED = ["TC", "Bonafide certificate", "Leaving certificate", "Duplicate marksheet", "Character certificate", "Admission form"];

/** Counter form for money from anyone without a fee record (old student's TC etc.). */
export function OtherFeeForm({ accounts, classes }: {
  accounts: { id: string; name: string; type: "BANK" | "CASH" }[];
  classes: string[];
}) {
  const today = new Date().toISOString().slice(0, 10);
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>("CASH");
  const [items, setItems] = useState<{ head: string; amount: string }[]>([{ head: "", amount: "" }]);
  const list = items.map((i) => ({ head: i.head.trim(), amount: Number(i.amount) || 0 })).filter((i) => i.head || i.amount);
  const total = list.reduce((s, i) => s + i.amount, 0);
  const accountFor = (m: Mode) => accounts.find((a) => (m === "CASH" ? a.type === "CASH" : a.type === "BANK"))?.id ?? accounts[0]?.id ?? "";
  const [accountId, setAccountId] = useState(() => accountFor("CASH"));

  return (
    <Card>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          setPending(true); setError(null);
          const r = await withMinDelay(createOtherReceipt(fd));
          if (r?.error) { setPending(false); return setError(r.error); }
          router.push(`/fees/other/${r?.id}`);
        }}
        className="grid grid-cols-1 gap-3 sm:grid-cols-2"
      >
        <Field label="Name *" hint="Student / person paying">
          <Input name="name" required minLength={2} maxLength={80} placeholder="e.g. Rahul Patil" />
        </Field>
        <Field label="Class" hint="Optional — the class they were in, e.g. 10th B (2024-25)">
          <Input name="className" maxLength={60} list="other-fee-classes" placeholder="e.g. 10th" />
          <datalist id="other-fee-classes">{classes.map((c) => <option key={c} value={c} />)}</datalist>
        </Field>
        <Field label="Mobile" hint="Optional">
          <Input name="phone" maxLength={20} inputMode="tel" />
        </Field>
        <Field label="Date *" hint="Change only when entering a receipt late">
          <Input name="paidOn" type="date" required defaultValue={today} max={today} />
        </Field>

        <div className="sm:col-span-2">
          <Field label="Particulars *" hint="What the money is for and how much — add a line for each.">
            <div className="flex flex-col gap-2 rounded-md border border-[var(--color-border)] bg-[var(--color-surface-2)] p-3">
              {items.map((it, i) => (
                <div key={i} className="flex items-center gap-2">
                  <Input
                    className="flex-1" placeholder="e.g. TC" maxLength={60} list="other-fee-heads"
                    value={it.head}
                    onChange={(e) => setItems((rs) => rs.map((r, idx) => (idx === i ? { ...r, head: e.target.value } : r)))}
                  />
                  <Input
                    className="w-32" type="number" min="1" step="1" placeholder="Amount"
                    value={it.amount}
                    onChange={(e) => setItems((rs) => rs.map((r, idx) => (idx === i ? { ...r, amount: e.target.value } : r)))}
                  />
                  {items.length > 1 && (
                    <Button type="button" variant="ghost" size="sm" aria-label="Remove line"
                      onClick={() => setItems((rs) => rs.filter((_, idx) => idx !== i))}>
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  )}
                </div>
              ))}
              <datalist id="other-fee-heads">{SUGGESTED.map((h) => <option key={h} value={h} />)}</datalist>
              <div className="flex items-center justify-between">
                <Button type="button" variant="secondary" size="sm" onClick={() => setItems((rs) => [...rs, { head: "", amount: "" }])}>
                  <Plus className="h-3.5 w-3.5" />Add line
                </Button>
                <span className="text-sm">Total <span className="font-semibold">{inr(total)}</span></span>
              </div>
            </div>
          </Field>
          <input type="hidden" name="items" value={JSON.stringify(list)} />
        </div>

        <Field label="Mode *">
          <Select name="mode" value={mode} onChange={(e) => { const m = e.target.value as Mode; setMode(m); setAccountId(accountFor(m)); }}>
            <option value="CASH">Cash</option>
            <option value="BANK">Bank transfer</option>
            <option value="UPI">UPI</option>
            <option value="CARD">Card</option>
            <option value="CHEQUE">Cheque</option>
            <option value="ONLINE">Online gateway</option>
          </Select>
        </Field>
        <Field label="Account *">
          <Select name="accountId" value={accountId} onChange={(e) => setAccountId(e.target.value)} required>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.type})</option>)}
          </Select>
        </Field>
        {mode === "CHEQUE" && (
          <div className="sm:col-span-2 grid grid-cols-1 gap-3 rounded-md border border-[var(--color-border)] bg-[var(--color-surface-2)] p-3 sm:grid-cols-2">
            <Field label="Cheque number *"><Input name="chequeNo" required maxLength={40} /></Field>
            <Field label="Cheque date *"><Input name="chequeDate" type="date" required defaultValue={today} /></Field>
            <Field label="Bank name *"><Input name="chequeBank" required maxLength={80} /></Field>
            <Field label="Branch" hint="Optional"><Input name="chequeBranch" maxLength={80} /></Field>
          </div>
        )}
        <div className="sm:col-span-2">
          <Field label="Reference" hint="Transaction ID / remarks (optional)"><Input name="reference" maxLength={80} /></Field>
        </div>
        {error && <p className="sm:col-span-2 text-xs text-red-600">{error}</p>}
        <div className="sm:col-span-2 flex justify-end">
          <Button type="submit" disabled={pending || total <= 0} loading={pending}>Save &amp; print receipt ({inr(total)})</Button>
        </div>
      </form>
    </Card>
  );
}

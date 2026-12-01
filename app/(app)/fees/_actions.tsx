"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Pencil, Plus, Trash2, Undo2, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { Input, Select, Field } from "@/components/ui/input";
import {
  createStructure, updateStructure, assignFees, updateAssignment, updatePayment,
  reversePayment, addFeeCharge, removeFeeCharge, setStudentFee,
} from "./actions";
import { CONDITIONAL_FEE_HEADS, FEE_HEADS } from "@/lib/fee-heads";
import { withMinDelay } from "@/lib/utils";
import { toast } from "sonner";

type Mode = "CASH" | "BANK" | "CARD" | "UPI" | "CHEQUE" | "ONLINE";
type Cheque = { chequeNo: string; chequeDate: string; bankName: string; branch?: string };

const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;

function ModeSelect({ value, onChange }: { value: Mode; onChange: (m: Mode) => void }) {
  return (
    <Select name="mode" value={value} onChange={(e) => onChange(e.target.value as Mode)}>
      <option value="CASH">Cash</option>
      <option value="BANK">Bank transfer</option>
      <option value="UPI">UPI</option>
      <option value="CARD">Card</option>
      <option value="CHEQUE">Cheque</option>
      <option value="ONLINE">Online gateway</option>
    </Select>
  );
}

function ChequeFields({ defaults }: { defaults?: Cheque }) {
  return (
    <div className="sm:col-span-2 grid grid-cols-1 gap-3 rounded-md border border-[var(--color-border)] bg-[var(--color-surface-2)] p-3 sm:grid-cols-2">
      <p className="sm:col-span-2 text-xs font-medium">Cheque details</p>
      <Field label="Cheque number *"><Input name="chequeNo" required maxLength={40} defaultValue={defaults?.chequeNo ?? ""} /></Field>
      <Field label="Cheque date *">
        <Input name="chequeDate" type="date" required defaultValue={(defaults?.chequeDate ?? new Date().toISOString()).slice(0, 10)} />
      </Field>
      <Field label="Bank name *"><Input name="chequeBank" required maxLength={80} defaultValue={defaults?.bankName ?? ""} /></Field>
      <Field label="Branch" hint="Optional"><Input name="chequeBranch" maxLength={80} defaultValue={defaults?.branch ?? ""} /></Field>
    </div>
  );
}

export function EditPaymentButton({
  payment,
}: {
  payment: { id: string; receiptNo: string; amount: number; mode: Mode; reference?: string; cheque?: Cheque };
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>(payment.mode);
  const router = useRouter();
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)}><Pencil className="h-3.5 w-3.5" />Edit</Button>
      <Modal
        open={open} onClose={() => setOpen(false)}
        title={`Edit receipt ${payment.receiptNo}`}
        description="Correct the mode or reference. To fix the amount, reverse this receipt and record a new one."
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button form={`edit-pay-${payment.id}`} type="submit" disabled={pending} loading={pending}>Save changes</Button>
          </>
        }
      >
        <form
          id={`edit-pay-${payment.id}`}
          onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            setPending(true); setError(null);
            const r = await withMinDelay(updatePayment(fd));
            setPending(false);
            if (r?.error) return setError(r.error);
            setOpen(false); router.refresh();
          }}
          className="grid grid-cols-1 gap-3 sm:grid-cols-2"
        >
          <input type="hidden" name="paymentId" value={payment.id} />
          <Field label="Amount" hint="Not editable"><Input type="text" readOnly disabled value={inr(payment.amount)} /></Field>
          <Field label="Mode *"><ModeSelect value={mode} onChange={setMode} /></Field>
          {mode === "CHEQUE" && <ChequeFields defaults={payment.cheque} />}
          <div className="sm:col-span-2">
            <Field label="Reference"><Input name="reference" maxLength={80} defaultValue={payment.reference ?? ""} /></Field>
          </div>
          <div className="sm:col-span-2">
            <Field label="Reason for change" hint="Kept in the receipt's edit history"><Input name="reason" maxLength={160} /></Field>
          </div>
          {error && <p className="sm:col-span-2 text-xs text-red-600">{error}</p>}
        </form>
      </Modal>
    </>
  );
}

export function ReversePaymentButton({ payment }: { payment: { id: string; receiptNo: string; amount: number; discount?: number } }) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)}><Undo2 className="h-3.5 w-3.5" />Reverse</Button>
      <Modal
        open={open} onClose={() => setOpen(false)}
        title={`Reverse receipt ${payment.receiptNo}?`}
        description="The receipt stays on record marked as reversed. The student's balance goes back up and the money is debited from the account."
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button form={`rev-pay-${payment.id}`} type="submit" variant="danger" disabled={pending} loading={pending}>Reverse receipt</Button>
          </>
        }
      >
        <form
          id={`rev-pay-${payment.id}`}
          onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            setPending(true); setError(null);
            const r = await withMinDelay(reversePayment(fd));
            setPending(false);
            if (r?.error) return setError(r.error);
            toast.success(`Receipt ${payment.receiptNo} reversed`);
            setOpen(false); router.refresh();
          }}
          className="grid gap-3"
        >
          <input type="hidden" name="paymentId" value={payment.id} />
          <p className="text-sm">
            Amount: <span className="font-semibold">{inr(payment.amount)}</span>
            {(payment.discount ?? 0) > 0 && <> · discount {inr(payment.discount ?? 0)}</>}
          </p>
          <Field label="Reason *"><Input name="reason" required minLength={3} maxLength={160} placeholder="Wrong amount entered / cheque bounced" /></Field>
          {error && <p className="text-xs text-red-600">{error}</p>}
        </form>
      </Modal>
    </>
  );
}

/** Adds a conditional fee (e.g. TC fees) to one student's year. */
export function AddChargeButton({ assignmentId, yearName }: { assignmentId: string; yearName: string }) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [head, setHead] = useState<string>(CONDITIONAL_FEE_HEADS[0]);
  const [customHead, setCustomHead] = useState("");
  const router = useRouter();
  const isCustom = head === "__custom";
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)}><Plus className="h-3.5 w-3.5" />Add charge</Button>
      <Modal
        open={open} onClose={() => setOpen(false)}
        title={`Add a charge — ${yearName}`}
        description="For fees that apply only to this student, e.g. TC fees when a Transfer Certificate is requested."
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button form={`add-chg-${assignmentId}`} type="submit" disabled={pending} loading={pending}>Add charge</Button>
          </>
        }
      >
        <form
          id={`add-chg-${assignmentId}`}
          onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            fd.set("head", isCustom ? customHead.trim() : head);
            setPending(true); setError(null);
            const r = await withMinDelay(addFeeCharge(fd));
            setPending(false);
            if (r?.error) return setError(r.error);
            toast.success("Charge added");
            setOpen(false); router.refresh();
          }}
          className="grid grid-cols-1 gap-3 sm:grid-cols-2"
        >
          <input type="hidden" name="assignmentId" value={assignmentId} />
          <Field label="Fee head *">
            <Select value={head} onChange={(e) => setHead(e.target.value)}>
              {FEE_HEADS.map((h) => <option key={h} value={h}>{h}</option>)}
              <option value="__custom">Other (type below)</option>
            </Select>
          </Field>
          <Field label="Amount (₹) *"><Input name="amount" type="number" min="1" step="1" required /></Field>
          {isCustom && (
            <div className="sm:col-span-2">
              <Field label="Custom head name *">
                <Input value={customHead} onChange={(e) => setCustomHead(e.target.value)} required minLength={2} maxLength={60} />
              </Field>
            </div>
          )}
          <div className="sm:col-span-2">
            <Field label={isCustom ? "Reason *" : "Reason"} hint="e.g. TC requested on 12 Oct">
              <Input name="reason" maxLength={160} required={isCustom} />
            </Field>
          </div>
          {error && <p className="sm:col-span-2 text-xs text-red-600">{error}</p>}
        </form>
      </Modal>
    </>
  );
}

export function RemoveChargeButton({ assignmentId, chargeId, label }: { assignmentId: string; chargeId: string; label: string }) {
  const [pending, setPending] = useState(false);
  const router = useRouter();
  return (
    <Button
      size="sm" variant="ghost" disabled={pending} loading={pending} aria-label={`Remove ${label}`}
      onClick={async () => {
        if (!confirm(`Remove ${label}? Only possible while nothing has been collected for it.`)) return;
        const fd = new FormData();
        fd.set("assignmentId", assignmentId);
        fd.set("chargeId", chargeId);
        setPending(true);
        const r = await withMinDelay(removeFeeCharge(fd));
        setPending(false);
        if (r?.error) return toast.error(r.error);
        toast.success(`${label} removed`);
        router.refresh();
      }}
    >
      <Trash2 className="h-3.5 w-3.5" />
    </Button>
  );
}

export function EditAssignmentButton({
  assignment,
  structures = [],
}: {
  assignment: {
    id: string; studentName: string; feeStructureId: string; structureTotal: number; discount: number;
    discountReason?: string; discountByName?: string; previousBalance: number; totalPaid: number;
    /** Set when the fees live on the assignment itself rather than a shared structure. */
    customName?: string; customItems?: { head: string; amount: number }[];
  };
  /** Structures this student can be moved to — omit to keep the current one fixed. */
  structures?: { id: string; name: string; className: string; yearName: string; totalAmount: number }[];
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [structureId, setStructureId] = useState(assignment.feeStructureId);
  const [discount, setDiscount] = useState(assignment.discount);
  const [prev, setPrev] = useState(assignment.previousBalance);
  const router = useRouter();

  // Switching structure re-prices the assignment, so the maths below follows the picked one.
  const picked = structures.find((s) => s.id === structureId);
  const structureTotal = picked?.totalAmount ?? assignment.structureTotal;
  const structureChanged = structureId !== assignment.feeStructureId;
  // Custom fees stay editable here as long as no shared structure is picked.
  const isCustom = !assignment.feeStructureId;
  const editingCustom = isCustom && structureId === "";
  const payable = Math.max(0, structureTotal - (Number.isFinite(discount) ? discount : 0));
  const gross = payable + (Number.isFinite(prev) ? prev : 0);

  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)}><Pencil className="h-3.5 w-3.5" />Edit</Button>
      <Modal
        open={open} onClose={() => setOpen(false)}
        title={`Edit fee assignment — ${assignment.studentName}`}
        description="Move the student to a different fee structure, or change the discount and carried-forward balance."
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button form={`edit-assn-${assignment.id}`} type="submit" disabled={pending} loading={pending}>Save changes</Button>
          </>
        }
      >
        <form
          id={`edit-assn-${assignment.id}`}
          onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            setPending(true); setError(null);
            const r = await withMinDelay(updateAssignment(fd));
            setPending(false);
            if (r?.error) return setError(r.error);
            setOpen(false); router.refresh();
          }}
          className="grid grid-cols-1 gap-3 sm:grid-cols-2"
        >
          <input type="hidden" name="assignmentId" value={assignment.id} />
          {structures.length > 0 && (
            <div className="sm:col-span-2">
              <Field
                label="Fee structure *"
                hint={structureChanged ? "Changing this re-prices the assignment — receipts already issued stay untouched." : "The fee structure this student is charged under"}
              >
                <Select name="feeStructureId" value={structureId} onChange={(e) => setStructureId(e.target.value)}>
                  {isCustom && (
                    <option value="">
                      {assignment.customName || "Custom fees"} — this student only ({inr(assignment.structureTotal)})
                    </option>
                  )}
                  {structures.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} — {s.className} / {s.yearName} ({inr(s.totalAmount)})
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
          )}
          {editingCustom && (
            <>
              <div className="sm:col-span-2">
                <Field label="Fee name" hint="Shown on the receipt">
                  <Input name="name" maxLength={120} defaultValue={assignment.customName ?? ""} placeholder="Custom fees" />
                </Field>
              </div>
              <HeadsEditor initial={assignment.customItems} />
            </>
          )}
          <Field label="Discount *" hint={editingCustom ? "Capped at the fee heads total above" : `Structure total ${inr(structureTotal)}`}>
            <Input
              name="discount" type="number" min="0" max={editingCustom ? undefined : structureTotal} step="1" required
              value={Number.isFinite(discount) ? String(discount) : ""}
              onChange={(e) => setDiscount(Number(e.target.value))}
            />
          </Field>
          <Field label="Previous year balance" hint="Carried forward dues">
            <Input
              name="previousBalance" type="number" min="0" step="1"
              value={Number.isFinite(prev) ? String(prev) : ""}
              onChange={(e) => setPrev(Number(e.target.value))}
            />
          </Field>
          <div className="sm:col-span-2">
            <Field label="Discount reason / approved by note" hint={assignment.discountByName ? `Currently recorded by ${assignment.discountByName}` : "Your name is recorded automatically"}>
              <Input name="discountReason" maxLength={160} defaultValue={assignment.discountReason ?? ""} placeholder="Sibling concession" />
            </Field>
          </div>
          <div className="sm:col-span-2 rounded-md border border-[var(--color-border)] bg-[var(--color-surface-2)] p-3 text-sm">
            <div className="flex items-center justify-between"><span className="text-[var(--color-fg-muted)]">Current year payable</span><span className="font-semibold">{inr(payable)}</span></div>
            <div className="mt-1 flex items-center justify-between"><span className="text-[var(--color-fg-muted)]">+ Previous balance</span><span className="font-semibold">{inr(Number.isFinite(prev) ? prev : 0)}</span></div>
            <div className="mt-1 flex items-center justify-between"><span className="text-[var(--color-fg-muted)]">Total due</span><span className="font-semibold">{inr(gross)}</span></div>
            <div className="mt-1 flex items-center justify-between"><span className="text-[var(--color-fg-muted)]">Already collected</span><span className="font-semibold text-emerald-600">{inr(assignment.totalPaid)}</span></div>
          </div>
          {error && <p className="sm:col-span-2 text-xs text-red-600">{error}</p>}
        </form>
      </Modal>
    </>
  );
}

export function AssignFeesButton({
  structures, students, label = "Assign fees",
}: {
  structures: { id: string; name: string; className: string; yearName: string; totalAmount: number }[];
  students: { id: string; name: string; admissionNo: string; className: string }[];
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scope, setScope] = useState<"CLASS" | "ONE">("CLASS");
  const router = useRouter();

  const noStructures = structures.length === 0;
  const close = () => { setOpen(false); setError(null); };

  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        <Users className="h-4 w-4" />{label}
      </Button>
      <Modal
        open={open} onClose={close}
        title="Assign fees to students"
        description="Unpaid dues from earlier academic years are carried forward as the student's previous balance."
        footer={
          <>
            <Button variant="ghost" onClick={close}>Close</Button>
            <Button form="assign-fees" type="submit" disabled={pending || noStructures} loading={pending}>Assign</Button>
          </>
        }
      >
        {noStructures ? (
          <p className="text-sm text-[var(--color-fg-muted)]">
            Create a fee structure first (the “Fee structure” button), then come back here to assign it to students.
          </p>
        ) : (
        <form
          id="assign-fees"
          onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            setPending(true); setError(null);
            const r = await withMinDelay(assignFees(fd));
            setPending(false);
            if (r?.error) return setError(r.error);
            // Done — report the outcome as a toast so the dialog can get out of the way.
            const carried = r?.carried ?? 0;
            toast.success(
              r?.updated
                ? "Existing assignment updated for this student"
                : `${r?.created ?? 0} assignment(s) created`,
              carried > 0 ? { description: `${inr(carried)} carried forward as previous balance` } : undefined,
            );
            close();
            router.refresh();
          }}
          className="grid grid-cols-1 gap-3"
        >
          <Field label="Fee structure *">
            <Select name="feeStructureId" required>
              {structures.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} — {s.className} / {s.yearName} (₹{s.totalAmount.toLocaleString("en-IN")})
                </option>
              ))}
            </Select>
          </Field>

          <Field label="Assign to">
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setScope("CLASS")}
                className={`flex-1 rounded-md border px-3 py-2 text-sm ${scope === "CLASS" ? "border-[var(--color-brand)] bg-[var(--color-brand-soft)] text-[var(--color-brand)] font-medium" : "border-[var(--color-border)] text-[var(--color-fg-muted)]"}`}
              >
                All students in class
              </button>
              <button
                type="button"
                onClick={() => setScope("ONE")}
                className={`flex-1 rounded-md border px-3 py-2 text-sm ${scope === "ONE" ? "border-[var(--color-brand)] bg-[var(--color-brand-soft)] text-[var(--color-brand)] font-medium" : "border-[var(--color-border)] text-[var(--color-fg-muted)]"}`}
              >
                One student
              </button>
            </div>
          </Field>

          {scope === "ONE" && (
            <Field label="Student *" hint="Manual override — ignores class matching. If this student already has the structure, their existing assignment is updated instead (no one else is affected).">
              <Select name="studentId" required>
                {students.length === 0 && <option value="">No students yet</option>}
                {students.map((s) => (
                  <option key={s.id} value={s.id}>{s.name} · {s.admissionNo} · {s.className}</option>
                ))}
              </Select>
            </Field>
          )}

          <Field label="Discount per student" hint="Flat discount deducted from the structure total">
            <Input name="discount" type="number" min="0" step="1" defaultValue={0} />
          </Field>
          <Field label="Discount reason / given by" hint="Your name is recorded automatically as the approver">
            <Input name="discountReason" maxLength={160} placeholder="Staff ward concession" />
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="carryForward" defaultChecked className="h-4 w-4" />
            Carry forward unpaid balance from earlier academic years
          </label>
          {error && <p className="text-xs text-red-600">{error}</p>}
        </form>
        )}
      </Modal>
    </>
  );
}

type HeadRow = { head: string; amount: string };

/** Head + amount rows, serialised into the `items`/`totalAmount` fields the fee actions parse. */
export function HeadsEditor({
  initial, optional = false, onTotalChange, defaultHead = FEE_HEADS[0],
}: {
  initial?: { head: string; amount: number }[];
  /** No warning when left empty (e.g. fees are optional while enrolling). */
  optional?: boolean;
  onTotalChange?: (total: number) => void;
  defaultHead?: string;
}) {
  const [rows, setRows] = useState<HeadRow[]>(
    initial && initial.length
      ? initial.map((i) => ({ head: i.head, amount: String(i.amount) }))
      : [{ head: defaultHead, amount: "" }],
  );

  const total = rows.reduce((s, r) => s + (Number(r.amount) || 0), 0);
  const norm = (h: string) => h.trim().replace(/\s+/g, " ").toLowerCase();
  const used = new Set(rows.map((r) => norm(r.head)));
  // A head may appear once; the server refuses duplicates too.
  const dupe = rows.find((r, i) => r.head.trim() && rows.findIndex((o) => norm(o.head) === norm(r.head)) !== i)?.head;
  const update = (i: number, patch: Partial<HeadRow>) =>
    setRows((rs) => {
      const next = rs.map((r, idx) => (idx === i ? { ...r, ...patch } : r));
      onTotalChange?.(next.reduce((s, r) => s + (Number(r.amount) || 0), 0));
      return next;
    });
  const nextFreeHead = FEE_HEADS.find((h) => !used.has(norm(h)));

  const serialised = rows
    .filter((r) => r.head.trim() && Number(r.amount) > 0)
    .map((r) => `${r.head.replace(/[:,]/g, " ").trim()}:${Number(r.amount)}`)
    .join(", ");

  return (
    <div className="sm:col-span-2 flex flex-col gap-2">
      <p className="text-xs font-medium text-[var(--color-fg-muted)]">Fee heads *</p>
      <div className="flex flex-col gap-2 rounded-md border border-[var(--color-border)] bg-[var(--color-surface-2)] p-3">
        {rows.map((r, i) => (
          <div key={i} className="flex items-center gap-2">
            <Select
              className="flex-1"
              value={FEE_HEADS.includes(r.head as (typeof FEE_HEADS)[number]) ? r.head : "__custom"}
              onChange={(e) => update(i, { head: e.target.value === "__custom" ? "" : e.target.value })}
            >
              {FEE_HEADS.map((h) => (
                <option key={h} value={h} disabled={h !== r.head && used.has(norm(h))}>
                  {h}{h !== r.head && used.has(norm(h)) ? " (added)" : ""}
                </option>
              ))}
              <option value="__custom">Custom head…</option>
            </Select>
            {!FEE_HEADS.includes(r.head as (typeof FEE_HEADS)[number]) && (
              <Input
                className="flex-1"
                placeholder="Head name"
                value={r.head}
                maxLength={60}
                onChange={(e) => update(i, { head: e.target.value })}
              />
            )}
            <Input
              className="w-32"
              type="number" min="0" step="1" placeholder="Amount"
              value={r.amount}
              onChange={(e) => update(i, { amount: e.target.value })}
            />
            <Button
              type="button" variant="ghost" size="sm"
              aria-label="Remove head"
              disabled={rows.length === 1}
              onClick={() => setRows((rs) => {
                const next = rs.filter((_, idx) => idx !== i);
                onTotalChange?.(next.reduce((s, x) => s + (Number(x.amount) || 0), 0));
                return next;
              })}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
        ))}
        <div className="flex items-center justify-between pt-1">
          <Button
            type="button" variant="ghost" size="sm"
            onClick={() => setRows((rs) => [...rs, { head: nextFreeHead ?? "", amount: "" }])}
          >
            <Plus className="h-3.5 w-3.5" />Add fee head
          </Button>
          <span className="text-sm">
            <span className="text-[var(--color-fg-muted)]">Total </span>
            <span className="font-semibold">{inr(total)}</span>
          </span>
        </div>
      </div>
      <input type="hidden" name="items" value={serialised} />
      <input type="hidden" name="totalAmount" value={total} />
      {dupe && <p className="text-xs text-red-600">{dupe} is added twice — keep it once.</p>}
      {!optional && total <= 0 && <p className="text-xs text-amber-600">Add at least one fee head with an amount.</p>}
    </div>
  );
}

type DivisionOption = { id: string; name: string; classId: string; academicYearId: string };
type StructureInput = {
  id: string; name: string; totalAmount: number; classId: string; batchId?: string;
  academicYearId: string; items: { head: string; amount: number }[];
};

function StructureFields({
  classes, years, divisions = [], structure,
}: {
  classes: { id: string; name: string }[];
  years: { id: string; name: string; isActive?: boolean }[];
  divisions?: DivisionOption[];
  structure?: StructureInput;
}) {
  // New structures open on the running year; an existing one keeps its own.
  const defaultYearId = structure?.academicYearId ?? years.find((y) => y.isActive)?.id ?? years[0]?.id ?? "";
  const [classId, setClassId] = useState(structure?.classId ?? classes[0]?.id ?? "");
  const [batchId, setBatchId] = useState(structure?.batchId ?? "");
  const classDivisions = divisions.filter((d) => d.classId === classId);
  return (
    <>
      {structure && <input type="hidden" name="id" value={structure.id} />}
      <div className="sm:col-span-2">
        <Field label="Name *"><Input name="name" required maxLength={120} defaultValue={structure?.name ?? ""} placeholder="Grade X Annual Fees" /></Field>
      </div>
      <Field label="Class *">
        <Select name="classId" required value={classId} onChange={(e) => { setClassId(e.target.value); setBatchId(""); }}>
          {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </Select>
      </Field>
      <Field label="Division / section" hint="Pick one when divisions pay different fees (e.g. 11th A Science, 11th B Arts)">
        <Select name="batchId" value={batchId} onChange={(e) => setBatchId(e.target.value)}>
          <option value="">All divisions</option>
          {classDivisions.map((d) => <option key={d.id} value={d.id}>Div {d.name}</option>)}
        </Select>
      </Field>
      <Field label="Academic year *">
        <Select name="academicYearId" required defaultValue={defaultYearId}>
          {years.map((y) => <option key={y.id} value={y.id}>{y.name}{y.isActive ? " (current)" : ""}</option>)}
        </Select>
      </Field>
      <HeadsEditor initial={structure?.items} />
    </>
  );
}


export function NewStructureButton({
  classes, years, divisions,
}: { classes: { id: string; name: string }[]; years: { id: string; name: string; isActive?: boolean }[]; divisions?: DivisionOption[] }) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();
  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        <Plus className="h-4 w-4" />Fee structure
      </Button>
      <Modal
        open={open} onClose={() => setOpen(false)}
        title="Create fee structure"
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button form="new-fs" type="submit" disabled={pending} loading={pending}>Create</Button>
          </>
        }
      >
        <form
          id="new-fs"
          onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            setPending(true); setError(null);
            const r = await withMinDelay(createStructure(fd));
            setPending(false);
            if (r?.error) return setError(r.error);
            setOpen(false); router.refresh();
          }}
          className="grid grid-cols-1 gap-3 sm:grid-cols-2"
        >
          <StructureFields classes={classes} years={years} divisions={divisions} />
          {error && <p className="sm:col-span-2 text-xs text-red-600">{error}</p>}
        </form>
      </Modal>
    </>
  );
}

export function EditStructureButton({
  structure, classes, years, divisions,
}: {
  structure: StructureInput;
  classes: { id: string; name: string }[];
  years: { id: string; name: string; isActive?: boolean }[];
  divisions?: DivisionOption[];
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)}><Pencil className="h-3.5 w-3.5" />Edit</Button>
      <Modal
        open={open} onClose={() => setOpen(false)}
        title="Edit fee structure"
        description="Existing assignments are re-priced (structure total − each student's discount)."
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button form={`edit-fs-${structure.id}`} type="submit" disabled={pending} loading={pending}>Save changes</Button>
          </>
        }
      >
        <form
          id={`edit-fs-${structure.id}`}
          onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            setPending(true); setError(null);
            const r = await withMinDelay(updateStructure(fd));
            setPending(false);
            if (r?.error) return setError(r.error);
            setOpen(false); router.refresh();
          }}
          className="grid grid-cols-1 gap-3 sm:grid-cols-2"
        >
          <StructureFields classes={classes} years={years} divisions={divisions} structure={structure} />
          {error && <p className="sm:col-span-2 text-xs text-red-600">{error}</p>}
        </form>
      </Modal>
    </>
  );
}

/**
 * Primary way to give a student fees: one amount, plus anything already paid.
 * No fee structure needed.
 */
export function SetStudentFeeButton({
  students, years, label = "Set fee for a student",
}: {
  students: { id: string; name: string; admissionNo: string; className: string }[];
  years: { id: string; name: string; isActive?: boolean }[];
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const router = useRouter();
  const q = query.trim().toLowerCase();
  const matches = students.filter((s) => !q || s.name.toLowerCase().includes(q) || s.admissionNo.toLowerCase().includes(q));
  const defaultYearId = years.find((y) => y.isActive)?.id ?? years[0]?.id ?? "";
  return (
    <>
      <Button onClick={() => setOpen(true)} disabled={!students.length}><Plus className="h-4 w-4" />{label}</Button>
      <Modal
        open={open} onClose={() => setOpen(false)}
        title="Set fee for a student"
        description="Type whatever this student will pay for the year. No fee structure needed."
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button form="set-student-fee" type="submit" disabled={pending} loading={pending}>Save fee</Button>
          </>
        }
      >
        <form
          id="set-student-fee"
          onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            setPending(true); setError(null);
            const r = await withMinDelay(setStudentFee(fd));
            setPending(false);
            if (r?.error && !r.assignmentId) return setError(r.error);
            if (r?.error) toast.error(r.error); else toast.success(r?.paymentId ? "Fee saved and payment recorded" : "Fee saved");
            setOpen(false);
            router.push(r?.paymentId ? `/fees/receipts/${r.paymentId}` : `/fees/collect/${r?.assignmentId}`);
          }}
          className="grid grid-cols-1 gap-3 sm:grid-cols-2"
        >
          <div className="sm:col-span-2">
            <Field label="Student *">
              <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search name or admission no." className="mb-2" />
              <Select name="studentId" required>
                {matches.map((s) => <option key={s.id} value={s.id}>{s.name} — {s.admissionNo} · {s.className}</option>)}
              </Select>
            </Field>
          </div>
          <HeadsEditor defaultHead="Tuition fee" />
          <Field label="Previous year balance (₹)" hint="Old dues from last year, if any — collected first">
            <Input name="previousBalance" type="number" inputMode="numeric" min="0" step="1" defaultValue={0} />
          </Field>
          <Field label="Already paid (₹)" hint="Leave 0 if nothing paid yet"><Input name="paid" type="number" inputMode="numeric" min="0" step="1" defaultValue={0} /></Field>
          <Field label="Paid by">
            <Select name="mode" defaultValue="CASH">
              <option value="CASH">Cash</option>
              <option value="UPI">UPI</option>
              <option value="BANK">Bank transfer</option>
            </Select>
          </Field>
          <Field label="Academic year">
            <Select name="academicYearId" defaultValue={defaultYearId}>
              {years.map((y) => <option key={y.id} value={y.id}>{y.name}{y.isActive ? " (current)" : ""}</option>)}
            </Select>
          </Field>
          {error && <p className="sm:col-span-2 text-sm text-red-600">{error}</p>}
        </form>
      </Modal>
    </>
  );
}

"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Undo2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import { withMinDelay } from "@/lib/utils";
import { reverseOtherReceipt } from "./actions";

export function ReverseOtherButton({ id, receiptNo, amount }: { id: string; receiptNo: string; amount: number }) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)}><Undo2 className="h-3.5 w-3.5" />Reverse</Button>
      <Modal
        open={open} onClose={() => setOpen(false)}
        title={`Reverse receipt ${receiptNo}?`}
        description="The receipt stays on record marked as reversed and the money is debited from the account."
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button form={`rev-oth-${id}`} type="submit" variant="danger" disabled={pending} loading={pending}>Reverse receipt</Button>
          </>
        }
      >
        <form
          id={`rev-oth-${id}`}
          onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            setPending(true); setError(null);
            const r = await withMinDelay(reverseOtherReceipt(fd));
            setPending(false);
            if (r?.error) return setError(r.error);
            toast.success(`Receipt ${receiptNo} reversed`);
            setOpen(false); router.refresh();
          }}
          className="grid gap-3"
        >
          <input type="hidden" name="id" value={id} />
          <p className="text-sm">Amount: <span className="font-semibold">₹{amount.toLocaleString("en-IN")}</span></p>
          <Field label="Reason *"><Input name="reason" required minLength={3} maxLength={160} placeholder="Wrong amount entered" /></Field>
          {error && <p className="text-xs text-red-600">{error}</p>}
        </form>
      </Modal>
    </>
  );
}

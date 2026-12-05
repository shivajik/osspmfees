"use client";
import * as React from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { Modal } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import type { Cell, ExplainKey, Explanation, Tone } from "@/lib/reports/explain";
import { explainAmount } from "./explain-action";

const TONE: Record<Tone, string> = {
  muted: "text-[var(--color-fg-muted)]",
  good: "text-emerald-600",
  warn: "text-amber-600",
  info: "text-sky-600",
};

function CellView({ c }: { c: Cell }) {
  if (typeof c === "string") return <>{c}</>;
  const cls = cn(c.tone && TONE[c.tone], c.bold && "font-semibold");
  return c.href
    ? <Link href={c.href} className={cn(cls, "text-[var(--color-brand)] hover:underline")}>{c.text}</Link>
    : <span className={cls}>{c.text}</span>;
}

/** An amount that, when clicked, pops up the breakdown of where it came from. */
export function Explain({ k, children, className }: { k: ExplainKey; children: React.ReactNode; className?: string }) {
  const [open, setOpen] = React.useState(false);
  const [data, setData] = React.useState<Explanation | null>(null);
  const [error, setError] = React.useState("");
  const [loading, startLoading] = React.useTransition();

  const show = () => {
    setOpen(true);
    if (data) return;
    setError("");
    startLoading(async () => {
      try { setData(await explainAmount(k)); }
      catch { setError("Could not load the breakdown. Please try again."); }
    });
  };

  return (
    <>
      <button
        type="button"
        onClick={show}
        title="Click to see the breakdown"
        className={cn("cursor-pointer text-left underline decoration-dotted underline-offset-4 hover:decoration-solid", className)}
      >
        {children}
      </button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={data?.title ?? "Loading breakdown…"}
        description={data?.description}
        className="max-w-4xl"
      >
        {loading && !data && (
          <div className="flex items-center justify-center gap-2 py-10 text-sm text-[var(--color-fg-muted)]">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading…
          </div>
        )}
        {error && <p className="py-6 text-center text-sm text-red-600">{error}</p>}
        {data && (
          <div className="flex flex-col gap-6">
            {data.summary && (
              <div className="flex flex-wrap gap-2">
                {data.summary.map((s) => (
                  <div key={s.label} className="rounded-md border border-[var(--color-border)] px-3 py-2">
                    <div className="text-[11px] uppercase tracking-wide text-[var(--color-fg-muted)]">{s.label}</div>
                    <div className={cn("text-lg font-semibold", s.tone && TONE[s.tone])}>{s.value}</div>
                  </div>
                ))}
              </div>
            )}
            {data.sections.map((sec, i) => (
              <section key={i}>
                {sec.heading && <h4 className="mb-1 text-sm font-semibold">{sec.heading}</h4>}
                {sec.note && <p className="mb-2 text-xs text-[var(--color-fg-muted)]">{sec.note}</p>}
                {sec.rows.length === 0 ? (
                  <p className="text-sm text-[var(--color-fg-muted)]">Nothing here.</p>
                ) : (
                  <div className="overflow-x-auto rounded-md border border-[var(--color-border)]">
                    <table className="w-full text-sm">
                      <thead className="bg-[var(--color-surface-2)] text-left text-xs uppercase text-[var(--color-fg-muted)]">
                        <tr>{sec.columns.map((c) => <th key={c} className="px-3 py-2 font-medium">{c}</th>)}</tr>
                      </thead>
                      <tbody>
                        {sec.rows.map((r, j) => (
                          <tr key={j} className="border-t border-[var(--color-border)]">
                            {r.map((c, n) => <td key={n} className="px-3 py-1.5 align-top"><CellView c={c} /></td>)}
                          </tr>
                        ))}
                      </tbody>
                      {sec.total && (
                        <tfoot className="border-t-2 border-[var(--color-border-strong)] font-semibold">
                          <tr>{sec.total.map((c, n) => <td key={n} className="px-3 py-2"><CellView c={c} /></td>)}</tr>
                        </tfoot>
                      )}
                    </table>
                  </div>
                )}
              </section>
            ))}
          </div>
        )}
      </Modal>
    </>
  );
}

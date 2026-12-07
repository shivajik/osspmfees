import Link from "next/link";
import { cn } from "@/lib/utils";
import type { Cell, Explanation, Tone } from "@/lib/reports/explain";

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

/** Headline figures and tables behind a report amount. */
export function BreakdownView({ data }: { data: Explanation }) {
  return (
    <div className="flex flex-col gap-6">
      {data.summary && (
        <div className="flex flex-wrap gap-2">
          {data.summary.map((s) => (
            <div key={s.label} className="rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2">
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
            <div className="overflow-x-auto rounded-md border border-[var(--color-border)] bg-[var(--color-surface)]">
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
  );
}

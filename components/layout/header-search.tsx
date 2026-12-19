"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Search } from "lucide-react";

type Hit = { kind: string; title: string; sub: string; href: string };

/** Header search: students, receipts, other-fee receipts and transactions. */
export function HeaderSearch() {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const term = q.trim();
    if (!term) { setHits([]); setLoading(false); return; }
    setLoading(true);
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      fetch(`/api/search?q=${encodeURIComponent(term)}`, { signal: ctrl.signal })
        .then((r) => (r.ok ? r.json() : { hits: [] }))
        .then((d) => { setHits(d.hits ?? []); setActive(0); setLoading(false); })
        .catch(() => {});
    }, 250);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [q]);

  useEffect(() => {
    const close = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const go = (h: Hit) => { setOpen(false); setQ(""); router.push(h.href); };

  return (
    <div ref={box} className="relative w-full max-w-md">
      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--color-fg-subtle)]" />
      <input
        value={q}
        onChange={(e) => { setQ(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, hits.length - 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
          else if (e.key === "Enter" && hits[active]) { e.preventDefault(); go(hits[active]); }
          else if (e.key === "Escape") setOpen(false);
        }}
        placeholder="Search students, receipts, transactions..."
        className="input-base w-full pl-8 text-sm"
      />
      {loading && <Loader2 className="absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-[var(--color-fg-subtle)]" />}
      {open && q.trim() && !loading && (
        <div className="absolute left-0 right-0 top-full z-50 mt-1 max-h-[70vh] overflow-y-auto rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] shadow-lg">
          {hits.length === 0 ? (
            <p className="px-3 py-4 text-center text-sm text-[var(--color-fg-muted)]">Nothing found</p>
          ) : hits.map((h, i) => (
            <button
              key={`${h.kind}-${h.href}-${i}`}
              onMouseEnter={() => setActive(i)}
              onClick={() => go(h)}
              className={`flex w-full flex-col items-start gap-0.5 px-3 py-2 text-left ${i === active ? "bg-[var(--color-surface-2)]" : ""}`}
            >
              <span className="flex w-full items-center gap-2 text-sm">
                <span className="shrink-0 rounded bg-[var(--color-surface-2)] px-1.5 text-[10px] uppercase tracking-wide text-[var(--color-fg-muted)]">{h.kind}</span>
                <span className="truncate font-medium">{h.title}</span>
              </span>
              {h.sub && <span className="w-full truncate text-xs text-[var(--color-fg-muted)]">{h.sub}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

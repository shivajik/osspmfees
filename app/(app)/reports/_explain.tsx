import Link from "next/link";
import { cn } from "@/lib/utils";
import type { ExplainKey } from "@/lib/reports/explain";

/** An amount that opens the breakdown of where it came from on its own screen. */
export function Explain({ k, children, className }: { k: ExplainKey; children: React.ReactNode; className?: string }) {
  return (
    <Link
      href={`/reports/breakdown?k=${encodeURIComponent(JSON.stringify(k))}`}
      title="Click to see the breakdown"
      className={cn("cursor-pointer text-left underline decoration-dotted underline-offset-4 hover:decoration-solid", className)}
    >
      {children}
    </Link>
  );
}

"use client";
import { useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";

/** Back to whichever report (with its filters) the amount was clicked on. */
export function BackToReport() {
  const router = useRouter();
  return (
    <button
      type="button"
      onClick={() => (window.history.length > 1 ? router.back() : router.push("/reports"))}
      className="mb-3 inline-flex items-center gap-1.5 text-xs text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]"
    >
      <ArrowLeft className="h-3.5 w-3.5" />Back to report
    </button>
  );
}

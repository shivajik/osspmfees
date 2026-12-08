"use client";
import dynamic from "next/dynamic";

/**
 * recharts is a large library; load it after the dashboard has shown its
 * numbers instead of holding the whole page for it.
 */
export const CollectionChart = dynamic(
  () => import("./collection-chart").then((m) => m.CollectionChart),
  { ssr: false, loading: () => <div className="mt-2 h-48 w-full animate-pulse rounded-md bg-[var(--color-surface-2)]" /> },
);

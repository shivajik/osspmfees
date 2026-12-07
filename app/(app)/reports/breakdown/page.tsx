import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/session";
import { PERMISSIONS, hasPermission, permissionsForRole } from "@/lib/auth/rbac";
import { store } from "@/lib/db/store";
import { explain, type ExplainKey } from "@/lib/reports/explain";
import { PageHeader } from "@/components/page-header";
import { BreakdownView } from "../_breakdown-view";
import { BackToReport } from "./_back";

/** Full-screen breakdown of a clicked report amount (?k = the ExplainKey as JSON). */
export default async function BreakdownPage({
  searchParams,
}: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireUser();
  if (!hasPermission(permissionsForRole(user.role), PERMISSIONS.REPORT_VIEW)) redirect("/dashboard");

  const raw = (await searchParams).k;
  let key: ExplainKey | null = null;
  try {
    const parsed = JSON.parse(Array.isArray(raw) ? raw[0] : raw ?? "");
    if (parsed && typeof parsed === "object" && typeof parsed.kind === "string") key = parsed as ExplainKey;
  } catch { /* falls through to the message below */ }

  if (!key) {
    return (
      <>
        <BackToReport />
        <PageHeader title="Breakdown" description="This link is incomplete — open the report and click an amount again." />
      </>
    );
  }

  // Institute users are pinned to their own institute whatever the key says.
  const asked = "instituteId" in key ? key.instituteId : undefined;
  const scope = user.instituteId ?? (asked && store.institutes.has(asked) ? asked : null);
  const k = ("instituteId" in key ? { ...key, instituteId: scope ?? undefined } : key) as ExplainKey;
  const data = explain(k, scope);

  return (
    <>
      <BackToReport />
      <PageHeader title={data.title} description={data.description} />
      <BreakdownView data={data} />
    </>
  );
}

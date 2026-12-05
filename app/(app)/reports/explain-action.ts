"use server";
import { requireUser } from "@/lib/auth/session";
import { PERMISSIONS, hasPermission, permissionsForRole } from "@/lib/auth/rbac";
import { store } from "@/lib/db/store";
import { explain, type ExplainKey, type Explanation } from "@/lib/reports/explain";

/** Breakdown behind a clicked report amount, limited to what the user may see. */
export async function explainAmount(key: ExplainKey): Promise<Explanation> {
  const user = await requireUser();
  if (!hasPermission(permissionsForRole(user.role), PERMISSIONS.REPORT_VIEW)) {
    return { title: "Not allowed", sections: [] };
  }
  // Institute users are pinned to their own institute whatever the key says.
  const asked = "instituteId" in key ? key.instituteId : undefined;
  const scope = user.instituteId ?? (asked && store.institutes.has(asked) ? asked : null);
  const k = "instituteId" in key ? { ...key, instituteId: scope ?? undefined } : key;
  return explain(k as ExplainKey, scope);
}

import { assignmentYearId, store, type FeeAssignment, type FeePayment } from "@/lib/db/store";

export interface DiscountRow {
  id: string;
  studentId: string;
  instituteId: string;
  name: string;
  adm: string;
  cls: string;
  /** Academic years the discounts were given in, oldest first. */
  years: string[];
  /** Assignments with a discount — a single one gets its own breakdown popup. */
  assignmentIds: string[];
  structure: number;
  counter: number;
  total: number;
  approvers: { name: string; role: string }[];
  reasons: string[];
}

/**
 * Every concession, one row per student: flat discounts on the student's fee
 * assignments plus counter discounts on their receipts, summed across all of
 * the student's fees (several years / extra fees) so nobody is listed twice.
 */
export function discountRows(assignments: FeeAssignment[], payments: FeePayment[]): DiscountRow[] {
  const counterByAssignment = new Map<string, FeePayment[]>();
  for (const p of payments) {
    if (!p.discount) continue;
    const list = counterByAssignment.get(p.assignmentId) ?? [];
    list.push(p);
    counterByAssignment.set(p.assignmentId, list);
  }

  const byStudent = new Map<string, DiscountRow & { approverMap: Map<string, string>; reasonSet: Set<string> }>();
  for (const a of assignments) {
    const counterPayments = counterByAssignment.get(a.id) ?? [];
    const counter = counterPayments.reduce((sum, p) => sum + (p.discount ?? 0), 0);
    if (a.discount + counter <= 0) continue;

    const s = store.students.get(a.studentId);
    const key = `${a.studentId}|${a.instituteId}`;
    const row = byStudent.get(key) ?? {
      id: key, studentId: a.studentId, instituteId: a.instituteId,
      name: s?.name ?? "—", adm: s?.admissionNo ?? "",
      cls: s ? store.classes.get(s.classId)?.name ?? "" : "",
      years: [], assignmentIds: [], structure: 0, counter: 0, total: 0, approvers: [], reasons: [],
      approverMap: new Map<string, string>(), reasonSet: new Set<string>(),
    };
    byStudent.set(key, row);

    const year = store.academicYears.get(assignmentYearId(a))?.name;
    if (year && !row.years.includes(year)) row.years.push(year);
    row.assignmentIds.push(a.id);
    row.structure += a.discount;
    row.counter += counter;
    row.total += a.discount + counter;

    const addApprover = (name?: string, id?: string) => {
      if (!name || row.approverMap.has(name)) return;
      row.approverMap.set(name, (id ? store.users.get(id)?.role : "") ?? "");
    };
    if (a.discount > 0) {
      addApprover(a.discountByName, a.discountBy);
      if (a.discountReason) row.reasonSet.add(a.discountReason);
    }
    for (const p of counterPayments) {
      addApprover(p.discountByName, p.discountBy);
      if (p.discountReason) row.reasonSet.add(p.discountReason);
    }
  }

  return Array.from(byStudent.values())
    .map(({ approverMap, reasonSet, ...r }) => ({
      ...r,
      years: r.years.sort(),
      approvers: Array.from(approverMap, ([name, role]) => ({ name, role })),
      reasons: Array.from(reasonSet),
    }))
    .sort((a, b) => b.total - a.total);
}

import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import path from "node:path";

mock.module("next/server", { namedExports: { after: () => {} } });
mock.module(pathToFileURL(path.resolve("lib/db/relational.ts")).href, { namedExports: { mirrorToTables: async () => [] } });

// scripts/sql/split-state.sql has been run: saves go through ledgerly_save().
const { installFakeSupabase, otherInstanceSaved } = await import("./fake-supabase");
const db = installFakeSupabase(true);

const { store, exportStoreState } = await import("@/lib/db/store");
const { loadStore, saveStore, findFresh, SaveConflictError } = await import("@/lib/db/persistence");

const snapshot = () => JSON.parse(JSON.stringify(exportStoreState()));
const strip = (s: Record<string, unknown>): Record<string, unknown> => { const { rev: _r, ...rest } = s; void _r; return rest; };

test("an existing single-row database moves to parts with nothing lost", async () => {
  // Existing data in the old format, as production has it today.
  await loadStore({ force: true }); // seeds via the empty-table path
  const original = strip(snapshot());
  otherInstanceSaved(db, { ...original, rev: "legacy" });
  db.parts.clear();

  await loadStore({ force: true });
  assert.deepEqual(strip(snapshot()), original, "loaded from the single row");

  await saveStore(); // first save writes every part
  assert.equal(db.row!.state.format, 2);
  assert.equal(db.lastSavedParts, Object.keys(db.row!.state.parts as object).length);

  // A brand-new instance reading parts gets exactly the same data.
  store.students.clear();
  await loadStore({ force: true });
  assert.deepEqual(strip(snapshot()), original);
});

test("a receipt saves only the parts it touched", async () => {
  await loadStore({ force: true });
  store.receiptCounter += 1;
  const [first] = store.feePayments.values();
  store.feePayments.set("pay_test_1", { ...(first ?? {}), id: "pay_test_1", assignmentId: "x", receiptNo: "R-T1" } as never);
  await saveStore();
  assert.ok(db.lastSavedParts > 0 && db.lastSavedParts <= 3, `saved ${db.lastSavedParts} parts`);
});

test("another instance's save downloads only the changed parts", async () => {
  await loadStore({ force: true });
  const before = db.partRowsFetched;
  // Another instance adds a student: changes one students bucket + the header.
  const header = structuredClone(db.row!.state) as Record<string, unknown> & { parts: Record<string, string> };
  const id = Object.keys(header.parts).find((k) => k.startsWith("students#"))!;
  const part = db.parts.get(id)!;
  const data = [...(part.data as unknown[]), ["stu_remote", { id: "stu_remote", name: "Remote" }, 999999]];
  db.parts.set(id, { data, hash: "h-remote" });
  header.parts[id] = "h-remote";
  header.rev = "remote-1";
  otherInstanceSaved(db, header);

  await new Promise((r) => setTimeout(r, 5100));
  await loadStore();
  assert.equal(db.partRowsFetched - before, 1, "one part fetched");
  assert.equal(store.students.get("stu_remote")?.name, "Remote");
});

test("a stale save is refused and memory goes back to what is stored", async () => {
  await loadStore({ force: true });
  otherInstanceSaved(db, { ...db.row!.state, rev: "someone-else", receiptCounter: 9000 });
  store.receiptCounter = 1;
  await assert.rejects(saveStore(), SaveConflictError);
  assert.equal(store.receiptCounter, 9000);
  store.receiptCounter = 9001;
  await saveStore();
  assert.equal(db.row!.state.receiptCounter, 9001);
});

test("a record saved by another instance opens instead of 404", async () => {
  await loadStore({ force: true });
  const header = structuredClone(db.row!.state) as Record<string, unknown> & { parts: Record<string, string> };
  const id = Object.keys(header.parts).find((k) => k.startsWith("students#"))!;
  const part = db.parts.get(id)!;
  db.parts.set(id, { data: [...(part.data as unknown[]), ["stu_new", { id: "stu_new", name: "New" }, 1e9]], hash: "h-new" });
  header.parts[id] = "h-new";
  header.rev = "remote-2";
  otherInstanceSaved(db, header);

  assert.equal(store.students.get("stu_new"), undefined, "not in memory yet");
  const s = await findFresh(() => store.students.get("stu_new"));
  assert.equal(s?.name, "New");
});

test("flattened by hand (old format again): app reads it and moves back to parts", async () => {
  await loadStore({ force: true });
  const flat: Record<string, unknown> = { ...strip(snapshot()), rev: "flat-1" };
  otherInstanceSaved(db, flat);
  await loadStore({ force: true });
  assert.equal(store.receiptCounter, flat.receiptCounter);
  await saveStore();
  assert.equal(db.row!.state.format, 2);
  assert.equal(db.lastSavedParts, Object.keys(db.row!.state.parts as object).length, "all parts rewritten");
});

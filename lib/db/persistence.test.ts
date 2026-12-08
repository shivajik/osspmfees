import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import path from "node:path";

// persistence.ts pulls in Next-only modules; stub them for node --test.
mock.module("next/server", { namedExports: { after: () => {} } });
mock.module(pathToFileURL(path.resolve("lib/db/relational.ts")).href, { namedExports: { mirrorToTables: async () => [] } });

// scripts/sql/split-state.sql not run: the old single-row save path.
const { installFakeSupabase, otherInstanceSaved } = await import("./fake-supabase");
const db = installFakeSupabase(false);

const { store } = await import("@/lib/db/store");
const { loadStore, saveStore, SaveConflictError } = await import("@/lib/db/persistence");

test("a stale instance cannot overwrite another instance's save", async () => {
  await loadStore({ force: true }); // empty table → seeded by this instance
  assert.ok(db.row, "table seeded");
  await loadStore({ force: true });

  // Another instance saves a new receipt counter after we loaded.
  otherInstanceSaved(db, { ...db.row!.state, receiptCounter: 5000, rev: "other-instance" });

  // We change something on our stale copy and try to save.
  store.receiptCounter = 1234;
  await assert.rejects(saveStore(), SaveConflictError);

  // Their save survived, and our memory now matches what is really stored.
  assert.equal(db.row!.state.receiptCounter, 5000);
  assert.equal(store.receiptCounter, 5000);

  // A retry on the fresh copy goes through.
  store.receiptCounter = 5001;
  await saveStore();
  assert.equal(db.row!.state.receiptCounter, 5001);
});

test("unchanged data is not downloaded again", async () => {
  await loadStore({ force: true });
  const before = db.fullLoads;
  await new Promise((r) => setTimeout(r, 5100)); // past the in-process TTL
  await loadStore();
  assert.equal(db.fullLoads, before, "only the revision was checked");

  otherInstanceSaved(db, { ...db.row!.state, rev: "changed-elsewhere" });
  await new Promise((r) => setTimeout(r, 5100));
  await loadStore();
  assert.equal(db.fullLoads, before + 1, "a changed revision triggers a full load");
});

test("saves from the same instance queue up instead of conflicting", async () => {
  await loadStore({ force: true });
  store.receiptCounter = 7000;
  const a = saveStore();
  store.receiptCounter = 7001;
  const b = saveStore();
  await Promise.all([a, b]);
  assert.equal(db.row!.state.receiptCounter, 7001);
});

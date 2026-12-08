import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import path from "node:path";

// persistence.ts pulls in Next-only modules; stub them for node --test.
mock.module("next/server", { namedExports: { after: () => {} } });
mock.module(pathToFileURL(path.resolve("lib/db/relational.ts")).href, { namedExports: { mirrorToTables: async () => [] } });

process.env.SUPABASE_URL = "https://db.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-key";

/** A one-row fake of the ledgerly_app_state table, honouring the filters persistence uses. */
const db: { row: { id: string; state: Record<string, unknown> } | null; fullLoads: number } = { row: null, fullLoads: 0 };
globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
  const url = new URL(String(input));
  const method = init?.method ?? "GET";
  const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200 });
  if (method === "GET") {
    if (!db.row) return json([]);
    if (url.searchParams.get("select") === "rev:state->>rev") return json([{ rev: db.row.state.rev ?? null }]);
    db.fullLoads++;
    return json([{ state: structuredClone(db.row.state) }]);
  }
  const body = JSON.parse(String(init?.body));
  if (method === "POST") {
    db.row = { id: body.id, state: body.state };
    return new Response(null, { status: 201 });
  }
  // PATCH with compare-and-swap on state->>rev
  const want = url.searchParams.get("state->>rev");
  const current = (db.row?.state.rev as string | undefined) ?? null;
  const matches = want === "is.null" ? current === null : want === `eq.${current}`;
  if (!db.row || !matches) return json([]);
  db.row.state = body.state;
  return json([{ id: db.row.id }]);
}) as typeof fetch;

const { store } = await import("@/lib/db/store");
const { loadStore, saveStore, SaveConflictError } = await import("@/lib/db/persistence");

test("a stale instance cannot overwrite another instance's save", async () => {
  await loadStore({ force: true }); // empty table → seeded by this instance
  assert.ok(db.row, "table seeded");
  await loadStore({ force: true });

  // Another instance saves a new receipt counter after we loaded.
  db.row!.state = { ...db.row!.state, receiptCounter: 5000, rev: "other-instance" };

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
  await new Promise((r) => setTimeout(r, 2100)); // past the short in-process TTL
  await loadStore();
  assert.equal(db.fullLoads, before, "only the revision was checked");

  db.row!.state = { ...db.row!.state, rev: "changed-elsewhere" };
  await new Promise((r) => setTimeout(r, 2100));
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

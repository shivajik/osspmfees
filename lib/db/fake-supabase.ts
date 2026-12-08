/**
 * Test-only stand-in for the two Supabase tables persistence.ts talks to
 * (ledgerly_app_state, ledgerly_app_parts) and the ledgerly_save() function,
 * answering the same REST calls with the same semantics. Not used by the app.
 */
export interface FakeDb {
  row: { id: string; state: Record<string, unknown> } | null;
  /** The tiny 'rev' marker row other instances poll; null = not created yet. */
  marker: string | null;
  parts: Map<string, { data: unknown; hash: string }>;
  /** false = scripts/sql/split-state.sql not run yet (RPC answers 404). */
  rpc: boolean;
  fullLoads: number;
  partRowsFetched: number;
  lastSavedParts: number;
}

export function installFakeSupabase(rpc: boolean): FakeDb {
  process.env.SUPABASE_URL = "https://db.test";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-key";
  const db: FakeDb = { row: null, marker: null, parts: new Map(), rpc, fullLoads: 0, partRowsFetched: 0, lastSavedParts: 0 };
  const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200 });

  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const table = url.pathname.replace("/rest/v1/", "");

    if (table === "rpc/ledgerly_save") {
      if (!db.rpc) return new Response(JSON.stringify({ code: "PGRST202", message: "Could not find the function" }), { status: 404 });
      const body = JSON.parse(String(init?.body));
      const current = (db.row?.state.rev as string | undefined) ?? null;
      if (db.row && current !== body.expected_rev) return json(false);
      for (const [id, p] of Object.entries(body.parts as Record<string, { data: unknown; hash: string }>)) {
        db.parts.set(id, structuredClone(p));
      }
      db.lastSavedParts = Object.keys(body.parts).length;
      db.row = { id: "main", state: body.header };
      return json(true);
    }

    if (table === "ledgerly_app_parts") {
      const ids = decodeURIComponent(url.searchParams.get("id") ?? "")
        .replace(/^in\.\(|\)$/g, "").split(",").map((s) => s.replace(/^"|"$/g, ""));
      const rows = ids.filter((id) => db.parts.has(id)).map((id) => ({ id, ...structuredClone(db.parts.get(id)!) }));
      db.partRowsFetched += rows.length;
      return json(rows);
    }

    // ledgerly_app_state
    const rowId = (url.searchParams.get("id") ?? "").replace(/^eq\./, "");
    if (method === "GET" && rowId === "rev") return json(db.marker === null ? [] : [{ state: { rev: db.marker } }]);
    if (method === "GET") {
      if (!db.row) return json([]);
      db.fullLoads++;
      return json([{ state: structuredClone(db.row.state) }]);
    }
    const body = JSON.parse(String(init?.body));
    if (method === "POST" && body.id === "rev") {
      db.marker = body.state.rev;
      return new Response(null, { status: 201 });
    }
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

  return db;
}

/** What another server instance's save looks like from here: new data plus a new marker. */
export function otherInstanceSaved(db: FakeDb, state: Record<string, unknown>) {
  db.row = { id: "main", state };
  db.marker = String(state.rev ?? `other-${Date.now()}`);
}

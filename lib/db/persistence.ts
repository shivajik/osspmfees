import "server-only";
import { after } from "next/server";
import { exportStoreState, importStoreState, store } from "@/lib/db/store";
import { REFRESH_TTL_SECONDS } from "@/lib/auth/jwt";
import { mirrorToTables } from "@/lib/db/relational";
import { assembleState, splitState, STATE_FORMAT } from "@/lib/db/parts";
import { isProd } from "@/lib/env";

const STATE_ID = "main";

function isJwt(value: string): boolean {
  return value.split(".").length === 3;
}

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const [, payload] = token.split(".");
  if (!payload) return null;

  try {
    const normalized = payload.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized.padEnd(normalized.length + ((4 - (normalized.length % 4)) % 4), "=");
    const decoded = Buffer.from(padded, "base64").toString("utf8");
    return JSON.parse(decoded) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function config() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    if (isProd) {
      throw new Error(
        "Persistence is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY environment variables on your hosting provider (e.g. Vercel → Project → Settings → Environment Variables), then redeploy. Without them, writes cannot persist across serverless invocations.",
      );
    }
    return null;
  }

  if (isJwt(key)) {
    const payload = decodeJwtPayload(key);
    if (payload?.role !== "service_role") {
      throw new Error(
        "Persistence is configured with the wrong Supabase key. Set SUPABASE_SERVICE_ROLE_KEY to the service_role secret key from Supabase Project Settings → API, then redeploy.",
      );
    }
  }

  return { url: url.replace(/\/$/, ""), key };
}

function headers(key: string, extra?: HeadersInit): Headers {
  const headers = new Headers(extra);
  headers.set("apikey", key);
  if (isJwt(key)) {
    headers.set("Authorization", `Bearer ${key}`);
  }
  headers.set("Content-Type", "application/json");
  return headers;
}

/**
 * The snapshot is large, so it is only downloaded when it actually changed.
 * Every save stamps it with a new revision (`rev`, inside the JSON). Before
 * re-using the in-process copy we ask the database for just that revision —
 * a few bytes — and fetch the full state only when another instance saved
 * since. The short TTL skips even that check for back-to-back calls within
 * one page render.
 */
const LOAD_TTL_MS = 5_000;
let loadedAt = 0;
let loadedRev: string | null = null;
/**
 * The change marker other instances poll. It lives in its own tiny row
 * (id = 'rev'): reading `state->>rev` from the big 'main' row made Postgres
 * unpack the whole multi-MB value on every check, which overloaded the
 * database (statement timeouts, code 57014). `undefined` = not read yet.
 */
const MARKER_ID = "rev";
let seenMarker: string | null | undefined = undefined;
/**
 * Hand-run SQL (sql/*.sql) edits the snapshot without changing `rev`, so a
 * full reload still happens at least this often — such edits show up within a
 * minute, as before, instead of never.
 */
const FULL_RELOAD_MS = 60_000;
let fullAt = 0;
let loading: Promise<void> | null = null;

/**
 * Every database call gets a time limit. Without one, a call that never
 * answers held its request — and every save queued behind it on the same
 * server instance — until Vercel killed the function about a minute later.
 * Now it fails after 15 s and the form shows "please try again".
 */
const DB_TIMEOUT_MS = 15_000;
async function supabaseFetch(url: string, init: RequestInit): Promise<Response> {
  const t0 = performance.now();
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(DB_TIMEOUT_MS) });
  } catch (error) {
    const path = url.replace(/^https?:\/\/[^/]+/, "").split("?")[0];
    console.error(`[persistence] ${init.method ?? "GET"} ${path} failed after ${Math.round(performance.now() - t0)}ms: ${(error as Error).name} ${(error as Error).message}`);
    throw error;
  }
}

/** One log line per load / save, so Vercel Logs show where the time goes. */
const perf = (what: string, t0: number, extra = "") =>
  console.log(`[perf] ${what} ${Math.round(performance.now() - t0)}ms${extra ? ` ${extra}` : ""}`);

const newRev = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/** The marker row's value; null when it does not exist yet, undefined on any error. */
async function remoteMarker(cfg: { url: string; key: string }): Promise<string | null | undefined> {
  const response = await supabaseFetch(
    `${cfg.url}/rest/v1/ledgerly_app_state?id=eq.${MARKER_ID}&select=state`,
    { headers: headers(cfg.key), cache: "no-store" },
  ).catch(() => null);
  // Any problem → undefined, which forces a full load (the old, safe path).
  if (!response?.ok) return undefined;
  const rows = (await response.json().catch(() => null)) as Array<{ state?: { rev?: unknown } }> | null;
  if (!rows) return undefined;
  const rev = rows[0]?.state?.rev;
  return typeof rev === "string" ? rev : null;
}

/** Tells other instances that a save happened. Best effort: they also reload every minute. */
async function writeMarker(cfg: { url: string; key: string }, rev: string): Promise<void> {
  try {
    const response = await supabaseFetch(`${cfg.url}/rest/v1/ledgerly_app_state`, {
      method: "POST",
      headers: headers(cfg.key, { Prefer: "resolution=merge-duplicates,return=minimal" }),
      body: JSON.stringify({ id: MARKER_ID, state: { rev } }),
      cache: "no-store",
    });
    if (!response.ok) console.error("[persistence] marker write failed:", response.status, (await response.text()).slice(0, 200));
    else seenMarker = rev;
  } catch {
    // logged by supabaseFetch
  }
}

/**
 * Split storage (see lib/db/parts.ts). Once scripts/sql/split-state.sql has
 * been run, 'main' holds only a header and the data lives in
 * ledgerly_app_parts. These remember what the database holds, so a load
 * fetches only parts that changed and a save uploads only parts that changed.
 */
const partHashes = new Map<string, string>();
/** Each part as JSON text (see Part.json) — a private copy of what the database holds. */
const partData = new Map<string, string>();
/** Whether the ledgerly_save() database function exists ("unknown" until tried). */
let splitSupported: "unknown" | "yes" | "no" = "unknown";

function forgetParts() {
  partHashes.clear();
  partData.clear();
}

/** Downloads the parts a header lists that this instance does not already hold. */
async function fetchParts(cfg: { url: string; key: string }, index: Record<string, string>): Promise<boolean> {
  const need = Object.entries(index).filter(([id, hash]) => partHashes.get(id) !== hash || !partData.has(id)).map(([id]) => id);
  for (let i = 0; i < need.length; i += 60) {
    const ids = need.slice(i, i + 60).map((id) => `"${id.replace(/"/g, '""')}"`).join(",");
    const response = await supabaseFetch(
      `${cfg.url}/rest/v1/ledgerly_app_parts?id=in.(${encodeURIComponent(ids)})&select=id,data,hash`,
      { headers: headers(cfg.key), cache: "no-store" },
    );
    if (!response.ok) throw new Error(`Unable to load application data (${response.status})`);
    const rows = (await response.json()) as Array<{ id: string; data: unknown[]; hash: string }>;
    for (const r of rows) {
      // A part newer than the header we read means a save landed in between.
      if (r.hash !== index[r.id]) return false;
      partData.set(r.id, JSON.stringify(r.data));
      partHashes.set(r.id, r.hash);
    }
  }
  for (const id of Array.from(partData.keys())) {
    if (!(id in index)) { partData.delete(id); partHashes.delete(id); }
  }
  return Object.entries(index).every(([id, hash]) => partHashes.get(id) === hash);
}

async function fetchStore(cfg: { url: string; key: string }): Promise<void> {
  const t0 = performance.now();
  const marker = await remoteMarker(cfg);
  if (seenMarker !== undefined && marker !== undefined && Date.now() - fullAt < FULL_RELOAD_MS) {
    perf("load:rev-check", t0, marker === seenMarker ? "unchanged" : "changed");
    if (marker === seenMarker) return; // nothing changed — keep the in-process copy
  }
  const tFull = performance.now();

  // A save can land between reading the header and its parts; then read again.
  for (let attempt = 0; attempt < 3; attempt++) {
    const response = await supabaseFetch(
      `${cfg.url}/rest/v1/ledgerly_app_state?id=eq.${STATE_ID}&select=state`,
      { headers: headers(cfg.key), cache: "no-store" },
    );
    if (!response.ok) throw new Error(`Unable to load application data (${response.status})`);

    const rows = (await response.json()) as Array<{ state?: Record<string, unknown> }>;
    const state = rows[0]?.state;
    if (!state) break;

    let full: Record<string, unknown>;
    if (state.format === STATE_FORMAT && state.parts && typeof state.parts === "object") {
      if (!(await fetchParts(cfg, state.parts as Record<string, string>))) continue;
      full = assembleState(state, partData);
      splitSupported = "yes";
    } else {
      // Old single-row format (or flattened by hand): everything is in 'main'.
      full = state;
      forgetParts();
    }
    importStoreState(full);
    perf("load:full", tFull, state.format === STATE_FORMAT ? "(parts)" : "(single row)");
    fullAt = Date.now();
    loadedRev = typeof state.rev === "string" ? state.rev : null;
    // Read before 'main', so a save landing in between still looks "changed" next time.
    seenMarker = marker;
    return;
  }
  if (loadedAt > 0 || partHashes.size > 0) throw new Error("Unable to load application data (changed while reading)");

  // Empty table: seed it. Called directly (not through the save queue) because
  // this can run inside a save's own conflict reload.
  loadedAt = 0;
  await saveNow();
}

export async function loadStore(options?: { force?: boolean }): Promise<void> {
  const cfg = config();
  if (!cfg) return;

  if (!options?.force && Date.now() - loadedAt < LOAD_TTL_MS) return;
  if (loading) return loading;

  if (options?.force) { loadedRev = null; seenMarker = undefined; }
  loading = fetchStore(cfg)
    .then(() => {
      loadedAt = Date.now();
    })
    .finally(() => {
      loading = null;
    });
  return loading;
}

/**
 * Looks a record up, and if this instance does not have it, reloads from the
 * database once and looks again. A record saved a moment ago by another server
 * instance then opens instead of showing "404 not found".
 */
export async function findFresh<T>(get: () => T | undefined): Promise<T | undefined> {
  const found = get();
  if (found !== undefined || !config()) return found;
  await loadStore({ force: true });
  return get();
}

/**
 * The relational mirror (copying everything into Student, FeePayment, … tables)
 * is only a reporting copy — the app never reads it. Running it after every
 * save, with every fresh server instance re-sending every row, used up the
 * database's disk-IO budget and kept requests alive until Vercel's 300 s
 * limit. It now runs only when MIRROR_TABLES=1 is set; a super admin can
 * still run a full sync by hand at /api/admin/sync.
 */
function scheduleMirror() {
  if (process.env.MIRROR_TABLES === "1") after(() => mirrorToTables());
}

/** Thrown when another instance saved first; nothing of this request was written. */
export class SaveConflictError extends Error {
  constructor() {
    super("Someone else saved at the same moment. Nothing was saved — please try again.");
    this.name = "SaveConflictError";
  }
}

/** Expired logins and reset links are dead weight in every upload of the snapshot. */
function pruneExpired() {
  const now = Date.now();
  for (const [jti, t] of store.refreshTokens) {
    if (now - t.createdAt > REFRESH_TTL_SECONDS * 1000) store.refreshTokens.delete(jti);
  }
  for (const [token, r] of store.passwordResets) {
    if (r.expiresAt < now) store.passwordResets.delete(token);
  }
}

/** Saves run one at a time per instance, each checked against the latest revision. */
let saveChain: Promise<unknown> = Promise.resolve();

export function saveStore(options?: { mirror?: boolean }): Promise<void> {
  const run = saveChain.then(() => saveNow(options));
  saveChain = run.catch(() => undefined);
  return run;
}

async function saveNow(options?: { mirror?: boolean }): Promise<void> {
  const cfg = config();
  if (!cfg) return;

  const t0 = performance.now();
  pruneExpired();
  const rev = newRev();
  const state = { ...exportStoreState(), rev };
  const tSend = performance.now();

  if (loadedAt > 0 && splitSupported !== "no") {
    const done = await saveParts(cfg, state, rev);
    if (done) {
      loadedAt = Date.now();
      loadedRev = rev;
      perf("save", t0, `(build ${Math.round(tSend - t0)}ms, upload ${Math.round(performance.now() - tSend)}ms, ${done.changed}/${done.total} parts)`);
      await writeMarker(cfg, rev);
      if (options?.mirror !== false) scheduleMirror();
      return;
    }
  }

  let response: Response;
  if (loadedAt > 0) {
    // Compare-and-swap: only overwrite the revision this instance loaded. If
    // another instance saved in between, this matches no row and nothing is
    // written — instead of silently erasing that other save.
    const expected = loadedRev === null ? "is.null" : `eq.${encodeURIComponent(loadedRev)}`;
    response = await supabaseFetch(
      `${cfg.url}/rest/v1/ledgerly_app_state?id=eq.${STATE_ID}&state->>rev=${expected}&select=id`,
      {
        method: "PATCH",
        headers: headers(cfg.key, { Prefer: "return=representation" }),
        body: JSON.stringify({ state }),
        cache: "no-store",
      },
    );
    if (response.status === 400) {
      // The database refused the revision filter itself (not a conflict). Never
      // let that block every save: fall back to the old unconditional write.
      console.error("[persistence] revision check rejected:", (await response.text()).slice(0, 300));
      response = await supabaseFetch(`${cfg.url}/rest/v1/ledgerly_app_state`, {
        method: "POST",
        headers: headers(cfg.key, { Prefer: "resolution=merge-duplicates,return=minimal" }),
        body: JSON.stringify({ id: STATE_ID, state }),
        cache: "no-store",
      });
    } else if (response.ok) {
      const rows = (await response.json().catch(() => null)) as unknown[] | null;
      if (Array.isArray(rows) && rows.length === 0) {
        // Drop this request's unsaved changes from memory by reloading what is
        // really stored, so the instance never serves data that is not saved.
        await loadStore({ force: true });
        throw new SaveConflictError();
      }
    }
  } else {
    // Nothing loaded yet in this instance (first boot / empty table): plain upsert.
    response = await supabaseFetch(`${cfg.url}/rest/v1/ledgerly_app_state`, {
      method: "POST",
      headers: headers(cfg.key, { Prefer: "resolution=merge-duplicates,return=minimal" }),
      body: JSON.stringify({ id: STATE_ID, state }),
      cache: "no-store",
    });
  }
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`Unable to save application data (${response.status}): ${detail}`);
  }
  loadedAt = Date.now();
  loadedRev = rev;
  forgetParts(); // the single row now holds everything; parts are rewritten in full next time
  await writeMarker(cfg, rev);
  perf("save", t0, `(build ${Math.round(tSend - t0)}ms, upload ${Math.round(performance.now() - tSend)}ms, single row)`);

  // Also project the state into the real relational tables (Student, FeePayment, ...)
  // so every entity is queryable/reportable outside the snapshot.
  // Auth flows skip this: mirroring every table is slow and nothing about a
  // login/logout changes business data.
  // Scheduled via `after()` rather than awaited: mirroring the full dataset across
  // 15 tables can take many seconds, and none of it should hold up the user's action.
  if (options?.mirror === false) return;
  scheduleMirror();
}


/**
 * Saves through ledgerly_save(): only parts whose content changed, with the
 * same compare-and-swap on `rev` as the single-row save. Returns null when the
 * database function is not installed (the caller then saves the old way).
 */
async function saveParts(
  cfg: { url: string; key: string },
  state: Record<string, unknown>,
  rev: string,
): Promise<{ changed: number; total: number } | null> {
  const { header, parts } = splitState(state);
  const changed = parts.filter((p) => partHashes.get(p.id) !== p.hash);
  // Parts are already JSON text; splice them in rather than re-serialising.
  const partsJson = changed.map((p) => `${JSON.stringify(p.id)}:{"data":${p.json},"hash":${JSON.stringify(p.hash)}}`).join(",");
  const response = await supabaseFetch(`${cfg.url}/rest/v1/rpc/ledgerly_save`, {
    method: "POST",
    headers: headers(cfg.key),
    body: `{"expected_rev":${JSON.stringify(loadedRev)},"header":${JSON.stringify(header)},"parts":{${partsJson}}}`,
    cache: "no-store",
  });

  if (response.status === 404 || response.status === 400) {
    // Function not installed yet (or a different signature): keep the old way.
    const detail = (await response.text()).slice(0, 300);
    if (splitSupported === "yes") throw new Error(`Unable to save application data (${response.status}): ${detail}`);
    if (!/PGRST202|Could not find the function|does not exist/i.test(detail)) {
      console.error("[persistence] split save rejected, using single row:", detail);
    }
    splitSupported = "no";
    return null;
  }
  if (!response.ok) {
    throw new Error(`Unable to save application data (${response.status}): ${(await response.text()).slice(0, 300)}`);
  }
  const ok = (await response.json().catch(() => null)) as boolean | null;
  if (ok !== true) {
    await loadStore({ force: true });
    throw new SaveConflictError();
  }
  splitSupported = "yes";
  for (const p of parts) {
    partHashes.set(p.id, p.hash);
    partData.set(p.id, p.json);
  }
  return { changed: changed.length, total: parts.length };
}

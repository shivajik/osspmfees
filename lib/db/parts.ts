import { createHash } from "node:crypto";

/**
 * Splitting the saved snapshot into parts.
 *
 * The whole app state used to be one JSON value, re-uploaded in full on every
 * save. Here it is cut into parts — one per collection, and the big collections
 * into 32 buckets each — so a save uploads only the parts whose content
 * changed (a receipt touches a handful of small parts, not the whole school).
 *
 * The parts reassemble into exactly the object `exportStoreState()` produced:
 * same keys, same entries, same order. Order matters because some screens list
 * map values without sorting.
 */

/** Collections large enough to be worth bucketing. */
const BUCKETED = new Set(["students", "feeAssignments", "feePayments", "transactions", "auditLogs"]);
export const BUCKETS = 32;

export const STATE_FORMAT = 2;

/** A stored part: the entries of one collection (or one bucket of it). */
export interface Part {
  /** "<collection>" or "<collection>#<bucket>". */
  id: string;
  /**
   * Map collections: [key, value, position] triples, position being the entry's
   * index in the original Map so insertion order is restored exactly.
   * Arrays (auditLogs, newest first): [value, createdAt] pairs — position would
   * shift on every new entry and rewrite every bucket, the timestamp does not.
   */
  /** The part's items as JSON text — never live objects, so later edits in memory cannot leak in. */
  json: string;
  hash: string;
}

export interface SplitState {
  /** Everything that is not a collection (counters), plus the part index. */
  header: Record<string, unknown> & { format: number; parts: Record<string, string> };
  parts: Part[];
}

export const partHash = (json: string): string => createHash("sha1").update(json).digest("base64");

/** Stable bucket for a key (FNV-1a). */
function bucketOf(key: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) % BUCKETS;
}

const isMapEntries = (v: unknown[]): v is [string, unknown][] =>
  v.every((e) => Array.isArray(e) && e.length === 2 && typeof e[0] === "string");

/** Cuts an exported state into a header and content-addressed parts. */
export function splitState(state: Record<string, unknown>): SplitState {
  const header: SplitState["header"] = { format: STATE_FORMAT, parts: {} };
  const groups = new Map<string, unknown[]>();
  const push = (id: string, item: unknown) => {
    const g = groups.get(id);
    if (g) g.push(item); else groups.set(id, [item]);
  };

  for (const [key, value] of Object.entries(state)) {
    if (key === "format" || key === "parts") continue;
    if (!Array.isArray(value)) { header[key] = value; continue; }
    const bucketed = BUCKETED.has(key);
    // Every collection gets its parts even when empty, so a collection that
    // was emptied is written as empty instead of keeping stale content.
    if (bucketed) for (let b = 0; b < BUCKETS; b++) groups.set(`${key}#${b}`, []);
    else groups.set(key, []);

    if (isMapEntries(value)) {
      value.forEach(([k, v], pos) => push(bucketed ? `${key}#${bucketOf(k)}` : key, [k, v, pos]));
    } else {
      value.forEach((v, pos) => {
        const rec = v as { id?: unknown; createdAt?: unknown };
        const id = typeof rec?.id === "string" ? rec.id : String(pos);
        const at = typeof rec?.createdAt === "string" ? rec.createdAt : "";
        push(bucketed ? `${key}#${bucketOf(id)}` : key, [v, at, id]);
      });
    }
  }

  const parts: Part[] = [];
  for (const [id, data] of groups) {
    const json = JSON.stringify(data);
    const hash = partHash(json);
    header.parts[id] = hash;
    parts.push({ id, json, hash });
  }
  return { header, parts };
}

/** Rebuilds the exported state from a header and all of its parts. */
export function assembleState(header: Record<string, unknown>, parts: Map<string, string>): Record<string, unknown> {
  const { parts: index, format: _format, ...rest } = header as SplitState["header"];
  void _format;
  const state: Record<string, unknown> = { ...rest };
  const collections = new Map<string, unknown[][]>();
  for (const id of Object.keys(index ?? {})) {
    const json = parts.get(id);
    if (json === undefined) throw new Error(`Saved data is incomplete: part ${id} is missing`);
    const data = JSON.parse(json) as unknown[];
    const key = id.split("#")[0];
    const list = collections.get(key) ?? [];
    for (const item of data) list.push(item as unknown[]);
    collections.set(key, list);
  }
  for (const [key, items] of collections) {
    if (items.length && typeof items[0][2] === "number") {
      // Map entries [key, value, position]: back to the original insertion order.
      items.sort((a, b) => (a[2] as number) - (b[2] as number));
      state[key] = items.map((item) => [item[0], item[1]]);
    } else {
      // Array items [value, createdAt, id]: newest first, as they were kept.
      items.sort((a, b) => String(b[1]).localeCompare(String(a[1])) || String(a[2]).localeCompare(String(b[2])));
      state[key] = items.map((item) => item[0]);
    }
  }
  return state;
}

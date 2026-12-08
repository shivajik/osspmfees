// Resolves the "@/..." path alias (tsconfig "paths") for `node --test`.
import { fileURLToPath, pathToFileURL } from "node:url";
import { existsSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");

export async function resolve(specifier, context, next) {
  // "server-only" only guards client bundles; it is a no-op under node --test.
  if (specifier === "server-only") return { url: "data:text/javascript,export {}", shortCircuit: true };
  // Next's entry points are CommonJS files without an exports map.
  if (specifier === "next/server") return next("next/server.js", context);
  if (specifier.startsWith("@/")) {
    const base = path.join(root, specifier.slice(2));
    const file = [".ts", ".tsx", "/index.ts"].map((ext) => base + ext).find(existsSync);
    if (file) return next(pathToFileURL(file).href, context);
  }
  // Extensionless relative TS imports, as written for the bundler.
  if (specifier.startsWith(".") && !path.extname(specifier) && context.parentURL?.endsWith(".ts")) {
    const base = new URL(specifier, context.parentURL);
    // Decode the URL (spaces, parentheses in "app/(app)") before touching disk.
    if (existsSync(fileURLToPath(base) + ".ts")) return next(base.href + ".ts", context);
  }
  return next(specifier, context);
}

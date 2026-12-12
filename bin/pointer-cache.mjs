// The command line's cache of the pointers (latest.json, boundaries.json),
// kept a day in ~/.cache/places (or $XDG_CACHE_HOME/places): a run then
// skips their requests. The files they name never change (their names
// carry their hash), so need no cache to be fast.
//
// The pointers are the requests the library makes with cache: "no-cache".
// A second one for the same address in a run goes to the network: the
// library asks again when a file the first named is gone (a new build out),
// and the answer replaces the kept one. To start afresh, delete the folder.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";

/** How long a kept pointer is used, in ms. */
export const MAX_AGE = 24 * 60 * 60 * 1000;

export function cacheDir(env = process.env) {
  return join(env.XDG_CACHE_HOME || join(homedir(), ".cache"), "places");
}

/**
 * A fetch that answers pointer requests from the cache when it can.
 * @param {{ dir?: string, maxAge?: number, fetch?: typeof fetch, now?: () => number, onKept?: (url: string) => void }} [opts]
 *   onKept: called for each pointer answered from the cache
 */
export function pointerCache({ dir = cacheDir(), maxAge = MAX_AGE, fetch: fetchFn = globalThis.fetch, now = Date.now, onKept = () => {} } = {}) {
  const asked = new Set(); // pointers asked for in this run
  const fileOf = (url) => join(dir, createHash("sha256").update(url).digest("hex").slice(0, 32) + ".json");
  return async (url, init = {}) => {
    if (init.cache !== "no-cache") return fetchFn(url, init);
    url = String(url);
    const file = fileOf(url);
    if (!asked.has(url)) {
      asked.add(url);
      try {
        const kept = JSON.parse(readFileSync(file, "utf8"));
        if (kept.url === url && now() - kept.at < maxAge) return onKept(url), new Response(kept.body, { status: 200, headers: { "content-type": "application/json" } });
      } catch {
        // none kept, or unreadable: ask
      }
    }
    const res = await fetchFn(url, init);
    if (res.status !== 200) return res;
    const body = await res.text();
    try {
      mkdirSync(dir, { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify({ url, at: now(), body }));
      renameSync(tmp, file);
    } catch {
      // can't keep it (a read-only home): fine, just slower
    }
    return new Response(body, { status: 200, headers: res.headers });
  };
}

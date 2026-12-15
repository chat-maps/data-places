import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, chmodSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DESTINATIONS_FILTER, EXTRACT_FILTER, PLACES_FILTER } from "../tools/osm-filters.mjs";

const tool = (name) => new URL(`../tools/${name}`, import.meta.url).pathname;

test("the extract's filter keeps everything both passes of the build filter for", () => {
  for (const f of [...PLACES_FILTER, ...DESTINATIONS_FILTER]) assert.ok(EXTRACT_FILTER.includes(f), f);
  assert.ok(EXTRACT_FILTER.includes("r/site=piste") && EXTRACT_FILTER.includes("wr/sport=skiing"));
});

test("node tools/osm-filters.mjs prints the extract's filter, one expression a line", () => {
  assert.deepEqual(execFileSync("node", [tool("osm-filters.mjs")], { encoding: "utf8" }).trim().split("\n"), EXTRACT_FILTER);
});

// A stand-in for tag-filter: records its arguments, writes the file -o names (or fails).
function fakeTagFilter(dir, fail) {
  const bin = join(dir, "tag-filter");
  writeFileSync(bin, `#!/usr/bin/env bash\nprintf '%s\\n' "$@" > "${dir}/args"\n${fail ? "exit 3" : 'out=${@: -1}; echo extract > "$out"'}\n`);
  chmodSync(bin, 0o755);
  return bin;
}

test("make-extract.sh runs tag-filter with the filter, and keeps the file only once it's done", () => {
  const dir = mkdtempSync(join(tmpdir(), "extract-"));
  const out = join(dir, "areas.osm.pbf");
  execFileSync(tool("make-extract.sh"), ["planet.osm.pbf", out], { env: { ...process.env, TAG_FILTER: fakeTagFilter(dir, false) } });
  assert.deepEqual(readFileSync(join(dir, "args"), "utf8").trim().split("\n"), ["planet.osm.pbf", ...EXTRACT_FILTER, "-o", `${out}.part`]);
  assert.equal(readFileSync(out, "utf8"), "extract\n");
  assert.ok(!existsSync(`${out}.part`));
});

test("make-extract.sh fails when tag-filter does, and leaves no extract", () => {
  const dir = mkdtempSync(join(tmpdir(), "extract-"));
  const out = join(dir, "areas.osm.pbf");
  const r = spawnSync(tool("make-extract.sh"), ["planet.osm.pbf", out], { env: { ...process.env, TAG_FILTER: fakeTagFilter(dir, true) } });
  assert.notEqual(r.status, 0);
  assert.ok(!existsSync(out));
});

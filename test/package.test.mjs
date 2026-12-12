// The package as npm publishes it: packed, installed into an empty project,
// and used from there, by its name, as a user would (no network needed: it
// has no dependencies, and these calls read no data).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: "utf8", env: { ...process.env, npm_config_audit: "false", npm_config_fund: "false", npm_config_update_notifier: "false" } });

test("packed, it holds only what a user needs", () => {
  const [{ name, files }] = JSON.parse(run("npm", ["pack", "--dry-run", "--json"], root));
  assert.equal(name, "@cldellow/places");
  const paths = files.map((f) => f.path).sort();
  for (const p of paths) assert.match(p, /^(src\/|bin\/|types\/|README\.md$|LICENSE$|package\.json$)/, p);
  for (const p of ["README.md", "LICENSE", "src/index.js", "bin/places.mjs", "types/index.d.ts"]) assert.ok(paths.includes(p), p);
});

test("installed from the packed file, it imports by name, and its command runs", () => {
  const dir = mkdtempSync(join(tmpdir(), "places-pkg-"));
  try {
    const [{ filename }] = JSON.parse(run("npm", ["pack", "--json", "--pack-destination", dir], root));
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "user", private: true, type: "module" }));
    run("npm", ["install", "--offline", join(dir, filename)], dir);
    const out = run("node", ["--input-type=module", "-e", `
      const m = await import("@cldellow/places");
      console.log(JSON.stringify({ exports: Object.keys(m).sort(), none: await m.searchPlaces("a") }));
    `], dir);
    const { exports, none } = JSON.parse(out);
    assert.deepEqual(exports, ["BOUNDARIES", "KINDS", "PLACES", "REGION_ABBR", "boundaryOf", "childrenOf", "neighboursOf", "normalize", "parentsOf", "searchPlaces"]);
    assert.deepEqual(none, []); // one letter: no search, no request
    assert.match(run("npx", ["--no-install", "places", "--help"], dir), /^Usage:/m);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

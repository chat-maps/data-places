// types/ is made from src/'s comments (npm run types): it must be up to
// date, and work for a TypeScript user (test/types/use.mts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const tsc = (args) => execFileSync(join(root, "node_modules/.bin/tsc"), args, { cwd: root, encoding: "utf8" });
const files = (dir) => readdirSync(dir, { recursive: true }).filter((f) => f.endsWith(".d.ts")).sort();

test("types/ is as src/ makes it (npm run types)", () => {
  const out = mkdtempSync(join(tmpdir(), "types-"));
  try {
    tsc(["-p", "tsconfig.json", "--outDir", out]);
    const committed = join(root, "types");
    assert.deepEqual(files(committed), files(out));
    for (const f of files(out)) assert.equal(readFileSync(join(committed, f), "utf8"), readFileSync(join(out, f), "utf8"), `types/${f} is out of date: npm run types`);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test("a TypeScript user's code compiles against them", () => {
  try {
    tsc(["--noEmit", "--strict", "--target", "es2022", "--module", "nodenext", "--lib", "es2022,dom", "test/types/use.mts"]);
  } catch (err) {
    assert.fail(err.stdout);
  }
});

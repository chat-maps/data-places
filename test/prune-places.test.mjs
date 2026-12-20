// tools/prune-places-r2.sh, with a stand-in aws command: which index files
// it removes from a listing of the bucket.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, chmodSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

const SCRIPT = new URL("../tools/prune-places-r2.sh", import.meta.url).pathname;
const day = (daysAgo) => new Date(Date.now() - daysAgo * 864e5).toISOString().slice(0, 19).replace("T", " ");

function prune(listing, current, env = {}, cells) {
  const dir = mkdtempSync(join(tmpdir(), "prune-"));
  try {
    // aws s3 ls prints the listing; aws s3 rm logs what it's asked to remove.
    writeFileSync(join(dir, "listing"), listing.map(([when, name]) => `${when}   35361293 ${name}`).join("\n") + "\n");
    writeFileSync(join(dir, "aws"), `#!/usr/bin/env bash\nif [ "$2" = ls ]; then cat "${dir}/listing"; else echo "$3" >> "${dir}/removed"; fi\n`);
    chmodSync(join(dir, "aws"), 0o755);
    writeFileSync(join(dir, "places.json"), JSON.stringify({ url: `https://files.furfle.com/site/places/${current}`, ...(cells && { cells: `https://files.furfle.com/site/places/${cells}` }) }));
    const out = execFileSync(SCRIPT, [join(dir, "places.json")], {
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, BUCKET: "chat-maps", R2_ENDPOINT: "https://r2.test", ...env },
      encoding: "utf8",
    });
    const removed = existsSync(join(dir, "removed")) ? readFileSync(join(dir, "removed"), "utf8").trim().split("\n") : [];
    return { removed: removed.map((u) => u.split("/").pop()), out };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("removes index files more than 7 days old, but the current one; keeps the rest of the folder", () => {
  const { removed, out } = prune(
    [
      [day(40), "places-aaaaaaaaaaaa.bin"],
      [day(30), "places-cccccccccccc.bin"], // the current one, however old
      [day(8), "places-bbbbbbbbbbbb.bin"],
      [day(3), "places-dddddddddddd.bin"], // a recent one
      [day(0), "latest.json"],
      [day(50), "places.tsv.gz"],
    ],
    "places-cccccccccccc.bin",
  );
  assert.deepEqual(removed.sort(), ["places-aaaaaaaaaaaa.bin", "places-bbbbbbbbbbbb.bin"]);
  assert.match(out, /kept places-cccccccccccc\.bin/);
});

test("removes old cell files too, but the one the pointer names", () => {
  const { removed, out } = prune(
    [
      [day(40), "places-aaaaaaaaaaaa.bin"],
      [day(40), "cells-111111111111.bin"],
      [day(30), "places-cccccccccccc.bin"],
      [day(30), "cells-333333333333.bin"], // the current one's
      [day(3), "cells-444444444444.bin"], // a recent one
    ],
    "places-cccccccccccc.bin",
    {},
    "cells-333333333333.bin",
  );
  assert.deepEqual(removed.sort(), ["cells-111111111111.bin", "places-aaaaaaaaaaaa.bin"]);
  assert.match(out, /kept places-cccccccccccc\.bin and cells-333333333333\.bin/);
});

test("KEEP_DAYS changes the 7", () => {
  const { removed } = prune([[day(3), "places-dddddddddddd.bin"], [day(1), "places-eeeeeeeeeeee.bin"]], "places-eeeeeeeeeeee.bin", { KEEP_DAYS: "2" });
  assert.deepEqual(removed, ["places-dddddddddddd.bin"]);
});

test("a pointer that doesn't name an index file: nothing removed, and an error", () => {
  assert.throws(() => prune([[day(40), "places-aaaaaaaaaaaa.bin"]], "something-else.json"), /Command failed/);
});

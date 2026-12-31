import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { CATALOG } from "./catalog.mjs";
import { requestArgs, requestResult } from "./queue-contract.mjs";
const job = { id: "00000000-0000-4000-8000-000000000001", room_id: "00000000-0000-4000-8000-000000000002", status: "importing", catalog_id: "sintel" };
test("worker accepts only claimed reviewed requests and fixed CLI arguments", () => {
  assert.deepEqual(requestArgs(job), ["--room", job.room_id, "--catalog", "sintel", "--request-id", job.id, "--confirm-rights"]);
  for (const patch of [{ catalog_id: "https://example.invalid" }, { status: "queued" }, { id: "--magnet" }, { room_id: "" }]) assert.throws(() => requestArgs({ ...job, ...patch }));
  assert.deepEqual(requestArgs({ ...job, magnet: "ignored" }), requestArgs(job));
});
test("only matching stored source is proof of submission", () => {
  assert.equal(requestResult(job, { id: job.id, room_id: job.room_id }), "submitted");
  assert.equal(requestResult(job, null), "failed");
  assert.equal(requestResult(job, { id: job.id, room_id: "other" }), "failed");
});
test("UI and SQL review lists agree with importer catalogue", async () => {
  const ui = await readFile(new URL("../../src/components/torrent-requests.tsx", import.meta.url), "utf8");
  const sql = await readFile(new URL("../../supabase/migrations/20261231000001_torrent_requests.sql", import.meta.url), "utf8");
  const ids = CATALOG.map((f) => f.id).sort();
  assert.deepEqual([...ui.matchAll(/\{ id: "([^"]+)", title:/g)].map(m => m[1]).sort(), ids);
  for (const match of sql.matchAll(/(?:catalog_id|p_catalog) (?:not )?in \(([^)]+)\)/g)) {
    assert.deepEqual([...match[1].matchAll(/'([^']+)'/g)].map(m => m[1]).sort(), ids);
  }
  assert.match(sql, /for update of r skip locked/i);
});

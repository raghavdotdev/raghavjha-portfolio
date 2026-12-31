#!/usr/bin/env node
// Private operator process: only reviewed catalogue requests, no HTTP listener.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { createClient } from "@supabase/supabase-js";
import { requestArgs, requestResult } from "./queue-contract.mjs";

const args = process.argv.slice(2);
if (args.some((a) => a !== "--once")) throw new Error("Usage: queue-worker.mjs [--once]");
const once = args.includes("--once");
const need = (k) => { if (!process.env[k]) throw new Error("Missing " + k); return process.env[k]; };
for (const k of ["S3_ENDPOINT", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"]) need(k);
const db = createClient(need("NEXT_PUBLIC_SUPABASE_URL"), need("SUPABASE_SECRET_KEY"), { auth: { persistSession: false, autoRefreshToken: false } });
const must = ({ data, error }) => { if (error) throw new Error("Database operation failed."); return data; };
let stopping = false;
process.on("SIGINT", () => { stopping = true; });
process.on("SIGTERM", () => { stopping = true; });

function run(args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [fileURLToPath(new URL("./import.mjs", import.meta.url)), ...args], { stdio: "inherit", env: process.env, shell: false });
    child.once("error", () => resolve(false));
    child.once("exit", (code) => resolve(code === 0));
  });
}
async function finish(job) {
  // Check the deterministic source ID instead of trusting logs or the child exit code.
  // If the database cannot be reached, leave the request importing for operator review.
  const source = must(await db.from("media_sources").select("id,room_id").eq("id", job.id).maybeSingle());
  const state = requestResult(job, source);
  must(await db.from("torrent_requests").update({ status: state, updated_at: new Date().toISOString() }).eq("id", job.id).eq("status", "importing"));
  console.log(job.id, state);
}

console.log("Waiting for room administrator requests for the reviewed catalogue.");
while (!stopping) {
  try {
    const rows = must(await db.rpc("claim_catalog_torrent"));
    const job = rows?.[0];
    if (!job) {
      if (once) break;
      await sleep(5000);
      continue;
    }
    const existing = must(await db.from("media_sources").select("id,room_id").eq("id", job.id).maybeSingle());
    if (!existing) await run(requestArgs(job));
    await finish(job);
  } catch {
    console.error("Queue operation failed. Check the worker setup and any requests left importing.");
    if (once) { process.exitCode = 1; break; }
    await sleep(10000);
  }
}

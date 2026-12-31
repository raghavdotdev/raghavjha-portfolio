#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { realpath, statfs } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";

const abort = message => { console.error(message); process.exitCode=1; };
async function check() {
  if (Number(process.versions.node.split(".")[0])<22) return abort("Use Node 22 or newer");
  const secret=process.env.AFTERHOURS_STREAM_SECRET;
  if(!secret || secret.length<32 || !/^[!-~]+$/.test(secret)) return abort("Set a random, valid private worker secret");
  const port=Number(process.env.AFTERHOURS_STREAM_PORT || 8788);
  if(!Number.isInteger(port)||port<1024||port>65535) return abort("Invalid loopback port");
  if(["SUPABASE_SECRET_KEY","SUPABASE_SERVICE_ROLE_KEY","S3_ACCESS_KEY_ID","S3_SECRET_ACCESS_KEY"].some(k=>process.env[k])) return abort("Do not pass database/storage credentials to the peer worker");
  const trackerRequire=createRequire(import.meta.resolve("bittorrent-tracker"));
  const actual=await realpath(trackerRequire.resolve("ip"));
  if(actual!==await realpath(fileURLToPath(new URL("./vendor/tracker-ip/index.js",import.meta.url)))) return abort("Pinned tracker IP replacement not installed");
  for(const cmd of ["ffmpeg","ffprobe"]) execFileSync(cmd,["-version"],{stdio:"ignore",timeout:5000});
  const {bavail,bsize}=await statfs(tmpdir());
  if(bavail*bsize<6_000_000_000) return abort("Provide at least 6 GB of temporary disk capacity for two bounded sessions");
  console.log("Private worker preflight passed. Network isolation and database authorization must be verified separately.");
}
check().catch(()=>abort("Worker preflight failed: check installed dependencies, FFmpeg and writable temporary disk"));

import { spawn } from "node:child_process";
import { StreamProblem } from "./stream-core.mjs";
import { pipeline } from "node:stream/promises";

const PROBE_BYTES = 2_000_000;

/** Conservative direct-play check; a missing early MP4 index or unsupported codec uses the existing import/conversion path. */
export async function probeMp4(file, signal, {strictAvailability=false}={}) {
  if (!/\.(mp4|m4v)$/i.test(file.name)) return false;
  const deadline=AbortSignal.timeout(25_000);
  const abort = AbortSignal.any([signal,deadline]);
  const child = spawn("ffprobe",["-v","error","-protocol_whitelist","pipe","-f","mov","-show_entries","stream=codec_type,codec_name,pix_fmt,width,height:format=duration","-of","json","pipe:0"],{stdio:["pipe","pipe","ignore"],signal:abort});
  let output = "";
  child.stdout.on("data",chunk => { output += chunk.toString(); if (output.length > 65536) child.kill("SIGKILL"); });
  const done = new Promise(resolve => {
    child.once("error",() => resolve(false));
    child.once("close",code => {
      if (code !== 0) return resolve(false);
      try {
        const info = JSON.parse(output);
        const streams = info.streams ?? [];
        const duration = Number(info.format?.duration);
        resolve(Number.isFinite(duration) && duration > 0 && duration <= 86400 &&
          streams.some(s => s.codec_type === "video" && s.codec_name === "h264") &&
          streams.every(s => s.codec_type !== "video" || (s.codec_name === "h264" && ["yuv420p","yuvj420p"].includes(s.pix_fmt) && Number.isInteger(s.width) && Number.isInteger(s.height) && s.width > 0 && s.width <= 4096 && s.height > 0 && s.height <= 4096)) &&
          streams.every(s => s.codec_type !== "audio" || s.codec_name === "aac"));
      } catch { resolve(false); }
    });
  });
  const feeding = pipeline(file.createReadStream({ start:0, end:Math.min(file.length,PROBE_BYTES)-1 }),child.stdin,{signal:abort}).catch(() => {});
  const ok = await done;
  if (!child.killed && child.exitCode === null) child.kill();
  await feeding;
  if(strictAvailability && signal.aborted) throw signal.reason;
  if(strictAvailability && deadline.aborted) throw new StreamProblem(504,"Video metadata buffering timed out; try again later");
  return ok;
}



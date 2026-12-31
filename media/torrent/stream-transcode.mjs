import { spawn } from "node:child_process";
import { createReadStream } from "node:fs";
import { mkdir, readdir, stat, readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { pipeline } from "node:stream/promises";
import path from "node:path";
import { StreamProblem } from "./stream-core.mjs";

const FORMATS = new Map([[".mkv","matroska"],[".webm","matroska"],[".mp4","mov"],[".m4v","mov"],[".mov","mov"]]);
const PLAYLIST = "index.m3u8";
export const hlsAsset = name => /^(?:index\.m3u8|v[01]\.m3u8|(?:v[01]-)?segment-\d{5}\.ts)$/.test(name);
const master = "#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-STREAM-INF:BANDWIDTH=550000,RESOLUTION=426x240\nv0.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=1150000,RESOLUTION=640x360\nv1.m3u8\n";
const isPlaylist = name => name.endsWith(".m3u8");
const MAX_OUTPUT = 900_000_000;
const MAX_SEGMENT = 16_000_000;

/** Sequential, bounded, HLS; never accepts an input URL, playlist, or command from a request.
 * Output is an EVENT playlist: seeking is limited to segments already published. */
export async function startProgressiveHls(file, dir, signal, {maxOutput = MAX_OUTPUT, firstSegmentMs = 60_000, stallMs = 60_000, adaptive = false} = {}) {
  const format = FORMATS.get(path.extname(file.name).toLowerCase());
  if (!format || signal.aborted) throw new StreamProblem(415,"This format needs the private import and conversion workflow");
  await mkdir(dir,{recursive:true,mode:0o700});
  const controller = new AbortController();
  const combined = AbortSignal.any([signal,controller.signal]);
  let completed = false, failure, stopped = false, lastGrowth = Date.now(), previousSize = 0;
  const rendition = (name, width, height, bitrate, peak, audio) => [
    "-map","0:v:0","-map","0:a:0?","-sn","-dn","-t","7200",
    "-vf",`scale=w=min(${width}\\,iw):h=min(${height}\\,ih):force_original_aspect_ratio=decrease:force_divisible_by=2,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2`,
    "-c:v","libx264","-preset","veryfast","-threads","2","-pix_fmt","yuv420p",
    "-b:v",bitrate,"-maxrate",peak,"-bufsize","1800k",
    "-force_key_frames","expr:gte(t,n_forced*4)","-sc_threshold","0",
    "-c:a","aac","-b:a",audio,"-ac","2",
    "-f","hls","-hls_time","4","-hls_playlist_type","event","-hls_list_size","0",
    "-hls_flags","independent_segments+temp_file","-hls_segment_filename",path.join(dir,`${name ? name+"-" : ""}segment-%05d.ts`),
    path.join(dir,name ? name+".m3u8" : PLAYLIST)
  ];
  const child = spawn("ffmpeg", [
    "-nostdin","-hide_banner","-loglevel","error","-protocol_whitelist","pipe",
    "-f",format,"-threads","2","-i","pipe:0","-filter_threads","1",
    ...(adaptive ? [...rendition("v0",426,240,"320k","420k","64k"), ...rendition("v1",640,360,"700k","900k","96k")] : rendition("",640,360,"700k","900k","96k"))
  ],{stdio:["pipe","ignore","ignore"],env:Object.fromEntries(["PATH","LANG","LC_ALL","TMPDIR"].filter(k=>process.env[k]).map(k=>[k,process.env[k]])),signal:combined});
  const markFailed = message => { if (!failure) failure = new StreamProblem(503,message); controller.abort(failure); };
  const finished = new Promise(resolve => {
    child.once("error",()=>{ if(!stopped) markFailed("Live conversion could not start; use private import"); });
    child.once("close",code=>{ if(code===0 && !combined.aborted) completed=true; else if(!stopped) markFailed("Live conversion stopped; use private import"); resolve(); });
  });
  const feeding = pipeline(file.createReadStream(),child.stdin,{signal:combined}).catch(()=>{ if(!stopped && !completed && !combined.aborted) markFailed("Video input was interrupted"); });
  let inspecting=false;
  const monitor = setInterval(async()=>{
    if(inspecting || completed || failure || stopped) return;
    inspecting=true;
    try {
      let total=0;
      for(const name of await readdir(dir)){
        const info=await stat(path.join(dir,name)).catch(()=>null);
        if(info?.isFile()) total+=info.size;
      }
      if(total>maxOutput) markFailed("Live conversion reached its storage limit");
      if(total>previousSize){previousSize=total;lastGrowth=Date.now();}
      else if(Date.now()-lastGrowth>stallMs) markFailed("Live conversion stalled; use private import");
    } catch { if(!stopped) markFailed("Live conversion storage unavailable"); }
    finally { inspecting=false; }
  },1000);
  monitor.unref();
  const close = async()=>{
    stopped=true;clearInterval(monitor);controller.abort(new Error("Live conversion closed"));
    const kill=setTimeout(()=>child.kill("SIGKILL"),5000);kill.unref();
    try {await Promise.allSettled([finished,feeding]);} finally {clearTimeout(kill);}
  };
  return {
    mode:"hls",
    healthy:()=>!failure && !combined.aborted,
    async asset(name, requestSignal) {
      if(!hlsAsset(name) || (!adaptive && /^v[01]/.test(name)) || (adaptive && /^segment-/.test(name))) throw new StreamProblem(404,"Not found");
      const deadline=Date.now()+firstSegmentMs;
      const abort=AbortSignal.any([combined,requestSignal]);
      for(;;){
        if(failure) throw failure;
        if(abort.aborted) throw new StreamProblem(503,"Live conversion interrupted");
        if(adaptive && name===PLAYLIST){
          const ready=await Promise.all(["v0.m3u8","v1.m3u8"].map(n=>stat(path.join(dir,n)).catch(()=>null)));
          if(ready.every(info=>info?.isFile() && info.size>0)) return {type:"application/vnd.apple.mpegurl",length:Buffer.byteLength(master),body:Buffer.from(master)};
          if(completed) throw new StreamProblem(503,"Missing adaptive playlists");
        }
        const filename=path.join(dir,name);
        const info=await stat(filename).catch(()=>null);
        if(info?.isFile() && info.size>0){
          if(isPlaylist(name)){
            if(info.size>256_000) throw new StreamProblem(503,"Playlist too large");
            const text=await readFile(filename,"utf8");
            // Only generated relative TS names (no URLs, arbitrary file paths or URI attributes).
            if(!text.startsWith("#EXTM3U") || text.split(/\r?\n/).some(line=>line && (line.startsWith("#") ? /URI\s*=/i.test(line) : !(name===PLAYLIST ? /^segment-\d{5}\.ts$/ : new RegExp("^"+name.slice(0,2)+"-segment-\\d{5}\\.ts$")).test(line)))) throw new StreamProblem(503,"Invalid generated playlist");
            return {type:"application/vnd.apple.mpegurl",length:Buffer.byteLength(text),body:Buffer.from(text)};
          }
          if(info.size>MAX_SEGMENT) throw new StreamProblem(503,"Live segment too large");
          return {type:"video/mp2t",length:info.size,body:createReadStream(filename)};
        }
        if(!isPlaylist(name) || completed) throw new StreamProblem(404,"Segment not available");
        if(Date.now()>deadline) throw new StreamProblem(503,"Waiting for video timed out; use private import");
        await delay(200,undefined,{signal:abort}).catch(()=>{});
      }
    },
    close
  };
}

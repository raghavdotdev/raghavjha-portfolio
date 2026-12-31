import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { pipeline } from "node:stream/promises";
import path from "node:path";
import { parseRange, StreamProblem } from "./stream-core.mjs";

const SEGMENT = 4, MAX_DURATION = 7200, MAX_SEGMENT = 16_000_000;
const FORMATS = new Map([[".mkv","matroska"],[".webm","matroska"],[".mp4","mov"],[".m4v","mov"],[".mov","mov"]]);
const master = "#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-STREAM-INF:BANDWIDTH=550000,RESOLUTION=426x240\nv0.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=1150000,RESOLUTION=640x360\nv1.m3u8\n";
const problem = () => new StreamProblem(503,"Requested video segment is not available yet; retry or use private import");
const env = () => Object.fromEntries(["PATH","LANG","LC_ALL","TMPDIR"].filter(k=>process.env[k]).map(k=>[k,process.env[k]]));

/** One unguessable, loopback-only, range-capable endpoint for the selected verified file.
 * Never receives URLs or torrent identifiers from HTTP. No redirects or proxying. */
async function bridge(file, signal) {
  const address = "/" + randomBytes(32).toString("hex");
  const server = createServer(async (req,res) => {
    if (req.url !== address || !["GET","HEAD"].includes(req.method)) {res.writeHead(404).end();return;}
    const range = parseRange(req.headers.range,file.length);
    if (!range) {res.writeHead(416,{"Content-Range":"bytes */"+file.length}).end();return;}
    res.writeHead(range.partial ? 206 : 200,{"Accept-Ranges":"bytes","Content-Length":range.end-range.start+1,"Content-Type":"application/octet-stream",
      ...(range.partial ? {"Content-Range":`bytes ${range.start}-${range.end}/${file.length}`} : {})});
    if (req.method==="HEAD") {res.end();return;}
    try {await pipeline(file.createReadStream({start:range.start,end:range.end}),res,{signal});}
    catch {res.destroy();}
  });
  server.maxConnections=8;server.requestTimeout=20000;server.headersTimeout=5000;server.keepAliveTimeout=1000;
  await new Promise((resolve,reject)=>{server.once("error",reject);server.listen(0,"127.0.0.1",resolve);});
  let closed;
  const close = () => closed ??= new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});
  const stop=()=>{void close();};
  signal.addEventListener("abort",stop,{once:true});
  if(signal.aborted){await close();throw signal.reason;}
  return {url:`http://127.0.0.1:${server.address().port}${address}`,close:async()=>{signal.removeEventListener("abort",stop);await close();}};
}

/** Bounded output + hard timeout; never execute a shell or accept arguments from the request. */
function run(command,args,signal,limit,timeoutMs) {
  const abort=AbortSignal.any([signal,AbortSignal.timeout(timeoutMs)]);
  return new Promise((resolve,reject)=>{
    if(abort.aborted){reject(problem());return;}
    const child=spawn(command,args,{stdio:["ignore","pipe","ignore"],env:env(),signal:abort,killSignal:"SIGKILL"});
    const chunks=[];let size=0,failed=false;
    child.stdout.on("data",chunk=>{size+=chunk.length;if(size>limit){failed=true;child.kill("SIGKILL");}else chunks.push(chunk);});
    child.once("error",()=>{failed=true;});
    child.once("close",code=>{if(code!==0 || failed || abort.aborted) reject(problem());else resolve(Buffer.concat(chunks));});
  });
}
function playlist(n,duration) {
  const count=Math.ceil(duration/SEGMENT);
  let text="#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:4\n#EXT-X-MEDIA-SEQUENCE:0\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXT-X-INDEPENDENT-SEGMENTS\n";
  for(let i=0;i<count;i++){
    // Independent encodes have independent timestamp/audio priming. Declare each boundary.
    if(i>0) text+="#EXT-X-DISCONTINUITY\n";
    text+=`#EXTINF:${Math.min(SEGMENT,duration-i*SEGMENT).toFixed(3)},\nv${n}-segment-${String(i).padStart(5,"0")}.ts\n`;
  }
  return text+"#EXT-X-ENDLIST\n";
}
const assetBuffer=(type,body)=>{const buffer=Buffer.isBuffer(body)?body:Buffer.from(body);return {type,length:buffer.length,body:buffer};};

/** Indexed containers can expose a virtual VOD timeline without downloading earlier pieces.
 * Each segment is sought and encoded on demand from the reviewed file reader. If the bounded
 * metadata/index probe fails, the caller falls back to sequential EVENT conversion. */
export async function startSeekableHls(file,signal,{probeMs=12000,segmentMs=45000,maxCache=32_000_000,maxJobs=2}={}) {
  const format=FORMATS.get(path.extname(file.name).toLowerCase());
  if(!format || signal.aborted) throw new StreamProblem(415,"Unsupported seekable video format");
  const ctl=new AbortController(), combined=AbortSignal.any([signal,ctl.signal]);
  const input=await bridge(file,combined);
  const inputArgs=["-protocol_whitelist","http,tcp","-rw_timeout","10000000","-seekable","1","-probesize","2000000","-analyzeduration","2000000","-f",format,
    ...(format==="mov"?["-enable_drefs","0","-use_absolute_path","0"]:[])];
  let duration;
  try {
    const raw=await run("ffprobe",["-v","error",...inputArgs,"-show_entries","format=duration,start_time:stream=codec_type","-of","json",input.url],combined,65536,probeMs);
    const info=JSON.parse(raw);
    duration=Math.floor(Number(info.format?.duration)*1000)/1000;
    if(!Number.isFinite(duration) || duration<1 || duration>MAX_DURATION || !info.streams?.some(s=>s.codec_type==="video")) throw problem();
    // Require an actual tail seek that reaches a nearby video packet. A sequential-only
    // container must not silently publish an unseekable virtual timeline.
    const target=Math.max(0,duration-5);
    const tail=await run("ffprobe",["-v","error",...inputArgs,"-select_streams","v:0","-read_intervals",`${target}%+#1`,"-show_entries","packet=pts_time","-of","json",input.url],combined,65536,probeMs);
    const packet=Number(JSON.parse(tail).packets?.[0]?.pts_time), start=Number(info.format?.start_time || 0);
    if(!Number.isFinite(packet) || Math.abs(packet-start-target)>15) throw problem();
    // Avoid advertising a sub-frame last segment.
    if(duration%SEGMENT>0 && duration%SEGMENT<0.05) duration=Math.floor(duration/SEGMENT)*SEGMENT;
  } catch(err) {ctl.abort();await input.close();throw err;}

  const cache=new Map(), jobs=new Map();let cachedBytes=0;
  const getSegment=async(name,variant,index)=>{
    if(cache.has(name)){const found=cache.get(name);cache.delete(name);cache.set(name,found);return found;}
    if(jobs.has(name)) return jobs.get(name);
    if(jobs.size>=maxJobs) throw new StreamProblem(503,"Video conversion busy; retry shortly");
    const start=index*SEGMENT, length=Math.min(SEGMENT,duration-start), width=variant===0?426:640,height=variant===0?240:360;
    const job=run("ffmpeg",["-nostdin","-hide_banner","-loglevel","error",...inputArgs,"-ss",String(start),"-threads","2","-i",input.url,
      "-t",length.toFixed(3),"-map","0:v:0","-map","0:a:0?","-sn","-dn","-filter_threads","1",
      "-vf",`scale=w=min(${width}\\,iw):h=min(${height}\\,ih):force_original_aspect_ratio=decrease:force_divisible_by=2,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2`,
      "-r","24","-c:v","libx264","-preset","veryfast","-threads","2","-pix_fmt","yuv420p","-bf","0","-g","96","-sc_threshold","0",
      "-b:v",variant===0?"320k":"700k","-maxrate",variant===0?"420k":"900k","-bufsize","1800k",
      "-c:a","aac","-b:a",variant===0?"64k":"96k","-ac","2","-ar","48000",
      "-muxpreload","0","-muxdelay","0","-mpegts_flags","+resend_headers","-f","mpegts","pipe:1"],combined,MAX_SEGMENT,segmentMs)
      .then(buffer=>{if(!buffer.length)throw problem();if(buffer.length<=maxCache){
        while(cachedBytes+buffer.length>maxCache && cache.size){const first=cache.keys().next().value;cachedBytes-=cache.get(first).length;cache.delete(first);}
        cache.set(name,buffer);cachedBytes+=buffer.length;
      }return buffer;}).finally(()=>jobs.delete(name));
    jobs.set(name,job);return job;
  };
  return {mode:"hls",timeline:"seekable",healthy:()=>!combined.aborted,
    async asset(name,requestSignal){
      if(combined.aborted||requestSignal.aborted)throw problem();
      if(name==="index.m3u8")return assetBuffer("application/vnd.apple.mpegurl",master);
      const pl=/^v([01])\.m3u8$/.exec(name);
      if(pl)return assetBuffer("application/vnd.apple.mpegurl",playlist(Number(pl[1]),duration));
      const match=/^v([01])-segment-(\d{5})\.ts$/.exec(name);
      if(!match||Number(match[2])*SEGMENT>=duration)throw new StreamProblem(404,"Not found");
      // A disconnected viewer doesn't cancel a job another viewer might need, but jobs
      // are deduplicated, globally limited per session, and killed on expiry/timeouts.
      const body=await getSegment(name,Number(match[1]),Number(match[2]));
      if(requestSignal.aborted)throw problem();
      return assetBuffer("video/mp2t",body);
    },
    async close(){ctl.abort();await Promise.allSettled([...jobs.values()]);cache.clear();await input.close();}
  };
}

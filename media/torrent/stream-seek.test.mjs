import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { startSeekableHls } from "./stream-seek.mjs";
import { createStreamingServer, createSessionPool } from "./stream-core.mjs";
import { once } from "node:events";

test("indexed video supports an out-of-order seek, two qualities, and a private virtual timeline",{timeout:45000},async t=>{
  const dir=await mkdtemp(path.join(tmpdir(),"afterhours-seek-test-")), filename=path.join(dir,"original.mkv");
  // Original generated moving test signal, with a known two-second keyframe interval.
  execFileSync("ffmpeg",["-v","error","-f","lavfi","-i","testsrc2=s=640x360:r=24","-t","56","-vf","drawbox=x=0:y=0:w=iw:h=ih:color=red:t=fill:enable=gte(t\\,48)","-an","-c:v","libx264","-preset","ultrafast","-g","48","-b:v","2M","-pix_fmt","yuv420p",filename]);
  const size=(await stat(filename)).size, reads=[];
  const file={name:"original.mkv",length:size,createReadStream(range){reads.push(range);return createReadStream(filename,range);}};
  const pool=createSessionPool({open:(_,signal)=>startSeekableHls(file,signal)});
  const secret="test-seek-secret".repeat(3), server=createStreamingServer({pool,catalogue:new Set(["sample"]),secret});
  server.listen(0,"127.0.0.1");await once(server,"listening");
  t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));await pool.close();await rm(dir,{recursive:true,force:true});});
  const base=`http://127.0.0.1:${server.address().port}/hls/sample/`, headers={Authorization:"Bearer "+secret};
  const mode=await fetch(base.replace("/hls/sample/","/playback/sample"),{headers});assert.deepEqual(await mode.json(),{mode:"hls",timeline:"seekable"});
  const r=await fetch(base+"index.m3u8",{headers});assert.equal(r.status,200);assert.match(await r.text(),/v1\.m3u8/);
  const p=await fetch(base+"v0.m3u8",{headers});assert.equal(p.status,200);
  const pl=await p.text();assert.match(pl,/#EXT-X-PLAYLIST-TYPE:VOD/);assert.match(pl,/v0-segment-00012.ts/);
  reads.length=0;
  // Request minute-tail window without requesting any earlier segments.
  const segment=await fetch(base+"v0-segment-00012.ts",{headers});assert.equal(segment.status,200);
  const low=Buffer.from(await segment.arrayBuffer());assert.ok(low.length>1000);
  assert.ok(reads.some(range=>range.start>size/2),"input reader was asked for a far-away byte range");
  const out=path.join(dir,"check.ts");await writeFile(out,low);
  const metadata=JSON.parse(execFileSync("ffprobe",["-v","error","-show_entries","stream=width,height:format=duration","-of","json",out],{encoding:"utf8"}));
  assert.equal(metadata.streams[0].height,240);assert.ok(Number(metadata.format.duration)>3.8);
  const pixel=execFileSync("ffmpeg",["-v","error","-i",out,"-frames:v","1","-vf","scale=1:1","-pix_fmt","rgb24","-f","rawvideo","pipe:1"]);
  assert.ok(pixel[0]>180 && pixel[1]<60 && pixel[2]<60,"seek must decode the red tail, not the earlier test pattern");
  const before=reads.length;
  const repeated=await fetch(base+"v0-segment-00012.ts",{headers});assert.deepEqual(Buffer.from(await repeated.arrayBuffer()),low);assert.equal(reads.length,before);
  const high=await fetch(base+"v1-segment-00012.ts",{headers});assert.equal(high.status,200);
  await writeFile(out,Buffer.from(await high.arrayBuffer()));
  assert.match(execFileSync("ffprobe",["-v","error","-show_entries","stream=height","-of","csv=p=0",out],{encoding:"utf8"}),/360/);
  assert.equal((await fetch(base+"v0-segment-99999.ts",{headers})).status,404);
  assert.equal((await fetch(base+"v0-segment-00012.ts")).status,401);
});

test("rejects non-video and unsupported file formats rather than advertising a seekable timeline",async()=>{
  await assert.rejects(startSeekableHls({name:"https://example.test/unknown.avi"},new AbortController().signal),/Unsupported/);
});

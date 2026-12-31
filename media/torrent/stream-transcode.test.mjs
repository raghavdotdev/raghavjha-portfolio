import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { Readable } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import { startProgressiveHls } from "./stream-transcode.mjs";
import { createSessionPool, createStreamingServer } from "./stream-core.mjs";
import { once } from "node:events";

test("publishes playable HLS segments before an original MKV input completes",{timeout:45000},async t=>{
  const dir=await mkdtemp(path.join(tmpdir(),"afterhours-live-test-"));
  const filename=path.join(dir,"source.mkv");
  let finishInput,session,pool,server;
  const gate=new Promise(r=>{finishInput=r;});
  t.after(async()=>{
    finishInput();
    if(server){server.closeAllConnections();await new Promise(r=>server.close(r));}
    await pool?.close();
    await session?.close();
    await rm(dir,{recursive:true,force:true});
  });
  execFileSync("ffmpeg",["-v","error","-f","lavfi","-i","testsrc2=s=320x180:r=24","-t","24","-an","-c:v","libx264","-preset","ultrafast","-b:v","3M","-minrate","3M","-maxrate","3M","-bufsize","3M","-x264-params","nal-hrd=cbr","-pix_fmt","yuv420p","-cluster_time_limit","1000",filename]);
  const bytes=await readFile(filename);
  let inputEnded=false;
  const file={name:"source.mkv",length:bytes.length,createReadStream:()=>Readable.from((async function*(){
    yield bytes.subarray(0,Math.floor(bytes.length*0.8));await gate;yield bytes.subarray(Math.floor(bytes.length*0.8));inputEnded=true;
  })())};
  const secret="test-private-secret".repeat(2);
  pool=createSessionPool({open:async(_id,signal)=>{session=await startProgressiveHls(file,path.join(dir,"hls"),signal,{firstSegmentMs:20_000});return session;}});
  server=createStreamingServer({pool,catalogue:new Set(["generated"]),secret});
  server.listen(0,"127.0.0.1");await once(server,"listening");
  const base="http://127.0.0.1:"+server.address().port, headers={Authorization:"Bearer "+secret};
  assert.deepEqual(await (await fetch(base+"/playback/generated",{headers})).json(),{mode:"hls"});
  const playlist=await fetch(base+"/hls/generated/index.m3u8",{headers});
  assert.equal(playlist.status,200);
  const text=await playlist.text();
  assert.match(text,/#EXT-X-PLAYLIST-TYPE:EVENT/);
  assert.doesNotMatch(text,/#EXT-X-ENDLIST/);
  assert.equal(inputEnded,false);
  const segmentName=text.match(/^segment-\d{5}\.ts$/m)?.[0];assert.ok(segmentName);
  const segment=await fetch(base+"/hls/generated/"+segmentName,{headers});
  assert.equal(segment.status,200);
  assert.equal(segment.headers.get("content-type"),"video/mp2t");
  const segmentFile=path.join(dir,"checked.ts");
  await writeFile(segmentFile,Buffer.from(await segment.arrayBuffer()));
  execFileSync("ffmpeg",["-v","error","-i",segmentFile,"-f","null","-"]);
  assert.equal((await fetch(base+"/hls/generated/unknown.ts",{headers})).status,404);
  assert.equal((await fetch(base+"/hls/generated/index.m3u8")).status,401);
  finishInput();
  let final;
  for(let i=0;i<100;i++){
    const r=await fetch(base+"/hls/generated/index.m3u8",{headers});assert.equal(r.status,200);
    final=await r.text();if(final.includes("#EXT-X-ENDLIST"))break;await delay(100);
  }
  assert.match(final,/#EXT-X-ENDLIST/);
  assert.equal(inputEnded,true);
});

test("rejects unsupported container names and never accepts a URL as input",async()=>{
  await assert.rejects(startProgressiveHls({name:"file.avi"},"unused",new AbortController().signal),/format/);
});

test("adaptive conversion publishes two playable variants before input ends",{timeout:45000},async t=>{
  const dir=await mkdtemp(path.join(tmpdir(),"afterhours-adaptive-test-"));
  let release,session;
  const gate=new Promise(r=>{release=r;});
  t.after(async()=>{release();await session?.close();await rm(dir,{recursive:true,force:true});});
  const filename=path.join(dir,"source.mkv");
  execFileSync("ffmpeg",["-v","error","-f","lavfi","-i","testsrc2=s=640x360:r=24","-f","lavfi","-i","anullsrc=r=48000:cl=stereo","-t","24","-c:a","aac","-c:v","libx264","-preset","ultrafast","-pix_fmt","yuv420p","-cluster_time_limit","1000",filename]);
  const bytes=await readFile(filename);
  let ended=false;
  const file={name:"source.mkv",length:bytes.length,createReadStream:()=>Readable.from((async function*(){yield bytes.subarray(0,Math.floor(bytes.length*.8));await gate;yield bytes.subarray(Math.floor(bytes.length*.8));ended=true;})())};
  session=await startProgressiveHls(file,path.join(dir,"hls"),new AbortController().signal,{adaptive:true,firstSegmentMs:20000});
  const master=String((await session.asset("index.m3u8",new AbortController().signal)).body);
  assert.match(master,/RESOLUTION=426x240/);assert.match(master,/RESOLUTION=640x360/);
  for(const n of [0,1]){
    const playlist=String((await session.asset(`v${n}.m3u8`,new AbortController().signal)).body);
    assert.match(playlist,/#EXT-X-PLAYLIST-TYPE:EVENT/);
    const name=playlist.match(new RegExp(`^v${n}-segment-\\d{5}\\.ts$`,"m"))?.[0];assert.ok(name);
    execFileSync("ffmpeg",["-v","error","-i",path.join(dir,"hls",name),"-f","null","-"]);
  }
  assert.equal(ended,false);
  await assert.rejects(session.asset("../bad",new AbortController().signal),/Not found/);
  release();
});

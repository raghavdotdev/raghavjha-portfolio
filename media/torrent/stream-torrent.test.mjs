import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import WebTorrent from "webtorrent";
import { openReviewedStream } from "./stream-torrent.mjs";
import { createSessionPool, createStreamingServer } from "./stream-core.mjs";
import { licensedStreamEditions, streamEditionMagnet } from "./stream-editions.mjs";

test("streams a generated MP4 through the real engine and private range server using only a loopback peer",{timeout:40_000},async t=>{
  const dir=await mkdtemp(path.join(tmpdir(),"afterhours-progressive-test-"));
  const seeder=new WebTorrent({dht:false,tracker:false,lsd:false,natUpnp:false,natPmp:false,utp:false,webSeeds:false,utPex:false});
  let pool,server;
  t.after(async()=>{
    if(server) {server.closeAllConnections();await new Promise(r=>server.close(r));}
    await pool?.close();
    await new Promise(r=>seeder.destroy(r));
    await rm(dir,{recursive:true,force:true});
  });
  const filename=path.join(dir,"sample.mp4");
  execFileSync("ffmpeg",["-v","error","-f","lavfi","-i","testsrc2=s=640x360:r=24","-t","12","-an","-c:v","libx264","-preset","ultrafast","-b:v","4M","-minrate","4M","-maxrate","4M","-bufsize","4M","-x264-params","nal-hrd=cbr","-pix_fmt","yuv420p","-movflags","+faststart",filename]);
  const bytes=await readFile(filename);
  assert.ok(bytes.length>2_000_000);
  const torrent=await new Promise((resolve,reject)=>{
    seeder.once("error",reject);
    seeder.seed(filename,{announce:[],private:true},resolve);
  });
  const secret="private-loopback-test".repeat(2);
  const grantPath=path.join(dir,"grants.json");
  await writeFile(grantPath,JSON.stringify([{title:"Generated fixture",year:2026,license:"Owner permission",attribution:"Generated test",rightsConfirmed:true,
    infoHash:torrent.infoHash,identity:{type:"movie",imdbId:"tt1234567"},file:{path:torrent.files[0].path,length:bytes.length,index:0}}]));
  const [grant]=licensedStreamEditions(grantPath);
  assert.ok(grant);
  const lookup=id=>licensedStreamEditions(grantPath).find(item=>item.id===id);
  pool=createSessionPool({open:(id,signal)=>{
    const item=lookup(id);
    assert.ok(item);
    return openReviewedStream(streamEditionMagnet(item),signal,{localPeer:"127.0.0.1:"+seeder.torrentPort,reviewedFile:item.file});
  }});
  server=createStreamingServer({pool,catalogue:{has:id=>!!lookup(id)},secret});
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  const url="http://127.0.0.1:"+server.address().port+"/video/"+grant.id;
  for (const offset of [0,bytes.length-2048,1024]) {
    const r=await fetch(url,{headers:{Authorization:"Bearer "+secret,Range:`bytes=${offset}-${offset+1023}`}});
    assert.equal(r.status,206);
    assert.equal(r.headers.get("content-range"),`bytes ${offset}-${offset+1023}/${bytes.length}`);
    assert.deepEqual(Buffer.from(await r.arrayBuffer()),bytes.subarray(offset,offset+1024));
  }
  await writeFile(grantPath,"[]");
  assert.equal((await fetch(url,{headers:{Authorization:"Bearer "+secret}})).status,404);
});

test("selects the live HLS conversion path for a reviewed test MKV from a loopback-only peer",{timeout:40_000},async t=>{
  const dir=await mkdtemp(path.join(tmpdir(),"afterhours-progressive-mkv-"));
  const seeder=new WebTorrent({dht:false,tracker:false,lsd:false,natUpnp:false,natPmp:false,utp:false,webSeeds:false,utPex:false});
  const abort=new AbortController();
  let session;
  t.after(async()=>{abort.abort();await session?.close();await new Promise(r=>seeder.destroy(r));await rm(dir,{recursive:true,force:true});});
  const filename=path.join(dir,"sample.mkv");
  execFileSync("ffmpeg",["-v","error","-f","lavfi","-i","testsrc2=s=320x180:r=15","-t","8","-an","-c:v","libx264","-preset","ultrafast","-pix_fmt","yuv420p",filename]);
  const torrent=await new Promise((resolve,reject)=>{seeder.once("error",reject);seeder.seed(filename,{announce:[],private:true},resolve);});
  session=await openReviewedStream(torrent.torrentFile,abort.signal,{localPeer:"127.0.0.1:"+seeder.torrentPort,transcode:true});
  assert.equal(session.mode,"hls");
  const playlist=await session.asset("index.m3u8",abort.signal);
  assert.match(playlist.body.toString(),/#EXTM3U/);
  assert.match(playlist.body.toString(),/v0\.m3u8/);
  for(const variant of ["v0","v1"]){
    const media=await session.asset(variant+".m3u8",abort.signal);
    assert.match(media.body.toString(),new RegExp(variant+"-segment-00000\\.ts"));
  }
});

test("indexed on-demand HLS works through the real WebTorrent file reader",{timeout:45000},async t=>{
  const dir=await mkdtemp(path.join(tmpdir(),"afterhours-indexed-torrent-"));
  const seeder=new WebTorrent({dht:false,tracker:false,lsd:false,natUpnp:false,natPmp:false,utp:false,webSeeds:false,utPex:false});
  const abort=new AbortController();let session;
  t.after(async()=>{abort.abort();await session?.close();await new Promise(r=>seeder.destroy(r));await rm(dir,{recursive:true,force:true});});
  const filename=path.join(dir,"indexed.mkv");
  execFileSync("ffmpeg",["-v","error","-f","lavfi","-i","testsrc2=s=640x360:r=24","-t","28","-an","-c:v","libx264","-preset","ultrafast","-g","48","-b:v","2M","-pix_fmt","yuv420p",filename]);
  const torrent=await new Promise((resolve,reject)=>{seeder.once("error",reject);seeder.seed(filename,{announce:[],private:true},resolve);});
  session=await openReviewedStream(torrent.torrentFile,abort.signal,{localPeer:"127.0.0.1:"+seeder.torrentPort,transcode:true,seekable:true});
  assert.equal(session.timeline,"seekable");
  const playlist=await session.asset("v0.m3u8",abort.signal);
  assert.match(playlist.body.toString(),/#EXT-X-ENDLIST/);
  const segment=await session.asset("v0-segment-00005.ts",abort.signal);
  assert.equal(segment.type,"video/mp2t");
  assert.ok(segment.length>1000);
});

test("checks exact reviewed path, length and metadata index on a real multi-video torrent",{timeout:40000},async t=>{
  const {mkdir}=await import("node:fs/promises");
  const dir=await mkdtemp(path.join(tmpdir(),"afterhours-reviewed-multi-"));
  const source=path.join(dir,"owned");await mkdir(source);
  const seeder=new WebTorrent({dht:false,tracker:false,lsd:false,natUpnp:false,natPmp:false,utp:false,webSeeds:false,utPex:false});
  const abort=new AbortController();let session;
  t.after(async()=>{abort.abort();await session?.close();await new Promise(r=>seeder.destroy(r));await rm(dir,{recursive:true,force:true});});
  for(const [file,color] of [["a.mp4","red"],["b.mp4","blue"]]) execFileSync("ffmpeg",["-v","error","-f","lavfi","-i",`color=${color}:s=320x180:r=15`,"-t","2","-an","-c:v","libx264","-movflags","+faststart","-pix_fmt","yuv420p",path.join(source,file)]);
  const torrent=await new Promise((resolve,reject)=>{seeder.once("error",reject);seeder.seed(source,{announce:[],private:true},resolve);});
  const index=torrent.files.findIndex(f=>f.name==="b.mp4"),file=torrent.files[index];
  assert.ok(index>=0);assert.equal(torrent.files.length,2);
  const bytes=await readFile(path.join(source,"b.mp4"));
  const pin={path:file.path,length:file.length,index};
  const options={localPeer:"127.0.0.1:"+seeder.torrentPort,reviewedFile:pin};
  session=await openReviewedStream(torrent.torrentFile,abort.signal,options);
  assert.equal(session.fileIndex,index);assert.equal(session.mode,"mp4");
  const received=[];for await(const chunk of session.read({start:0,end:bytes.length-1}))received.push(chunk);
  assert.deepEqual(Buffer.concat(received),bytes);
  await session.close();session=undefined;
  await assert.rejects(openReviewedStream(torrent.torrentFile,abort.signal,{...options,reviewedFile:{...pin,index:1-index}}),e=>e.status===409);
  await assert.rejects(openReviewedStream(torrent.torrentFile,abort.signal,{...options,reviewedFile:undefined}),e=>e.status===409);
});
test("missing peer metadata returns retryable timeout rather than unsupported codec",{timeout:10000},async()=>{
  await assert.rejects(openReviewedStream("magnet:?xt=urn:btih:"+"a".repeat(40),new AbortController().signal,{localPeer:"127.0.0.1:1",metadataTimeoutMs:300}),e=>e.status===504);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { Readable } from "node:stream";
import { createSessionPool, createStreamingServer, parseRange } from "./stream-core.mjs";

test("validates normal, open and suffix byte ranges and rejects invalid ranges", () => {
  assert.deepEqual(parseRange(undefined,10),{start:0,end:9,partial:false});
  assert.deepEqual(parseRange("bytes=2-5",10),{start:2,end:5,partial:true});
  assert.deepEqual(parseRange("bytes=5-",10),{start:5,end:9,partial:true});
  assert.deepEqual(parseRange("bytes=-3",10),{start:7,end:9,partial:true});
  assert.deepEqual(parseRange("bytes=0-99",10),{start:0,end:9,partial:true});
  for (const value of ["bytes=-0","bytes=10-","bytes=8-3","bytes=0-1,3-4","bytes=999999999999999999-","abc","bytes=-"]) assert.equal(parseRange(value,10),null);
});

test("shares concurrent sessions, caps work, releases idle resources, and closes on stop",async () => {
  let opens=0, closes=0, now=0;
  const pool=createSessionPool({open:async()=>{ opens++; return {close:async()=>{ closes++; }}; },maxSessions:1,maxReaders:2,idleMs:10,now:()=>now});
  try {
    const [a,b]=await Promise.all([pool.acquire("film"),pool.acquire("film")]);
    assert.equal(a.session,b.session);
    assert.equal(opens,1);
    await assert.rejects(pool.acquire("film"),/busy/);
    await assert.rejects(pool.acquire("other"),/capacity/);
    a.release(); a.release(); b.release();
    now=11; await pool.sweep();
    assert.equal(closes,1);
    const c=await pool.acquire("other"); c.release();
    assert.equal(opens,2);
  } finally { await pool.close(); }
  assert.equal(closes,2);
  await assert.rejects(pool.acquire("film"),/stopped/);
});

test("failed sessions can retry and hard lifetime aborts active readers",async () => {
  let attempt=0,now=0;
  const pool=createSessionPool({open:async()=>{ if (++attempt===1) throw new Error("offline"); return {close:async()=>{}}; },lifetimeMs:100,now:()=>now});
  try {
    await assert.rejects(pool.acquire("film"),/offline/);
    const lease=await pool.acquire("film");
    now=100; await pool.sweep();
    assert.equal(lease.signal.aborted,true);
    lease.release();
  } finally { await pool.close(); }
});

test("internal gateway authenticates and supports seeking without reading the full file",async t=>{
  const secret="x".repeat(32), video=Buffer.from("0123456789");
  let reads=0,opens=0;
  const pool=createSessionPool({open:async()=>{opens++;return {length:video.length,contentType:"video/mp4",fileIndex:2,read:({start,end})=>{reads++;return Readable.from([video.subarray(start,end+1)]);},close:async()=>{}};}});
  const server=createStreamingServer({pool,catalogue:new Set(["reviewed"]),secret});
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await pool.close();});
  const origin="http://127.0.0.1:"+server.address().port;
  const headers={Authorization:"Bearer "+secret};
  const response=async (p,init)=>{const r=await fetch(origin+p,init);return {status:r.status,headers:r.headers,body:await r.text()};};
  assert.equal((await response("/video/reviewed")).status,401);
  assert.equal((await response("/video/unreviewed",{headers})).status,404);
  assert.equal((await response("/video/reviewed?url=arbitrary",{headers})).status,404);
  assert.equal((await response("/video/reviewed",{method:"POST",headers})).status,405);
  assert.equal(opens,0);
  const prepared=await response("/playback/reviewed",{headers});
  assert.equal(prepared.status,200);assert.deepEqual(JSON.parse(prepared.body),{mode:"mp4",fileIndex:2});assert.equal(opens,1);assert.equal(reads,0);
  const head=await response("/video/reviewed",{method:"HEAD",headers});
  assert.equal(head.status,200); assert.equal(head.headers.get("content-length"),"10"); assert.equal(reads,0);
  const part=await response("/video/reviewed",{headers:{...headers,Range:"bytes=3-6"}});
  assert.equal(part.status,206); assert.equal(part.body,"3456"); assert.equal(part.headers.get("content-range"),"bytes 3-6/10");
  const invalid=await response("/video/reviewed",{headers:{...headers,Range:"bytes=90-"}});
  assert.equal(invalid.status,416);assert.equal(invalid.headers.get("content-range"),"bytes */10");
  assert.equal(reads,1);
  const next=await response("/video/reviewed",{headers:{...headers,Range:"bytes=-2"}});
  assert.equal(next.body,"89");assert.equal(opens,1);assert.equal(reads,2);
  const full=await response("/video/reviewed",{headers});
  assert.equal(full.status,200);assert.equal(full.body,"0123456789");
});


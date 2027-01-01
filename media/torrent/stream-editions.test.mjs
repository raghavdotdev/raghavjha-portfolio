import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseStreamEditions, licensedStreamEditions, streamEdition, streamEditionIdentity, streamEditionMagnet } from "./stream-editions.mjs";

const fixture = {title:"Synthetic owner video",year:2026,license:"Owner permission",attribution:"Local test fixture",
  rightsConfirmed:true,infoHash:"a".repeat(40),identity:{type:"series",imdbId:"tt1234567",season:1,episode:2},
  file:{path:"example/e02.mp4",length:1234,index:1}};
const parse = (...records) => parseStreamEditions(JSON.stringify(records));
test("licensed grants pin exact identity and file, independent of provider", () => {
  const [item]=parse(fixture);
  assert.match(item.id,/^licensed-[a-f0-9]{64}$/);
  assert.deepEqual(streamEditionIdentity(item),fixture.identity);
  assert.deepEqual(item.file,fixture.file);
  assert.notEqual(parse({...fixture,file:{...fixture.file,index:2}})[0].id,item.id);
  assert.notEqual(parse({...fixture,identity:{...fixture.identity,episode:3}})[0].id,item.id);
  assert.equal(parse({...fixture,title:"Renamed fixture"})[0].id,item.id);
  assert.match(streamEditionMagnet(item),/^magnet:\?xt=urn:btih:a{40}&tr=/);
});
test("never grants malformed, unconfirmed, duplicate or unpinned editions", () => {
  for (const bad of [{...fixture,rightsConfirmed:false},{...fixture,file:undefined},
    {...fixture,file:{...fixture.file,path:"../e02.mp4"}},{...fixture,file:{...fixture.file,index:-1}},
    {...fixture,infoHash:"not-a-hash"},{...fixture,identity:{...fixture.identity,episode:0}}]) assert.deepEqual(parse(fixture,bad),[]);
  assert.deepEqual(parse(fixture,fixture),[]);
  assert.deepEqual(parseStreamEditions("not JSON"),[]);
});
test("runtime registry loads local grant changes and revokes removed records", async () => {
  const dir=await mkdtemp(path.join(tmpdir(),"ah-grants-"));
  const file=path.join(dir,"grants.json"), old=process.env.AFTERHOURS_LICENSED_EDITIONS_FILE;
  try {
    process.env.AFTERHOURS_LICENSED_EDITIONS_FILE=file;
    await writeFile(file,JSON.stringify([fixture]));
    const [item]=licensedStreamEditions(file);
    assert.equal(streamEdition(item.id).id,item.id);
    await writeFile(file,"[]");
    assert.equal(streamEdition(item.id),undefined);
    assert.equal(streamEdition("sintel").id,"sintel");
  } finally {
    if(old===undefined) delete process.env.AFTERHOURS_LICENSED_EDITIONS_FILE; else process.env.AFTERHOURS_LICENSED_EDITIONS_FILE=old;
    await rm(dir,{recursive:true,force:true});
  }
});

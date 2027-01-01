import test from "node:test";
import assert from "node:assert/strict";
import {editionPublication} from "./edition-publication.mjs";
const item={id:"licensed-"+"a".repeat(64),title:"Authorized fixture",year:2020,license:"Owned",attribution:"Fixture",tmdbId:123,identity:{type:"series",imdbId:"tt1234567",season:1,episode:2},infoHash:"b".repeat(40),file:{path:"private.mp4",index:2,length:123}};
test("publishes only reviewed edition metadata, preserving episode identity",()=>{
  assert.deepEqual(editionPublication(item,true),{id:item.id,title:item.title,year:2020,license:"Owned",attribution:"Fixture",active:true,tmdb_id:123,media_type:"tv",season_number:1,episode_number:2});
  assert.equal(editionPublication(item).active,false);
  assert.equal(JSON.stringify(editionPublication(item,true)).includes(item.infoHash),false);
  assert.equal(JSON.stringify(editionPublication(item,true)).includes(item.file.path),false);
});
test("rejects unknown editions and activation without a verified TMDB identity",()=>{
  assert.throws(()=>editionPublication(null,true));
  assert.throws(()=>editionPublication({...item,id:"unverified"},true));
  assert.throws(()=>editionPublication({...item,tmdbId:null},true));
});

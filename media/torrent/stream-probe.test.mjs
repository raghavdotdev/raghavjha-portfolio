import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { probeMp4 } from "./stream-probe.mjs";

test("checks generated silent MP4 before direct playback and rejects unsupported extensions",async t=>{
  const dir=await mkdtemp(path.join(tmpdir(),"afterhours-probe-test-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const filename=path.join(dir,"sample.mp4");
  execFileSync("ffmpeg",["-v","error","-f","lavfi","-i","color=c=blue:s=160x90:r=10","-t","1","-an","-c:v","libx264","-pix_fmt","yuv420p","-movflags","+faststart",filename]);
  const file={name:"sample.mp4",length:(await stat(filename)).size,createReadStream:range=>createReadStream(filename,range)};
  assert.equal(await probeMp4(file,new AbortController().signal),true);
  assert.equal(await probeMp4({...file,name:"sample.mkv"},new AbortController().signal),false);
  const other=path.join(dir,"other.mp4");
  execFileSync("ffmpeg",["-v","error","-f","lavfi","-i","color=c=blue:s=160x90:r=10","-t","1","-an","-c:v","mpeg4","-movflags","+faststart",other]);
  assert.equal(await probeMp4({name:"other.mp4",length:(await stat(other)).size,createReadStream:range=>createReadStream(other,range)},new AbortController().signal),false);
});

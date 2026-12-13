import {execFileSync} from "node:child_process";
import {readdirSync,statSync} from "node:fs";
import assert from "node:assert/strict";
import {films,readGuides} from "./edition.mjs";
const all=films(readGuides());
const selected=process.argv[2]?all.filter(g=>g.slug===process.argv[2]):all;
assert.ok(selected.length,"Unknown film");
for(const collection of new Set(all.map(f=>f.collection))){
  const dir="public/examples/journal/"+collection;
  const slugs=all.filter(f=>f.collection===collection).map(f=>f.slug);
  assert.equal(new Set(slugs).size,slugs.length);
  if(!process.argv[2])assert.deepEqual(readdirSync(dir).sort(),slugs.flatMap(s=>[s+".webp",s+"-thumb.webp",s+".mp4"]).sort());
}
for(const {slug,shots:beats,collection} of selected){
  const dir="public/examples/journal/"+collection;
  const file=dir+"/"+slug+".mp4";
  const probe=JSON.parse(execFileSync("ffprobe",["-v","error","-show_streams","-of","json",file],{timeout:15000,windowsHide:true}));
  const [v,a]=probe.streams;
  assert.deepEqual([v.codec_name,v.width,v.height,v.pix_fmt,v.r_frame_rate,Number(v.nb_frames),a.codec_name],
    ["h264",1280,720,"yuv420p","30/1",beats.length*150,"aac"]);
  assert.ok(Math.abs(Number(a.duration)-Number(v.duration))<0.08);
  assert.ok(statSync(file).size<3000000);
  assert.ok(statSync(dir+"/"+slug+".webp").size<180000);
  assert.ok(statSync(dir+"/"+slug+"-thumb.webp").size<50000);
  // Decode every frame. Missing or corrupt packets fail the check.
  execFileSync("ffmpeg",["-v","error","-xerror","-hwaccel","none","-threads","3","-i",file,"-f","null","-"],
    {timeout:60000,windowsHide:true});
  console.log(slug, v.nb_frames, "frames, decoded video and audio");
}

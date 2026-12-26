import {execFileSync} from "node:child_process";
import {basename} from "node:path";
import {readdirSync,statSync} from "node:fs";
import assert from "node:assert/strict";
import {files,films,isStudio,loops,readGuides} from "./edition.mjs";
// One film is checked alone, so an unfinished neighbour does not block it.
const all=films(readGuides().filter(g=>!process.argv[2]||g.slug===process.argv[2]));
const selected=process.argv[2]?all.filter(g=>g.slug===process.argv[2]):all;
assert.ok(selected.length,"Unknown film");
for(const collection of new Set(all.map(f=>f.collection))){
  const dir="public/examples/journal/"+collection;
  const slugs=all.filter(f=>f.collection===collection).map(f=>f.slug);
  assert.equal(new Set(slugs).size,slugs.length);
  if(!process.argv[2])assert.deepEqual(readdirSync(dir).sort(),all.filter(f=>f.collection===collection).flatMap(f=>files(f).map(file=>basename(file))).sort());
}
const probe=file=>JSON.parse(execFileSync("ffprobe",["-v","error","-show_streams","-of","json",file],{timeout:15000,windowsHide:true})).streams;
// Decode every frame. Missing or corrupt packets fail the check.
const decode=file=>execFileSync("ffmpeg",["-v","error","-xerror","-hwaccel","none","-threads","3","-i",file,"-f","null","-"],{timeout:60000,windowsHide:true});
// Silent studio films: size on screen, longest and shortest run in frames, bytes.
const STUDIO=[[/-phone\.mp4$/,864,1080,300,900,3e6],[/-\d\.mp4$/,1200,900,45,240,9e5],[/\.mp4$/,1920,1080,300,900,4e6]];
function verifyStudio(film){
  for(const file of files(film)){
    if(file.endsWith(".webp")){assert.ok(statSync(file).size<(/-(before|after)\.webp$/.test(file)?500000:220000),file+" is too heavy");continue;}
    const [,w,h,least,most,bytes]=STUDIO.find(([name])=>name.test(file)),streams=probe(file),v=streams[0];
    const heard=Boolean(film.sound)&&!/-\d\.mp4$/.test(file);
    assert.deepEqual(streams.map(s=>s.codec_type),heard?["video","audio"]:["video"],file);
    assert.deepEqual([v.codec_name,v.width,v.height,v.pix_fmt,v.r_frame_rate],["h264",w,h,"yuv420p","30/1"],file);
    assert.ok(Number(v.nb_frames)>=least&&Number(v.nb_frames)<=most,file+" runs "+v.nb_frames+" frames");
    assert.ok(statSync(file).size<bytes,file+" is too heavy");
    decode(file);
  }
  console.log(film.slug,"studio film, phone film and",loops(film),"loops decoded");
}
for(const film of selected){
  if(isStudio(film)){verifyStudio(film);continue;}
  const {slug,shots:beats,collection}=film;
  const dir="public/examples/journal/"+collection;
  const file=dir+"/"+slug+".mp4";
  const [v,a]=probe(file);
  assert.deepEqual([v.codec_name,v.width,v.height,v.pix_fmt,v.r_frame_rate,Number(v.nb_frames),a.codec_name],
    ["h264",1280,720,"yuv420p","30/1",beats.length*150,"aac"]);
  assert.ok(Math.abs(Number(a.duration)-Number(v.duration))<0.08);
  assert.ok(statSync(file).size<3000000);
  assert.ok(statSync(dir+"/"+slug+".webp").size<180000);
  assert.ok(statSync(dir+"/"+slug+"-thumb.webp").size<50000);
  decode(file);
  console.log(slug, v.nb_frames, "frames, decoded video and audio");
}

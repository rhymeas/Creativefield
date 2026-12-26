import {existsSync,readFileSync,writeFileSync,mkdirSync} from "node:fs";
import {join} from "node:path";
import {refresh} from "./refresh.mjs";
import {tmpRoot} from "../../server/paths";
import {gaps,inventory} from "./catalogue";
import {readGuides,registry,indexFile,films,files,isStudio} from "./edition.mjs";

const prepare=process.argv.includes("--prepare");
const guides=readGuides(),features=inventory(),missing=gaps(features,guides);
if(missing.length){
  for(const [key,label] of missing){
    console.error("Journal coverage missing",key,label);
    if(!prepare)continue;
    const dir=join(tmpRoot(),"journal-briefs");
    mkdirSync(dir,{recursive:true});
    const slug=key.toLowerCase().replace(/[^a-z0-9-]+/g,"-");
    const file=join(dir,slug+".json");
    if(!existsSync(file))writeFileSync(file,JSON.stringify({slug,covers:[key],order:guides.length+1,area:key.split(".")[0],
      title:label,lead:"",date:"",steps:Array.from({length:3},()=>({title:"",text:""})),check:"",example:"",alt:""},null,2)+"\n",{flag:"wx"});
    console.error("Topic brief",file);
  }
  throw Error("Add the feature to its guide or complete the brief. Run npm run journal:prepare before release.");
}
const all=films(guides);
const listing=registry(guides);
const stored=existsSync(indexFile)?readFileSync(indexFile,"utf8").replace(/\r\n/g,"\n"):"";
if(listing!==stored){
  if(!prepare)throw Error("Journal index changed. Run npm run journal:prepare");
  writeFileSync(indexFile,listing);
}
await refresh(all,prepare);
const {JOURNAL}=await import("../../src/team/journal/index");
// The archive predates the film format. New articles cannot bypass the guide or Field Note builder.
const archive=new Set([
  "ideogram-light","characters","film-studio","layers-and-materials","create-video","own-add-ons",
  "views-frames-sound","local-image-model-bakeoff","canvas-mode","film-studio-simple-chat",
  "miniature-film-set","the-last-crossing","maya-heist","film-studio-effects",
]);
const published=new Set(all.map(f=>f.slug));
for(const article of JOURNAL){
  if(!published.has(article.slug)&&!archive.has(article.slug))throw Error("Article has no film recipe: "+article.slug);
}
for(const film of all){
  const matches=JOURNAL.filter(post=>post.slug===film.slug);
  const post=matches[0];
  const [video,poster,thumb]=files(film).map((s:string)=>s.slice("public".length));
  if(isStudio(film)){
    const shown=new Set((post?.blocks??[]).flatMap(b=>b.kind==="figure"?[b.src,b.video,b.phone?.src,b.phone?.video]:
      b.kind==="steps"?b.items.flatMap(i=>[i.media?.src,i.media?.video]):b.kind==="compare"?[b.before,b.after]:[]));
    const lost=files(film).map((s:string)=>s.slice("public".length)).filter((s:string)=>s!==thumb&&!shown.has(s));
    if(matches.length!==1||post.thumb!==thumb||lost.length)throw Error("Incomplete article: "+film.slug+" "+lost);
    continue;
  }
  if(matches.length!==1||post.thumb!==thumb||!post.blocks.some(b=>b.kind==="figure"&&b.video===video&&b.src===poster&&b.film&&b.alt&&b.caption)
    ||post.blocks.filter(b=>b.kind==="text").length<3)throw Error("Incomplete article or player: "+film.slug);
}
console.log("Journal ready:",features.size,"feature keys,",guides.length,"workspace guides,",all.length,"films.");

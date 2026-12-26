import {existsSync,readFileSync,writeFileSync} from "node:fs";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {createHash} from "node:crypto";
import {files,isStudio,receiptFile,fingerprint,received} from "./edition.mjs";

async function run(script,slug,timeout){
  const child=spawn(process.execPath,["scripts/journal-films/"+script+".mjs",slug],{stdio:"inherit",timeout,windowsHide:true});
  const [code]=await once(child,"close");
  if(code!==0)throw Error(script+" failed for "+slug);
}

const readReceipts=()=>existsSync(receiptFile)?JSON.parse(readFileSync(receiptFile,"utf8")):{};
/** Draws one film, decodes everything it wrote and only then signs for it. */
async function finish(film){
  const recipe=fingerprint(film);
  await run(isStudio(film)?"studio/render":"render",film.slug,isStudio(film)?1800000:240000);
  await run("verify",film.slug,120000);
  const receipt=readReceipts(); // read again: another film may have been signed meanwhile
  receipt[film.slug]={recipe,outputs:files(film).map(file=>createHash("sha256").update(readFileSync(file)).digest("hex"))};
  writeFileSync(receiptFile,JSON.stringify(receipt,null,2)+"\n");
}

export async function refresh(all,prepare,only){
  const receipt=readReceipts();
  const stale=all.filter(f=>only?f.slug===only:!received(f,receipt));
  if(only&&!stale.length)throw Error("Unknown film "+only);
  if(!prepare&&stale.length)throw Error("Missing or stale journal media. Run npm run journal:prepare for "+stale.map(f=>f.slug).join(", "));
  if(!stale.length)return;
  // One writer records a film only after both streams have decoded and its budget passed.
  // Stop queuing on failure. Completed films survive an interrupted edition.
  let failure;
  async function worker(){
    while(!failure&&stale.length){
      const film=stale.shift();
      try{
        await finish(film);
      }catch(error){failure=error}
    }
  }
  const concurrency=process.env.JOURNAL_RENDER_JOBS==="2"?2:1;
  await Promise.all(Array.from({length:concurrency},worker));
  if(failure)throw failure;
}

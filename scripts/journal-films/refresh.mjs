import {existsSync,readFileSync,writeFileSync} from "node:fs";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {createHash} from "node:crypto";
import {files,receiptFile,fingerprint,received} from "./edition.mjs";

async function run(script,slug,timeout){
  const child=spawn(process.execPath,["scripts/journal-films/"+script+".mjs",slug],{stdio:"inherit",timeout,windowsHide:true});
  const [code]=await once(child,"close");
  if(code!==0)throw Error(script+" failed for "+slug);
}

export async function refresh(all,prepare){
  const receipt=existsSync(receiptFile)?JSON.parse(readFileSync(receiptFile,"utf8")):{};
  const stale=all.filter(f=>!received(f,receipt));
  if(!prepare&&stale.length)throw Error("Missing or stale journal media. Run npm run journal:prepare for "+stale.map(f=>f.slug).join(", "));
  if(!stale.length)return;
  // One writer records a film only after both streams have decoded and its budget passed.
  // Stop queuing on failure. Completed films survive an interrupted edition.
  let failure;
  async function worker(){
    while(!failure&&stale.length){
      const film=stale.shift();
      try{
        const recipe=fingerprint(film);
        await run("render",film.slug,240000);
        await run("verify",film.slug,120000);
        receipt[film.slug]={recipe,outputs:files(film).map(file=>createHash("sha256").update(readFileSync(file)).digest("hex"))};
        writeFileSync(receiptFile,JSON.stringify(receipt,null,2)+"\n");
      }catch(error){failure=error}
    }
  }
  const concurrency=process.env.JOURNAL_RENDER_JOBS==="2"?2:1;
  await Promise.all(Array.from({length:concurrency},worker));
  if(failure)throw failure;
}

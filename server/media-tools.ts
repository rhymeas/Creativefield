import {execFile} from "node:child_process";
import {existsSync} from "node:fs";
import path from "node:path";
import {promisify} from "node:util";
import {finishingReadiness} from "./finishing-readiness";
import {mediaToolsDir} from "./paths";

const execute=promisify(execFile);
export async function maskedEditReadiness(){
  return finishingReadiness();
}
/** The one place that finds ffmpeg and ffprobe: the person's FFMPEG_PATH / FFPROBE_PATH, else the pair shipped with
 *  the app, else the PATH (the variable stays unset). Every call site reads the two variables. The shipped folder also
 *  goes to the end of PATH for child processes that call the tools by name. */
export function useMediaTools(env:NodeJS.ProcessEnv=process.env,folder=mediaToolsDir()):void{
  for(const [key,name] of [["FFMPEG_PATH","ffmpeg"],["FFPROBE_PATH","ffprobe"]]){
    if(env[key]?.trim())continue;
    const shipped=path.join(folder,process.platform==="win32"?`${name}.exe`:name);
    if(existsSync(shipped))env[key]=shipped;else delete env[key];
  }
  if(!existsSync(folder))return;
  const key=Object.keys(env).find(name=>name.toUpperCase()==="PATH")??"PATH";
  if(!env[key]?.split(path.delimiter).includes(folder))env[key]=[env[key],folder].filter(Boolean).join(path.delimiter);
}
/** At server start: set the paths once and say in the log when a tool does not answer. */
export function startMediaTools():void{
  useMediaTools();
  void finishingReadiness().then(tools=>{if(tools.state!=="ready")console.warn(`[media] ${tools.instructions}`);}).catch(()=>{});
}
export type MediaToolchain={ffmpegVersion?:string;ffprobeVersion?:string;libx264:boolean};
function versionLine(output:string,tool:string):string|undefined{
  const line=output.split(/\r?\n/).find(l=>l.toLowerCase().startsWith(`${tool} version`))?.trim();
  return line?line.slice(0,200):undefined;
}
/** Bounded toolchain probe shared by strict media pipelines. Versions are first banner lines only. */
export async function mediaToolchain(signal?:AbortSignal):Promise<MediaToolchain>{
  const result:MediaToolchain={libx264:false};
  const ffmpeg=process.env.FFMPEG_PATH??"ffmpeg",ffprobe=process.env.FFPROBE_PATH??"ffprobe";
  try{result.ffmpegVersion=versionLine(String((await execute(ffmpeg,["-hide_banner","-version"],{timeout:5000,maxBuffer:1024*1024,windowsHide:true,signal})).stdout),"ffmpeg");}catch(e){if(signal?.aborted)throw e;}
  if(result.ffmpegVersion)try{result.libx264=/\blibx264\b/.test(String((await execute(ffmpeg,["-hide_banner","-encoders"],{timeout:5000,maxBuffer:1024*1024,windowsHide:true,signal})).stdout));}catch(e){if(signal?.aborted)throw e;}
  try{result.ffprobeVersion=versionLine(String((await execute(ffprobe,["-hide_banner","-version"],{timeout:5000,maxBuffer:1024*1024,windowsHide:true,signal})).stdout),"ffprobe");}catch(e){if(signal?.aborted)throw e;}
  return result;
}

import {execFile} from "node:child_process";
import {mkdtemp} from "node:fs/promises";
import {dirname,join} from "node:path";
import {promisify} from "node:util";
import {ffmpegPath,ffprobePath} from "./audio-processing-validation";
import {EXACT_SWS,hasNvenc} from "./video-toe-hold";
import {removeTree} from "../scripts/remove-folder.mjs";

const execute=promisify(execFile);
/* Only plain local media files: no network protocols, playlists or concat lists inside a file (as openjutsu-flash-timeline.ts). */
const GUARD=["-protocol_whitelist","file,pipe","-format_whitelist","mov,matroska,webm"];
const input=(file:string)=>[...GUARD,"-i",file];

export type SeamAnalysis={shiftFrames:0|1|2;jumpRatio:number;flashScale:number};
export type AudioJoinPlan={gainDb:number;applyRamp:boolean;onsetMs:number;declickMs:number};

const meanLuma=(frame:Uint8Array)=>{
  let sum=0;
  for(let i=0;i<frame.length;i++)sum+=frame[i];
  return frame.length?sum/frame.length:0;
};

/**
 * Compare boundary motion step vs continuation jump (tritant/ComfyUI_MiniMax_H3_Extender seam heuristic).
 * - If predicted continuation frame 0 jumps >1.35x above the recent tail motion step and skipping 1 or 2
 *   early duplicate/stalled continuation frames improves seam continuity by >6%, return shiftFrames = 1|2.
 * - If the kept first frame flashes >5% brighter than both the source end and the following frame while
 *   those neighbors agree, compute flashScale to normalize exposure cleanly.
 */
export function chooseSeamFrameShift(tailFrames:readonly Uint8Array[],headFrames:readonly Uint8Array[]):SeamAnalysis{
  if(tailFrames.length<2||headFrames.length<2)return {shiftFrames:0,jumpRatio:1,flashScale:1};
  const prev=tailFrames[tailFrames.length-2],last=tailFrames[tailFrames.length-1];
  const n=Math.min(prev.length,last.length,headFrames[0].length);
  if(n===0)return {shiftFrames:0,jumpRatio:1,flashScale:1};

  let stepSum=0,err0=0;
  for(let i=0;i<n;i++){
    const pred=Math.max(0,Math.min(255,2*last[i]-prev[i]));
    stepSum+=Math.abs(last[i]-prev[i]);
    err0+=Math.abs(headFrames[0][i]-pred);
  }
  const meanStep=Math.max(1,stepSum/n);
  const mae=(idx:number)=>{
    const f=headFrames[idx];
    let sum=0;
    for(let i=0;i<n;i++){
      const pred=Math.max(0,Math.min(255,2*last[i]-prev[i]));
      sum+=Math.abs(f[i]-pred);
    }
    return sum/n;
  };
  const mae0=err0/n;
  const jumpRatio=mae0/meanStep;
  let shiftFrames:0|1|2=0;
  if(jumpRatio>1.35){
    let bestErr=mae0;
    for(const candidate of [1,2] as const){
      if(candidate>=headFrames.length-1)break;
      const candidateErr=mae(candidate);
      if(candidateErr<bestErr*0.94){bestErr=candidateErr;shiftFrames=candidate;}
    }
  }
  let flashScale=1;
  if(shiftFrames+1<headFrames.length){
    const tailMean=meanLuma(last),firstMean=meanLuma(headFrames[shiftFrames]),nextMean=meanLuma(headFrames[shiftFrames+1]);
    const refMean=(tailMean+nextMean)/2;
    const neighborsAgree=refMean>8&&Math.abs(tailMean-nextMean)/refMean<=0.08;
    if(neighborsAgree&&firstMean>refMean*1.05){
      flashScale=Math.max(0.8,Math.min(1,refMean/firstMean));
    }
  }
  return {shiftFrames,jumpRatio:Number(jumpRatio.toFixed(3)),flashScale:Number(flashScale.toFixed(4))};
}

/**
 * Compute bounded gain adjustment ([-12, +6] dB) and 300 ms cosine onset recovery + 12 ms declick
 * so continued sound picks up seamlessly without volume spikes or boundary pops.
 */
export function planAudioJoinGain(tailRmsDb:number|null,headRmsDb:number|null):AudioJoinPlan{
  if(tailRmsDb===null||headRmsDb===null||!Number.isFinite(tailRmsDb)||!Number.isFinite(headRmsDb)||headRmsDb<-70){
    return {gainDb:0,applyRamp:false,onsetMs:300,declickMs:12};
  }
  const raw=tailRmsDb-headRmsDb;
  const clamped=Math.max(-12,Math.min(6,Number(raw.toFixed(2))));
  return {gainDb:Math.abs(clamped)<0.35?0:clamped,applyRamp:Math.abs(clamped)>=0.35,onsetMs:300,declickMs:12};
}

type ClipInfo={width:number;height:number;fps:number;duration:number;hasAudio:boolean};

async function probeClip(file:string,signal?:AbortSignal):Promise<ClipInfo>{
  const {stdout}=await execute(ffprobePath(),["-v","error",...GUARD,"-show_streams","-show_format","-of","json",file],{windowsHide:true,timeout:15000,maxBuffer:4*1024*1024,signal});
  const parsed=JSON.parse(String(stdout)) as {streams?:Array<{codec_type?:string;width?:number;height?:number;avg_frame_rate?:string;r_frame_rate?:string}>;format?:{duration?:string}};
  const streams=parsed.streams??[];
  const v=streams.find(s=>s.codec_type==="video");
  if(!v?.width||!v?.height)throw new Error("Invalid video stream for H3 extension stitch");
  const parseFps=(s?:string)=>{if(!s)return 0;const [a,b]=s.split("/").map(Number);return a>0&&b>0?a/b:0;};
  const fps=parseFps(v.avg_frame_rate)||parseFps(v.r_frame_rate)||24;
  return {width:v.width,height:v.height,fps,duration:Math.max(0.04,Number(parsed.format?.duration??0)),hasAudio:streams.some(s=>s.codec_type==="audio")};
}

async function sampleGrayFrames(file:string,width:number,height:number,seekSeconds:number,count:number,signal?:AbortSignal):Promise<Uint8Array[]>{
  const args=["-hide_banner","-loglevel","error","-nostdin",...(seekSeconds>0?["-ss",seekSeconds.toFixed(4)]:[]),...input(file),"-frames:v",String(count),"-vf",`scale=${width}:${height}:flags=area,format=gray`,"-f","rawvideo","-"];
  const {stdout}=await execute(ffmpegPath(),args,{windowsHide:true,timeout:20000,encoding:"buffer",maxBuffer:8*1024*1024,signal}) as unknown as {stdout:Buffer};
  const size=width*height,frames:Uint8Array[]=[];
  for(let off=0;off+size<=stdout.length;off+=size)frames.push(new Uint8Array(stdout.subarray(off,off+size)));
  return frames;
}

async function measureWindowRmsDb(file:string,startSeconds:number,durationSeconds:number,signal?:AbortSignal):Promise<number|null>{
  try{
    const {stderr}=await execute(ffmpegPath(),["-hide_banner","-nostdin","-ss",Math.max(0,startSeconds).toFixed(4),"-t",Math.max(0.08,durationSeconds).toFixed(4),...input(file),"-af","volumedetect","-f","null","-"],{windowsHide:true,timeout:15000,maxBuffer:2*1024*1024,signal});
    const m=/mean_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/.exec(String(stderr));
    return m?Number(m[1]):null;
  }catch{return null;}
}

export async function withStitchedH3Continuation<T>(
  sourceFile:string,
  continuationFile:string,
  use:(file:string,facts:{seamShiftFrames:number;audioGainDb:number})=>Promise<T>,
  options:{audioPolicy?:string;sourceTrimSeconds?:{start:number;end:number};signal?:AbortSignal}={},
):Promise<T>{
  const {signal,sourceTrimSeconds}=options;
  const [srcInfo,contInfo]=await Promise.all([probeClip(sourceFile,signal),probeClip(continuationFile,signal)]);
  const srcStart=sourceTrimSeconds?.start??0;
  const srcEnd=sourceTrimSeconds?.end??srcInfo.duration;
  const srcDuration=Math.max(0.08,srcEnd-srcStart);
  const tailSeek=Math.max(srcStart,srcEnd-Math.min(0.25,4/Math.max(8,srcInfo.fps)));
  const sw=96,sh=Math.max(16,Math.round((96*srcInfo.height)/srcInfo.width/2)*2);

  const [tailFrames,headFrames]=await Promise.all([
    sampleGrayFrames(sourceFile,sw,sh,tailSeek,4,signal),
    sampleGrayFrames(continuationFile,sw,sh,0,5,signal),
  ]);
  const seam=chooseSeamFrameShift(tailFrames,headFrames);
  const contStartSeconds=seam.shiftFrames/Math.max(8,contInfo.fps);
  const [tailRms,headRms]=srcInfo.hasAudio&&contInfo.hasAudio&&options.audioPolicy!=="mute"
    ?await Promise.all([measureWindowRmsDb(sourceFile,Math.max(srcStart,srcEnd-0.5),0.5,signal),measureWindowRmsDb(continuationFile,contStartSeconds,0.5,signal)])
    :[null,null];
  const audioPlan=planAudioJoinGain(tailRms,headRms);

  const dir=await mkdtemp(join(dirname(continuationFile),".h3-extend-"));
  const output=join(dir,"stitched.mp4");
  try{
    const targetFps=24;
    const needFlashFix=seam.flashScale<0.99;
    const contBrightness=needFlashFix?`eq=brightness=${((seam.flashScale-1)*0.45).toFixed(4)}:enable='eq(n,0)'`:null;
    const srcTrimVf=sourceTrimSeconds?`trim=start=${srcStart.toFixed(6)}:end=${srcEnd.toFixed(6)},`:"";
    const srcVf=`[0:v:0]${srcTrimVf}setpts=PTS-STARTPTS,fps=${targetFps},setsar=1,format=yuv420p[sv]`;
    const contParts=[...(seam.shiftFrames>0?[`trim=start_frame=${seam.shiftFrames}`]:[]),"setpts=PTS-STARTPTS",`fps=${targetFps}`,`scale=${srcInfo.width}:${srcInfo.height}:flags=${EXACT_SWS}`,"setsar=1",...(contBrightness?[contBrightness]:[]),"format=yuv420p"];
    const contVf=`[1:v:0]${contParts.join(",")}[cv]`;

    const mute=options.audioPolicy==="mute";
    const wantAudio=!mute&&(srcInfo.hasAudio||contInfo.hasAudio);
    let audioFilter="";
    if(wantAudio){
      const srcAudioChain=srcInfo.hasAudio
        ?`[0:a:0]${sourceTrimSeconds?`atrim=start=${srcStart.toFixed(6)}:end=${srcEnd.toFixed(6)},`:""}asetpts=PTS-STARTPTS,aresample=48000,aformat=channel_layouts=stereo,apad,atrim=duration=${srcDuration.toFixed(6)},asetpts=N/SR/TB[sa]`
        :`anullsrc=channel_layout=stereo:sample_rate=48000:duration=${srcDuration.toFixed(6)}[sa]`;
      const contDuration=Math.max(0.05,contInfo.duration-contStartSeconds);
      let contAudioChain:string;
      if(contInfo.hasAudio){
        const gainLinear=Math.pow(10,audioPlan.gainDb/20);
        // 300ms cosine onset ramp from matched boundary gain back toward 1.0 + 12ms declick crossfade
        const rampFilter=audioPlan.applyRamp?`,volume='if(lt(t,0.3),${gainLinear.toFixed(4)}+(1-${gainLinear.toFixed(4)})*(0.5-0.5*cos(PI*t/0.3)),1)':eval=frame`:"";
        const fadeFilter=!srcInfo.hasAudio?",afade=t=in:st=0:d=0.12":"";
        contAudioChain=`[1:a:0]atrim=start=${contStartSeconds.toFixed(6)},asetpts=PTS-STARTPTS,aresample=48000,aformat=channel_layouts=stereo${rampFilter}${fadeFilter},apad,atrim=duration=${contDuration.toFixed(6)},asetpts=N/SR/TB[ca]`;
      }else{
        contAudioChain=`anullsrc=channel_layout=stereo:sample_rate=48000:duration=${contDuration.toFixed(6)}[ca]`;
      }
      audioFilter=srcInfo.hasAudio&&contInfo.hasAudio
        ?`;${srcAudioChain};${contAudioChain};[sa][ca]acrossfade=d=${(audioPlan.declickMs/1000).toFixed(3)}:c1=tri:c2=tri[aout]`
        :`;${srcAudioChain};${contAudioChain};[sa][ca]concat=n=2:v=0:a=1[aout]`;
    }
    const filter=`${srcVf};${contVf};[sv][cv]concat=n=2:v=1:a=0[vout]${audioFilter}`;
    const fitsNvenc=srcInfo.width>=256&&srcInfo.height>=256&&srcInfo.width<=4096&&srcInfo.height<=4096&&await hasNvenc();
    const codec=fitsNvenc?["-c:v","h264_nvenc","-preset","p4","-rc","vbr","-cq","17","-b:v","0"]:["-c:v","libx264","-preset","fast","-crf","18"];
    const args=["-hide_banner","-loglevel","error","-nostdin","-y",...input(sourceFile),...input(continuationFile),"-filter_complex",filter,"-map","[vout]",...(wantAudio?["-map","[aout]","-c:a","aac","-b:a","160k","-ar","48000","-ac","2"]:["-an"]),...codec,"-pix_fmt","yuv420p","-movflags","+faststart",output];
    await execute(ffmpegPath(),args,{windowsHide:true,timeout:120000,maxBuffer:4*1024*1024,signal});
    return await use(output,{seamShiftFrames:seam.shiftFrames,audioGainDb:audioPlan.gainDb});
  }finally{
    await removeTree(dir).catch(()=>{});
  }
}

// Run from the repository root. See README.md for dependencies and inputs.
import {createRequire} from "node:module";
import {spawn,execFileSync} from "node:child_process";
import {readFileSync,writeFileSync,mkdirSync,unlinkSync} from "node:fs";
import {once} from "node:events";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {films,readGuides,output} from "./edition.mjs";
import {score} from "./score.mjs";
import {dirname} from "node:path";
const require=createRequire(import.meta.url);
const {createCanvas,loadImage,GlobalFonts,ImageData}=require("@napi-rs/canvas");
for(const face of ["Regular","Medium"]){
  const path=join(process.env.INTER_DIR||".","Inter-"+face+".ttf");
  if(!GlobalFonts.registerFromPath(path,"Journal"+face))throw Error("Set INTER_DIR to the Inter static fonts directory.");
}
const W=1280,H=720,frames=150;
const canvas=createCanvas(W,H),ctx=canvas.getContext("2d");
const previous=createCanvas(W,H),last=previous.getContext("2d");
const logo=await loadImage(Buffer.from(readFileSync("public/favicon.svg","utf8").match(/base64,([^"]+)/)[1],"base64"));
const clamp=x=>Math.max(0,Math.min(1,x)),ease=x=>1-(1-clamp(x))**4;
const smooth=x=>clamp(x)**2*(3-2*clamp(x));
const ink="#101113",paper="#f6f6f4";
function rect(x,y,w,h,color){ctx.fillStyle=color;ctx.fillRect(x,y,w,h)}
function crop(image,src,x,y,w,h,zoom=1,u=.5,v=.5){
  const [sx,sy,sw,sh]=src||[0,0,image.width,image.height];
  const ratio=Math.max(w/sw,h/sh)*zoom;
  ctx.drawImage(image,sx+(sw-w/ratio)*u,sy+(sh-h/ratio)*v,w/ratio,h/ratio,x,y,w,h);
}
async function source(shot,preview){
  if(!shot.src.endsWith(".mp4")){
    const image=await loadImage(shot.src);
    return ()=>image;
  }
  const probe=JSON.parse(execFileSync("ffprobe",["-v","error","-select_streams","v:0","-show_entries","stream=width,height,duration","-of","json",shot.src],{windowsHide:true,timeout:10000})).streams[0];
  const scale=Math.min(1024/probe.width,630/probe.height);
  const w=Math.round(probe.width*scale),h=Math.round(probe.height*scale),bytes=w*h*4;
  const duration=Math.min(5,Number(probe.duration)-shot.at);
  if(!(duration>.25))throw Error("In point outside "+shot.src);
  const start=shot.at+(preview?duration*.45:0);
  const buffer=execFileSync("ffmpeg",["-loglevel","error","-hwaccel","none","-threads","2","-ss",String(start),"-i",shot.src,
    "-vf","fps=30,scale="+w+":"+h,"-frames:v",String(preview?1:frames),"-f","rawvideo","-pix_fmt","rgba","pipe:1"],
    {maxBuffer:bytes*(frames+1),timeout:45000,windowsHide:true});
  const count=buffer.length/bytes;
  if(!Number.isInteger(count)||!count)throw Error("Cannot decode "+shot.src);
  const surface=createCanvas(w,h),c=surface.getContext("2d");
  let current=-1;
  return t=>{
    const i=Math.round(clamp(t)*(count-1));
    if(i!==current){
      c.putImageData(new ImageData(new Uint8ClampedArray(buffer.buffer,buffer.byteOffset+i*bytes,bytes),w,h),0,0);
      current=i;
    }
    return surface;
  };
}

// Compose the photograph itself. No permanent text column, chapter indicators or title slides.
function picture(image,shot,k,q,seed){
  const src=shot.src,wide=image.width/image.height;
  const z=1+.085*q+.03*ease(q*4);
  const pan=.3+.4*smooth(q);
  if(src.endsWith("/views.webp")){
    rect(0,0,W,H,"#fff");
    const angle=(i,x,y,w)=>crop(image,[320*i+10,36,298,272],x,y,w,w*.93,z);
    if(k===1)for(let i=0;i<4;i++)angle(i+1,40+i*300,180+55*(1-ease(q*4-i*.38)),296);
    else{
      const w=(k===2?544:474)*z;
      angle(k===0?0:k===2?1:3,(W-w)/2,305-w*.465,w);
    }
    return true;
  }
  if(src.endsWith("/copper.webp")||src.endsWith("/tram.webp")){
    const street=src.endsWith("/tram.webp");
    const left=street?[120,95,165,193]:[96,184,174,154],right=street?[421,171,150,173]:[455,260,175,154];
    const w=street?528:784;
    const x=(W-w)/2,edge=x+w*(1-smooth(k===2?1:(q-.12)*1.45));
    crop(image,right,x,0,w,H,z);
    ctx.save();ctx.beginPath();ctx.rect(x,0,edge-x,H);ctx.clip();crop(image,left,x,0,w,H,z);ctx.restore();
    if(edge>x&&edge<x+w)rect(edge,0,2,H,paper);
    return false;
  }
  if(src.endsWith("/bread.webp")&&k===3){
    crop(image,[284,550,330,290],300,0,680,585,z,.5,.45);
    return false;
  }
  if(src.endsWith("/layers.webp")){
    crop(image,[22,22,943,530],0,0,W,H,z);
    crop(image,[1510,22,423,530],565+205*smooth(q),0,565,720,z);
    return false;
  }
  if(src.endsWith("/characters.webp")){
    crop(image,[420,379,808,515],0,0,W,H,z);
    return false;
  }
  if(src.endsWith("/bread.webp")&&k===2){
    crop(image,null,0,0,W,H,1+.25*q,.5,.17);
    return false;
  }
  const ui=/\/(nav\/(?!model3d|audio)|guide\/|sources\/(archive|home|privacy|signin|guest))/.test(src);
  const inset=wide<1.35||ui||k===1&&seed%2===0;
  const detail=src.endsWith("/archive.webp")&&k>1?[0,360,920,572]:null;
  if(inset){
    const m=1+.08*q+.07*ease(q*3);
    const w=Math.min(1060,562*wide)*m,h=w/wide;
    crop(image,detail,(W-w)/2,312-h/2,w,h,z,pan);
    if(src.endsWith("/home.webp")&&k===1){
      const x=W*.56-160*ease(q*2),y=340-90*ease(q*2);
      ctx.beginPath();ctx.arc(x,y,8,0,Math.PI*2);ctx.fillStyle=paper;ctx.fill();
      ctx.beginPath();ctx.arc(x,y,10+32*((q*3)%1),0,Math.PI*2);ctx.strokeStyle="rgba(255,255,255,.6)";ctx.stroke();
    }
  }else{
    const journal=src.includes("/journal/")&&src.endsWith(".mp4");
    crop(image,null,0,0,W,H,(journal?1.29:1)*(k===2?1.26-.19*smooth(q):z),pan,journal?.68:.5);
  }
  return false;
}

function type(line,x,y,size,colour,align="center",face="Medium",limit=1120){
  ctx.textAlign=align;
  ctx.font=size+"px Journal"+face;
  const measured=ctx.measureText(line).width;
  if(measured>limit)ctx.font=Math.floor(size*limit/measured)+"px Journal"+face;
  ctx.fillStyle=colour;
  ctx.fillText(line,x,y);
}
function draw(film,k,f,frame,seed){
  const q=f/(frames-1),shot=film.shots[k];
  rect(0,0,W,H,ink);
  const pale=picture(frame(q),shot,k,q,seed);
  if(film.slug==="after-the-edit"&&(k===1||k===2)){
    const n=Math.round(100*smooth(q*1.35));
    rect(0,0,W,H,"rgba(14,15,17,.87)");
    if(k===1){
      for(let j=0;j<100;j++)rect(455+(j%10)*38,100+Math.floor(j/10)*38,29,29,j<n?paper:"#353638");
    }else type(Math.round(n*.6)+" s",640,380,168,paper,"center","Regular");
  }
  const colour=pale?ink:paper;
  const left=k===2||k===0&&seed%3===1;
  const lift=ease((f-4)/29),fade=1-smooth((f-124)/24);
  if(!pale){
    const g=ctx.createLinearGradient(0,408,0,H);
    g.addColorStop(0,"rgba(6,7,8,0)");g.addColorStop(.68,"rgba(6,7,8,.78)");g.addColorStop(1,"rgba(6,7,8,.95)");
    rect(0,408,W,H,g);
  }
  ctx.save();
  ctx.globalAlpha=lift*fade;
  const x=left?68:W/2,align=left?"left":"center";
  const y=644+38*(1-lift)-8*q;
  if(k===0){
    type(film.area,x,y-78,23,colour,align,"Regular");
    type(shot.line,x,y,66,colour,align);
  }else{
    type(shot.line,x,y,k===3?50:44,colour,align,"Regular");
  }
  ctx.restore();
  if(k===3&&f>115){
    const a=smooth((f-115)/26);
    rect(0,0,W,H,"rgba(14,15,17,"+a+")");
    ctx.save();ctx.globalAlpha=a;
    ctx.drawImage(logo,492,332,56,56);
    type("CreativeField",558,374,36,paper,"left");
    ctx.restore();
  }
  if(k>0&&f<16){
    const t=smooth(f/16);
    ctx.save();
    if(k===2){
      ctx.beginPath();ctx.rect(W*t,0,W,H);ctx.clip();
    }else ctx.globalAlpha=1-t;
    ctx.drawImage(previous,-t*46,-t*24,W+92*t,H+48*t);
    ctx.restore();
  }
  if(f===frames-1)last.drawImage(canvas,0,0);
}
async function produce(film,preview){
  const {slug,shots:beats}=film;
  const i=Array.from(slug).reduce((n,c)=>n+c.charCodeAt(0),0);
  const scratch=join(tmpdir(),"field-"+slug+"-"+process.pid+".pcm");
  const filename=output(film);
  mkdirSync(dirname(filename),{recursive:true});
  const sheet=preview?createCanvas(1280,720):null;
  if(!preview)writeFileSync(scratch,score(i));
  const pipe=preview?null:spawn("ffmpeg",["-loglevel","error","-y","-f","rawvideo","-pix_fmt","rgba","-s","1280x720","-framerate","30","-i","pipe:0",
    "-f","s16le","-ar","44100","-ac","1","-i",scratch,"-map_metadata","-1","-c:v","libx264","-threads","4","-preset","veryfast","-crf","20","-maxrate","925k","-bufsize","1200k",
    "-pix_fmt","yuv420p","-movflags","+faststart","-c:a","aac","-b:a","96k",filename+".mp4"],
    {windowsHide:true,stdio:["pipe","ignore","inherit"],timeout:180000});
  const done=pipe&&once(pipe,"close");
  try{
    for(let k=0;k<beats.length;k++){
      const frame=await source(beats[k],preview);
      for(let f=preview?90:0;f<frames;f+=preview?frames:1){
        draw(film,k,f,frame,i);
        if(preview)sheet.getContext("2d").drawImage(canvas,k%2*640,Math.floor(k/2)*360,640,360);
        else{
          if(k===0&&f===66){
            writeFileSync(filename+".webp",canvas.toBuffer("image/webp",76));
            const small=createCanvas(480,300);
            const thumb=small.getContext("2d");
            thumb.fillStyle=ink;
            thumb.fillRect(0,0,480,300);
            thumb.drawImage(canvas,0,15,480,270);
            writeFileSync(filename+"-thumb.webp",small.toBuffer("image/webp",73));
          }
          if(!pipe.stdin.write(Buffer.from(canvas.data())))await once(pipe.stdin,"drain");
        }
      }
    }
    if(preview)writeFileSync(join(tmpdir(),slug+".jpg"),sheet.toBuffer("image/jpeg",92));
    else{
      pipe.stdin.end();
      const [code]=await done;
      if(code!==0)throw Error("Encoding failed "+slug);
    }
  }finally{
    if(!preview){if(pipe.exitCode===null)pipe.kill();unlinkSync(scratch)}
  }
  console.log("Finished",slug);
}
const selected=films(readGuides()).filter(g=>process.argv.includes("--all")||process.argv.includes(g.slug));
if(!selected.length)throw Error("Specify a film slug or --all");
for(const film of selected)await produce(film,process.argv.includes("--preview"));

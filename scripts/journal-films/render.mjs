// Run from the repository root. See README.md for dependencies and inputs.
import {createRequire} from "node:module";
import {spawn,execFileSync} from "node:child_process";
import {readFileSync,writeFileSync,mkdirSync,unlinkSync} from "node:fs";
import {once} from "node:events";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {episodes} from "./episodes.mjs";
import {score} from "./score.mjs";
const require=createRequire(import.meta.url);
const {createCanvas,loadImage,GlobalFonts,ImageData}=require("@napi-rs/canvas");
if(process.env.INTER_DIR)for(const style of ["Regular","Medium","SemiBold"])
  GlobalFonts.registerFromPath(join(process.env.INTER_DIR,"Inter-"+style+".ttf"),"Inter");
const W=1280,H=720,fps=30,seconds=5,frames=seconds*fps;
const out="public/examples/journal/field-notes";
mkdirSync(out,{recursive:true});
const canvas=createCanvas(W,H),ctx=canvas.getContext("2d");
const base="public/examples/journal/", source="scripts/journal-films/sources/";
const yellow="#ffdb21",white="#f6f6f2",soft="#bcbfc4",line="#38393b",ink="#111214",blue="#37acff";
const images={};
for(const name of ["tram","copper","bread","pier","home","archive","guest","privacy","signin"])
  images[name]=await loadImage(source+name+".webp");
for(const [name,file] of Object.entries({lamp:"views-frames-sound/views",layers:"layers-and-materials/layers",
  swaps:"layers-and-materials/swaps",cast:"guides/characters",phones:"ideogram-light/film",
  canvas:"canvas-mode/canvas",room:"layers-and-materials/film"}))images[name]=await loadImage(base+file+".webp");
images.logo=await loadImage(Buffer.from(readFileSync("public/favicon.svg","utf8").match(/base64,([^"]+)/)[1],"base64"));

const clamp=x=>Math.max(0,Math.min(1,x)),ease=x=>1-(1-clamp(x))**4;
const smooth=x=>clamp(x)**2*(3-2*clamp(x));
const rect=(x,y,w,h,fill,r=0)=>{
  ctx.beginPath();ctx.roundRect(x,y,w,h,r);ctx.fillStyle=fill;ctx.fill();
};
function scope(fn){ctx.save();fn();ctx.restore();}
function clip(x,y,w,h,r,fn){scope(()=>{ctx.beginPath();ctx.roundRect(x,y,w,h,r);ctx.clip();fn()})}
function text(s,x,y,size,weight=500,color=white,align="left",width=1300){
  ctx.textAlign=align;ctx.fillStyle=color;ctx.textBaseline="alphabetic";
  ctx.font=weight+" "+size+"px Inter, Arial";
  if(ctx.measureText(s).width>width)ctx.font=weight+" "+Math.floor(size*width/ctx.measureText(s).width)+"px Inter, Arial";
  ctx.fillText(s,x,y);
}
function dot(x,y,r,color=yellow){ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fillStyle=color;ctx.fill()}
function lineTo(x,y,u,v,width=2,color=line){ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(u,v);ctx.strokeStyle=color;ctx.lineWidth=width;ctx.stroke()}
function photo(name,x,y,w,h,area,zoom=1,r=14){
  let image=images[name], [sx,sy,sw,sh]=area??[0,0,image.width,image.height];
  const ratio=Math.max(w/sw,h/sh)*zoom;
  clip(x,y,w,h,r,()=>ctx.drawImage(image,sx,sy,sw,sh,x+(w-sw*ratio)/2,y+(h-sh*ratio)/2,sw*ratio,sh*ratio));
}
function lamp(n,x,y,w){photo("lamp",x,y,w,w*.88,[320*n+10,36,298,272],1,12)}
function seat(n,x,y,w){
  const sx=(n%4)*624,sy=Math.floor(n/4)*426;
  photo("swaps",x,y,w,w*.61,[sx+22,sy+69,580,343],1,15);
}
function diagram(parts,t){
  const p=smooth((t-.45)/2.7);
  lineTo(80,300,572,300,3);
  lineTo(80,300,80+p*492,300,4,yellow);
  for(let j=0;j<3;j++){
    const x=80+246*j,on=ease((t-.24-j*1.15)*2);
    dot(x,300,70,ink);dot(x,300,54+on*9,line);dot(x,300,52+on*9,ink);
    if(on)dot(x,300,56*on,yellow);
    text("0"+(j+1),x,312,34,600,on>.65?ink:soft,"center");
    text(parts[j],x,409,29,500,white,"center",165);
  }
  dot(80+492*p,300,6,white);
}
function chart(parts,t){
  const [a,b,c,d,unit]=parts,peak=Math.max(+b,+d);
  for(let [j,[label,num]] of [[a,b],[c,d]].entries()){
    let y=198+j*166,p=ease((t-.12-.42*j)/1.28);
    text(label,12,y,28,500,soft);
    text((num.includes(".")?(p*num).toFixed(1):Math.round(p*num))+" "+unit,636,y,46,600,j?yellow:white,"right");
    rect(12,y+31,624,37,"#242629",6);
    if(p>.01)rect(12,y+31,624*p*num/peak,37,j?yellow:"#b8bdc1",6);
  }
}
function visual(mode,t,j){
  const [name,...parts]=mode.split(":");
  const p=ease(t/1.3),z=1+.042*smooth(t/5),q=smooth((t-.5)/2.3);
  const shift=35*(1-p);
  if(name==="clip"){
    const clipImage=images.play;
    ctx.drawImage(clipImage,0,112,656,369);
    return;
  }
  if(name==="bars")return chart(parts,t);
  if(name==="path")return diagram(parts,t);
  switch(name){
    case "lamp": case "lampDetail":{
      const i=name==="lamp"?0:2;
      lamp(i,28,49+shift,575);
      const n=(Math.floor(t*1.2)+i)%5;
      if(t>.75)lamp(n,435,352+shift,192);
      break;
    }
    case "angles":
      for(let i=0;i<4;i++){
        let a=ease((t-i*.25)/.7);
        scope(()=>{ctx.globalAlpha*=a;lamp(i+1,6+(i%2)*325,16+Math.floor(i/2)*286+50*(1-a),309)});
      }break;
    case "resolution":{
      photo("lamp",0,42,642,505,[323,43,295,273],1+.22*q);
      const x=32+575*q;
      lineTo(x,30,x,566,3,blue);dot(x,30,7,blue);
      rect(23,460,142,64,ink,9);text("4K",94,505,42,600,yellow,"center");
      break;
    }
    case "layers":case "split":{
      const d=(name==="layers"?smooth(t/2):.5+.5*Math.sin(t*1.2))*100;
      photo("layers",5,66,526,426,[0,0,980,576],z);
      photo("layers",260+d,130,287,406,[1530,0,420,576],1,12);
      break;
    }
    case "cast":
      photo("cast",16,155,620,258,[386,456,826,343],1+.03*q);break;
    case "phones":
      photo("phones",6,38,639,518,[185,139,1555,754],z);break;
    case "speaker":case "copperReveal":{
      const x=name==="speaker"?345+Math.sin(t)*46:635-615*smooth((t-1)/2);
      photo("copper",2,48,635,497,[442,331,147,115],1,12);
      clip(2,48,x,497,0,()=>photo("copper",2,48,635,497,[83,250,147,115],1,12));
      lineTo(x,40,x,553,3,yellow);dot(x,296,9);break;
    }
    case "tram":
      photo("tram",0,94,318,405,[120,95,165,193]);
      photo("tram",330,94+shift,318,405,[421,171,150,173]);break;
    case "bread":case "lettering":
      if(name==="bread")photo("bread",88,6,464,580,undefined,z);
      else photo("bread",28,48,590,500,[284,550,330,290],1+.075*q);
      break;
    case "words":case "prompt":{
      const words=name==="words"?["Yellow jacket.","Paper bag.","“MORNING BREAD”"]:["Fisherman at dawn.","Mist on the lake.","A coil of rope."];
      photo(name==="words"?"bread":"pier",5,46,637,501,undefined,z);
      for(let i=0;i<3;i++){
        const y=240+80*i,a=ease((t-.46*i)/.8);
        scope(()=>{ctx.globalAlpha*=a;rect(25,y+40*(1-a),[416,383,531][i],67,ink,8);
          text(words[i],45,y+45+40*(1-a),34,500,i===2?yellow:white)});
      }break;
    }
    case "pier":case "frame":
      photo("pier",0,52,643,493,undefined,z);
      if(name==="frame"){
        rect(14,475,245,53,ink,7);text("SINGLE FRAME",32,511,24,600,yellow);
      }break;
    case "chair":{
      const n=Math.min(4,Math.floor(t));
      seat(n,2,68,590);seat(n+4,325,308+shift,318);break;
    }
    case "masks":{
      const count=Math.round(q*100);
      for(let i=0;i<100;i++)rect(112+(i%10)*43,52+Math.floor(i/10)*43,32,32,i<count?yellow:line,6);
      text(count+" / 100",325,545,43,600,white,"center");break;
    }
    case "idle":{
      const s=smooth((t-.22)/2.5);
      ctx.beginPath();ctx.arc(322,275,170,-Math.PI/2,Math.PI*(2*s-.5));ctx.lineWidth=9;ctx.strokeStyle=yellow;ctx.stroke();
      text(Math.round(s*60)+" s",322,305,88,600,white,"center");
      text(t<2.7?"1 worker":t<4?"0 workers":"New request  →  1 worker",322,535,33,500,soft,"center");break;
    }
    case "capacity":
      for(let i=0;i<8;i++)rect(21+77*i,185,65,200, i<Math.round(q*8)?yellow:line,7);
      text("96 MiB",322,494,68,600,white,"center");break;
    case "home":case "archive":case "guest":
      photo(name,0,92,650,413,undefined,1+.02*q);
      break;
    case "intent":{
      photo("home",0,92,650,413,[0,532,694,408],1);
      const x=520-q*428,y=160+q*199;
      if(q>.9){dot(x,y,29,white);dot(x,y,23,yellow)}
      scope(()=>{ctx.translate(x,y);ctx.rotate(-.32);ctx.fillStyle=white;
        ctx.beginPath();ctx.moveTo(0,0);ctx.lineTo(0,54);ctx.lineTo(14,40);ctx.lineTo(30,60);ctx.lineTo(39,52);ctx.lineTo(23,33);ctx.lineTo(45,28);ctx.closePath();ctx.fill()});break;
    }
    case "screen":{
      clip(120,20,393,553,22,()=>{
        photo("home",120,20-q*210,393,355,[0,74,800,827]);
        photo("guest",120,389-q*210,393,356,[291,137,817,635]);
      });
      lineTo(65,22,65,570,4);dot(65,22+548*q,8);break;
    }
    case "signin":case "privacy":
      photo(name,94,48+shift,458,name==="privacy"?506:472);break;
    case "spaces":
      for(let i=0;i<2;i++){
        const x=i?370:55;
        for(let k=0;k<3;k++)rect(x+14*k,170+26*k+20*(1-ease((t-k*.24)/.6)),205,147,k===2?(i?blue:yellow):k===1?"#787b80":line,11);
        text(i?"Account":"Guest",x+130,455,36,500,white,"center");
      }break;
    case "older":
      photo("archive",0,86,649,432,[0,324,845,572],1+.04*q);break;
    case "packages":case "checks":{
      let words=name==="packages"?["Source code","Desktop installer"]:["Template","Final graph"];
      for(let i=0;i<2;i++){
        const y=181+i*183,pass=ease((t-.4-i*.9)/.7);
        lineTo(0,y+63,645,y+63);text(words[i],15,y+16,47,500);
        dot(570,y,37*pass,i?yellow:white);
        if(pass>.9)text(name==="packages"?(i?"↓":"{ }"):"✓",570,y+12,36,600,ink,"center");
      }break;
    }
    case "pair":case "pairEnd":
      photo("bread",0,49,300,496,undefined,z);photo("pier",316,49+shift,329,496,[300,0,700,576],z);
      if(name==="pairEnd"){rect(169,262,317,74,ink,40);text("One reader",328,311,35,500,yellow,"center")}
      break;
    default:throw Error("Missing scene "+mode);
  }
}

function render(id,scene,frame){
  const [slug,topic,beats]=episodes[id], [title,caption,mode]=beats[scene];
  const t=frame/fps,enter=ease(t/.74),leave=smooth((t-4.58)/.42);
  rect(0,0,W,H,ink);
  ctx.drawImage(images.logo,55,44,42,42);
  text("CreativeField",110,76,29,600);
  text(topic,1221,75,25,500,soft,"right");
  lineTo(60,110,1220,110,1.6);
  scope(()=>{
    ctx.translate(570+(1-enter)*50-leave*28,112);
    ctx.globalAlpha=(scene===0?.82+.18*enter:enter)*(1-.9*leave);
    visual(mode,t,scene);
  });
  scope(()=>{
    ctx.globalAlpha=(scene===0?.8+.2*enter:enter)*(1-leave);
    const nr=String(id+1).padStart(2,"0");
    text("FIELD NOTES    /    "+nr,60,195,23,600,yellow);
    const lines=title.split("\n");
    for(let [i,l] of lines.entries()){
      const p=ease((t-.075*i)/.8);
      text(l,56,303+81*i+28*(1-p)-24*leave,74,600,i===1?yellow:white,"left",484);
    }
    const left=caption.split("\n");
    for(let [i,l] of left.entries())text(l,60,480+40*i+15*(1-enter),30,400,soft,"left",485);
  });
  for(let k=0;k<4;k++){
    const x=62+k*68;rect(x,623,55,4,k<scene?white:line,2);
    if(k===scene&&frame>0)rect(x,623,55*frame/frames,4,yellow,2);
  }
  if(scene<3&&t>4.62){
    const a=smooth((t-4.62)/.38);rect(0,0,1280*a,720,ink);rect(1280*a,0,6,720,yellow);
  }
  if(scene&&t<.37){
    const a=smooth(t/.37);rect(1280*a,0,1280*(1-a),720,ink);rect(1280*a,0,6,720,yellow);
  }
}
function movie(mode){
  const [,folder,ss]=mode.split(":");
  const buffer=execFileSync("ffmpeg",["-loglevel","error","-threads","2","-hwaccel","none","-ss",ss,"-i",base+folder+"/film.mp4",
    "-vf","scale=656:370,fps=30","-frames:v",String(frames),"-f","rawvideo","-pix_fmt","rgba","pipe:1"],{maxBuffer:160000000,timeout:60000,windowsHide:true});
  if(buffer.length<frames*656*370*4)throw Error("Short clip "+mode);
  const surface=createCanvas(656,370),c=surface.getContext("2d");
  images.play=surface;
  return f=>{
    const bytes=656*370*4;
    c.putImageData(new ImageData(new Uint8ClampedArray(buffer.buffer,buffer.byteOffset+f*bytes,bytes),656,370),0,0);
  };
}
function thumbnail(filename){
  // The list already has a title. Isolate the demonstration and avoid downloading the full player poster.
  const thumb=createCanvas(480,300);
  thumb.getContext("2d").drawImage(canvas,568,210,670,419,0,0,480,300);
  writeFileSync(filename+"-thumb.webp",thumb.toBuffer("image/webp",83));
}
async function produce(i,preview){
  const [slug,,beats]=episodes[i];
  const scratch=join(tmpdir(),"field-"+slug+"-"+process.pid+".pcm");
  const filename=join(out,slug);
  if(process.argv.includes("--thumbs")){
    render(i,0,66);
    thumbnail(filename);
    return;
  }
  const sheet=preview?createCanvas(1280,720):null;
  if(!preview)writeFileSync(scratch,score(i));
  const pipe=preview?null:spawn("ffmpeg",["-loglevel","error","-y","-f","rawvideo","-pix_fmt","rgba","-s","1280x720","-framerate","30","-i","pipe:0",
    "-f","s16le","-ar","44100","-ac","1","-i",scratch,"-map_metadata","-1","-c:v","libx264","-threads","4","-preset","veryfast","-crf","18",
    "-pix_fmt","yuv420p","-movflags","+faststart","-c:a","aac","-b:a","96k",filename+".mp4"],
    {windowsHide:true,stdio:["pipe","ignore","inherit"],timeout:180000});
  const done=pipe&&once(pipe,"close");
  try{
    for(let k=0;k<beats.length;k++){
      let mode=beats[k][2],movieFrame=mode.startsWith("clip:")?movie(mode):null;
      for(let f=preview?90:0;f<frames;f+=preview?frames:1){
        if(movieFrame)movieFrame(f);
        render(i,k,f);
        if(preview)sheet.getContext("2d").drawImage(canvas,k%2*640,Math.floor(k/2)*360,640,360);
        else{
          if(k===0&&f===66){
            writeFileSync(filename+".webp",canvas.toBuffer("image/webp",87));
            thumbnail(filename);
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
for(const [i,[slug]] of episodes.entries()){
  if(process.argv.includes("--all")||process.argv.includes(slug))await produce(i,process.argv.includes("--preview"));
}

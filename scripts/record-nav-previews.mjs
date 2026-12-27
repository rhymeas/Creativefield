#!/usr/bin/env node
/**
 * Records the hover previews of the top bar (DS rule 87, src/team/nav-previews.ts): one short silent clip per menu
 * point. The modes and screens are real recordings of the local app with a drawn cursor; a scene with `prepare` crops to
 * the thing itself (the 3D viewer's model turning on its Orbit slider). Video and Audio show what they make: a cut
 * of an example render (CUTS). Writes public/examples/nav/<id>.mp4 (640x400, 16:10, at most 6 s, no sound).
 *
 *   node scripts/record-nav-previews.mjs [--project <id>] [--model <glb asset id>] [--only studio,model3d] [--shots]
 *
 * The workspace mode is set in this recorder's own browser storage, so the person's saved mode never changes.
 * Needs the app at http://127.0.0.1:8787 and ffmpeg on PATH. CHROMIUM_PATH picks a browser when Playwright's own
 * build is not installed.
 */
import {execFileSync} from "node:child_process";
import {existsSync, mkdirSync, mkdtempSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {chromium} from "playwright-core";
import {removeTree} from "./remove-folder.mjs";

const APP="http://127.0.0.1:8787/",OUT="public/examples/nav",SIZE={width:1280,height:800};
const args=process.argv.slice(2),flag=(name)=>args.includes(name)?args[args.indexOf(name)+1]:undefined;
const only=flag("--only")?.split(",")??null,shots=args.includes("--shots");
/** The project whose pictures fill the feeds: pick one made of our own characters, never real people. */
const PROJECT=flag("--project");
/** The 3D scene's model: a GLB asset in --project (an object, not a person). */
const MODEL=flag("--model");
/** Clips cut from example renders: the result itself, cropped to 16:10 (never stretched). `square` first undoes a
 *  source that was stored stretched from a square render (menu/talk.mp4 is the 768x768 fox squeezed into 16:10). */
const CUTS={video:{from:"public/examples/tiles/film.mp4",seconds:4.5},audio:{from:"public/examples/menu/talk.mp4",seconds:3,square:true,top:0}};

/* A drawn cursor: headless recordings have none, and a preview has to show where to look. */
const CURSOR=`addEventListener("DOMContentLoaded",()=>{const c=document.createElement("div");c.id="rec-cursor";
c.style.cssText="position:fixed;z-index:2147483647;left:0;top:0;width:18px;height:18px;margin:-9px 0 0 -9px;border-radius:50%;background:rgba(255,255,255,.9);box-shadow:0 0 0 2px rgba(0,0,0,.45),0 2px 10px rgba(0,0,0,.5);pointer-events:none;transition:transform .12s;transform:translate(-100px,-100px)";
document.body.appendChild(c);addEventListener("mousemove",e=>{c.style.transform="translate("+e.clientX+"px,"+e.clientY+"px)";},true);
addEventListener("mousedown",()=>c.style.scale="0.75",true);addEventListener("mouseup",()=>c.style.scale="1",true);});`;

const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
async function glide(page,to,ms=700){const steps=Math.max(8,Math.round(ms/16));await page.mouse.move(to.x,to.y,{steps});}
const centre=async(locator)=>{const b=await locator.first().boundingBox();if(!b)throw new Error("element not on screen");return {x:b.x+b.width/2,y:b.y+b.height/2};};
async function closeOverlays(page){for(let i=0;i<3;i++){await page.keyboard.press("Escape");await sleep(150);}}

/** 3D: the model turning in the app's viewer, in one shading of its Shading menu (none = Textured). */
const turn3d=shading=>({mode:"studio",get hash(){if(!MODEL)throw new Error("3D scenes need --model <glb asset id>");return `3d/viewer/${MODEL}`;},
    /* Settle the scroll first (the Orbit slider sits below the fold), pick the shading, then crop 16:10 inside the square
       viewer (the model large, and the Edges and Normals backgrounds fill the frame), no cursor. */
    async prepare(page){if(shading){await page.getByRole("button",{name:/^Shading:/}).first().click();await sleep(300);
        await page.getByRole("menuitemradio",{name:shading}).or(page.getByRole("menuitem",{name:shading})).first().click();await sleep(600);}
      const slider=page.getByRole("slider",{name:"Orbit"}).first();await slider.scrollIntoViewIfNeeded();await sleep(400);
      await page.evaluate(()=>document.getElementById("rec-cursor")?.remove());
      const v=await page.locator("canvas").first().boundingBox();if(!v)throw new Error("no 3D viewer");
      const w=Math.round(v.width*0.94),h=Math.round(w/1.6);return {x:Math.round(v.x+v.width/2-w/2),y:Math.round(v.y+v.height/2-h/2),w,h};},
    async act(page){const b=await page.getByRole("slider",{name:"Orbit"}).first().boundingBox();if(!b)throw new Error("no Orbit slider");
      const y=b.y+b.height/2;await page.mouse.move(b.x+b.width/2,y);await page.mouse.down();await page.mouse.move(b.x+b.width-2,y,{steps:150});await page.mouse.up();await sleep(200);}});

/** Each scene: where it opens, then what the cursor does (about 4 s). */
const SCENES={
  studio:{mode:"studio",hash:"make",async act(page){await glide(page,{x:700,y:300},400);for(const name of ["Video","Image"]){const nav=page.locator(".ds-navlink",{hasText:name}).first();await glide(page,await centre(nav),600);await nav.click();await sleep(450);const tile=page.locator(".ds-fnmenu__tile").nth(1);if(await tile.count())await glide(page,await centre(tile),600);await sleep(900);await page.keyboard.press("Escape");}}},
  simple:{mode:"simple",hash:"chat",async act(page){const box=page.locator("textarea").first();await glide(page,await centre(box),900);await box.click();await box.pressSequentially("A lighthouse keeper at dawn, breath on the cold glass",{delay:45});await sleep(900);}},
  canvas:{mode:"canvas",hash:"canvas",async act(page){const board=page.locator(".ds-mediacard").first().locator("button, a").first();if(await board.count()){await glide(page,await centre(board),800);await board.click();}await sleep(1500);await glide(page,{x:700,y:440},600);await page.mouse.wheel(0,-300);await sleep(700);await page.mouse.wheel(0,300);await sleep(900);}},
  image:{mode:"studio",hash:"image",async act(page){await glide(page,{x:700,y:420});await sleep(600);const nav=page.locator(".ds-navlink",{hasText:"Image"}).first();await glide(page,await centre(nav),800);await nav.click();await sleep(500);const tiles=page.locator(".ds-fnmenu__tile");for(let i=0;i<Math.min(3,await tiles.count());i++){await glide(page,await centre(tiles.nth(i)),500);await sleep(700);}}},
  tools:{mode:"studio",hash:"make",async act(page){await glide(page,{x:640,y:460});await page.mouse.wheel(0,500);await sleep(1100);await page.mouse.wheel(0,500);await sleep(1100);}},
  library:{mode:"studio",hash:"library",async act(page){await glide(page,{x:500,y:420});await page.mouse.wheel(0,420);await sleep(1000);const tile=page.locator(".ds-media, .ds-resulttile").nth(1);if(await tile.count())await glide(page,await centre(tile),700);await sleep(1200);}},
  model3d:turn3d(null),
  "model3d-shaded":turn3d("Shaded"),
  "model3d-edges":turn3d("Edges"),
  "model3d-normals":turn3d("Normals"),
  /* Models is a panel over the page, opened from the account menu: open it and let it read the ComfyUI library first, then
     move through its list. */
  models:{mode:"studio",hash:"make",async prepare(page){await page.getByRole("button",{name:"Account menu"}).click();await page.getByRole("menuitem",{name:"Models",exact:true}).click();
      await page.getByText("Reading the ComfyUI library").first().waitFor({state:"detached",timeout:90000}).catch(()=>{});await sleep(1500);return null;},
    async act(page){const panel=page.locator('[role="dialog"]').last(),box=await panel.boundingBox();const mid=box?{x:box.x+box.width/2,y:box.y+box.height*0.55}:{x:700,y:450};
      await glide(page,mid,700);await page.mouse.wheel(0,360);await sleep(1000);await page.mouse.wheel(0,360);await sleep(1100);}},
  nodes:{mode:"studio",hash:"nodes",async act(page){await sleep(1500);await glide(page,{x:700,y:450},700);await page.mouse.wheel(0,-250);await sleep(1200);}},
};

async function setUp(browser,scene){
  const context=await browser.newContext({viewport:SIZE,deviceScaleFactor:1});
  const page=await context.newPage();
  await page.addInitScript(CURSOR);
  await page.goto(APP+"#home");
  const me=await page.evaluate(async()=>(await (await fetch("/api/v1/auth/me",{credentials:"include"})).json()));
  const userId=me?.user?.id??me?.id;
  if(!userId)throw new Error("not signed in to the local app");
  await page.evaluate(async({userId,mode,project})=>{
    localStorage.setItem(`creativefield.workspace-mode:${userId}`,mode);localStorage.setItem("creativefield.welcome.v2","dismissed");localStorage.setItem("cf.canvas.tip.material-drop","1");
    if(!project)return;
    const listed=await (await fetch("/api/v1/workspaces",{credentials:"include"})).json();
    for(const ws of Array.isArray(listed)?listed:listed.workspaces??[])localStorage.setItem(`comfyfield.project:v1:${userId}:${ws.id}`,project);
  },{userId,mode:scene.mode,project:PROJECT});
  await page.goto(APP+"#"+scene.hash);await page.reload();
  await page.waitForLoadState("networkidle").catch(()=>{});await sleep(2500);await closeOverlays(page);
  return {context,page};
}

/** Records what the page shows while `act` runs: Chrome's screencast frames, each held until the next one. */
async function record(page,act,dir){
  const cdp=await page.context().newCDPSession(page),frames=[];
  cdp.on("Page.screencastFrame",({data,metadata,sessionId})=>{
    const file=join(dir,`f${String(frames.length).padStart(4,"0")}.jpg`).replace(/\\/g,"/");
    writeFileSync(file,Buffer.from(data,"base64"));frames.push({file,at:metadata.timestamp});
    void cdp.send("Page.screencastFrameAck",{sessionId}).catch(()=>{});
  });
  await cdp.send("Page.startScreencast",{format:"jpeg",quality:92,maxWidth:SIZE.width,maxHeight:SIZE.height,everyNthFrame:1});
  await sleep(300);const start=Date.now()/1000;await act(page);await sleep(300);const end=Date.now()/1000;
  await cdp.send("Page.stopScreencast");
  if(!frames.length)throw new Error("no frames");
  /* Concat list: every frame lasts until the next; the clip starts with the frame on screen when the action began. */
  const list=frames.map((f,i)=>({...f,until:i+1<frames.length?frames[i+1].at:end})).filter(f=>f.until>start);
  const lines=list.flatMap(f=>[`file '${f.file}'`,`duration ${Math.max(0.001,f.until-Math.max(f.at,start)).toFixed(3)}`]);
  lines.push(`file '${list[list.length-1].file}'`);
  writeFileSync(join(dir,"list.txt"),lines.join("\n"));
  return {list:join(dir,"list.txt"),length:end-start};
}

/** 16:10 out of a 16:9 (or any) source: the largest centred window, then 640x400. */
function cut(id,{from,seconds,square,top=null}){
  const out=join(OUT,`${id}.mp4`);
  execFileSync("ffmpeg",["-v","error","-y","-i",from,"-t",String(seconds),"-an","-vf",`${square?"scale=iw:iw,":""}crop='min(iw,ih*1.6)':'min(ih,iw/1.6)'${top===null?"":`:(iw-ow)/2:${top}`},scale=640:400:flags=lanczos,fps=24`,"-c:v","libx264","-preset","slow","-crf","27","-pix_fmt","yuv420p","-movflags","+faststart",out]);
  console.log("cut",id,from);
}

const executablePath=process.env.CHROMIUM_PATH||undefined;
const browser=await chromium.launch(executablePath?{executablePath}:{});
mkdirSync(OUT,{recursive:true});
try{
  for(const [id,source] of Object.entries(CUTS))if(!shots&&(!only||only.includes(id)))cut(id,source);
  for(const [id,scene] of Object.entries(SCENES)){
    if(only&&!only.includes(id))continue;
    if(shots){const {context,page}=await setUp(browser,scene);await page.screenshot({path:join(OUT,`${id}.shot.png`)});await context.close();console.log("shot",id);continue;}
    const dir=mkdtempSync(join(tmpdir(),"nav-rec-"));
    try{
      const {context,page}=await setUp(browser,scene);
      const crop=scene.prepare?await scene.prepare(page):null;
      const {list,length}=await record(page,scene.act,dir);
      await context.close();
      const out=join(OUT,`${id}.mp4`);
      execFileSync("ffmpeg",["-v","error","-y","-f","concat","-safe","0","-i",list,"-t",Math.min(6,length).toFixed(2),"-an","-vf",`${crop?`crop=${crop.w}:${crop.h}:${crop.x}:${crop.y},`:""}fps=24,scale=640:400:flags=lanczos`,"-c:v","libx264","-preset","slow","-crf","27","-pix_fmt","yuv420p","-movflags","+faststart",out]);
      console.log("clip",id,`${length.toFixed(1)} s`,existsSync(out));
    }finally{await removeTree(dir);}
  }
}finally{await browser.close();}

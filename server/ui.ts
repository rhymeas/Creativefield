import {readFile, stat} from "node:fs/promises";
import {existsSync} from "node:fs";
import path from "node:path";
import type {FastifyInstance} from "fastify";
import fastifyStatic from "@fastify/static";
import {sendPage} from "./static-page";

/** The public website, which also serves every article's films and pictures. */
const WEBSITE="https://www.creativefield.app";

/** Only trusted build assets are public. Disk media stays behind workspace authorization. */
export async function serveTeamUi(app:FastifyInstance,root:string,nodeEditorOrigin?:string,frameOrigins:string[]=[],hosted=false) {
  const htmlPath=path.join(root,"index.html");
  let htmlCache:{mtimeMs:number;size:number;html:string}|undefined;
  const readHtml=async()=>{
    const info=await stat(htmlPath);
    if(htmlCache&&htmlCache.mtimeMs===info.mtimeMs&&htmlCache.size===info.size)return htmlCache.html;
    const source=await readFile(htmlPath,"utf8");
    if(!/<head(?:\s[^>]*)?>/i.test(source))throw new Error("Team UI build has no head element");
    const html=source.replace(/<head(?:\s[^>]*)?>/i,head=>`${head}<meta name="comfyfield-mode" content="team">${hosted?'<meta name="creativefield-site" content="hosted">':""}`);
    htmlCache={mtimeMs:info.mtimeMs,size:info.size,html};
    return html;
  };
  // Fail fast for a wrong build directory, but do not retain its hashed entry names.
  // A later build replaces index.html while this API process may still have active jobs.
  await readHtml();
  /* Every file here carries its content hash in its name (Vite), so the browser keeps it for good: a reload asks
     for index.html only (no-store, below) and finds the new names there (perf check 2026-12-04: 15+ revalidations). */
  const preCompressed = existsSync(path.join(root, ".web-compressed"));
  if (preCompressed) {
    app.addHook("onSend", async (request, reply, payload) => {
      const route = request.routeOptions.url;
      if (route === "/assets/*") reply.header("Vary", "Accept-Encoding");
      // Public samples can change without a new filename. Never extend freshness for
      // manifests, private media, API responses or error pages.
      if ((route === "/examples/*" || route === "/reels/*") &&
          [200, 206, 304].includes(reply.statusCode) &&
          /\.(?:webp|png|jpe?g|avif|mp4|webm)(?:\?|$)/i.test(request.url.split("?")[0])) {
        reply.header("Cache-Control", "public, max-age=3600, stale-while-revalidate=86400");
      }
      return payload;
    });
  }
  await app.register(fastifyStatic,{root:path.join(root,"assets"),prefix:"/assets/",decorateReply:false,redirect:false,index:false,maxAge:31536000000,immutable:true,preCompressed});
  // Vite copies the reviewed model-card reels beside assets, not inside it.
  // Expose only that build directory; never the workspace storage or build root.
  await app.register(fastifyStatic,{root:path.join(root,"reels"),prefix:"/reels/",decorateReply:false,redirect:false,index:false});
  // Example pictures for the tool cards (public/examples, listed in its index.json).
  await app.register(fastifyStatic,{root:path.join(root,"examples"),prefix:"/examples/",decorateReply:false,redirect:false,index:false});
  /* The desktop app ships without the films and pictures of the website's articles (scripts/desktop-trim.mjs): opened
     there, an article shows the website's copies. Nothing else in the app loads from the website. */
  const online=!existsSync(path.join(root,"examples","journal"));
  if(online)app.get("/examples/journal/*",async(request,reply)=>reply.redirect(WEBSITE+request.url.split("?")[0]));
  // Files the Guide offers for download (public/downloads: the storytelling skill, packed by scripts/narrative-engine/package.mjs).
  await app.register(fastifyStatic,{root:path.join(root,"downloads"),prefix:"/downloads/",decorateReply:false,redirect:false,index:false});
  /* Browsers ask for the icon at the site root, not under /assets. Without this every page load
     logged a 404 and the tab fell back to a generic globe. */
  const favicon=async(_request:unknown,reply:any)=>{
    try{
      const svg=await readFile(path.join(root,"icons","favicon.svg"));
      return reply.header("Cache-Control","public, max-age=86400").type("image/svg+xml").send(svg);
    }catch{
      return reply.code(204).send();
    }
  };
  /* The worker that keeps a hosted guest's files in their browser. It must sit at the root to reach /api. */
  app.get("/sw.js",async(_request,reply)=>reply.header("Cache-Control","no-cache").type("text/javascript; charset=utf-8").send(await readFile(path.join(root,"sw.js"))));
  // Home-screen install: the manifest and its icons sit at the root of the build (public/). No caching worker: pages stay fresh.
  app.get("/manifest.webmanifest",async(_request,reply)=>reply.header("Cache-Control","no-cache").type("application/manifest+json; charset=utf-8").send(await readFile(path.join(root,"manifest.webmanifest"))));
  await app.register(fastifyStatic,{root:path.join(root,"icons"),prefix:"/icons/",decorateReply:false,redirect:false,index:false,maxAge:86400000});
  app.get("/favicon.svg",favicon);
  app.get("/favicon.ico",favicon);
  /* The "updating" page below asks for the app again until it is built. */
  app.get("/updating.js",async(_request,reply)=>reply.header("Cache-Control","no-cache").type("text/javascript; charset=utf-8").send("setTimeout(()=>location.reload(),2000);"));
  app.get("/",async(_request,reply)=>{
    reply.header("Cache-Control","no-store")
      .header("Content-Security-Policy",`default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:${online?` ${WEBSITE}`:""}; media-src 'self' blob:${online?` ${WEBSITE}`:""}; connect-src 'self'; frame-src ${["'self'",nodeEditorOrigin,...frameOrigins,"https://www.youtube.com"].filter(Boolean).join(" ")||"'none'"}; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`);
    let html:string;
    try{html=await readHtml();}
    catch{return sendPage(reply.header("Retry-After","1"),503,{tone:"working",title:"CreativeField is updating",text:"This page opens by itself.",script:"/updating.js"});}
    return reply.type("text/html; charset=utf-8").send(html);
  });
}

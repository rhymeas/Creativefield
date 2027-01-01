/* Which build this is: version and short commit, so two deploys of one version can be told apart. The pages get it as
   `virtual:build-stamp`; a build writes the same two facts to build.json for /api/v1/health (server/build-stamp.ts).
   Nothing else goes in: no branch, no path. The public copy has no history of its own, so no commit is fine too. */
import {execFileSync} from "node:child_process";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import type {Plugin} from "vite";

export type BuildStamp={version:string;commit:string};

/** Railway names the commit; elsewhere git is asked, if there is a repository. */
export function buildStamp(root:string,env:NodeJS.ProcessEnv=process.env):BuildStamp{
  const {version}=JSON.parse(readFileSync(join(root,"package.json"),"utf8")) as {version:string};
  let commit=env.RAILWAY_GIT_COMMIT_SHA?.trim()??"";
  if(!commit)try{commit=execFileSync("git",["rev-parse","--short","HEAD"],{cwd:root,encoding:"utf8",stdio:["ignore","pipe","ignore"]}).trim();}catch{/* no git, no repository */}
  return {version,commit:/^[0-9a-f]{7,40}$/i.test(commit)?commit.slice(0,7):""};
}

export function buildStampPlugin():Plugin{
  const id="virtual:build-stamp";
  let stamp:BuildStamp,root=process.cwd();
  return {
    name:"creativefield-build-stamp",
    configResolved(config){root=config.root;stamp=buildStamp(root);},
    resolveId(name){if(name===id)return "\0"+id;},
    load(name){if(name==="\0"+id)return "export default "+JSON.stringify(stamp);},
    generateBundle(){this.emitFile({type:"asset",fileName:"build.json",source:JSON.stringify(stamp)});},
  };
}

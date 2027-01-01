import {spawn} from "node:child_process";
import {mkdir,readFile,realpath,rm,writeFile} from "node:fs/promises";
import path from "node:path";
import {addOurs,pgBinaries,plainData} from "./plain-path.mjs";

/** How PostgreSQL's control program is started. On Windows `detached` cancels `windowsHide`: the program then has no
 *  console, so the command window it opens for the database gets a visible one of its own (black window at every start,
 *  user 2026-12-27). Hidden without `detached` it has its own invisible console, which also keeps Ctrl+C away; elsewhere
 *  the separate process group does that. The database is a grandchild and outlives this program either way. */
export const hiddenControl={windowsHide:true,detached:process.platform!=="win32",stdio:"ignore"};

function control(file,args,options){
  return new Promise((resolve,reject)=>{
    const child=spawn(file,args,hiddenControl);
    let settled=false;
    const finish=(error)=>{if(settled)return;settled=true;clearTimeout(timer);error?reject(error):resolve();};
    const timer=setTimeout(()=>{child.kill();finish(new Error("PostgreSQL control command timed out; inspect this cluster before continuing."));},options.timeout);
    child.on("error",finish);child.on("exit",code=>finish(code===0?null:new Error(`PostgreSQL control exited ${code}; inspect ${path.join(args[1],"launcher.log")}.`)));
  });
}

/** initdb on Windows: the library's own run cannot take a plain path, and its password file in the temp folder stays
 *  behind when the start is killed. This one is beside the database, removed before and after. */
async function initialiseCluster(initdb,data,options,run=spawn){
  const secret=path.join(path.dirname(data),"database-password.tmp");
  // initdb drops the Administrators group on Windows. A folder created by an
  // elevated launcher may otherwise be writable only through that group, so this
  // account gets its own right. Inherited rights stay on purpose, as in earlier
  // releases: it is the price of the portable app opening its data from another
  // account or PC. Accepted risk: on a drive whose root grants other Windows
  // accounts modify rights (typical for a second internal or external drive),
  // those accounts can read and change the database folder, including its
  // configuration files, through which PostgreSQL can be made to run commands as
  // the person who starts CreativeField. Under the user profile only this
  // account, SYSTEM and Administrators have access.
  // Do not change access to a pre-existing cluster, even on a repeated start.
  const created = await mkdir(data,{recursive:true});
  if (created) {
    try { addOurs(data); }
    catch {
      // A drive without Windows ACLs can still be writable. Let initdb check it.
    }
  }
  await rm(secret,{force:true});
  try{
    await writeFile(secret,`${options.password}\n`,{mode:0o600});
    await new Promise((resolve,reject)=>{
      // The database program's own report is kept back and shown only when it fails (COMFYFIELD_DEBUG: as it comes).
      const said=[];
      const child=run(initdb,[`--pgdata=${data}`,"--auth=password",`--username=${options.user}`,`--pwfile=${secret}`,"--lc-messages=C",...options.initdbFlags??[]],{windowsHide:true,stdio:process.env.COMFYFIELD_DEBUG?"inherit":["ignore","pipe","pipe"]});
      let settled=false,grace;
      const finish=error=>{
        if(settled)return;
        settled=true;clearTimeout(limit);clearTimeout(grace);
        // A process left behind can hold the pipes open; they must not keep the start waiting.
        child.stdout?.destroy?.();child.stderr?.destroy?.();
        if(!error)return resolve();
        if(said.length)process.stderr.write(said.join(""));
        reject(error);
      };
      const ended=code=>finish(code===0?null:new Error(`Preparing the local database failed (initdb exited ${code}).`));
      const limit=setTimeout(()=>{child.kill?.();finish(new Error("Preparing the local database took more than 5 minutes and was stopped."));},300000);
      child.stdout?.on("data",chunk=>said.push(chunk));child.stderr?.on("data",chunk=>said.push(chunk));
      child.on("error",finish);
      // "close" waits for the last of the output; after "exit" it gets 2 seconds for that.
      child.on("exit",code=>{grace=setTimeout(ended,2000,code);});
      child.on("close",ended);
    });
  }finally{await rm(secret,{force:true,maxRetries:5,retryDelay:500});}
}

/** Persistent launcher clusters use pg_ctl, not the library's Windows force-kill. */
export async function createPersistentPostgres(options,dependencies={}){
  if(options.persistent===false)throw new Error("This launcher preserves persistent database files.");
  const Base=dependencies.Base??(await import("embedded-postgres")).default;
  const read=dependencies.readFile??readFile,canonical=dependencies.realpath??realpath,execute=dependencies.execute??control;
  const binaries=dependencies.binaries??(()=>pgBinaries(path.dirname(path.resolve(options.databaseDir))));
  // Comparisons use the real folder; PostgreSQL's programs get one they can read.
  const forPg=()=>plainData(options.databaseDir);
  const probe=dependencies.probe??(async()=>{
    const {Client}=await import("pg"),client=new Client({host:"127.0.0.1",port:options.port,user:options.user,password:options.password,database:"postgres",connectionTimeoutMillis:5000});
    try{await client.connect();return (await client.query("SELECT current_setting('data_directory') AS directory,current_setting('port') AS port")).rows[0];}finally{await client.end();}
  });
  let directory=path.resolve(options.databaseDir);
  const key=p=>process.platform==="win32"?p.toLowerCase():p;
  const identity=async()=>{
    const lines=(await read(path.join(directory,"postmaster.pid"),"utf8")).trim().split(/\r?\n/);
    const record={pid:Number(lines[0]),directory:await canonical(lines[1]),startedAt:lines[2],port:Number(lines[3])};
    if(!Number.isInteger(record.pid)||record.pid<=0||!/^\d+$/.test(record.startedAt)||record.port!==options.port||key(record.directory)!==key(directory))throw new Error("PostgreSQL cluster ownership does not match this launcher.");
    return record;
  };
  // The library's own report (its initdb run outside Windows) is kept back the same way.
  const said=[],quiet=process.env.COMFYFIELD_DEBUG?{}:{onLog:message=>{said.push(message);}};
  const instance=new Base({...quiet,...options,persistent:true});
  let owned=null,borrowed=null,starting=false,stopping=null;
  const prepare=instance.initialise?.bind(instance);
  if(process.platform==="win32")instance.initialise=async()=>initialiseCluster((await binaries()).initdb,forPg(),options,dependencies.spawn);
  else if(prepare)instance.initialise=async()=>{try{await prepare();}catch(error){for(const message of said)console.error(message);throw error;}};
  instance.start=async()=>{
    if(owned||borrowed||starting||stopping)throw new Error("This PostgreSQL launcher already has an active lifecycle.");
    if(options.postgresFlags?.length)throw new Error("Custom PostgreSQL launch flags are not supported by this persistent launcher.");
    starting=true;
    try{
      directory=await canonical(directory);
      let existing;
      try{existing=await identity();}catch(error){if(error.code!=="ENOENT")throw error;}
      if(existing){
        const facts=await probe(),after=await identity();
        if(key(await canonical(facts.directory))!==key(directory)||Number(facts.port)!==options.port||after.pid!==existing.pid||after.startedAt!==existing.startedAt)throw new Error("Existing PostgreSQL does not match this data directory and port.");
        borrowed=after;return;
      }
      const {pg_ctl}=await binaries();
      /* Up to 3 minutes: after an unclean shutdown PostgreSQL first recovers and syncs its files. On 2026-12-02 that took
         36 s after a reboot; with a 30 s wait the app gave up and told the person to restart the computer again. */
      await execute(pg_ctl,["-D",forPg(),"-l",path.join(forPg(),"launcher.log"),"-o",`-p ${options.port}`,"-w","-t","180","start"],{...hiddenControl,timeout:185000,maxBuffer:262144});
      owned=await identity();
    }finally{starting=false;}
  };
  instance.createDatabase=async name=>{
    if(!owned&&!borrowed)throw new Error("Start this launcher's PostgreSQL cluster first.");
    const {Client}=await import("pg"),client=new Client({host:"127.0.0.1",port:options.port,user:options.user,password:options.password,database:"postgres"});
    try{await client.connect();await client.query(`CREATE DATABASE ${client.escapeIdentifier(name)}`);}finally{await client.end();}
  };
  instance.stop=()=>{
    if(stopping)return stopping;
    if(borrowed){borrowed=null;return Promise.resolve();}
    if(!owned)return Promise.resolve();
    // Retain a failed attempt; exit hooks must not silently retry or force-kill.
    stopping=(async()=>{
      let current;
      try{current=await identity();}catch(error){if(error.code==="ENOENT"){owned=null;return;}throw error;}
      if(current.pid!==owned.pid||current.startedAt!==owned.startedAt)throw new Error("PostgreSQL ownership changed; refusing to stop a different process.");
      const {pg_ctl}=await binaries();
      try{
        await execute(pg_ctl,["-D",forPg(),"-m","fast","-w","-t","30","stop"],{...hiddenControl,timeout:35000,maxBuffer:262144});
      }catch(error){
        // Console Ctrl+C can also reach PostgreSQL directly before pg_ctl does.
        try{await read(path.join(directory,"postmaster.pid"),"utf8");}catch(lookup){if(lookup.code==="ENOENT"){owned=null;return;}throw lookup;}
        throw error;
      }
      try{await read(path.join(directory,"postmaster.pid"),"utf8");throw new Error("PostgreSQL stop returned but its identity file remains.");}catch(error){if(error.code!=="ENOENT")throw error;}
      owned=null;
    })();
    const attempt=stopping;
    void attempt.then(()=>{stopping=null;},()=>{});
    return attempt;
  };
  return instance;
}

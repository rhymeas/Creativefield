/** A press that makes several runs sends them one after another. When one is turned down or its answer is lost, the
 *  board records the runs already made and keeps the rest, so Try again sends only those. */

export type Job<T extends {id:string}=Made>=()=>Promise<T>;
export type Made={id:string;label?:string};
/** What an error carries when a press stopped part way. */
export type Stopped<T extends {id:string}=Made>={made:T[];rest:Job<T>[]};
export const stoppedAt=<T extends {id:string}=Made>(error:unknown)=>(error as Partial<Stopped<T>>).rest?error as Stopped<T>:undefined;

export async function sendAll<T extends {id:string}>(jobs:readonly Job<T>[]):Promise<T[]>{
  const made:T[]=[];
  for(const [index,job] of jobs.entries()){
    try{made.push(await job());}
    catch(error){throw Object.assign(error as Error,{made,rest:jobs.slice(index)});}
  }
  return made;
}

/** Puts runs on the board: `fresh` are the new ones, `all` every run of this press, `whole` when nothing is left. */
export type Record=(fresh:Made[],all:Made[],whole:boolean)=>void;
/** A press still to be finished, by block. */
export type Left=Map<string,{jobs:Job[];made:Made[];record:Record}>;

/** A press that stopped: records what it made and keeps what is left. `before`: the runs recorded earlier. */
export function keepRest(left:Left,key:string,error:unknown,before:Made[],record:Record){
  const part=stoppedAt(error);if(!part)return;
  const all=[...before,...part.made];
  if(part.made.length)record(part.made,all,false);
  left.set(key,{jobs:part.rest,made:all,record});
}

export async function sendRecorded(left:Left,key:string,jobs:Job[],record:Record,before:Made[]=[]){
  left.delete(key);
  try{const fresh=await sendAll(jobs);record(fresh,[...before,...fresh],true);}
  catch(error){keepRest(left,key,error,before,record);throw error;}
}

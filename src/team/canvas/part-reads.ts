import {BoundedCache} from "../../bounded-cache";
import type {PartMap} from "../../image/part-map";
import {partMemory} from "../../image/part-memory";

type Job=Promise<PartMap|undefined>;
type Read={job:Job;state:"reading"|"ready";map?:PartMap};

// One owner for both a pending read and its result. A resolved promise
// retains the same large typed arrays as a second cache of ready maps.
export const PART_READ_LIMIT=8;
export class PartReads {
  private readonly entries=new BoundedCache<string,Read>(PART_READ_LIMIT);
  has(id:string){return this.entries.has(id);}
  peek(id:string){return this.entries.peek(id);}
  get(id:string){
    const read=this.entries.get(id);
    if(read)partMemory.touch(read);
    return read?.job;
  }
  private remove(id:string){
    const read=this.peek(id);
    if(read)partMemory.forget(read);
    this.entries.delete(id);
  }
  set(id:string,job:Job,active?:string){
    if(active)this.get(active);
    this.remove(id);
    if(this.entries.size===PART_READ_LIMIT)this.remove(this.entries.keys().next().value!);
    const read:Read={job,state:"reading"};
    this.entries.set(id,read);
    void job.then(map=>{
      if(this.peek(id)!==read)return;
      read.state="ready";
      read.map=map;
      if(map)partMemory.keep(read,map,()=>this.entries.delete(id));
    },()=>this.delete(id,job));
  }
  delete(id:string,job:Job){
    if(this.peek(id)?.job===job)this.remove(id);
  }
  retain(ids:Set<string>){
    for(const id of this.entries.keys())if(!ids.has(id))this.remove(id);
  }
  forgetMisses(){
    for(const id of this.entries.keys()){
      const read=this.peek(id);
      if(read?.state==="ready"&&!read.map)this.entries.delete(id);
    }
  }
  clear(){for(const id of this.entries.keys())this.remove(id);}
}

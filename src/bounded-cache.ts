/** Small in-memory results that can always be recomputed. Keep the most recently used entries. */
export class BoundedCache<K,V> {
  private readonly entries=new Map<K,V>();
  constructor(private readonly limit:number){
    if(!Number.isSafeInteger(limit)||limit<1)throw new RangeError("Invalid cache limit");
  }
  get size(){return this.entries.size;}
  keys(){return this.entries.keys();}
  peek(key:K){return this.entries.get(key);}
  has(key:K){return this.entries.has(key);}
  get(key:K){
    const value=this.entries.get(key);
    if(value!==undefined){
      this.entries.delete(key);
      this.entries.set(key,value);
    }
    return value;
  }
  set(key:K,value:V){
    this.entries.delete(key);
    this.entries.set(key,value);
    if(this.entries.size>this.limit)this.entries.delete(this.entries.keys().next().value!);
  }
  delete(key:K){return this.entries.delete(key);}
  clear(){this.entries.clear();}
}

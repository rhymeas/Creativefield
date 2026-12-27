/** A yes or no saved on the server: shown at once and put back when saving fails. False says it was not saved. */
export async function saveSwitch(next:boolean,set:(on:boolean)=>void,save:()=>Promise<unknown>):Promise<boolean>{
  set(next);
  try{await save();return true;}catch{set(!next);return false;}
}

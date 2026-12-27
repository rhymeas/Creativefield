/* The first setup shows one problem at a time (rule 36). Order: what was just pressed, then what blocks everything, then the
   install, then the steps after it. A stop by the person is not a failure. */
export const NVIDIA_DRIVER_URL="https://www.nvidia.com/en-us/drivers/";
export const PAUSED_NOTE="Downloaded files are kept, so Try again picks up right where it left off.";

export type SetupCard={title:string;text:string;details?:string;calm?:true;driver?:true;again?:()=>void};

export function setupProblem(input:{driverTooOld:boolean;error?:{title:string;text:string;details?:string;again?:()=>void};
  engine?:{reason:string;details?:string};setup?:{reason:string};press?:string}):SetupCard|undefined{
  const {driverTooOld,error,engine,setup,press}=input;
  if(error)return error;
  if(driverTooOld)return {title:"Graphics driver is too old",text:"Install the newest NVIDIA driver (580 or later), then restart the computer.",driver:true};
  const reason=engine?.reason??setup?.reason??press;
  if(!reason)return undefined;
  if(/^stopped\.?$/i.test(reason))return {title:"Stopped",text:`You stopped the setup. ${PAUSED_NOTE}`,calm:true};
  return {title:"Setup did not finish",text:`${reason} ${PAUSED_NOTE}`,details:engine?.details};
}

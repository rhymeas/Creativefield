/** What each video effect needs and does, in plain words. Technical notes stay in the manifest description. */
export type EffectGuide={
  summary:string;
  steps:Array<{title:string;text:string}>;
};

const GUIDES:Record<string,EffectGuide>={
  "h3-effects-hyperflow":{
    summary:"Turns a photo into a short video with a chosen effect.",
    steps:[
      {title:"Add a photo",text:"Choose the picture you want to animate."},
      {title:"Choose an effect",text:"Pick a look, such as Fire breath or Storm magic."},
      {title:"Generate the clip",text:"Choose Normal, Upscale or HD upscale, then press Generate."},
    ],
  },
};

export function effectGuide(capabilityId:string):EffectGuide|undefined{return GUIDES[capabilityId];}

/** Label and placeholder for the prompt field of an effect screen; undefined when the manifest label already fits. */
export function effectPromptCopy(guide:EffectGuide|undefined):{label:string;placeholder:string}|undefined{
  return guide?{label:"Describe the new look",placeholder:"Say the new look, for example a watercolor painting"}:undefined;
}

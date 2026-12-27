/* Prompt templates: words a person wrote once and wants again, kept on this computer (localStorage). The larger
   prompt editor lists them (PromptField's Templates), saves the current words as one and deletes one. */
import {characterSheet} from "../capabilities/prompt-templates/character-sheet";
import {locationPlate} from "../capabilities/prompt-templates/location-plate";

export type PromptTemplate={id:string;name:string;text:string};

/** The app's own templates, listed first and never deleted (user 2026-12-14: "we have a built-in character creation
 *  template and one for locations, why are they not selectable"). The words come from the one shared source
 *  (cf-templates.js via src/capabilities/prompt-templates), as Canvas Character sheet and the Film Studio use them;
 *  square brackets mark what the person fills in. */
export const BUILT_IN_TEMPLATES:readonly PromptTemplate[]=[
  {id:"builtin-character",name:"Character sheet",text:characterSheet({who:"[WHO: specific age, heritage if relevant, build, hair, facial hair]",turn:"[left/right]",wardrobe:"[exact garments and exact colours, fit, length, any always-carried prop]",detail:"[visible pores, age-true texture, 1–2 specific imperfections]"})},
  {id:"builtin-character-image",name:"Character sheet of @Image 1",text:characterSheet({reference:true})},
  {id:"builtin-location",name:"Location plate",text:locationPlate({place:"[LOCATION, era and budget]",height:"[height]",lens:"[lens]",direction:"[direction the camera faces and what it looks through or past]",aperture:"[aperture]",
    actionZone:"[where the characters will stand or sit, the props they use there]",lightSource:"[named practical source above or in front of it]",lights:"[each source, where it is, its quality and colour temperature, what it lights]",dark:"[corridor/background]",
    colours:{dominant:{colour:"[dominant colour]",from:"[walls/floor/shadow]"},secondary:{colour:"[secondary]",from:"[furniture/materials]"},accent:{colour:"[accent]",from:"[small object near the action]"}},
    planes:{foreground:"[framing element, soft/dark]",midground:"[action zone]",background:"[room details]"},wear:"[2–3 specific signs of use]"})},
];
export const TEMPLATES_KEY="creativefield.promptTemplates";
const KEY=TEMPLATES_KEY;
const MAX=40;

/** A template is named by its first words, so a list reads like the prompts it holds. */
export function templateName(text:string,words=6):string{
  const parts=text.trim().replace(/\s+/g," ").split(" ");
  return parts.length>words?`${parts.slice(0,words).join(" ")}…`:parts.join(" ");
}

export function readTemplates():PromptTemplate[]{
  try{
    const list=JSON.parse(localStorage.getItem(KEY)??"[]") as unknown;
    return Array.isArray(list)?list.filter((item):item is PromptTemplate=>!!item&&typeof item.id==="string"&&typeof item.text==="string"&&typeof item.name==="string"):[];
  }catch{return [];}
}

function write(list:PromptTemplate[]):PromptTemplate[]{
  try{localStorage.setItem(KEY,JSON.stringify(list));}catch{/* not saved; the list still shows this session */}
  return list;
}

/** Newest first; the same words are kept once, and the list holds the latest 40. */
export function saveTemplate(text:string):PromptTemplate[]{
  const words=text.trim();
  if(!words)return readTemplates();
  const rest=readTemplates().filter(item=>item.text!==words);
  return write([{id:`t${Date.now().toString(36)}${Math.random().toString(36).slice(2,6)}`,name:templateName(words),text:words},...rest].slice(0,MAX));
}

export function deleteTemplate(id:string):PromptTemplate[]{
  return write(readTemplates().filter(item=>item.id!==id));
}

/* "Make the armchair #1F6F8B" read by rules: one named object, one exact colour. The server answers such a request
   with the app's instant recolour (server/exact-recolour.ts); anything unclear stays with the AI edit. Pure. */
import {qualifiesFor} from "../capabilities/tasks";

export const EXACT_COLOUR_CAPABILITY="exact-recolour";
export const EXACT_COLOUR_TITLE="Exact colour";
/** The app's own sentences around a person's words (editor/ai.ts and editor/modify-references.ts write them). */
export const MODIFY_APP_SENTENCES="Apply the requested change fully. If the request replaces or transforms a subject or object, show the intended result rather than a blend with traits that contradict the request. Keep unrelated parts unchanged.";
export const H3_EDIT_PREFIX="Edit <Picture 1>. ";

export type ExactColour={target:string;hex:string};

const COLOUR="(?:red|orange|yellow|green|blue|purple|violet|pink|brown|black|white|grey|gray|gold|golden|silver|teal|cyan|magenta|beige|navy|turquoise|maroon|olive|bronze|copper|cream|ivory|amber|lime|coral|mint|indigo|lilac|lavender|burgundy|mustard|terracotta|sage|petrol|khaki|tan|peach|salmon|crimson|scarlet|emerald|azure|aqua|charcoal|sand|rust|plum|ochre|dark|light|deep|pale|bright|muted|soft|warm|cool)";
const FILL=`(?:(?:${COLOUR}|a|an|the|colou?r|hex|shade|of|value|code) )*`;
const HEX="#([0-9a-f]{6}|[0-9a-f]{3})";
const AFTER=`(?: \\(?${COLOUR}(?: ${COLOUR})*\\)?)?`;
/** "Paint a red car" asks for a new one, so the object has to be a certain one. */
const DET="(?:the|this|that|these|those|my|our|his|her|their) ";
const sentence=(body:string)=>new RegExp(`^(?:please )?${body}${FILL}${HEX}${AFTER}$`);
const SENTENCES=[
  sentence(`(?:change|make|set|turn) (?:the )?colou?r of ${DET}(.+?) (?:(?:to|into) )?`),
  sentence(`(?:change|make|set|turn) ${DET}(.+?)['’]s colou?r (?:(?:to|into) )?`),
  sentence(`(?:make|turn|paint|dye|change|recolou?r|colou?r) ${DET}(.+?) (?:(?:to|into|in|with) )?`),
];
/** Not one named object: a pronoun, the whole picture, light, a position or a number. */
const UNCLEAR=new Set(("it its them him her me this that these those everything anything something all both rest same picture photo image photograph scene background foreground "
  +"text light lighting lights left right first second third front back rear top bottom middle centre center other another one ones number page room issue ticket").split(" "));
/** The only words allowed before the object ("the old leather armchair"), next to colours. Behind the object they would be
 *  a second wish ("make the armchair leather #..."), so every other wording stays with the AI edit. */
const DESCRIBES=new Set(("leather velvet wool woolen linen cotton silk satin denim suede fur fabric wood wooden oak walnut pine bamboo rattan metal metallic steel chrome brass "
  +"iron aluminium aluminum marble stone concrete brick ceramic porcelain clay glass crystal plastic rubber paper cardboard neon "
  +"matte matt glossy shiny smooth rough fluffy furry knitted woven striped checked checkered plaid dotted spotted floral patterned plain "
  +"big small large tiny huge little tall short long wide narrow thick thin slim round square oval curved curly wavy straight open closed empty "
  +"old new vintage retro modern antique classic rustic worn faded electric").split(" "));
/** Everyday objects named with two nouns. */
const TWO_NOUNS=new Set(("coffee mug,coffee cup,coffee table,tea cup,tea pot,side table,dining table,dining chair,office chair,desk chair,desk lamp,floor lamp,table lamp,lamp shade,"
  +"plant pot,flower pot,front door,garage door,car door,kitchen cabinet,bed frame,door frame,window frame,picture frame,bike frame,bicycle frame,throw pillow,shower curtain,"
  +"t shirt,polo shirt,baseball cap,sun hat,rain coat,rain jacket,puffer jacket,hand bag,shoulder bag,water bottle,phone case,book cover,sports car,race car,fire truck").split(","));
const COLOUR_WORD=new RegExp(`^${COLOUR}$`);
/** One named object: its noun, or a known pair of nouns, with nothing but describing words before it. */
function namesOneObject(target:string):boolean{
  const words=target.split(" "),last=words.pop()!;
  if(UNCLEAR.has(last)||COLOUR_WORD.test(last)||(words.length&&DESCRIBES.has(last)))return false;
  if(words.length&&TWO_NOUNS.has(`${words.at(-1)} ${last.replace(/s$/,"")}`))words.pop();
  return words.every(word=>DESCRIBES.has(word)||COLOUR_WORD.test(word));
}
/** "Turn it into a/an ..." and "into gold" ask for another thing, not for a colour. */
const OTHER_THING=new RegExp(` (?:into|to) (?:an? (?!(?:shade|colou?r|hex|(?!orange|peach|plum|lime|olive|coral|mint|salmon|sand)${COLOUR}) )[a-z]|(?:gold|golden|silver|bronze|copper|terracotta|sand|ivory|charcoal|amber|coral|rust)\\b)`);
const KEEP=/(?:\s*[,.;]|\s)\s*(?:and |but )?(?:(?:keep|leave) (?:everything else|all else|the rest) (?:the same|unchanged|as it is|as is)|nothing else)$/;
const MENTION=/(?:\b(?:in|on|of|from) )?(?:@ ?(?:image|img)? ?1\b|<picture 1>|<image_1>)/g;

/** The person's words without the app's fixed sentences, the picture mention and a "keep the rest" clause. */
function ownWords(prompt:string):string{
  let text=prompt.replace(/\s+/g," ").trim();
  if(text.startsWith(H3_EDIT_PREFIX))text=text.slice(H3_EDIT_PREFIX.length);
  if(text.endsWith(MODIFY_APP_SENTENCES))text=text.slice(0,-MODIFY_APP_SENTENCES.length);
  text=text.toLowerCase().replace(MENTION,"").replace(/\s+/g," ").trim().replace(/[.!]+$/,"");
  return text.replace(KEEP,"").replace(/[.!]+$/,"").trim();
}

/** The object and colour, only when the whole request is that one recolour. */
export function readExactColour(prompt:string):ExactColour|undefined{
  if(prompt.split("#").length!==2)return undefined;
  if(prompt.length>1000)return undefined;
  const text=ownWords(prompt);
  if(text.length>160||OTHER_THING.test(text))return undefined;
  const match=SENTENCES.map(pattern=>pattern.exec(text)).find(Boolean);
  /* "#100" on a jersey is a number; three digits alone are never sure to be a colour. */
  if(!match||/^\d{3}$/.test(match[2]))return undefined;
  const target=match[1].replace(/ colou?r$/,"");
  if(!/^[a-z][a-z'’-]*(?: [a-z][a-z'’-]*){0,4}$/.test(target)||!namesOneObject(target))return undefined;
  const hex=match[2].length===3?[...match[2]].map(digit=>digit+digit).join(""):match[2];
  return {target,hex:`#${hex.toUpperCase()}`};
}

type Pack=Parameters<typeof qualifiesFor>[0]&{category?:string;controls?:ReadonlyArray<{id:string;default?:unknown}>};
/** Another picture shape than the source is a second wish; a tool's own preset shape is not. */
const keepsShape=(controls:Record<string,unknown>,preset:unknown)=>controls.custom_size!==true&&[undefined,"Same as Picture 1",preset].includes(controls.aspect_ratio as string|undefined);
/** A whole run the instant recolour can answer: exactly one picture, given to an image edit or as the reference of a
 *  Create image tool ("make the lamp #2E8B57" on the Create page), by the shared task router. `megapixels` is a size
 *  the person chose themselves. */
export function exactColourRequest(manifest:Pack|undefined,inputs:Record<string,string>|undefined,elementInputs:object|undefined,controls:Record<string,unknown>):ExactColour&{picture:string;megapixels?:number}|undefined{
  if(manifest?.category!=="image"||!(["image.edit","image.modify","image.create"] as const).some(task=>qualifiesFor(manifest,task)))return undefined;
  const pictures=new Set(Object.values(inputs??{})),preset=(id:string)=>manifest.controls?.find(control=>control.id===id)?.default;
  if(pictures.size!==1||!Object.keys(inputs!).every(port=>/^(?:source_image|reference_image(?:_\d+)?)$/.test(port))||Object.keys(elementInputs??{}).length)return undefined;
  const read=typeof controls.prompt==="string"&&keepsShape(controls,preset("aspect_ratio"))?readExactColour(controls.prompt):undefined;
  const size=Number(controls.megapixels);
  return read&&{...read,picture:[...pictures][0],...(size&&size!==Number(preset("megapixels"))?{megapixels:size}:{})};
}

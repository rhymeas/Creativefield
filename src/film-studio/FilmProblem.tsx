// A Film Studio step that failed, where it was pressed (rule 36): what failed, one sentence, Try again, Details.
import {Button,Notice} from "../ds";
import {plainProblem} from "../team/problems";

export type FilmProblem={title:string;/** The technical or server text. */raw:string;retry?:()=>void};
export const filmProblem=(title:string,cause:unknown,retry?:()=>void):FilmProblem=>({title,raw:cause instanceof Error?cause.message:String(cause),retry});

/** Make it real takes the source clip's first frame along as the place picture. When that picture cannot be read or
 *  added, nothing is sent: the person sees why and tries again. Without a picture to take (`place` undefined) it sends. */
export async function sendWithPlace(steps:{place?:()=>Promise<string>;send:(placeAssetId?:string)=>void;fail:(cause:unknown)=>void}):Promise<void>{
  let placeAssetId:string|undefined;
  if(steps.place){
    try{placeAssetId=await steps.place();}catch(cause){steps.fail(cause);return;}
  }
  steps.send(placeAssetId);
}
export async function readPlacePicture(url:string):Promise<Blob>{
  const reply=await fetch(url,{credentials:"same-origin"});
  if(!reply.ok)throw new Error("The clip's picture could not be read.");
  return reply.blob();
}

export function FilmProblemNotice({problem}:{problem:FilmProblem|null}){
  if(!problem)return null;
  const plain=plainProblem(problem.raw);
  return <Notice here tone={plain.calm?"info":"danger"} title={problem.title} details={plain.details}
    actions={problem.retry&&<Button data-once variant="secondary" onClick={problem.retry}>Try again</Button>}>{plain.text}</Notice>;
}

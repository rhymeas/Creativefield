import {useEffect,useState} from "react";
import {Sparkles} from "lucide-react";
import {FieldNote} from "../ds/field-note";
import {plainProblem} from "./problems";
import {Button,InfoButton,Meta,ShimmerText} from "../ds";
import {workspacePath,type Call} from "./api";

/** One shared prompt enhancer for images and videos: the server's Qwen3.5 9B caption model.
 *  Every prompt field imports this hook and button, so there is one request path and one wording. */
export function usePromptExpander({call,workspaceId,getPrompt,setPrompt,disabled=false,notify,video}:{
  call:Call;
  workspaceId:string;
  getPrompt:()=>string;
  setPrompt:(text:string)=>void;
  disabled?:boolean;
  /** Told when it worked; a failure is said at the button (PromptEnhanceTools). */
  notify?:(message:string)=>void;
  /** On a video screen: write a finished video prompt (timed beats, camera, sound) instead of an image caption. */
  video?:{seconds?:number};
}){
  const [busy,setBusy]=useState(false);
  /** Answers with why it did not work, "" when it did. */
  const run=async()=>{
    if(disabled||busy)return "";
    const text=getPrompt().trim();
    if(!text)return "Write a prompt first.";
    setBusy(true);
    try{
      const result=await expandPromptText(call,workspaceId,text,video);
      setPrompt(result.text);
      notify?.(`Prompt expanded${result.seconds?` in ${result.seconds} s`:""}`);
      return "";
    }catch(error){return `The prompt was not enhanced. ${plainProblem((error as Error).message).text}`;}
    finally{setBusy(false);}
  };
  return {busy,run};
}

/** The one request behind Enhance prompt and the larger editor's Help me write (PromptHelp). */
export function expandPromptText(call:Call,workspaceId:string,text:string,video?:{seconds?:number}){
  return call<{text:string;seconds?:number}>(workspacePath(workspaceId,"prompt-expand"),"POST",{prompt:text,...(video?{kind:"video",...(video.seconds?{seconds:video.seconds}:{})}:{})});
}

/** The button and explanation that every prompt field shows in the same place. */
export function PromptEnhanceTools({busy,run,disabled,text}:{/** The prompt as it stands: what was said about an earlier one goes when it changes. */text?:string;busy:boolean;/** Answers with why it did not work (usePromptExpander). */run:()=>unknown;disabled?:boolean}){
  const [failure,setFailure]=useState("");
  useEffect(()=>setFailure(""),[text]);
  return <>
    <Button variant="ghost" disabled={disabled||busy} onClick={()=>{setFailure("");void Promise.resolve(run()).then(said=>setFailure(typeof said==="string"?said:""));}}>
      <Sparkles size={14}/>{busy?<ShimmerText>Enhancing prompt</ShimmerText>:"Enhance prompt"}
    </Button>
    <InfoButton title="Prompt enhancement">
      <Meta>One shared local caption model (Qwen3.5 9B) enhances prompts for images and videos — no cloud, no per-workflow model.</Meta>
      <Meta>It keeps your concrete parts and adds visible detail; Midjourney flags like --ar are removed before the model reads it.</Meta>
    </InfoButton>
    {failure&&<FieldNote>{failure}</FieldNote>}
  </>;
}

/** A prompt template filled in from pictures (server/template-from-pictures.ts): every line kept, the slots read from them. */
export function templateFromPictures(call:Call,workspaceId:string,projectId:string,imageIds:readonly string[],template:string,direction=""){
  return call<{prompt:string;seconds?:number}>(workspacePath(workspaceId,"template-from-pictures"),"POST",{projectId,imageIds:[...imageIds].slice(0,8),template,direction});
}

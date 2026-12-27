/* The editor's two standing problems: the layered document that did not save or open, and the character placement
   draft that was not kept or restored. Both stay until solved. */
import {useState} from "react";
import {Button,Notice} from "../../ds";
import {plainProblem} from "../../team/problems";
import type {useDocuments} from "./use-documents";

/** "Check again" never fails silently: `say` hears whether this press failed. */
export const checkAgain=(refresh:()=>Promise<unknown>,say:(failed:boolean)=>void)=>{say(false);return refresh().then(()=>{},()=>say(true));};

export function EditorNotices({documents,returnDraft,onClearDraft}:{documents:ReturnType<typeof useDocuments>;returnDraft:{error:string;retry:()=>void};onClearDraft:()=>void}){
  const [checkFailed,setCheckFailed]=useState(false);
  const documentProblem=documents.error?plainProblem(documents.error):null;
  const documentNotice=documentProblem&&<Notice priority={60} title={documentProblem.title||(/not opened/i.test(documents.error)?"This document couldn't be opened":"The document didn't save")} actions={<>{/document not saved|not saved/i.test(documents.error)
    ?<Button variant="secondary" disabled={documents.busy} onClick={()=>void documents.save().catch(()=>{})}>Save again</Button>
    :<Button variant="secondary" disabled={documents.busy} onClick={()=>void checkAgain(documents.refresh,setCheckFailed)}>Check again</Button>}</>} details={documents.error}>{documentProblem.text}{checkFailed&&" Checking again did not work either."}</Notice>;
  const draft=returnDraft.error?plainProblem(returnDraft.error):null;
  return <>
    {documentNotice}
    {draft&&<Notice priority={35} title="The placement was not kept" details={draft.details} actions={<><Button variant="secondary" onClick={returnDraft.retry}>Retry draft</Button><Button variant="ghost" onClick={onClearDraft}>Clear draft</Button></>}>{draft.text}</Notice>}
  </>;
}

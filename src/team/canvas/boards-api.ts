/** Canvas mode boards on the server: a board is a thread of kind "board" with a saved document. */
import {workspacePath,type Asset,type Call,type Run} from "../api";
import type {Board} from "./board";

export type BoardRecord={id:string;project_id:string;title:string;updated_at:string;created_by:string;active?:boolean;/** Its last four pictures (asset ids), for its card. */previews?:string[]|null};
export type SavedBoard={id:string;title:string;project_id:string;revision:number;document:Board|null};

export const listBoards=(call:Call,workspace:string)=>call<BoardRecord[]>(workspacePath(workspace,"threads?kind=board"));
export const createBoard=(call:Call,workspace:string,projectId:string,title:string)=>call<BoardRecord>(workspacePath(workspace,"threads"),"POST",{projectId,title,kind:"board"});
export const renameBoard=(call:Call,workspace:string,id:string,title:string)=>call<BoardRecord>(workspacePath(workspace,`threads/${id}`),"PATCH",{title});
export const archiveBoard=(call:Call,workspace:string,id:string)=>call<BoardRecord>(workspacePath(workspace,`threads/${id}`),"PATCH",{archived:true});
export const loadBoard=(call:Call,workspace:string,id:string)=>call<SavedBoard>(workspacePath(workspace,`threads/${id}/board`));
/** The board only when another tab or person saved since `revision`; otherwise just that it is unchanged. */
export const boardSince=(call:Call,workspace:string,id:string,revision:number)=>call<SavedBoard|{revision:number;unchanged:true}>(workspacePath(workspace,`threads/${id}/board?since=${revision}`));
export const saveBoard=(call:Call,workspace:string,id:string,revision:number,document:Board)=>call<{revision:number}>(workspacePath(workspace,`threads/${id}/board`),"PUT",{revision,document});
/** The runs blocks of this board sent: the same list the Simple chat reads. */
export const boardRuns=(call:Call,workspace:string,id:string)=>call<Run[]>(workspacePath(workspace,`threads/${id}/runs`));
/** Upload a file into the project. A mask (kind "mask") or a step only a run needs (intermediate) stays out of the Library. */
export function uploadAsset(call:Call,workspace:string,projectId:string,file:File,options:{kind?:"image"|"mask";intermediate?:boolean}={}){
  const form=new FormData();form.append("file",file);
  const extra=`${options.kind?`&kind=${options.kind}`:""}${options.intermediate?"&purpose=intermediate":""}`;
  return call<Asset>(workspacePath(workspace,`assets?projectId=${encodeURIComponent(projectId)}${extra}`),"POST",form);
}

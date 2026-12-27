/** Saving one open board, apart from React so it can be tested.
 *
 *  | state    | a change | a save lands | save answers                                  |
 *  |----------|----------|--------------|-----------------------------------------------|
 *  | clean    | dirty    |              |                                               |
 *  | dirty    |          | saving       |                                               |
 *  | saving   | dirty    | clean        | no answer / 5xx / 408 / 429: failing          |
 *  |          |          |              | 409 newer: load, merge, save again            |
 *  |          |          |              | 409 archived, any other 4xx: stopped          |
 *  | failing  |          | (by itself,  |                                               |
 *  |          |          |  ever later) |                                               |
 *  | stopped  | kept     | never        | left by Save as a new board, or Try again     |
 *
 *  Whatever is not saved is also kept in this browser (per person, board and tab, so one tab never overwrites or
 *  clears another's copy) and offered, all copies together, when the board is opened again. Nothing is kept after
 *  signing out, in this tab or another, until the server answers this board again. A viewer's board never saves. A tab
 *  whose person is no longer the one signed in to this browser saves nothing: its changes wait for their own person.
 *  A copy another tab brought back or discarded is theirs; this tab's next copy holds only what came after. */
import {ApiError,type Call} from "../api";
import {forgetCount,heldInMemory,keptKeys,ownersKey,readKept,stillSignedIn,storeKept} from "../simple/unsent";
import {emptyBoard,type Board} from "./board";
import {mergeBoards,sameContent,sharedBase} from "./board-merge";
import {boardSince,createBoard,loadBoard,saveBoard} from "./boards-api";

export type SaveStatus={saving:boolean;error?:string;stopped?:"archived"|"refused";/** Unsaved changes of an earlier visit wait to be taken back or discarded. */offer?:boolean};
type Draft={base:Board;board:Board;revision:number;sent?:Board;/** When it was kept: a newer copy goes on top of an older. */at?:number};
type Offer={base:Board;board:Board;revision:number;/** The kept copies it was made of. */keys:string[]};

/** Under the unsent messages' prefix, so signing out removes it too. */
export const draftKey=(userId:string,workspaceId:string,boardId:string)=>`cf.unsent.board.${userId}.${workspaceId}.${boardId}`;
const MAX_CONFLICT_RETRIES=2,SAVE_AFTER_MS=600;
const SOMEONE_ELSE="Someone else is signed in to this browser. Your changes wait for you.";

export function boardSaver(options:{
  call:Call;workspace:string;boardId:string;key:string;/** False for a viewer only: offline or signed out for a moment is not the same as not allowed to edit. */canEdit:boolean;
  /** The board as it is on screen now. */board:()=>Board;
  /** The server has a newer board: merge it into the screen's copy (and its undo steps) on top of `base`. */rebase:(base:Board,remote:Board)=>void;
  onStatus:(status:SaveStatus)=>void;
}){
  const {call,workspace,boardId,key,board,rebase,onStatus}=options;
  const own=`${key}.${crypto.randomUUID()}`;
  let signedIn=forgetCount();
  const drop=(keys:readonly string[])=>keys.forEach(at=>{if(at!==own)storeKept(at,null);});
  let revision=0,synced=emptyBoard(),dirty=false,unsure:Board|undefined,offered:Offer|undefined,closed=false;
  let attempts=0,conflicts=0,running:Promise<void>|null=null,queued=false,timer:ReturnType<typeof setTimeout>|null=null;
  let status:SaveStatus={saving:false};
  const tell=(patch:Partial<SaveStatus>)=>{status={...status,...patch};if(!closed)onStatus(status);};
  /* An answer to a request sent at count `since`. A closed board keeps the count it was left with. */
  const answered=(since:number)=>{if(closed||since!==forgetCount())return;signedIn=since;stillSignedIn(since);};
  const stopTimer=()=>{if(timer)clearTimeout(timer);timer=null;};
  const after=(ms:number,run:()=>unknown)=>{stopTimer();if(!closed)timer=setTimeout(()=>{timer=null;void run();},ms);};
  /* With an offer still open, the kept copy holds both its changes and the new ones: neither is lost. */
  const withOffer=(current:Board)=>offered?mergeBoards(offered.base,offered.board,current):current;
  /* The copy last put in the browser and the sign-out count then; `handed`: what another tab has taken over of it. */
  let written:{board:Board;count:number}|undefined,handed:Board|undefined;
  const keep=()=>{
    if(forgetCount()!==signedIn)return;
    /* Gone, though neither this tab nor a sign-out removed it: brought back or discarded elsewhere. Offered again, it
       would undo what was deleted or moved since. */
    if(written&&written.count===forgetCount()&&readKept(own)===null)handed=written.board;
    const copy:Draft={base:handed??offered?.base??synced,revision:offered?.revision??revision,...(unsure?{sent:unsure}:{}),board:withOffer(board()),at:Date.now()};
    storeKept(own,copy);written={board:copy.board,count:forgetCount()};
  };
  const forget=()=>{storeKept(own,null);written=handed=undefined;};
  /* Again by itself, ever later. */
  const again=()=>after(Math.min(30_000,3000*2**attempts++),()=>{conflicts=0;return flush();});
  const saved=(sent:Board)=>{
    if(offered)return;
    const draft=readKept<Draft>(own);
    if(draft&&(!closed&&!dirty||sameContent(draft.board,sent)))storeKept(own,null);
    /* The server has everything up to here: it is the next copy's base. */
    written=handed=undefined;
  };

  function remote(doc:Board,rev:number){
    const base=sharedBase(synced,unsure,doc,rev-revision);
    /* Others' changes are not this tab's in the next copy either. */
    if(written)written.board=mergeBoards(base,written.board,doc);
    if(handed)handed=mergeBoards(base,handed,doc);
    revision=rev;synced=doc;unsure=undefined;rebase(base,doc);
    if(!dirty)tell({error:undefined});
  }

  async function save(){
    /* A save whose answer was lost: look first whether it landed. */
    if(unsure){
      try{const answer=await boardSince(call,workspace,boardId,revision);if(!("unchanged" in answer)&&answer.revision>revision)remote(answer.document??emptyBoard(),answer.revision);}
      catch{/* the save below says what is wrong */}
    }
    /* The request would go out in the name of whoever is signed in now. */
    if(!ownersKey(key)){keep();tell({saving:false,error:SOMEONE_ELSE});again();return;}
    const sent=board(),since=forgetCount();dirty=false;tell({saving:true});
    try{
      const result=await saveBoard(call,workspace,boardId,revision,sent);
      revision=result.revision;synced=sent;unsure=undefined;attempts=0;conflicts=0;answered(since);saved(sent);tell({saving:false,error:undefined,stopped:undefined});
    }catch(e){
      dirty=true;const message=(e as Error).message,code=e instanceof ApiError?e.status:0;
      if(code===409&&!/archived/i.test(message)){
        if(conflicts<MAX_CONFLICT_RETRIES){
          conflicts+=1;
          try{const fresh=await loadBoard(call,workspace,boardId);remote(fresh.document??emptyBoard(),fresh.revision);queued=true;tell({saving:false,error:undefined});return;}
          catch(loading){tell({saving:false,error:(loading as Error).message});}
        }else tell({saving:false,error:"Someone else saved newer changes on this board; keep editing or reload."});
      }else if(code>=400&&code<500&&code!==408&&code!==429){
        keep();tell({saving:false,error:message,stopped:/archived/i.test(message)?"archived":"refused"});return;
      }else{unsure??=sent;tell({saving:false,error:message});}
      keep();again();
    }
  }
  /** Saves what is not saved yet, one save at a time. */
  function flush():Promise<void>{
    stopTimer();
    if(running){queued=true;return running;}
    /* Only changed() makes a board dirty, and only for someone who may edit: what is dirty is saved, whatever now. */
    if(!dirty||status.stopped)return Promise.resolve();
    running=save().finally(()=>{
      running=null;const now=queued;queued=false;
      /* An edit made while it ran is saved whether or not anybody asked: after a failed save nothing else would. */
      if(!dirty||status.error||status.stopped)return;
      if(now)void flush();else if(!timer)after(SAVE_AFTER_MS,flush);
    });
    return running;
  }

  return {
    flush,remote,
    /** The person's Try again: also after a refusal. */
    retry(){attempts=0;conflicts=0;if(status.stopped)tell({stopped:undefined});return flush();},
    /** The board as loaded; offers what an earlier visit could not save. */
    start(doc:Board,rev:number){
      revision=rev;synced=doc;dirty=false;unsure=undefined;offered=undefined;written=handed=undefined;closed=false;status={saving:false};
      /* The board was read since this saver was made. */
      answered(signedIn);
      const drafts=keptKeys(key).flatMap(at=>{const draft=readKept<Draft>(at);return draft?.board?[{at,draft}]:[];})
        .sort((a,b)=>(a.draft.at??0)-(b.draft.at??0));
      let whole=doc;const keys:string[]=[];
      for(const {at,draft} of drafts){
        const base=sharedBase(draft.base,draft.sent,doc,rev-draft.revision);
        if(sameContent(mergeBoards(base,draft.board,doc),doc))storeKept(at,null);
        else{whole=mergeBoards(base,draft.board,whole);keys.push(at);}
      }
      if(keys.length){offered={base:doc,board:whole,revision:rev,keys};status.offer=true;}
      onStatus(status);
    },
    /** The offered changes on top of the board as it is now; the caller applies them as one undoable change. */
    take():((current:Board)=>Board)|undefined{
      const draft=offered;if(!draft)return;
      /* Under this tab's own key first, then the old copies go: nothing is only in memory. */
      keep();drop(draft.keys);
      offered=undefined;tell({offer:false});
      return current=>mergeBoards(draft.base,draft.board,current);
    },
    discard(){drop(offered?.keys??[]);offered=undefined;if(!dirty)forget();else keep();tell({offer:false});},
    /** After every change on screen. */
    changed(){
      if(!options.canEdit)return;
      dirty=true;conflicts=0;
      if(status.stopped||status.error)keep();
      if(!status.stopped&&!status.error)after(SAVE_AFTER_MS,flush);
    },
    dirty:()=>dirty,
    /** A reload now would lose a change: the browser would not take its copy. */
    onlyHere:()=>(dirty||!!running)&&(forgetCount()!==signedIn||!ownersKey(key)||heldInMemory(own)),
    busy:()=>!!running,
    revision:()=>revision,
    stopped:()=>!!status.stopped,
    /** The page or the board is being left: keep a copy first, then try to save. */
    leave(){if(dirty||running){keep();return flush();}return Promise.resolve();},
    close(){void this.leave();closed=true;stopTimer();},
    /** A board that cannot take its changes (archived, refused) goes on as a new one in the same project. */
    async saveAsNew(projectId:string,title:string,made?:{id:string}){
      if(!ownersKey(key))throw new Error(SOMEONE_ELSE);
      const next=made??await createBoard(call,workspace,projectId,title);
      try{
        let {revision:at}=await loadBoard(call,workspace,next.id),sent:Board;
        /* A change or a result can land while it saves: again, until the board stands still. */
        do{sent=board();({revision:at}=await saveBoard(call,workspace,next.id,at,withOffer(sent)));}while(board()!==sent);
      }catch(e){throw Object.assign(e as Error,{made:next});}
      dirty=false;drop(offered?.keys??[]);offered=undefined;stopTimer();forget();tell({saving:false,error:undefined,stopped:undefined,offer:false});
      return next;
    },
  };
}
export type BoardSaver=ReturnType<typeof boardSaver>;

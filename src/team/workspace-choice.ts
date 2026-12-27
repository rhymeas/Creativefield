/* Remembering the Studio / Simple / Canvas choice for other browsers. Only the newest choice speaks: a new choice or a
   success takes the old problem back, and a late answer to an older one is ignored. */
export type ChoiceFailure={raw:string;again:()=>void};
export const WORKSPACE_CHOICE_FAILED="The workspace choice was not saved";

export function choiceSaver<T>(send:(next:T)=>Promise<unknown>,report:(failure:ChoiceFailure|null)=>void){
  let newest=0;
  const save=(next:T)=>{
    const mine=++newest;
    report(null);
    void send(next).then(()=>{if(mine===newest)report(null);},cause=>{if(mine===newest)report({raw:(cause as Error).message,again:()=>save(next)});});
  };
  return save;
}

/** The app's one failure after that report: its own problem is set or cleared, any other stays. */
export function choiceFailure<F extends {title:string}>(old:F|null,failure:ChoiceFailure|null){
  if(failure)return {title:WORKSPACE_CHOICE_FAILED,...failure};
  return old?.title===WORKSPACE_CHOICE_FAILED?null:old;
}

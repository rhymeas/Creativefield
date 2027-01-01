// The person's switches in Settings, section General. Which of them exist is navigation.settings.switches.
import {useState} from "react";
import {DataRow,InfoButton,SettingsGroup,StatusText,Switch} from "../ds";
import {HELP_IMPROVE_TEXT} from "../telemetry-events";
import {workspacePath,type Call,type User} from "./api";
import type {SettingsSwitch} from "./navigation";
import {usePerformanceSetting} from "./performance";
import {saveSwitch} from "./saved-switch";

export type DeveloperSwitch={on:boolean;onChange:(on:boolean)=>Promise<boolean>};
type RowId=Exclude<SettingsSwitch,"report">;
const ROWS:Record<RowId,{label:string;hint:string}>={
  performance:{label:"Show performance",hint:"GPU and RAM use, and what each workflow needs."},
  "fast-next":{label:"Start the next picture right away",hint:"Skips the wait for the face check. Uses a bit more graphics memory."},
  "help-improve":{label:"Help improve CreativeField",hint:"Sends hourly totals, never prompts, files or names."},
  developer:{label:"Developer mode",hint:"Node graph, workers and provider keys."},
};

/** The switches' values. Kept by the Settings dialog's owner, which stays mounted while the dialog is closed. */
export function useSettingsSwitches(user:User,call:Call,developer:DeveloperSwitch){
  const [performance,setPerformance]=usePerformanceSetting(user.id);
  /* Fast next run (opt-in, user 2026-12-17): the next picture starts while the last one's faces are searched; the
     graphics-card lane reads it (face-refine-later.ts). */
  const [fastNext,setFastNext]=useState(user.fastNextRun===true),[helpImprove,setHelpImprove]=useState(user.helpImprove===true);
  const [failed,setFailed]=useState<Partial<Record<RowId,boolean>>>({});
  const save=(name:"fastNextRun"|"helpImprove",set:(on:boolean)=>void)=>(next:boolean)=>saveSwitch(next,set,()=>call("/auth/me/preferences","PATCH",{[name]:next}));
  const rows:Record<RowId,{on:boolean;change:(on:boolean)=>Promise<boolean>|void}>={
    performance:{on:performance,change:setPerformance},
    "fast-next":{on:fastNext,change:save("fastNextRun",setFastNext)},
    "help-improve":{on:helpImprove,change:save("helpImprove",setHelpImprove)},
    developer:{on:developer.on,change:developer.onChange},
  };
  return {rows,failed,forget:()=>setFailed({}),
    async change(id:RowId,next:boolean){
      setFailed(all=>({...all,[id]:false}));
      if(await rows[id].change(next)===false)setFailed(all=>({...all,[id]:true}));
    }};
}

export function SettingsSwitches({switches,state,workspaceId}:{switches:SettingsSwitch[];state:ReturnType<typeof useSettingsSwitches>;workspaceId:string}){
  const privacy=switches.filter((id:SettingsSwitch)=>id==="help-improve"||id==="developer"||id==="report") as SettingsSwitch[],preferences=switches.filter(id=>!privacy.includes(id));
  const row=(id:SettingsSwitch)=>{
    if(id==="report")return <DataRow key={id} title="Save a report for support" href={`/api/v1${workspacePath(workspaceId,"diagnostics.zip")}`} download/>;
    return <DataRow key={id} title={ROWS[id].label} description={<>{ROWS[id].hint}{state.failed[id]&&<> <StatusText tone="warn">Not saved. Try again.</StatusText></>}</>}
      actions={<>{/* What "Help improve" shares opens beside its own switch. */}
        {id==="help-improve"&&<InfoButton title={ROWS[id].label}><p className="ds-dialog__text">{HELP_IMPROVE_TEXT}</p></InfoButton>}
        <Switch label={ROWS[id].label} checked={state.rows[id].on} onChange={next=>void state.change(id,next)}/>
      </>}/>;
  };
  return <>
    {preferences.length>0&&<SettingsGroup label="Preferences">{preferences.map(row)}</SettingsGroup>}
    {privacy.length>0&&<SettingsGroup label="Privacy and advanced">{privacy.map(row)}</SettingsGroup>}
  </>;
}

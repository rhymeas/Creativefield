import {useState} from "react";
import {Smartphone} from "lucide-react";
import {Button,DataRow,Dialog,Meta,NumberTable,SettingsGroup,SettingsPanes,Switch,usePhone} from "./index";

/* The settings dialog demo for the #ds showcase (README rule 28). */
const SECTIONS=[{id:"general",label:"General"},{id:"phone",label:"Phone"},{id:"about",label:"About"}] as const;
type Id=typeof SECTIONS[number]["id"];

export function SettingsDemo(){
  const [open,setOpen]=useState(false),[section,setSection]=useState<Id|null>(null),[on,setOn]=useState(true),phone=usePhone();
  const chosen=SECTIONS.find(item=>item.id===section),current=chosen?.id??"general",back=()=>setSection(null);
  return <><Button onClick={()=>setOpen(true)}>Open settings</Button>
    <Dialog open={open} className="ds-dialog--settings" title={phone&&chosen?chosen.label:"Settings"} onBack={phone&&chosen?back:undefined} onClose={()=>setOpen(false)}>
      <SettingsPanes label="Settings section" sections={SECTIONS} current={current} page={!!chosen} onSelect={setSection} onBack={back} foot={<Meta>CreativeField 1.0</Meta>}>
        {current==="general"&&<SettingsGroup label="Preferences" note="Kept in this browser.">
          <DataRow title="Show performance" description="GPU and RAM use, and what each workflow needs." actions={<Switch label="Show performance" checked={on} onChange={setOn}/>}/>
          <DataRow title="Developer mode" description="Node graph, workers and provider keys." actions={<Switch label="Developer mode" checked={!on} onChange={value=>setOn(!value)}/>}/>
        </SettingsGroup>}
        {current==="phone"&&<SettingsGroup label="Phones">
          <DataRow icon={<Smartphone size={18}/>} title="iPhone, Safari" description="Last used today" actions={<Button variant="ghost">Remove</Button>}/>
          <DataRow title="Connect a phone" onOpen={()=>undefined}/>
        </SettingsGroup>}
        {current==="about"&&<NumberTable label="Daily counts" first="Day" columns={["Visits","Downloads","Sign-ups","Started","Finished"]} rows={[{label:"2026-12-29",values:[128,31,4,18,17]},{label:"2026-12-28",values:[96,22,2,9,9]}]}/>}
        {current==="about"&&<SettingsGroup><DataRow title="Source code on GitHub" href="#ds"/></SettingsGroup>}
      </SettingsPanes>
    </Dialog></>;
}

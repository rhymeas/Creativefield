/* The operator's Overview (Account → Overview): read on opening and on Refresh. */
import {useEffect,useState} from "react";
import {Button,DataRow,Meta,Notice,NumberTable,SettingsGroup,StatusText,Toolbar} from "../ds";
import {request} from "./api";
import type {Overview} from "./hosted-profile";
import {dailyCsv,dayTable,EVENTS,funnel} from "./overview-numbers";
import {plainProblem} from "./problems";

export function StudioOverview(){
  const [data,setData]=useState<Overview>(),[error,setError]=useState("");
  function load(){
    setError("");
    void request<Overview>("/auth/overview").then(setData).catch(e=>setError(e.message));
  }
  useEffect(load,[]);
  if(error)return <Notice inline title="Statistics did not load" details={error} actions={<Button onClick={load}>Try again</Button>}>{plainProblem(error).text}</Notice>;
  if(!data)return <StatusText>Loading activity…</StatusText>;
  return <OverviewNumbers data={data} onRefresh={load}/>;
}

function downloadCsv(days:Overview["days"]){
  const url=URL.createObjectURL(new Blob([dailyCsv(days)],{type:"text/csv"}));
  const link=document.createElement("a");
  link.href=url;link.download="creativefield-daily-counts.csv";
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}

export function OverviewNumbers({data,onRefresh}:{data:Overview;onRefresh:()=>void}){
  return <>
    {data.releaseProblem&&<Notice inline title="The newest release is not offered">{data.releaseProblem}</Notice>}
    <SettingsGroup label="Hosted accounts">
      <DataRow title="Registered" status={<Meta>{data.accounts}</Meta>}/>
      <DataRow title="Joined in 30 days" status={<Meta>{data.joined}</Meta>}/>
      <DataRow title="Sharing activity" status={<Meta>{data.participating}</Meta>}/>
    </SettingsGroup>
    <SettingsGroup label="From visit to render · 30 days" note="A share is shown only where a step is part of the step it names.">
      {funnel(data.totals).map(step=><DataRow key={step.label} title={step.label} description={step.share} status={<Meta>{step.count.toLocaleString()}</Meta>}/>)}
    </SettingsGroup>
    <SettingsGroup label="This site · last 30 days" note={(data.counting?"":"Counting is switched off on this site. ")+"Daily totals of everybody, without people. Outside reports can be made up, so read them as a trend."}>
      <Daily data={data} source="web" label="This site, day by day"/>
      <Totals rows={data.totals.filter(row=>row.source==="web")}/>
      {data.days.length>0&&<Toolbar><Button onClick={()=>downloadCsv(data.days)}>Download CSV</Button></Toolbar>}
    </SettingsGroup>
    {data.totals.some(row=>row.source==="desktop")&&<SettingsGroup label="Installed apps that help improve">
      <Daily data={data} source="desktop" label="Installed apps, day by day"/>
      <Totals rows={data.totals.filter(row=>row.source==="desktop")}/>
    </SettingsGroup>}
    <SettingsGroup label="Active participants" note="Unique accounts sharing activity. Days start at midnight UTC.">
      <DataRow title="Today" status={<Meta>{data.daily}</Meta>}/>
      <DataRow title="Last 7 days" status={<Meta>{data.weekly}</Meta>}/>
      <DataRow title="Last 30 days" status={<Meta>{data.monthly}</Meta>}/>
    </SettingsGroup>
    <SettingsGroup label="Return visits" note="Participants who came back on the specified day after opting in. Only complete days count.">
      {data.retention.map(r=><DataRow key={r.gap} title={"Day "+r.gap} status={<Meta>{r.eligible?r.returned+" of "+r.eligible:"No eligible accounts"}</Meta>}/>)}
    </SettingsGroup>
    <SettingsGroup label="Last 30 days">
      {data.areas.map(row=><DataRow key={row.area} title={row.area} status={<Meta>{row.people}</Meta>}/>)}
      <DataRow title="People with a successful run" status={<Meta>{data.runs.creators}</Meta>}/>
      <DataRow title="Failed runs" status={<Meta>{data.runs.failed+" of "+data.runs.total}</Meta>}/>
    </SettingsGroup>
    <SettingsGroup label={"Deletion requests · "+data.requests} note={data.requests>data.pending.length?"Showing the oldest 50 requests.":undefined}>
      {data.pending.map(row=><DataRow key={row.id} title={row.email} meta={<Meta>{new Date(row.requestedAt).toLocaleDateString()}</Meta>}/>)}
    </SettingsGroup>
    <Toolbar><Button onClick={onRefresh}>Refresh</Button></Toolbar>
  </>;
}

function Daily({data,source,label}:{data:Overview;source:"web"|"desktop";label:string}){
  const table=dayTable(data.days,source);
  return table.columns.length?<NumberTable label={label} first="Day" columns={table.columns} rows={table.rows}/>:null;
}

function Totals({rows}:{rows:Overview["totals"]}){
  if(!rows.length)return <Meta>Nothing counted yet</Meta>;
  return <>{rows.map(row=><DataRow key={row.event+row.detail} title={(EVENTS[row.event]??row.event)+(row.detail?" · "+row.detail.replaceAll("_"," "):"")} status={<Meta>{row.count.toLocaleString()}</Meta>}/>)}</>;
}

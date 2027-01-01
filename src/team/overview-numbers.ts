/* The operator's numbers, worked out from the daily rows of /auth/overview: the funnel, the table and the CSV. */
import type {Overview} from "./hosted-profile";

export const EVENTS:Record<string,string>={landing_visit:"Landing page visits",studio_opened:"Studio opened",area_opened:"Area",download_click:"Download",run_choice:"Cannot run here",
  signup:"Sign-ups",render_started:"Renders started",render_finished:"Renders finished",render_canceled:"Renders cancelled",render_failed:"Renders failed",install_step:"Installation"};
/** Short column names for the daily table, in the order of its columns: the funnel first. */
const SHORT:Record<string,string>={landing_visit:"Visits",download_click:"Downloads",studio_opened:"Studio",signup:"Sign-ups",render_started:"Started",render_finished:"Finished",
  render_canceled:"Cancelled",render_failed:"Failed",area_opened:"Areas",run_choice:"Cannot run",install_step:"Installs"};
/** A share is shown only where a step is counted out of the step it names; the other steps are not parts of the one before. */
const FUNNEL:{event:string;label:string;of?:{event:string;words:string}}[]=[
  {event:"landing_visit",label:"Landing page visits"},
  {event:"download_click",label:"Download clicks",of:{event:"landing_visit",words:"of visits"}},
  {event:"studio_opened",label:"Studio opened"},
  {event:"signup",label:"Sign-ups",of:{event:"studio_opened",words:"of studio opens"}},
  {event:"render_started",label:"Renders started"},
  {event:"render_finished",label:"Renders finished",of:{event:"render_started",words:"of renders started"}},
];

/** Six steps of this site. A share is "–" where nobody is in its base, and never more than all: totals count clicks, not
 *  people, and a render can finish inside the 30 days after it started before them. */
export function funnel(totals:Overview["totals"]):{label:string;count:number;share?:string}[]{
  const sum=(event:string)=>totals.reduce((all,row)=>row.source==="web"&&row.event===event?all+row.count:all,0);
  return FUNNEL.map(({event,label,of})=>{
    const count=sum(event);
    if(!of)return {label,count};
    const base=sum(of.event);
    return {label,count,share:`${base>0?Math.min(100,Math.round(count/base*100))+" %":"–"} ${of.words}`};
  });
}

/** The last 30 UTC days, newest first, one column per event that happened at all. */
export function dayTable(days:Overview["days"],source:"web"|"desktop",now=new Date()){
  const mine=days.filter(row=>row.source===source),events=Object.keys(SHORT).filter(event=>mine.some(row=>row.event===event));
  const rows=Array.from({length:30},(_,ago)=>new Date(now.getTime()-ago*86_400_000).toISOString().slice(0,10))
    .map(day=>({label:day,values:events.map(event=>mine.reduce((all,row)=>row.day===day&&row.event===event?all+row.count:all,0))}));
  return {columns:events.map(event=>SHORT[event]),rows};
}

/** Every daily row. All four text fields come from fixed lists (src/telemetry-events.ts), so none needs quoting. */
export const dailyCsv=(days:Overview["days"])=>["day,source,event,detail,count",...days.map(row=>[row.day,row.source,row.event,row.detail,row.count].join(","))].join("\n")+"\n";

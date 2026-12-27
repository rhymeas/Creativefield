import {PillMenu} from "../ds";
import {chooseLibraryScope,useLibraryScope} from "./library-scope";

/* The project pill (rule 83). On a phone its sheet also holds what would otherwise cost a row of its own:
   the Library's "All projects" and, at home, the workspace setup. */
export function ProjectPicker({projects,projectId,name,phone,library,onProject,onAdd,onSetup}:{projects:Array<{id:string;name:string}>;projectId:string;name?:string;phone:boolean;/** The Library is open. */library:boolean;onProject:(id:string)=>void;/** Omit when this person cannot add projects. */onAdd?:()=>void;/** Omit where there is nothing to set up. */onSetup?:()=>void}){
  const scope=useLibraryScope(),scoped=phone&&library,all=scoped&&scope==="all";
  return <PillMenu name="Project" caption="Projects:" align="right" sheet={phone} label={all?"All projects":name??"Projects"} value={all?"all":projectId}
    items={[...scoped?[{id:"all",label:"All projects"}]:[],...projects.map(p=>({id:p.id,label:p.name}))]}
    footer={[...onAdd?[{id:"add",label:"Add project"}]:[],...onSetup?[{id:"setup",label:"Workspace setup"}]:[]]}
    onPick={id=>{
      if(id==="add")onAdd?.();
      else if(id==="setup")onSetup?.();
      else{if(scoped)chooseLibraryScope(id==="all"?"all":"project");if(id!=="all")onProject(id);}
    }}/>;
}

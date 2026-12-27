import type {ComponentProps} from "react";
import {Button,EmptyState,Page} from "../ds";
import {CanvasWorkspace,SimpleWorkspace} from "./lazy-screens";
import type {SimpleWorkspace as SimpleWorkspaceType} from "./simple/SimpleWorkspace";

type Shared=Omit<ComponentProps<typeof SimpleWorkspaceType>,"threadId">;

/** The two workspace modes besides Studio (,) take the same props from the app: the projects,
 *  the catalogue, the ready models and workers. Simple shows them as a chat, Canvas as boards; neither has a render
 *  path of its own. Both hold typed work, so they ask only whether the person may edit at all: offline or signed out
 *  for a moment keeps them open and editable, and what needs the server says so when it is pressed. */
export function ModeScreen({screen,...given}:Shared&{screen:{kind:string;threadId?:string;boardId?:string}}){
  const props={...given,canEdit:given.workspace.role!=="viewer"};
  return screen.kind==="canvas"?<CanvasWorkspace {...props} boardId={screen.boardId}/>:<SimpleWorkspace {...props} threadId={screen.threadId}/>;
}

/** Studio's full view offers the canvas pipeline steps too (New view, Material, Colourways, Make 3D): one pipeline. */
export {pipelineChoices} from "./canvas/PipelineActions";

/** A ChatGPT edit opened while another renderer is chosen: switch to this computer (or open ChatGPT's editor). */
export function ChatgptUnavailable({onLocal}:{onLocal:()=>void}){
  return <section className="cf-team__content"><Page narrow><EmptyState title="ChatGPT edits images here" text="This feature uses a different renderer. Choose this computer to continue here, or open the image editor for ChatGPT." action={<Button variant="secondary" onClick={onLocal}>Use this computer</Button>}/></Page></section>;
}

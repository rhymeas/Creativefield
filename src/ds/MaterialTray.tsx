/** Saved materials as a row of small tiles (rule 81, the material library): drag a tile onto a part of a picture and
 *  only that part takes the material. Shown only when there are materials (rule 26); a tile's name is its tooltip. */
import {Meta} from "./components";

export type MaterialTile={id:string;name:string;src:string;/** What a drop target reads (a Library picture's drag data). */dragData:string};
export function MaterialTray({items,label="Materials"}:{items:readonly MaterialTile[];label?:string}){
  if(!items.length)return null;
  return <div className="ds-mtray" role="list" aria-label={label}>
    <Meta>{label}</Meta>
    {items.map(item=><div key={item.id} role="listitem" className="ds-mtray__tile" title={item.name} aria-label={`${item.name}: drag onto a part`} draggable
      onDragStart={event=>{event.dataTransfer.setData("application/json",item.dragData);event.dataTransfer.effectAllowed="copy";}}>
      <img src={item.src} alt="" draggable={false} decoding="async"/></div>)}
  </div>;
}

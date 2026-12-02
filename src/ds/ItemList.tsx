/* ItemList / ListItem (moved out of components.tsx, 2026-12-02): a list of things you can open (workflows, projects,
   boards, chats). Icon, title, one line, facts, state; a row can be renamed in place (rule 84). */
import {useState,type ReactNode} from "react";
import {ChevronRight,Pencil} from "lucide-react";
import {IconButton} from "./components";
import {RenameInput} from "./Rename";

const cx=(...names:Array<string|false|null|undefined>)=>names.filter(Boolean).join(" ");

export function ItemList({ children, label, compact }: { children: ReactNode; label: string; /** Sidebar rows (Simple mode's projects and chats): no card behind each row. */ compact?: boolean }) {
  return (
    <div className={cx("ds-itemlist", compact && "ds-itemlist--compact")} role="list" aria-label={label}>
      {children}
    </div>
  );
}
export function ListItem({
  icon,
  title,
  text,
  meta,
  status,
  selected,
  dim,
  onClick,
  expanded,
  detailId,
  children,
  onRename,
}: {
  icon?: ReactNode;
  title: ReactNode;
  text?: ReactNode;
  meta?: ReactNode;
  status?: ReactNode;
  selected?: boolean;
  /** Not available yet: drawn quieter. */
  dim?: boolean;
  onClick?: () => void;
  expanded?: boolean;
  detailId?: string;
  /** Shown under the row while expanded. */
  children?: ReactNode;
  /** Rename in place: a pencil shows on hover; its field replaces the title (rule 84). Needs a text title. */
  onRename?: (title: string) => void;
}) {
  const [renaming,setRenaming]=useState(false);
  const interactive=!!onClick||children!==undefined;
  const content=<>
    {icon && <span className="ds-item__icon">{icon}</span>}
    <span className="ds-item__copy">
      <span className="ds-item__title">{title}</span>
      {text && <span className="ds-item__text">{text}</span>}
      {meta}
    </span>
    {status && <span className="ds-item__status">{status}</span>}
    {interactive&&<ChevronRight size={14} className="ds-item__chev" aria-hidden />}
  </>;
  return (
    <article className="ds-item" role="listitem" data-selected={selected || undefined} data-dim={dim || undefined} data-static={!interactive||undefined}>
      {renaming&&typeof title==="string"?<div className="ds-item__main ds-item__main--renaming">{icon && <span className="ds-item__icon">{icon}</span>}<RenameInput value={title} label={`Rename ${title}`} onDone={name=>{setRenaming(false);if(name)onRename?.(name);}}/></div>
      :interactive?<button type="button" className="ds-item__main" onClick={onClick} aria-expanded={children !== undefined ? !!expanded : undefined} aria-controls={detailId} aria-current={selected ? "true" : undefined}>{content}</button>:<div className="ds-item__main">{content}</div>}
      {onRename&&!renaming&&typeof title==="string"&&<IconButton className="ds-item__rename" label={`Rename ${title}`} onClick={()=>setRenaming(true)}><Pencil size={12}/></IconButton>}
      {expanded && children && (
        <div className="ds-item__detail" id={detailId}>
          {children}
        </div>
      )}
    </article>
  );
}


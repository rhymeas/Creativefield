import type { LucideIcon } from "lucide-react";
import { usePhone } from "./gestures";
import { PillMenu } from "./PillMenu";
import "./workspace-tabs.css";

export type WorkspaceTabSet<T extends string> = { label: string; value: T; items: Array<{ id: T; label: string; /** Stands left of the label (above it in a narrower window). */ icon?: LucideIcon }>; onChange: (id: T) => void };

/* The modes of the open section (rule 19). On a phone a long row would be cut off at the edge, so from three modes on
   it is one pill naming the current mode, and the others open as a sheet from the bottom (rule 27). */
export function WorkspaceTabs<T extends string>({ tabs }: { tabs: WorkspaceTabSet<T> }) {
  const phone = usePhone();
  if (phone && tabs.items.length > 2) return (
    <div className="ds-wsbar__pick">
      <PillMenu sheet name={tabs.label} sheetTitle={tabs.label.replace(" workspace", " tools")} align="left" value={tabs.value} items={tabs.items.map(({ id, label, icon: Icon }) => ({ id, label, icon: Icon && <Icon size={18} /> }))}
        label={tabs.items.find((t) => t.id === tabs.value)?.label ?? tabs.label.replace(" workspace", " tools")} onPick={(id) => tabs.onChange(id as T)} />
    </div>
  );
  return (
    <div className="ds-wsbar__tabs" role="tablist" aria-label={tabs.label}>
      {tabs.items.map(({ id, label, icon: Icon }) => (
        <button key={id} type="button" role="tab" aria-selected={id === tabs.value} className="ds-wsbar__tab" data-selected={id === tabs.value || undefined} onClick={() => tabs.onChange(id)}>
          {Icon && <Icon size={16} />}{label}
        </button>
      ))}
    </div>
  );
}

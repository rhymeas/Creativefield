// Where downloaded files go: the drive with its free space, Change when there is another one, and a plain word when
// it is too full. Shared by the first setup (StarterChoice.tsx) and a single tool's Install (ToolInstall.tsx).
import {useState} from "react";
import {Button, ItemList, ListItem, Meta, Notice, Toolbar} from "../ds";
import {driveName, roomFor, type Drive} from "./computer-line";

const FOUND = {comfy: "We found your ComfyUI and use the models you already have.", files: "We use the models you already have."};

export function DriveChoice({drives, drive, bytes, choosable, found, own, onDrive}: {drives: Drive[]; drive?: string | null; bytes: number; choosable: boolean; /** Models that are already there and are used. */ found?: "comfy" | "files"; /** The drive where CreativeField would set itself up beside a full ComfyUI. */ own?: string; onDrive: (path: string) => void}) {
  const [changing, setChanging] = useState(false);
  const place = drives.find(found => found.path === drive);
  /* Change lists only drives with room for what is picked; the one in use stays listed. */
  const others = drives.filter(found => found.path === drive || roomFor(found, bytes));
  if (!place) return null;
  const slow = !place.slow ? "" : drives.some(found => !found.slow && roomFor(found, bytes)) ? " This drive is slow for programs. Models can live here."
    : " This drive is slow. No faster one has enough room, so loading takes longer.";
  return <>
    <Toolbar>
      <Meta>{own === place.path
        ? `Your ComfyUI only uses ${drives.filter(other => other.path !== own).map(other => driveName(other.path)).join(" and ")}, which is too full. CreativeField sets up on its own, puts the new files on ${driveName(place.path)}. It can add its own add-ons to your ComfyUI; your models and settings stay as they are.`
        : `${found ? `${FOUND[found]} New files go on` : "The files go on"} ${driveName(place.path)} (${Math.floor(place.freeGb)} GB free).`}{slow}</Meta>
      {choosable && others.length > 1 && <Button variant="ghost" aria-expanded={changing} onClick={() => setChanging(value => !value)}>{changing ? "Done" : "Change"}</Button>}
    </Toolbar>
    {changing && <ItemList label="Drives">
      {others.map(found => <ListItem key={found.path} title={driveName(found.path).replace(/^drive/, "Drive")} text={`${Math.floor(found.freeGb)} GB free${found.slow ? ", slow drive" : ""}`}
        selected={found.path === drive} onClick={() => { onDrive(found.path); setChanging(false); }}/>)}
    </ItemList>}
    {!roomFor(place, bytes) && <Notice inline priority={6} title={`Not enough room on ${driveName(place.path)}`}>{choosable && others.length > 1 ? "Choose another drive with Change, or a smaller choice." : "Free some space there, or make a smaller choice."}</Notice>}
  </>;
}

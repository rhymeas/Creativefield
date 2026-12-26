// Where downloaded files go: the drive with its free space, Change when there is another one, and a plain word when
// it is too full. Shared by the first setup (StarterChoice.tsx) and a single tool's Install (ToolInstall.tsx).
import {useState} from "react";
import {Button, ItemList, ListItem, Meta, Notice, Toolbar} from "../ds";
import {driveName, roomFor, type Drive} from "./computer-line";

export function DriveChoice({drives, drive, bytes, choosable, onDrive}: {drives: Drive[]; drive?: string | null; bytes: number; choosable: boolean; onDrive: (path: string) => void}) {
  const [changing, setChanging] = useState(false);
  const place = drives.find(found => found.path === drive);
  /* Change lists only drives with room for what is picked; the one in use stays listed. */
  const others = drives.filter(found => found.path === drive || roomFor(found, bytes));
  if (!place) return null;
  return <>
    <Toolbar>
      <Meta>The files go on {driveName(place.path)} ({Math.floor(place.freeGb)} GB free).</Meta>
      {choosable && others.length > 1 && <Button variant="ghost" aria-expanded={changing} onClick={() => setChanging(value => !value)}>{changing ? "Done" : "Change"}</Button>}
    </Toolbar>
    {changing && <ItemList label="Drives">
      {others.map(found => <ListItem key={found.path} title={driveName(found.path).replace(/^drive/, "Drive")} text={`${Math.floor(found.freeGb)} GB free`}
        selected={found.path === drive} onClick={() => { onDrive(found.path); setChanging(false); }}/>)}
    </ItemList>}
    {!roomFor(place, bytes) && <Notice inline priority={6} title={`Not enough room on ${driveName(place.path)}`}>{choosable && others.length > 1 ? "Choose another drive with Change, or a smaller choice." : "Free some space there, or make a smaller choice."}</Notice>}
  </>;
}

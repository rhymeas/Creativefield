// The first setup's choice (masterplan step 5.3), inside "Set up this computer": one sentence about the computer,
// what to download first (each starter pack with its size, or Later) and the drive for the files, with Change.
// Composes DS parts only; the dialog (OnboardingGate.tsx) owns the main button and sends the choice.
import {useState} from "react";
import {Button, ItemList, ListItem, Meta, Notice, Toolbar} from "../ds";
import {driveName, foundLine, roomFor, sizeText} from "./computer-line";
import type {Starter, StarterChoice as Choice} from "./engine-install";

/** The option that downloads nothing now. */
export const LATER = "later";

/** The packs the choice sends (none for Later), the bytes it still downloads, and the drive it goes to. */
export function starterChoice(starter: Starter, picked: string | undefined, drive: string | undefined) {
  const pick = picked ?? starter.offers[0]?.id ?? LATER;
  const offer = starter.offers.find(found => found.id === pick);
  const where = drive ?? starter.drive ?? undefined;
  const room = roomFor(starter.drives.find(found => found.path === where), offer?.bytes ?? 0);
  const choice: Choice = {packs: offer ? [offer.id] : [], ...(starter.choosable && where ? {drive: where} : {})};
  return {pick, where, room, choice};
}

export function StarterChoice({starter, picked, onPick, drive, onDrive}: {starter: Starter; picked?: string; onPick: (id: string) => void; drive?: string; onDrive: (path: string) => void}) {
  const [changing, setChanging] = useState(false);
  const {pick, where, room} = starterChoice(starter, picked, drive);
  const bytes = starter.offers.find(found => found.id === pick)?.bytes ?? 0;
  const place = where ? starter.drives.find(found => found.path === where) : undefined;
  /* Change lists only drives with room for what is picked; the one in use stays listed. */
  const others = starter.drives.filter(found => found.path === where || roomFor(found, bytes));
  return <>
    <Meta>{foundLine(starter, where)}</Meta>
    <ItemList label="What to download first">
      {/* What a pack brings along is said in its line, not in a hover-only row (it left the box taller than the others). */}
      {starter.offers.map(offer => <ListItem key={offer.id} title={offer.title} text={offer.with.length > 0 ? `${offer.summary} ${offer.with.join(" and ")} included.` : offer.summary}
        status={<Meta>{sizeText(offer.bytes)}</Meta>}
        selected={pick === offer.id} onClick={() => onPick(offer.id)}/>)}
      <ListItem title="Later" text="Only the basics now. Add pictures or video whenever you like." selected={pick === LATER} onClick={() => onPick(LATER)}/>
    </ItemList>
    {place && <Toolbar>
      <Meta>The files go on {driveName(place.path)} ({Math.floor(place.freeGb)} GB free).</Meta>
      {starter.choosable && others.length > 1 && <Button variant="ghost" aria-expanded={changing} onClick={() => setChanging(value => !value)}>{changing ? "Done" : "Change"}</Button>}
    </Toolbar>}
    {changing && <ItemList label="Drives">
      {others.map(found => <ListItem key={found.path} title={driveName(found.path).replace(/^drive/, "Drive")} text={`${Math.floor(found.freeGb)} GB free`}
        selected={found.path === where} onClick={() => { onDrive(found.path); setChanging(false); }}/>)}
    </ItemList>}
    {place && !room && <Notice inline priority={6} title={`Not enough room on ${driveName(place.path)}`}>{starter.choosable && others.length > 1 ? "Choose another drive with Change, or a smaller choice." : "Free some space there, or make a smaller choice."}</Notice>}
  </>;
}

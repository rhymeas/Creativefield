// The first setup's choice (masterplan step 5.3), inside "Set up this computer": one sentence about the computer,
// what to download first (each starter pack with its size, or Later) and the drive for the files, with Change.
// Composes DS parts only; the dialog (OnboardingGate.tsx) owns the main button and sends the choice.
import {ItemList, ListItem, Meta} from "../ds";
import {downloadLine, foundLine, roomFor, sizeText} from "./computer-line";
import {DriveChoice} from "./DriveChoice";
import {ModelTermsLine} from "./ModelTerms";
import type {Starter, StarterChoice as Choice} from "./engine-install";

/** The option that downloads nothing now. */
export const LATER = "later";

/** The packs the choice sends (none for Later), the bytes it still downloads, and the drive it goes to. */
export function starterChoice(starter: Starter, picked: string | undefined, drive: string | undefined) {
  const where = drive ?? starter.drive ?? undefined, place = starter.drives.find(found => found.path === where);
  /* Until the person picks: the first offer that fits where the files go. The server lists the smallest one first: a first
     setup never preselects 100 GB (user, 2026-12-22). */
  const pick = picked ?? (starter.offers.find(found => roomFor(place, found.bytes)) ?? starter.offers[0])?.id ?? LATER;
  const offer = starter.offers.find(found => found.id === pick);
  const room = roomFor(place, offer?.bytes ?? 0);
  const choice: Choice = {packs: offer ? [offer.id] : [], ...(starter.choosable && where ? {drive: where} : {})};
  return {pick, where, room, choice};
}

export function StarterChoice({starter, picked, onPick, drive, onDrive, later = true}: {starter: Starter; picked?: string; onPick: (id: string) => void; drive?: string; onDrive: (path: string) => void; /** Offer Later as a choice. */ later?: boolean}) {
  const {pick, where} = starterChoice(starter, picked, drive);
  const offer = starter.offers.find(found => found.id === pick), bytes = offer?.bytes ?? 0;
  return <>
    <Meta>{foundLine(starter, where)}</Meta>
    <ItemList label="What to download first">
      {/* What a pack brings along is said in its line, not in a hover-only row (it left the box taller than the others). */}
      {starter.offers.map((offer, index) => {
        const details = offer.with.length > 0 ? `${offer.summary} ${offer.with.join(" and ")} included.` : offer.summary;
        const text = index === 0 ? `Recommended · ${details}` : details;
        return <ListItem key={offer.id} title={offer.title} text={text}
          status={<Meta>{sizeText(offer.bytes)}</Meta>}
          selected={pick === offer.id} onClick={() => onPick(offer.id)}/>;
      })}
      {later && <ListItem title="Later" text="Only the basics now. Add pictures or video whenever you like." selected={pick === LATER} onClick={() => onPick(LATER)}/>}
    </ItemList>
    {offer && bytes > 0 && <Meta>{downloadLine(offer)}</Meta>}
    <ModelTermsLine terms={offer?.terms}/>
    <DriveChoice drives={starter.drives} drive={where} bytes={bytes} choosable={starter.choosable} onDrive={onDrive}/>
  </>;
}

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
  /* The own drive is offered only for what their drives cannot take: with a smaller pick it is left again. */
  const size = starter.offers.find(found => found.id === picked)?.bytes ?? 0;
  if (drive && drive === starter.own?.drive.path && starter.drives.some(found => roomFor(found, size))) drive = undefined;
  const suggested = drive ?? starter.drive ?? undefined, first = starter.drives.find(found => found.path === suggested);
  /* Until the person picks: the first offer that fits where the files go. The server lists the smallest one first: a first
     setup never preselects 100 GB (user, 2026-12-22). */
  const pick = picked ?? (starter.offers.find(found => roomFor(first, found.bytes)) ?? starter.offers[0])?.id ?? LATER;
  const offer = starter.offers.find(found => found.id === pick);
  /* A found ComfyUI whose drives cannot take the pick: CreativeField's own engine on another drive. Preselected only
     when they cannot take even the smallest pack. */
  const fitsFound = (bytes: number) => starter.drives.some(found => roomFor(found, bytes));
  const offered = starter.own && !fitsFound(offer?.bytes ?? 0) ? starter.own : undefined;
  if (offered && (drive === offered.drive.path || !drive && !starter.offers.some(found => fitsFound(found.bytes)))) {
    const own: Choice = {packs: offer ? [offer.id] : [], drive: offered.drive.path, own: true};
    return {pick, where: offered.drive.path, room: roomFor(offered.drive, (offer?.bytes ?? 0) + offered.engineBytes), beside: offered, offered, choice: own};
  }
  /* The suggested drive is too full or slow for the pick: a fast drive with room is preselected, a slow one only when
     no fast one has it (DriveChoice then says so), until the person chooses. */
  const takes = starter.drives.filter(found => roomFor(found, offer?.bytes ?? 0)).sort((a, b) => Number(!!a.slow) - Number(!!b.slow) || b.freeGb - a.freeGb);
  const roomier = drive || !starter.choosable || roomFor(first, offer?.bytes ?? 0) && !(first!.slow && takes[0] && !takes[0].slow) ? undefined : takes[0];
  const where = roomier?.path ?? suggested, room = roomFor(roomier ?? first, offer?.bytes ?? 0);
  const choice: Choice = {packs: offer ? [offer.id] : [], ...(starter.choosable && where ? {drive: where} : {})};
  return {pick, where, room, choice, beside: undefined, offered};
}

export function StarterChoice({starter, picked, onPick, drive, onDrive, later = true}: {starter: Starter; picked?: string; onPick: (id: string) => void; drive?: string; onDrive: (path: string) => void; /** Offer Later as a choice. */ later?: boolean}) {
  const {pick, where, beside, offered} = starterChoice(starter, picked, drive);
  const extra = beside?.engineBytes ?? 0;
  const offer = starter.offers.find(found => found.id === pick), bytes = offer ? offer.bytes + extra : 0;
  return <>
    <Meta>{foundLine(starter, where)}</Meta>
    <ItemList label="What to download first">
      {/* What a pack brings along is said in its line, not in a hover-only row (it left the box taller than the others). */}
      {starter.offers.map((offer, index) => {
        const details = offer.with.length > 0 ? `${offer.summary} ${offer.with.join(" and ")} included.` : offer.summary;
        const text = index === 0 ? `Recommended · ${details}` : details;
        return <ListItem key={offer.id} title={offer.title} text={text}
          status={<Meta>{sizeText(offer.bytes + extra)}</Meta>}
          selected={pick === offer.id} onClick={() => onPick(offer.id)}/>;
      })}
      {later && <ListItem title="Later" text="Only the basics now. Add pictures or video whenever you like." selected={pick === LATER} onClick={() => onPick(LATER)}/>}
    </ItemList>
    {offer && bytes > 0 && <Meta>{downloadLine({...offer, bytes, first: offer.first + extra})}</Meta>}
    <ModelTermsLine terms={offer?.terms}/>
    <DriveChoice drives={offered ? [...starter.drives, offered.drive] : starter.drives} own={offered?.drive.path} drive={where} bytes={bytes} choosable={starter.choosable || !!offered} found={starter.found} onDrive={onDrive}/>
  </>;
}

// The first setup's choice (masterplan step 5.3), inside "Set up this computer": one sentence about the computer,
// what to download first (each starter pack with its size, or Later) and the drive for the files, with Change.
// Composes DS parts only; the dialog (OnboardingGate.tsx) owns the main button and sends the choice.
import {ItemList, ListItem, Meta} from "../ds";
import {downloadLine, foundLine, roomFor, shortLine, sizeText} from "./computer-line";
import {DriveChoice} from "./DriveChoice";
import {ModelTermsLine} from "./ModelTerms";
import type {Starter, StarterChoice as Choice} from "./engine-install";

/** The option that downloads nothing now. */
export const LATER = "later";

/** The packs some place for the files can take (a drive that can be picked, or CreativeField's own beside a found
 *  ComfyUI) and one sentence about the rest. A pack that fits nowhere is not offered: its download could not finish.
 *  Where the drive cannot be changed, a pack the person picked stays, so the screen stays on that drive and says
 *  there is no room for it.
 *  With no drive known, every pack stays. */
function fitting(starter: Starter, picked: string | undefined) {
  const drives = starter.choosable ? starter.drives : starter.drives.filter(found => found.path === starter.drive);
  const places = [...drives.map(drive => ({drive, extra: 0})), ...(drives.length && starter.own ? [{drive: starter.own.drive, extra: starter.own.engineBytes}] : [])];
  const fits = (bytes: number) => !places.length || bytes <= 0 || places.some(place => roomFor(place.drive, bytes + place.extra));
  const room = (place: (typeof places)[number]) => place.drive.freeGb - place.extra / 1024 ** 3;
  const best = [...places].sort((a, b) => room(b) - room(a))[0];
  const short = starter.offers.filter(offer => !fits(offer.bytes)).map(offer => ({title: offer.title, bytes: offer.bytes + (best?.extra ?? 0)}));
  return {offers: starter.offers.filter(offer => !starter.choosable && offer.id === picked || fits(offer.bytes)), short: shortLine(short, best?.drive)};
}

/** The packs the choice sends (none for Later), the bytes it still downloads, and the drive it goes to. */
export function starterChoice(starter: Starter, picked: string | undefined, drive: string | undefined) {
  /* The own drive is offered only for what their drives cannot take: with a smaller pick it is left again. */
  const size = starter.offers.find(found => found.id === picked)?.bytes ?? 0;
  if (drive && drive === starter.own?.drive.path && starter.drives.some(found => roomFor(found, size))) drive = undefined;
  const suggested = drive ?? starter.drive ?? undefined, first = starter.drives.find(found => found.path === suggested);
  const {offers, short} = fitting(starter, picked);
  /* Until the person picks: the first offer that fits where the files go. The server lists the smallest one first: a first
     setup never preselects 100 GB (user, 2026-12-22). */
  const kept = picked === LATER || offers.some(found => found.id === picked) ? picked : undefined;
  const pick = kept ?? (offers.find(found => roomFor(first, found.bytes)) ?? offers[0])?.id ?? LATER;
  const offer = offers.find(found => found.id === pick);
  /* A found ComfyUI whose drives cannot take the pick: CreativeField's own engine on another drive. Preselected only
     when they cannot take even the smallest pack. */
  const fitsFound = (bytes: number) => starter.drives.some(found => roomFor(found, bytes));
  const offered = starter.own && !fitsFound(offer?.bytes ?? 0) ? starter.own : undefined;
  if (offered && (drive === offered.drive.path || !drive && !offers.some(found => fitsFound(found.bytes)))) {
    const own: Choice = {packs: offer ? [offer.id] : [], drive: offered.drive.path, own: true};
    return {pick, where: offered.drive.path, room: roomFor(offered.drive, (offer?.bytes ?? 0) + offered.engineBytes), beside: offered, offered, choice: own, offers, short};
  }
  /* The suggested drive is too full or slow for the pick: a fast drive with room is preselected, a slow one only when
     no fast one has it (DriveChoice then says so), until the person chooses. */
  const takes = starter.drives.filter(found => roomFor(found, offer?.bytes ?? 0)).sort((a, b) => Number(!!a.slow) - Number(!!b.slow) || b.freeGb - a.freeGb);
  const roomier = drive || !starter.choosable || roomFor(first, offer?.bytes ?? 0) && !(first!.slow && takes[0] && !takes[0].slow) ? undefined : takes[0];
  const where = roomier?.path ?? suggested, room = roomFor(roomier ?? first, offer?.bytes ?? 0);
  const choice: Choice = {packs: offer ? [offer.id] : [], ...(starter.choosable && where ? {drive: where} : {})};
  return {pick, where, room, choice, beside: undefined, offered, offers, short};
}

export function StarterChoice({starter, picked, onPick, drive, onDrive, later = true}: {starter: Starter; picked?: string; onPick: (id: string) => void; drive?: string; onDrive: (path: string) => void; /** Offer Later as a choice. */ later?: boolean}) {
  const {pick, where, beside, offered, offers, short} = starterChoice(starter, picked, drive);
  const extra = beside?.engineBytes ?? 0;
  const offer = offers.find(found => found.id === pick), bytes = offer ? offer.bytes + extra : 0;
  return <>
    <Meta>{foundLine(starter, where)}</Meta>
    {(later || offers.length > 0) && <ItemList label="What to download first">
      {/* What a pack brings along is said in its line, not in a hover-only row (it left the box taller than the others). */}
      {offers.map((offer, index) => {
        const details = offer.with.length > 0 ? `${offer.summary} ${offer.with.join(" and ")} included.` : offer.summary;
        const text = index === 0 ? `Recommended · ${details}` : details;
        return <ListItem key={offer.id} title={offer.title} text={text}
          status={<Meta>{sizeText(offer.bytes + extra)}</Meta>}
          selected={pick === offer.id} onClick={() => onPick(offer.id)}/>;
      })}
      {later && <ListItem title="Later" text="Only the basics now. Add pictures or video whenever you like." selected={pick === LATER} onClick={() => onPick(LATER)}/>}
    </ItemList>}
    {short && <Meta>{short}</Meta>}
    {offer && bytes > 0 && <Meta>{downloadLine({...offer, bytes, first: offer.first + extra})}</Meta>}
    <ModelTermsLine terms={offer?.terms}/>
    <DriveChoice drives={offered ? [...starter.drives, offered.drive] : starter.drives} own={offered?.drive.path} drive={where} bytes={bytes} choosable={starter.choosable || !!offered} found={starter.found} onDrive={onDrive}/>
  </>;
}

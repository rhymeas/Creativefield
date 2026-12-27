/* A press on a main button that cannot run yet (rule 95): the person is taken to the first empty field or file box
   above it, and gets one short line saying what to do. */
const FIELDS="[aria-invalid='true'], textarea, input[type='text'], input:not([type]), .ds-upload";
const empty=(el:HTMLElement)=>el.matches(".ds-upload")?!el.querySelector("img, video, audio")
  :el.matches("[aria-invalid='true']")||!(el as HTMLInputElement).value?.trim();
const words=(text?:string|null)=>text?.replace(/\s+/g," ").trim()??"";

export function missingLine(el:{upload:boolean;label:string}|null):string{
  if(!el)return "Something is still missing above.";
  const label=el.label.length>40?"":el.label;
  if(el.upload)return label?`${/^add\b/i.test(label)?label:`Add ${label.toLowerCase()}`} first.`:"Add a file first.";
  return label?`Fill in “${label}” first.`:"Fill in the empty box first.";
}

export function showMissing(button:HTMLElement):string{
  /* Every refused press shows something, also when the line already stands and the box already has the cursor. */
  button.animate?.({opacity:[.4,1]},300);
  /* The prompt box of a chat is its own area: never the page's search field. */
  const area=button.closest<HTMLElement>(".ds-commandbar, .ds-panel, form, .ds-dialog")??document.body;
  const box=[...area.querySelectorAll<HTMLElement>(FIELDS)].find(el=>el.offsetParent&&!el.matches(":disabled")&&empty(el));
  if(!box)return missingLine(null);
  const upload=box.matches(".ds-upload");
  const target=upload?box.querySelector<HTMLElement>("button, input:not([type=file])")??box:box;
  box.scrollIntoView({block:"center",behavior:"smooth"});
  target.focus({preventScroll:true});
  const label=upload?words(box.querySelector(".ds-upload__label")?.textContent)
    :words(box.getAttribute("aria-label"))||words(box.closest("label")?.querySelector("span")?.textContent)||words((box as HTMLInputElement).labels?.[0]?.textContent);
  return missingLine({upload,label});
}

// CreativeField: every section of the right panel folds (user 2026-11-30: "make all sections collapsible, e.g. Look").
//   - A click on a section's heading (Look, Format, Model, ...) folds it to the heading alone; another click opens it.
//     Buttons, fields and the "i" in the heading keep their own click.
//   - Folded sections are kept by name per browser, so a section stays folded when the panel is drawn again or another
//     clip is chosen. Sections that already fold (details) keep their own way.
// States of a section: open -> folded (heading only) -> open.

import { observeDom, readStore, writeStore } from "./cf-util.js";

const KEY = "h3take.cf.sections.folded";
let foldedCache = null;
const read = () => (foldedCache ||= new Set(readStore(KEY, [])));
const write = (set) => { foldedCache = set; writeStore(KEY, [...set]); };

/** A section's name as kept: its heading's own words, without the words of buttons in it. Pure on the element. */
export function nameOf(head) {
  if (head.dataset?.cfName) return head.dataset.cfName;
  const clone = head.cloneNode(true);
  for (const el of clone.querySelectorAll("button, select, input, .cf-info")) el.remove();
  const name = clone.textContent.replace(/\s+/g, " ").trim();
  if (head.dataset && name) head.dataset.cfName = name;
  return name;
}

function prepare() {
  const folded = read();
  for (const section of document.querySelectorAll("#inspector section.section, #cfDockRight section.section")) {
    const head = section.querySelector(":scope > h3");
    if (!head) continue;
    const name = nameOf(head);
    if (!name) continue;
    if (!head.dataset.cfFold) {
      head.dataset.cfFold = "1";
      head.classList.add("cf-fold-head");
      head.tabIndex = 0;
      head.setAttribute("role", "button");
      const toggle = (event) => {
        if (event.target.closest("button, select, input, a, .cf-info") && event.target !== head) return;
        const now = read();
        const shut = !section.classList.contains("cf-folded");
        section.classList.toggle("cf-folded", shut);
        head.setAttribute("aria-expanded", String(!shut));
        if (shut) now.add(name);
        else now.delete(name);
        write(now);
      };
      head.addEventListener("click", toggle);
      head.addEventListener("keydown", (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); toggle(event); } });
    }
    const shut = folded.has(name);
    section.classList.toggle("cf-folded", shut);
    head.setAttribute("aria-expanded", String(!shut));
  }
}

if (typeof document !== "undefined" && !globalThis.__cfSections) {
  const watch = () => {
    const insp = document.getElementById("inspector");
    const dock = document.getElementById("cfDockRight");
    if (!insp && !dock) return setTimeout(watch, 200);
    if (insp) observeDom("__cfSectionsInsp", prepare, insp);
    if (dock) observeDom("__cfSectionsDock", prepare, dock);
  };
  watch();
}

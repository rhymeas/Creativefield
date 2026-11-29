// CreativeField: the references of an image box (user 2026-11-27). First frame and Generate reference share it: the
// project's references and its ref packs to switch in or out, and pictures pasted from the clipboard or dropped from
// the file explorer, all as references for the picture model. Up to LIMIT go along, pasted ones first.

export const LIMIT = 4;
const isPicture = (file) => file && /^image\//.test(file.type);

// The references a box sends, in order: pasted pictures, then the chosen project references, then the chosen packs'
// members, each picture once, at most limit.
export function chosenRefs({ pasted = [], cast = [], on = new Set(), packs = [], packsOn = new Set() }, limit = LIMIT) {
  const out = [], seen = new Set();
  const add = (ref, key) => { if (!seen.has(key)) { seen.add(key); out.push(ref); } };
  for (const ref of pasted) add(ref, ref.url);
  for (const member of cast) if (on.has(member.id) && member.file) add(member, member.subfolder + "/" + member.file);
  for (const pack of packs) {
    if (!packsOn.has(pack.id)) continue;
    for (const m of pack.members || []) if (m.file) add({ name: m.name, kind: m.kind, file: m.file, subfolder: m.subfolder, description: m.description }, m.subfolder + "/" + m.file);
  }
  return out.slice(0, limit);
}

// t: the editor's toolbox (assetUrl, api, state). chosen: ids of the project references switched on at first.
// limit: how many go along; with 1 the box picks one picture (a click or a paste replaces the one before), and ref
// packs, which send several, are left out (the light helper, cf-describe.js).
export function refPicker(t, { chosen = [], limit = LIMIT } = {}) {
  const one = limit === 1;
  const cast = (t.state.project.cast || []).filter((m) => m.file);
  const state = { pasted: [], cast, on: new Set(chosen), packs: [], packsOn: new Set() };
  const box = document.createElement("div");
  box.className = "cf-refpick";
  const tiles = document.createElement("div");
  tiles.className = "cf-refpick-tiles";
  const packRow = document.createElement("div");
  packRow.className = "cf-frame-models cf-refpick-packs";
  const meta = document.createElement("p");
  meta.className = "cf-refpick-meta";
  box.append(tiles, packRow, meta);

  const tile = (url, name, pressed, onClick, removable) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "cf-refpick-tile";
    button.setAttribute("aria-pressed", String(pressed));
    button.title = name;
    const img = document.createElement("img");
    img.alt = "";
    img.src = url;
    const label = document.createElement("span");
    label.textContent = name;
    button.append(img, label);
    button.addEventListener("click", onClick);
    if (removable) {
      const x = document.createElement("i");
      x.className = "cf-refpick-x";
      x.textContent = "×";
      x.setAttribute("aria-label", "Remove " + name);
      button.append(x);
    }
    return button;
  };
  const draw = () => {
    const going = chosenRefs(state, limit);
    tiles.replaceChildren(
      ...state.pasted.map((ref) => tile(ref.url, ref.name, true, () => { state.pasted = state.pasted.filter((r) => r !== ref); URL.revokeObjectURL(ref.url); draw(); }, true)),
      ...cast.map((m) => tile(t.assetUrl(m), m.name, state.on.has(m.id), () => {
        if (state.on.has(m.id)) state.on.delete(m.id);
        else { if (one) { state.on.clear(); state.pasted = []; } state.on.add(m.id); }
        draw();
      }, false)),
    );
    for (const chip of packRow.children) chip.setAttribute("aria-pressed", String(state.packsOn.has(chip.dataset.pack)));
    const asked = chosenRefs(state, 99).length;
    meta.textContent = one ? "Pick a reference, or paste or drop a picture."
      : "Paste or drop pictures to use them. " + (asked > limit ? limit + " of " + asked + " go along (the first " + limit + ")." : going.length + (going.length === 1 ? " goes" : " go") + " along.");
  };
  // The install's ref packs, as chips; a pack switched on sends its members.
  Promise.resolve(t.api && !one ? t.api("/ref-packs") : { packs: [] }).then((reply) => {
    state.packs = (reply?.packs || []).filter((p) => (p.members || []).some((m) => m.file));
    packRow.replaceChildren(...state.packs.map((pack) => {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "quiet";
      chip.dataset.pack = pack.id;
      chip.textContent = pack.name;
      chip.title = (pack.members || []).map((m) => m.name).join(", ");
      chip.addEventListener("click", () => { state.packsOn.has(pack.id) ? state.packsOn.delete(pack.id) : state.packsOn.add(pack.id); draw(); });
      return chip;
    }));
    packRow.hidden = !state.packs.length;
    draw();
  }).catch(() => { packRow.hidden = true; });
  packRow.hidden = true;

  box.take = (files) => {
    if (one && [...files].some(isPicture)) { state.pasted = []; state.on.clear(); files = [[...files].find(isPicture)]; }
    for (const file of [...files].filter(isPicture)) {
      state.pasted.push({ name: "Picture " + (state.pasted.length + 1), kind: "pasted", url: URL.createObjectURL(file), blob: file });
    }
    draw();
  };
  box.switchOn = (id) => { if (cast.some((m) => m.id === id)) { if (one) { state.on.clear(); state.pasted = []; } state.on.add(id); draw(); } };
  box.selected = () => chosenRefs(state, limit);
  box.lock = (locked) => { for (const b of box.querySelectorAll("button")) b.disabled = locked; };
  draw();
  return box;
}

// Paste anywhere in the box and drop files or a reference from the References panel on it.
export function acceptPictures(target, picker) {
  target.addEventListener("paste", (event) => {
    const files = [...(event.clipboardData?.files || [])].filter(isPicture);
    if (!files.length) return;          // plain text pastes into the text field as usual
    event.preventDefault();
    picker.take(files);
  });
  const wanted = (event) => [...(event.dataTransfer?.types || [])].some((type) => type === "Files" || type === "application/x-h3-cast");
  target.addEventListener("dragover", (event) => {
    if (!wanted(event)) return;
    event.preventDefault();
    target.classList.add("cf-refpick-drop");
  });
  target.addEventListener("dragleave", (event) => { if (!target.contains(event.relatedTarget)) target.classList.remove("cf-refpick-drop"); });
  target.addEventListener("drop", (event) => {
    if (!wanted(event)) return;
    event.preventDefault();
    target.classList.remove("cf-refpick-drop");
    const id = event.dataTransfer.getData("application/x-h3-cast");
    if (id) return picker.switchOn(id);
    picker.take(event.dataTransfer.files || []);
  });
}

/* CreativeField Film Studio additions, inserted after h3-editor-embed.js by scripts/h3-editor-cf/apply.py.
   - Finish (project menu, and the Grade dialog's main button; user 2026-11-27): one click matches every shot to the most
     typical one, lays the Natural house look on top, and the soft finish, film detail and a fine grain over the cut.
   - Grade (project menu): a look (a house look from cf_looks.py or an own .cube LUT) with its strength, exposure, contrast,
     saturation, warmth, grain and the soft finish for the whole cut; match every clip to one reference shot; a before/after
     still of the frame under the playhead, because the live preview does not show the grade (the export does).
   - Export dialog: "For Resolve / Premiere" downloads an editable FCP 7 XML package (media, sounds, LUTs).
   In the Film Studio on its own and embedded in a CreativeField project alike (it was embedded-only until 2026-11-27,
   so the Film Studio never showed it). Built only from the editor's own markup (dialog.keys.exporter, label.field,
   .strength sliders, .choice, quiet/primary buttons), so the #ds theme styles it. The API is scripts/h3-editor-cf
   (cf_grade.py, cf_looks.py, cf_api.py, cf_nle.py). */
(() => {
  // The open project: the URL names it (the editor keeps ?project= current when another one is opened).
  const folder = () => { try { return new URLSearchParams(location.search).get("project") || localStorage.getItem("h3take.project") || ""; } catch { return ""; } };
  const base = (location.pathname.match(/^\/h3-editor\/[0-9a-f-]{36}/i) || [""])[0];
  // Every request names the project the press was made in: another one may be open by the time it is sent.
  const elsewhere = at => folder() !== at;
  const left = words => window.cfProblem.needs("Left in the other project", words, {key: words});
  const api = async (at, path, body, form) => {
    const options = form ? {method: "POST", body: form}
      : body === undefined ? {} : {method: "POST", headers: {"content-type": "application/json"}, body: JSON.stringify(body)};
    if (!at) throw new Error("Open a project first.");
    const reply = await fetch(`${base}/h3take/api/project/${encodeURIComponent(at)}${path}`, options);
    const data = await reply.json().catch(() => ({}));
    if (!reply.ok || data.error) throw new Error(data.error || reply.statusText);
    return data;
  };
  const view = (asset, fresh) => `${base}/view?type=output&filename=${encodeURIComponent(asset.file)}&subfolder=${encodeURIComponent(asset.subfolder || "")}${fresh ? "&t=" + Date.now() : ""}`;
  const make = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text) node.textContent = text; return node; };
  const field = (label, control) => { const row = make("label", "field"); row.append(make("span", "", label), control); return row; };
  const FPS = 24;
  const frameNow = () => { const [m, s, f] = (document.getElementById("time")?.textContent || "0:0:0").split(":").map(Number); return ((m || 0) * 60 + (s || 0)) * FPS + (f || 0); };
  const download = asset => { const link = make("a"); link.href = view(asset); link.download = asset.file; document.body.append(link); link.click(); link.remove(); };

  // A slider in the editor's own markup: a range and a number that follow each other.
  const slider = (label, [min, max], usual, step = 0.05) => {
    const wrap = make("div", "strength"), range = make("input"), amount = make("input", "amount");
    range.type = "range"; amount.type = "number";
    for (const input of [range, amount]) Object.assign(input, {min, max, step});
    range.setAttribute("aria-label", label); amount.setAttribute("aria-label", label + ", as a number");
    range.title = "Double-click for " + usual;
    const at = x => (Math.min(max, Math.max(min, x)) - min) / (max - min);
    const set = v => {
      v = Math.round(Math.min(max, Math.max(min, Number(v) || 0)) * 100) / 100;
      range.value = v; amount.value = v.toFixed(2);
      range.style.setProperty("--from", Math.min(at(usual), at(v))); range.style.setProperty("--to", Math.max(at(usual), at(v)));
    };
    range.addEventListener("input", () => set(range.value));
    amount.addEventListener("change", () => set(amount.value));
    range.addEventListener("dblclick", () => set(usual));
    wrap.append(range, amount); set(usual);
    return {row: field(label, wrap), get: () => Number(amount.value), set};
  };

  const ready = () => {
    if (document.getElementById("cfGrade")) return;
    const dialog = make("dialog", "keys exporter"); dialog.id = "cfGrade"; dialog.setAttribute("aria-labelledby", "cfGradeTitle");
    const head = make("div", "keys-head"), title = make("h2", "", "Grade"), close = make("button", "quiet", "Close");
    title.id = "cfGradeTitle"; head.append(title, close);
    const body = make("div", "exporter-body"), foot = make("div", "exporter-foot");
    const sliders = {
      look_strength: slider("Look strength", [0, 1], 1), exposure: slider("Exposure, stops", [-1.5, 1.5], 0),
      contrast: slider("Contrast", [0.5, 1.5], 1), saturation: slider("Saturation", [0, 2], 1),
      warmth: slider("Warmth", [-1, 1], 0), grain: slider("Grain", [0, 1], 0),
      soft: slider("Soft finish", [0, 0.3], 0.1, 0.01),  // denoise, a faint mist, a subtle sharpen; 0 is off (cf_grade.SOFT_DEFAULT)
    };
    // The look: none, a house look (cf_looks.LOOKS, made in the project when chosen) or an own .cube the user uploads.
    let look = null;
    const HOUSE = [["natural", "Natural"], ["night", "Night"], ["golden", "Golden"], ["faded", "Faded"]];
    const lookPick = make("select"), lookRow = make("label", "choice");
    lookRow.append(make("span", "", "Look"), lookPick);
    const lutFile = make("input"); lutFile.type = "file"; lutFile.accept = ".cube";
    const lutRow = field("Own look, a .cube LUT", lutFile);
    const houseOf = asset => asset && (HOUSE.find(([id]) => asset.file === `cf_look_${id}.cube`) || [])[0];
    const showLook = () => {
      const options = [["", "None"], ...HOUSE.map(([id, name]) => [id, name + " (CreativeField)"])];
      if (look && !houseOf(look)) options.push(["own", "Own: " + (look.name || look.file)]);
      lookPick.replaceChildren(...options.map(([value, text]) => { const option = make("option", "", text); option.value = value; return option; }));
      lookPick.value = !look ? "" : houseOf(look) || "own";
    };
    const reference = make("select"), matchStrength = slider("Match strength", [0, 1], 0.8);
    const referenceRow = make("label", "choice"); referenceRow.append(make("span", "", "Reference shot"), reference);
    const matchGo = make("button", "quiet", "Match all clips to it"), matchOff = make("button", "quiet", "Turn off the match");
    const matchRow = make("div", "halves"); matchGo.type = matchOff.type = "button"; matchRow.append(matchGo, matchOff);
    const previewGo = make("button", "quiet", "Show the frame under the playhead"); previewGo.type = "button";
    const before = make("img"), after = make("img"), pictures = make("div", "halves");
    for (const [img, alt] of [[before, "Before the grade"], [after, "After the grade"]]) { img.alt = alt; img.hidden = true; img.style.width = "100%"; }
    pictures.append(before, after);
    const result = make("p", "hint"); result.setAttribute("aria-live", "polite");
    const apply = make("button", "quiet", "Apply"), finishGo = make("button", "primary", "Finish");
    apply.type = finishGo.type = "button";
    finishGo.title = "Every shot matched to the most typical one, the look on top (Natural when none is chosen), the soft finish, film detail and a fine grain";
    body.append(make("p", "exporter-summary", "Finish does it in one click: every shot pulled toward the most typical one, the look on top, a soft finish and a fine film grain. Fine-tune below, then Apply. The export and the still below show the grade; the live preview does not."),
      lookRow, lutRow, ...Object.values(sliders).map(s => s.row),
      make("p", "exporter-summary", "Match every clip's colours and values to one shot. Each clip gets its own correction."),
      referenceRow, matchStrength.row, matchRow, previewGo, pictures, result);
    foot.append(make("span", "spacer"), apply, finishGo);
    dialog.append(head, body, foot);
    document.body.append(dialog);

    const fields = () => Object.assign({look: look && {file: look.file, subfolder: look.subfolder, name: look.name}},
      ...Object.entries(sliders).map(([key, s]) => ({[key]: s.get()})));
    const say = text => { result.textContent = text; };
    // A failure stands above the status line as the editor's one problem card (editor/cf-problem.js), with Try again.
    // Once another project is open it is one sentence without a button, which would act on the wrong project.
    const busy = async (at, button, text, work, failure) => {
      button.disabled = true; say(text); window.cfProblem.clear("grade");
      try { await work(); } catch (error) {
        if (elsewhere(at)) return left(`${failure} in the other project.`);
        say("");
        window.cfProblem.failed(failure, error, {key: "grade", at: result, retry: () => busy(at, button, text, work, failure)});
      } finally { button.disabled = false; }
    };
    // The dialog shows one project: what answers after another one opened is not put into it.
    const open = async at => {
      say(""); window.cfProblem.clear("grade");
      before.hidden = after.hidden = true;
      const project = await api(at, "");
      if (elsewhere(at)) return project;
      fill(project);
      dialog.showModal();
      return project;
    };
    const fill = (project) => {
      const grade = project.grade || {};
      look = grade.look || null; showLook();
      for (const [key, s] of Object.entries(sliders)) if (typeof grade[key] === "number") s.set(grade[key]);
      const clips = Object.fromEntries((project.clips || []).map(c => [c.id, c]));
      const seen = new Set();
      reference.replaceChildren(...(project.timeline || []).slice().sort((a, b) => a.start - b.start)
        .filter(item => !seen.has(item.clip) && seen.add(item.clip))
        .map(item => { const option = make("option", "", `${clips[item.clip]?.name || item.clip}, ${(item.start / FPS).toFixed(1)} s`); option.value = item.clip; return option; }));
      if (grade.match) { reference.value = grade.match.reference; matchStrength.set(grade.match.strength); }
      matchOff.hidden = !grade.match;
    };
    close.addEventListener("click", () => dialog.close());
    lutFile.addEventListener("change", () => {
      const at = folder(), form = new FormData(); form.append("file", lutFile.files[0]);
      busy(at, apply, "Uploading the LUT", async () => {
        const made = await api(at, "/lut", undefined, form);
        lutFile.value = "";
        if (elsewhere(at)) return left("The look file is in the other project and is not applied yet.");
        look = made; showLook(); say("The LUT is loaded. Apply to use it.");
      }, "The look file was not loaded");
    });
    lookPick.addEventListener("change", () => {
      const at = folder(), id = lookPick.value;
      if (id === "own") return;
      busy(at, apply, "Making the look", async () => {
        const made = id ? await api(at, "/house_look", {look: id}) : null;
        if (elsewhere(at)) return left("The look was not applied in the other project.");
        look = made; showLook(); say(look ? `${look.name} is chosen. Apply, or Show the frame to see it first.` : "No look. Apply to take it off the cut.");
      }, "The look was not made");
    });
    apply.addEventListener("click", () => {
      const at = folder(), grade = fields();
      busy(at, apply, "Applying", async () => {
        await api(at, "/ops", {ops: [{op: "set_grade", fields: grade}]});
        if (elsewhere(at)) return left("The grade was applied to the other project.");
        say("Applied. The next export carries the grade.");
      }, "The grade was not applied");
    });
    // Finish: one revision on the server (cf_api.finish), then the dialog shows what it set and the frame before and after.
    const finish = (at, chosenLook) => {
      const frame = frameNow(), chosen = houseOf(chosenLook);
      const finished = () => left("The other project was finished. Open it to see the grade.");
      return busy(at, finishGo, "Finishing: measuring every shot and grading the cut", async () => {
        const done = await api(at, "/finish", chosen ? {look: chosen} : {});
        if (elsewhere(at)) return finished();
        const project = await api(at, "");
        if (elsewhere(at)) return finished();
        fill(project);
        const shot = await api(at, "/grade_preview", {frame});
        if (elsewhere(at)) return finished();
        before.src = view(shot.before, true); after.src = view(shot.after, true); before.hidden = after.hidden = false;
        say(`Finished: ${done.matched} shots matched to ${done.name}, the ${done.look} look, soft finish, film detail and fine grain. `
          + `The next export carries it. ${shot.name}: before on the left, after on the right.`);
      }, "The cut was not finished");
    };
    finishGo.addEventListener("click", () => finish(folder(), look));
    matchGo.addEventListener("click", () => {
      const at = folder(), wanted = {reference: reference.value, strength: matchStrength.get()};
      busy(at, matchGo, "Measuring every clip; this takes a few seconds per ten clips", async () => {
        const done = await api(at, "/match_grade", wanted);
        if (elsewhere(at)) return left("The clips of the other project were matched.");
        matchOff.hidden = false;
        say(`Matched ${done.matched} clips to the reference.` + (done.skipped ? ` ${done.skipped} could not be read and keep their colours.` : ""));
      }, "The clips were not matched");
    });
    matchOff.addEventListener("click", () => {
      const at = folder();
      busy(at, matchOff, "Turning the match off", async () => {
        await api(at, "/ops", {ops: [{op: "set_grade", fields: {match: null}}]});
        if (elsewhere(at)) return left("The match was turned off in the other project.");
        matchOff.hidden = true; say("The clips keep their own colours again.");
      }, "The match was not turned off");
    });
    previewGo.addEventListener("click", () => {
      const at = folder(), wanted = {frame: frameNow(), grade: fields()};
      busy(at, previewGo, "Grading the frame", async () => {
        const shot = await api(at, "/grade_preview", wanted);
        if (elsewhere(at)) return;   // only a look at a picture; nothing was changed
        before.src = view(shot.before, true); after.src = view(shot.after, true); before.hidden = after.hidden = false;
        say(`${shot.name}: before on the left, after on the right.`);
      }, "The frame was not graded");
    });

    // Project menu: Finish and Grade, in the editor's own menu item markup (title, description as tooltip). Finish opens
    // the Grade dialog and runs at once, so its result and the before/after still have a place to show.
    const menu = document.getElementById("projectMenu");
    if (menu && !menu.querySelector("[data-cf-grade]")) {
      const entry = (name, words, run) => {
        const item = make("button"); item.type = "button"; item.setAttribute("role", "menuitem"); item.dataset.cfGrade = "1"; item.dataset.cfItem = "1";
        item.append(make("b", "", name), make("span", "", words)); item.title = words;
        const press = () => {
          const at = folder();
          run(at).catch(error => elsewhere(at) ? left(`${name} did not open in the other project.`)
            : window.cfProblem.failed(`${name} did not open`, error, {key: "grade", retry: press}));
        };
        item.addEventListener("click", () => { try { menu.hidePopover(); } catch { /* closed */ } press(); });
        return item;
      };
      menu.prepend(entry("Finish", "One click: every shot matched, the Natural look, a soft finish and a fine film grain", async at => { const project = await open(at); await finish(at, project.grade?.look); }),
        entry("Grade", "Looks and LUTs, colour, grain, and matching every clip to one shot", open));
    }

    // Export dialog: an editable package for DaVinci Resolve and Premiere Pro beside the video export.
    const exporterFoot = document.querySelector("#exporter .exporter-foot");
    if (exporterFoot && !exporterFoot.querySelector("[data-cf-nle]")) {
      const nle = make("button", "quiet", "For Resolve / Premiere"); nle.type = "button"; nle.dataset.cfNle = "1";
      nle.title = "An editable timeline (FCP 7 XML) with its media, sounds and the clips' grading LUTs, as a zip";
      const note = document.getElementById("exporterResult");
      const pack = async () => {
        const at = folder();
        nle.disabled = true; if (note) note.textContent = "Packing the timeline for DaVinci Resolve and Premiere Pro";
        window.cfProblem.clear("nle");
        try {
          const name = document.getElementById("exporterName")?.value?.trim();
          const done = await api(at, "/export_nle", name ? {name} : {});
          if (note && !elsewhere(at)) note.textContent = `Ready: ${done.clips} clips, ${done.sounds} sounds. Open the XML inside the zip in Resolve (File > Import > Timeline) or Premiere (File > Import).`;
          download(done.zip);
        } catch (error) {
          if (elsewhere(at)) return left("The timeline of the other project was not packed.");
          if (note) note.textContent = "";
          window.cfProblem.failed("The timeline was not packed", error, {key: "nle", at: note, retry: pack});
        } finally { nle.disabled = false; }
      };
      nle.addEventListener("click", pack);
      exporterFoot.insertBefore(nle, exporterFoot.querySelector(".spacer"));
    }
  };
  if (document.readyState === "loading") addEventListener("DOMContentLoaded", ready); else ready();
})();

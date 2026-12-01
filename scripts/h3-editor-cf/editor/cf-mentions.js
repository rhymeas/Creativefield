// CreativeField: @references in What happens (user 2026-11-27). A reference card in "In this shot" adds or takes out
// its @Name in the text as it goes in or out of the shot, @ in the text opens the references to pick one, and every
// @Name of a reference shows in the accent colour. The text stays a plain textarea: a mirror behind it draws the same
// text with the mentions marked, and the textarea's own text is transparent over it (caret and selection stay).

const escape = (text) => String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const named = (cast) => (cast || []).filter((m) => m && m.name).sort((a, b) => b.name.length - a.name.length);

// The text with this reference's mention put in or taken out. In: the first plain "Name" becomes "@Name", else
// "@Name" goes at the end. Out: "@Name" becomes "Name", so the sentence still reads.
export function toggled(text, name, on) {
  text = String(text || "");
  const mention = new RegExp("@" + escape(name) + "(?![\\w-])", "g");
  if (!on) {
    // A mention standing alone at the end (as a card put it there) goes; one inside a sentence keeps its word.
    const alone = new RegExp("(^|[.!?,;:]\\s*)@" + escape(name) + "\\s*$");
    return alone.test(text) ? text.replace(alone, "$1").replace(/\s+$/, "") : text.replace(mention, name);
  }
  if (mention.test(text)) return text;
  const plain = new RegExp("(^|[^@\\w])(" + escape(name) + ")(?![\\w-])");
  if (plain.test(text)) return text.replace(plain, "$1@$2");
  return (text.trim() ? text.replace(/\s*$/, " ") : "") + "@" + name + " ";
}

// The text as HTML with each known @Name wrapped in a mark; everything else escaped.
export function marked(text, cast) {
  const html = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const names = named(cast).map((m) => escape(m.name));
  if (!names.length) return html(text) + "\n";
  const pattern = new RegExp("@(?:" + names.join("|") + ")(?![\\w-])", "g");
  let out = "", at = 0;
  for (const found of String(text).matchAll(pattern)) {
    out += html(text.slice(at, found.index)) + '<mark class="cf-mention">' + html(found[0]) + "</mark>";
    at = found.index + found[0].length;
  }
  return out + html(String(text).slice(at)) + "\n";   // a trailing newline keeps the mirror as tall as the textarea
}

// The word being typed after an @ before the caret, or null.
export function typing(text, caret) {
  const found = String(text).slice(0, caret).match(/(^|[^\w@])@([^\s@]{0,30})$/);
  return found ? { query: found[2], start: caret - found[2].length - 1 } : null;
}

const COPIED = ["font-family", "font-size", "font-weight", "line-height", "letter-spacing", "padding-top", "padding-right",
  "padding-bottom", "padding-left", "border-top-width", "border-right-width", "border-bottom-width", "border-left-width", "tab-size"];

// area: the What happens textarea. t: { cast(): references, picture(member): url, chosen(member): put it in the shot }.
export function attach(area, t) {
  if (!area || area.dataset.cfMentions) return;
  area.dataset.cfMentions = "1";
  const box = document.createElement("div");
  box.className = "cf-mention-box";
  const back = document.createElement("div");
  back.className = "cf-mention-back";
  back.setAttribute("aria-hidden", "true");
  area.replaceWith(box);
  box.append(back, area);
  area.classList.add("cf-mention-area");
  const fit = () => {
    const style = getComputedStyle(area);
    for (const key of COPIED) back.style.setProperty(key, style.getPropertyValue(key));
    back.style.height = area.offsetHeight + "px";
    // As wide as the textarea's text box: a scrollbar narrows it, and the mirror must wrap at the same place.
    back.style.width = area.clientWidth + parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth) + "px";
    back.scrollTop = area.scrollTop;
  };
  const paint = () => { back.innerHTML = marked(area.value, t.cast()); fit(); };
  new ResizeObserver(fit).observe(area);
  area.addEventListener("scroll", () => { back.scrollTop = area.scrollTop; });

  const menu = document.createElement("div");
  menu.className = "cf-mention-menu";
  menu.setAttribute("role", "listbox");
  menu.hidden = true;
  box.append(menu);
  let rows = [], index = 0, open = null;
  const close = () => { menu.hidden = true; open = null; };
  const choose = (member) => {
    const caret = area.selectionStart;
    const word = "@" + member.name + " ";
    area.value = area.value.slice(0, open.start) + word + area.value.slice(caret);
    const at = open.start + word.length;
    close();
    area.focus();
    area.setSelectionRange(at, at);
    area.dispatchEvent(new Event("input", { bubbles: true }));   // the field saves What happens
    t.chosen(member);
  };
  const show = () => {
    const found = typing(area.value, area.selectionStart);
    const query = found ? found.query.toLowerCase() : "";
    rows = found ? named(t.cast()).filter((m) => m.name.toLowerCase().startsWith(query) || m.name.toLowerCase().includes(" " + query))
      .sort((a, b) => a.name.localeCompare(b.name)) : [];
    if (!rows.length) return close();
    open = found;
    index = Math.min(index, rows.length - 1);
    menu.replaceChildren(...rows.map((member, i) => {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "cf-mention-row" + (i === index ? " on" : "");
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", String(i === index));
      const url = t.picture(member);
      if (url) { const img = document.createElement("img"); img.alt = ""; img.src = url; row.append(img); }
      const label = document.createElement("span");
      label.textContent = member.name;
      row.append(label);
      row.addEventListener("mousedown", (event) => { event.preventDefault(); choose(member); });
      return row;
    }));
    // Under the line being typed: the mirror marks where the caret is.
    back.innerHTML = marked(area.value.slice(0, area.selectionStart), t.cast()).replace(/\n$/, "") + '<span class="cf-mention-caret">​</span>';
    const spot = back.querySelector(".cf-mention-caret");
    menu.style.left = Math.min(spot.offsetLeft, Math.max(0, area.clientWidth - 200)) + "px";
    menu.style.top = (spot.offsetTop - area.scrollTop + spot.offsetHeight + 4) + "px";
    back.innerHTML = marked(area.value, t.cast());
    menu.hidden = false;
  };
  area.addEventListener("input", () => { index = 0; paint(); show(); });
  // A picture pasted here becomes a reference of this shot and its @Name goes in at the caret (user 2026-11-30).
  // Text pastes are left to the textarea. t.paste(file, rename) adds the reference and returns it.
  if (t.paste) area.addEventListener("paste", (event) => {
    const files = [...(event.clipboardData?.files || [])].filter((f) => /^image\//.test(f.type));
    if (!files.length) return;
    event.preventDefault();
    pasted(area, files, t);
  });
  area.addEventListener("click", show);
  area.addEventListener("blur", () => setTimeout(close, 120));
  area.addEventListener("keydown", (event) => {
    if (menu.hidden || !open) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      index = (index + (event.key === "ArrowDown" ? 1 : rows.length - 1)) % rows.length;
      show();
    } else if (event.key === "Enter" || event.key === "Tab") {
      event.preventDefault();
      choose(rows[index]);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  });
  paint();
}

// Each pasted picture in turn: added as a reference, its @Name put where the caret was. The panel is drawn again to
// show the new card, so the text box is found again and keeps its caret.
async function pasted(area, files, t) {
  let caret = area.selectionStart, end = area.selectionEnd;
  const box = () => (area.isConnected ? area : document.querySelector(".cf-mention-area")) || area;
  for (const file of files) {
    let member;
    try {
      member = await t.paste(file, (old, now) => {
        const live = box();
        const at = live.selectionStart;
        live.value = live.value.split("@" + old).join("@" + now);
        live.setSelectionRange(at + now.length - old.length, at + now.length - old.length);
        live.dispatchEvent(new Event("input", { bubbles: true }));
      });
    } catch (error) {
      t.toast?.(error.message, true);
      continue;
    }
    const live = box();
    const before = live.value.slice(0, caret);
    const after = live.value.slice(end);
    const word = (before && !/\s$/.test(before) ? " " : "") + "@" + member.name + (/^\s/.test(after) ? "" : " ");
    live.value = before + word + after;
    caret = end = caret + word.length;
    live.dispatchEvent(new Event("input", { bubbles: true }));   // the field saves What happens
    t.chosen(member);
    t.redraw?.();
    const again = box();
    again.focus();
    again.setSelectionRange(caret, caret);
  }
}

// The reference cards of the shot panel, marked in or out without drawing the panel again (the text keeps its focus).
export function markPick(panel, member, on) {
  for (const pick of (panel || document).querySelectorAll(".picks .pick")) {
    if (pick.textContent.trim() !== member.name) continue;
    pick.classList.toggle("on", on);
    pick.setAttribute("aria-pressed", String(on));
  }
}

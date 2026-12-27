// Every place in the patched editor.js and our editor/*.js that, after an await, reads the open folder or writes into
// the open project must first ask whether it is still the same project. A new place without that check fails here.
// adopt() asks by itself (cf-owner.js), which is checked first. The scripts apply_base.py puts into the editor's page
// (scripts/h3-editor-*.js, which name the open project with folder()) are read too. A timer callback counts as after a
// wait, and a function that itself reads or writes whatever is open counts like that read or write. node test_cf_owner_audit.mjs <patched editor.js>
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const ts = createRequire(here + "audit.js")("typescript");

// What counts as asking: a comparison with the open folder, or a call that itself refuses after a switch.
const FOLDER = /(^|\.)(state|s)\??\.folder$|^folder\(\)$/;
const TIMER = /(^|\.)(setTimeout|setInterval|requestAnimationFrame|queueMicrotask)$/;
const REFUSES = /(^|\.)(uploadPicture|upload)$/;       // uploadPicture() throws after a switch
const ASKS = /(^|\.)(switched|stillHere|elsewhere)$/;
// What needs it: the folder itself, and the calls that write into the open project or its queue.
// A file picker and a question dialog are modal: nobody can switch projects while one is open.
const MODAL = /(^|\.)(pickFile|pickFile2|pickMany|ask)$/;
const WRITES = /(^|\.)(save|checkpoint|setVoice|setClipFrame|jobs\.set|drop|finishWithExport|put|addReference)$/;

/** Places that need no check, each with its reason: "file: function: use". */
const ALLOWED = {
  "editor.js: flush: state.folder in const folder = state.folder;":
    "read together with state.project after the save before it: folder and project are the same pair",
  'editor.js: spread.addEventListener("click"): state.folder in adopt(await api("/project/" + state.folder));':
    "the catalog changed every project: whichever is open now is read again",
  "editor.js: cfStay: state.folder in if (state.folder && state.edits !== state.savedEdits) await flush();  // typed while it saved":
    "this is the project change itself: it asks about the project still open",
  "editor.js: cfStay: state.folder in if (!state.folder || state.edits === state.savedEdits) return false;":
    "this is the project change itself: it asks about the project still open",
  'editor.js: $("projectRename").addEventListener("click"): state.folder in await refreshProjects(state.folder);':
    "redraws the project picker, which marks whichever project is open",
  'editor.js: $("inspector").addEventListener("drop"): save() in save();':
    "a timer of no time, so the browser can type the name first: nothing can be clicked in between",
  "editor.js: refreshCutScores: state.folder in const folder = state.folder;":
    "the timer asks about the project open when it fires, and checks that one after the answer",
  "editor.js: refreshFineScores: state.folder in const folder = state.folder;":
    "the timer asks about the project open when it fires, and checks that one after the answer",
  'cf-packs.js: autoPack: state.folder in const name = String(t.state.project.name || t.state.folder || "Project").replace(/^cf-[0-9a-f-]{8,}$/, "Project " + String(t.state.folder).slice(3, 9));':
    "the timer takes project, name and references together, from the project open when it fires",
  'cf-reframe.js: screen.addEventListener("wheel"): save() in bindViewer.saving = setTimeout(() => { t().save(); t().renderAll(); wakeShow(); }, 400);':
    "0.4 s after the last turn of the wheel: too short to open another project, and saving an unchanged one changes nothing",
};

function audit(file, text) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const found = [];
  // Functions that read or write whatever is open at the moment they are called, and never ask: calling one is that use.
  const helpers = new Set();
  const named = (node) => {
    for (let at = node; at; at = at.parent) {
      if (ts.isFunctionDeclaration(at) && at.name) return at.name.text;
      if (ts.isVariableDeclaration(at) && at.initializer && ts.isFunctionLike(at.initializer)) return at.name.getText();
      if (ts.isCallExpression(at) && /addEventListener$|\.on\w+$/.test(at.expression.getText())) return at.expression.getText() + "(" + at.arguments[0]?.getText() + ")";
      if (ts.isBinaryExpression(at) && /\.on\w+$/.test(at.left.getText())) return at.left.getText();
    }
    return "(top)";
  };
  const nameOf = (fn) => fn.name?.getText() || (ts.isVariableDeclaration(fn.parent) ? fn.parent.name.getText() : "");
  let collecting = true;
  const visit = (node) => {
    if (ts.isFunctionLike(node) && node.body) check(node);
    ts.forEachChild(node, visit);
  };
  const check = (fn) => {
    const awaits = [], asks = [], uses = [];
    const call = fn.parent;
    // A .then / .catch / timer callback runs after a wait even though it holds no await of its own.
    const callee = call && ts.isCallExpression(call) ? call.expression.getText() : "";
    if (/\.(then|catch|finally)$/.test(callee) || TIMER.test(callee)) awaits.push({ pos: fn.pos, end: fn.pos, refuses: false });
    const walk = (node) => {
      if (ts.isFunctionLike(node)) return;
      if (ts.isAwaitExpression(node)) {
        const inner = node.expression;
        const name = ts.isCallExpression(inner) ? inner.expression.getText() : "";
        // throw await ... never goes on to the lines below it.
        if (!MODAL.test(name) && !ts.isThrowStatement(node.parent)) awaits.push({ pos: node.getStart(), end: node.end, call: inner, refuses: REFUSES.test(name) });
      }
      if (ts.isBinaryExpression(node) && /^[!=]==?$/.test(node.operatorToken.getText())
        && [node.left, node.right].some((side) => FOLDER.test(side.getText()))) asks.push(node.getStart());
      if (ts.isCallExpression(node)) {
        const name = node.expression.getText();
        if (ASKS.test(name)) asks.push(node.getStart());
        if (WRITES.test(name)) uses.push({ node, name: name.split(".").slice(name.endsWith("jobs.set") ? -2 : -1).join(".") + "()" });
        else if (helpers.has(name)) uses.push({ node, name: name + "()" });
        if (name === "folder" && !(node.parent && ts.isBinaryExpression(node.parent))) uses.push({ node, name: "folder()" });
      }
      // const { folder } = state  takes the open folder as well.
      if (ts.isVariableDeclaration(node) && ts.isObjectBindingPattern(node.name) && /(^|\.)(state|s)$/.test(node.initializer?.getText() || "")
        && node.name.elements.some((one) => (one.propertyName || one.name).getText() === "folder")) uses.push({ node, name: "state.folder" });
      const compared = node.parent && ts.isBinaryExpression(node.parent) && /^([!=]==?|=)$/.test(node.parent.operatorToken.getText());
      if (ts.isPropertyAccessExpression(node) && FOLDER.test(node.getText()) && !compared) uses.push({ node, name: "state.folder" });
      ts.forEachChild(node, walk);
    };
    walk(fn.body);
    if (collecting) {
      // Only what happens before the function's first wait sees the project of the caller's moment.
      const first = awaits[0]?.pos ?? Infinity;
      if (!asks.length && nameOf(fn) && uses.some((use) => use.node.getStart() < first && /^(save|checkpoint|folder)\(\)$/.test(use.name))) helpers.add(nameOf(fn));
      return;
    }
    for (const { node, name } of uses) {
      // The await of the writing call itself (await setVoice(...)) is not a wait before it.
      const before = awaits.filter((a) => a.call !== node && a.end <= node.end && a.pos < node.end).sort((a, b) => b.end - a.end)[0];
      if (!before || before.refuses) continue;
      if (asks.some((at) => at >= before.end && at < node.getStart())) continue;
      // The line is part of the name, so an exception covers that one use and not the next one in the same function.
      const line = text.split("\n")[source.getLineAndCharacterOfPosition(node.getStart()).line].trim();
      found.push(file + ": " + named(fn) + ": " + name + " in " + line);
    }
  };
  visit(source);
  collecting = false;
  visit(source);
  return found;
}

const editorFile = process.argv[2];
const editor = readFileSync(editorFile, "utf8");
assert.match(editor, /function adopt\(project, \{ external = false \} = \{\}\) \{\n  if \(cfOwner\.elsewhere\(project, state\.folder\)\) return;/, "adopt() asks first");
const found = audit("editor.js", editor);
for (const name of readdirSync(here + "editor").filter((n) => /^cf-.*\.js$/.test(n)).sort()) found.push(...audit(name, readFileSync(here + "editor/" + name, "utf8")));
const scripts = readdirSync(here + "..").filter((n) => /^h3-editor-.*\.js$/.test(n)).sort();
assert.ok(scripts.includes("h3-editor-grade.js") && scripts.includes("h3-editor-embed.js"), "the page scripts are read");
for (const name of scripts) found.push(...audit(name, readFileSync(here + "../" + name, "utf8")));

// The audit finds what it is for.
const wait = "async function a(t) { const x = await t.api(); t.save(); go(state.folder); }";
assert.deepEqual(audit("t.js", wait), ["t.js: a: save() in " + wait, "t.js: a: state.folder in " + wait]);
assert.deepEqual(audit("t.js", "async function a(t) { set(await t.grab(t.state.folder)); setClipFrame(c, await t.grab()); }"), ["t.js: a: setClipFrame() in async function a(t) { set(await t.grab(t.state.folder)); setClipFrame(c, await t.grab()); }"]);
assert.deepEqual(audit("t.js", "async function a(t, folder) { await t.api(); if (folder !== t.state.folder) return; t.save(); await t.upload(1); t.save(); }"), []);
// Through a helper, a destructured folder and a timer.
const helper = "const api = async (p) => { if (!folder()) return; await fetch(folder() + p); };";
assert.deepEqual(audit("t.js", helper + "\nasync function a() { await api(1); await api(2); }").filter((place) => place.includes(": a: ")),
  ["t.js: a: api() in async function a() { await api(1); await api(2); }"]);
assert.equal(audit("t.js", "function keep(t) { t.save(); }\nasync function a(t) { await t.wait(); keep(t); }").length, 1);
assert.equal(audit("t.js", "async function a(t) { await t.wait(); const { folder } = t.state; go(folder); }").length, 1);
assert.equal(audit("t.js", "function a(t) { setTimeout(() => { t.save(); }, 0); }").length, 1);
assert.deepEqual(audit("t.js", "async function a(at) { await go(at); if (folder() !== at) return; t.save(); }"), []);

const unchecked = [...new Set(found)].filter((place) => !ALLOWED[place]);
assert.deepEqual(unchecked, [], "after an await these use the open project without asking whether it is still the same one");
assert.deepEqual(Object.keys(ALLOWED).filter((place) => !found.includes(place)), [], "exceptions that no longer exist");
console.log("ok");

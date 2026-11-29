// CreativeField: every keyframe is looked at before HyperFlow moves it (user 2026-11-27: "Bildprüfung bauen"). The Theo
// and Maya stills were checked by eye; here the editor's writer model, which can see, compares the still with its shot
// and names what is clearly wrong. A still with a problem is drawn once more with the problems to avoid; the second one
// is kept either way, with what is still wrong said in the toast. When the model cannot see, nothing is checked.

// Fixed yes/no questions: asked openly, the 9B model found fault with every still, the good ones too (mostly Kip's size),
// so every shot would have been drawn twice; asked these, it answers what it can see (trial 2026-11-27).
export const QUESTIONS = [
  ["pose", "Is a person lying, kneeling, crouching or sitting although the shot does not say so?", "A person lies, kneels, crouches or sits though the shot does not say so"],
  ["extra", "Is there a person, character or robot in the picture that the shot does not name?", "Someone or something the shot does not name is in the picture"],
  ["missing", "Is a person or character the shot names missing from the picture?", "Someone the shot names is missing"],
  ["words", "Does the shot quote words on a sign, and are they misspelt in the picture?", "The words on the sign are misspelt"],
  // User 2026-11-27: the robot always stares at the viewer; the puddle still came out rotated.
  ["gaze", "Does a person, character or robot look straight into the camera?", "Someone looks straight into the camera"],
  ["tilt", "Is the whole picture rotated, tilted sideways or upside down, so that walls and floor are not upright?", "The whole picture is rotated or upside down"],
  // User 2026-11-27: a train door stood alone on the platform while the camera was meant to be inside that train.
  ["space", "Is there something that makes no physical sense where it stands, such as a door, window or frame standing alone, or the vehicle the camera is inside also standing outside?", "Something stands where it makes no physical sense"],
];
export const CHECK_DIRECTIONS = "You check one film still against the shot it was drawn for. Look at the picture carefully and answer these questions"
  + " with true or false: " + QUESTIONS.map(([key, question]) => key + ": " + question).join(" ")
  + " Answer with JSON only, no other words, for example {\"pose\": false, \"extra\": false, \"missing\": false, \"words\": false, \"gaze\": false, \"tilt\": false, \"space\": false}.";

// What the checker is told about the shot.
export function checkRequest({ action, camera, cast = [], sizes = {} }) {
  const named = cast.map((m) => "- " + m.name + " (" + m.kind + ")" + (sizes[m.name] ? ", exactly " + sizes[m.name].replace(/^exactly /, "") : ""));
  return [
    "The shot: " + String(action || "").replace(/@/g, "").replace(/\s+/g, " ").trim(),
    "Camera: " + String(camera || "not stated"),
    ...(named.length ? ["Who and what it names:", ...named] : ["It names no people or characters."]),
    "", "Pictures with this message", "", "Picture 1 is the still to check.",
  ].join("\n");
}

// The verdict from the model's answers; an answer that cannot be read counts as not checked.
export function parseCheck(text) {
  const found = String(text || "").match(/\{[\s\S]*\}/);
  try {
    const answers = JSON.parse(found ? found[0] : "");
    const problems = QUESTIONS.filter(([key]) => answers[key] === true || answers[key] === "true").map(([, , problem]) => problem);
    return { checked: true, ok: !problems.length, problems };
  } catch (_) {
    return { checked: false, ok: true, problems: [] };
  }
}

// The sheet again, with what to avoid this time, before its references.
export function withAvoid(sheet, problems) {
  const avoid = "AVOID: " + problems.map((p) => p.replace(/\.$/, "")).join("; ") + ".";
  return /\nREFERENCES:/.test(sheet) ? sheet.replace(/\nREFERENCES:/, "\n" + avoid + "\nREFERENCES:") : sheet + "\n" + avoid;
}

// A still made small for the model, as the writer's own pictures are (768 px, JPEG).
export async function small(url) {
  const blob = await (await fetch(url)).blob();
  const bitmap = await createImageBitmap(blob);
  const scale = Math.min(1, 768 / Math.max(bitmap.width, bitmap.height));
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
  canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const out = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.85 });
  const dataUrl = await new Promise((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done(reader.result);
    reader.onerror = () => fail(new Error("Could not read the still."));
    reader.readAsDataURL(out);
  });
  return { blob: out, url: dataUrl };
}

// Two answers agree before a still counts as wrong: one answer alone flagged half of the good stills in the trial, two
// that agree flagged none and still caught the lying person and the robot on the empty platform (2026-11-27).
export function agree(first, second) {
  if (!first.checked || !second.checked) return { checked: false, ok: true, problems: [] };
  const problems = first.problems.filter((problem) => second.problems.includes(problem));
  return { checked: true, ok: !problems.length, problems };
}

// Looks at the still at url twice. ask(system, user, pictures) is the editor's writer; blind() says whether it had to
// answer without the picture.
export async function checkStill(ask, blind, url, shot) {
  try {
    const picture = await small(url);
    const once = async () => {
      const text = await ask(CHECK_DIRECTIONS, checkRequest(shot), [picture]);
      return blind() ? { checked: false, ok: true, problems: [] } : parseCheck(text);
    };
    return agree(await once(), await once());
  } catch (_) {
    return { checked: false, ok: true, problems: [] };
  }
}

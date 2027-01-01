/* What an example film can leave behind, taken away again: files in downloadsDir() and half-opened folders in the
   Film Studio. Runs at app start (main.ts); the downloads also after a demo's job ends. Says what it removed. */
import {readdir, rm, stat} from "node:fs/promises";
import path from "node:path";
import type {Pool} from "pg";
import {removeFolder, openState, TIMING, type Timing} from "./film-demo-editor";
import {FILM_DEMO, loadFilmDemos, zipName, type FilmDemo} from "./film-demo-entries";
import {waitingInstalls} from "./install-queue";
import {installJob} from "./model-install";
import {downloadsDir} from "./paths";
import {listPending} from "./pending-install";

/** How long the zip of a failed or stopped download is kept for Try again. */
export const KEEP_ZIP_MS = 7 * 24 * 60 * 60_000;

/** A demo that is downloading, waiting or still to be continued. */
function busy(demoId: string) {
  const capabilityId = FILM_DEMO + demoId, job = installJob();
  return listPending().some(found => found.capabilityId === capabilityId)
    || waitingInstalls().some(found => found.capabilityId === capabilityId)
    || [job, ...(job?.earlier ?? [])].some(found => found?.capabilityId === capabilityId && found.state === "installing");
}

/** Removes downloads nothing needs any more. Only files directly in downloadsDir() that are named like a demo's. */
export async function sweepDownloads(pool: Pool, demos: FilmDemo[] = loadFilmDemos(), log = console.log) {
  const folder = downloadsDir();
  const files = (await readdir(folder, {withFileTypes: true}).catch(() => [])).filter(entry => entry.isFile() && /^[0-9a-f]{12}-.+\.zip(\.|$)/.test(entry.name));
  if (!files.length) return;
  const opened = new Set((await pool.query("SELECT demo_id FROM film_demos")).rows.map(row => String(row.demo_id)));
  for (const {name} of files) {
    const owner = demos.find(demo => name === zipName(demo) || name.startsWith(`${zipName(demo)}.`));
    const full = path.join(folder, name);
    if (owner && busy(owner.id)) continue;
    if (owner && !opened.has(owner.id) && Date.now() - ((await stat(full).catch(() => undefined))?.mtimeMs ?? 0) < KEEP_ZIP_MS) continue;
    const why = !owner ? "no offered example has this file" : opened.has(owner.id) ? "its project is there" : "unused for 7 days";
    await rm(full, {force: true}).then(() => log(`== example films: removed ${name} from the downloads folder (${why})`),
      error => log(`== example films: ${name} could not be removed: ${(error as Error).message}`));
  }
}

/** Folders of imports that never became a project (a crash, a removal that failed). A download that still continues
    keeps its folder: the resume finishes or removes it. */
export async function sweepImports(pool: Pool, timing: Timing = TIMING, log = console.log) {
  const rows = (await pool.query("SELECT workspace_id,demo_id,project_id,origin FROM film_demo_imports")).rows as {workspace_id: string; demo_id: string; project_id: string; origin: string}[];
  for (const row of rows) {
    const wanted = () => !busy(row.demo_id), folder = `cf-${row.project_id}`;
    if (!wanted() || await openState(row.origin, folder) === "silent") continue;
    try { await removeFolder(row.origin, folder, timing, wanted); }
    catch (error) { log(`== example films: ${folder}: ${(error as Error).message}`); continue; }
    if (wanted()) await pool.query("DELETE FROM film_demo_imports WHERE workspace_id=$1 AND demo_id=$2", [row.workspace_id, row.demo_id]);
  }
}

export async function recoverFilmDemos(pool: Pool, log = console.log) {
  await sweepDownloads(pool, loadFilmDemos(), log);
  await sweepImports(pool, TIMING, log);
}

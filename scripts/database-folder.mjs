/* What may be done with <home>/postgres. A person's projects live in it, so nothing is made or moved on a guess: a
   folder that cannot be read, or holds files without being a database, stops the start and stays as it is. A folder
   is never deleted before it is proven to hold no database of a person.

   Folder                          "unfinished" marker   answer
   missing or empty                either                "make"
   database (PG_VERSION)           no                    "use"
   database with a person's data   yes (old or restored) "use" (the marker is wrong)
   anything without such data      yes                   "set-aside" (renamed, then made anew)
   unreadable, or anything else    either                stop, nothing changes */
import { existsSync, lstatSync, readdirSync, statSync } from "node:fs";
import { rename } from "node:fs/promises";
import path from "node:path";
import { UNFINISHED_DATABASE } from "./local-setup-lib.mjs";
import {removeTree} from "./remove-folder.mjs";

/** PostgreSQL numbers the databases it brings itself below this; one made by CreativeField gets this number or more. */
const FIRST_OWN_DATABASE = 16384;
const ASIDE = "postgres-unfinished-";

/** The names in a folder; undefined when it is not there. Any other failure is thrown: unreadable is not missing, and
 *  neither is a link to a drive that is not connected. */
function names(folder) {
  try { return readdirSync(folder); }
  catch (error) { if (error.code === "ENOENT" && !lstatSync(folder, { throwIfNoEntry: false })) return undefined; throw error; }
}

const unreadable = (directory) => new Error(`CreativeField cannot read its database in ${directory}. Nothing was changed. Check that this account may open that folder, or restore it from a backup, then start again.`);

export function databaseFolder(home) {
  const directory = path.join(home, "postgres");
  const stop = () => unreadable(directory);
  let found, cluster, databases;
  try {
    found = names(directory);
    if (!found?.length) return "make";
    cluster = found.includes("PG_VERSION") && statSync(path.join(directory, "PG_VERSION")).isFile();
    if (!existsSync(path.join(home, UNFINISHED_DATABASE))) { if (cluster) return "use"; throw stop(); }
    databases = names(path.join(directory, "base")) ?? [];
  } catch { throw stop(); }
  if (!databases.some((name) => Number(name) >= FIRST_OWN_DATABASE)) return "set-aside";
  if (cluster) return "use";
  throw stop();
}

/** Whether an update takes the database of <home> along. False when there is none, or provably none of a person (its
 *  databases can be listed and are PostgreSQL's own only, mark or not: a setup cut off by an older version left no
 *  mark and never starts). One that cannot be judged stops the update, so nobody finds an empty studio. */
export function carriesDatabase(home) {
  let databases;
  try { databases = names(path.join(home, "postgres", "base")); } catch { /* judged below */ }
  if (databases && !databases.some((name) => Number(name) >= FIRST_OWN_DATABASE)) return false;
  // Without a list of its databases a "use" cannot be judged: it may be a setup that was cut off.
  if (!databases && databaseFolder(home) === "use") throw unreadable(path.join(home, "postgres"));
  return databaseFolder(home) === "use";
}

/** Renames a half-made folder out of the way. A killed initdb can hold its files for a moment. */
export async function setAside(home, { tries = 60 } = {}) {
  const from = path.join(home, "postgres"), to = path.join(home, `${ASIDE}${Date.now()}`);
  for (let attempt = 1; ; attempt++) {
    try { await rename(from, to); return to; }
    catch (error) {
      if (attempt >= tries) throw new Error(`CreativeField cannot move the half-made database in ${from} out of the way (${error.code}). Restart the computer, then start again.`);
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
}

/** After a setup that worked: removes the set-aside folders that certainly hold only PostgreSQL's own databases. */
export async function removeEmptyLeftovers(home) {
  for (const name of readdirSync(home).filter((entry) => entry.startsWith(ASIDE))) {
    try {
      const databases = readdirSync(path.join(home, name, "base"));
      if (databases.length && databases.every((entry) => Number(entry) < FIRST_OWN_DATABASE)) await removeTree(path.join(home, name));
    } catch { /* not proven: it stays */ }
  }
}

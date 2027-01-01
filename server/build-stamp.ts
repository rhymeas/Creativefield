/* The version and commit of the pages this server serves, as their build wrote them (scripts/build-stamp-plugin.ts). */
import {readFile} from "node:fs/promises";
import path from "node:path";

/** Without a build (a test, the dev server) the package's version and no commit. */
export async function servedBuild(uiRoot = path.resolve("dist")): Promise<{version: string; commit: string}> {
  const read = async (file: string) => JSON.parse(await readFile(file, "utf8")) as {version?: string; commit?: string};
  const stamp = await read(path.join(uiRoot, "build.json")).catch(() => read(path.resolve("package.json")).then(({version}) => ({version, commit: ""}))).catch(() => ({version: "", commit: ""}));
  return {version: String(stamp.version ?? ""), commit: String(stamp.commit ?? "")};
}

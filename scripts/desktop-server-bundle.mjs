// The desktop app's server as one file (server-bundle/main.mjs), so a start reads one file instead of transpiling about
// 1,100 of them with tsx. desktop-build.mjs calls both functions; a source checkout keeps running server/main.ts with
// tsx, and so does the installed app when the bundle is missing or does not load (scripts/start-local.mjs).
// Bundling the server with its packages (only programs with files of their own stay outside) follows T3 Code
// (https://github.com/pingdotgg/t3code, MIT, apps/server/vite.config.ts).
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { build } from "esbuild";
import { createPersistentPostgres } from "./postgres-lifecycle.mjs";
import { generateMasterKey, generateSecret, buildDatabaseUrl, PG_DATABASE, SERVER_BUNDLE } from "./local-setup-lib.mjs";
import { removeTree } from "./remove-folder.mjs";

export { SERVER_BUNDLE };
/** Programs with files of their own beside their code: Node loads them from node_modules. */
export const BUNDLE_EXTERNAL = ["sharp", "embedded-postgres", "@embedded-postgres/*"];

/** Server modules find their files relative to their own address (migrations, engine manifest, templates, ...). In one
 *  file they would all share the bundle's, so each keeps the address it has in the app's folder. */
export const originalAddresses = (root) => ({
  name: "original-addresses",
  setup(builder) {
    builder.onLoad({ filter: /\.[cm]?[jt]sx?$/ }, ({ path: file }) => {
      let source = readFileSync(file, "utf8");
      const commonJs = /\b__(dirname|filename)\b/.test(source) && !/^\s*(import|export)\s/m.test(source);
      if (!commonJs && !source.includes("import.meta.url")) return undefined;
      const relative = path.relative(path.join(root, path.dirname(SERVER_BUNDLE)), file);
      // Not `import.meta` here: it would make esbuild read a CommonJS package as a module and lose its exports.
      const address = `new URL(${JSON.stringify(relative.split(path.sep).map(encodeURIComponent).join("/"))},__cfBundleUrl)`;
      source = source.replaceAll("import.meta.url", `${address}.href`);
      // CommonJS packages: the same for their folder and file name.
      if (commonJs) source = `var __filename=require("node:url").fileURLToPath(${address}),__dirname=require("node:path").dirname(__filename);\n${source}`;
      return { contents: source, loader: /tsx$/.test(file) ? "tsx" : /[cm]?ts$/.test(file) ? "ts" : /jsx$/.test(file) ? "jsx" : "js" };
    });
  },
});

/** `require` for the CommonJS packages, and the bundle's own address for the files above. */
export const BUNDLE_BANNER = 'import{createRequire as __cfRequire}from"node:module";var require=__cfRequire(import.meta.url),__cfBundleUrl=import.meta.url;';

/** Writes the bundle of `root`'s server to `outFile`; it runs from <app>/server-bundle/main.mjs. */
export async function bundleServer(root, outFile) {
  await build({
    absWorkingDir: root,
    entryPoints: ["server/main.ts"],
    outfile: outFile,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    keepNames: true,
    external: BUNDLE_EXTERNAL,
    // A linked node_modules folder keeps its place in the app; its real folder elsewhere would end up in the bundle.
    preserveSymlinks: true,
    plugins: [originalAddresses(root)],
    banner: { js: BUNDLE_BANNER },
    logLevel: "warning",
  });
}

const freePort = () => new Promise((resolve, reject) => {
  const probe = net.createServer();
  probe.once("error", reject);
  probe.listen(0, "127.0.0.1", () => { const { port } = probe.address(); probe.close(() => resolve(port)); });
});

/** Starts the packed bundled server on a new, empty database with the packed program and asks for its health and its
 *  start page. A package whose bundle does not start must not be released; the caller stops the build when this
 *  throws. Ports, folders and workers are its own: it never meets a running CreativeField or ComfyUI. */
export async function provePackedServer(app, program, { limitMs = 180_000 } = {}) {
  const folder = mkdtempSync(path.join(tmpdir(), "cf-packed-server-"));
  let database, server, output = "";
  try {
    const dbPort = await freePort(), port = await freePort(), editorPort = await freePort(), password = generateSecret(12);
    database = await createPersistentPostgres({ databaseDir: path.join(folder, "db"), user: "postgres", password, port: dbPort, persistent: true, initdbFlags: ["--encoding=UTF8", "--locale=C"] });
    await database.initialise();
    await database.start();
    await database.createDatabase(PG_DATABASE);
    server = spawn(program, [SERVER_BUNDLE], {
      cwd: app, stdio: ["ignore", "pipe", "pipe"], windowsHide: true,
      env: {
        ...process.env, ELECTRON_RUN_AS_NODE: "1", DATABASE_URL: buildDatabaseUrl(password, dbPort), MASTER_KEY: generateMasterKey(),
        PORT: String(port), NODE_EDITOR_PORT: String(editorPort), PUBLIC_ORIGIN: `http://127.0.0.1:${port}`, SERVE_UI: "1", UI_ROOT: "dist",
        LOCAL_SINGLE_USER: "1", COMFYFIELD_HOME: path.join(folder, "home"), STORAGE_ROOT: path.join(folder, "storage"),
        COMFYFIELD_ENGINE_ROOT: path.join(folder, "engine"), COMFYFIELD_DEFAULT_MODEL_ROOT: path.join(folder, "models"),
        COMFYFIELD_COMFY_ORIGIN: "http://127.0.0.1:1", COMFYFIELD_HYPERFLOW_ORIGIN: "", ProgramData: path.join(folder, "program-data"),
      },
    });
    server.stdout.on("data", (chunk) => { output += chunk; });
    server.stderr.on("data", (chunk) => { output += chunk; });
    const get = (where) => fetch(`http://127.0.0.1:${port}${where}`, { signal: AbortSignal.timeout(10_000) });
    for (const since = Date.now(); ; await new Promise((resolve) => setTimeout(resolve, 250))) {
      if (server.exitCode !== null) throw new Error(`The packed server bundle stopped (${server.exitCode}).\n${output.slice(-4000)}`);
      if (await get("/api/v1/health").then((answer) => answer.ok, () => false)) break;
      if (Date.now() - since > limitMs) throw new Error(`The packed server bundle did not answer.\n${output.slice(-4000)}`);
    }
    const page = await get("/");
    if (!page.ok) throw new Error(`The packed server bundle serves no start page (${page.status}).\n${output.slice(-4000)}`);
  } finally {
    if (server && server.exitCode === null) {
      const closed = new Promise((resolve) => server.once("exit", resolve));
      server.kill();
      await closed;
    }
    await database?.stop();
    await removeTree(folder, { maxRetries: 5 });
  }
}

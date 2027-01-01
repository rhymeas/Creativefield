import * as nodeModule from "node:module";
import { dropForeignComfyStarts, loadConfig } from "./config";
import { database, databaseReady, migrate } from "./db";
import { buildServer } from "./app";
import { buildNodeEditorServer } from "./node-editor-server";
import { shutdownLocalWorkers } from "./app-shutdown";
import { resumeDownloads } from "./install-resume";
import { recoverFilmDemos } from "./film-demo-sweep";
import { emitEngineUpdate } from "./engine/routes";
import { startAdaptiveLoop } from "./tick-gate";
import { startMediaTools } from "./media-tools";
import { reportStartFailure } from "./start-failure";

const started = reportStartFailure();
startMediaTools();
dropForeignComfyStarts();
const config = loadConfig();
const pool = database(config.databaseUrl);
if (process.env.CREATIVEFIELD_WAIT_FOR_DATABASE) await databaseReady(pool);
await migrate(pool);
let stopHandler: (options?: { quit?: boolean }) => Promise<void> = async () => {};
const { app, catalogue, execution, directExecution, storyboards, videoExtensions, posePreviews, audioProcessing, marketing, workerMonitor } =
  await buildServer(config, pool, { onQuit: () => stopHandler({ quit: true }) });
const nodeEditor = await buildNodeEditorServer(config, pool);
try { await nodeEditor.listen({ host: config.guestPerBrowser ? "127.0.0.1" : config.host, port: config.nodeEditorPort! }); }
catch (error) { await app.close(); await nodeEditor.close(); await pool.end(); throw error; }
try { await app.listen({ host: config.host, port: config.port }); }
catch (error) { await Promise.all([app.close(), nodeEditor.close()]); await pool.end(); throw error; }
started();
console.log(`ComfyField team API listening on ${config.host}:${config.port}`);
console.log(`ComfyUI editor isolated at ${config.nodeEditorOrigin}`);
/* The desktop app keeps the compiled code (scripts/compile-cache.mjs). Node writes it at a normal exit only, and a
   close ends this process from outside: written now. */
(nodeModule as { flushCompileCache?: () => void }).flushCompileCache?.();
void marketing.recover().catch(() => {});
/* A tool download the app was closed during continues by itself (server/install-resume.ts), then the rest of the
   chosen starter packs (server/engine/first-setup.ts); when nothing was left running, ready tools then get the optional speed-up files they still lack (server/optional-topup.ts). */
if (config.localSingleUser) void resumeDownloads({ pool, catalogue, log: line => console.log(line), onUpdate: emitEngineUpdate })
  .catch(error => console.log(`== download resume failed: ${(error as Error).message}`));
/* Leftovers of an example film: downloads nothing needs, folders of an import that never finished. */
if (config.localSingleUser) void recoverFilmDemos(pool).catch(error => console.log(`== example films were not tidied: ${(error as Error).message}`));
const tickMs = Math.max(100, Number(process.env.COMFYFIELD_EXECUTION_TICK_MS ?? 2000) || 2000);
const timer = startAdaptiveLoop(() => execution.tick(), { activeMs: tickMs });
execution.ticks.live = true; // a newly saved run now gets its pass at once (tick-gate.ts startSoon)
const providerTimer = startAdaptiveLoop(() => directExecution.tick(), { activeMs: 2000 });
const storyboardTimer = startAdaptiveLoop(() => storyboards.tick(), { activeMs: 2000 });
const videoExtensionTimer = startAdaptiveLoop(() => videoExtensions.tick(), { activeMs: 2000 });
const posePreviewTimer = startAdaptiveLoop(() => posePreviews.tick(), { activeMs: 2000 });
const audioTimer = startAdaptiveLoop(() => audioProcessing.tick(), { activeMs: 2000 });
const healthTimer = setInterval(() => void workerMonitor.tick().catch(() => {}), 30000);
const startupTimer=setInterval(()=>{
  if(workerMonitor.starting)void workerMonitor.tick().catch(()=>{});
},5000);
void (config.localSingleUser?workerMonitor.startup():workerMonitor.tick()).catch(()=>console.warn("[workers] Initial check failed. The worker monitor will retry."));
let stopping = false;
async function stop({ quit = false }: { quit?: boolean } = {}) {
  if (stopping) return;
  stopping = true;
  timer.stop(); providerTimer.stop(); clearInterval(healthTimer); clearInterval(startupTimer);
  storyboardTimer.stop(); videoExtensionTimer.stop(); posePreviewTimer.stop(); audioTimer.stop();
  await Promise.all([execution.close(), directExecution.close(), storyboards.close(), videoExtensions.close(), posePreviews.close(), audioProcessing.close(), workerMonitor.close()]);
  if (quit) await shutdownLocalWorkers({ pool, env: process.env }).catch(() => undefined);
  const closeServers = Promise.all([app.close(), nodeEditor.close()]);
  if (quit) await Promise.race([closeServers, new Promise(resolve => setTimeout(resolve, 2000))]);
  else await closeServers;
  await pool.end();
  if (quit) process.exit(0);
}
stopHandler = stop;
process.on("SIGINT", () => void stop());
process.on("SIGTERM", () => void stop());

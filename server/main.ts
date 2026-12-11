import { loadConfig } from "./config";
import { database, migrate } from "./db";
import { buildServer } from "./app";
import { buildNodeEditorServer } from "./node-editor-server";
import { shutdownLocalWorkers } from "./app-shutdown";
import { resumePendingInstall } from "./install-resume";
import { topUpOptionalFiles } from "./optional-topup";

const config = loadConfig();
const pool = database(config.databaseUrl);
await migrate(pool);
let stopHandler: (options?: { quit?: boolean }) => Promise<void> = async () => {};
const { app, catalogue, execution, directExecution, storyboards, videoExtensions, posePreviews, audioProcessing, marketing, workerMonitor } =
  await buildServer(config, pool, { onQuit: () => stopHandler({ quit: true }) });
const nodeEditor = await buildNodeEditorServer(config, pool);
try { await nodeEditor.listen({ host: config.host, port: config.nodeEditorPort! }); }
catch (error) { await app.close(); await nodeEditor.close(); await pool.end(); throw error; }
try { await app.listen({ host: config.host, port: config.port }); }
catch (error) { await Promise.all([app.close(), nodeEditor.close()]); await pool.end(); throw error; }
console.log(`ComfyField team API listening on ${config.host}:${config.port}`);
console.log(`ComfyUI editor isolated at ${config.nodeEditorOrigin}`);
void marketing.recover().catch(() => {});
/* A tool download the app was closed during continues by itself (server/install-resume.ts); when nothing was left
   running, ready tools then get the optional speed-up files they still lack (server/optional-topup.ts). */
if (config.localSingleUser) void resumePendingInstall({ pool, catalogue, log: line => console.log(line) })
  .then(outcome => outcome === "resumed" || outcome === "waiting" ? 0 : topUpOptionalFiles({ pool, catalogue, log: line => console.log(line) }))
  .catch(error => console.log(`== download resume failed: ${(error as Error).message}`));
const tickMs = Math.max(100, Number(process.env.COMFYFIELD_EXECUTION_TICK_MS ?? 2000) || 2000);
const timer = setInterval(() => void execution.tick().catch(() => {}), tickMs);
execution.ticks.live = true; // a newly saved run now gets its pass at once (tick-gate.ts startSoon)
const providerTimer = setInterval(() => void directExecution.tick().catch(() => {}), 2000);
const storyboardTimer = setInterval(() => void storyboards.tick().catch(() => {}), 2000);
const videoExtensionTimer = setInterval(() => void videoExtensions.tick().catch(() => {}), 2000);
const posePreviewTimer = setInterval(() => void posePreviews.tick().catch(() => {}), 2000);
const audioTimer = setInterval(() => void audioProcessing.tick().catch(() => {}), 2000);
const healthTimer = setInterval(() => void workerMonitor.tick().catch(() => {}), 30000);
void workerMonitor.tick().catch(() => {});
let stopping = false;
async function stop({ quit = false }: { quit?: boolean } = {}) {
  if (stopping) return;
  stopping = true;
  clearInterval(timer); clearInterval(providerTimer); clearInterval(healthTimer);
  clearInterval(storyboardTimer); clearInterval(videoExtensionTimer); clearInterval(posePreviewTimer); clearInterval(audioTimer);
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

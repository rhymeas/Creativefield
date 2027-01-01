import type { FastifyRequest } from "fastify";
import {LaunchRefused} from "./engine/extra-models";
import {markByHand} from "./by-hand";
import { allowedWorkerOrigins, assertPublicHost, publicTryout } from "./public-host";
import Fastify from "fastify";
import cookie from "@fastify/cookie";
import multipart from "@fastify/multipart";
import type { Pool } from "pg";
import { z, ZodError } from "zod";
import type { ServerConfig } from "./config";
import { HttpError, member, principal, ensureLocalUser, createGuest } from "./auth";
import { sessionCookieName, sessionToken, useSessionCookieFor } from "./session-cookie";
import { localHostGuard } from "./local-host-guard";
import { accountRoutes } from "./account-routes";
import { accountMode } from "./native-accounts";
import { setHelpImprove, telemetryRoutes } from "./telemetry";
import { sharedGpuRoutes } from "./shared-gpu";
import { clientAddress } from "./client-address";
import { RateLimiter, guestRules, otherAuthRules } from "./rate-limit";
import {accountUsageRoutes} from "./account-usage";
import {profileRoutes} from "./account-profile";
import { CLOUD_KEY_HEADER, CLOUD_KEY_OWNER_HEADER, awaitsCloudKey, browserCloudKey, browserKeySeen, cloudKeyEnded, forgetCloudKeyOf, handBackCloudKey, openRouterKey, plausibleCloudKey, rememberBrowserCloudKey, signOutsOf } from "./cloud-keys";
import { generateOpaqueToken, hashToken, hashPassword, verifyPassword, verifyPasswordEvenly, newId, encryptProviderSecret } from "./crypto";
import { guardPool, queryWithRetry, transaction } from "./db";
import { DiskStore } from "./storage";
import { loadServerCatalogue, retireVideoPacksWithoutEngine } from "./catalogue";
import { assertIndependentProvider, assertWorkerUrl } from "../src/capabilities/policy";
import { capabilityReadiness } from "../src/capabilities/readiness";
import {probeWorker,WorkerMonitor} from "./workers";
import {storageVolume} from "./setup-storage";
import {loadComfyLibrary} from "./comfy-library";
import {microphoneRoutes} from "./microphone-routes";
import {editorDocumentRoutes} from "./editor-documents";
import { resourceRoutes } from "./resources";
import { startUsageSampler, usageRoutes } from "./usage";
import { readWindows, restartRoutes, startRestartWatch } from "./windows-leak";
import { relieveLocalWorkers } from "./memory-relief";
import {maskedMediaRoutes} from "./masked-routes";
import {maskCorrectionRoutes} from "./mask-correction";
import { executionRoutes } from "./execution";
import { threadRoutes } from "./threads";
import { boardRoutes } from "./boards";
import { phoneUploadRoutes } from "./phone-upload";
import {phoneDoorRoutes, type PhoneDoorOptions} from "./phone-door";
import {serveTeamUi} from "./ui";
import {siteIndexRoutes} from "./site-index";
import {servedBuild} from "./build-stamp";
import {unknownAddress} from "./static-page";
import {videoFrameInspectionRoutes} from "./video-frame-inspection";
import {storyboardExecutionRoutes} from "./storyboard-execution";
import {storyboardPlanRoutes} from "./storyboard-plan";
import {videoPromptRoutes} from "./video-prompt";
import {templateFromPicturesRoutes} from "./template-from-pictures";
import {updateRoutes} from "./update-check";
import {runEstimateRoutes} from "./run-estimate";
import {aiTextSettings,setActiveTextProvider} from "./ai-text";
import {referencePlanRoutes} from "./reference-plan";
import {referenceDescribeRoutes} from "./reference-describe";
import {picturePartsRoutes} from "./picture-parts";
import {dropStitchRoutes} from "./drop-stitch";
import {referenceAnalysisRoutes} from "./reference-analysis";
import {referenceShotsRoutes} from "./reference-shots";
import {blockoutClipRoutes} from "./blockout-clips";
import {decisionRoutes, sceneRoutes} from "./decision";
import {referenceStagingRoutes} from "./reference-staging";
import {referenceInspectionRoutes} from "./comfy-editor";
import {replaceAnchorRoutes} from "./replace-anchors";
import {videoProbeSourceRoutes} from "./video-probe";
import {swapReferenceRoutes} from "./swap-reference";
import {editPlanRoutes} from "./edit-plan";
import {intentPlanRoutes} from "./intent-plan";
import {DirectExecutionService,type ProviderDependencies} from "./providers/execution";
import {productionDirectRegistry} from "./providers/registry";
import type {CapabilityBundle} from "../src/capabilities/types";
import {videoExtensionRoutes} from "./video-extension-routes";
import {posePreviewRoutes} from "./pose-preview-routes";
import {characterRoutes} from "./characters";
import {placementDraftRoutes} from "./placement-drafts";
import {forgetPromptDrafts, promptDraftRoutes} from "./prompt-drafts";
import {voiceRecordRoutes} from "./voice-records";
import {systemVoiceRoutes} from "./system-voice-routes";
import type {SystemVoiceEngine} from "./system-voice";
import {loadWorkspaceCatalogue,workflowImportRoutes} from "./workflow-imports";
import {audioProcessingRoutes} from "./audio-processing-routes";
import {marketingRoutes} from "./marketing/routes";
import {motionClipCheckRoutes} from "./motion-clip-check";
import {blockShotRoutes} from "./stage/routes";
import {replaceClipCheckRoutes} from "./replace-clip-check";
import {promptExpanderRoutes} from "./prompt-expander";
import {onboardingRoutes} from "./onboarding";
import {engineRoutes} from "./engine/routes";
import {diagnosticsRoutes} from "./diagnostics";
import {modelTrialRoutes} from "./model-trial";
import {setupFileRoutes} from "./setup-file";
import {installRoutes} from "./model-install";
import {keepTextRoutes} from "./keep-text";
import {launchInstall, rememberRunning, savedInstall} from "./comfy-install";
import {h3EditorRoutes} from "./h3-editor";
import {h3EditorProxyRoutes} from "./h3-proxy";
import {filmStudioInstallRoutes} from "./film-studio-install";
import {filmDemoRoutes} from "./film-demos";
import {CLOUD_KEY_REFUSED_REASON,cloudAccountFor} from "./cloud-account";
import {ROUTER_MODELS} from '../src/capabilities/router-models';
import {cloudReadiness, missingCloudKeyReason} from "./cloud-readiness";
import {chatgptImageRoutes} from './chatgpt-images';
import {dreaminaImageRoutes} from './dreamina-images';
import {startTurnTitles} from './turn-titles';
import {dreaminaRunsHook} from './dreamina-catalogue';
import type {DreaminaNative} from './dreamina-native';
import { endSession, startCleanup } from "./guest-cleanup";
import type {ChatgptNative} from './chatgpt-native';
import {ExportProfileError,exportProfile,exportReadiness,exportVideo,type ExportResult} from "./export-profiles";
import {managedLocalComfyFamily,managedLocalComfyOrigin,startLocalComfy,type LocalComfyStarter} from "./local-comfy-start";
import {workerBreaker} from "./worker-breaker";
import {heartbeatRoutes, supervisorView, writeLocalTokens} from "./worker-heartbeat";

export const workspaceParam = z.object({ workspaceId: z.uuid() });
export const idParam = workspaceParam.extend({ id: z.uuid() });
const email = z.email().max(254).transform(s => s.trim().toLowerCase());
const password = z.string().min(12).max(256);
const name = z.string().trim().min(1).max(120);
const role = z.enum(["admin", "creator", "viewer"]);
const base = "/api/v1/workspaces/:workspaceId";

export async function buildServer(config: ServerConfig, pool: Pool, dependencies:ProviderDependencies&{catalogue?:CapabilityBundle[];/** Tests of server mechanics that predate the HyperFlow-only decision keep the retired video workflows; the product never sets this. */keepRetiredVideoModels?:boolean;systemVoice?:SystemVoiceEngine;chatgptNative?:ChatgptNative;dreaminaNative?:DreaminaNative;localComfyStarter?:LocalComfyStarter;onQuit?:()=>Promise<void>|void;/** The home network address and clock of Use on my phone, for its tests. */phoneDoor?:PhoneDoorOptions}={}) {
  guardPool(pool);
  const app = Fastify({ logger: false, bodyLimit: 1024 * 1024 });
  localHostGuard(app, config); // first: a foreign Host is refused before anything else runs
  useSessionCookieFor(config);
  const store = new DiskStore(config.storageRoot, config.maxUploadBytes);
  const retire=(bundles:CapabilityBundle[])=>dependencies.keepRetiredVideoModels?bundles:retireVideoPacksWithoutEngine(bundles);
  const catalogue = retire(dependencies.catalogue??await loadServerCatalogue());
  const workerMonitor=new WorkerMonitor(pool,catalogue);
  const registry=dependencies.registry??productionDirectRegistry;
  await app.register(cookie);
  await app.register(multipart, { limits: { fileSize: config.maxUploadBytes, files: 1, fields: 4 } });
  await maskedMediaRoutes(app,pool,store);
  await maskCorrectionRoutes(app,pool,store);
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ZodError) return reply.code(400).send({ error: "Invalid request", fields: error.issues.map(i => i.path.join(".")) });
    if (error instanceof HttpError) return reply.code(error.statusCode).send({ error: error.message });
    const code = (error as { code?: string }).code;
    if (code === "23505") return reply.code(409).send({ error: "This record already exists" });
    if (code === "23503") return reply.code(404).send({ error: "Related workspace record was not found" });
    if (code?.startsWith("FST_")) return reply.code(400).send({ error: "Invalid or oversized request" });
    /* The person reads a plain sentence; the cause goes to the log (route pattern only, no ids or query). */
    console.error(`[api] ${request.method} ${request.routeOptions.url ?? "unknown route"} failed: ${(error as Error).stack ?? String(error)}`);
    return reply.code(500).send({ error: "The server could not complete this request" });
  });
  app.setNotFoundHandler(unknownAddress(config.publicOrigin));
  app.addHook("onRequest", async (request, reply) => {
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("Cache-Control", "no-store");
    /* The hosted site answers on its Railway address and on a custom domain, while PUBLIC_ORIGIN names only one of
    /* A write is allowed from PUBLIC_ORIGIN and from the same host the page was opened on (127.0.0.1,
       localhost or a LAN address), so deleting works whatever address the person reached; another site's
       origin never matches. */
    const host = request.headers.host;
    // Plain http from the same host only where the app is reached that way: this computer, the LAN, or an http app.
    // A hosted https site never takes an http write for its own name (a downgraded or spoofed page).
    const plainHttpOk = !!host && (config.publicOrigin === `http://${host}` || /^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|[^.:]+\.local)(:\d+)?$/i.test(host));
    const sameSite = !!host && (request.headers.origin === `https://${host}` || (plainHttpOk && request.headers.origin === `http://${host}`));
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method) && request.headers.origin !== config.publicOrigin && !sameSite) throw new HttpError(403, "Request origin is not allowed");
  });
  /* A browser that signed in to Comfy Cloud sends its key with every request. After a restart the
     server has forgotten it, so the next request from the admin who entered it hands it back, as it does after
     they signed out and in again. */
  app.addHook("preHandler", async request => {
    const key = request.headers[CLOUD_KEY_HEADER], owner = request.headers[CLOUD_KEY_OWNER_HEADER], workspaceId = /^\/api\/v1\/workspaces\/([^/?]+)/.exec(request.url)?.[1];
    /* Only a lost or ended key is handed back, by someone who may sign in; a different key needs the sign-in itself. */
    if (!workspaceId || !plausibleCloudKey(key) || browserKeySeen(workspaceId, key, typeof owner === "string" ? owner : undefined) || typeof owner !== "string" || !awaitsCloudKey(workspaceId, key, owner)) return;
    const since = signOutsOf(owner);
    try { const user = await member(pool, request, workspaceId, "admin"); if (user.id === owner && signOutsOf(owner) === since && awaitsCloudKey(workspaceId, key, owner)) handBackCloudKey(workspaceId, key, owner); } catch { /* The route answers for itself. */ }
  });
  app.get("/api/v1/health", async () => { await queryWithRetry(pool, "SELECT 1"); return { status: "ready", mode: "team", storage: "disk", database: "postgresql", ...await servedBuild(config.uiRoot) }; });

  /* Limits for sign-in and guests, and the hosted account routes (account-routes.ts). */
  const limits = new RateLimiter();
  const throttle = (request: FastifyRequest) => limits.take(otherAuthRules(clientAddress(request)));
  app.post("/api/v1/auth/login", async (request, reply) => {
    /* A hosted guest site has its own sign-in with its own limits; this one belongs to the sign-in wall. */
    if (config.guestPerBrowser) throw new HttpError(404, "Use the account sign-in on this site");
    throttle(request);
    const input = z.object({ email, password: z.string().min(1).max(256) }).strict().parse(request.body);
    const result = await pool.query("SELECT id,email,password_hash FROM users WHERE email=$1", [input.email]);
    const user = result.rows[0];
    if (!await verifyPasswordEvenly(input.password, user?.password_hash) || !user) throw new HttpError(401, "Email or password is incorrect");
    const token = generateOpaqueToken(), old = sessionToken(request);
    await pool.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+($3 * interval '1 hour'))", [hashToken(token), user.id, config.sessionTtlHours]);
    if (old) await endSession(pool, hashToken(old), user.id);
    reply.setCookie(sessionCookieName(), token, { path: "/", httpOnly: true, sameSite: "strict", secure: config.cookieSecure, maxAge: config.sessionTtlHours * 3600 });
    return { id: user.id, email: user.email };
  });
  app.post("/api/v1/auth/logout", async (request, reply) => {
    const old = sessionToken(request);
    /* Unsent words go with the session, like the ones the browser keeps. */
    const leaving = await principal(pool, request).catch(() => undefined);
    if (old) await endSession(pool, hashToken(old));
    if (leaving) await forgetPromptDrafts(pool, leaving.id);
    reply.clearCookie(sessionCookieName(), { path: "/" }); if (sessionCookieName() !== "cf_session") reply.clearCookie("cf_session", { path: "/" }); return { signedOut: true };
  });
  app.get("/api/v1/auth/me", async (request, reply) => {
    /* A hosted guest is told so: the app then offers Comfy Cloud sign-in and no team sign-out. */
    const facts = config.guestPerBrowser ? { guest: true } : { localSingleUser: true };
    try {
      const user = await principal(pool, request);
      /* A session from before guests (the old shared demo account) gets its own guest instead. */
      if (config.guestPerBrowser && !user.account && !user.email.endsWith("@guest.creativefield")) throw new HttpError(401, "Session expired");
      const mode = await preferences(user.id);
      return config.localSingleUser || config.guestPerBrowser ? { ...user, ...facts, ...accountFacts(), ...mode } : { ...user, ...mode };
    }
    catch (error) {
      if (!(config.localSingleUser || config.guestPerBrowser) || !(error instanceof HttpError) || error.statusCode !== 401) throw error;
      if (config.guestPerBrowser) limits.take(guestRules(clientAddress(request)));
      const user = config.guestPerBrowser ? await createGuest(pool) : await ensureLocalUser(pool);
      const token = generateOpaqueToken();
      await pool.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+($3 * interval '1 hour'))", [hashToken(token), user.id, config.sessionTtlHours]);
      reply.setCookie(sessionCookieName(), token, { path: "/", httpOnly: true, sameSite: "strict", secure: config.cookieSecure, maxAge: config.sessionTtlHours * 3600 });
      return { ...user, ...facts, ...accountFacts(), ...await preferences(user.id) };
    }
  });
  /* Studio, Simple (chat) or Canvas (boards,) workspace: one preference per signed-in user, guests included. */
  /* Developer Mode: the node graph, workers and provider keys show only when it is on; read only in navigation. */
  /* Fast next run (opt-in, user 2026-12-17): the next picture starts while the last one's faces are searched (face-refine-later.ts). */
  const preferences = async (userId: string): Promise<{ workspaceMode: "studio" | "simple" | "canvas"; developerMode: boolean; fastNextRun: boolean; helpImprove: boolean }> => {
    const row = (await pool.query("SELECT workspace_mode,developer_mode,fast_next_run,help_improve FROM users WHERE id=$1", [userId])).rows[0] as { workspace_mode?: "studio" | "simple" | "canvas"; developer_mode?: boolean; fast_next_run?: boolean; help_improve?: boolean } | undefined;
    return { workspaceMode: row?.workspace_mode ?? "studio", developerMode: row?.developer_mode ?? false, fastNextRun: row?.fast_next_run ?? false, helpImprove: row?.help_improve ?? false };
  };
  app.patch("/api/v1/auth/me/preferences", async (request) => {
    const user = await principal(pool, request);
    const input = z.object({ workspaceMode: z.enum(["studio", "simple", "canvas"]).optional(), developerMode: z.boolean().optional(), fastNextRun: z.boolean().optional(), helpImprove: z.boolean().optional() }).strict()
      .refine(value => Object.values(value).some(item => item !== undefined), "Nothing to change").parse(request.body);
    await pool.query("UPDATE users SET workspace_mode=COALESCE($2,workspace_mode),developer_mode=COALESCE($3,developer_mode),fast_next_run=COALESCE($4,fast_next_run) WHERE id=$1", [user.id, input.workspaceMode ?? null, input.developerMode ?? null, input.fastNextRun ?? null]);
    if (input.helpImprove !== undefined && config.localSingleUser) await setHelpImprove(pool, user.id, input.helpImprove);
    return preferences(user.id);
  });
  /* Hosted accounts (,): email and password here, Google or GitHub where configured. */
  if (config.guestPerBrowser) { profileRoutes(app, pool, config, limits); accountUsageRoutes(app, pool); accountRoutes(app, pool, config, limits); }
  /* Daily totals without people, and the opt-in of an installed app (telemetry.ts). */
  telemetryRoutes(app, pool, config, limits);
  /* Free renders on a rented graphics card, only where the operator set one up (shared-gpu.ts). */
  sharedGpuRoutes(app, pool, config, catalogue);
  const accountFacts = () => config.guestPerBrowser && accountMode() ? { accounts: true } : {};
  app.get("/api/v1/workspaces", async request => {
    const user = await principal(pool, request);
    return (await pool.query("SELECT w.id,w.name,m.role FROM workspaces w JOIN memberships m ON m.workspace_id=w.id WHERE m.user_id=$1 ORDER BY w.created_at", [user.id])).rows;
  });
  app.get(`${base}/members`, async request => {
    const { workspaceId } = workspaceParam.parse(request.params); await member(pool, request, workspaceId, "admin");
    return (await pool.query("SELECT u.id,u.email,m.role FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=$1", [workspaceId])).rows;
  });
  app.post(`${base}/invitations`, async request => {
    const { workspaceId } = workspaceParam.parse(request.params), user = await member(pool, request, workspaceId, "admin");
    const input = z.object({ email, role }).strict().parse(request.body), token = generateOpaqueToken(), id = newId();
    await pool.query("INSERT INTO invitations(id,workspace_id,email,role,token_hash,expires_at,created_by) VALUES($1,$2,$3,$4,$5,now()+($6 * interval '1 hour'),$7)", [id,workspaceId,input.email,input.role,hashToken(token),config.inviteTtlHours,user.id]);
    return { id, token, expiresInHours: config.inviteTtlHours };
  });
  app.get(`${base}/invitations`,async request=>{const {workspaceId}=workspaceParam.parse(request.params);await member(pool,request,workspaceId,"admin");return(await pool.query("SELECT id,email,role,expires_at,used_at FROM invitations WHERE workspace_id=$1 ORDER BY expires_at DESC LIMIT 100",[workspaceId])).rows;});
  app.delete(`${base}/invitations/:id`,async request=>{const {workspaceId,id}=idParam.parse(request.params);await member(pool,request,workspaceId,"admin");await pool.query("UPDATE invitations SET used_at=now() WHERE workspace_id=$1 AND id=$2 AND used_at IS NULL",[workspaceId,id]);return {revoked:true};});
  app.post("/api/v1/invitations/accept", async request => {
    throttle(request);
    const input = z.object({ token: z.string().min(20).max(128), password }).strict().parse(request.body);
    return transaction(pool, async client => {
      const invite = (await client.query("SELECT * FROM invitations WHERE token_hash=$1 AND used_at IS NULL AND expires_at>now() FOR UPDATE", [hashToken(input.token)])).rows[0];
      if (!invite) throw new HttpError(400, "Invitation is invalid or expired");
      let user = (await client.query("SELECT id,password_hash FROM users WHERE email=$1", [invite.email])).rows[0];
      if (user) { if (!await verifyPassword(input.password, user.password_hash)) throw new HttpError(401, "Use your existing account password"); }
      else {
        user = { id: newId() };
        await client.query("INSERT INTO users(id,email,password_hash) VALUES($1,$2,$3)", [user.id,invite.email,await hashPassword(input.password)]);
      }
      // Existing membership is never escalated implicitly by accepting an old invite.
      await client.query("INSERT INTO memberships(workspace_id,user_id,role) VALUES($1,$2,$3) ON CONFLICT DO NOTHING", [invite.workspace_id,user.id,invite.role]);
      await client.query("UPDATE invitations SET used_at=now() WHERE id=$1", [invite.id]);
      return { accepted: true, workspaceId: invite.workspace_id };
    });
  });

  app.get(`${base}/catalogue`, async request => {
    const { workspaceId } = workspaceParam.parse(request.params); await member(pool, request, workspaceId);
    return retire(await loadWorkspaceCatalogue(pool,catalogue,workspaceId)).filter(b=>!b.manifest.posePreviewContract).map(b => markByHand(b.manifest));
  });
  app.get(`${base}/workers`, async request => {
    const { workspaceId } = workspaceParam.parse(request.params); await member(pool, request, workspaceId);
    /* Name then id, never the storage order: probing a worker rewrites its row, and without an
       ORDER BY the list came back in a different order after a probe, so the worker cards swapped
       places between two visits of the same screen. */
    return Promise.all((await pool.query("SELECT id,workspace_id,name,origin,kind,enabled,checked_at,inventory,heartbeat,heartbeat_at FROM workers WHERE workspace_id=$1 ORDER BY name,id", [workspaceId])).rows.map(async ({workspace_id,heartbeat,heartbeat_at,...worker})=>{
      const managedFamily=config.localSingleUser&&worker.kind==="local"&&worker.enabled?managedLocalComfyFamily(worker.origin):undefined;
      /* Also the ComfyUI this person confirmed or connected (any port, Desktop included). */
      const remembered=config.localSingleUser&&worker.kind==="local"&&worker.enabled&&!!savedInstall(worker.origin);
      /* The default starter needs a configured folder or script; without one, Start would do nothing. */
      const configured=managedFamily==="hyperflow"||(managedFamily==="default"&&!!(process.env.COMFY_HOME?.trim()||process.env.COMFYFIELD_COMFY_START_SCRIPT?.trim()));
      /* A worker the breaker stopped (worker-breaker.ts) reads offline with its reason, so the composer picks another. */
      const {state,reason}=await workerBreaker.status(pool,{...worker,workspace_id});
      return {...worker,can_start:configured||remembered,...(managedFamily?{managed_family:managedFamily}:{}),breaker:{state,...(reason?{reason}:{})},...(worker.kind==="local"&&workerMonitor.beingStarted(worker.origin)?{being_started:true}:{}),...(supervisorView(heartbeat,heartbeat_at)?{supervisor:supervisorView(heartbeat,heartbeat_at)}:{})};
    }));
  });
  app.post(`${base}/workers`, async request => {
    const { workspaceId } = workspaceParam.parse(request.params); await member(pool, request, workspaceId, "admin");
    /* A zod rejection says "Invalid request" plus a field name, which leaves a person guessing what a
       valid worker address looks like — so this one sentence replaces it. */
    const parsed = z.object({ name, origin: z.string(), kind: z.enum(["local", "cloud"]).default("local"), apiPrefix: z.enum(["", "/api"]).default("/api") }).strict().safeParse(request.body);
    if (!parsed.success) throw new HttpError(400, "Use a worker name and an independent HTTP(S) origin, for example http://127.0.0.1:8188");
    const input = parsed.data;
    let origin: string; try { origin = assertWorkerUrl(input.origin).origin; } catch { throw new HttpError(400, "Use an independent HTTP(S) worker origin without credentials or path"); }
    if (publicTryout()) {
      /* On a public try-out the server only talks to worker origins its operator named; the host check is a second line. */
      if (!allowedWorkerOrigins().includes(origin)) throw new HttpError(403, "This try-out does not accept new workers. The operator connects one.");
      try { await assertPublicHost(new URL(origin).hostname); } catch (error) { throw new HttpError(400, (error as Error).message); }
    }
    if (input.kind === "cloud") {
      /* The cloud key is sent to this address, so it may only be Comfy Cloud itself. */
      if (origin !== "https://cloud.comfy.org" || input.apiPrefix !== "/api") throw new HttpError(400, "Comfy Cloud workers use https://cloud.comfy.org with the /api prefix");
      if (!browserCloudKey(workspaceId) && (config.guestPerBrowser || !config.comfyCloudApiKey)) throw new HttpError(400, missingCloudKeyReason());
    }
    return (await pool.query("INSERT INTO workers(id,workspace_id,name,origin,kind,api_prefix) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,name,origin,kind", [newId(),workspaceId,input.name,origin,input.kind,input.apiPrefix])).rows[0];
  });
  app.delete(`${base}/workers/:id`, async request => {
    const { workspaceId,id } = idParam.parse(request.params); await member(pool, request, workspaceId, "admin");
    const removed = await pool.query("DELETE FROM workers WHERE workspace_id=$1 AND id=$2 RETURNING id", [workspaceId, id]);
    if (!removed.rowCount) throw new HttpError(404, "Worker not found");
    return { removed: id };
  });
  app.post(`${base}/workers/:id/probe`, async request => {
    const { workspaceId,id } = idParam.parse(request.params); await member(pool, request, workspaceId, "admin");
    const worker = (await pool.query("SELECT * FROM workers WHERE workspace_id=$1 AND id=$2", [workspaceId,id])).rows[0];
    if (!worker) throw new HttpError(404, "Worker not found");
    const inventory=await probeWorker(pool,catalogue,worker);
    /* A ComfyUI on this computer that answers tells where it lives, so Start works when it is off (self-healing). */
    if(config.localSingleUser&&worker.kind==="local"&&inventory.online&&managedLocalComfyFamily(worker.origin)!=="hyperflow"&&/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(worker.origin))void rememberRunning(worker.origin);
    /* A cloud worker is judged on the pack's own cloud route when it has one, as the team view
       does, and on its key's plan: an account that may not submit leaves every cloud pack
       unrunnable, so that list says the plan in one sentence instead of a node list. */
    const cloud=worker.kind==="cloud";
    return { ...(worker.kind==="local"&&workerMonitor.beingStarted(worker.origin)?{being_started:true}:{}), inventory, capabilities: catalogue.map(b => {
      const route=cloud?b.manifest.routes.find(r => r.execution==="comfy_cloud"):undefined;
      return { id: b.manifest.id, readiness: route?cloudReadiness(b.manifest,route.id,inventory):capabilityReadiness(b.manifest,"local",inventory) };
    }) };
  });
  app.post(`${base}/workers/:id/start`, async request => {
    const { workspaceId,id } = idParam.parse(request.params); await member(pool, request, workspaceId, "admin");
    if (!config.localSingleUser) throw new HttpError(403, "Only this computer's local workspace may start ComfyUI.");
    const worker = (await pool.query("SELECT id,origin,kind,enabled,inventory FROM workers WHERE workspace_id=$1 AND id=$2", [workspaceId,id])).rows[0];
    if (!worker) throw new HttpError(404, "Worker not found");
    /* The remembered install wins unless a start script was configured on purpose. */
    if(!dependencies.localComfyStarter){
      try{
        const state=await workerMonitor.open(worker);
        /* `being_started`: the reviver tracks this launch, so the screen can tell when it stops counting. */
        if(state)return {state,...(state==="launch_requested"||workerMonitor.beingStarted(worker.origin)?{being_started:true}:{})};
      }catch(error){throw new HttpError(503,error instanceof LaunchRefused?error.message:"Could not start the local ComfyUI installation.");}
    }
    const remembered = managedLocalComfyFamily(worker.origin) !== "hyperflow" && !process.env.COMFYFIELD_COMFY_START_SCRIPT?.trim() && !process.env.COMFY_HOME?.trim() && !dependencies.localComfyStarter ? savedInstall(worker.origin) : undefined;
    if (remembered && worker.enabled && worker.kind === "local") {
      if (worker.inventory?.online === true) return { state: "already_online" };
      try { launchInstall(remembered.install, worker.origin); } catch (error) { throw new HttpError(503, (error as Error).message); }
      return { state: "launch_requested" };
    }
    if (!worker.enabled || worker.kind !== "local" || !managedLocalComfyOrigin(worker.origin)) throw new HttpError(409, "This worker is not the managed local ComfyUI worker. Open worker settings to fix its address.");
    if (worker.inventory?.online === true) return { state: "already_online" };
    try {
      const { state } = await (dependencies.localComfyStarter ?? startLocalComfy)(worker.origin);
      return { state };
    } catch (error) {
      throw new HttpError(503, error instanceof Error ? error.message : "ComfyUI could not be started on this computer.");
    }
  });
  /* Who is behind the Comfy Cloud key: the Comfy account's own name, email, workspace and
     credits, beside the local one. Read-only — no job and no credits — and the key stays here. */
  app.get(`${base}/cloud-account`, async request => {
    const { workspaceId } = workspaceParam.parse(request.params); await member(pool, request, workspaceId);
    return cloudAccountFor(pool, workspaceId, cloudKeyEnded(workspaceId) ? undefined : browserCloudKey(workspaceId) ?? (config.guestPerBrowser ? undefined : config.comfyCloudApiKey));
  });
  /* Sign in with your own Comfy Cloud key. The browser keeps the key and sends it with each request;
     the server holds it in memory only. The key is checked with Comfy's account read (no job, no
     credits), the workspace gets its Comfy Cloud worker, and that worker is probed once. */
  app.post(`${base}/cloud-key`, async request => {
    const { workspaceId } = workspaceParam.parse(request.params), user = await member(pool, request, workspaceId, "admin");
    const { key } = z.object({ key: z.string().trim().max(512) }).strict().parse(request.body);
    if (!plausibleCloudKey(key)) throw new HttpError(400, "Paste the whole Comfy Cloud API key, without spaces.");
    let worker = (await pool.query("SELECT * FROM workers WHERE workspace_id=$1 AND kind='cloud' AND enabled=true ORDER BY id LIMIT 1", [workspaceId])).rows[0];
    const added = !worker;
    if (added) worker = (await pool.query("INSERT INTO workers(id,workspace_id,name,origin,kind,api_prefix) VALUES($1,$2,'Comfy Cloud','https://cloud.comfy.org','cloud','/api') RETURNING *", [newId(), workspaceId])).rows[0];
    const account = await cloudAccountFor(pool, workspaceId, key);
    if (!account.connected) {
      if (added) await pool.query("DELETE FROM workers WHERE workspace_id=$1 AND id=$2", [workspaceId, worker.id]);
      throw new HttpError(400, account.reason === CLOUD_KEY_REFUSED_REASON || !account.reason ? "Comfy Cloud did not accept this key. Copy the whole key from your Comfy account and try again." : account.reason);
    }
    /* Kept only now that Comfy took it, and only if this person did not sign out meanwhile. */
    const since = signOutsOf(user.id);
    await member(pool, request, workspaceId, "admin");
    if (signOutsOf(user.id) !== since) throw new HttpError(401, "Sign in again, then add your key.");
    rememberBrowserCloudKey(workspaceId, key, user.id);
    await probeWorker(pool, catalogue, worker).catch(() => undefined);
    return cloudAccountFor(pool, workspaceId, key);
  });
  app.delete(`${base}/cloud-key`, async request => {
    const { workspaceId } = workspaceParam.parse(request.params), user = await member(pool, request, workspaceId, "admin");
    forgetCloudKeyOf(workspaceId, user.id);
    return { signedOut: true };
  });
  app.get(`${base}/workers/:id/library`, async request => {
    const { workspaceId,id } = idParam.parse(request.params); await member(pool, request, workspaceId);
    const worker = (await pool.query("SELECT id,name,origin,api_prefix FROM workers WHERE workspace_id=$1 AND id=$2", [workspaceId,id])).rows[0];
    if (!worker) throw new HttpError(404, "Worker not found");
    const library=await loadComfyLibrary(worker);
    if(config.localSingleUser){
      const local=["127.0.0.1","localhost","[::1]"].includes(new URL(worker.origin).hostname);
      const [app,models]=await Promise.all([storageVolume(config.storageRoot),local?storageVolume(config.modelRoot):Promise.resolve(null)]);
      library.storage={app,models};
    }
    return library;
  });
  app.get(`${base}/provider-connections`, async request => {
    const { workspaceId } = workspaceParam.parse(request.params); await member(pool, request, workspaceId, "admin");
    return (await pool.query("SELECT id,provider_id,updated_at FROM provider_connections WHERE workspace_id=$1", [workspaceId])).rows;
  });
  app.get(`${base}/router-models`,async request=>{
    const {workspaceId}=workspaceParam.parse(request.params);const user=await member(pool,request,workspaceId);
    const connected=!!openRouterKey(workspaceId,user.id)||!!(await pool.query('SELECT id FROM provider_connections WHERE workspace_id=$1 AND provider_id=$2',[workspaceId,'comfy-router'])).rowCount;
    /* BYOK: providers this workspace has its own key for; a model with that route runs on it. */
    const ownKeys=(await pool.query("SELECT provider_id FROM provider_connections WHERE workspace_id=$1 AND provider_id<>'comfy-router'",[workspaceId])).rows.map(r=>String(r.provider_id));
    return {connected,ownKeys,credentialValidation:'not_checked',models:ROUTER_MODELS};
  });
  app.post(`${base}/provider-connections`, async request => {
    const { workspaceId } = workspaceParam.parse(request.params); await member(pool, request, workspaceId, "admin");
    const input = z.object({ providerId: z.string().max(80), secret: z.string().min(1).max(8192) }).strict().parse(request.body);
    /* A hosted try-out never stores a visitor's key: their Comfy key stays in their browser (Sign in to Comfy Cloud). */
    if (config.guestPerBrowser) throw new HttpError(403, "On this website your Comfy key stays in your browser. Use Sign in to Comfy Cloud instead.");
    try { assertIndependentProvider(input.providerId); if (input.providerId === "comfy-local") throw new Error(); } catch { throw new HttpError(400, "Provider is not approved for hosted execution"); }
    if(input.providerId==='comfy-router'&&(!/^comfyui-[^\s]+$/.test(input.secret)||input.secret!==input.secret.trim()))throw new HttpError(400,'Enter a Comfy workspace API key beginning with comfyui-');
    const ciphertext = encryptProviderSecret(input.secret, config.masterKey, { workspaceId, providerId: input.providerId });
    return (await pool.query("INSERT INTO provider_connections(id,workspace_id,provider_id,encrypted_secret) VALUES($1,$2,$3,$4) ON CONFLICT(workspace_id,provider_id) DO UPDATE SET encrypted_secret=EXCLUDED.encrypted_secret,credential_revision=provider_connections.credential_revision+1,updated_at=now() RETURNING id,provider_id,updated_at", [newId(),workspaceId,input.providerId,ciphertext])).rows[0];
  });
  app.delete(`${base}/provider-connections/:id`, async request => {
    const { workspaceId,id } = idParam.parse(request.params); await member(pool, request, workspaceId, "admin");
    await pool.query("DELETE FROM provider_connections WHERE workspace_id=$1 AND id=$2", [workspaceId,id]); return { removed: true };
  });
  /* Where this workspace's AI text runs. Only providers that can work on this machine are listed, and no key is ever read out. */
  app.get(`${base}/ai-text`, async request => {
    const { workspaceId } = workspaceParam.parse(request.params); await member(pool, request, workspaceId, "admin");
    return aiTextSettings(pool, workspaceId);
  });
  app.post(`${base}/ai-text`, async request => {
    const { workspaceId } = workspaceParam.parse(request.params); await member(pool, request, workspaceId, "admin");
    const input = z.object({ providerId: z.enum(["local-comfy","openai-compatible","chatgpt"]) }).strict().parse(request.body);
    const settings = await aiTextSettings(pool, workspaceId);
    if (!settings.providers.some(provider => provider.id === input.providerId && provider.state === "ready")) throw new HttpError(409, "That text provider cannot run here yet");
    await setActiveTextProvider(pool, workspaceId, input.providerId);
    return aiTextSettings(pool, workspaceId);
  });
  await resourceRoutes(app, pool, store);
  /* A finished film as a social-ready file. The dimensions, frame rate, codec and mute policy come
     from export-profiles.ts, so a request cannot widen the delivery contract. */
  const exportBody=z.object({profileId:z.enum(["mp4-h264-720p24","mp4-h264-1080p24"])}).strict();
  const exportColumns="id,project_id,name,media_type,content_type,sha256,bytes,parent_id,created_at,metadata";
  app.post(`${base}/assets/:id/exports`, async request => {
    const {workspaceId,id}=idParam.parse(request.params);
    const user=await member(pool,request,workspaceId,"creator");
    const {profileId}=exportBody.parse(request.body);
    const source=(await pool.query("SELECT id,project_id,name,media_type,storage_key FROM assets WHERE workspace_id=$1 AND id=$2",[workspaceId,id])).rows[0];
    if(!source)throw new HttpError(404,"Asset not found");
    if(source.media_type!=="video")throw new HttpError(400,"Only videos can be made into a downloadable MP4");
    const profile=exportProfile(profileId);
    if((await exportReadiness(profileId)).state!=="ready")throw new HttpError(503,"This team server needs FFmpeg with libx264 and FFprobe to make an MP4");
    let exported:ExportResult;
    try{
      exported=await exportVideo(store,workspaceId,source.storage_key,profileId,new AbortController().signal);
    }catch(error){
      if(error instanceof ExportProfileError)throw new HttpError(422,error.message);
      throw error;
    }
    const assetId=newId(),label=profile.width===1920?"1080p MP4":"720p MP4";
    try{
      return (await pool.query(`INSERT INTO assets(id,workspace_id,project_id,name,media_type,content_type,storage_key,sha256,bytes,created_by,parent_id,metadata) VALUES($1,$2,$3,$4,'video','video/mp4',$5,$6,$7,$8,$9,$10) RETURNING ${exportColumns}`,[assetId,workspaceId,source.project_id,`${String(source.name).slice(0,200)} (${label})`,exported.key,exported.sha256,exported.bytes,user.id,source.id,JSON.stringify({export:exported.metadata})])).rows[0];
    }catch(error){
      // A lost COMMIT acknowledgement can leave the row behind; when the row is
      // confirmed absent the published bytes have no owner, so remove them.
      const saved=await pool.query(`SELECT ${exportColumns} FROM assets WHERE workspace_id=$1 AND id=$2`,[workspaceId,assetId]).then(result=>result.rows[0]).catch(()=>undefined);
      if(saved)return saved;
      const absent=await pool.query("SELECT id FROM assets WHERE workspace_id=$1 AND id=$2",[workspaceId,assetId]).then(result=>!result.rowCount).catch(()=>false);
      if(absent)await store.remove(workspaceId,exported.key).catch(()=>{});
      throw error;
    }
  });
  await microphoneRoutes(app,pool,store);
  await editorDocumentRoutes(app,pool);
  await characterRoutes(app, pool);
  await placementDraftRoutes(app, pool);
  await promptDraftRoutes(app, pool);
  await voiceRecordRoutes(app, pool);
  await systemVoiceRoutes(app,pool,store,dependencies.systemVoice);
  const marketing=await marketingRoutes(app,pool,store);
  app.addHook("onClose",()=>marketing.close());
  app.get(`${base}/provider-readiness`,async request=>{
    const {workspaceId}=workspaceParam.parse(request.params);const user=await member(pool,request,workspaceId);
    const query=z.object({capabilityId:z.string().max(120),routeId:z.string().max(80)}).strict().parse(request.query);
    const manifest=catalogue.find(b=>b.manifest.id===query.capabilityId)?.manifest,entry=manifest?registry.resolve(manifest,query.routeId):null;
    if(!entry)return {state:"unsupported",reasons:["No qualified direct provider adapter is available for this route."],missing:[]};
    const credential=(entry.binding.provider==="comfy-router"&&!!openRouterKey(workspaceId,user.id))||(await pool.query("SELECT id FROM provider_connections WHERE workspace_id=$1 AND provider_id=$2",[workspaceId,entry.binding.provider])).rowCount;
    return {state:credential?"ready":"credentials_required",reasons:credential?[]:["Workspace provider credentials are required."],missing:[],credentialValidation:"not_checked"};
  });
  const chatgptImages=await chatgptImageRoutes(app,pool,store,dependencies.chatgptNative);
  const dreaminaImages=await dreaminaImageRoutes(app,pool,store,dependencies.dreaminaNative);
  dreaminaRunsHook(app,pool,dreaminaImages);
  const turnTitles=startTurnTitles(pool);app.addHook('onClose',async()=>turnTitles.stop());
  const execution = await executionRoutes(app,pool,store,catalogue,registry,async(workspace,id)=>{await chatgptImages.cancel(workspace,id);await dreaminaImages.cancel(workspace,id);});
  const directExecution=new DirectExecutionService(pool,store,config.masterKey,{...dependencies,registry});
  app.addHook("onClose",()=>directExecution.close());
  /* Browser keys expire on every shared server; only a hosted try-out also deletes idle guests. */
  if (config.guestPerBrowser || !config.localSingleUser) { const cleanup = startCleanup(pool, config.storageRoot, !!config.guestPerBrowser); app.addHook("onClose", async () => cleanup.close()); }
  await threadRoutes(app,pool);
  /* The opt-in performance view (LATER-2988): runs' measured peaks and each worker's live numbers. */
  await usageRoutes(app,pool,id=>catalogue.find(b=>b.manifest.id===id)?.manifest.title);const usageSampler=startUsageSampler(pool);app.addHook("onClose",async()=>usageSampler.close());
  /* Restart warning: Windows memory no program owns (windows-leak.ts); never read inside the test runner. */
  const restartWatch=startRestartWatch(pool,process.env.VITEST||!config.localSingleUser?async()=>null:readWindows,undefined,()=>relieveLocalWorkers(pool));/* host memory is this person's computer only: a team server never reads or shows it */app.addHook("onClose",async()=>restartWatch.close());await restartRoutes(app,pool,restartWatch);
  /* Worker supervisors report in and are told when to restart (worker-heartbeat.ts); on this computer each local worker gets a token file. */
  await heartbeatRoutes(app,pool);if(config.localSingleUser&&!process.env.VITEST)void writeLocalTokens(pool).catch(error=>console.error("[worker] token files not written:",error instanceof Error?error.message:error));
  await boardRoutes(app,pool);
  await phoneUploadRoutes(app,pool,config);
  await phoneDoorRoutes(app,pool,store,config,dependencies.phoneDoor);
  await videoFrameInspectionRoutes(app,pool,store);
  const storyboards=await storyboardExecutionRoutes(app,pool,store,catalogue,registry);
  await storyboardPlanRoutes(app,pool);
  await videoPromptRoutes(app,pool,store);
  await templateFromPicturesRoutes(app,pool,store);
  await updateRoutes(app,pool,!!config.localSingleUser);
  await runEstimateRoutes(app,pool);
  await referencePlanRoutes(app,pool);
  await referenceDescribeRoutes(app,pool,store);
  await picturePartsRoutes(app,pool,store);
  await dropStitchRoutes(app,pool);
  await referenceAnalysisRoutes(app,pool);
  await referenceShotsRoutes(app,pool);
  await blockoutClipRoutes(app,pool,store);
  await decisionRoutes(app,pool);
  await sceneRoutes(app,pool);
  await referenceStagingRoutes(app,pool);
  await referenceInspectionRoutes(app,pool);
  await replaceAnchorRoutes(app,pool,store,catalogue);
  await videoProbeSourceRoutes(app,pool,store);
  await swapReferenceRoutes(app,pool,store);
  await editPlanRoutes(app,pool);
  await intentPlanRoutes(app,pool);
  const videoExtensions=await videoExtensionRoutes(app,pool,store,catalogue);
  const posePreviews=await posePreviewRoutes(app,pool,store,catalogue);
  const audioProcessing=await audioProcessingRoutes(app,pool,store);
  await workflowImportRoutes(app,pool);
  await motionClipCheckRoutes(app,pool,store);
  await blockShotRoutes(app,pool,store);
  await replaceClipCheckRoutes(app,pool,store);
  await promptExpanderRoutes(app,pool);
  await onboardingRoutes(app,pool,config,catalogue);
  await installRoutes(app,pool,config,catalogue);
  await diagnosticsRoutes(app,pool,config);
  await modelTrialRoutes(app,pool,config,catalogue,store);
  await engineRoutes(app,pool,config,catalogue);
  await setupFileRoutes(app,pool,config);
  await keepTextRoutes(app,pool,store,config);
  await h3EditorRoutes(app,pool,store);
  await h3EditorProxyRoutes(app,pool,config.publicOrigin);
  await filmStudioInstallRoutes(app,pool,config);
  await filmDemoRoutes(app,pool,config);
  app.post(`${base}/quit`, async request => {
    const { workspaceId } = workspaceParam.parse(request.params);
    await member(pool, request, workspaceId, "admin");
    if (!config.localSingleUser) throw new HttpError(403, "Quit is only available on this computer's local workspace.");
    if (!dependencies.onQuit) throw new HttpError(503, "Quit is not available in this server mode.");
    setTimeout(() => void dependencies.onQuit?.(), 50);
    return { state: "stopping" };
  });
  app.get(`${base}/node-editor`,async request=>{
    const {workspaceId}=workspaceParam.parse(request.params);await member(pool,request,workspaceId,"creator");
    if(!config.nodeEditorOrigin)throw new HttpError(503,"The isolated node-editor origin is not configured");
    return {url:`${config.nodeEditorOrigin}/comfy/${workspaceId}/`};
  });
  // Bookmarked legacy URLs may redirect, but never execute worker scripts on
  // the authenticated app origin. Absolute worker aliases are not served here.
  const editorRedirect=async(request:import("fastify").FastifyRequest,reply:import("fastify").FastifyReply)=>{
    const {workspaceId}=workspaceParam.parse(request.params);await member(pool,request,workspaceId,"creator");
    if(!config.nodeEditorOrigin)throw new HttpError(503,"The isolated node-editor origin is not configured");
    return reply.redirect(`${config.nodeEditorOrigin}${request.raw.url}`);
  };
  app.get("/comfy/:workspaceId",editorRedirect);
  app.get("/comfy/:workspaceId/*",editorRedirect);
  if(config.serveUi)await serveTeamUi(app,config.uiRoot!,config.nodeEditorOrigin,config.frameOrigins,!!config.guestPerBrowser);
  if(config.serveUi&&config.guestPerBrowser)siteIndexRoutes(app,config.uiRoot!,config.publicOrigin);
  return { app, store, catalogue, execution,directExecution,chatgptImages,dreaminaImages,storyboards,videoExtensions,posePreviews,audioProcessing,marketing,workerMonitor };
}


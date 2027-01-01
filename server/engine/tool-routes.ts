// Everything the featured tools need, in one press, for a ComfyUI that is already connected (the person's own or the
// engine). GET says what each starter pack still downloads there; POST starts the same queue the first setup uses.
import type {FastifyInstance, FastifyRequest} from "fastify";
import type {Pool} from "pg";
import {z} from "zod";
import type {CapabilityBundle, WorkerInventory} from "../../src/capabilities/types";
import {HttpError, member} from "../auth";
import {savedInstall} from "../comfy-install";
import type {ServerConfig} from "../config";
import {installPlace, ownFolders, type InstallPlace} from "../install-place";
import {engineRoot} from "../paths";
import {runtimeOf} from "./install";
import {comfyFolders, installPlan, onThisComputer, type InstallItem} from "../model-install";
import {continueFirstSetup, firstSetup} from "./first-setup";
import {findEditor} from "./setup-film-studio";
import {byRoom, fitsOn, pickTier, scanHardwareCached, type Drive, type Gpu} from "./hardware";
import {ENGINE_BYTES, emitEngineUpdate, engineInstall} from "./routes";
import {torchTarget} from "./install";
import {loadModelCatalog, type ModelCatalog} from "./manifest";
import {packOffers, packQueue, planQueue, type StarterView} from "./starter-packs";

const LOOPBACK_IPS = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const params = z.object({workspaceId: z.uuid()});

export type ToolOffers = StarterView & {
  /** A featured tool needs parts this ComfyUI does not have and Install cannot add: it is too old for them. */
  outdated: boolean;
};

/** When a pack fits on none of the drives this ComfyUI reads: the roomiest other drive that takes it with an engine. */
export function ownEngineDrive(offers: {bytes: number}[], read: Drive[], all: Drive[]) {
  const stuck = offers.filter(offer => !read.some(drive => fitsOn(drive, offer.bytes)));
  if (!stuck.length) return undefined;
  const other = all.filter(drive => !read.some(mine => mine.path === drive.path)).sort(byRoom)[0];
  return other && stuck.some(offer => fitsOn(other, offer.bytes + ENGINE_BYTES)) ? {drive: other, engineBytes: ENGINE_BYTES} : undefined;
}

/** What each starter pack still brings to this ComfyUI. Packs with nothing left to fetch are left out. */
export function toolOffers(input: {tier: string; gpus: Gpu[]; catalog: ModelCatalog; bundles: CapabilityBundle[]; inventory: WorkerInventory; place: InstallPlace; drives?: Drive[]; /** The person's own ComfyUI, not CreativeField's engine. */ own?: boolean; /** No Film Studio editor there yet. */ addsFilm?: boolean}): ToolOffers {
  const {tier, gpus, catalog, bundles, inventory, place} = input;
  const plans = new Map(bundles.map(bundle => [bundle.manifest.id, () => installPlan(bundle, inventory)]));
  const needs = (id: string) => { const plan = plans.get(id)?.(); return plan && !plan.manual.length ? plan.items : undefined; };
  const best = [...gpus].sort((a, b) => b.vramGb - a.vramGb)[0];
  const offers = packOffers(tier, catalog, packs => planQueue(tier, packs, catalog, needs), input.addsFilm).filter(offer => offer.files > 0);
  const starters = tier === "C" ? [] : catalog.packs.filter(pack => pack.starter).map(pack => pack.id);
  const outdated = packQueue(tier, starters, catalog).some(slot => slot.candidates.every(id => { const plan = plans.get(id)?.(); return !!plan?.manual.length; }));
  return {gpu: best ? {vendor: best.vendor, name: best.name, vramGb: best.vramGb} : null, offers, drives: place.drives, drive: place.drive, choosable: place.drives.length > 1, outdated, ...(input.own && inventory.models.length ? {found: "comfy" as const} : {})};
}

export async function toolOfferRoutes(app: FastifyInstance, pool: Pool, config: ServerConfig, catalogue: CapabilityBundle[]) {
  const base = "/api/v1/workspaces/:workspaceId/engine/tools";
  async function workerOf(request: FastifyRequest, workerId: string) {
    const {workspaceId} = params.parse(request.params);
    await member(pool, request, workspaceId, "admin");
    if (!config.localSingleUser || !LOOPBACK_IPS.has(request.ip)) throw new HttpError(403, "Installing runs only in the app on your own computer.");
    const worker = (await pool.query("SELECT * FROM workers WHERE workspace_id=$1 AND id=$2", [workspaceId, workerId])).rows[0];
    if (!worker || worker.kind === "cloud" || !onThisComputer(worker.origin)) throw new HttpError(400, "Install works for ComfyUI on this computer.");
    return {workspaceId, worker};
  }

  app.get(base, async request => {
    const {worker} = await workerOf(request, z.object({workerId: z.uuid()}).parse(request.query).workerId);
    const inventory = worker.inventory as WorkerInventory | null;
    if (!inventory?.online) throw new HttpError(409, "ComfyUI is not answering. Start it, then try again.");
    const hardware = await scanHardwareCached(), catalog = loadModelCatalog(), tier = pickTier(hardware, catalog);
    /* The drives that can take every kind of file the packs bring. */
    const needs = (id: string) => { const bundle = catalogue.find(found => found.manifest.id === id), plan = bundle && installPlan(bundle, inventory); return plan && !plan.manual.length ? plan.items : undefined; };
    const items = planQueue(tier, catalog.packs.filter(pack => pack.starter).map(pack => pack.id), catalog, needs).items as InstallItem[];
    const folders = await comfyFolders(worker.origin).catch(() => undefined);
    const place = folders ? await installPlace(ownFolders(folders), items, async () => hardware.drives) : {drive: null, drives: []};
    const own = !!folders?.base && !runtimeOf(engineRoot(), folders.base);
    /* A ComfyUI that cannot be looked at gets no promise. */
    const addsFilm = await findEditor(worker.origin).then(found => found === "missing", () => false);
    const view = toolOffers({tier, gpus: hardware.gpus, catalog, bundles: catalogue, inventory, place, own, addsFilm});
    const beside = own && !engineInstall() && torchTarget(hardware.platform, hardware.arch, hardware.gpus) ? ownEngineDrive(view.offers, view.drives, hardware.drives) : undefined;
    return {...view, ...(beside ? {own: beside} : {}), setup: firstSetup()};
  });

  app.post(base, async request => {
    const body = z.object({workerId: z.uuid(), packs: z.array(z.string().regex(/^[a-z][a-z0-9-]*$/)).min(1).max(10), drive: z.string().min(1).max(260).optional()}).strict().parse(request.body ?? {});
    const {workspaceId, worker} = await workerOf(request, body.workerId);
    const running = firstSetup();
    if (running && running.step !== "done" && running.step !== "failed") throw new HttpError(409, "CreativeField is already downloading. The rest follows by itself.");
    void continueFirstSetup({pool, catalogue, workspaceId, origin: worker.origin, worker, install: savedInstall(worker.origin)?.install, packs: body.packs, drive: body.drive, log: line => console.log(line), onUpdate: emitEngineUpdate});
    return {started: true};
  });
}

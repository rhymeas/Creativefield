import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { AudioLines, Box, Image as ImageIcon, Layers, RefreshCw, SlidersHorizontal, Sparkles, Video } from "lucide-react";
import { Dialog, DropTarget, EmptyState, IconButton, InfoButton, Meta, ModelTile, ModelOption, Notice, Row, SectionHeader, SegmentedTabs, SparkleLoader, StatusText, TileGrid, Toolbar, Button } from "../ds";
import type { CatalogueControls } from "../ui/CapabilityCatalogue";
import type { ComfyLibrary } from "../capabilities/types";
import {assessHardware,gib} from "../capabilities/hardware";
import { workspacePath, type Call, type Worker, type Workspace } from "./api";
import { workerHealth } from "./state";
import { groupModels, groupNodes, libraryFilters, modelRole as modelRoleFor, nodeRole as nodeRoleFor, type LibraryFilter, type LibraryRole } from "./comfy-library-roles";
import { libraryProblem, plainProblem } from "./problems";
import { startView, useStartComfy } from "./canvas/start-comfy";
import { ProblemCard } from "../ds/problem-card";
import { ModelTrialsPanel } from "./ModelTrials";
import { isSetupFile, useSetupFile } from "./SetupFile";
import { ToolSetDialog } from "./ToolSet";
import { useSetupLine } from "./use-setup-running";
import { showSetup } from "./setup-running";
import { SetupEmpty } from "./ImageSetupStep";
import "./comfy-library.css";

type Props = { workspace: Workspace; workers: Worker[]; call: Call; controls?: CatalogueControls; /** The place that registers workers, so a missing one can be added from here. */ onWorkerSettings?: () => void };
type Inspect = { title: string; parts: string[] };
type LibraryFailure = { of: "read" | "check"; raw: string };

const countLabel = (count: number, singular: string) => `${count} ${count === 1 ? singular : `${singular}s`}`;

/** Distinct loopback servers are installations on this machine, not separate computers. */
export function isLocalInstallation(worker: Worker): boolean {
  try {
    if ((worker as Worker & {kind?: string}).kind === "cloud") return false;
    const host = new URL(worker.origin).hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host === "::1";
  } catch { return false; }
}

const roleIcon = (role: LibraryRole) => role.filter === "generation"
  ? (role.id === "video" ? <Video size={16} /> : <ImageIcon size={16} />)
  : role.filter === "audio" ? <AudioLines size={16} />
  : role.filter === "enhance" ? <Layers size={16} />
  : role.filter === "control" ? <SlidersHorizontal size={16} />
  : role.filter === "support" ? <Box size={16} />
  : <Sparkles size={16} />;

/** Preserve a valid choice; default to a reachable local installation before cloud. */
export function libraryWorkerId(workers: Worker[], currentId=""): string {
  const enabled=workers.filter(worker=>worker.enabled);
  if(enabled.some(worker=>worker.id===currentId))return currentId;
  const local=(worker:Worker)=>(worker as Worker&{kind?:string}).kind!=="cloud"&&!/^https:\/\/cloud\.comfy\.org\/?$/.test(worker.origin);
  return (enabled.find(worker=>local(worker)&&worker.inventory?.online)??enabled.find(worker=>worker.inventory?.online)??enabled.find(local)??enabled[0])?.id??"";
}

/** The Models screen's library views: Try opens the model trials on this computer's ComfyUI. */
export function ComfyLibraryPanel(props: Props) {
  const local = useMemo(() => props.workers.filter(worker => worker.enabled && isLocalInstallation(worker)), [props.workers]);
  return props.controls?.view === "try"
    ? <ModelTrialsPanel workspace={props.workspace} workers={local} call={props.call} query={props.controls.query} onClearQuery={props.controls.onClearQuery} onWorkerSettings={props.onWorkerSettings} />
    : <ComfyLibraryView {...props} />;
}

/** Live read-only view of the models and node classes a ComfyUI server already provides. */
function ComfyLibraryView({ workspace, workers: givenWorkers, call, controls, onWorkerSettings }: Props) {
  const starter = useStartComfy(call, workspace.id, givenWorkers), workers = starter.workers;
  const enabled = useMemo(() => workers.filter(worker => worker.enabled), [workers]);
  const [workerId, setWorkerId] = useState(()=>libraryWorkerId(enabled));
  const beingSetUp = useSetupLine();
  const [library, setLibrary] = useState<ComfyLibrary | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState<LibraryFailure | null>(null);
  const [task, setTask] = useState<"" | "probe">("");
  const view = controls?.view === "nodes" ? "nodes" : "models";
  const query = controls?.query ?? "";
  const [filter, setFilter] = useState<LibraryFilter>("all");
  const [inspect, setInspect] = useState<Inspect | null>(null);
  const [toolSet, setToolSet] = useState(false);

  useEffect(() => {
    if (!enabled.some(worker => worker.id === workerId)) setWorkerId(libraryWorkerId(enabled));
  }, [enabled, workerId]);

  const load = useCallback(async () => {
    if (!workerId) return;
    setBusy(true); setError(null);
    try { setLibrary(await call<ComfyLibrary>(workspacePath(workspace.id, `workers/${workerId}/library`))); }
    catch (cause) { setError({of: "read", raw: (cause as Error).message}); setLibrary(null); }
    finally { setBusy(false); }
  }, [call, workerId, workspace.id]);

  const answers = enabled.find(candidate => candidate.id === workerId)?.inventory?.online === true;
  useEffect(() => { void load(); }, [load]);
  /* The read for the ComfyUI chosen now, for a start that ends later. */
  const latestLoad = useRef(load);
  latestLoad.current = load;
  /* Read again the moment the chosen ComfyUI comes back, so nobody has to ask for it. Not when it stops answering: the
     list that was read stays. */
  const before = useRef({ workerId, answers });
  useEffect(() => {
    const cameBack = before.current.workerId === workerId && answers && !before.current.answers;
    before.current = { workerId, answers };
    if (cameBack) void latestLoad.current();
  }, [workerId, answers]);

  const needle = query.trim().toLowerCase();
  const folders = useMemo(() => (library?.folders ?? []).map(folder => ({
    ...folder,
    files: folder.files.filter(file => {
      const role = modelRoleFor(folder.name, file);
      if (role.id === "config" || role.id === "nodes") return false;
      return (filter === "all" || role.filter === filter) &&
        (!needle || `${folder.name}/${file}`.toLowerCase().includes(needle));
    })
  })).filter(folder => folder.files.length > 0), [library, needle, filter]);
  const modelGroups = useMemo(() => groupModels(folders), [folders]);
  const nodes = useMemo(() => (library?.nodes ?? []).filter(node => {
    const role = nodeRoleFor(node);
    return (filter === "all" || role.filter === filter) &&
      (!needle || `${node.displayName} ${node.name} ${node.category}`.toLowerCase().includes(needle));
  }), [library, needle, filter]);
  const nodeGroups = useMemo(() => groupNodes(nodes), [nodes]);
  const visibleNodes = nodes.slice(0, 240);
  const visibleNodeGroups = useMemo(() => groupNodes(visibleNodes), [visibleNodes]);

  const allFiles = (library?.folders ?? []).reduce((total, folder) => total + folder.files.length, 0);
  const fileCount = (library?.folders ?? []).reduce((total, folder) => total + folder.files.filter(file => {
    const role = modelRoleFor(folder.name, file);
    return role.id !== "config" && role.id !== "nodes";
  }).length, 0);
  const supportFiles = allFiles - fileCount;
  const emptyFolders = (library?.folders ?? []).filter(folder => !folder.files.length).length;
  const setup=assessHardware(library?.hardware);

  const worker = enabled.find(candidate => candidate.id === workerId);
  /** Ready means the models of the selected worker actually arrived. */
  const ready = !!worker && !!library && library.online && !error;
  /* Setup files read and write this computer's ComfyUI folders: only for a ComfyUI here, in the app opened here (rule 26). */
  const setupFiles = useSetupFile({ workspaceId: workspace.id, workerId, call, onInstalled: () => void load() });
  const canSetup = view === "models" && ready && !!worker && isLocalInstallation(worker) && ["127.0.0.1", "localhost", "[::1]"].includes(location.hostname);
  /** A partly read library is said in everyday words, and its code waits behind Details. */
  const libraryNote = library ? libraryProblem(library.issues, { address: worker?.origin }) : null;
  /** Broken, restarting or given up (the server's breaker and the worker's supervisor): said once, in the one problem place. */
  const health = workerHealth(worker);
  const healthNote = health?.tone === "warn" && <Notice priority={40} title={health.title} actions={<Button variant="secondary" disabled={busy} onClick={() => void load()}>Check again</Button>}>{health.text}</Notice>;

  /** An empty list is undone by the search that emptied it, or by one more read of the worker. */
  const emptyAction = needle && controls?.onClearQuery
    ? <Button variant="secondary" onClick={()=>controls?.onClearQuery?.()}>Clear search</Button>
    : <Button variant="secondary" disabled={busy} onClick={()=>void load()}>Check again</Button>;

  // Group loopback installations visually, but keep each worker and its own inventory selectable.
  const localInstallations = enabled.filter(isLocalInstallation);
  const groupedLocal = localInstallations.length > 1;
  const localChoice = localInstallations.find(candidate => candidate.id === workerId)
    ?? localInstallations.find(candidate => candidate.inventory?.online)
    ?? localInstallations[0];
  const workerStatus = (candidate: Worker) => candidate.id === workerId && library
    ? (library.online ? "ready" as const : "offline" as const)
    : candidate.inventory?.online === true ? "ready" as const : candidate.checked_at ? "offline" as const : "checking" as const;
  const localCard = groupedLocal && localChoice && <ModelOption
    key="this-computer"
    title="This computer"
    subtitle={localChoice.origin}
    status={workerStatus(localChoice)}
    selected={localInstallations.some(candidate => candidate.id === workerId)}
    onSelect={() => setWorkerId(localChoice.id)}
    detail={<Row label="Installation" display={localChoice.name} value={localChoice.id} options={localInstallations.map(candidate => ({value:candidate.id,label:`${candidate.name} · ${candidate.origin}`}))} onChange={setWorkerId} />}
  />;

  /** One worker choice, the same card on every view of this panel. */
  const workerChoice = <div className="cf-library__workers" role="radiogroup" aria-label="ComfyUI worker">
    {localCard}
    {enabled.filter(candidate => !groupedLocal || !isLocalInstallation(candidate)).map(candidate => <ModelOption
      key={candidate.id}
      title={candidate.name}
      subtitle={candidate.origin}
      status={workerStatus(candidate)}
      selected={candidate.id === workerId}
      onSelect={() => setWorkerId(candidate.id)}
    />)}
  </div>;

  function startWorker() {
    if (!worker) return;
    setError(null);
    void starter.start(worker.id).then(() => latestLoad.current());
  }
  async function checkWorker() {
    if (!worker) return;
    setTask("probe"); setError(null);
    try {
      const result = await call<{ inventory: { online?: boolean } }>(workspacePath(workspace.id, `workers/${worker.id}/probe`), "POST");
      if (result.inventory.online) await load();
      else setError({of: "check", raw: "ComfyUI is still starting. Wait a moment, then check again."});
    }
    catch (cause) { setError({of: "check", raw: (cause as Error).message}); }
    finally { setTask(""); }
  }

  /** Why the models are not here yet, and the one action that gets them (rule 36). */
  function notReadyState(): { title: string; text: string; action?: ReactNode; reading?: boolean } {
    if (beingSetUp) return { title: "CreativeField is being set up", text: "Your models appear here once setup is done.", action: <Button variant="secondary" onClick={showSetup}>See setup progress</Button> };
    const starting = startView(worker, starter, "This list fills by itself as soon as ComfyUI has finished loading.");
    if (starting) return { title: starting.title, text: starting.text, action: starting.button ? <Button variant="secondary" disabled={starting.button === "Starting…"} onClick={startWorker}>{starting.button}</Button> : undefined };
    if (!library) return { title: "Reading the ComfyUI library", text: "The selected worker is answering. Models and nodes appear as they arrive.", reading: true };
    // Its supervisor restarts it, or gave up: say that instead of asking the person to check the connection.
    if (health?.label === "Restarting") return { title: "ComfyUI is restarting", text: "Its supervisor starts it again by itself; models and nodes load as soon as it answers.", reading: true };
    if (health?.label === "Needs a restart") return { title: "ComfyUI is stopped", text: "Its supervisor stopped restarting it. Restart that computer or check its graphics driver, then start the supervisor again." };
    if (worker?.can_start) return { title: "ComfyUI is offline", text: "Start ComfyUI here; its models and nodes load as soon as it answers.", action: <Button variant="secondary" disabled={!!task} onClick={startWorker}>{"Start ComfyUI"}</Button> };
    return { title: "ComfyUI is not answering", text: "Check the connection; its models and nodes load as soon as the worker answers.", action: <Button variant="secondary" disabled={!!task} onClick={() => void checkWorker()}>{task === "probe" ? "Checking…" : "Check connection"}</Button> };
  }

  const bar = <Toolbar className="cf-library__bar">
    {library?.online && <SegmentedTabs quiet label="Library sections" value={filter} onChange={setFilter} items={libraryFilters} />}
    <div className="cf-library__end">
      {canSetup && <Button variant="secondary" onClick={() => setToolSet(true)}>Get the main tools</Button>}
      {canSetup && setupFiles.actions}
      {library && <StatusText tone={health?.tone ?? (library.online ? "ok" : "warn")}>{health?.label ?? (library.online ? "Online" : "Offline")}</StatusText>}
      {library && <InfoButton title="ComfyUI library details">
        <Meta parts={[`${library.nodes.length} nodes`, `${fileCount} models`, library.version ? `ComfyUI ${library.version}` : "Version unknown"]} />
        <Meta parts={[...(library.hardware?.devices.map(d=>`${d.name} · GPU memory ${gib(d.vramTotal)} total / ${gib(d.vramFree)} free`)??[]),`System RAM ${gib(library.hardware?.ramTotal)} total / ${gib(library.hardware?.ramFree)} free`]}/>
        <Meta parts={[library.storage?.app?`App data on ${library.storage.app.volume} · ${gib(library.storage.app.freeBytes)} free`:"App storage not reported",library.storage?.models?`Model volume ${library.storage.models.volume} · ${gib(library.storage.models.freeBytes)} free`:"Model storage location not reported by this worker"]}/>
        <p>{setup.guidance}</p>
        <p>Fun Camera's two diffusion weight files occupy 30.6 GB on disk, plus shared dependencies. File size is separate from RAM and GPU memory. Begin with a short trial; refresh this check after changing the setup.</p>
      </InfoButton>}
      {workerId && <IconButton label={busy ? "Reading the ComfyUI library" : "Refresh the ComfyUI library"} disabled={busy} onClick={() => void load()}><RefreshCw size={14} /></IconButton>}
    </div>
  </Toolbar>;

  /* Not ready yet: the worker choice and the reason sit together in the middle of the space,
     because with nothing loaded they are the whole screen. */
  if (!ready) {
    const state = notReadyState();
    /* What was pressed or read failed: named, with the action that repeats exactly that. */
    const failure = error && {
      read: { title: "The ComfyUI library did not load", again: load },
      check: { title: "ComfyUI is not ready yet", again: checkWorker },
    }[error.of];
    return <div className="cf-library">
      {bar}
      {healthNote}
      <div className="cf-library__stage">
        {!!enabled.length && workerChoice}
        {failure && error
          ? <ProblemCard title={failure.title} text={plainProblem(error.raw).text} details={error.raw} action={{ label: "Try again", onClick: failure.again, busy: busy || !!task }} />
          : !enabled.length && !beingSetUp
            ? <SetupEmpty viewer={workspace.role === "viewer"} admin={workspace.role === "admin"} onConnect={onWorkerSettings} then="Your models are listed here afterwards." />
            : <EmptyState icon={state.reading ? <SparkleLoader size="sm" /> : undefined} title={state.title} text={state.text} action={state.action} />}
      </div>
      {inspect && <Dialog open title={inspect.title} onClose={() => setInspect(null)}><Meta parts={inspect.parts} /></Dialog>}
    </div>;
  }

  return <div className="cf-library">
    {bar}
    {healthNote}
    {workerChoice}
    {library?.online && <>
      {/* A hardware tier is advice, not a failure: it stays a quiet hint (rule 30), and its full
          text is already behind the info button above. */}
      {view==="models"&&<Notice tone="info" title={setup.title}>{setup.guidance.split(". ")[0].replace(/\.$/,"")}.</Notice>}
      {view === "nodes" && nodes.length > visibleNodes.length && <Meta parts={[`Showing the first ${visibleNodes.length} of ${nodes.length} matching nodes. Search or pick a section to narrow the list.`]} />}

      <DropTarget wrap label="Drop a setup file" hint="Shows what it needs here before anything installs" disabled={!canSetup} busy={setupFiles.busy} className="cf-library__scroll"
        onFiles={files => { const file = files.find(isSetupFile); if (file) void setupFiles.read(file); }}>
        {view === "models" && !modelGroups.length && <EmptyState title="No models match" text={needle||filter!=="all"?"Clear the search or pick another section. Empty ComfyUI folders are hidden.":"This worker reports no models yet. Checking again re-reads the list; a model added to ComfyUI appears without a reload."} action={emptyAction} />}
        {view === "models" && modelGroups.map(group => <section className="cf-library__section" key={group.role.id}>
          <SectionHeader title={group.role.label} meta={<Meta parts={[countLabel(group.files.length, "file")]} />} end={<InfoButton title={group.role.label}><Meta parts={[group.role.purpose]} /></InfoButton>} />
          <TileGrid label={`${group.role.label} models`}>{group.files.map(entry => <ModelTile
            key={`${entry.folder}/${entry.file}`}
            icon={roleIcon(group.role)}
            roomy
            title={entry.file}
            text={entry.folder}
            onClick={() => setInspect({ title: entry.file, parts: [`Folder: ${entry.folder}`, `Role: ${group.role.label}`, group.role.purpose] })}
          />)}</TileGrid>
        </section>)}

        {view === "nodes" && !nodeGroups.length && <EmptyState title="No nodes match" text={needle||filter!=="all"?"Clear the search or pick another section.":"This worker reports no node classes yet. Checking again re-reads the list; custom nodes appear once ComfyUI has loaded them."} action={emptyAction} />}
        {view === "nodes" && visibleNodeGroups.map(group => <section className="cf-library__section" key={group.role.id}>
          <SectionHeader title={group.role.label} meta={<Meta parts={[`${countLabel(group.nodes.length, "node")}${nodes.length > visibleNodes.length ? " shown" : ""}`]} />} end={<InfoButton title={`Node role: ${group.role.label}`}><Meta parts={[group.role.purpose]} /></InfoButton>} />
          <TileGrid label={`${group.role.label} nodes`}>{group.nodes.map(node => <ModelTile
            key={node.name}
            icon={roleIcon(group.role)}
            roomy
            title={node.displayName || node.name}
            text={node.outputs.length ? node.outputs.join(", ") : node.name}
            onClick={() => setInspect({ title: node.displayName || node.name, parts: [`Node: ${node.name}`, `Category: ${node.category || "Other"}`, node.outputs.length ? `Outputs: ${node.outputs.join(", ")}` : "No outputs"] })}
          />)}</TileGrid>
        </section>)}
      </DropTarget>

      {!!library.issues.length && libraryNote && <Notice tone="info" title={libraryNote.title} actions={<Button variant="secondary" disabled={busy} onClick={() => void load()}>{busy ? "Checking…" : "Check again"}</Button>} details={libraryNote.details}>{libraryNote.text}</Notice>}
      {!!(emptyFolders || supportFiles) && <Meta parts={[...(emptyFolders ? [`${emptyFolders} empty folders hidden`] : []), ...(supportFiles ? [`${supportFiles} config and custom-node files hidden`] : [])]} />}
    </>}

    {toolSet && worker && <ToolSetDialog call={call} workspaceId={workspace.id} workerId={worker.id} onClose={() => setToolSet(false)}/>}
    {canSetup && setupFiles.overlay}
    {inspect && <Dialog open title={inspect.title} onClose={() => setInspect(null)}><Meta parts={inspect.parts} /></Dialog>}
  </div>;
}

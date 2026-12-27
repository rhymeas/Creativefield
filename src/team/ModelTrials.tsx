import { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw, Sparkles } from "lucide-react";
import { Button, ClampText, ConfirmDialog, EmptyState, IconButton, MediaCard, Meta, Notice, Row, SectionHeader, SparkleLoader, StatusText, Toolbar } from "../ds";
import { assetThumbUrl, assetUrl, type Call, type Worker, type Workspace } from "./api";
import { anyActive, filterCandidates, gb, loadTrials, removeTrial, startTrial, stopTrial, trialView, type ModelCandidate, type ModelTrial, type ModelTrials } from "./model-trials";
import { useSetupLine } from "./use-setup-running";
import { showSetup } from "./setup-running";

type Props = { workspace: Workspace; /** The ComfyUI installations on this computer; trials download onto one of them. */ workers: Worker[]; call: Call; query: string; onClearQuery?: () => void; onWorkerSettings?: () => void };

/** Try any model: a list of open models; Try downloads one, sets it up, makes one test
    picture and puts it first in its tasks. Remove takes it and its unshared files away again. */
export function ModelTrialsPanel({ workspace, workers, call, query, onClearQuery, onWorkerSettings }: Props) {
  const [workerId, setWorkerId] = useState(() => (workers.find(w => w.inventory?.online) ?? workers[0])?.id ?? "");
  const [data, setData] = useState<ModelTrials | null>(null);
  const [loadError, setLoadError] = useState(""), [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<{ title: string; text: string } | null>(null);
  const [pending, setPending] = useState(""), [confirm, setConfirm] = useState<ModelTrial | null>(null);
  const setup = useSetupLine();

  useEffect(() => { if (!workers.some(w => w.id === workerId)) setWorkerId((workers.find(w => w.inventory?.online) ?? workers[0])?.id ?? ""); }, [workers, workerId]);

  const load = useCallback(async () => {
    if (!workerId) return;
    setBusy(true);
    try { setData(await loadTrials(call, workspace.id, workerId)); setLoadError(""); }
    catch (cause) { setLoadError((cause as Error).message); }
    finally { setBusy(false); }
  }, [call, workspace.id, workerId]);
  useEffect(() => { setData(null); void load(); }, [load]);

  const trials = useMemo(() => (data?.trials ?? []).filter(t => t.workerId === workerId), [data, workerId]);
  // Poll every second while a trial moves; a finished or failed one is left alone.
  const moving = anyActive(trials);
  useEffect(() => {
    if (!moving) return;
    const timer = window.setTimeout(() => void load(), 1000);
    return () => window.clearTimeout(timer);
  }, [moving, data, load]);

  async function act(name: string, run: () => Promise<ModelTrial>, title: string) {
    setPending(name); setActionError(null);
    try { await run(); await load(); }
    catch (cause) { setActionError({ title, text: (cause as Error).message }); }
    finally { setPending(""); }
  }
  const tryModel = (name: string) => act(name, () => startTrial(call, workspace.id, name, workerId), "The trial did not start");
  const stop = (name: string) => act(name, () => stopTrial(call, workspace.id, name), "The download did not stop");
  const remove = (trial: ModelTrial) => { setConfirm(null); void act(trial.name, () => removeTrial(call, workspace.id, trial.name), "The model was not removed"); };

  const candidates = data?.candidates ?? [];
  const byName = useMemo(() => new Map(candidates.map(c => [c.name, c])), [candidates]);
  const tried = new Set(trials.map(t => t.name));
  const shown = filterCandidates(candidates.filter(c => !tried.has(c.name)), query);

  const workerPicker = workers.length > 1 && <Row label="ComfyUI" value={workerId} onChange={setWorkerId}
    display={workers.find(w => w.id === workerId)?.name} options={workers.map(w => ({ value: w.id, label: `${w.name} · ${w.origin}` }))} />;
  const bar = <Toolbar className="cf-library__bar">
    {workerPicker}
    <div className="cf-library__end">
      {workerId && <IconButton label={busy ? "Reading the model list" : "Refresh the model list"} disabled={busy} onClick={() => void load()}><RefreshCw size={14} /></IconButton>}
    </div>
  </Toolbar>;

  const problems = <>
    {loadError && <Notice priority={40} title="The model list did not load" details={loadError} actions={<Button variant="secondary" disabled={busy} onClick={() => void load()}>{busy ? "Retrying…" : "Try again"}</Button>}>The models to try come from the ComfyUI on this computer. Try again reads the list once more.</Notice>}
    {actionError && <Notice priority={35} title={actionError.title} actions={<Button variant="secondary" onClick={() => setActionError(null)}>Close</Button>}>{actionError.text}</Notice>}
  </>;

  if (!workers.length && setup) return <div className="cf-library">
    <div className="cf-library__stage"><EmptyState icon={<Sparkles size={18} />} title="CreativeField is being set up" text="Models to try appear here once setup is done." action={<Button variant="secondary" onClick={showSetup}>See setup progress</Button>} /></div>
  </div>;

  if (!workers.length) return <div className="cf-library">
    <div className="cf-library__stage"><EmptyState icon={<Sparkles size={18} />} title="No ComfyUI on this computer" text="Trials download onto a ComfyUI on this computer. Add it in the worker settings; the list then appears here." action={onWorkerSettings ? <Button variant="secondary" onClick={onWorkerSettings}>Open worker settings</Button> : undefined} /></div>
  </div>;

  if (!data) return <div className="cf-library">
    {bar}{problems}
    {!loadError && <div className="cf-library__stage"><EmptyState icon={<SparkleLoader size="sm" />} title="Reading the models to try" text="The list comes from the ComfyUI on this computer." /></div>}
  </div>;

  const trialCard = (trial: ModelTrial) => {
    const view = trialView(trial), candidate = byName.get(trial.name), busyHere = pending === trial.name;
    const picture = view.showTest && trial.testAssetId
      ? <img src={assetThumbUrl(workspace.id, trial.testAssetId)} data-preview-src={assetUrl(workspace.id, trial.testAssetId)} alt={`Test picture of ${trial.title}`} />
      : candidate?.thumbnail ? <img src={candidate.thumbnail} alt="" loading="lazy" /> : <Sparkles size={20} />;
    return <MediaCard key={trial.name} media={picture} title={trial.title}
      meta={<><StatusText tone={view.tone}>{view.label}</StatusText>{view.detail && (trial.state === "failed" ? <ClampText quiet text={view.detail} lines={2} title={trial.title} /> : <Meta>{view.detail}</Meta>)}</>}
      actions={view.actions.length ? <>
        {view.actions.includes("retry") && <Button variant="secondary" disabled={busyHere} onClick={() => void tryModel(trial.name)}>Try again</Button>}
        {view.actions.includes("stop") && <Button variant="secondary" disabled={busyHere} onClick={() => void stop(trial.name)}>Stop</Button>}
        {view.actions.includes("remove") && <Button variant="secondary" disabled={busyHere} onClick={() => setConfirm(trial)}>Remove</Button>}
      </> : undefined} />;
  };
  const candidateCard = (c: ModelCandidate) => <MediaCard key={c.name}
    media={c.thumbnail ? <img src={c.thumbnail} alt="" loading="lazy" /> : <Sparkles size={20} />}
    title={c.title}
    meta={<><Meta parts={[c.installed ? "Already on this computer" : c.bytes > 0 && gb(c.bytes)]} />{c.description && <ClampText quiet text={c.description} lines={1} title={c.title} />}</>}
    actions={<Button variant="secondary" disabled={!!pending} onClick={() => void tryModel(c.name)}>{pending === c.name ? "Starting…" : "Try"}</Button>} />;

  return <div className="cf-library">
    {bar}{problems}
    <div className="cf-library__scroll">
      {!!trials.length && <section className="cf-library__section">
        <SectionHeader title="Your trials" />
        <div className="ds-grid">{trials.map(trialCard)}</div>
      </section>}
      <section className="cf-library__section">
        <SectionHeader title="Models to try" meta={<Meta parts={[`${shown.length} ${shown.length === 1 ? "model" : "models"}`]} />} />
        {shown.length
          ? <div className="ds-grid">{shown.map(candidateCard)}</div>
          : <EmptyState plain title="No models match" text={query.trim() ? "Clear the search to see every model." : "This ComfyUI lists no open models to try yet."} action={query.trim() && onClearQuery ? <Button variant="secondary" onClick={onClearQuery}>Clear search</Button> : <Button variant="secondary" disabled={busy} onClick={() => void load()}>Check again</Button>} />}
      </section>
    </div>
    <ConfirmDialog open={!!confirm} title={`Remove ${confirm?.title ?? "this model"}?`} text="Deletes the model and its downloaded files that no other model uses. Trying it again downloads them once more." confirmLabel="Remove" onConfirm={() => confirm && remove(confirm)} onCancel={() => setConfirm(null)} />
  </div>;
}

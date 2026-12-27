import {assetUrl,request,uploadAsset} from "../../team/api";
/*
 * The shot popup from the reference studio: a rectangular wireframe still of
 * the shot, its facts, and the arrow that records the grey-block clip and hands
 * it to Make it real (or points at Models when that flow is not set up here).
 */
import {useState} from "react";
import {ArrowRight, Sparkles} from "lucide-react";
import {Button, ClampText, Dialog, Meta} from "../../ds";
import type {Shot} from "../score/schema";
import type {FilmStudioSession} from "../session";
import {downloadBlob} from "../download";
import {filmProblem, FilmProblemNotice, type FilmProblem} from "../FilmProblem";
import {uploadBlockoutClip} from "./handoff";
import {createShotRenderer, renderShotClipFrames} from "./shot-capture";
import {useRecreateMedia} from "../../team/recreate";

/** The look pass (LATER-2335): MiniMax H3 Image redraws a shot still as a polished studio previs, layout kept. */
const STUDIO_LOOK_PROMPT = "Render Picture 1 as a polished studio previs photograph. Keep every block, ramp and cylinder, the positions and poses of the figures, the camera angle and the framing exactly. Smooth matte light-grey set pieces with softly rounded edges on a mid-grey floor, a dark seamless studio cyclorama, one soft overhead softbox light with soft contact shadows and a gentle falloff into darkness. Every figure is the cube-headed character from Picture 2: glossy yellow rounded cube head with the embossed CF letters, black Creative Field hoodie, black shorts, white gloves and glossy black shoes. Photoreal 3D render. No text or labels.";
import {compileShotDirection} from "../../capabilities/shot-direction";
import {shotBrief} from "../shot-brief";

const shotNumber = (value: number) => `#${String(value).padStart(2, "0")}`;

export function ShotActionsDialog({session, shot, still, onClose}: {session: FilmStudioSession; shot: Shot; still?: string; onClose: () => void}) {
  const [busy, setBusy] = useState("");
  const [problem, setProblem] = useState<FilmProblem | null>(null);
  const camera = shot.camera;
  const recreateMedia = useRecreateMedia();

  /** Render the shot's middle frame in the studio look and open MiniMax H3 Image edit with it and Squarehead. */
  const studioLook = async () => {
    try {
      setProblem(null);
      setBusy("Rendering the shot still");
      const shotIndex = session.score.shots.findIndex((entry) => entry.id === shot.id);
      const set = session.analysisGeometries.find((geometry) => geometry.shotIndex === shotIndex)?.set;
      const renderer = createShotRenderer(session.score, 1536, {look: "handoff", set});
      let png: string;
      try {
        png = renderer.still(shot.startSec + Math.max(0.02, (shot.endSec - shot.startSec) / 2));
      } finally {
        renderer.dispose();
      }
      // The page policy blocks fetch() of data: and blob: URLs, so the still is uploaded here and handed on by its
      // asset address, which the tool takes as a file already in the project.
      const workspace = session.workspace, project = session.project;
      if (!workspace || !project) throw new Error("Choose a project first.");
      const bytes = Uint8Array.from(atob(png.split(",")[1] ?? ""), (character) => character.charCodeAt(0));
      const name = `${session.score.id}-shot-${String(shot.shotNumber).padStart(2, "0")}-studio.png`;
      const asset = await uploadAsset(request,workspace.id,project.id,new File([bytes],name,{type:"image/png"}));
      const stillUrl = assetUrl(workspace.id,asset.id);
      const open = recreateMedia({
        capabilityId: "minimax-h3-image-edit",
        inputs: {
          source_image: {src: stillUrl, name},
          reference_image: {src: "/examples/tiles/model3d.webp", name: "squarehead.webp"},
        },
        controls: {prompt: STUDIO_LOOK_PROMPT, aspect_ratio: "Same as Picture 1", megapixels: 4},
      });
      if (!open) throw new Error("MiniMax H3 Image is not on this computer yet. Add it under Models.");
      setBusy("Opening MiniMax H3 Image");
      await open();
      onClose();
    } catch (reason) {
      setProblem(filmProblem("The studio look was not opened", reason, () => void studioLook()));
    } finally {
      setBusy("");
    }
  };

  const saveStill = () => {
    if (!still) return;
    const [, data] = still.split(",");
    if (!data) return;
    const bytes = Uint8Array.from(atob(data), (character) => character.charCodeAt(0));
    downloadBlob(new Blob([bytes], {type: "image/png"}), `${session.score.id}-shot-${String(shot.shotNumber).padStart(2, "0")}.png`);
  };

  /** Render the shot at exact frame times and let the server encode it to an MP4 asset. */
  const renderClip = async (): Promise<{assetId: string; name: string}> => {
    const workspace = session.workspace;
    if (!workspace) throw new Error("Choose a project first.");
    setBusy("Rendering the shot at 24 fps");
    // The handoff look plus this shot's rebuilt set: the clip a video model reads must show the place
    // and make camera travel visible, not the studio's dark diorama with its marks.
    const shotIndex = session.score.shots.findIndex((entry) => entry.id === shot.id);
    const set = session.analysisGeometries.find((geometry) => geometry.shotIndex === shotIndex)?.set;
    const clip = await renderShotClipFrames(session.score, shot.id, {fps: 24, width: 1280, maxFrames: 180, maxDurationSec: 6, look: "handoff", set});
    setBusy(`Encoding ${clip.frames.length} frames`);
    const name = `${session.score.id}-shot-${String(shot.shotNumber).padStart(2, "0")}-${clip.fps}fps.mp4`;
    const asset = await uploadBlockoutClip(workspace.id, session.project?.id, {frames: clip.frames, fps: clip.fps, name});
    return {assetId: asset.id, name};
  };

  const makeReal = async () => {
    if (!session.sendToVideo) return;
    setProblem(null);
    try {
      const {assetId} = await renderClip();
      setBusy("Preparing the video input");
      // The shared shot direction: camera move, lens and who stands where, read from the score.
      session.sendToVideo(assetId, {prompt: compileShotDirection(shotBrief(session.score, shot, {sound: true})), aspectRatio: session.score.aspectRatio});
      onClose();
    } catch (reason) {
      setProblem(filmProblem("The clip was not handed over", reason, () => void makeReal()));
    } finally {
      setBusy("");
    }
  };

  const downloadClip = async () => {
    const workspace = session.workspace;
    if (!workspace) {
      setProblem(filmProblem("The clip was not downloaded", "Choose a project first."));
      return;
    }
    setProblem(null);
    try {
      const {assetId, name} = await renderClip();
      setBusy("Downloading the clip");
      const response = await fetch(`/api/v1/workspaces/${encodeURIComponent(workspace.id)}/assets/${encodeURIComponent(assetId)}/content`, {credentials: "same-origin"});
      if (!response.ok) throw new Error(`Request failed (${response.status})`);
      downloadBlob(await response.blob(), name);
    } catch (reason) {
      setProblem(filmProblem("The clip was not downloaded", reason, () => void downloadClip()));
    } finally {
      setBusy("");
    }
  };

  return (
    <Dialog
      open
      wide
      title={`${shotNumber(shot.shotNumber)} ${shot.label}`}
      onClose={busy ? () => undefined : onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={!!busy}>Cancel</Button>
          <Button variant="secondary" onClick={() => void downloadClip()} disabled={!!busy}>Download MP4</Button>
          <Button variant="secondary" onClick={saveStill} disabled={!!busy || !still}>Save still</Button>
          <Button variant="secondary" onClick={() => void studioLook()} disabled={!!busy}><Sparkles size={14} />Studio look</Button>
          {session.sendToVideo ? (
            <Button variant="primary" onClick={() => void makeReal()} disabled={!!busy}>
              <ArrowRight size={14} />
              {busy || "Make it real"}
            </Button>
          ) : (
            <Button variant="secondary" onClick={() => { location.hash = "#catalogue"; }}>Open Models</Button>
          )}
        </>
      }
    >
      <div className="fs-shotactions">
        {still ? <img className="fs-shotactions__still" src={still} alt="Grey-block still of this shot, framed by its camera" /> : <Meta>This shot could not be rendered as a still.</Meta>}
        <Meta parts={[
          shotNumber(shot.shotNumber),
          `${(shot.endSec - shot.startSec).toFixed(1)} s`,
          camera ? `${Math.round(camera.end.lensMm)}mm` : "baseline camera",
          camera?.maneuver?.toUpperCase() ?? "",
          camera?.dof ? `DoF ${camera.dof}` : "",
          camera?.focus || camera?.focusStart ? "focus set" : "",
        ]} />
        {shot.description ? <ClampText text={shot.description} lines={3} /> : null}
        {session.sendToVideo ? (
          <Meta>The grey-block clip is rendered at 24 fps from exact frame times and encoded to MP4. Download it, or open it in Make it real with character, prop and location references.</Meta>
        ) : (
          <Meta>No Grey-block-to-video workflow is ready on this computer. Download the 24 fps MP4 here, or set up the H3 previs workflow in Models to render a shot from it.</Meta>
        )}
        {busy ? <Meta>{busy}…</Meta> : null}
        <FilmProblemNotice problem={problem} />
      </div>
    </Dialog>
  );
}

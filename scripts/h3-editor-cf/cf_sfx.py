"""CreativeField: generate synchronized 48 kHz sound effects (SFX) for a Film Studio clip via HunyuanVideo-Foley."""
import asyncio
import copy
import json
import os
import shutil
import uuid

HERE = os.path.dirname(os.path.abspath(__file__))
PLACES = (
    os.path.join(HERE, "editor", "cf-workflows", "clip-sfx-hunyuan-foley.json"),
    os.path.join(HERE, "..", "..", "native-workflows", "clip-sfx-hunyuan-foley", "template.api.json"),
)
STALL_SECONDS = 600.0


def workflow_template():
    for path in PLACES:
        if os.path.isfile(path):
            with open(path, encoding="utf-8") as handle:
                return json.load(handle)
    raise FileNotFoundError("clip-sfx-hunyuan-foley.json template is missing")


def build_graph(video_filename, prompt="", negative_prompt="noisy, harsh, distorted", steps=25, cfg_scale=4.5, seed=42):
    """Build the ComfyUI API graph for HunyuanVideo-Foley from the shared native-workflows template."""
    graph = copy.deepcopy(workflow_template())
    graph["1"]["inputs"]["file"] = str(video_filename)
    sampler = graph["7"]["inputs"]
    sampler["prompt"] = str(prompt or "")
    sampler["negative_prompt"] = str(negative_prompt or "noisy, harsh, distorted")
    sampler["steps"] = int(steps)
    sampler["cfg_scale"] = float(cfg_scale)
    sampler["seed"] = int(seed)
    return graph


def free_lane(sounds, start, frames, max_lanes=4):
    """Pick the lowest sound lane (0..max_lanes-1) that does not overlap [start, start + frames), else 0."""
    entries = sounds or []
    end = int(start) + max(1, int(frames))
    for lane in range(max_lanes):
        busy = False
        for sound in entries:
            if int(sound.get("lane", 0)) != lane:
                continue
            s_start = int(sound.get("start", 0))
            s_frames = int(sound.get("frames") or max(1, round(float(sound.get("seconds", 0)) * 24)))
            if s_start < end and s_start + s_frames > int(start):
                busy = True
                break
        if not busy:
            return lane
    return 0


def first_audio_output(entry):
    outputs = (entry or {}).get("outputs") or {}
    node_out = outputs.get("8") or next(iter(outputs.values()), {})
    for value in (node_out or {}).values():
        if isinstance(value, list):
            for item in value:
                if isinstance(item, dict) and item.get("filename"):
                    return item
    return None


def _item_for_clip(data, clip_id, item_id=None):
    timeline = data.get("timeline") or []
    if item_id:
        for item in timeline:
            if item.get("id") == item_id and item.get("clip") == clip_id:
                return item
    for item in sorted(timeline, key=lambda entry: int(entry.get("start", 0))):
        if item.get("clip") == clip_id:
            return item
    return None


async def _prepare_clip_input(api, store, source, item, take, input_path):
    fps = float(store.FPS)
    in_f = int(item.get("in") or 0) if item else 0
    take_frames = int(take.get("frames") or 0)
    out_f = int(item.get("out") or take_frames) if item else take_frames
    speed = float((item or {}).get("speed") or 1.0)
    if speed <= 0:
        speed = 1.0
    untrimmed = in_f == 0 and (take_frames <= 0 or out_f >= take_frames) and abs(speed - 1.0) <= 1e-4
    if untrimmed and source.lower().endswith(".mp4"):
        await asyncio.to_thread(shutil.copyfile, source, input_path)
        return
    start_s = max(0.0, in_f / fps)
    src_dur = max(0.25, (max(in_f + 1, out_f) - in_f) / fps)
    args = ["ffmpeg", "-y", "-v", "error", "-ss", "%.3f" % start_s, "-t", "%.3f" % src_dur, "-i", source]
    if abs(speed - 1.0) > 1e-4:
        args += ["-vf", "setpts=(PTS-STARTPTS)/%.5f" % speed]
    args += ["-c:v", "libx264", "-preset", "ultrafast", "-crf", "18", "-an", input_path]
    await api.run(args)


async def generate_clip_sfx(api, store, folder, body):
    """Run HunyuanVideo-Foley on a rendered timeline clip and place the generated SFX on a free sound lane."""
    import folder_paths

    data = api.read_project(folder)
    clip = store.find_clip(data, body.get("clip"))
    if clip is None:
        raise ValueError("choose a clip of this project")
    take = store.active_take(clip)
    if not take:
        raise ValueError("%s has no render yet" % (clip.get("name") or "This clip"))
    item = _item_for_clip(data, clip["id"], body.get("item"))
    start = int(item.get("start", 0)) if item else 0
    source = api.output_path(take.get("subfolder"), take["file"])
    if not os.path.isfile(source):
        raise ValueError("the clip's video file is missing")

    input_name = "cf-sfx-%s.mp4" % uuid.uuid4().hex[:12]
    input_path = os.path.join(folder_paths.get_input_directory(), input_name)
    os.makedirs(os.path.dirname(input_path), exist_ok=True)
    try:
        await _prepare_clip_input(api, store, source, item, take, input_path)
        prompt = body.get("prompt")
        if prompt is None:
            prompt = clip.get("sound") or ""
        graph = build_graph(
            input_name,
            prompt=prompt,
            negative_prompt=body.get("negative_prompt") or "noisy, harsh, distorted",
            steps=int(body.get("steps") or 25),
            cfg_scale=float(body.get("cfg_scale") or 4.5),
            seed=int(body.get("seed") if body.get("seed") is not None else 42),
        )
        prompt_id = await api.queue_prompt(graph, body.get("client"))
        loop = asyncio.get_running_loop()
        until = loop.time() + STALL_SECONDS
        out_file = None
        while loop.time() < until:
            await asyncio.sleep(1.0)
            status, hist = await api.comfy("GET", "/history/" + prompt_id)
            entry = (hist or {}).get(prompt_id) if status == 200 else None
            if not entry:
                continue
            state = entry.get("status") or {}
            if state.get("status_str") == "error":
                raise ValueError("SFX generation failed on ComfyUI")
            out_file = first_audio_output(entry)
            if out_file:
                break
            if state.get("completed"):
                raise ValueError("SFX generation finished without an audio output")
        if not out_file:
            raise ValueError("SFX generation timed out after %d minutes" % int(STALL_SECONDS // 60))

        src_audio = api.output_path(out_file.get("subfolder"), out_file["filename"])
        ext = os.path.splitext(src_audio)[1].lower() or ".flac"
        target, asset = api.asset_target(folder, ext)
        await asyncio.to_thread(shutil.copyfile, src_audio, target)
        peaks_path = os.path.splitext(target)[0] + ".peaks.json"
        values = await api.make_peaks(target, peaks_path)
        if not values:
            if os.path.exists(target):
                os.remove(target)
            raise ValueError("generated SFX produced no readable audio")
        seconds = round(len(values) / float(store.FPS), 4)
        frames = max(1, int(round(seconds * float(store.FPS))))
        label = ("SFX: %s" % (clip.get("name") or "Clip"))[:80]

        async with api.lock(folder):
            work = copy.deepcopy(api.read_project(folder))
            lane = free_lane(work.get("sounds"), start, frames)
            sound = store.add_sound(work, asset, seconds, {"name": label, "start": start, "lane": lane, "gain": 1.0})
            api.commit(folder, work, "clip sfx", body.get("client"))
        return {"sound": sound, "asset": asset, "seconds": seconds, "start": start, "lane": lane, "revision": work["revision"], "project": work}
    finally:
        if os.path.exists(input_path):
            try:
                os.remove(input_path)
            except OSError:
                pass

/* 1080p, the medium rung of the one video ladder (native-workflows/video-tiers.json deliver, user 2026-12-07): the
   2K redraw of the draft, scaled down as a video right before it is written. The redraw is the engine's own ("hd-upscale");
   this only puts one scale step between the finished frames and the video they become, so every engine and every
   surface (Create Video, chat, Canvas) gets the same 1080p from one place (graph-builders.ts applyGraphBuilder).
   "area" averages the pixels each output pixel covers: the cleanest way down, and it runs in about a second. */
import type {ApiGraph} from "../workflow/build";
import {deliverSize, finishSize, hdFinishScale} from "./finish-size";

/** Puts the scale-down before every video the graph saves. The 2K size comes from the draft's size (the video node's
 *  own size is unknown until it runs), so the caller passes the draft's width and height. */
export function deliverAt(graph: ApiGraph, draft: {width: number; height: number}): ApiGraph {
  const drawn = finishSize(draft.width, draft.height, hdFinishScale(draft.width, draft.height));
  const size = deliverSize(drawn.width, drawn.height);
  const videos = Object.values(graph).filter(node => node.class_type === "SaveVideo")
    .map(save => save.inputs.video).filter((link): link is [string, number] => Array.isArray(link) && typeof link[0] === "string");
  if (!videos.length) throw new Error("1080p needs a graph that saves a video");
  for (const [id] of videos) {
    const video = graph[id];
    if (video?.class_type !== "CreateVideo" || !Array.isArray(video.inputs.images)) throw new Error(`1080p cannot find the frames of video ${id}`);
    const step = `deliver:${id}`;
    graph[step] = {class_type: "ImageScale", inputs: {image: video.inputs.images, upscale_method: "area", width: size.width, height: size.height, crop: "disabled"}};
    video.inputs.images = [step, 0];
  }
  return graph;
}

/* New view (user 2026-12-07): the views are the block's key choice, so they sit on the card, and one press makes four
   different views by default, from a picture, a clip or a 3D card. Picture: the image editor of the "image.views" task
   (MiniMax H3 Image) told to turn the camera round the subject (VIEW_MOVES), with up to three more pictures of the same
   subject as references; a pack made for angles (presets) uses its own presets. 3D card: four or eight rendered views
   (MODEL_VIEW_SETS). Clip: four frames across it, each redrawn sharp and large (clip-views.ts). */
import type {CapabilityManifestV2} from "../../capabilities/types";
import type {BlockItem,MediaItem} from "./board";

export type ViewCount="one"|"four"|"eight";
type ViewPreset={id:string;title:string;values:Record<string,unknown>};

/** Camera moves an image editor follows. The first four are the default set: each was a real new view of the lamp on
 *  MiniMax H3 Image (runs 911ead3f, cf7f2577, e7c4c956, 66b2bf5e). A 45° turn barely moved (c14c6228), and back-left
 *  barely left the back and copied a wired back view (7e44793e), so both are only a single view's choice.
 *  Sides are named by where the front points in the picture: "its right side" and "its left side" both put a sneaker's
 *  toe on the left (whose left?). Proven on Fibo 2 Edit, 2026-12-26: toe right, then toe left. The back names where the
 *  front points too: without it the same seed gave a sneaker and a car their front again (car add70b56, fixed 037bdce4). */
export const VIEW_MOVES:ReadonlyArray<{id:string;title:string;move:string}>=[
  {id:"front",title:"Front",move:"Move the camera so it looks at the subject straight from the front: a frontal view, its front facing the camera."},
  {id:"right-side",title:"Right side",move:"Turn the camera 90 degrees around the subject so its front points to the right edge of the picture: a pure side view in profile."},
  {id:"back",title:"Back",move:"Turn the camera 180 degrees around the subject so its front points away from the camera: a view from directly behind it, showing only its back side."},
  {id:"left-side",title:"Left side",move:"Turn the camera 90 degrees around the subject so its front points to the left edge of the picture: a pure side view in profile."},
  {id:"back-left",title:"Back left",move:"Turn the camera 135 degrees around the subject: a three-quarter view from behind, its front pointing away from the camera and toward the left edge of the picture."},
  {id:"from-above",title:"From above",move:"Raise the camera well above the subject and look down at it: a high-angle view from above."},
];
const KEEP="Show the same single subject from the picture: the same shape, proportions, materials, colours and details. Keep the picture's background and light. The whole subject in frame, centred, at the same size.";
/** With more pictures wired, they show the same subject from other sides, and the prompt says so BEFORE the camera move.
 *  Lamp + its back view, 2026-12-07: with the reference sentence after the move, side views copied the reference's
 *  straight-back angle (left side d5a8e4b6, back-left 7e44793e); led by it, the same seed made a real left side
 *  (5c7d26ad), while the move as the last sentence copied the back again (7b3756c0). */
const REFERENCES=(count:number)=>`Picture 1 is the subject. ${count===2?"Picture 2 shows":`Pictures 2 to ${count} show`} the same subject from another side: use ${count===2?"it":"them"} only for details picture 1 does not show.`;

/** The views a model offers: an angles pack's own presets, or the camera moves for an image editor. */
export function viewChoices(manifest:Pick<CapabilityManifestV2,"presets">|undefined,pictures=1):ViewPreset[]{
  if(!manifest)return [];
  if(manifest.presets.length)return manifest.presets.map(preset=>({id:preset.id,title:preset.title,values:preset.values}));
  return VIEW_MOVES.map(view=>({id:view.id,title:view.title,values:{prompt:`${pictures>1?`${REFERENCES(pictures)} `:""}${view.move} ${KEEP}`}}));
}
/** Angles that read as four different views, in an angles pack's preset names or the camera moves. Qwen's high angle
    shrank and bent the lamp in the proof run (82c0ec78), so no high angle is in a default four. */
const SPREAD=["left-45","right-45","high","low","front-left-quarter","front","right-side","back","back-left-quarter","left-side"];

/** How many views the block makes. A block saved with one chosen view (before 2026-12-07) keeps making that one. */
export function viewCount(block:Pick<BlockItem,"params">,inputs:readonly Pick<MediaItem,"kind">[]):ViewCount{
  const set=block.params.views;
  if(inputs.some(item=>item.kind==="model"))return set==="eight"?"eight":"four";
  if(inputs.some(item=>item.kind==="video"))return "four";
  return set==="one"||set==="four"?set:block.params.view?"one":"four";
}
/** The choices the card offers for its inputs. */
export function viewCounts(inputs:readonly Pick<MediaItem,"kind">[]):ViewCount[]{
  return inputs.some(item=>item.kind==="model")?["four","eight"]:inputs.some(item=>item.kind==="video")?["four"]:["four","one"];
}
/** The views a picture's press makes: the chosen one, or four spread around the subject. */
export function viewPresets(block:Pick<BlockItem,"params">,manifest:Pick<CapabilityManifestV2,"presets">,inputs:readonly Pick<MediaItem,"kind">[]):ViewPreset[]{
  const choices=viewChoices(manifest,inputs.filter(item=>item.kind==="image").length);
  if(viewCount(block,inputs)==="one")return [choices.find(p=>p.id===block.params.view)??choices[0]].filter(Boolean);
  const spread=SPREAD.map(id=>choices.find(p=>p.id===id)).filter((p):p is ViewPreset=>!!p).slice(0,4);
  return spread.length>=4?spread:choices.slice(0,4);
}

/** A turnaround of a 3D element: the camera path a clay clip follows through the chosen views. The clip
 *  starts at the picture's own viewpoint (azimuth 0, eye level), so its first frame matches the picture the person or
 *  thing comes from; it eases to each view and holds there a few frames, and `marks` names the frame to take as that
 *  view's picture once Grey-block to video has turned the clay into the real subject. Pure, tested. */
export type TurnPose={azimuth:number;elevation:number};
export type TurnView={id:string;label:string;azimuth:number;elevation:number};

export function turnaroundPath(views:readonly TurnView[],{fps=24,legFrames=14,holdFrames=6}={}){
  const poses:TurnPose[]=[],marks:Array<{id:string;label:string;frame:number}>=[];
  const hold=(pose:TurnPose)=>{for(let i=0;i<holdFrames;i++)poses.push(pose);};
  let from:TurnPose={azimuth:0,elevation:0};hold(from);
  for(const view of views){
    for(let i=1;i<=legFrames;i++){const t=.5-.5*Math.cos(Math.PI*i/legFrames);poses.push({azimuth:from.azimuth+(view.azimuth-from.azimuth)*t,elevation:from.elevation+(view.elevation-from.elevation)*t});}
    const to={azimuth:view.azimuth,elevation:view.elevation};
    marks.push({id:view.id,label:view.label,frame:poses.length+Math.floor(holdFrames/2)});hold(to);from=to;
  }
  return {poses,marks,fps,seconds:poses.length/fps};
}

/** The words Grey-block to video gets for a turnaround: its own structured prompt (the manifest's format), with the
 *  grey clay standing for one subject and a plain white studio instead of a built place. Proven on a person shown in
 *  profile (2026-12-01): she turns to the camera with her face, cap and jacket kept. */
export const TURN_NOTE=`subject_definitions:
<Video 1> is a grey clay turntable clip of one subject; its camera path, framing and timing define the shot.
<Subject 1> is the subject shown in <Picture 1>, with exactly its look: shape, materials and colours, and if it is a person the same face, hair, body and clothes.
summary:
[video editing + reference generation] The target video is <Video 1> with the grey clay replaced by <Subject 1>, photographed for real.
retention_analysis:
<Video 1> (camera and pose): partially_preserved - the camera path, framing, timing and the subject's pose, outline, size and screen position are kept exactly; the grey clay surface becomes the real subject.
<Subject 1>: fully_preserved - every visible detail of <Picture 1> is retained.
detailed_description:
Photoreal turnaround in a plain, evenly lit white studio with a soft shadow under the subject. Keep the camera of <Video 1> exactly: its move, lens and angle. No cuts, no other people or objects, no text.
overall_soundscape:
Quiet room tone.
non_diegetic_music:
N/A`;

import {fieldNote} from "./field-note";

export default fieldNote({
  slug: "a-frame-to-keep",
  kind: "Guide",
  title: "Choose the right frame before you change the light",
  lead: "A half-second can change the pose. We follow one character from a saved set of angles to a seated frame, a night edit and a sound pass.",
  alt: "A character in a yellow jacket appears from different angles, sits down and is relit with a lamp.",
  caption: "The footage comes from earlier CreativeField sessions. The short uses an original score. The longer demonstration includes the generated footsteps.",
  blocks: [
    {kind: "heading",text: "Put the most useful angles first"},
    {kind: "text",text: "A saved character can hold up to sixteen pictures. Create character images passes the first three into the edit in their saved order. Put the clearest views first. A face seen from the side often tells the next shot more than a second near-identical front view."},
    {kind: "quote",label: "Try this prompt",text: "Keep her seated pose, the camera and the chair. Make it night with a single warm lamp beside her."},
    {kind: "heading",text: "Pause after the movement"},
    {kind: "text",text: "In our chair shot, her knees overlap halfway down and read as crossed legs. Once she settles back, the pose becomes clear. Pause there and use Modify on the visible frame. Ask for one change in the lighting and compare the face and the position of her hands."},
    {kind: "heading",text: "Listen to the original clip"},
    {kind: "text",text: "Use Clip SFX on the moving clip. Ask for steps on concrete, a soft chair creak and quiet room tone. Listen for the creak at the moment she takes her weight off her feet. You can keep the same image edit while trying a different sound."},
    {kind: "links",items: [{href: "#home/journal/views-frames-sound",label: "Watch the longer film with generated sound"},{href: "#home/journal/characters",label: "Build a reusable character"},{href: "#home/journal/slim-materials",label: "How well does moss hold the shape of headphones?"}]},
  ],
});

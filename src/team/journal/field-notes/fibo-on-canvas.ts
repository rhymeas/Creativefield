import {fieldNote} from "./field-note";

export default fieldNote({
  slug: "fibo-on-canvas",
  kind: "Case study",
  title: "A copper speaker without a new room",
  lead: "Fibo 2.0 changes a black speaker to brushed copper. A second example removes a tram. The two edits call for different kinds of inspection.",
  alt: "A moving divider compares the original speaker with the copper result. Two street images show the tram removal.",
  caption: "Both examples come from actual Canvas edits. The divider compares cropped screenshots of the two results.",
  blocks: [
    {kind: "heading",text: "Describe the part that changes"},
    {kind: "text",text: "On the Canvas card, choose Modify. Name the speaker body first and ask for brushed copper. Then name what should stay. In the example, the window remains on the right and the shelf edge keeps its angle. A bright highlight belongs on the copper, while a new highlight on the wall would be a clue to check the edit."},
    {kind: "quote",label: "Try this prompt",text: "Make the speaker body brushed copper. Keep the shelf, wall, lighting and camera position the same."},
    {kind: "heading",text: "What four bits changed"},
    {kind: "text",text: "Fibo’s picture network and its text model now use four-bit weights in this setup. Model files for the edit dropped from 23.0 to 17.9 GB. The create path went from 13.3 to 8.5 GB. The edit still has a separate prompt writer. The first run at a new size can also spend time compiling."},
    {kind: "heading",text: "Try the opposite edit"},
    {kind: "text",text: "Remove the tram from a street photograph. Compare the tracks, shopfront and reflections where the tram used to be. That area has to be reconstructed, so inspect it before using the result as the starting point for a moving shot."},
    {kind: "links",items: [{href: "#home/journal/local-image-model-bakeoff",label: "Compare five everyday image tasks"},{href: "#home/journal/h3-image-lite",label: "The paper bag test for H3 Image Lite"}]},
  ],
});

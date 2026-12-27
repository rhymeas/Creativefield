/* The tools whose models the Film Studio films with, by role: the H3 tool that makes the clips and the H3 tool that
   draws first frames. They come from the catalogue pack that holds them, told apart by what each one makes, so the
   order in a pack cannot swap them. */
import modelCatalog from "../../engine/model-catalog.json";
import type {CapabilityManifestV2} from "./types";

export type FilmTools={film?:CapabilityManifestV2;picture?:CapabilityManifestV2};

const makes=(type:"video"|"image")=>(manifest:CapabilityManifestV2)=>manifest.promptStyle==="h3"&&manifest.outputs.some(output=>output.type===type);

export function filmTools(manifests:readonly CapabilityManifestV2[]):FilmTools{
  let best:FilmTools={},score=0;
  for(const pack of modelCatalog.packs){
    const members=((pack.workflows as Record<string,string[]>).S??[]).flatMap(id=>manifests.filter(manifest=>manifest.id===id));
    const film=members.find(makes("video")),picture=members.find(makes("image"));
    // A pack with an H3 picture tool is the one made for the studio; a plain video pack has none.
    const found=(picture?2:0)+(film?1:0);
    if(found>score){best={film,picture};score=found;}
  }
  return best;
}

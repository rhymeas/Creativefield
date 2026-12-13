import {BoundedCache} from "../src/bounded-cache";
import type {GeometryEvidence} from "./analysis-geometry";

/** Diagnostic snapshots only. Rendered files and saved analysis remain independent. */
export const lastGeometryEvidence=new BoundedCache<string,Array<{shotIndex:number;evidence:GeometryEvidence}>>(16);

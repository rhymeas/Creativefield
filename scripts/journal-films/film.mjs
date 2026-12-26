// Draws, checks and signs for one film: npm run journal:film -- <slug>
import {films,readGuides} from "./edition.mjs";
import {refresh} from "./refresh.mjs";
if(!process.argv[2])throw Error("Usage: npm run journal:film -- <slug>");
await refresh(films(readGuides().filter(g=>g.slug===process.argv[2])),true,process.argv[2]);

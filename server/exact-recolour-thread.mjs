/* Thread entry for exact-recolour-paint.ts. A thread does not get tsx from "--import tsx" on Node 22, so this plain
   module loads the TypeScript part itself. */
import {parentPort,workerData} from "node:worker_threads";
import {tsImport} from "tsx/esm/api";

const {paintExactColour}=await tsImport("./exact-recolour-paint.ts",import.meta.url);
parentPort.postMessage(await paintExactColour(workerData));

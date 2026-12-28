// The desktop app's entry: the compile cache first, then the shell (scripts/compile-cache.mjs; after T3 Code, MIT).
import * as nodeModule from "node:module";
import { enableCompileCache } from "../scripts/compile-cache.mjs";

enableCompileCache();
await import("./main.mjs");
// Written now: the app ends with app.exit, not always by itself.
nodeModule.flushCompileCache?.();

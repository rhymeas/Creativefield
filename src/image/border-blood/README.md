# Full-resolution mask borders

The part worker loads the local WebAssembly module while the image is being
analysed. The guide filter keeps the double precision sliding sums and float32 intermediate buffers from ../part-clean.ts. The ordered watershed, narrow-feature protection and subpixel
coverage mirror the full-resolution call to snapEdge in ../part-edge.ts.
Keep neighbour order, thresholds and floating point evaluation identical.
Independent masks can run in parallel. Flood neighbours within a mask must
observe FIFO order even for equal gradients.

Rebuild here with Blood 0.0.28 (de7e0ab5, standard store b6a0044a) and
LLVM 19 wasm-ld.

    blood build border.root --target wasm32-unknown-unknown --emit cdylib --release --opt 3 -o border.wasm

Version the module alongside its source. Application builds need no Blood
installation. Run npx vitest run test/part-blood.test.ts test/part-edge.test.ts
from the repository root and compare full masks before changing either path.

Each worker shares one bounded private arena between the colour solve and contour flood. The colour weights view is consumed synchronously before the arena is reused. A pending module, an unsupported
image, an unseeded flood, a full frontier or a failed operation leaves the
input intact for the TypeScript implementation. Worker retirement frees its
WebAssembly memory. No image data leaves the browser for refinement.

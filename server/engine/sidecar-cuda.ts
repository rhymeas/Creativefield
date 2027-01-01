/** CPU and GPU wheels both own the onnxruntime namespace. Never install one
 * over the other. Only the sidecar reads this ABI- and version-specific copy. */
import {execFile} from "node:child_process";
import {existsSync} from "node:fs";
import {mkdir, mkdtemp, rename} from "node:fs/promises";
import path from "node:path";
import {promisify} from "node:util";
import {installRequirements, isLink, readStamp} from "./own-packs";
import {removeTree} from "../../scripts/remove-folder.mjs";

const run = promisify(execFile);
const probe = `import importlib.util,sys
if not importlib.util.find_spec("onnxruntime"): sys.exit(0)
import onnxruntime as ort
if "CUDAExecutionProvider" in ort.get_available_providers(): sys.exit(0)
if not importlib.util.find_spec("torch"): sys.exit(0)
from torch.version import cuda
if cuda and cuda.startswith("13."): print(sys.implementation.cache_tag)`;
const verify = `import os,sys
sys.path.insert(0,sys.argv[1])
import onnxruntime as ort
if not os.path.samefile(os.path.dirname(ort.__file__),os.path.join(sys.argv[1],"onnxruntime")): sys.exit(1)
if ort.__version__ != sys.argv[2] or "CUDAExecutionProvider" not in ort.get_available_providers(): sys.exit(1)`;

export async function installSidecarCuda(dir: string, pin: string, tool: Parameters<typeof installRequirements>[1]) {
  if (!/^onnxruntime-gpu==\d+\.\d+\.\d+$/.test(pin) || readStamp(dir)?.cudaRuntime !== pin || isLink(dir)) return;
  if (process.platform !== "win32" && process.platform !== "linux") return;
  const options = {timeout: 60_000, windowsHide: true, env: tool.env ?? process.env};
  const {stdout} = await run(tool.python, ["-I", "-c", probe], options);
  const abi = stdout.trim();
  if (!/^cpython-\d+$/.test(abi)) return;
  const parent = dir + ".cuda.disabled";
  if (isLink(parent)) return;
  const target = path.join(parent, abi + "-" + pin);
  if (existsSync(target)) return;
  await mkdir(parent, {recursive: true});
  const staging = await mkdtemp(path.join(parent, "install-"));
  try {
    await installRequirements([], tool, {target: staging, pin});
    await run(tool.python, ["-I", "-c", verify, staging, pin.split("==")[1]], options);
    await rename(staging, target);
  } finally {
    await removeTree(staging);
  }
}

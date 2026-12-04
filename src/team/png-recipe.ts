/** Zero-dependency O(n) PNG tEXt / uncompressed iTXt recipe extractor for ComfyUI and CreativeField exports. */
export type PngRecipe = {
  prompt: string;
  seed?: number;
  width?: number;
  height?: number;
  aspectRatio?: string;
  capabilityId?: string;
};

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function readU32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  );
}

function decodeLatin1OrUtf8(bytes: Uint8Array, utf8: boolean): string {
  return new TextDecoder(utf8 ? "utf-8" : "latin1", { fatal: false }).decode(bytes);
}

function parsePngChunks(bytes: Uint8Array): Record<string, string> {
  if (bytes.length < 8) return {};
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== PNG_SIG[i]) return {};
  }
  const out: Record<string, string> = {};
  let pos = 8;
  while (pos + 12 <= bytes.length) {
    const length = readU32BE(bytes, pos);
    const type = String.fromCharCode(bytes[pos + 4], bytes[pos + 5], bytes[pos + 6], bytes[pos + 7]);
    const dataStart = pos + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > bytes.length) break;
    const chunk = bytes.subarray(dataStart, dataEnd);
    if (type === "tEXt") {
      const nul = chunk.indexOf(0);
      if (nul > 0) {
        const key = decodeLatin1OrUtf8(chunk.subarray(0, nul), false);
        const val = decodeLatin1OrUtf8(chunk.subarray(nul + 1), false);
        out[key] = val;
      }
    } else if (type === "iTXt") {
      const nul1 = chunk.indexOf(0);
      if (nul1 > 0 && nul1 + 3 < chunk.length) {
        const key = decodeLatin1OrUtf8(chunk.subarray(0, nul1), true);
        const compFlag = chunk[nul1 + 1];
        if (compFlag === 0) {
          const nul2 = chunk.indexOf(0, nul1 + 3);
          const nul3 = nul2 >= 0 ? chunk.indexOf(0, nul2 + 1) : -1;
          if (nul3 >= 0) {
            out[key] = decodeLatin1OrUtf8(chunk.subarray(nul3 + 1), true);
          }
        }
      }
    } else if (type === "IEND") {
      break;
    }
    pos = dataEnd + 4;
  }
  return out;
}

function closestAspectRatio(width?: number, height?: number): string | undefined {
  if (!width || !height || width <= 0 || height <= 0) return undefined;
  const r = width / height;
  const presets: Array<[string, number]> = [
    ["1:1", 1],
    ["4:3", 4 / 3],
    ["3:4", 3 / 4],
    ["3:2", 3 / 2],
    ["2:3", 2 / 3],
    ["16:9", 16 / 9],
    ["9:16", 9 / 16],
    ["21:9", 21 / 9],
  ];
  let best: [string, number] | undefined;
  for (const entry of presets) {
    const err = Math.abs(Math.log(r / entry[1]));
    if (!best || err < best[1]) best = [entry[0], err];
  }
  return best && best[1] < 0.08 ? best[0] : undefined;
}

type PromptNode = { class_type?: string; inputs?: Record<string, unknown> };

function resolveStringInput(
  graph: Record<string, PromptNode>,
  value: unknown,
  depth = 0,
): string | undefined {
  if (depth > 8) return undefined;
  if (typeof value === "string") return value.trim() || undefined;
  if (Array.isArray(value) && typeof value[0] === "string") {
    const node = graph[value[0]];
    if (!node?.inputs) return undefined;
    if ("on_true" in node.inputs || "on_false" in node.inputs) {
      const preferred = node.inputs.switch === true ? node.inputs.on_true : node.inputs.on_false;
      const resolved = resolveStringInput(graph, preferred, depth + 1);
      if (resolved) return resolved;
      const fallback = node.inputs.switch === true ? node.inputs.on_false : node.inputs.on_true;
      return resolveStringInput(graph, fallback, depth + 1);
    }
    for (const k of ["text", "string", "value", "prompt", "source"]) {
      const resolved = resolveStringInput(graph, node.inputs[k], depth + 1);
      if (resolved) return resolved;
    }
  }
  return undefined;
}

export function readPngRecipe(bytes: Uint8Array): PngRecipe | null {
  const chunks = parsePngChunks(bytes);
  if (!Object.keys(chunks).length) return null;

  // Prefer structured CreativeField metadata if present.
  if (chunks.creativefield) {
    try {
      const parsed = JSON.parse(chunks.creativefield) as Partial<PngRecipe>;
      if (typeof parsed.prompt === "string" && parsed.prompt.trim()) {
        return {
          prompt: parsed.prompt.trim(),
          ...(typeof parsed.seed === "number" ? { seed: parsed.seed } : {}),
          ...(typeof parsed.width === "number" ? { width: parsed.width } : {}),
          ...(typeof parsed.height === "number" ? { height: parsed.height } : {}),
          ...(typeof parsed.aspectRatio === "string" ? { aspectRatio: parsed.aspectRatio } : {}),
          ...(typeof parsed.capabilityId === "string" ? { capabilityId: parsed.capabilityId } : {}),
        };
      }
    } catch {
      // fall back to ComfyUI prompt graph
    }
  }

  const rawPrompt = chunks.prompt ?? chunks.workflow_api;
  if (!rawPrompt) return null;
  let graph: Record<string, PromptNode>;
  try {
    graph = JSON.parse(rawPrompt) as Record<string, PromptNode>;
  } catch {
    return null;
  }
  if (!graph || typeof graph !== "object") return null;

  const negativeIds = new Set<string>();
  let positivePrompt = "";
  let seed: number | undefined;
  let width: number | undefined;
  let height: number | undefined;
  let explicitAspect: string | undefined;

  // Identify nodes wired into a sampler's `negative` port so negative prompts aren't chosen over positives.
  for (const node of Object.values(graph)) {
    const neg = node?.inputs?.negative;
    if (Array.isArray(neg) && typeof neg[0] === "string") negativeIds.add(neg[0]);
    const pos = node?.inputs?.positive;
    if (Array.isArray(pos) && typeof pos[0] === "string" && !positivePrompt) {
      const resolved = resolveStringInput(graph, pos);
      if (resolved) positivePrompt = resolved;
    }
    const rawSeed = node?.inputs?.seed ?? node?.inputs?.noise_seed;
    if (typeof rawSeed === "number" && Number.isFinite(rawSeed) && seed === undefined) {
      seed = rawSeed;
    }
    const w = node?.inputs?.width;
    const h = node?.inputs?.height;
    if (typeof w === "number" && typeof h === "number" && w >= 64 && h >= 64 && width === undefined) {
      width = w;
      height = h;
    }
    if (!explicitAspect && typeof node?.inputs?.aspect_ratio === "string") {
      const m = /\b(\d+:\d+)\b/.exec(node.inputs.aspect_ratio);
      if (m) explicitAspect = m[1];
    }
  }

  if (!positivePrompt) {
    for (const [id, node] of Object.entries(graph)) {
      if (negativeIds.has(id) || !node?.inputs) continue;
      if (/CLIPTextEncode|Prompt|String|Text|Conditioning/i.test(node.class_type ?? "")) {
        for (const k of ["prompt", "text", "string", "value"]) {
          const text = resolveStringInput(graph, node.inputs[k]);
          if (text && !/blurry|worst quality|low quality|ugly|deformed/i.test(text)) {
            positivePrompt = text;
            break;
          }
        }
      }
      if (positivePrompt) break;
    }
  }

  if (!positivePrompt) return null;
  const aspectRatio = closestAspectRatio(width, height) ?? explicitAspect;
  return {
    prompt: positivePrompt,
    ...(seed !== undefined ? { seed } : {}),
    ...(width !== undefined ? { width } : {}),
    ...(height !== undefined ? { height } : {}),
    ...(aspectRatio ? { aspectRatio } : {}),
  };
}

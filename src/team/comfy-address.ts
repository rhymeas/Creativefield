/** A typed ComfyUI address as it is tried: "127.0.0.1:8188" or "localhost:8188" get http:// in front. */
export function comfyAddress(typed: string) {
  const address = typed.trim();
  return !address || /^[a-z][a-z0-9+.-]*:\/\//i.test(address) ? address : `http://${address}`;
}

/** All files on the clipboard, named so generic screenshots can be told apart in the Library. */
export function clipboardFiles(data: DataTransfer | null): File[] {
  if (!data) return [];
  const direct = Array.from(data.files ?? []);
  const raws = direct.length ? direct : Array.from(data.items ?? []).filter((i) => i.kind === "file").map((i) => i.getAsFile()).filter((f): f is File => !!f);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  return raws.map((raw, index) => {
    if (raw.name && raw.name !== "image.png") return raw;
    const ext = raw.type.split("/")[1]?.replace("jpeg", "jpg") || "bin";
    const suffix = raws.length > 1 ? `-${index + 1}` : "";
    return new File([raw], `pasted-${stamp}${suffix}.${ext}`, { type: raw.type });
  });
}

/** The first file on the clipboard, named so it can be told apart in the Library. */
export function clipboardFile(data: DataTransfer | null): File | null {
  return clipboardFiles(data)[0] ?? null;
}

import {MediaPickerDialog} from "../../ds";
import {assetUrl,type Asset} from "../../team/api";

export function EditorAssetPicker({title="Add image", open, assets, workspace, canEdit, onFile, onClose, onPick }: {title?:string; open: boolean; assets: Asset[]; workspace: string; canEdit: boolean; onFile: (file: File | null) => void; onClose: () => void; onPick: (asset: Asset) => void }) {
  /* The shared picker (MediaPickerDialog): this device is the first tile, the project's pictures follow. */
  return <MediaPickerDialog open={open} title={title} onClose={onClose} disabled={!canEdit}
    items={assets.map((asset) => ({ id: asset.id, src: assetUrl(workspace, asset.id), label: asset.name }))}
    onPick={(id) => { const asset = assets.find((item) => item.id === id); if (asset) onPick(asset); }}
    upload={canEdit ? { accept: title === "Reference image" ? "image/*" : "image/*,.psd,.psb", kinds: ["image"], onFile } : undefined} />;
}

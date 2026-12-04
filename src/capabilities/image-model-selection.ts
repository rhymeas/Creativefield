/** Workflows exposed as image models under the current product model selection.
 * IDs retain their existing names even when a workflow uses FLUX 3 weights. */
const IMAGE_MODEL_WORKFLOWS=new Set([
  'flux2-klein-t2i','flux2-klein-edit','flux2-klein-angles','flux2-klein-relight',
  'qwen-image-21-t2i','qwen-image-21-edit','qwen-image-21-angles','fibo2-t2i','fibo2-edit','ming-image-t2i',
  'minimax-h3-image-t2i','minimax-h3-image-edit',
]);

export function isSelectedImageModel(id:string):boolean { return IMAGE_MODEL_WORKFLOWS.has(id); }

/** A pack whose own manifest role puts it in an image task of the Create tool (for example a model one computer adds
 *  from a local workflow folder): it joins the image pickers like the selected models, after them. */
export const createsImages=(manifest:{role?:{tool:string;task:string}}):boolean=>manifest.role?.tool==="create"&&manifest.role.task.startsWith("image.");

/** Reference picture slots after Picture 1 (or a video's start picture), in order. Each model takes as many as its
 *  manifest declares, and code that fills slots only fills the ones a manifest has (`referencePortsOf`). One list for
 *  every surface.
 *  MiniMax H3 image and video take eight pictures in all. The user wants no cap ("why restricting", 2026-12-14), and the
 *  core nodes allow 100 and 9, but the 32B text model reads every picture at a 1024 px short edge: on a 24 GB card
 *  8 pictures ran (114 s, 23.7 GB peak) and 10 hung the graphics card (nvlddmkm 153, worker restarted). Add slots here
 *  and in the manifests only after a run proves them on the card that will run them. */
export const REFERENCE_PORTS = ["reference_image", "reference_image_2", "reference_image_3", "reference_image_4", "reference_image_5", "reference_image_6", "reference_image_7"] as const;

/** Picture 1 and its references: the most pictures one run takes. */
export const PICTURE_PORTS = ["source_image", ...REFERENCE_PORTS] as const;

export const MAX_PICTURES = PICTURE_PORTS.length;

/** The reference slots a manifest offers, in order. */
export const referencePortsOf = (ports: readonly string[]) => REFERENCE_PORTS.filter(port => ports.includes(port));

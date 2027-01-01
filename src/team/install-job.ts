/* One install as the server reports it. Its own file: the server reads it too, and must not load any screen. */
/** The capability id of an example film's download, before its own id (server/film-demos.ts says the same). */
export const FILM_DEMO="film-demo:";
export type ModelPermissionNeed={page:string;model:string};

/** The server's install job (server/model-install.ts). */
export type InstallJob={capabilityId:string;workerId:string;title:string;state:"installing"|"restart"|"restarting"|"done"|"failed"|"stopped";error?:string;
  items:{kind:"model"|"node"|"demo";name:string;bytes:number;done:number;state:"queued"|"working"|"done"|"failed";error?:string}[];
  /** Bytes per second over the last 10 s, while known. */
  rate?:number;
  /** Tools that download after this one. */
  after?:number;
  /** Installs that wait for this one, then start by themselves. */
  waiting?:{capabilityId:string;workerId:string;title?:string}[];
  /** Earlier jobs that still need the person, kept while others download. */
  earlier?:InstallJob[];
  /** Failed because its ComfyUI was removed. */
  gone?:boolean;
  /** The files are there; smaller copies are being made for this computer. */
  preparing?:boolean;
  /** The model's maker asks for a free sign-in first (ModelPermission.tsx). */
  permission?:ModelPermissionNeed};

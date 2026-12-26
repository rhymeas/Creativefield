/* The person's own Hugging Face permission, for the few models whose publisher asks for a (free) sign-in.
     none --token typed in the permission step, accepted by Hugging Face--> saved (encrypted with this computer's
     MASTER_KEY in the app's home folder; never sent back to the browser, never logged)
   HF_TOKEN in the environment wins. The token only ever goes to huggingface.co. */
import {existsSync, mkdirSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import path from "node:path";
import {decryptProviderSecret, encryptProviderSecret} from "./crypto";
import {homePath} from "./paths";

const CONTEXT = {workspaceId: "this-computer", providerId: "huggingface"};
const file = () => homePath("huggingface-permission.json");
let key: Buffer | undefined;
/** The server hands over its master key once at start; without it nothing is saved or read. */
export const useHubKey = (masterKey: Buffer) => { key = masterKey; };

export function hubToken(): string | undefined {
  if (process.env.HF_TOKEN) return process.env.HF_TOKEN;
  if (!key || !existsSync(file())) return undefined;
  try { return decryptProviderSecret((JSON.parse(readFileSync(file(), "utf8")) as {token: string}).token, key, CONTEXT); }
  catch { return undefined; }
}

export function forgetHubToken() { rmSync(file(), {force: true}); }

/** Headers for a request to `url`: the token goes only to Hugging Face itself over HTTPS; fetch drops it on a redirect
    to another host. */
export function hubHeaders(url: string): Record<string, string> {
  const headers: Record<string, string> = {"user-agent": "CreativeField"}, target = new URL(url), token = hubToken();
  if (token && target.protocol === "https:" && target.hostname === "huggingface.co") headers.authorization = `Bearer ${token}`;
  return headers;
}

/** Checks the token with Hugging Face, then saves it. Throws a sentence for the person. */
export async function saveHubToken(token: string, fetchImpl: typeof fetch = fetch) {
  if (!key) throw new Error("The permission cannot be saved on this computer.");
  const answer = await fetchImpl("https://huggingface.co/api/whoami-v2", {headers: {"user-agent": "CreativeField", authorization: `Bearer ${token}`}, signal: AbortSignal.timeout(15_000)})
    .catch(() => { throw new Error("Hugging Face did not answer. Check the internet connection, then try again."); });
  if (answer.status === 401 || answer.status === 403) throw new Error("Hugging Face does not know this access key. Copy it again, including the start \"hf_\".");
  if (!answer.ok) throw new Error("Hugging Face is having trouble right now. Try again in a few minutes.");
  mkdirSync(path.dirname(file()), {recursive: true});
  writeFileSync(file(), JSON.stringify({token: encryptProviderSecret(token, key, CONTEXT)}), {mode: 0o600});
}

/** The model's own page, where its publisher asks for the permission: https://huggingface.co/<owner>/<model>. */
export function hubPage(url: string): string | undefined {
  const target = new URL(url), [owner, model] = target.pathname.split("/").filter(Boolean);
  return target.hostname === "huggingface.co" && owner && model ? `https://huggingface.co/${owner}/${model}` : undefined;
}

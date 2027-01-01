/** Use on my phone: the pairing code, held in memory, and the paired phones, stored with hashed cookies.
 *  A code is 128 random bits, lasts five minutes and works once. Five wrong codes from one address shut that address
 *  out until the person makes a new one on the computer; nobody else and not the code itself is affected, so a
 *  stranger on the Wi-Fi cannot lock the owner out. A phone that was not used for 30 days is no longer paired. */
import type { Pool } from "pg";
import { generateOpaqueToken, hashToken, matchesTokenHash, newId } from "./crypto";
import type { Network } from "./lan-address";

export const CODE_TTL_MS = 5 * 60_000, MAX_WRONG_CODES = 5, DEVICE_IDLE_DAYS = 30;

export type ClaimResult = "ok" | "wrong" | "expired" | "used" | "locked";
/** none: no code made · waiting: on screen, not used · expired · paired: a phone used it. "locked" is per sender. */
export type CodeState = "none" | "waiting" | "expired" | "paired";

export class PairingCode {
  private current?: { hash: string; expires: number; used: boolean };
  /** Wrong codes per sender address, since the current code was made. */
  private readonly wrong = new Map<string, number>();
  constructor(private readonly now: () => number = Date.now) {}
  make(): { code: string; expires: number } {
    const code = generateOpaqueToken(16), expires = this.now() + CODE_TTL_MS;
    this.current = { hash: hashToken(code), expires, used: false };
    this.wrong.clear();
    return { code, expires };
  }
  /** Synchronous on purpose: two requests with the same code can never both get "ok". */
  claim(code: string, from: string): ClaimResult {
    const pairing = this.current;
    if (!pairing) return "expired";
    const wrong = this.wrong.get(from) ?? 0;
    if (wrong >= MAX_WRONG_CODES) return "locked";
    if (!matchesTokenHash(code, pairing.hash)) {
      this.wrong.set(from, wrong + 1);
      return wrong + 1 >= MAX_WRONG_CODES ? "locked" : "wrong";
    }
    if (pairing.used) return "used";
    if (this.now() >= pairing.expires) return "expired";
    pairing.used = true;
    return "ok";
  }
  state(): CodeState {
    const pairing = this.current;
    if (!pairing) return "none";
    if (pairing.used) return "paired";
    return this.now() >= pairing.expires ? "expired" : "waiting";
  }
  clear(): void { this.current = undefined; this.wrong.clear(); }
}

export type DoorOwner = { workspaceId: string; userId: string; /** Where it was turned on. */ network?: Omit<Network, "address"> | null };
export type Device = { id: string; workspaceId: string; userId: string };

export async function doorOwner(pool: Pool): Promise<DoorOwner | undefined> {
  const row = (await pool.query("SELECT workspace_id,user_id,network FROM phone_door")).rows[0];
  return row ? { workspaceId: row.workspace_id, userId: row.user_id, network: row.network } : undefined;
}
/** Turning it on again notes the network the computer is on now. */
export async function turnDoorOn(pool: Pool, owner: DoorOwner, network?: Network): Promise<void> {
  const { address: _, ...noted } = network ?? { address: "" };
  await pool.query("INSERT INTO phone_door(workspace_id,user_id,network) VALUES($1,$2,$3) ON CONFLICT (workspace_id) DO UPDATE SET user_id=excluded.user_id,network=excluded.network",
    [owner.workspaceId, owner.userId, network ? JSON.stringify(noted) : null]);
}
/** Off ends every phone's session: the devices go with the row. */
export async function turnDoorOff(pool: Pool): Promise<void> { await pool.query("DELETE FROM phone_door"); }

export async function addDevice(pool: Pool, owner: DoorOwner, name: string, address: string): Promise<{ id: string; token: string }> {
  const id = newId(), token = generateOpaqueToken();
  await pool.query("INSERT INTO phone_devices(id,workspace_id,user_id,name,token_hash,address) VALUES($1,$2,$3,$4,$5,$6)", [id, owner.workspaceId, owner.userId, name, hashToken(token), address]);
  return { id, token };
}

/** The paired phone behind this cookie, only while the door is on, it was used in the last 30 days and its person
 *  still belongs to the workspace. Using it counts, noted at most once a minute. */
export async function deviceFor(pool: Pool, token: string): Promise<Device | undefined> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return undefined;
  const hash = hashToken(token);
  await pool.query("DELETE FROM phone_devices WHERE token_hash=$1 AND last_used_at<=now()-($2 * interval '1 day')", [hash, DEVICE_IDLE_DAYS]);
  const row = (await pool.query(`SELECT d.id,d.workspace_id,d.user_id,d.last_used_at<now()-interval '1 minute' AS stale FROM phone_devices d
    JOIN memberships m ON m.workspace_id=d.workspace_id AND m.user_id=d.user_id WHERE d.token_hash=$1 AND d.role='viewer'`, [hash])).rows[0];
  if (!row) return undefined;
  if (row.stale) await pool.query("UPDATE phone_devices SET last_used_at=now() WHERE id=$1", [row.id]);
  return { id: row.id, workspaceId: row.workspace_id, userId: row.user_id };
}

export type ListedDevice = { id: string; name: string; address: string; createdAt: string; lastUsedAt: string };
export async function listDevices(pool: Pool, workspaceId: string): Promise<ListedDevice[]> {
  await pool.query("DELETE FROM phone_devices WHERE last_used_at<=now()-($1 * interval '1 day')", [DEVICE_IDLE_DAYS]);
  return (await pool.query(`SELECT id,name,address,created_at AS "createdAt",last_used_at AS "lastUsedAt" FROM phone_devices WHERE workspace_id=$1 ORDER BY created_at,id`, [workspaceId])).rows;
}
export async function removeDevice(pool: Pool, workspaceId: string, id: string): Promise<boolean> {
  return !!(await pool.query("DELETE FROM phone_devices WHERE workspace_id=$1 AND id=$2", [workspaceId, id])).rowCount;
}

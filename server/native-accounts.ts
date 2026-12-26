/* CreativeField accounts on the app's own database: email and password, no paid service (, states in DOC-3751).
   There is no mail service, so an address is only a sign-in name. It stays marked unverified, and nothing here or in
   oauth-direct.ts treats it as proof of who somebody is. The recovery code takes the place of the reset mail. */
import type {Pool, PoolClient} from "pg";
import {GUEST_DOMAIN, HttpError, insertGuest, type Principal} from "./auth";
import {historyEvent} from "./account-profile";
import {hashPassword, hashToken, matchesTokenHash, newRecoveryCode, outdatedPasswordHash, plainRecoveryCode, verifyPasswordEvenly} from "./crypto";
import {supabaseAuthConfig} from "./accounts";
import {transaction} from "./db";
import {count} from "./telemetry";

/** On for every hosted guest site; CREATIVEFIELD_ACCOUNTS=off removes sign-up and sign-in. */
export const nativeAccounts = (env: NodeJS.ProcessEnv = process.env) => env.CREATIVEFIELD_ACCOUNTS?.trim().toLowerCase() !== "off";
/** Supabase, where an operator configured it, keeps new email accounts; accounts made here still sign in. */
export const accountMode = (): "native" | "supabase" | undefined => supabaseAuthConfig() ? "supabase" : nativeAccounts() ? "native" : undefined;

export const PASSWORD_MIN = 12, PASSWORD_MAX = 256;
const WRONG = "Email or password is incorrect";
const WRONG_CODE = "Email or recovery code is incorrect";

/** Length is what counts; only the passwords somebody tries first are refused. */
export function checkNewPassword(password: string, email: string): void {
  if ([...password].length < PASSWORD_MIN) throw new HttpError(400, `Use at least ${PASSWORD_MIN} characters. Three or four words work well.`);
  if (password.length > PASSWORD_MAX) throw new HttpError(400, `Use at most ${PASSWORD_MAX} characters.`);
  const plain = password.toLowerCase(), name = email.split("@")[0];
  if (new Set(plain).size < 5 || plain === email || (name.length >= 4 && plain.replaceAll(name, "").length < 6) || /^(password|passwort|creativefield|qwerty|1234567890)[\d!.]*$/.test(plain))
    throw new HttpError(400, "This password is easy to guess. Three or four unrelated words work well.");
}

export type NewAccount = {user: Principal; recoveryCode: string};

/** Turns the visitor's guest into an account in place, so its workspace and work stay. Without a guest it starts an
 *  empty one. An address that is taken gets one answer that names no provider and no owner. */
export async function signUp(pool: Pool, current: Principal | undefined, email: string, password: string): Promise<NewAccount> {
  if (current?.account) throw new HttpError(409, "You are already signed in. Sign out first to make another account.");
  if (email.endsWith(GUEST_DOMAIN)) throw new HttpError(400, "Choose a personal email address.");
  checkNewPassword(password, email);
  const passwordHash = await hashPassword(password), recoveryCode = newRecoveryCode();
  try {
    const user = await transaction(pool, async client => {
      const guest = current?.email.endsWith(GUEST_DOMAIN) ? current : await insertGuest(client);
      const claimed = await claimGuest(client, guest, email, false);
      await client.query("UPDATE users SET password_hash=$2,password_set_at=now(),recovery_hash=$3 WHERE id=$1", [claimed.id, passwordHash, hashToken(plainRecoveryCode(recoveryCode))]);
      await historyEvent(client, claimed.id, "linked");
      await count(client, "web", "signup", "email");
      return claimed;
    });
    return {user, recoveryCode};
  } catch (error) {
    if ((error as {code?: string}).code === "23505") throw new HttpError(409, "An account cannot be made with this email. If it is yours, sign in or use your recovery code.");
    throw error;
  }
}

/** The one place a guest becomes an account. Its old sessions end: the caller makes a new one. */
export async function claimGuest(client: PoolClient, guest: Principal, email: string, verified: boolean, contact?: string): Promise<Principal> {
  const row = (await client.query(`UPDATE users SET email=$2,contact_email=$3,linked_at=now(),email_verified_at=CASE WHEN $4 THEN now() END
    WHERE id=$1 AND linked_at IS NULL AND email LIKE $5 RETURNING id,COALESCE(contact_email,email) AS email`, [guest.id, email, contact ?? null, verified, `%${GUEST_DOMAIN}`])).rows[0];
  if (!row) throw new HttpError(409, "Open CreativeField again, then sign in.");
  await client.query("DELETE FROM sessions WHERE user_id=$1", [guest.id]);
  return {...row, account: true};
}

type Row = {id: string; email: string; password_hash: string; recovery_hash: string | null; usable: boolean};
async function byEmail(pool: Pool, email: string): Promise<Row | undefined> {
  return (await pool.query("SELECT id,COALESCE(contact_email,email) AS email,password_hash,recovery_hash,(password_set_at IS NOT NULL AND linked_at IS NOT NULL) AS usable FROM users WHERE email=$1", [email])).rows[0];
}

/** The account behind this email and password, or undefined. Takes as long either way. */
export async function checkSignIn(pool: Pool, email: string, password: string): Promise<Principal | undefined> {
  const row = await byEmail(pool, email);
  if (!await verifyPasswordEvenly(password, row?.usable ? row.password_hash : undefined) || !row) return undefined;
  if (outdatedPasswordHash(row.password_hash)) await pool.query("UPDATE users SET password_hash=$2 WHERE id=$1 AND password_hash=$3", [row.id, await hashPassword(password), row.password_hash]);
  return {id: row.id, email: row.email, account: true};
}
export const wrongSignIn = () => new HttpError(401, WRONG);

/** Email, recovery code and a new password: every session ends and the used code is replaced. */
export async function recover(pool: Pool, email: string, code: string, password: string): Promise<NewAccount> {
  checkNewPassword(password, email);
  const row = await byEmail(pool, email), plain = plainRecoveryCode(code);
  const right = matchesTokenHash(plain, row?.usable ? row.recovery_hash : undefined);
  /* The slow hash runs for a wrong code too, so the answer time does not tell a right one from a wrong one. */
  const passwordHash = await hashPassword(password);
  if (!right || !row) throw new HttpError(401, WRONG_CODE);
  const recoveryCode = newRecoveryCode();
  await transaction(pool, async client => {
    const used = await client.query("UPDATE users SET password_hash=$2,password_set_at=now(),recovery_hash=$3 WHERE id=$1 AND recovery_hash=$4", [row.id, passwordHash, hashToken(plainRecoveryCode(recoveryCode)), hashToken(plain)]);
    if (!used.rowCount) throw new HttpError(401, WRONG_CODE);
    await client.query("DELETE FROM sessions WHERE user_id=$1", [row.id]);
    await historyEvent(client, row.id, "recovered");
  });
  return {user: {id: row.id, email: row.email, account: true}, recoveryCode};
}

async function confirmPassword(pool: Pool, userId: string, password: string): Promise<{email: string; password_hash: string}> {
  const row = (await pool.query("SELECT email,password_hash,password_set_at IS NOT NULL AS usable FROM users WHERE id=$1", [userId])).rows[0];
  if (!await verifyPasswordEvenly(password, row?.usable ? row.password_hash : undefined)) throw new HttpError(403, "Your current password is incorrect");
  return row;
}

export async function changePassword(pool: Pool, userId: string, current: string, next: string): Promise<void> {
  const row = await confirmPassword(pool, userId, current);
  if (current === next) throw new HttpError(400, "Choose a password you have not used here.");
  checkNewPassword(next, row.email);
  const passwordHash = await hashPassword(next);
  await transaction(pool, async client => {
    const changed = await client.query("UPDATE users SET password_hash=$2,password_set_at=now() WHERE id=$1 AND password_hash=$3", [userId, passwordHash, row.password_hash]);
    if (!changed.rowCount) throw new HttpError(409, "Your password was just changed somewhere else. Sign in again.");
    await client.query("DELETE FROM sessions WHERE user_id=$1", [userId]);
    await historyEvent(client, userId, "password_changed");
  });
}

/** A new code for somebody who lost the first one; asks for the password, so an open browser alone cannot take the account. */
export async function replaceRecoveryCode(pool: Pool, userId: string, password: string): Promise<string> {
  await confirmPassword(pool, userId, password);
  const code = newRecoveryCode();
  await transaction(pool, async client => {
    await client.query("UPDATE users SET recovery_hash=$2 WHERE id=$1", [userId, hashToken(plainRecoveryCode(code))]);
    await historyEvent(client, userId, "recovery_code_made");
  });
  return code;
}

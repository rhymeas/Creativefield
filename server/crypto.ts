import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  randomInt,
  randomUUID,
  scrypt as nodeScrypt,
  timingSafeEqual,
} from "node:crypto";

const SCRYPT_N = 16_384;
const SCRYPT_R = 8;
/** N=2^14, r=8, p=5 is one of OWASP's equal scrypt settings: 16 MB a check, five times the work of the former p=1. */
const SCRYPT_P = 5;
/** Hashes made before still verify; accounts get a new one at their next sign-in. */
const SCRYPT_P_ACCEPTED = [1, SCRYPT_P];
const SCRYPT_KEY_LENGTH = 64;
const SCRYPT_MAX_MEMORY = 64 * 1024 * 1024;
const SALT_BYTES = 16;
const TOKEN_BYTES = 32;
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;
const PASSWORD_MIN_BYTES = 12;
const PASSWORD_MAX_BYTES = 1024;

export function newId(): string {
  return randomUUID();
}

export function generateOpaqueToken(bytes = TOKEN_BYTES): string {
  if (!Number.isInteger(bytes) || bytes < 16 || bytes > 128) {
    throw new Error("Opaque tokens must contain between 16 and 128 bytes");
  }
  return randomBytes(bytes).toString("base64url");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function hashBytes(value: Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}

export function validateNewPassword(password: string): void {
  const bytes = Buffer.byteLength(password, "utf8");
  if (bytes < PASSWORD_MIN_BYTES) {
    throw new Error(`Password must be at least ${PASSWORD_MIN_BYTES} bytes`);
  }
  if (bytes > PASSWORD_MAX_BYTES) {
    throw new Error(`Password must be at most ${PASSWORD_MAX_BYTES} bytes`);
  }
}

function scrypt(password: string, salt: Buffer, p = SCRYPT_P): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    nodeScrypt(
      password,
      salt,
      SCRYPT_KEY_LENGTH,
      { N: SCRYPT_N, r: SCRYPT_R, p, maxmem: SCRYPT_MAX_MEMORY },
      (error, derived) => {
        if (error) reject(error);
        else resolve(derived);
      },
    );
  });
}

export async function hashPassword(password: string): Promise<string> {
  validateNewPassword(password);
  const salt = randomBytes(SALT_BYTES);
  const derived = await scrypt(password, salt);
  return [
    "scrypt",
    SCRYPT_N,
    SCRYPT_R,
    SCRYPT_P,
    salt.toString("base64url"),
    derived.toString("base64url"),
  ].join("$");
}

export async function verifyPassword(password: string, encoded: string): Promise<boolean> {
  if (!password || Buffer.byteLength(password, "utf8") > PASSWORD_MAX_BYTES) return false;
  const parts = encoded.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const n = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  if (n !== SCRYPT_N || r !== SCRYPT_R || !SCRYPT_P_ACCEPTED.includes(p)) return false;

  try {
    const salt = Buffer.from(parts[4], "base64url");
    const expected = Buffer.from(parts[5], "base64url");
    if (salt.length !== SALT_BYTES || expected.length !== SCRYPT_KEY_LENGTH) return false;
    const actual = await scrypt(password, salt, p);
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

/** A password column that no password opens: guests and provider sign-ins. */
export const NO_PASSWORD = "none";
export const outdatedPasswordHash = (encoded: string) => encoded.split("$")[3] !== String(SCRYPT_P);

let decoy: Promise<string> | undefined;
/** Checks a password and takes as long when there is no such account, so the answer time gives nothing away. */
export async function verifyPasswordEvenly(password: string, encoded: string | undefined): Promise<boolean> {
  if (encoded && encoded !== NO_PASSWORD) return verifyPassword(password, encoded);
  await verifyPassword(password || "-", await (decoy ??= hashPassword(generateOpaqueToken())));
  return false;
}

/** Compares a secret with its stored SHA-256 in constant time; an absent hash never matches. */
export function matchesTokenHash(token: string, stored: string | null | undefined): boolean {
  const actual = Buffer.from(hashToken(token), "hex"), expected = Buffer.from(stored ?? "", "hex");
  return timingSafeEqual(actual, expected.length === actual.length ? expected : Buffer.alloc(actual.length)) && expected.length === actual.length;
}

/* No 0/O, 1/I/L or U: easy to read back from paper. 25 of 30 signs are about 122 random bits. */
const CODE_SIGNS = "23456789ABCDEFGHJKMNPQRSTVWXYZ";
export function newRecoveryCode(): string {
  const signs = Array.from({length: 25}, () => CODE_SIGNS[randomInt(CODE_SIGNS.length)]).join("");
  return signs.match(/.{5}/g)!.join("-");
}
/** What was typed, without spaces, dashes or small letters. */
export const plainRecoveryCode = (typed: string) => typed.toUpperCase().replace(/[^A-Z0-9]/g, "");

export type ProviderSecretContext = {
  workspaceId: string;
  providerId: string;
};

function providerAad(context: ProviderSecretContext): Buffer {
  if (!context.workspaceId || !context.providerId) {
    throw new Error("Provider secret context is required");
  }
  return Buffer.from(
    JSON.stringify(["comfyfield-provider-secret-v1", context.workspaceId, context.providerId]),
    "utf8",
  );
}

export function encryptProviderSecret(
  plaintext: string,
  masterKey: Buffer,
  context: ProviderSecretContext,
): string {
  if (!plaintext) throw new Error("Provider secret cannot be empty");
  if (Buffer.byteLength(plaintext, "utf8") > 8192) throw new Error("Provider secret is too large");
  if (masterKey.length !== 32) throw new Error("Master key must be 32 bytes");
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", masterKey, iv, { authTagLength: AUTH_TAG_BYTES });
  cipher.setAAD(providerAad(context));
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ["v1", iv.toString("base64url"), tag.toString("base64url"), ciphertext.toString("base64url")].join(".");
}

export function decryptProviderSecret(
  encoded: string,
  masterKey: Buffer,
  context: ProviderSecretContext,
): string {
  if (masterKey.length !== 32) throw new Error("Master key must be 32 bytes");
  const parts = encoded.split(".");
  if (parts.length !== 4 || parts[0] !== "v1") throw new Error("Unsupported provider secret format");
  try {
    const iv = Buffer.from(parts[1], "base64url");
    const tag = Buffer.from(parts[2], "base64url");
    const ciphertext = Buffer.from(parts[3], "base64url");
    if (iv.length !== IV_BYTES || tag.length !== AUTH_TAG_BYTES) {
      throw new Error("Invalid provider secret");
    }
    const decipher = createDecipheriv("aes-256-gcm", masterKey, iv, { authTagLength: AUTH_TAG_BYTES });
    decipher.setAAD(providerAad(context));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  } catch {
    throw new Error("Provider secret cannot be decrypted with this key and context");
  }
}

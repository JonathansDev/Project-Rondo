// Web Crypto helpers. Nothing here is a self-made cipher: HMAC-SHA256, SHA-256
// and getRandomValues only.

const encoder = new TextEncoder();

const DEVICE_ID_BYTES = 16;
const TOKEN_BYTES = 32;

const keyCache = new Map<string, Promise<CryptoKey>>();

function toHex(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) {
    out += byte.toString(16).padStart(2, "0");
  }
  return out;
}

function fromHex(hex: string): Uint8Array<ArrayBuffer> | null {
  if (hex.length % 2 !== 0 || !/^[0-9a-f]*$/.test(hex)) {
    return null;
  }
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function randomHex(byteCount: number): string {
  const bytes = new Uint8Array(byteCount);
  crypto.getRandomValues(bytes);
  return toHex(bytes);
}

function hmacKey(secret: string): Promise<CryptoKey> {
  let key = keyCache.get(secret);
  if (key === undefined) {
    key = crypto.subtle.importKey(
      "raw",
      encoder.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign", "verify"],
    );
    keyCache.set(secret, key);
  }
  return key;
}

async function hmacHex(secret: string, message: string): Promise<string> {
  const signature = await crypto.subtle.sign("HMAC", await hmacKey(secret), encoder.encode(message));
  return toHex(new Uint8Array(signature));
}

async function hmacVerifyHex(secret: string, message: string, expectedHex: string): Promise<boolean> {
  const expected = fromHex(expectedHex);
  if (expected === null) {
    return false;
  }
  return crypto.subtle.verify("HMAC", await hmacKey(secret), expected, encoder.encode(message));
}

/** What the database stores for a passcode or password: an HMAC under the secret key. */
export function hashSecret(passcodeKey: string, scope: string, value: string): Promise<string> {
  return hmacHex(passcodeKey, `secret:${scope}:${value}`);
}

/** Checks a typed passcode or password against its stored HMAC in constant time. */
export function verifySecret(
  passcodeKey: string,
  scope: string,
  value: string,
  storedHash: string,
): Promise<boolean> {
  return hmacVerifyHex(passcodeKey, `secret:${scope}:${value}`, storedHash);
}

/** Constant-time equality of two typed values, by comparing their HMACs. */
export async function secretsEqual(passcodeKey: string, scope: string, a: string, b: string): Promise<boolean> {
  return verifySecret(passcodeKey, scope, a, await hashSecret(passcodeKey, scope, b));
}

/** A new device identifier: 128 random bits plus an HMAC signature under the device key. */
export async function issueDeviceId(deviceKey: string): Promise<string> {
  const id = randomHex(DEVICE_ID_BYTES);
  return `${id}.${await hmacHex(deviceKey, `device:${id}`)}`;
}

/** Returns the identifier part of a signed device value, or null when it is missing or forged. */
export async function readDeviceId(deviceKey: string, signed: string | undefined): Promise<string | null> {
  if (signed === undefined) {
    return null;
  }
  const [id, signature, ...rest] = signed.split(".");
  if (id === undefined || signature === undefined || rest.length > 0) {
    return null;
  }
  if (!/^[0-9a-f]{32}$/.test(id)) {
    return null;
  }
  return (await hmacVerifyHex(deviceKey, `device:${id}`, signature)) ? id : null;
}

/** The only form of a client network that is ever stored: an HMAC under the device key. */
export function hashNetworkKey(deviceKey: string, network: string): Promise<string> {
  return hmacHex(deviceKey, `network:${network}`);
}

/** A new 256-bit staff or admin session token, as hex. */
export function newSessionToken(): string {
  return randomHex(TOKEN_BYTES);
}

/** The only form of a session token that is ever stored. */
export async function sha256Hex(value: string): Promise<string> {
  return toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value))));
}

export type CookieSameSite = "Strict" | "Lax";

export function serializeCookie(name: string, value: string, sameSite: CookieSameSite, maxAgeSeconds: number): string {
  return `${name}=${value}; Max-Age=${maxAgeSeconds}; Path=/; Secure; HttpOnly; SameSite=${sameSite}`;
}

export function clearCookie(name: string, sameSite: CookieSameSite): string {
  return `${name}=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=${sameSite}`;
}

export function readCookie(header: string | null, name: string): string | undefined {
  if (header === null) {
    return undefined;
  }
  for (const part of header.split(";")) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf("=");
    if (eq > 0 && trimmed.slice(0, eq) === name) {
      return trimmed.slice(eq + 1);
    }
  }
  return undefined;
}

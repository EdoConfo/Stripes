// Encryption for the items the user chose to protect.
//
// A random master key encrypts each item of the protected sections (AES-GCM). That key is never
// stored in clear: it is saved wrapped by a password-derived key (PBKDF2) and,
// when the device supports it, by a key that the platform authenticator releases
// only after Face ID / fingerprint (WebAuthn PRF extension). So the biometric
// check is what makes decryption possible, not just a screen in front of data.
import { getMeta, putMeta } from "./store.js";

const ITERATIONS = 600000;
const enc = new TextEncoder();
const dec = new TextDecoder();
const random = (n) => crypto.getRandomValues(new Uint8Array(n));

let meta = null;   // { pass: {salt, iterations, iv, data}, bio: {credId, salt, iv, data} | null }
let master = null; // raw master key, held only while a protected section is open

export const available = () => !!(globalThis.crypto && crypto.subtle);
export const exists = () => !!meta;
export const hasBiometrics = () => !!(meta && meta.bio);
export const isUnlocked = () => !!master;
export const lock = () => { if (master) master.fill(0); master = null; };

export async function load() { meta = (await getMeta("vault")) || null; }

async function save(next) {
  await putMeta("vault", next);
  meta = next;
}

/* ---------- Primitives ---------- */

const aes = (raw, usage) => crypto.subtle.importKey("raw", raw, "AES-GCM", false, usage);

async function encrypt(raw, bytes, label) {
  const iv = random(12);
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(label) }, await aes(raw, ["encrypt"]), bytes);
  return { iv, data: new Uint8Array(data) };
}

async function decrypt(raw, box, label) {
  const data = await crypto.subtle.decrypt({ name: "AES-GCM", iv: box.iv, additionalData: enc.encode(label) }, await aes(raw, ["decrypt"]), box.data);
  return new Uint8Array(data);
}

async function passwordKey(password, salt, iterations) {
  const base = await crypto.subtle.importKey("raw", enc.encode(password.normalize("NFKC")), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, base, 256));
}

async function biometricKey(prf, salt) {
  const base = await crypto.subtle.importKey("raw", prf, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info: enc.encode("stripes-vault") }, base, 256));
}

async function wrapWithPassword(raw, password) {
  const salt = random(16);
  const box = await encrypt(await passwordKey(password, salt, ITERATIONS), raw, "pass");
  return { salt, iterations: ITERATIONS, ...box };
}

const unwrapWithPassword = async (pass, password) =>
  decrypt(await passwordKey(password, pass.salt, pass.iterations), pass, "pass");

/* ---------- Setup and unlock ---------- */

export async function create(password) {
  await load();
  if (meta) throw new Error("vault already exists");
  const raw = random(32);
  await save({ pass: await wrapWithPassword(raw, password), bio: null });
  master = raw;
}

// Rejects when the password is wrong.
export async function unlockWithPassword(password) {
  master = await unwrapWithPassword(meta.pass, password);
}

export async function changePassword(password) {
  await save({ ...meta, pass: await wrapWithPassword(master, password) });
}

export async function biometricsSupported() {
  try {
    if (!available() || !window.PublicKeyCredential) return false;
    if (!(await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable())) return false;
    if (PublicKeyCredential.getClientCapabilities) {
      const caps = await PublicKeyCredential.getClientCapabilities();
      if (caps["extension:prf"] === false) return false;
    }
    return true;
  } catch (_) {
    return false;
  }
}

async function askAuthenticator(credId, salt) {
  const cred = await navigator.credentials.get({
    publicKey: {
      challenge: random(32),
      allowCredentials: [{ type: "public-key", id: credId, transports: ["internal"] }],
      userVerification: "required",
      timeout: 60000,
      extensions: { prf: { eval: { first: salt } } },
    },
  });
  const prf = cred.getClientExtensionResults().prf;
  if (!prf || !prf.results || !prf.results.first) throw new Error("prf unsupported");
  return new Uint8Array(prf.results.first);
}

// Step 1: creates the credential. Call straight from a tap.
// `prf` is null when the device wants a second check to release the key.
export async function registerBiometrics() {
  const salt = random(32);
  const cred = await navigator.credentials.create({
    publicKey: {
      challenge: random(32),
      rp: { name: "Stripes" },
      user: { id: random(16), name: "Stripes", displayName: "Stripes" },
      pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: "platform", residentKey: "preferred", userVerification: "required" },
      timeout: 60000,
      extensions: { prf: { eval: { first: salt } } },
    },
  });
  const prf = cred.getClientExtensionResults().prf;
  if (!prf || (!prf.enabled && !prf.results)) throw new Error("prf unsupported");
  const first = prf.results && prf.results.first;
  return { credId: new Uint8Array(cred.rawId), salt, prf: first ? new Uint8Array(first) : null };
}

// Step 2: wraps the master key. Needs an unlocked vault.
export async function enableBiometrics(reg) {
  const prf = reg.prf || await askAuthenticator(reg.credId, reg.salt);
  const box = await encrypt(await biometricKey(prf, reg.salt), master, "bio");
  await save({ ...meta, bio: { credId: reg.credId, salt: reg.salt, ...box } });
}

export const disableBiometrics = () => save({ ...meta, bio: null });

export async function unlockWithBiometrics() {
  const { bio } = meta;
  const prf = await askAuthenticator(bio.credId, bio.salt);
  master = await decrypt(await biometricKey(prf, bio.salt), bio, "bio");
}

export async function destroy() {
  lock();
  await save(null);
}

/* ---------- Items ---------- */

// Only housekeeping data stays readable: everything else, name included, is encrypted.
const PUBLIC = ["id", "kind", "locked", "createdAt", "updatedAt", "lastUsed", "uses"];

export async function seal(card, key = master) {
  const secret = {}, open = {};
  for (const [k, v] of Object.entries(card)) (PUBLIC.includes(k) ? open : secret)[k] = v;
  return { ...open, locked: true, box: await encrypt(key, enc.encode(JSON.stringify(secret)), "item:" + card.id) };
}

export async function unseal(record, key = master) {
  const { box, ...open } = record;
  return { ...open, ...JSON.parse(dec.decode(await decrypt(key, box, "item:" + record.id))) };
}

/* ---------- Backup: protected items stay encrypted in the file ---------- */

const toB64 = (bytes) => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export const packBox = (box) => ({ iv: toB64(box.iv), data: toB64(box.data) });
export const unpackBox = (box) => ({ iv: fromB64(box.iv), data: fromB64(box.data) });

// The biometric wrap is tied to this device, so only the password one travels.
export const exportPass = () => (meta ? { salt: toB64(meta.pass.salt), iterations: meta.pass.iterations, ...packBox(meta.pass) } : null);

export async function openBackupKey(pass, password) {
  const iterations = Number(pass.iterations);
  if (!(iterations >= 1 && iterations <= 5000000)) throw new Error("bad backup");
  return unwrapWithPassword({ salt: fromB64(pass.salt), iterations, ...unpackBox(pass) }, password);
}

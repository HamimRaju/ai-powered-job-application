import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";

/**
 * Authenticated encryption for integration credentials (D-17, §7.4).
 *
 * Envelope: `v1:<base64url(iv || authTag || ciphertext)>` with AES-256-GCM
 * (12-byte IV, 16-byte tag). The key is derived from the server-side
 * `APP_ENCRYPTION_KEY` env var with SHA-256 — the key itself is never
 * stored in MongoDB, never logged and never leaves the server.
 *
 * GCM authentication means a tampered or truncated envelope fails closed:
 * decryption throws instead of returning attacker-controlled plaintext.
 *
 * `keyVersion` (in `integrations.encryptionMeta`) is the rotation hook: a
 * future key bumps the version and old envelopes are re-encrypted on read.
 */
export const TOKEN_ENVELOPE_VERSION = "v1";
export const TOKEN_ENCRYPTION_ALG = "AES-256-GCM";
export const TOKEN_KEY_VERSION = 1;

/** Internal signal — never surfaced verbatim to a client. */
export class TokenEncryptionError extends Error {
  readonly code = "CONFIGURATION_ERROR" as const;

  constructor(message: string) {
    super(message);
    this.name = "TokenEncryptionError";
  }
}

/** Minimum length mirrors `APP_ENCRYPTION_KEY`'s schema rule (≥ 32). */
const MIN_KEY_LENGTH = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

function deriveKey(secret: string): Buffer {
  if (!secret || secret.length < MIN_KEY_LENGTH) {
    throw new TokenEncryptionError(
      "APP_ENCRYPTION_KEY is missing or too short to encrypt tokens.",
    );
  }
  return createHash("sha256").update(secret, "utf8").digest();
}

export function encryptSecret(plaintext: string, secret: string): string {
  const key = deriveKey(secret);
  const iv = randomBytes(IV_BYTES);
  // Canonical lowercase name: Node's type overloads key off `CipherGCMTypes`.
  const cipher = createCipheriv("aes-256-gcm", key, iv, {
    authTagLength: TAG_BYTES,
  });
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  const packed = Buffer.concat([iv, tag, ciphertext]);
  return `${TOKEN_ENVELOPE_VERSION}:${packed.toString("base64url")}`;
}

/**
 * Reverses `encryptSecret`. Throws `TokenEncryptionError` on a wrong key,
 * a modified envelope or an unknown version — callers must treat that as
 * "credentials are unusable" and ask for reauthorization, never as data.
 */
export function decryptSecret(envelope: string, secret: string): string {
  const separator = envelope.indexOf(":");
  if (separator < 1) {
    throw new TokenEncryptionError("Unsupported credential envelope.");
  }
  const version = envelope.slice(0, separator);
  if (version !== TOKEN_ENVELOPE_VERSION) {
    throw new TokenEncryptionError("Unsupported credential envelope version.");
  }

  let packed: Buffer;
  try {
    packed = Buffer.from(envelope.slice(separator + 1), "base64url");
  } catch {
    throw new TokenEncryptionError("Credential envelope is not valid base64.");
  }
  if (packed.length <= IV_BYTES + TAG_BYTES) {
    throw new TokenEncryptionError("Credential envelope is truncated.");
  }

  const key = deriveKey(secret);
  const iv = packed.subarray(0, IV_BYTES);
  const tag = packed.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
  const ciphertext = packed.subarray(IV_BYTES + TAG_BYTES);

  try {
    const decipher = createDecipheriv("aes-256-gcm", key, iv, {
      authTagLength: TAG_BYTES,
    });
    decipher.setAuthTag(tag);
    return Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    // Wrong key or tampered payload — indistinguishable on purpose.
    throw new TokenEncryptionError("Credential envelope failed authentication.");
  }
}

/** True when an envelope could be produced with the configured key. */
export function canDecryptSecret(envelope: string, secret: string): boolean {
  try {
    decryptSecret(envelope, secret);
    return true;
  } catch {
    return false;
  }
}

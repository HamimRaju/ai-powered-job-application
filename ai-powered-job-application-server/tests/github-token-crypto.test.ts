import assert from "node:assert/strict";
import test from "node:test";
import {
  TOKEN_ENVELOPE_VERSION,
  TOKEN_KEY_VERSION,
  canDecryptSecret,
  decryptSecret,
  encryptSecret,
  TokenEncryptionError,
} from "../src/modules/integrations/token-crypto";

const KEY = "0123456789abcdef0123456789abcdef";
const OTHER_KEY = "fedcba9876543210fedcba9876543210";
const SECRET = "gho_this_is_the_plaintext_access_token";

test("encrypts into a versioned envelope that never contains the plaintext", () => {
  const envelope = encryptSecret(SECRET, KEY);

  assert.ok(envelope.startsWith(`${TOKEN_ENVELOPE_VERSION}:`));
  assert.ok(!envelope.includes(SECRET), "plaintext leaked into the envelope");
  assert.ok(!envelope.includes("gho_"), "token prefix leaked into the envelope");
  assert.equal(TOKEN_KEY_VERSION, 1);
});

test("round-trips the original secret", () => {
  const envelope = encryptSecret(SECRET, KEY);
  assert.equal(decryptSecret(envelope, KEY), SECRET);
});

test("uses a fresh IV per encryption (same input, different ciphertext)", () => {
  const first = encryptSecret(SECRET, KEY);
  const second = encryptSecret(SECRET, KEY);
  assert.notEqual(first, second);
  assert.equal(decryptSecret(first, KEY), decryptSecret(second, KEY));
});

test("fails closed on a wrong key", () => {
  const envelope = encryptSecret(SECRET, KEY);
  assert.throws(() => decryptSecret(envelope, OTHER_KEY), TokenEncryptionError);
  assert.equal(canDecryptSecret(envelope, OTHER_KEY), false);
});

test("fails closed on a tampered ciphertext, tag or IV", () => {
  const envelope = encryptSecret(SECRET, KEY);
  const [version, body] = envelope.split(":") as [string, string];
  const bytes = Buffer.from(body, "base64url");

  // Flip one byte in every region: IV (0..11), tag (12..27), ciphertext (28+).
  for (const index of [0, 15, bytes.length - 1]) {
    const mutated = Buffer.from(bytes);
    mutated[index] = mutated[index]! ^ 0xff;
    assert.throws(
      () => decryptSecret(`${version}:${mutated.toString("base64url")}`, KEY),
      TokenEncryptionError,
      `tampering byte ${index} was not detected`,
    );
  }
});

test("rejects malformed, truncated and unknown-version envelopes", () => {
  assert.throws(() => decryptSecret("", KEY), TokenEncryptionError);
  assert.throws(() => decryptSecret("no-separator", KEY), TokenEncryptionError);
  assert.throws(() => decryptSecret("v2:AAAA", KEY), TokenEncryptionError);
  assert.throws(() => decryptSecret("v1:@@not-base64@@", KEY), TokenEncryptionError);
  // Valid base64 but far too short to hold IV + tag.
  assert.throws(() => decryptSecret("v1:AAAA", KEY), TokenEncryptionError);
});

test("refuses to encrypt with a missing or short key", () => {
  assert.throws(() => encryptSecret(SECRET, ""), TokenEncryptionError);
  assert.throws(() => encryptSecret(SECRET, "too-short"), TokenEncryptionError);
  assert.equal(canDecryptSecret("v1:AAAA", "too-short"), false);
});

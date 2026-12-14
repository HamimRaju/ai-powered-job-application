import assert from "node:assert/strict";
import test from "node:test";
import { AppError } from "../src/errors";
import { GMAIL_PROVIDER, GMAIL_READONLY_SCOPE } from "../src/contracts/gmail";
import {
  createGmailOAuthState,
  matchesStateNonce,
  verifyGmailOAuthState,
} from "../src/modules/integrations/oauth-state";
import {
  disconnectGmail,
  getGmailConnection,
  gmailOAuthCookieOptions,
  handleGmailCallback,
  startGmailOAuth,
} from "../src/modules/integrations/gmail.service";
import { decryptSecret } from "../src/modules/integrations/token-crypto";
import {
  connectedIntegration,
  makeGmailHarness,
  messagePayload,
  sampleProfile,
  sampleToken,
  seedCommunication,
  TEST_KEY,
  TEST_NOW,
  TEST_SECRET,
  TEST_USER,
} from "./gmail-fakes";

async function expectAppError(
  run: () => Promise<unknown>,
  code: string,
  status?: number,
): Promise<AppError> {
  try {
    await run();
  } catch (error) {
    assert.ok(error instanceof AppError, `expected AppError, got ${String(error)}`);
    assert.equal(error.code, code);
    if (status !== undefined) assert.equal(error.status, status);
    return error;
  }
  throw new assert.AssertionError({ message: `expected ${code} to be thrown` });
}

function issueState(userId = TEST_USER) {
  return createGmailOAuthState({
    userId,
    secret: TEST_SECRET,
    ttlSeconds: 600,
    now: TEST_NOW,
  });
}

test("gmail OAuth state: valid, tampered, expired, and nonce matching", () => {
  const { state, cookieValue } = issueState();
  const verified = verifyGmailOAuthState(cookieValue, TEST_SECRET, TEST_NOW);
  assert.equal(verified.ok, true);
  if (verified.ok) {
    assert.equal(verified.state.n, state);
    assert.equal(verified.state.u, TEST_USER);
  }
  assert.equal(matchesStateNonce(state, state), true);
  assert.equal(matchesStateNonce("other", state), false);
  assert.equal(matchesStateNonce(null, state), false);

  const tampered = verifyGmailOAuthState(
    `${cookieValue.slice(0, -2)}aa`,
    TEST_SECRET,
    TEST_NOW,
  );
  assert.equal(tampered.ok, false);

  const expired = verifyGmailOAuthState(
    cookieValue,
    TEST_SECRET,
    new Date(TEST_NOW.getTime() + 601_000),
  );
  assert.deepEqual(expired, { ok: false, reason: "expired" });
});

test("startGmailOAuth builds an offline readonly authorize URL with a scoped cookie", async () => {
  const harness = makeGmailHarness();
  const session = await startGmailOAuth(TEST_USER, harness.deps);
  const url = new URL(session.authorizeUrl);
  assert.equal(url.origin + url.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
  assert.equal(url.searchParams.get("scope"), GMAIL_READONLY_SCOPE);
  assert.equal(url.searchParams.get("access_type"), "offline");
  assert.equal(url.searchParams.get("prompt"), "consent");
  assert.ok(url.searchParams.get("state"));
  assert.equal(session.cookie.name, "careerpilot_gmail_oauth");
  assert.equal(session.cookie.options.path, "/api/v1/integrations/gmail/callback");
  assert.equal(session.cookie.options.httpOnly, true);
  assert.equal(session.cookie.options.maxAge, 600);
  assert.equal(gmailOAuthCookieOptions(harness.deps.env).maxAge, 600);
});

test("startGmailOAuth refuses when Gmail is not configured", async () => {
  const harness = makeGmailHarness({
    env: { GMAIL_OAUTH_CLIENT_SECRET: undefined },
  });
  await expectAppError(
    () => startGmailOAuth(TEST_USER, harness.deps),
    "CONFIGURATION_ERROR",
    503,
  );
  const connection = await getGmailConnection(TEST_USER, harness.deps);
  assert.equal(connection.configured, false);
});

test("callback: happy path stores encrypted tokens and runs the initial sync", async () => {
  const harness = makeGmailHarness({ integration: null });
  harness.client.messagePages = [[{ id: "msg-1", threadId: "thread-1" }]];
  harness.client.metadataById.set("msg-1", messagePayload());
  const recruiter = harness.recruiters.seed(TEST_USER, {
    email: "elena@stripe.com",
  });
  const job = harness.jobs.seed(TEST_USER);
  harness.applications.seed(TEST_USER, job._id, { recruiterId: recruiter._id });

  const { state, cookieValue } = issueState();
  const result = await handleGmailCallback(
    {
      userId: TEST_USER,
      params: { code: "auth-code", state },
      cookieValue,
    },
    harness.deps,
  );

  assert.equal(result.outcome, "connected");
  assert.equal(result.sync?.outcome, "succeeded");
  assert.equal(result.sync?.counters.added, 1);

  const stored = await harness.integrations.findByProvider(
    TEST_USER,
    GMAIL_PROVIDER,
  );
  assert.ok(stored);
  assert.equal(stored.status, "connected");
  assert.deepEqual(stored.scopes, [GMAIL_READONLY_SCOPE]);
  assert.ok(stored.accessTokenEncrypted);
  assert.ok(stored.refreshTokenEncrypted);
  assert.equal(
    decryptSecret(stored.accessTokenEncrypted, TEST_KEY),
    sampleToken.accessToken,
  );
  assert.equal(
    decryptSecret(stored.refreshTokenEncrypted, TEST_KEY),
    sampleToken.refreshToken,
  );
  assert.equal(stored.config?.gmail?.emailAddress, sampleProfile.emailAddress);
  // No plaintext token material anywhere in the stored row.
  assert.ok(!JSON.stringify(stored).includes("ya29.test-access-token"));
  assert.ok(!JSON.stringify(stored).includes("1//test-refresh-token"));

  const stateDoc = await harness.syncStates.getByIntegration(
    TEST_USER,
    stored._id,
  );
  assert.equal(stateDoc?.cursorState, "valid");
  assert.equal(stateDoc?.historyId, sampleProfile.historyId);
  assert.equal(stateDoc?.initialSyncCompleted, true);
  assert.equal(harness.communications.documents.length, 1);
  assert.equal(
    harness.communications.documents[0].matchState,
    "confirmed",
  );
});

test("callback: missing, mismatched, expired state and denial are safe outcomes", async () => {
  const harness = makeGmailHarness({ integration: null });
  const { state, cookieValue } = issueState();

  assert.equal(
    (
      await handleGmailCallback(
        { userId: TEST_USER, params: { code: "c", state }, cookieValue: null },
        harness.deps,
      )
    ).outcome,
    "missing_state",
  );
  assert.equal(
    (
      await handleGmailCallback(
        { userId: TEST_USER, params: { code: "c", state: "wrong" }, cookieValue },
        harness.deps,
      )
    ).outcome,
    "state_mismatch",
  );
  assert.equal(
    (
      await handleGmailCallback(
        { userId: null, params: { code: "c", state }, cookieValue },
        harness.deps,
      )
    ).outcome,
    "session_required",
  );
  assert.equal(
    (
      await handleGmailCallback(
        { userId: TEST_USER, params: { error: "access_denied" }, cookieValue },
        harness.deps,
      )
    ).outcome,
    "denied",
  );

  const expired = createGmailOAuthState({
    userId: TEST_USER,
    secret: TEST_SECRET,
    ttlSeconds: 600,
    now: new Date(TEST_NOW.getTime() - 601_000),
  });
  assert.equal(
    (
      await handleGmailCallback(
        {
          userId: TEST_USER,
          params: { code: "c", state: expired.state },
          cookieValue: expired.cookieValue,
        },
        harness.deps,
      )
    ).outcome,
    "expired_state",
  );

  // A different user finishing someone else's flow is a mismatch.
  assert.equal(
    (
      await handleGmailCallback(
        { userId: "someone-else", params: { code: "c", state }, cookieValue },
        harness.deps,
      )
    ).outcome,
    "state_mismatch",
  );

  // Nothing was ever persisted by any of the failed attempts.
  assert.equal(
    await harness.integrations.findByProvider(TEST_USER, GMAIL_PROVIDER),
    null,
  );
});

test("callback: exchange failure and missing refresh token fail closed", async () => {
  const harness = makeGmailHarness({ integration: null });
  harness.client.exchangeError = new Error("boom");
  const first = issueState();
  assert.equal(
    (
      await handleGmailCallback(
        { userId: TEST_USER, params: { code: "bad", state: first.state }, cookieValue: first.cookieValue },
        harness.deps,
      )
    ).outcome,
    "exchange_failed",
  );

  harness.client.exchangeError = null;
  harness.client.tokenResponse = { ...sampleToken, refreshToken: null };
  const second = issueState();
  assert.equal(
    (
      await handleGmailCallback(
        {
          userId: TEST_USER,
          params: { code: "ok", state: second.state },
          cookieValue: second.cookieValue,
        },
        harness.deps,
      )
    ).outcome,
    "exchange_failed",
  );
  assert.equal(
    await harness.integrations.findByProvider(TEST_USER, GMAIL_PROVIDER),
    null,
  );
});

test("callback: connecting a different Gmail account clears the old cache", async () => {
  const previous = connectedIntegration({
    config: {
      gmail: {
        emailAddress: "other@example.com",
        messagesTotal: 5,
        threadsTotal: 2,
      },
    },
  });
  const harness = makeGmailHarness({ integration: previous, seedState: true });
  seedCommunication(harness, { gmailMessageId: "old-msg" });
  harness.client.messagePages = [[{ id: "msg-1", threadId: "thread-1" }]];
  harness.client.metadataById.set("msg-1", messagePayload());

  const { state, cookieValue } = issueState();
  const result = await handleGmailCallback(
    { userId: TEST_USER, params: { code: "c", state }, cookieValue },
    harness.deps,
  );
  assert.equal(result.outcome, "connected");
  assert.equal(harness.communications.documents.length, 1);
  assert.equal(harness.communications.documents[0].gmailMessageId, "msg-1");
});

test("getGmailConnection never exposes token material", async () => {
  const harness = makeGmailHarness();
  const dto = await getGmailConnection(TEST_USER, harness.deps);
  assert.equal(dto.connected, true);
  assert.equal(dto.account?.emailAddress, "owner@example.com");
  const serialized = JSON.stringify(dto);
  assert.ok(!serialized.includes("ya29.stored-access"));
  assert.ok(!serialized.includes("1//stored-refresh"));
  assert.ok(!("accessTokenEncrypted" in dto));
  assert.ok(!("refreshTokenEncrypted" in dto));
});

test("disconnect revokes at Google, clears tokens, and keeps the cache", async () => {
  const harness = makeGmailHarness();
  seedCommunication(harness);
  const result = await disconnectGmail(TEST_USER, harness.deps);
  assert.equal(result.disconnected, true);
  assert.equal(result.revokedAtGoogle, true);
  assert.equal(result.retainedCommunicationCount, 1);
  assert.equal(harness.client.calls.revoke, 1);

  const stored = await harness.integrations.findByProvider(
    TEST_USER,
    GMAIL_PROVIDER,
  );
  assert.equal(stored?.status, "reauth_required");
  assert.equal(stored?.accessTokenEncrypted, null);
  assert.equal(stored?.refreshTokenEncrypted, null);
  assert.deepEqual(stored?.scopes, []);

  const dto = await getGmailConnection(TEST_USER, harness.deps);
  assert.equal(dto.connected, false);
  assert.equal(dto.status, "reauth_required");
});

test("disconnect still tears down locally when Google revocation fails", async () => {
  const harness = makeGmailHarness();
  harness.client.revokeResult = false;
  const result = await disconnectGmail(TEST_USER, harness.deps);
  assert.equal(result.revokedAtGoogle, false);
  const stored = await harness.integrations.findByProvider(
    TEST_USER,
    GMAIL_PROVIDER,
  );
  assert.equal(stored?.status, "reauth_required");
  assert.equal(stored?.accessTokenEncrypted, null);
});

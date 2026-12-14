import assert from "node:assert/strict";
import test from "node:test";
import {
  createGmailHttpClient,
  GmailApiError,
  type FetchLike,
} from "../src/modules/integrations/gmail-api";
import { GMAIL_READONLY_SCOPE } from "../src/contracts/gmail";

function jsonResponse(payload: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

type Captured = { url: string; init: RequestInit | undefined };

function makeClient(fetchImpl: FetchLike) {
  const captured: Captured[] = [];
  const sleeps: number[] = [];
  const client = createGmailHttpClient({
    fetchImpl: (url, init) => {
      captured.push({ url, init });
      return fetchImpl(url, init);
    },
    sleepImpl: async (ms) => {
      sleeps.push(ms);
    },
  });
  return { client, captured, sleeps };
}

test("authorize URL: offline access, consent prompt, readonly scope only, no PKCE", () => {
  const { client } = makeClient(async () => jsonResponse({}));
  const url = new URL(
    client.buildAuthorizeUrl({
      clientId: "client-123",
      redirectUri: "http://localhost:3000/api/v1/integrations/gmail/callback",
      state: "state-nonce",
    }),
  );
  assert.equal(url.origin + url.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
  assert.equal(url.searchParams.get("client_id"), "client-123");
  assert.equal(url.searchParams.get("response_type"), "code");
  assert.equal(url.searchParams.get("scope"), GMAIL_READONLY_SCOPE);
  assert.equal(url.searchParams.get("access_type"), "offline");
  assert.equal(url.searchParams.get("prompt"), "consent");
  assert.equal(url.searchParams.get("state"), "state-nonce");
  // Confidential web-server flow: no PKCE challenge is sent to Google.
  assert.equal(url.searchParams.get("code_challenge"), null);
});

test("exchangeCode parses tokens and never retries a consumed code", async () => {
  let calls = 0;
  const { client, captured } = makeClient(async () => {
    calls += 1;
    return jsonResponse({
      access_token: "ya29.x",
      refresh_token: "1//r",
      expires_in: 3600,
      token_type: "Bearer",
      scope: GMAIL_READONLY_SCOPE,
    });
  });
  const token = await client.exchangeCode({
    clientId: "cid",
    clientSecret: "shh-secret",
    code: "4/code",
    redirectUri: "http://localhost:3000/api/v1/integrations/gmail/callback",
  });
  assert.equal(token.accessToken, "ya29.x");
  assert.equal(token.refreshToken, "1//r");
  assert.deepEqual(token.scope, [GMAIL_READONLY_SCOPE]);
  assert.equal(calls, 1);
  const body = new URLSearchParams(String(captured[0].init?.body));
  assert.equal(body.get("grant_type"), "authorization_code");
  assert.equal(body.get("code"), "4/code");
});

test("exchangeCode maps invalid_grant without leaking provider descriptions", async () => {
  const { client } = makeClient(async () =>
    jsonResponse(
      { error: "invalid_grant", error_description: "secret-ish detail AKIA-LEAK" },
      400,
    ),
  );
  await assert.rejects(
    () =>
      client.exchangeCode({
        clientId: "cid",
        clientSecret: "shh",
        code: "bad",
        redirectUri: "http://localhost:3000/cb",
      }),
    (error: unknown) =>
      error instanceof GmailApiError &&
      error.kind === "invalid_grant" &&
      !error.message.includes("AKIA-LEAK"),
  );
});

test("refreshAccessToken posts the refresh grant", async () => {
  const { client, captured } = makeClient(async () =>
    jsonResponse({ access_token: "ya29.new", expires_in: 3599, scope: GMAIL_READONLY_SCOPE }),
  );
  const token = await client.refreshAccessToken({
    clientId: "cid",
    clientSecret: "shh",
    refreshToken: "1//old",
  });
  assert.equal(token.accessToken, "ya29.new");
  assert.equal(token.refreshToken, null);
  const body = new URLSearchParams(String(captured[0].init?.body));
  assert.equal(body.get("grant_type"), "refresh_token");
  assert.equal(body.get("refresh_token"), "1//old");
});

test("fetchProfile returns the stable account identity and cursor", async () => {
  const { client } = makeClient(async () =>
    jsonResponse({
      emailAddress: "Owner@Example.com",
      messagesTotal: 10,
      threadsTotal: 4,
      historyId: "777",
    }),
  );
  const profile = await client.fetchProfile("token");
  assert.equal(profile.emailAddress, "owner@example.com");
  assert.equal(profile.historyId, "777");
});

test("listMessages sends the 15-day query and pagination parameters", async () => {
  const { client, captured } = makeClient(async () =>
    jsonResponse({
      messages: [{ id: "m1", threadId: "t1" }],
      nextPageToken: "tok2",
      resultSizeEstimate: 9,
    }),
  );
  const page = await client.listMessages("token", {
    query: "newer_than:15d",
    maxResults: 100,
    pageToken: "tok1",
  });
  assert.equal(page.messages[0].id, "m1");
  assert.equal(page.nextPageToken, "tok2");
  const url = new URL(captured[0].url);
  assert.equal(url.searchParams.get("q"), "newer_than:15d");
  assert.equal(url.searchParams.get("includeSpamTrash"), "false");
  assert.equal(url.searchParams.get("pageToken"), "tok1");
});

test("fetchMessageMetadata decodes headers, parses addresses, and discards bodies", async () => {
  const { client, captured } = makeClient(async () =>
    jsonResponse({
      id: "m1",
      threadId: "t1",
      labelIds: ["INBOX", "CATEGORY_PROMOTIONS"],
      snippet: "Hello\tthere  snippet",
      historyId: "9001",
      internalDate: "1790000000000",
      payload: {
        mimeType: "multipart/mixed",
        headers: [
          { name: "From", value: "=?UTF-8?Q?Elena_Rostova?= <Elena@Stripe.com>" },
          { name: "To", value: '"Doe, Jane" <jane@example.com>, owner@example.com' },
          { name: "Cc", value: "cc@example.com" },
          { name: "Subject", value: "=?UTF-8?B?UmU6IFN0YWZm?= Designer" },
          { name: "Date", value: "Fri, 11 Dec 2026 09:00:00 +0000" },
          { name: "Message-ID", value: "<abc@stripe.com>" },
        ],
        parts: [
          {
            mimeType: "application/pdf",
            filename: "cv.pdf",
            body: { size: "12345", attachmentId: "att-1", data: "U0VDUkVU" },
          },
        ],
      },
    }),
  );
  const message = await client.fetchMessageMetadata("token", "m1");
  assert.equal(message.from, "elena@stripe.com");
  assert.equal(message.fromName, "Elena Rostova");
  assert.deepEqual(message.to, ["jane@example.com", "owner@example.com"]);
  assert.deepEqual(message.cc, ["cc@example.com"]);
  assert.equal(message.subject, "Re: Staff Designer");
  assert.equal(message.rfcMessageId, "<abc@stripe.com>");
  assert.ok(message.internalDate instanceof Date);
  assert.ok(!message.snippet.includes("\t"));
  // Attachment metadata only — body data never reaches the result.
  assert.deepEqual(message.attachmentMeta, [
    { name: "cv.pdf", mimeType: "application/pdf", sizeBytes: 12345 },
  ]);
  assert.ok(!JSON.stringify(message).includes("U0VDUkVU"));
  const url = new URL(captured[0].url);
  assert.equal(url.searchParams.get("format"), "metadata");
  assert.ok(url.searchParams.getAll("metadataHeaders").includes("From"));
});

test("listHistory parses added/deleted records and maps 404 to expired_history", async () => {
  const ok = makeClient(async () =>
    jsonResponse({
      history: [
        {
          id: "h1",
          messagesAdded: [{ message: { id: "m9", threadId: "t9" } }],
          messagesDeleted: [{ message: { id: "m8", threadId: "t8" } }],
        },
      ],
      nextPageToken: "n2",
      historyId: "9005",
    }),
  );
  const page = await ok.client.listHistory("token", {
    startHistoryId: "9000",
    maxResults: 100,
  });
  assert.equal(page.historyId, "9005");
  assert.equal(page.nextPageToken, "n2");
  assert.deepEqual(page.records[0].added, [{ id: "m9", threadId: "t9" }]);
  assert.deepEqual(page.records[0].deleted, [{ id: "m8", threadId: "t8" }]);

  const expired = makeClient(async () =>
    jsonResponse({ error: { code: 404, message: "not found" } }, 404),
  );
  await assert.rejects(
    () =>
      expired.client.listHistory("token", {
        startHistoryId: "1",
        maxResults: 100,
      }),
    (error: unknown) =>
      error instanceof GmailApiError && error.kind === "expired_history",
  );
});

test("GET retries transient network failures with bounded attempts", async () => {
  let attempts = 0;
  const { client, sleeps } = makeClient(async () => {
    attempts += 1;
    if (attempts < 3) throw new TypeError("fetch failed");
    return jsonResponse({
      emailAddress: "owner@example.com",
      historyId: "42",
    });
  });
  const profile = await client.fetchProfile("token");
  assert.equal(profile.historyId, "42");
  assert.equal(attempts, 3);
  assert.equal(sleeps.length, 2);
});

test("401 maps to unauthorized and quota 403 maps to rate_limited", async () => {
  const unauthorized = makeClient(async () =>
    jsonResponse({ error: { code: 401, message: "bad creds AKIA-LEAK" } }, 401),
  );
  await assert.rejects(
    () => unauthorized.client.fetchProfile("token"),
    (error: unknown) =>
      error instanceof GmailApiError &&
      error.kind === "unauthorized" &&
      !error.message.includes("AKIA-LEAK"),
  );

  const quota = makeClient(async () =>
    jsonResponse(
      {
        error: {
          code: 403,
          errors: [{ reason: "userRateLimitExceeded", message: "slow down" }],
        },
      },
      403,
      { "retry-after": "7" },
    ),
  );
  await assert.rejects(
    () => quota.client.fetchProfile("token"),
    (error: unknown) =>
      error instanceof GmailApiError &&
      error.kind === "rate_limited" &&
      error.retryAfterSeconds === 7,
  );
});

import assert from "node:assert/strict";
import test from "node:test";
import {
  GITHUB_MAX_PAGES,
  GITHUB_PER_PAGE,
  GitHubApiError,
  createGitHubHttpClient,
} from "../src/modules/integrations/github-api";

const API = "https://api.github.com";
const WEB = "https://github.com";

type Handler = (url: string, init?: RequestInit) => Response | Promise<Response>;

function client(handler: Handler, calls: Array<{ url: string; init?: RequestInit }> = []) {
  return {
    calls,
    client: createGitHubHttpClient({
      fetchImpl: (url, init) => {
        calls.push({ url, init });
        return Promise.resolve(handler(url, init));
      },
    }),
  };
}

function jsonResponse(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json", ...(init.headers ?? {}) },
    ...init,
  });
}

function repoRow(id: number, overrides: Record<string, unknown> = {}) {
  return {
    id,
    name: `repo-${id}`,
    full_name: `alexrivera/repo-${id}`,
    description: null,
    html_url: `https://github.com/alexrivera/repo-${id}`,
    language: "TypeScript",
    topics: [],
    stargazers_count: 0,
    private: false,
    fork: false,
    archived: false,
    default_branch: "main",
    updated_at: "2026-12-01T00:00:00.000Z",
    ...overrides,
  };
}

async function expectApiError(
  run: () => Promise<unknown>,
  kind: string,
): Promise<GitHubApiError> {
  try {
    await run();
  } catch (error) {
    assert.ok(
      error instanceof GitHubApiError,
      `expected GitHubApiError, got ${String(error)}`,
    );
    assert.equal(error.kind, kind);
    return error;
  }
  throw new assert.AssertionError({ message: `expected ${kind} to be thrown` });
}

// ---------------------------------------------------------------------------
// Authorize URL
// ---------------------------------------------------------------------------

test("the authorize URL is built from fixed hosts with encoded parameters", () => {
  const { client: github } = client(() => jsonResponse({}));
  const url = new URL(
    github.buildAuthorizeUrl({
      clientId: "Iv1.abc",
      redirectUri: "http://localhost:3000/api/v1/integrations/github/callback",
      state: "state+value/with=chars",
      codeChallenge: "challenge",
      access: "public",
    }),
  );
  assert.equal(url.origin, WEB);
  assert.equal(url.pathname, "/login/oauth/authorize");
  assert.equal(url.searchParams.get("state"), "state+value/with=chars");
  assert.equal(url.searchParams.get("code_challenge"), "challenge");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(url.searchParams.has("scope"), false);
});

// ---------------------------------------------------------------------------
// Repository pagination
// ---------------------------------------------------------------------------

test("listRepositories walks every page until the Link header ends", async () => {
  const { client: github, calls } = client((url) => {
    const page = Number(new URL(url).searchParams.get("page"));
    if (page === 1) {
      return jsonResponse([repoRow(1), repoRow(2)], {
        headers: {
          Link: `<${API}/user/repos?page=2>; rel="next", <${API}/user/repos?page=3>; rel="last"`,
          "X-RateLimit-Limit": "5000",
          "X-RateLimit-Remaining": "4998",
          "X-RateLimit-Reset": "1797642000",
        },
      });
    }
    if (page === 2) {
      return jsonResponse([repoRow(3)], {
        headers: {
          Link: `<${API}/user/repos?page=3>; rel="next"`,
          "X-RateLimit-Remaining": "4997",
        },
      });
    }
    return jsonResponse([repoRow(4)], {
      headers: {
        "X-RateLimit-Limit": "5000",
        "X-RateLimit-Remaining": "4996",
        "X-RateLimit-Reset": "1797642000",
      },
    });
  });

  const page = await github.listRepositories("token", { includePrivate: false });

  assert.equal(page.items.length, 4);
  assert.deepEqual(
    page.items.map((item) => item.id),
    [1, 2, 3, 4],
  );
  assert.equal(page.truncated, false);
  assert.equal(page.rateLimit.limit, 5000);
  assert.equal(page.rateLimit.remaining, 4996);
  assert.equal(page.rateLimit.resetAt?.toISOString(), "2026-12-19T01:00:00.000Z");
  assert.equal(calls.length, 3);
  assert.equal(
    calls[0]!.url,
    `${API}/user/repos?affiliation=owner%2Ccollaborator%2Corganization_member&visibility=public&sort=updated&direction=desc&per_page=${GITHUB_PER_PAGE}&page=1`,
  );
});

test("listRepositories stops at the page cap and reports truncation", async () => {
  const { client: github } = client((url) => {
    const page = Number(new URL(url).searchParams.get("page"));
    return jsonResponse([repoRow(page)], {
      headers: {
        Link: `<${API}/user/repos?page=${page + 1}>; rel="next"`,
        "X-RateLimit-Remaining": "4990",
      },
    });
  });

  const result = await github.listRepositories("token", { includePrivate: false });

  assert.equal(result.items.length, GITHUB_MAX_PAGES);
  assert.equal(result.truncated, true);
});

test("listRepositories requests private visibility only when consented", async () => {
  const publicRun = client(() => jsonResponse([]));
  await publicRun.client.listRepositories("token", { includePrivate: false });
  assert.ok(publicRun.calls[0]!.url.includes("visibility=public"));

  const privateRun = client(() => jsonResponse([]));
  await privateRun.client.listRepositories("token", { includePrivate: true });
  assert.ok(privateRun.calls[0]!.url.includes("visibility=all"));
});

test("listRepositories skips malformed rows instead of failing the sync", async () => {
  const { client: github } = client(() =>
    jsonResponse([
      repoRow(1),
      { id: "not-a-number", name: 5 },
      null,
      { name: "missing-id" },
      repoRow(2),
    ]),
  );

  const page = await github.listRepositories("token", { includePrivate: false });
  assert.deepEqual(
    page.items.map((item) => item.id),
    [1, 2],
  );
});

test("listRepositories maps 401, rate limits and outages to typed errors", async () => {
  const unauthorized = client(() =>
    jsonResponse({ message: "Bad credentials" }, { status: 401 }),
  );
  await expectApiError(
    () => unauthorized.client.listRepositories("t", { includePrivate: false }),
    "unauthorized",
  );

  const limited = client(() =>
    jsonResponse({ message: "API rate limit exceeded" }, {
      status: 403,
      headers: {
        "X-RateLimit-Limit": "5000",
        "X-RateLimit-Remaining": "0",
        "X-RateLimit-Reset": "1797642000",
      },
    }),
  );
  const limitedError = await expectApiError(
    () => limited.client.listRepositories("t", { includePrivate: false }),
    "rate_limited",
  );
  assert.equal(limitedError.remaining, 0);
  assert.equal(limitedError.resetAt?.toISOString(), "2026-12-19T01:00:00.000Z");

  const outage = client(() => {
    throw new TypeError("fetch failed");
  });
  await expectApiError(
    () => outage.client.listRepositories("t", { includePrivate: false }),
    "network",
  );

  const garbage = client(() => jsonResponse({ not: "an array" }));
  await expectApiError(
    () => garbage.client.listRepositories("t", { includePrivate: false }),
    "invalid_response",
  );
});

// ---------------------------------------------------------------------------
// Identity
// ---------------------------------------------------------------------------

test("fetchViewer sends a bearer token and parses the account", async () => {
  const { client: github, calls } = client(() =>
    jsonResponse({
      id: 812345678,
      login: "alexrivera",
      name: "Alex Rivera",
      avatar_url: "https://avatars.githubusercontent.com/u/1",
      html_url: "https://github.com/alexrivera",
    }),
  );

  const viewer = await github.fetchViewer("secret-token");
  assert.equal(viewer.login, "alexrivera");
  assert.equal(viewer.id, 812345678);

  const headers = calls[0]!.init?.headers as Record<string, string>;
  assert.equal(headers.Authorization, "Bearer secret-token");
  assert.equal(headers.Accept, "application/vnd.github+json");
  assert.equal(headers["X-GitHub-Api-Version"], "2022-11-28");
  assert.equal(calls[0]!.url, `${API}/user`);
});

test("fetchViewer rejects an unexpected payload shape", async () => {
  const { client: github } = client(() => jsonResponse({ login: "no-id" }));
  await expectApiError(() => github.fetchViewer("t"), "invalid_response");
});

// ---------------------------------------------------------------------------
// Token exchange
// ---------------------------------------------------------------------------

test("exchangeCode posts form-encoded credentials with PKCE", async () => {
  const { client: github, calls } = client(() =>
    jsonResponse({
      access_token: "gho_new_token",
      token_type: "bearer",
      scope: "repo,gist",
      refresh_token: "ghr_new_refresh",
      expires_in: 28800,
      refresh_token_expires_in: 15897600,
    }),
  );

  const token = await github.exchangeCode({
    clientId: "Iv1.abc",
    clientSecret: "shhh",
    code: "auth-code",
    redirectUri: "http://localhost:3000/api/v1/integrations/github/callback",
    codeVerifier: "verifier",
  });

  assert.equal(token.accessToken, "gho_new_token");
  assert.deepEqual(token.scope, ["repo", "gist"]);
  assert.equal(token.refreshToken, "ghr_new_refresh");
  assert.equal(token.expiresIn, 28800);

  const request = calls[0]!;
  assert.equal(request.url, `${WEB}/login/oauth/access_token`);
  assert.equal(request.init?.method, "POST");
  const headers = request.init?.headers as Record<string, string>;
  assert.equal(headers.Accept, "application/json");
  const body = new URLSearchParams(String(request.init?.body));
  assert.equal(body.get("client_id"), "Iv1.abc");
  assert.equal(body.get("client_secret"), "shhh");
  assert.equal(body.get("code"), "auth-code");
  assert.equal(body.get("code_verifier"), "verifier");
  assert.equal(
    body.get("redirect_uri"),
    "http://localhost:3000/api/v1/integrations/github/callback",
  );
});

test("exchangeCode maps GitHub's documented OAuth error codes to safe text", async () => {
  const cases: Array<[string, RegExp]> = [
    ["bad_verification_code", /authorization code is invalid or expired/i],
    ["expired_verification_code", /authorization code is invalid or expired/i],
    ["redirect_uri_mismatch", /callback URL configuration/i],
    ["incorrect_client_credentials", /application credentials/i],
    ["some_new_code", /could not complete the authorization exchange/i],
  ];

  for (const [providerCode, expected] of cases) {
    const { client: github } = client(() =>
      jsonResponse(
        { error: providerCode, error_description: "raw provider text" },
        { status: 400 },
      ),
    );
    const error = await expectApiError(
      () =>
        github.exchangeCode({
          clientId: "c",
          clientSecret: "s",
          code: "x",
          redirectUri: "r",
          codeVerifier: "v",
        }),
      "bad_request",
    );
    assert.match(error.message, expected);
    assert.ok(
      !error.message.includes("raw provider text"),
      "raw provider text leaked into the message",
    );
    assert.equal(error.providerCode, providerCode);
  }
});

test("exchangeCode treats an HTTP 200 error body as a failure", async () => {
  const { client: github } = client(() =>
    jsonResponse({ error: "bad_verification_code" }, { status: 200 }),
  );
  await expectApiError(
    () =>
      github.exchangeCode({
        clientId: "c",
        clientSecret: "s",
        code: "x",
        redirectUri: "r",
        codeVerifier: "v",
      }),
    "bad_request",
  );
});

test("exchangeCode rejects an unparseable token response", async () => {
  const { client: github } = client(() => jsonResponse({ token_type: "bearer" }));
  await expectApiError(
    () =>
      github.exchangeCode({
        clientId: "c",
        clientSecret: "s",
        code: "x",
        redirectUri: "r",
        codeVerifier: "v",
      }),
    "invalid_response",
  );
});

test("refreshAccessToken rotates through the same fixed endpoint", async () => {
  const { client: github, calls } = client(() =>
    jsonResponse({
      access_token: "gho_rotated",
      token_type: "bearer",
      scope: "repo",
      refresh_token: "ghr_rotated",
      expires_in: 28800,
    }),
  );

  const token = await github.refreshAccessToken({
    clientId: "c",
    clientSecret: "s",
    refreshToken: "ghr_old",
  });
  assert.equal(token.accessToken, "gho_rotated");
  const body = new URLSearchParams(String(calls[0]!.init?.body));
  assert.equal(body.get("grant_type"), "refresh_token");
  assert.equal(body.get("refresh_token"), "ghr_old");
});

// ---------------------------------------------------------------------------
// Revocation
// ---------------------------------------------------------------------------

test("revokeToken uses Basic auth and the fixed application path", async () => {
  const { client: github, calls } = client(() => new Response(null, { status: 204 }));

  const revoked = await github.revokeToken("Iv1.abc", "shhh", "gho_token");
  assert.equal(revoked, true);

  const request = calls[0]!;
  assert.equal(
    request.url,
    `${API}/applications/Iv1.abc/token`,
  );
  assert.equal(request.init?.method, "DELETE");
  const headers = request.init?.headers as Record<string, string>;
  assert.equal(
    headers.Authorization,
    `Basic ${Buffer.from("Iv1.abc:shhh", "utf8").toString("base64")}`,
  );
  assert.deepEqual(JSON.parse(String(request.init?.body)), {
    access_token: "gho_token",
  });
});

test("revokeToken is best-effort and never throws", async () => {
  const failing = client(() => {
    throw new TypeError("offline");
  });
  assert.equal(
    await failing.client.revokeToken("c", "s", "t"),
    false,
    "a network failure must not throw",
  );

  const rejected = client(() => jsonResponse({ message: "nope" }, { status: 404 }));
  assert.equal(await rejected.client.revokeToken("c", "s", "t"), false);
});

// ---------------------------------------------------------------------------
// Error hygiene
// ---------------------------------------------------------------------------

test("no error message ever contains a response body or a credential", async () => {
  const { client: github } = client(() =>
    jsonResponse(
      {
        message: "Bad credentials",
        documentation_url: "https://docs.github.com",
        token: "gho_should_not_appear",
      },
      { status: 401 },
    ),
  );

  const error = await expectApiError(() => github.fetchViewer("gho_mine"), "unauthorized");
  assert.ok(!error.message.includes("Bad credentials"));
  assert.ok(!error.message.includes("gho_should_not_appear"));
  assert.ok(!error.message.includes("docs.github.com"));
  assert.ok(!JSON.stringify({ ...error }).includes("gho_mine"));
});

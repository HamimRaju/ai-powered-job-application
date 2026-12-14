import { ObjectId } from "mongodb";
import { GMAIL_READONLY_SCOPE } from "../src/contracts/gmail";
import type {
  CommunicationDocument,
  CommunicationListParams,
  CommunicationListPage,
  CommunicationRepository,
  CommunicationMatchPatch,
} from "../src/modules/communications/communication.types";
import {
  blankSyncState,
  ZERO_SYNC_COUNTERS,
  type EmailSyncStateDocument,
  type EmailSyncStateRepository,
  type SyncRunCounters,
  type SyncRunDocument,
  type SyncRunRepository,
} from "../src/modules/communications/email-sync.repository";
import {
  GmailApiError,
  type GmailClient,
  type GmailHistoryPage,
  type GmailMessagePayload,
  type GmailMessageRef,
  type GmailProfile,
  type GmailTokenResponse,
} from "../src/modules/integrations/gmail-api";
import type { IntegrationDocument } from "../src/modules/integrations/integration.types";
import { encryptSecret } from "../src/modules/integrations/token-crypto";
import { FakeIntegrationRepository } from "./github-fakes";
import {
  FakeApplicationRepository,
  FakeJobRepository,
  FakeRecruiterRepository,
} from "./fakes";

export const TEST_USER = "user-1";
export const TEST_NOW = new Date("2026-12-12T10:00:00.000Z");
export const TEST_SECRET = "test-better-auth-secret-that-is-long-enough";
export const TEST_KEY = "0123456789abcdef0123456789abcdef";
export const ACCOUNT_EMAIL = "owner@example.com";

export { FakeIntegrationRepository };

export function gmailEnv(overrides: Record<string, unknown> = {}) {
  return {
    NODE_ENV: "test",
    BETTER_AUTH_SECRET: TEST_SECRET,
    NEXT_PUBLIC_APP_URL: "http://localhost:3000",
    GMAIL_OAUTH_CLIENT_ID: "test-client-id",
    GMAIL_OAUTH_CLIENT_SECRET: "test-client-secret",
    APP_ENCRYPTION_KEY: TEST_KEY,
    ...overrides,
  };
}

/* ------------------------------------------------------------------ *
 * Scripted Gmail client (mocked — no network, ever)
 * ------------------------------------------------------------------ */

export const sampleProfile: GmailProfile = {
  emailAddress: ACCOUNT_EMAIL,
  messagesTotal: 42,
  threadsTotal: 17,
  historyId: "9000",
};

export const sampleToken: GmailTokenResponse = {
  accessToken: "ya29.test-access-token",
  refreshToken: "1//test-refresh-token",
  expiresIn: 3600,
  scope: [GMAIL_READONLY_SCOPE],
  tokenType: "Bearer",
};

export function messagePayload(
  overrides: Partial<GmailMessagePayload> = {},
): GmailMessagePayload {
  return {
    id: "msg-1",
    threadId: "thread-1",
    historyId: "9001",
    internalDate: new Date("2026-12-11T09:00:00.000Z"),
    labelIds: ["INBOX"],
    snippet: "Thanks for applying — are you free Tuesday?",
    from: "elena@stripe.com",
    fromName: "Elena Rostova",
    to: [ACCOUNT_EMAIL],
    cc: [],
    subject: "Re: Staff Product Designer application",
    rfcMessageId: "<abc@stripe.com>",
    attachmentMeta: [],
    ...overrides,
  };
}

export class FakeGmailClient implements GmailClient {
  tokenResponse: GmailTokenResponse = { ...sampleToken };
  refreshResponse: GmailTokenResponse = {
    ...sampleToken,
    accessToken: "ya29.refreshed-access-token",
    refreshToken: null,
  };
  profile: GmailProfile = { ...sampleProfile };
  messagePages: GmailMessageRef[][] = [];
  metadataById = new Map<string, GmailMessagePayload>();
  historyPages: GmailHistoryPage[] = [];
  exchangeError: unknown = null;
  refreshError: unknown = null;
  profileError: unknown = null;
  /** One-shot errors consumed in order (401-then-refresh, network, …). */
  profileErrors: unknown[] = [];
  historyErrors: unknown[] = [];
  /** Scripted send outcomes consumed in order; successes recorded in sentRaws. */
  sendErrors: unknown[] = [];
  sentRaws: string[] = [];
  sendResult = { id: "sent-msg-1", threadId: "sent-thread-1" };
  revokeResult = true;

  calls = {
    exchange: 0,
    refresh: 0,
    profile: 0,
    listMessages: 0,
    fetchMetadata: [] as string[],
    listHistory: 0,
    revoke: 0,
    send: 0,
  };
  authorizeUrls: string[] = [];
  lastListQuery = "";
  lastHistoryStart: string | null = null;

  buildAuthorizeUrl(input: {
    clientId: string;
    redirectUri: string;
    state: string;
    scope?: string;
    includeGrantedScopes?: boolean;
  }): string {
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    url.searchParams.set("client_id", input.clientId);
    url.searchParams.set("redirect_uri", input.redirectUri);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("scope", input.scope ?? GMAIL_READONLY_SCOPE);
    url.searchParams.set("access_type", "offline");
    url.searchParams.set("prompt", "consent");
    if (input.includeGrantedScopes) {
      url.searchParams.set("include_granted_scopes", "true");
    }
    url.searchParams.set("state", input.state);
    const value = url.toString();
    this.authorizeUrls.push(value);
    return value;
  }

  async exchangeCode(): Promise<GmailTokenResponse> {
    this.calls.exchange += 1;
    if (this.exchangeError) throw this.exchangeError;
    return { ...this.tokenResponse };
  }

  async refreshAccessToken(): Promise<GmailTokenResponse> {
    this.calls.refresh += 1;
    if (this.refreshError) throw this.refreshError;
    return { ...this.refreshResponse };
  }

  async revokeToken(): Promise<boolean> {
    this.calls.revoke += 1;
    return this.revokeResult;
  }

  async fetchProfile(): Promise<GmailProfile> {
    this.calls.profile += 1;
    const queued = this.profileErrors.shift();
    if (queued) throw queued;
    if (this.profileError) throw this.profileError;
    return { ...this.profile };
  }

  async listMessages(
    _token: string,
    input: { query: string; maxResults: number; pageToken?: string | null },
  ) {
    this.calls.listMessages += 1;
    this.lastListQuery = input.query;
    const index = input.pageToken ? Number(input.pageToken) : 0;
    const messages = this.messagePages[index] ?? [];
    return {
      messages,
      nextPageToken:
        index + 1 < this.messagePages.length ? String(index + 1) : null,
      resultSizeEstimate: this.messagePages.flat().length,
    };
  }

  async fetchMessageMetadata(
    _token: string,
    messageId: string,
  ): Promise<GmailMessagePayload> {
    this.calls.fetchMetadata.push(messageId);
    const payload = this.metadataById.get(messageId);
    if (!payload) {
      throw new GmailApiError("provider_error", "missing fixture", { status: 404 });
    }
    return payload;
  }

  async listHistory(
    _token: string,
    input: { startHistoryId: string; maxResults: number; pageToken?: string | null },
  ): Promise<GmailHistoryPage> {
    this.calls.listHistory += 1;
    this.lastHistoryStart = input.startHistoryId;
    const queued = this.historyErrors.shift();
    if (queued) throw queued;
    const index = input.pageToken ? Number(input.pageToken) : 0;
    const page = this.historyPages[index];
    if (!page) {
      throw new GmailApiError("expired_history", "expired", { status: 404 });
    }
    return page;
  }

  async sendMessage(
    _accessToken: string,
    input: { raw: string },
  ): Promise<{ id: string; threadId: string }> {
    this.calls.send += 1;
    const queued = this.sendErrors.shift();
    if (queued) throw queued;
    this.sentRaws.push(input.raw);
    return { ...this.sendResult };
  }
}

/* ------------------------------------------------------------------ *
 * In-memory communications repository (real dedupe/filter semantics)
 * ------------------------------------------------------------------ */

function cmpText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export class FakeCommunicationRepository implements CommunicationRepository {
  documents: CommunicationDocument[] = [];

  seed(document: CommunicationDocument): CommunicationDocument {
    this.documents.push(document);
    return document;
  }

  async insertIfAbsent(userId: string, document: CommunicationDocument) {
    const existing = this.documents.find(
      (row) =>
        row.userId === userId &&
        row.integrationId.equals(document.integrationId) &&
        row.gmailMessageId === document.gmailMessageId,
    );
    if (existing) return { inserted: false, document: existing };
    this.documents.push({ ...document, userId });
    return { inserted: true, document };
  }

  async findById(userId: string, id: ObjectId) {
    return (
      this.documents.find(
        (row) => row.userId === userId && row._id.equals(id),
      ) ?? null
    );
  }

  async findByGmailMessageId(
    userId: string,
    integrationId: ObjectId,
    gmailMessageId: string,
  ) {
    return (
      this.documents.find(
        (row) =>
          row.userId === userId &&
          row.integrationId.equals(integrationId) &&
          row.gmailMessageId === gmailMessageId,
      ) ?? null
    );
  }

  async findExistingGmailIds(
    userId: string,
    integrationId: ObjectId,
    gmailMessageIds: string[],
  ) {
    const wanted = new Set(gmailMessageIds);
    return new Set(
      this.documents
        .filter(
          (row) =>
            row.userId === userId &&
            row.integrationId.equals(integrationId) &&
            wanted.has(row.gmailMessageId),
        )
        .map((row) => row.gmailMessageId),
    );
  }

  async list(
    userId: string,
    params: CommunicationListParams,
  ): Promise<CommunicationListPage> {
    let items = this.documents.filter((row) => row.userId === userId);
    if (params.direction) items = items.filter((r) => r.direction === params.direction);
    if (params.matchStates?.length) {
      items = items.filter((r) => params.matchStates!.includes(r.matchState));
    } else if (params.matchState) {
      items = items.filter((r) => r.matchState === params.matchState);
    }
    if (params.applicationId) {
      items = items.filter((r) => r.applicationId?.equals(params.applicationId!));
    }
    if (params.recruiterId) {
      items = items.filter((r) => r.recruiterId?.equals(params.recruiterId!));
    }
    if (params.threadId) items = items.filter((r) => r.threadId === params.threadId);
    if (params.search) {
      const q = params.search.toLowerCase();
      items = items.filter(
        (r) =>
          r.subject.toLowerCase().includes(q) ||
          r.from.toLowerCase().includes(q) ||
          (r.fromName ?? "").toLowerCase().includes(q) ||
          r.snippet.toLowerCase().includes(q),
      );
    }
    items.sort((a, b) => {
      const byDate = b.internalDate.getTime() - a.internalDate.getTime();
      if (byDate !== 0) return byDate;
      return cmpText(b._id.toHexString(), a._id.toHexString());
    });
    if (params.cursor?.v) {
      const cursorDate = new Date(params.cursor.v);
      items = items.filter(
        (r) =>
          r.internalDate.getTime() < cursorDate.getTime() ||
          (r.internalDate.getTime() === cursorDate.getTime() &&
            r._id.toHexString() < params.cursor!.i),
      );
    }
    const page = items.slice(0, params.limit + 1);
    const hasMore = page.length > params.limit;
    const pageItems = hasMore ? page.slice(0, params.limit) : page;
    const last = pageItems[pageItems.length - 1];
    return {
      items: pageItems,
      nextCursor:
        hasMore && last
          ? { v: last.internalDate.toISOString(), i: last._id.toHexString() }
          : null,
    };
  }

  async listThread(userId: string, threadId: string) {
    return this.documents
      .filter((row) => row.userId === userId && row.threadId === threadId)
      .sort((a, b) => a.internalDate.getTime() - b.internalDate.getTime());
  }

  async findRecentConfirmed(userId: string, limit: number) {
    return this.documents
      .filter((row) => row.userId === userId && row.matchState === "confirmed")
      .sort((a, b) => b.internalDate.getTime() - a.internalDate.getTime())
      .slice(0, limit);
  }

  async countByMatchState(userId: string, matchState: CommunicationDocument["matchState"]) {
    return this.documents.filter(
      (row) => row.userId === userId && row.matchState === matchState,
    ).length;
  }

  async countForUser(userId: string) {
    return this.documents.filter((row) => row.userId === userId).length;
  }

  async updateMatch(
    userId: string,
    id: ObjectId,
    patch: CommunicationMatchPatch,
    now: Date,
  ) {
    const document = this.documents.find(
      (row) => row.userId === userId && row._id.equals(id),
    );
    if (!document) return null;
    document.recruiterId = patch.recruiterId;
    document.applicationId = patch.applicationId;
    document.matchState = patch.matchState;
    document.matchSource = patch.matchSource;
    document.matchSuggestion = patch.matchSuggestion;
    document.processedAt = now;
    document.updatedAt = now;
    return document;
  }

  async markDeletedInGmail(
    userId: string,
    integrationId: ObjectId,
    gmailMessageId: string,
    now: Date,
  ) {
    const document = this.documents.find(
      (row) =>
        row.userId === userId &&
        row.integrationId.equals(integrationId) &&
        row.gmailMessageId === gmailMessageId,
    );
    if (!document || document.deletedInGmail) return false;
    document.deletedInGmail = true;
    document.updatedAt = now;
    return true;
  }

  async deleteAllForUser(userId: string) {
    const before = this.documents.length;
    this.documents = this.documents.filter((row) => row.userId !== userId);
    return before - this.documents.length;
  }
}

/* ------------------------------------------------------------------ *
 * In-memory sync state + runs repositories
 * ------------------------------------------------------------------ */

export class FakeEmailSyncStateRepository implements EmailSyncStateRepository {
  documents = new Map<string, EmailSyncStateDocument>();

  private key(integrationId: ObjectId): string {
    return integrationId.toHexString();
  }

  seed(document: EmailSyncStateDocument): EmailSyncStateDocument {
    this.documents.set(this.key(document.integrationId), document);
    return document;
  }

  blank(userId: string, integrationId: ObjectId, now = TEST_NOW) {
    return blankSyncState(userId, integrationId, now);
  }

  async ensureState(userId: string, integrationId: ObjectId, now: Date) {
    const existing = this.documents.get(this.key(integrationId));
    if (existing && existing.userId === userId) return existing;
    const document = blankSyncState(userId, integrationId, now);
    this.documents.set(this.key(integrationId), document);
    return document;
  }

  async getByIntegration(userId: string, integrationId: ObjectId) {
    const document = this.documents.get(this.key(integrationId));
    return document && document.userId === userId ? document : null;
  }

  async acquireLock(
    userId: string,
    integrationId: ObjectId,
    owner: string,
    expiresAt: Date,
    now: Date,
  ) {
    const document = await this.getByIntegration(userId, integrationId);
    if (!document) return null;
    const free =
      !document.lockOwner ||
      document.lockOwner === owner ||
      (document.lockExpiresAt !== null && document.lockExpiresAt <= now);
    if (!free) return null;
    document.lockOwner = owner;
    document.lockExpiresAt = expiresAt;
    document.updatedAt = now;
    return document;
  }

  async releaseLock(
    userId: string,
    integrationId: ObjectId,
    owner: string,
    now: Date,
  ) {
    const document = await this.getByIntegration(userId, integrationId);
    if (document && document.lockOwner === owner) {
      document.lockOwner = null;
      document.lockExpiresAt = null;
      document.updatedAt = now;
    }
  }

  async finishSuccess(
    userId: string,
    integrationId: ObjectId,
    owner: string,
    patch: Parameters<EmailSyncStateRepository["finishSuccess"]>[3],
  ) {
    const document = await this.getByIntegration(userId, integrationId);
    if (!document || document.lockOwner !== owner) return false;
    document.cursorState = patch.cursorState;
    document.historyId = patch.historyId;
    document.lastSyncAt = patch.lastSyncAt;
    if (patch.lastSuccessAt) document.lastSuccessAt = patch.lastSuccessAt;
    document.lastOutcome = patch.lastOutcome;
    document.initialSyncCompleted = patch.initialSyncCompleted;
    document.lockOwner = null;
    document.lockExpiresAt = null;
    document.updatedAt = patch.now;
    return true;
  }

  async finishFailure(
    userId: string,
    integrationId: ObjectId,
    owner: string,
    patch: Parameters<EmailSyncStateRepository["finishFailure"]>[3],
  ) {
    const document = await this.getByIntegration(userId, integrationId);
    if (!document || document.lockOwner !== owner) return false;
    document.lastSyncAt = patch.lastSyncAt;
    document.lastOutcome = patch.lastOutcome;
    if (patch.cursorState) document.cursorState = patch.cursorState;
    document.lockOwner = null;
    document.lockExpiresAt = null;
    document.updatedAt = patch.now;
    return true;
  }

  async clearLockForIntegration(userId: string, integrationId: ObjectId, now: Date) {
    const document = await this.getByIntegration(userId, integrationId);
    if (!document) return;
    document.lockOwner = null;
    document.lockExpiresAt = null;
    document.updatedAt = now;
  }

  async deleteForIntegration(userId: string, integrationId: ObjectId) {
    const document = await this.getByIntegration(userId, integrationId);
    if (!document) return false;
    return this.documents.delete(this.key(integrationId));
  }
}

export class FakeSyncRunRepository implements SyncRunRepository {
  documents: SyncRunDocument[] = [];

  async create(
    userId: string,
    integrationId: ObjectId,
    input: { type: SyncRunDocument["type"]; trigger: SyncRunDocument["trigger"]; startedAt: Date },
  ) {
    const document: SyncRunDocument = {
      _id: new ObjectId(),
      userId,
      integrationId,
      type: input.type,
      trigger: input.trigger,
      startedAt: input.startedAt,
      finishedAt: null,
      outcome: "running",
      counters: { ...ZERO_SYNC_COUNTERS },
      error: null,
      durationMs: null,
    };
    this.documents.push(document);
    return document;
  }

  async updateType(userId: string, runId: ObjectId, type: SyncRunDocument["type"]) {
    const document = this.documents.find(
      (row) => row.userId === userId && row._id.equals(runId),
    );
    if (document) document.type = type;
  }

  async finish(
    userId: string,
    runId: ObjectId,
    outcome: Exclude<SyncRunDocument["outcome"], "running">,
    counters: SyncRunCounters,
    error: { code: string | null; message: string | null } | null,
    durationMs: number,
    finishedAt: Date,
  ) {
    const document = this.documents.find(
      (row) => row.userId === userId && row._id.equals(runId),
    );
    if (!document) return;
    document.outcome = outcome;
    document.counters = { ...counters };
    document.error = error;
    document.durationMs = durationMs;
    document.finishedAt = finishedAt;
  }

  async latest(userId: string, integrationId: ObjectId) {
    const rows = this.documents
      .filter((row) => row.userId === userId && row.integrationId.equals(integrationId))
      .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());
    return rows[0] ?? null;
  }

  async listRecent(userId: string, integrationId: ObjectId, limit: number) {
    return this.documents
      .filter((row) => row.userId === userId && row.integrationId.equals(integrationId))
      .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())
      .slice(0, limit);
  }

  async deleteForIntegration(userId: string, integrationId: ObjectId) {
    const before = this.documents.length;
    this.documents = this.documents.filter(
      (row) => !(row.userId === userId && row.integrationId.equals(integrationId)),
    );
    return before - this.documents.length;
  }
}

/* ------------------------------------------------------------------ *
 * Harness
 * ------------------------------------------------------------------ */

export type GmailHarness = {
  env: ReturnType<typeof gmailEnv>;
  integrations: FakeIntegrationRepository;
  communications: FakeCommunicationRepository;
  syncStates: FakeEmailSyncStateRepository;
  syncRuns: FakeSyncRunRepository;
  client: FakeGmailClient;
  recruiters: FakeRecruiterRepository;
  applications: FakeApplicationRepository;
  jobs: FakeJobRepository;
  deps: {
    env: ReturnType<typeof gmailEnv>;
    integrations: FakeIntegrationRepository;
    communications: FakeCommunicationRepository;
    syncStates: FakeEmailSyncStateRepository;
    syncRuns: FakeSyncRunRepository;
    gmailClient: FakeGmailClient;
    recruiters: FakeRecruiterRepository;
    applications: FakeApplicationRepository;
    jobs: FakeJobRepository;
    now: () => Date;
  };
  integration: IntegrationDocument;
};

export function connectedIntegration(
  overrides: Partial<IntegrationDocument> = {},
): IntegrationDocument {
  return {
    _id: new ObjectId(),
    userId: TEST_USER,
    provider: "gmail",
    status: "connected",
    scopes: [GMAIL_READONLY_SCOPE],
    accessTokenEncrypted: encryptSecret("ya29.stored-access", TEST_KEY),
    refreshTokenEncrypted: encryptSecret("1//stored-refresh", TEST_KEY),
    apiKeyEncrypted: null,
    tokenExpiresAt: new Date(TEST_NOW.getTime() + 50 * 60_000),
    encryptionMeta: { alg: "AES-256-GCM", keyVersion: 1 },
    config: {
      gmail: {
        emailAddress: ACCOUNT_EMAIL,
        messagesTotal: 42,
        threadsTotal: 17,
      },
    },
    lastOutcome: "connected",
    lastSuccessAt: null,
    consecutiveFailures: 0,
    connectedAt: TEST_NOW,
    createdAt: TEST_NOW,
    updatedAt: TEST_NOW,
    ...overrides,
  };
}

export function makeGmailHarness(
  options: {
    env?: Record<string, unknown>;
    integration?: IntegrationDocument | null;
    seedState?: boolean;
  } = {},
): GmailHarness {
  const env = gmailEnv(options.env ?? {});
  const integrations = new FakeIntegrationRepository();
  const communications = new FakeCommunicationRepository();
  const syncStates = new FakeEmailSyncStateRepository();
  const syncRuns = new FakeSyncRunRepository();
  const client = new FakeGmailClient();
  const recruiters = new FakeRecruiterRepository();
  const applications = new FakeApplicationRepository();
  const jobs = new FakeJobRepository();

  const integration =
    options.integration === null
      ? connectedIntegration()
      : (options.integration ?? connectedIntegration());
  if (options.integration !== null) {
    integrations.seed(integration);
  }
  if (options.seedState) {
    syncStates.seed(syncStates.blank(TEST_USER, integration._id));
  }

  const deps = {
    env,
    integrations,
    communications,
    syncStates,
    syncRuns,
    gmailClient: client,
    recruiters,
    applications,
    jobs,
    now: () => TEST_NOW,
  };

  return {
    env,
    integrations,
    communications,
    syncStates,
    syncRuns,
    client,
    recruiters,
    applications,
    jobs,
    deps,
    integration,
  };
}

export function seedCommunication(
  harness: GmailHarness,
  overrides: Partial<CommunicationDocument> = {},
): CommunicationDocument {
  const document: CommunicationDocument = {
    _id: new ObjectId(),
    userId: TEST_USER,
    integrationId: harness.integration._id,
    gmailMessageId: "msg-seed-1",
    threadId: "thread-seed-1",
    internalDate: new Date("2026-12-11T08:00:00.000Z"),
    direction: "inbound",
    from: "elena@stripe.com",
    fromName: "Elena Rostova",
    to: [ACCOUNT_EMAIL],
    cc: [],
    subject: "Re: Staff Product Designer application",
    snippet: "Seeded snippet",
    rfcMessageId: null,
    attachmentMeta: [],
    recruiterId: null,
    applicationId: null,
    matchState: "unmatched",
    matchSource: null,
    matchSuggestion: null,
    sendAttemptId: null,
    deletedInGmail: false,
    processedAt: TEST_NOW,
    createdAt: TEST_NOW,
    updatedAt: TEST_NOW,
    ...overrides,
  };
  return harness.communications.seed(document);
}

import { ObjectId } from "mongodb";
import type { ApplicationDocument } from "../src/modules/applications/application.types";
import type { ArtifactDocument } from "../src/modules/artifacts/artifact.types";
import type { DocumentRow } from "../src/modules/documents/document.types";
import type { EmailSendAttemptDocument } from "../src/modules/followups/send-attempt.repository";
import type { JobDocument } from "../src/modules/jobs/job.types";
import type { RecruiterDocument } from "../src/modules/recruiters/recruiter.types";
import { getBangladeshDateParts } from "../src/modules/followups/business-days";
import {
  FakeSyncRunRepository,
  FakeEmailSyncStateRepository,
  connectedIntegration,
  gmailEnv,
  TEST_NOW,
  TEST_USER,
} from "./gmail-fakes";
import { FakeIntegrationRepository } from "./github-fakes";
import {
  FakeApplicationRepository,
  FakeJobRepository,
  FakeRecruiterRepository,
} from "./fakes";
import type {
  DashboardGranularity,
  DashboardRepository,
  DashboardSeriesRow,
} from "../src/modules/dashboard/dashboard.repository";

const SUBMITTED_STATUSES = [
  "applied",
  "assessment",
  "interview",
  "offer",
  "rejected",
  "withdrawn",
] as const;

export function submittedInstantOf(
  application: ApplicationDocument,
): Date | null {
  if (application.submittedAt) return application.submittedAt;
  const entry = application.statusHistory.find((item) =>
    (SUBMITTED_STATUSES as readonly string[]).includes(item.to),
  );
  return entry?.at ?? null;
}

function bucketKey(instant: Date, granularity: DashboardGranularity): string {
  const parts = getBangladeshDateParts(instant);
  if (granularity === "month") {
    return `${parts.year}-${String(parts.month).padStart(2, "0")}`;
  }
  return `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
}

export type DashboardFakeSources = {
  jobs: () => JobDocument[];
  applications: () => ApplicationDocument[];
  recruiters: () => RecruiterDocument[];
  documents: DocumentRow[];
  artifacts: ArtifactDocument[];
  attempts: EmailSendAttemptDocument[];
};

export class FakeDashboardRepository implements DashboardRepository {
  constructor(private sources: DashboardFakeSources) {}

  private userJobs(userId: string) {
    return this.sources.jobs().filter((job) => job.userId === userId);
  }
  private userApplications(userId: string) {
    return this.sources
      .applications()
      .filter((application) => application.userId === userId);
  }

  async countJobs(userId: string, from: Date, toExclusive: Date) {
    const jobs = this.userJobs(userId);
    return {
      total: jobs.length,
      inPeriod: jobs.filter(
        (job) => job.createdAt >= from && job.createdAt < toExclusive,
      ).length,
    };
  }

  async countApplicationsByStatus(userId: string) {
    const map = new Map<string, number>();
    for (const application of this.userApplications(userId)) {
      map.set(application.status, (map.get(application.status) ?? 0) + 1);
    }
    return map;
  }

  async countSubmitted(userId: string, from: Date, toExclusive: Date) {
    return this.userApplications(userId).filter((application) => {
      const at = submittedInstantOf(application);
      return at !== null && at >= from && at < toExclusive;
    }).length;
  }

  async countOutcomeEvents(
    userId: string,
    from: Date,
    toExclusive: Date,
    toStatus: "interview" | "offer" | "rejected",
  ) {
    let count = 0;
    for (const application of this.userApplications(userId)) {
      for (const entry of application.statusHistory) {
        if (
          entry.to === toStatus &&
          entry.at >= from &&
          entry.at < toExclusive
        ) {
          count += 1;
        }
      }
    }
    return count;
  }

  async series(
    userId: string,
    from: Date,
    toExclusive: Date,
    granularity: DashboardGranularity,
  ): Promise<DashboardSeriesRow[]> {
    const counts = new Map<string, number>();
    const add = (kind: string, instant: Date | null) => {
      if (!instant || instant < from || instant >= toExclusive) return;
      const key = `${kind}:${bucketKey(instant, granularity)}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    };
    for (const job of this.userJobs(userId)) add("jobsCreated", job.createdAt);
    for (const application of this.userApplications(userId)) {
      add("applicationsCreated", application.createdAt);
      add("submitted", submittedInstantOf(application));
      for (const entry of application.statusHistory) {
        if (
          entry.to === "interview" ||
          entry.to === "offer" ||
          entry.to === "rejected"
        ) {
          add(entry.to, entry.at);
        }
      }
    }
    return [...counts.entries()].map(([key, count]) => {
      const separator = key.indexOf(":");
      return {
        kind: key.slice(0, separator) as DashboardSeriesRow["kind"],
        bucket: key.slice(separator + 1),
        count,
      };
    });
  }

  async listRecentJobs(userId: string, limit: number) {
    return this.userJobs(userId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, limit);
  }

  async listRecentApplications(userId: string, limit: number) {
    return this.userApplications(userId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, limit);
  }

  async listRecentRecruiters(userId: string, limit: number) {
    return this.sources
      .recruiters()
      .filter((recruiter) => recruiter.userId === userId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, limit);
  }

  async listRecentDocuments(userId: string, limit: number) {
    return this.sources.documents
      .filter((doc) => doc.userId === userId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, limit);
  }

  async listRecentArtifacts(userId: string, limit: number) {
    return this.sources.artifacts
      .filter((artifact) => artifact.userId === userId)
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
      .slice(0, limit);
  }

  async listRecentSendAttempts(userId: string, limit: number) {
    return this.sources.attempts
      .filter((attempt) => attempt.userId === userId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, limit);
  }
}

export type DashboardHarness = {
  env: ReturnType<typeof gmailEnv>;
  jobs: FakeJobRepository;
  applications: FakeApplicationRepository;
  recruiters: FakeRecruiterRepository;
  integrations: FakeIntegrationRepository;
  syncStates: FakeEmailSyncStateRepository;
  syncRuns: FakeSyncRunRepository;
  dashboard: FakeDashboardRepository;
  documents: DocumentRow[];
  artifacts: ArtifactDocument[];
  attempts: EmailSendAttemptDocument[];
  deps: Record<string, unknown>;
};

export function makeDashboardHarness(
  options: {
    now?: Date;
    followUpLister?: unknown;
    lastSyncAt?: Date | null;
  } = {},
): DashboardHarness {
  const now = options.now ?? TEST_NOW;
  const env = gmailEnv();
  const jobs = new FakeJobRepository();
  const applications = new FakeApplicationRepository();
  const recruiters = new FakeRecruiterRepository();
  const integrations = new FakeIntegrationRepository();
  const syncStates = new FakeEmailSyncStateRepository();
  const syncRuns = new FakeSyncRunRepository();
  const documents: DocumentRow[] = [];
  const artifacts: ArtifactDocument[] = [];
  const attempts: EmailSendAttemptDocument[] = [];

  const integration = connectedIntegration();
  integrations.seed(integration);
  const state = syncStates.blank(TEST_USER, integration._id, now);
  state.cursorState = "valid";
  state.historyId = "9000";
  state.initialSyncCompleted = true;
  state.lastSuccessAt = options.lastSyncAt === undefined ? now : options.lastSyncAt;
  state.lastSyncAt = state.lastSuccessAt;
  syncStates.seed(state);

  const dashboard = new FakeDashboardRepository({
    jobs: () => [...jobs.documents.values()],
    applications: () => [...applications.documents.values()],
    recruiters: () => [...recruiters.documents.values()],
    documents,
    artifacts,
    attempts,
  });

  const deps = {
    env,
    dashboard,
    integrations,
    syncStates,
    followUpLister:
      options.followUpLister ?? (async () => ({ items: [] })),
    now: () => now,
  };

  return {
    env,
    jobs,
    applications,
    recruiters,
    integrations,
    syncStates,
    syncRuns,
    dashboard,
    documents,
    artifacts,
    attempts,
    deps,
  };
}

export function dashboardDocument(
  overrides: Partial<DocumentRow> = {},
): DocumentRow {
  return {
    _id: new ObjectId(),
    userId: TEST_USER,
    kind: "upload",
    state: "stored",
    gridFsFileId: null,
    format: "pdf",
    originalName: "portfolio.pdf",
    mimeType: "application/pdf",
    sizeBytes: 1234,
    sha256: "a".repeat(64),
    applicationId: null,
    isSnapshot: false,
    createdAt: TEST_NOW,
    updatedAt: TEST_NOW,
    readyAt: TEST_NOW,
    ...overrides,
  };
}

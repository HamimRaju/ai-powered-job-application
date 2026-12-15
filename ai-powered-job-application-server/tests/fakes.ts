import { ObjectId } from "mongodb";
import type {
  JobInput,
  JobUpdateInput,
} from "../src/contracts/jobs";
import { DuplicateKeyError } from "../src/errors";
import type {
  JobDocument,
  JobListPage,
  JobListParams,
  JobRepository,
  LinkedApplication,
} from "../src/modules/jobs/job.types";
import type {
  ApplicationDocument,
  ApplicationListPage,
  ApplicationListParams,
  ApplicationRepository,
  StatusChangeWrite,
} from "../src/modules/applications/application.types";
import type {
  RecruiterDocument,
  RecruiterListPage,
  RecruiterListParams,
  RecruiterPatch,
  RecruiterRepository,
} from "../src/modules/recruiters/recruiter.types";
import type { VerificationHistoryEntry } from "../src/modules/recruiters/recruiter.types";

/** In-memory `jobs` repository with real filtering/paging semantics. */
export class FakeJobRepository implements JobRepository {
  documents = new Map<string, JobDocument>();
  /** jobIdHex → active application, mimicking `applications` lookups. */
  activeApplications = new Map<string, LinkedApplication>();
  applicationCounts = new Map<string, number>();
  failInsertWithDuplicate = false;
  deletedApplicationCounts: number[] = [];
  seenUserIds: string[] = [];

  private track(userId: string) {
    this.seenUserIds.push(userId);
  }

  seed(userId: string, overrides: Partial<JobDocument> = {}): JobDocument {
    const now = new Date();
    const document: JobDocument = {
      _id: new ObjectId(),
      userId,
      title: "Staff Product Designer",
      company: "Linear",
      location: "US / EU",
      employmentType: "full_time",
      workMode: "remote",
      salaryRange: null,
      url: null,
      deadline: null,
      description: "A long enough job description for validation.".repeat(2),
      source: "manual",
      createdAt: now,
      updatedAt: now,
      ...overrides,
    };
    this.documents.set(document._id.toHexString(), document);
    return document;
  }

  async insert(userId: string, input: JobInput, urlNormalized: string | null) {
    this.track(userId);
    if (this.failInsertWithDuplicate) throw new DuplicateKeyError();
    const now = new Date();
    const document: JobDocument = {
      _id: new ObjectId(),
      userId,
      title: input.title,
      company: input.company,
      location: input.location ?? null,
      employmentType: input.employmentType,
      workMode: input.workMode,
      salaryRange: input.salaryRange ?? null,
      url: input.url ?? null,
      ...(urlNormalized ? { urlNormalized } : {}),
      deadline: input.deadline ? new Date(`${input.deadline}T00:00:00.000Z`) : null,
      description: input.description,
      source: input.source,
      createdAt: now,
      updatedAt: now,
    };
    this.documents.set(document._id.toHexString(), document);
    return document;
  }

  async findById(userId: string, id: ObjectId) {
    this.track(userId);
    const document = this.documents.get(id.toHexString());
    return document && document.userId === userId ? document : null;
  }

  async findByNormalizedUrl(userId: string, urlNormalized: string) {
    this.track(userId);
    for (const document of this.documents.values()) {
      if (document.userId === userId && document.urlNormalized === urlNormalized) {
        return document;
      }
    }
    return null;
  }

  async findSoftDuplicate(userId: string, title: string, company: string) {
    this.track(userId);
    for (const document of this.documents.values()) {
      if (
        document.userId === userId &&
        document.title.trim().toLowerCase() === title.trim().toLowerCase() &&
        document.company.trim().toLowerCase() === company.trim().toLowerCase()
      ) {
        return document;
      }
    }
    return null;
  }

  async list(userId: string, params: JobListParams): Promise<JobListPage> {
    this.track(userId);
    const { query, cursor } = params;
    let items = [...this.documents.values()].filter((d) => d.userId === userId);

    if (query.search) {
      const q = query.search.toLowerCase();
      items = items.filter(
        (d) =>
          d.title.toLowerCase().includes(q) ||
          d.company.toLowerCase().includes(q) ||
          (d.location ?? "").toLowerCase().includes(q),
      );
    }
    if (query.company) {
      items = items.filter(
        (d) => d.company.toLowerCase() === query.company?.toLowerCase(),
      );
    }
    if (query.workMode) items = items.filter((d) => d.workMode === query.workMode);
    if (query.employmentType) {
      items = items.filter((d) => d.employmentType === query.employmentType);
    }
    if (query.createdFrom) {
      const from = new Date(`${query.createdFrom}T00:00:00.000Z`);
      items = items.filter((d) => d.createdAt >= from);
    }
    if (query.createdTo) {
      const to = new Date(`${query.createdTo}T23:59:59.999Z`);
      items = items.filter((d) => d.createdAt <= to);
    }

    const compare = (a: JobDocument, b: JobDocument): number => {
      switch (query.sort) {
        case "created_asc":
          return a.createdAt.getTime() - b.createdAt.getTime();
        case "deadline_asc":
          return (a.deadline?.getTime() ?? Infinity) - (b.deadline?.getTime() ?? Infinity);
        case "company_asc":
          return a.company.localeCompare(b.company);
        default:
          return b.createdAt.getTime() - a.createdAt.getTime();
      }
    };
    items.sort((a, b) => compare(a, b) || a._id.toHexString().localeCompare(b._id.toHexString()));

    if (cursor) {
      const index = items.findIndex((d) => d._id.toHexString() === cursor.i);
      items = index >= 0 ? items.slice(index + 1) : [];
    }

    const hasMore = items.length > query.limit;
    const page = hasMore ? items.slice(0, query.limit) : items;
    const last = page[page.length - 1];
    return {
      items: page,
      nextCursor:
        hasMore && last
          ? { v: last.createdAt.toISOString(), i: last._id.toHexString() }
          : null,
    };
  }

  async update(
    userId: string,
    id: ObjectId,
    patch: Partial<Omit<JobUpdateInput, "expectedUpdatedAt">>,
    expectedUpdatedAt: Date,
    urlNormalized: string | null,
  ) {
    this.track(userId);
    const document = this.documents.get(id.toHexString());
    if (!document || document.userId !== userId) return null;
    if (document.updatedAt.getTime() !== expectedUpdatedAt.getTime()) return null;
    const next: JobDocument = { ...document };
    if (patch.title !== undefined) next.title = patch.title;
    if (patch.company !== undefined) next.company = patch.company;
    if (patch.location !== undefined) next.location = patch.location;
    if (patch.description !== undefined) next.description = patch.description;
    if (patch.deadline !== undefined) {
      next.deadline = patch.deadline
        ? new Date(`${patch.deadline}T00:00:00.000Z`)
        : null;
    }
    if (patch.url !== undefined) {
      next.url = patch.url;
      if (patch.url && urlNormalized) next.urlNormalized = urlNormalized;
      else delete next.urlNormalized;
    }
    next.updatedAt = new Date(document.updatedAt.getTime() + 1000);
    this.documents.set(id.toHexString(), next);
    return next;
  }

  async delete(userId: string, id: ObjectId) {
    this.track(userId);
    const document = this.documents.get(id.toHexString());
    if (!document || document.userId !== userId) return false;
    return this.documents.delete(id.toHexString());
  }

  async findIdsByFilters(
    userId: string,
    filters: { search?: string; company?: string; jobTitle?: string },
  ) {
    this.track(userId);
    const matches = [...this.documents.values()].filter((d) => {
      if (d.userId !== userId) return false;
      if (filters.company && d.company.toLowerCase() !== filters.company.toLowerCase()) {
        return false;
      }
      if (filters.jobTitle && !d.title.toLowerCase().includes(filters.jobTitle.toLowerCase())) {
        return false;
      }
      if (filters.search) {
        const q = filters.search.toLowerCase();
        const hit =
          d.title.toLowerCase().includes(q) ||
          d.company.toLowerCase().includes(q) ||
          (d.location ?? "").toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
    return matches.map((d) => d._id);
  }

  async findByIds(userId: string, ids: ObjectId[]) {
    this.track(userId);
    const wanted = new Set(ids.map((id) => id.toHexString()));
    return [...this.documents.values()].filter(
      (d) => d.userId === userId && wanted.has(d._id.toHexString()),
    );
  }

  async countApplications(userId: string, jobId: ObjectId) {
    this.track(userId);
    return this.applicationCounts.get(jobId.toHexString()) ?? 0;
  }

  async deleteApplications(userId: string, jobId: ObjectId) {
    this.track(userId);
    const count = this.applicationCounts.get(jobId.toHexString()) ?? 0;
    this.deletedApplicationCounts.push(count);
    this.applicationCounts.delete(jobId.toHexString());
    this.activeApplications.delete(jobId.toHexString());
    return count;
  }

  async findActiveApplication(userId: string, jobId: ObjectId) {
    this.track(userId);
    return this.activeApplications.get(jobId.toHexString()) ?? null;
  }

  async findActiveApplicationsByJobIds(userId: string, jobIds: ObjectId[]) {
    this.track(userId);
    const map = new Map<string, LinkedApplication>();
    for (const jobId of jobIds) {
      const linked = this.activeApplications.get(jobId.toHexString());
      if (linked) map.set(jobId.toHexString(), linked);
    }
    return map;
  }
}

/** In-memory `applications` repository with real paging semantics. */
export class FakeApplicationRepository implements ApplicationRepository {
  documents = new Map<string, ApplicationDocument>();
  failInsertWithDuplicate = false;
  /** Makes the next `changeStatus` CAS miss (simulates a concurrent writer). */
  failNextChangeStatus = false;
  seenUserIds: string[] = [];

  private track(userId: string) {
    this.seenUserIds.push(userId);
  }

  seed(userId: string, jobId: ObjectId, overrides: Partial<ApplicationDocument> = {}): ApplicationDocument {
    const now = new Date();
    const document: ApplicationDocument = {
      _id: new ObjectId(),
      userId,
      jobId,
      activeJobKey: `${userId}:${jobId.toHexString()}`,
      status: "saved",
      statusHistory: [{ from: null, to: "saved", at: now, note: "created" }],
      recruiterId: null,
      submittedDocumentVersions: [],
      submittedAt: null,
      appliedVia: null,
      followupCount: 0,
      followupHistory: [],
      lastCommunicationAt: null,
      lastOutboundAt: null,
      lastInboundAt: null,
      notes: null,
      createdAt: now,
      updatedAt: now,
      ...overrides,
    };
    this.documents.set(document._id.toHexString(), document);
    return document;
  }

  async insert(userId: string, document: ApplicationDocument) {
    this.track(userId);
    if (this.failInsertWithDuplicate) throw new DuplicateKeyError();
    if (
      document.activeJobKey &&
      [...this.documents.values()].some(
        (d) => d.activeJobKey === document.activeJobKey,
      )
    ) {
      // Mirrors the unique partial index on activeJobKey (D-09).
      throw new DuplicateKeyError();
    }
    this.documents.set(document._id.toHexString(), { ...document, userId });
    return document;
  }

  async findById(userId: string, id: ObjectId) {
    this.track(userId);
    const document = this.documents.get(id.toHexString());
    return document && document.userId === userId ? document : null;
  }

  async findActiveByJob(userId: string, jobId: ObjectId) {
    this.track(userId);
    for (const document of this.documents.values()) {
      if (
        document.userId === userId &&
        document.jobId.equals(jobId) &&
        document.activeJobKey !== undefined
      ) {
        return document;
      }
    }
    return null;
  }

  async list(userId: string, params: ApplicationListParams): Promise<ApplicationListPage> {
    this.track(userId);
    const { query, jobIds, recruiterId, cursor } = params;
    let items = [...this.documents.values()].filter((d) => d.userId === userId);

    if (query.status) items = items.filter((d) => d.status === query.status);
    if (recruiterId) {
      items = items.filter(
        (d) => d.recruiterId !== null && d.recruiterId.equals(recruiterId),
      );
    }
    if (jobIds) {
      const wanted = new Set(jobIds.map((id) => id.toHexString()));
      items = items.filter((d) => wanted.has(d.jobId.toHexString()));
    }
    if (query.createdFrom) {
      const from = new Date(`${query.createdFrom}T00:00:00.000Z`);
      items = items.filter((d) => d.createdAt >= from);
    }
    if (query.createdTo) {
      const to = new Date(`${query.createdTo}T23:59:59.999Z`);
      items = items.filter((d) => d.createdAt <= to);
    }

    const key = (d: ApplicationDocument): string | number | null => {
      switch (query.sort) {
        case "created_desc":
          return d.createdAt.getTime();
        case "last_comm_desc":
          return d.lastCommunicationAt ? d.lastCommunicationAt.getTime() : null;
        case "status_asc":
          return d.status;
        default:
          return d.updatedAt.getTime();
      }
    };
    const direction = query.sort === "status_asc" ? 1 : -1;
    items.sort((a, b) => {
      const ka = key(a);
      const kb = key(b);
      if (ka === null && kb === null) return 0;
      if (ka === null) return 1; // nulls sort last in descending order
      if (kb === null) return -1;
      const base = ka < kb ? -1 : ka > kb ? 1 : 0;
      const ordered = direction === -1 ? -base : base;
      if (ordered !== 0) return ordered;
      const ia = a._id.toHexString();
      const ib = b._id.toHexString();
      return direction === -1
        ? ib.localeCompare(ia)
        : ia.localeCompare(ib);
    });

    if (cursor) {
      const index = items.findIndex((d) => d._id.toHexString() === cursor.i);
      items = index >= 0 ? items.slice(index + 1) : [];
    }

    const hasMore = items.length > query.limit;
    const page = hasMore ? items.slice(0, query.limit) : items;
    const last = page[page.length - 1];
    let nextCursor: ApplicationListPage["nextCursor"] = null;
    if (hasMore && last) {
      const value = key(last);
      nextCursor = {
        v:
          typeof value === "number"
            ? new Date(value).toISOString()
            : typeof value === "string"
              ? value
              : null,
        i: last._id.toHexString(),
      };
    }
    return { items: page, nextCursor };
  }

  async update(
    userId: string,
    id: ObjectId,
    patch: { notes?: string | null; recruiterId?: ObjectId | null },
    expectedUpdatedAt: Date,
  ) {
    this.track(userId);
    const document = this.documents.get(id.toHexString());
    if (!document || document.userId !== userId) return null;
    if (document.updatedAt.getTime() !== expectedUpdatedAt.getTime()) return null;
    const next: ApplicationDocument = { ...document };
    if (patch.notes !== undefined) next.notes = patch.notes;
    if (patch.recruiterId !== undefined) next.recruiterId = patch.recruiterId;
    next.updatedAt = new Date(document.updatedAt.getTime() + 1000);
    this.documents.set(id.toHexString(), next);
    return next;
  }

  async countByRecruiterIds(userId: string, recruiterIds: ObjectId[]) {
    this.track(userId);
    const map = new Map<string, number>();
    const wanted = new Set(recruiterIds.map((id) => id.toHexString()));
    for (const document of this.documents.values()) {
      if (document.userId !== userId || !document.recruiterId) continue;
      const key = document.recruiterId.toHexString();
      if (!wanted.has(key)) continue;
      map.set(key, (map.get(key) ?? 0) + 1);
    }
    return map;
  }

  async findByIds(userId: string, ids: ObjectId[]) {
    this.track(userId);
    const wanted = new Set(ids.map((id) => id.toHexString()));
    return [...this.documents.values()].filter(
      (document) => document.userId === userId && wanted.has(document._id.toHexString()),
    );
  }

  async recordFollowUpSent(
    userId: string,
    id: ObjectId,
    entry: ApplicationDocument["followupHistory"][number],
    now: Date,
  ) {
    this.track(userId);
    const document = this.documents.get(id.toHexString());
    if (!document || document.userId !== userId || document.followupCount >= 2) {
      return null;
    }
    document.followupCount += 1;
    document.followupHistory.push(entry);
    document.lastOutboundAt = entry.at;
    document.lastCommunicationAt = entry.at;
    document.updatedAt = now;
    return document;
  }

  async referencesSubmittedDocument(userId: string, documentIds: ObjectId[]) {
    this.track(userId);
    const wanted = new Set(documentIds.map((id) => id.toHexString()));
    for (const document of this.documents.values()) {
      if (document.userId !== userId) continue;
      if (
        document.submittedDocumentVersions.some((snapshot) =>
          wanted.has(snapshot.documentId.toHexString()),
        )
      ) {
        return true;
      }
    }
    return false;
  }

  async changeStatus(write: StatusChangeWrite) {
    this.track(write.userId);
    if (this.failNextChangeStatus) {
      this.failNextChangeStatus = false;
      return null;
    }
    const document = this.documents.get(write.id.toHexString());
    if (!document || document.userId !== write.userId) return null;
    if (document.status !== write.from) return null; // compare-and-swap
    const next: ApplicationDocument = {
      ...document,
      status: write.to,
      statusHistory: [...document.statusHistory, write.entry],
      updatedAt: write.now,
    };
    if (write.submittedAt) next.submittedAt = write.submittedAt;
    if (write.activeJobKey) next.activeJobKey = write.activeJobKey;
    else delete next.activeJobKey;
    this.documents.set(write.id.toHexString(), next);
    return next;
  }

  async delete(userId: string, id: ObjectId) {
    this.track(userId);
    const document = this.documents.get(id.toHexString());
    if (!document || document.userId !== userId) return false;
    return this.documents.delete(id.toHexString());
  }
}

/** In-memory `recruiters` repository with real filtering/paging semantics. */
export class FakeRecruiterRepository implements RecruiterRepository {
  documents = new Map<string, RecruiterDocument>();
  failInsertWithDuplicate = false;
  seenUserIds: string[] = [];

  private track(userId: string) {
    this.seenUserIds.push(userId);
  }

  seed(userId: string, overrides: Partial<RecruiterDocument> = {}): RecruiterDocument {
    const now = new Date();
    const email = overrides.email !== undefined ? overrides.email : "elena@stripe.com";
    const document: RecruiterDocument = {
      _id: new ObjectId(),
      userId,
      fullName: "Elena Rostova",
      designation: "Design Recruiting Lead",
      company: "Stripe",
      email,
      ...(email ? { emailNormalized: email.trim().toLowerCase() } : {}),
      linkedinUrl: null,
      contactSource: "Careers page",
      createdVia: "manual",
      sourceMessageId: null,
      verificationStatus: "unverified",
      verificationHistory: [],
      lastContactedAt: null,
      notes: null,
      createdAt: now,
      updatedAt: now,
      ...overrides,
    };
    this.documents.set(document._id.toHexString(), document);
    return document;
  }

  async insert(userId: string, document: RecruiterDocument) {
    this.track(userId);
    if (this.failInsertWithDuplicate) throw new DuplicateKeyError();
    if (
      document.emailNormalized &&
      [...this.documents.values()].some(
        (d) =>
          d.userId === userId && d.emailNormalized === document.emailNormalized,
      )
    ) {
      // Mirrors the unique partial index on emailNormalized (W7.3).
      throw new DuplicateKeyError();
    }
    this.documents.set(document._id.toHexString(), { ...document, userId });
    return document;
  }

  async findById(userId: string, id: ObjectId) {
    this.track(userId);
    const document = this.documents.get(id.toHexString());
    return document && document.userId === userId ? document : null;
  }

  async findByNormalizedEmail(userId: string, emailNormalized: string) {
    this.track(userId);
    for (const document of this.documents.values()) {
      if (
        document.userId === userId &&
        document.emailNormalized === emailNormalized
      ) {
        return document;
      }
    }
    return null;
  }

  async findSoftDuplicate(userId: string, fullName: string, company: string) {
    this.track(userId);
    for (const document of this.documents.values()) {
      if (
        document.userId === userId &&
        document.fullName.trim().toLowerCase() === fullName.trim().toLowerCase() &&
        document.company.trim().toLowerCase() === company.trim().toLowerCase()
      ) {
        return document;
      }
    }
    return null;
  }

  async list(userId: string, params: RecruiterListParams): Promise<RecruiterListPage> {
    this.track(userId);
    const { query, cursor } = params;
    let items = [...this.documents.values()].filter((d) => d.userId === userId);

    if (query.search) {
      const q = query.search.toLowerCase();
      items = items.filter(
        (d) =>
          d.fullName.toLowerCase().includes(q) ||
          (d.designation ?? "").toLowerCase().includes(q) ||
          d.company.toLowerCase().includes(q) ||
          (d.email ?? "").toLowerCase().includes(q),
      );
    }
    if (query.company) {
      items = items.filter(
        (d) => d.company.toLowerCase() === query.company?.toLowerCase(),
      );
    }
    if (query.verificationStatus) {
      items = items.filter((d) => d.verificationStatus === query.verificationStatus);
    }

    const compare = (a: RecruiterDocument, b: RecruiterDocument): number => {
      switch (query.sort) {
        case "created_asc":
          return a.createdAt.getTime() - b.createdAt.getTime();
        case "name_asc":
          return a.fullName.localeCompare(b.fullName);
        case "company_asc":
          return a.company.localeCompare(b.company);
        case "last_contacted_desc": {
          const ka = a.lastContactedAt?.getTime() ?? null;
          const kb = b.lastContactedAt?.getTime() ?? null;
          if (ka === null && kb === null) return 0;
          if (ka === null) return 1; // nulls last in descending order
          if (kb === null) return -1;
          return kb - ka;
        }
        default:
          return b.createdAt.getTime() - a.createdAt.getTime();
      }
    };
    items.sort(
      (a, b) =>
        compare(a, b) || a._id.toHexString().localeCompare(b._id.toHexString()),
    );

    if (cursor) {
      const index = items.findIndex((d) => d._id.toHexString() === cursor.i);
      items = index >= 0 ? items.slice(index + 1) : [];
    }

    const hasMore = items.length > query.limit;
    const page = hasMore ? items.slice(0, query.limit) : items;
    const last = page[page.length - 1];
    let nextCursor: RecruiterListPage["nextCursor"] = null;
    if (hasMore && last) {
      const value =
        query.sort === "name_asc"
          ? last.fullName
          : query.sort === "company_asc"
            ? last.company
            : query.sort === "last_contacted_desc"
              ? last.lastContactedAt?.toISOString() ?? null
              : query.sort === "created_asc"
                ? last.createdAt.toISOString()
                : last.createdAt.toISOString();
      nextCursor = { v: value, i: last._id.toHexString() };
    }
    return { items: page, nextCursor };
  }

  async update(
    userId: string,
    id: ObjectId,
    patch: RecruiterPatch,
    expectedUpdatedAt: Date,
    historyEntry?: VerificationHistoryEntry,
  ) {
    this.track(userId);
    const document = this.documents.get(id.toHexString());
    if (!document || document.userId !== userId) return null;
    if (document.updatedAt.getTime() !== expectedUpdatedAt.getTime()) return null;
    const next: RecruiterDocument = { ...document };
    if (patch.fullName !== undefined) next.fullName = patch.fullName;
    if (patch.designation !== undefined) next.designation = patch.designation;
    if (patch.company !== undefined) next.company = patch.company;
    if (patch.contactSource !== undefined) next.contactSource = patch.contactSource;
    if (patch.linkedinUrl !== undefined) next.linkedinUrl = patch.linkedinUrl;
    if (patch.notes !== undefined) next.notes = patch.notes;
    if (patch.email !== undefined) {
      next.email = patch.email;
      if (patch.email) next.emailNormalized = patch.email.trim().toLowerCase();
      else delete next.emailNormalized;
    }
    if (patch.verificationStatus !== undefined) {
      next.verificationStatus = patch.verificationStatus;
    }
    if (historyEntry) {
      next.verificationHistory = [...next.verificationHistory, historyEntry];
    }
    next.updatedAt = new Date(document.updatedAt.getTime() + 1000);
    this.documents.set(id.toHexString(), next);
    return next;
  }

  async delete(userId: string, id: ObjectId) {
    this.track(userId);
    const document = this.documents.get(id.toHexString());
    if (!document || document.userId !== userId) return false;
    return this.documents.delete(id.toHexString());
  }

  async recordConfirmedContact(
    userId: string,
    id: ObjectId,
    at: Date,
    recipientEmailNormalized: string,
  ) {
    this.track(userId);
    const document = this.documents.get(id.toHexString());
    if (!document || document.userId !== userId) return null;
    const recipient = recipientEmailNormalized.trim().toLowerCase();
    if (!document.emailNormalized || document.emailNormalized !== recipient) {
      return document;
    }
    const next: RecruiterDocument = { ...document };
    next.lastContactedAt =
      document.lastContactedAt && document.lastContactedAt > at
        ? document.lastContactedAt
        : at;
    if (next.verificationStatus !== "verified_work_email") {
      next.verificationStatus = "verified_work_email";
      next.verificationHistory = [
        ...next.verificationHistory,
        {
          status: "verified_work_email",
          at: next.lastContactedAt,
          reason: "Confirmed successful email sent to this address",
        },
      ];
    }
    next.updatedAt = new Date(document.updatedAt.getTime() + 1000);
    this.documents.set(id.toHexString(), next);
    return next;
  }
}

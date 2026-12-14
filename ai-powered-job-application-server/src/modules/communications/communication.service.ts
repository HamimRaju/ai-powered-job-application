import type { ObjectId } from "mongodb";
import {
  communicationListQuerySchema,
  communicationMatchInputSchema,
  communicationRejectMatchInputSchema,
  type CommunicationDetailDto,
  type CommunicationDto,
  type CommunicationListDto,
} from "../../contracts/communications";
import { decodeCursor, encodeCursor } from "../../cursor";
import { AppError } from "../../errors";
import { parseObjectId } from "../../object-id";
import { zodValidationError } from "../../validation";
import { createMongoApplicationRepository } from "../applications/application.repository";
import type { ApplicationRepository } from "../applications/application.types";
import { createMongoJobRepository } from "../jobs/job.repository";
import type { JobRepository } from "../jobs/job.types";
import { createMongoRecruiterRepository } from "../recruiters/recruiter.repository";
import type { RecruiterRepository } from "../recruiters/recruiter.types";
import { createMongoCommunicationRepository } from "./communication.repository";
import type {
  CommunicationDocument,
  CommunicationRepository,
} from "./communication.types";

export type CommunicationServiceDeps = {
  communications?: CommunicationRepository;
  applications?: ApplicationRepository;
  recruiters?: RecruiterRepository;
  jobs?: JobRepository;
  now?: () => Date;
};

function resolveDeps(deps: CommunicationServiceDeps) {
  return {
    communications:
      deps.communications ?? createMongoCommunicationRepository(),
    applications: deps.applications ?? createMongoApplicationRepository(),
    recruiters: deps.recruiters ?? createMongoRecruiterRepository(),
    jobs: deps.jobs ?? createMongoJobRepository(),
    now: deps.now ?? (() => new Date()),
  };
}

function requireUser(userId: string): void {
  if (!userId) throw new AppError("UNAUTHORIZED", "Authentication required.", 401);
}

type RefMaps = {
  applications: Map<string, CommunicationDto["application"]>;
  recruiters: Map<string, CommunicationDto["recruiter"]>;
};

async function loadRefMaps(
  userId: string,
  documents: CommunicationDocument[],
  deps: ReturnType<typeof resolveDeps>,
): Promise<RefMaps> {
  const applicationIds = new Map<string, ObjectId>();
  const recruiterIds = new Map<string, ObjectId>();
  for (const doc of documents) {
    if (doc.applicationId) {
      applicationIds.set(doc.applicationId.toHexString(), doc.applicationId);
    }
    if (doc.recruiterId) {
      recruiterIds.set(doc.recruiterId.toHexString(), doc.recruiterId);
    }
  }

  const applications = new Map<string, CommunicationDto["application"]>();
  if (applicationIds.size > 0) {
    const applicationDocs = await deps.applications.findByIds(
      userId,
      [...applicationIds.values()],
    );
    const jobIds = applicationDocs.map((application) => application.jobId);
    const jobDocs =
      jobIds.length > 0 ? await deps.jobs.findByIds(userId, jobIds) : [];
    const jobById = new Map(jobDocs.map((job) => [job._id.toHexString(), job]));
    for (const application of applicationDocs) {
      const job = jobById.get(application.jobId.toHexString());
      applications.set(application._id.toHexString(), {
        id: application._id.toHexString(),
        status: application.status,
        jobId: application.jobId.toHexString(),
        jobTitle: job?.title ?? null,
        company: job?.company ?? null,
      });
    }
  }

  const recruiters = new Map<string, CommunicationDto["recruiter"]>();
  for (const [key, id] of recruiterIds) {
    const recruiter = await deps.recruiters.findById(userId, id);
    if (recruiter) {
      recruiters.set(key, {
        id: recruiter._id.toHexString(),
        fullName: recruiter.fullName,
        company: recruiter.company,
        email: recruiter.email,
      });
    }
  }

  return { applications, recruiters };
}

export function toCommunicationDto(
  document: CommunicationDocument,
  refs: RefMaps = { applications: new Map(), recruiters: new Map() },
): CommunicationDto {
  return {
    id: document._id.toHexString(),
    integrationId: document.integrationId.toHexString(),
    gmailMessageId: document.gmailMessageId,
    threadId: document.threadId,
    internalDate: document.internalDate.toISOString(),
    direction: document.direction,
    from: document.from,
    fromName: document.fromName,
    to: [...document.to],
    cc: [...document.cc],
    subject: document.subject,
    snippet: document.snippet,
    rfcMessageId: document.rfcMessageId,
    attachmentMeta: document.attachmentMeta.map((item) => ({ ...item })),
    recruiterId: document.recruiterId?.toHexString() ?? null,
    applicationId: document.applicationId?.toHexString() ?? null,
    matchState: document.matchState,
    matchSource: document.matchSource,
    matchSuggestion: document.matchSuggestion
      ? {
          recruiterId:
            document.matchSuggestion.recruiterId?.toHexString() ?? null,
          applicationId:
            document.matchSuggestion.applicationId?.toHexString() ?? null,
          confidence: document.matchSuggestion.confidence,
          reason: document.matchSuggestion.reason,
          suggestedAt: document.matchSuggestion.suggestedAt.toISOString(),
        }
      : null,
    sendAttemptId: document.sendAttemptId?.toHexString() ?? null,
    deletedInGmail: document.deletedInGmail,
    processedAt: document.processedAt.toISOString(),
    createdAt: document.createdAt.toISOString(),
    updatedAt: document.updatedAt.toISOString(),
    application: document.applicationId
      ? (refs.applications.get(document.applicationId.toHexString()) ?? null)
      : null,
    recruiter: document.recruiterId
      ? (refs.recruiters.get(document.recruiterId.toHexString()) ?? null)
      : null,
  };
}

async function listInternal(
  userId: string,
  rawQuery: unknown,
  deps: CommunicationServiceDeps,
  forcedStates?: Array<"unmatched" | "needs_review" | "confirmed">,
): Promise<CommunicationListDto> {
  requireUser(userId);
  const resolved = resolveDeps(deps);
  const parsed = communicationListQuerySchema.safeParse(rawQuery ?? {});
  if (!parsed.success) {
    throw zodValidationError(parsed.error, "communication query");
  }
  const query = parsed.data;

  let cursor: { v: string | null; i: string } | null = null;
  if (query.cursor) {
    cursor = decodeCursor(query.cursor);
    if (!cursor) {
      throw new AppError("VALIDATION_ERROR", "Invalid pagination cursor.", 400);
    }
  }

  const page = await resolved.communications.list(userId, {
    search: query.search,
    direction: query.direction,
    matchState: forcedStates ? undefined : query.matchState,
    matchStates: forcedStates,
    applicationId: query.applicationId
      ? parseObjectId(query.applicationId, "applicationId")
      : null,
    recruiterId: query.recruiterId
      ? parseObjectId(query.recruiterId, "recruiterId")
      : null,
    threadId: query.threadId,
    cursor,
    limit: query.limit,
  });

  const refs = await loadRefMaps(userId, page.items, resolved);
  return {
    items: page.items.map((doc) => toCommunicationDto(doc, refs)),
    nextCursor: page.nextCursor
      ? encodeCursor({ v: page.nextCursor.v, i: page.nextCursor.i })
      : null,
  };
}

export async function listCommunications(
  userId: string,
  rawQuery: unknown = {},
  deps: CommunicationServiceDeps = {},
): Promise<CommunicationListDto> {
  return listInternal(userId, rawQuery, deps);
}

/** Review queue: everything not confirmed (unmatched + needs_review). */
export async function listUnmatchedCommunications(
  userId: string,
  rawQuery: unknown = {},
  deps: CommunicationServiceDeps = {},
): Promise<CommunicationListDto> {
  return listInternal(userId, rawQuery, deps, ["unmatched", "needs_review"]);
}

export async function getCommunication(
  userId: string,
  communicationId: string,
  deps: CommunicationServiceDeps = {},
): Promise<CommunicationDetailDto> {
  requireUser(userId);
  const resolved = resolveDeps(deps);
  const id = parseObjectId(communicationId, "communicationId");
  const document = await resolved.communications.findById(userId, id);
  if (!document) {
    throw new AppError("NOT_FOUND", "Communication not found.", 404);
  }
  const thread = await resolved.communications.listThread(
    userId,
    document.threadId,
  );
  const refs = await loadRefMaps(userId, thread, resolved);
  const dto = toCommunicationDto(document, refs);
  return {
    ...dto,
    thread: thread.map((item) => toCommunicationDto(item, refs)),
  };
}

export async function matchCommunication(
  userId: string,
  communicationId: string,
  rawBody: unknown,
  deps: CommunicationServiceDeps = {},
): Promise<CommunicationDto> {
  requireUser(userId);
  const resolved = resolveDeps(deps);
  const id = parseObjectId(communicationId, "communicationId");
  const parsed = communicationMatchInputSchema.safeParse(rawBody ?? {});
  if (!parsed.success) {
    throw zodValidationError(parsed.error, "match fields");
  }

  const existing = await resolved.communications.findById(userId, id);
  if (!existing) {
    throw new AppError("NOT_FOUND", "Communication not found.", 404);
  }

  const applicationId: ObjectId | null = parsed.data.applicationId
    ? parseObjectId(parsed.data.applicationId, "applicationId")
    : null;
  let recruiterId: ObjectId | null = parsed.data.recruiterId
    ? parseObjectId(parsed.data.recruiterId, "recruiterId")
    : null;

  let application = null;
  if (applicationId) {
    application = await resolved.applications.findById(userId, applicationId);
    if (!application) {
      throw new AppError("NOT_FOUND", "Application not found.", 404);
    }
  }
  if (recruiterId) {
    const recruiter = await resolved.recruiters.findById(userId, recruiterId);
    if (!recruiter) {
      throw new AppError("NOT_FOUND", "Recruiter not found.", 404);
    }
  } else if (application?.recruiterId) {
    recruiterId = application.recruiterId;
  }

  const updated = await resolved.communications.updateMatch(
    userId,
    id,
    {
      recruiterId,
      applicationId,
      matchState: "confirmed",
      matchSource: "manual",
      matchSuggestion: null,
    },
    resolved.now(),
  );
  if (!updated) {
    throw new AppError("NOT_FOUND", "Communication not found.", 404);
  }
  const refs = await loadRefMaps(userId, [updated], resolved);
  return toCommunicationDto(updated, refs);
}

export async function rejectCommunicationMatch(
  userId: string,
  communicationId: string,
  rawBody: unknown = {},
  deps: CommunicationServiceDeps = {},
): Promise<CommunicationDto> {
  requireUser(userId);
  const resolved = resolveDeps(deps);
  const id = parseObjectId(communicationId, "communicationId");
  const parsed = communicationRejectMatchInputSchema.safeParse(rawBody ?? {});
  if (!parsed.success) {
    throw zodValidationError(parsed.error, "reject-match fields");
  }

  const existing = await resolved.communications.findById(userId, id);
  if (!existing) {
    throw new AppError("NOT_FOUND", "Communication not found.", 404);
  }

  const updated = await resolved.communications.updateMatch(
    userId,
    id,
    {
      recruiterId: null,
      applicationId: null,
      matchState: "unmatched",
      matchSource: null,
      matchSuggestion: null,
    },
    resolved.now(),
  );
  if (!updated) {
    throw new AppError("NOT_FOUND", "Communication not found.", 404);
  }
  const refs = await loadRefMaps(userId, [updated], resolved);
  return toCommunicationDto(updated, refs);
}

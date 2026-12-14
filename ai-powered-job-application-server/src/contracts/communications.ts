import { z } from "zod";

/**
 * Browser-safe communication contracts (Step 23, DATABASE_SCHEMA §3.7).
 *
 * A communication is the approved minimal Gmail cache row: identifiers,
 * headers, capped snippet, attachment metadata, and the confirmed/suggested
 * recruiter/application link. Full bodies and attachment bytes are never
 * stored (§3.7 / D-05), and Gmail labels are not stored — the `SENT` label
 * is inspected transiently at ingest only to derive direction.
 */

export const COMMUNICATION_DIRECTIONS = ["inbound", "outbound"] as const;
export type CommunicationDirection =
  (typeof COMMUNICATION_DIRECTIONS)[number];

export const COMMUNICATION_MATCH_STATES = [
  "unmatched",
  "needs_review",
  "confirmed",
] as const;
export type CommunicationMatchState =
  (typeof COMMUNICATION_MATCH_STATES)[number];

export const COMMUNICATION_MATCH_SOURCES = [
  "email",
  "thread",
  "application",
  "context",
  "ai",
  "manual",
] as const;
export type CommunicationMatchSource =
  (typeof COMMUNICATION_MATCH_SOURCES)[number];

const objectIdString = z
  .string()
  .regex(/^[0-9a-fA-F]{24}$/, "Must be a 24-character id");

export const communicationListQuerySchema = z
  .object({
    search: z.string().trim().max(200).optional(),
    direction: z.enum(COMMUNICATION_DIRECTIONS).optional(),
    matchState: z.enum(COMMUNICATION_MATCH_STATES).optional(),
    applicationId: objectIdString.optional(),
    recruiterId: objectIdString.optional(),
    threadId: z.string().trim().min(1).max(200).optional(),
    cursor: z.string().max(500).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict();

export type CommunicationListQuery = z.infer<
  typeof communicationListQuerySchema
>;

/** Manual confirm (Step 23): link to an application and/or a recruiter. */
export const communicationMatchInputSchema = z
  .object({
    applicationId: objectIdString.nullable().optional(),
    recruiterId: objectIdString.nullable().optional(),
  })
  .strict()
  .refine(
    (value) => Boolean(value.applicationId) || Boolean(value.recruiterId),
    {
      message: "applicationId or recruiterId is required",
      path: ["applicationId"],
    },
  );

export type CommunicationMatchInput = z.infer<
  typeof communicationMatchInputSchema
>;

/** Manual reject: clear any suggestion/link and return to `unmatched`. */
export const communicationRejectMatchInputSchema = z.object({}).strict();

export type AttachmentMetaDto = {
  name: string;
  mimeType: string;
  sizeBytes: number;
};

export type CommunicationMatchSuggestionDto = {
  recruiterId: string | null;
  applicationId: string | null;
  confidence: number;
  reason: string;
  suggestedAt: string;
};

export type CommunicationApplicationRefDto = {
  id: string;
  status: string;
  jobId: string;
  jobTitle: string | null;
  company: string | null;
};

export type CommunicationRecruiterRefDto = {
  id: string;
  fullName: string;
  company: string;
  email: string | null;
};

export type CommunicationDto = {
  id: string;
  integrationId: string;
  gmailMessageId: string;
  threadId: string;
  internalDate: string;
  direction: CommunicationDirection;
  from: string;
  fromName: string | null;
  to: string[];
  cc: string[];
  subject: string;
  snippet: string;
  rfcMessageId: string | null;
  attachmentMeta: AttachmentMetaDto[];
  recruiterId: string | null;
  applicationId: string | null;
  matchState: CommunicationMatchState;
  matchSource: CommunicationMatchSource | null;
  matchSuggestion: CommunicationMatchSuggestionDto | null;
  sendAttemptId: string | null;
  deletedInGmail: boolean;
  processedAt: string;
  createdAt: string;
  updatedAt: string;
  application: CommunicationApplicationRefDto | null;
  recruiter: CommunicationRecruiterRefDto | null;
};

export type CommunicationListDto = {
  items: CommunicationDto[];
  nextCursor: string | null;
};

/** One message plus its whole Gmail thread (oldest first). */
export type CommunicationDetailDto = CommunicationDto & {
  thread: CommunicationDto[];
};

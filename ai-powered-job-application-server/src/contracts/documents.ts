import { z } from "zod";
import { MASTER_CV_MAX_BYTES } from "./master-cv";

/**
 * Browser-safe document-library contracts. Shared by both workspaces via
 * `@careerpilot/server/contracts` — no server-only imports here.
 *
 * Field set follows DATABASE_SCHEMA.md §3.5 (as extended by D-30: `kind`
 * gains `upload`, plus the nullable `replacedBy` and `applicationId` links).
 * Validation mirrors the approved Master CV rules (W9.1): PDF/DOCX only,
 * magic-byte + declared-MIME + extension agreement, 10 MB cap (the documented
 * PENDING proposal already implemented for the Master CV).
 */

/** Same documented 10 MB proposal as the Master CV (W9.1 / D-16 adjacent). */
export const DOCUMENT_MAX_BYTES = MASTER_CV_MAX_BYTES;

/** §3.5 `kind` — `upload` added by D-30 for generic library documents. */
export const DOCUMENT_KINDS = ["master_cv", "artifact_export", "upload"] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

export const DOCUMENT_KIND_LABELS: Record<DocumentKind, string> = {
  master_cv: "Master CV",
  artifact_export: "Export",
  upload: "Upload",
};

/** §3.5 `state` — `stored` = committed raw upload; `ready` = rendered export. */
export const DOCUMENT_STATES = ["generating", "stored", "ready", "failed"] as const;
export type DocumentState = (typeof DOCUMENT_STATES)[number];

export const DOCUMENT_FORMATS = ["pdf", "docx"] as const;
export type DocumentFormat = (typeof DOCUMENT_FORMATS)[number];

const HEX_24 = /^[0-9a-fA-F]{24}$/;

const isoDate = z
  .string()
  .min(1)
  .refine((value) => !Number.isNaN(Date.parse(value)), "Use an ISO date");

/** Query contract for GET /api/v1/documents — explicit scalars only. */
export const documentListQuerySchema = z
  .object({
    kind: z.enum(DOCUMENT_KINDS).optional(),
    /** Only documents linked to this application (D-30 association). */
    applicationId: z.string().regex(HEX_24, "Invalid application id").optional(),
    cursor: z.string().max(500).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();

/**
 * Strict PATCH payload: rename (`originalName`) and/or application
 * association (`applicationId`, null unlinks). `expectedUpdatedAt` is the
 * optimistic-concurrency token (W1.6 convention).
 */
export const documentUpdateInputSchema = z
  .object({
    originalName: z.string().trim().min(1).max(255).optional(),
    applicationId: z.string().regex(HEX_24, "Invalid application id").nullable().optional(),
    expectedUpdatedAt: isoDate,
  })
  .strict()
  .refine(
    (value) => value.originalName !== undefined || value.applicationId !== undefined,
    { message: "No editable fields were supplied" },
  );

/** Form fields accepted alongside the file on POST /documents/:id/replace. */
export const documentReplaceInputSchema = z
  .object({
    expectedUpdatedAt: isoDate,
  })
  .strict();

export type DocumentListQuery = z.infer<typeof documentListQuerySchema>;
export type DocumentUpdateInput = z.infer<typeof documentUpdateInputSchema>;
export type DocumentReplaceInput = z.infer<typeof documentReplaceInputSchema>;

/** Denormalized application display reference — read-side join, never stored (§1.9). */
export type DocumentApplicationDto = {
  id: string;
  company: string;
  title: string;
};

export type DocumentSummaryDto = {
  id: string;
  kind: DocumentKind;
  kindLabel: string;
  state: DocumentState;
  format: DocumentFormat;
  originalName: string | null;
  mimeType: string | null;
  sizeBytes: number | null;
  sha256: string | null;
  /** Chain position for uploads, `masterCvVersion` for CVs, null for exports. */
  version: number | null;
  isCurrent: boolean;
  isSnapshot: boolean;
  applicationId: string | null;
  /** Linked application resolved for this view (batched, no N+1). */
  application: DocumentApplicationDto | null;
  createdAt: string;
  updatedAt: string;
  readyAt: string | null;
};

export type DocumentListDto = {
  items: DocumentSummaryDto[];
  nextCursor: string | null;
};

export type DocumentDetailDto = DocumentSummaryDto;

/** One row of a document's version history (oldest → newest). */
export type DocumentVersionDto = {
  id: string;
  version: number | null;
  isCurrent: boolean;
  /** `md`/`txt` only appear on future generated CVs (D-16); uploads are PDF/DOCX. */
  format: DocumentFormat | "md" | "txt";
  originalName: string | null;
  sizeBytes: number | null;
  createdAt: string;
  updatedAt: string;
};

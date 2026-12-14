import type { ObjectId } from "mongodb";
import type { AiArtifactDto, AiArtifactType } from "../../contracts/ai";

/**
 * `applicationArtifacts` document (DATABASE_SCHEMA §3.6).
 *
 * Invariants enforced by the service layer (D-12):
 * - `versions[]` is append-only — content/hash/refs/savedAt are never
 *   rewritten after insert; only `kind` moves forward (approval flows are
 *   later steps; Step 21 only ever appends `draft`).
 * - `working` is the autosave target and NEVER counts as a version;
 *   regenerating replaces `working` only, so history survives.
 * - Per-type deep content shape is Zod-owned (§7.1) — `content` here is
 *   typed `unknown` on purpose; only the service validates it.
 */

export type ArtifactWorking = {
  content: unknown;
  contentHash: string;
  savedAt: Date;
  basedOnVersion: number | null;
};

export type ArtifactVersion = {
  version: number;
  kind: "draft" | "approved" | "superseded" | "snapshot";
  content: unknown;
  contentHash: string;
  evidenceRefs: string[];
  savedAt: Date;
  approvedAt: Date | null;
  submittedAt: Date | null;
  label: string | null;
  /** Step 21 leaves this unset — see IMPLEMENTATION_STATUS limitations. */
  generation?: { provider: string; model: string; at: Date };
};

export type ArtifactDocument = {
  _id: ObjectId;
  userId: string;
  applicationId: ObjectId;
  type: AiArtifactType;
  currentVersion: number;
  working: ArtifactWorking | null;
  versions: ArtifactVersion[];
  createdAt: Date;
  updatedAt: Date;
};

export interface ArtifactRepository {
  findById(userId: string, id: ObjectId): Promise<ArtifactDocument | null>;
  findByType(
    userId: string,
    applicationId: ObjectId,
    type: AiArtifactType,
  ): Promise<ArtifactDocument | null>;
  listByApplication(
    userId: string,
    applicationId: ObjectId,
  ): Promise<ArtifactDocument[]>;
  /**
   * Insert-or-replace `working` for a fresh generation (server-authored
   * content, last write wins — the client re-reads after generating).
   */
  upsertWorking(
    userId: string,
    applicationId: ObjectId,
    type: AiArtifactType,
    working: ArtifactWorking,
    now: Date,
  ): Promise<ArtifactDocument>;
  /** Compare-and-swap `working` for user edits / section rewrites. */
  replaceWorking(
    userId: string,
    id: ObjectId,
    working: ArtifactWorking,
    expectedUpdatedAt: Date,
  ): Promise<ArtifactDocument | null>;
  /** Append a version from the working copy (CAS on `currentVersion`). */
  appendVersion(
    userId: string,
    id: ObjectId,
    version: ArtifactVersion,
    expectedCurrentVersion: number,
    now: Date,
  ): Promise<ArtifactDocument | null>;
  /**
   * Step 24: move one version `approved → snapshot` with `submittedAt`
   * when its follow-up email is accepted by Gmail (D-12). Null when the
   * version is missing or not in `approved` state.
   */
  markVersionSnapshot(
    userId: string,
    id: ObjectId,
    version: number,
    now: Date,
  ): Promise<ArtifactDocument | null>;
}

export function toArtifactDto(document: ArtifactDocument): AiArtifactDto {
  return {
    id: document._id.toHexString(),
    applicationId: document.applicationId.toHexString(),
    type: document.type,
    currentVersion: document.currentVersion,
    working: document.working
      ? {
          content: document.working.content,
          contentHash: document.working.contentHash,
          savedAt: document.working.savedAt.toISOString(),
          basedOnVersion: document.working.basedOnVersion,
        }
      : null,
    versions: document.versions.map((version) => ({
      version: version.version,
      kind: version.kind,
      content: version.content,
      contentHash: version.contentHash,
      evidenceRefs: version.evidenceRefs,
      savedAt: version.savedAt.toISOString(),
      approvedAt: version.approvedAt ? version.approvedAt.toISOString() : null,
      submittedAt: version.submittedAt
        ? version.submittedAt.toISOString()
        : null,
      label: version.label,
    })),
    createdAt: document.createdAt.toISOString(),
    updatedAt: document.updatedAt.toISOString(),
  };
}

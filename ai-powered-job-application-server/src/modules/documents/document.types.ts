import type { ObjectId } from "mongodb";
import type {
  DocumentCategory,
  DocumentFormat,
  DocumentKind,
  DocumentListQuery,
  DocumentState,
} from "../../contracts/documents";

/**
 * `documents` document (DATABASE_SCHEMA §3.5, extended by D-30).
 *
 * Metadata only — bytes live in GridFS bucket `careerpilotFiles`. D-30 adds
 * two nullable links for generic library uploads:
 *
 * - `replacedBy` — set on an archived version, pointing at its successor.
 *   Missing/null = current version of the logical document. This mirrors the
 *   approved Master CV pattern (W9.5: a new version is always a new row,
 *   bytes are never overwritten); version numbers are derived from the chain.
 * - `applicationId` — soft document→application link (§4.x). The pointer
 *   lives only on the document row, so deleting either side never leaves
 *   dangling data on the other.
 */
export type DocumentRow = {
  _id: ObjectId;
  userId: string;
  kind: DocumentKind;
  state: DocumentState;
  gridFsFileId: ObjectId | null;
  /** Required when `kind = artifact_export` (§3.5) — populated later. */
  artifactVersionId?: ObjectId;
  /** Required when `kind = master_cv`; absent otherwise. */
  masterCvVersion?: number;
  format: DocumentFormat;
  originalName: string | null;
  mimeType: string | null;
  sizeBytes: number | null;
  sha256: string | null;
  /** D-30: current version only ever has null/absent here. */
  replacedBy?: ObjectId | null;
  /** D-30: set for `kind = upload`; always null for CVs/exports. */
  applicationId?: ObjectId | null;
  /** D-43: stored library category for `kind = upload`; absent on legacy rows. */
  category?: DocumentCategory;
  isSnapshot: boolean;
  createdAt: Date;
  updatedAt: Date;
  readyAt: Date | null;
};

export type DocumentListParams = {
  query: DocumentListQuery;
  cursor: { v: string | null; i: string } | null;
  /**
   * Highest stored `masterCvVersion` for this user (or null when no Master
   * CV exists). The list must show only the current CV version — resolved
   * by the service and applied by the repository as an extra predicate.
   * Undefined when the caller filtered to a non-`master_cv` kind.
   */
  latestMasterCvVersion?: number | null;
};

export type DocumentListPage = {
  items: DocumentRow[];
  nextCursor: { v: string | null; i: string } | null;
};

/** Metadata patch for rename/association/category (D-30/D-43). */
export type DocumentMetadataPatch = {
  originalName?: string;
  applicationId?: ObjectId | null;
  category?: DocumentCategory;
};

export interface DocumentRepository {
  list(userId: string, params: DocumentListParams): Promise<DocumentListPage>;
  findById(userId: string, id: ObjectId): Promise<DocumentRow | null>;
  insert(document: DocumentRow): Promise<void>;
  /**
   * Optimistic-concurrency metadata write (W1.6): the row must still be the
   * current version (`replacedBy` null/absent) and match `expectedUpdatedAt`.
   */
  update(
    userId: string,
    id: ObjectId,
    patch: DocumentMetadataPatch,
    expectedUpdatedAt: Date,
  ): Promise<DocumentRow | null>;
  /**
   * CAS link used by replace: the current row is marked as replaced by
   * `successorId` only if it is still current and matches the token.
   */
  markReplaced(
    userId: string,
    id: ObjectId,
    successorId: ObjectId,
    expectedUpdatedAt: Date,
  ): Promise<DocumentRow | null>;
  /** Batch predecessor lookup — `{replacedBy ∈ ids}` (chain walk, no N+1 per row). */
  findPredecessors(userId: string, ids: ObjectId[]): Promise<DocumentRow[]>;
  /** Apply a metadata patch to every row of a family (association sync). */
  patchFamily(
    userId: string,
    ids: ObjectId[],
    patch: DocumentMetadataPatch,
  ): Promise<void>;
  delete(userId: string, id: ObjectId): Promise<boolean>;
  deleteMany(userId: string, ids: ObjectId[]): Promise<number>;
  /**
   * Every referenced GridFS file id across ALL users — operator-only
   * orphan sweep input (D-43). Deliberately not user-scoped: the sweep
   * itself never deletes referenced files (see orphan-cleanup.ts).
   */
  findAllGridFsFileIds(): Promise<ObjectId[]>;
  /** Highest stored Master CV version for this user (null when none). */
  latestMasterCvVersion(userId: string): Promise<number | null>;
}

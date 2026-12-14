import type { ObjectId } from "mongodb";
import type {
  JobDto,
  JobEmploymentType,
  JobInput,
  JobListQuery,
  JobSource,
  JobSummaryDto,
  JobUpdateInput,
  JobWorkMode,
} from "../../contracts/jobs";
import type { ApplicationStatus } from "../../contracts/applications";

/** `jobs` document (DATABASE_SCHEMA §3.2). `analysis` arrives with the AI step. */
export type JobDocument = {
  _id: ObjectId;
  userId: string;
  title: string;
  company: string;
  location: string | null;
  employmentType: JobEmploymentType;
  workMode: JobWorkMode;
  salaryRange: string | null;
  url: string | null;
  /** Present iff `url`; derived per §5.2 (proposal rules — see job.service). */
  urlNormalized?: string;
  deadline: Date | null;
  description: string;
  source: JobSource;
  createdAt: Date;
  updatedAt: Date;
};

export type JobListParams = {
  query: JobListQuery;
  cursor: { v: string | null; i: string } | null;
};

export type JobListPage = {
  items: JobDocument[];
  nextCursor: { v: string | null; i: string } | null;
};

/** Active application reference resolved from `applications` (D-09). */
export type LinkedApplication = { id: string; status: ApplicationStatus };

export interface JobRepository {
  insert(userId: string, input: JobInput, urlNormalized: string | null): Promise<JobDocument>;
  findById(userId: string, id: ObjectId): Promise<JobDocument | null>;
  findByNormalizedUrl(userId: string, urlNormalized: string): Promise<JobDocument | null>;
  findSoftDuplicate(
    userId: string,
    title: string,
    company: string,
  ): Promise<JobDocument | null>;
  list(userId: string, params: JobListParams): Promise<JobListPage>;
  update(
    userId: string,
    id: ObjectId,
    patch: Partial<Omit<JobUpdateInput, "expectedUpdatedAt">>,
    expectedUpdatedAt: Date,
    urlNormalized: string | null,
  ): Promise<JobDocument | null>;
  delete(userId: string, id: ObjectId): Promise<boolean>;

  /** Batch helpers used by the application module (single query, no N+1). */
  findIdsByFilters(
    userId: string,
    filters: { search?: string; company?: string; jobTitle?: string },
  ): Promise<ObjectId[]>;
  findByIds(userId: string, ids: ObjectId[]): Promise<JobDocument[]>;

  /** W1.7 / §4.11: applications precondition for job deletion. */
  countApplications(userId: string, jobId: ObjectId): Promise<number>;
  deleteApplications(userId: string, jobId: ObjectId): Promise<number>;
  findActiveApplication(
    userId: string,
    jobId: ObjectId,
  ): Promise<LinkedApplication | null>;
  findActiveApplicationsByJobIds(
    userId: string,
    jobIds: ObjectId[],
  ): Promise<Map<string, LinkedApplication>>;
}

export function toJobSummaryDto(document: JobDocument): JobSummaryDto {
  return {
    id: document._id.toHexString(),
    title: document.title,
    company: document.company,
    location: document.location,
    employmentType: document.employmentType,
    workMode: document.workMode,
    salaryRange: document.salaryRange,
    url: document.url,
    deadline: document.deadline ? document.deadline.toISOString() : null,
    source: document.source,
    createdAt: document.createdAt.toISOString(),
    updatedAt: document.updatedAt.toISOString(),
    application: null,
  };
}

export function toJobDto(document: JobDocument): JobDto {
  return {
    ...toJobSummaryDto(document),
    description: document.description,
  };
}

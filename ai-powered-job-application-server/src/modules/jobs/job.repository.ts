import { ObjectId, type Collection, type Filter, type Sort, type UpdateFilter } from "mongodb";
import { getCollection } from "../../db/mongo";
import { ownedFilter } from "../../db/ownership";
import { AppError, DuplicateKeyError } from "../../errors";
import type { JobInput, JobUpdateInput } from "../../contracts/jobs";
import type { ApplicationStatus } from "../../contracts/applications";
import type {
  JobDocument,
  JobListPage,
  JobListParams,
  JobRepository,
  LinkedApplication,
} from "./job.types";

let indexesReady: Promise<void> | undefined;

/** Minimal `applications` shape the jobs module reads for W1.7 / §4.11. */
type ApplicationLinkDocument = {
  _id: ObjectId;
  userId: string;
  jobId: ObjectId;
  status: ApplicationStatus;
  activeJobKey?: string;
};

function ensureIndexes(collection: Collection<JobDocument>) {
  if (!indexesReady) {
    // Approved indexes — DATABASE_SCHEMA §5.2 (created lazily, D-02).
    indexesReady = Promise.all([
      collection.createIndex(
        { userId: 1, urlNormalized: 1 },
        {
          unique: true,
          name: "uniq_job_url_per_user",
          partialFilterExpression: { urlNormalized: { $exists: true } },
        },
      ),
      collection.createIndex({ userId: 1, createdAt: -1 }, { name: "idx_job_user_created" }),
      collection.createIndex(
        { userId: 1, deadline: 1 },
        {
          name: "idx_job_deadline",
          partialFilterExpression: { deadline: { $exists: true } },
        },
      ),
      collection.createIndex({ userId: 1, company: 1 }, { name: "idx_job_company" }),
    ])
      .then(() => undefined)
      .catch(() => undefined); // never block reads on an index build failure
  }
  return indexesReady;
}

export function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === 11000
  );
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function containsRx(value: string): RegExp {
  return new RegExp(escapeRegex(value), "i");
}

function exactRx(value: string): RegExp {
  return new RegExp(`^${escapeRegex(value)}$`, "i");
}

function dayStart(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

function dayEnd(value: string): Date {
  return new Date(`${value}T23:59:59.999Z`);
}

/** MongoDB implementation. A collection can be injected for testing. */
export function createMongoJobRepository(
  collectionProvider: () => Promise<Collection<JobDocument>> = () =>
    getCollection<JobDocument>("jobs"),
  applicationLinkProvider: () => Promise<Collection<ApplicationLinkDocument>> = () =>
    getCollection<ApplicationLinkDocument>("applications"),
): JobRepository {
  return {
    async insert(userId, input: JobInput, urlNormalized) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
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
        deadline: input.deadline ? dayStart(input.deadline) : null,
        description: input.description,
        source: input.source,
        createdAt: now,
        updatedAt: now,
      };
      try {
        await collection.insertOne(document);
      } catch (error) {
        if (isDuplicateKeyError(error)) throw new DuplicateKeyError();
        throw error;
      }
      return document;
    },

    async findById(userId, id) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      return collection.findOne(ownedFilter(userId, { _id: id }));
    },

    async findByNormalizedUrl(userId, urlNormalized) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      return collection.findOne(ownedFilter(userId, { urlNormalized }));
    },

    async findSoftDuplicate(userId, title, company) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      return collection.findOne(
        ownedFilter(userId, {
          title: new RegExp(`^${escapeRegex(title.trim())}$`, "i"),
          company: new RegExp(`^${escapeRegex(company.trim())}$`, "i"),
        }),
      );
    },

    async list(userId, params: JobListParams): Promise<JobListPage> {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      const { query, cursor } = params;

      const filter: Filter<JobDocument> = { userId };

      // Free-text search across title, company and location (§5.16: no text
      // index by design — user-scoped in-memory filtering is the approved
      // approach at Release 1 volumes).
      if (query.search) {
        const rx = containsRx(query.search);
        filter.$or = [{ title: rx }, { company: rx }, { location: rx }];
      }
      if (query.company) filter.company = exactRx(query.company);
      if (query.location) filter.location = containsRx(query.location);
      if (query.employmentType) filter.employmentType = query.employmentType;
      if (query.workMode) filter.workMode = query.workMode;
      if (query.source) filter.source = query.source;

      const range: { $gte?: Date; $lte?: Date } = {};
      if (query.createdFrom) range.$gte = dayStart(query.createdFrom);
      if (query.createdTo) range.$lte = dayEnd(query.createdTo);

      let sort: Sort;
      let sortField: "createdAt" | "deadline" | "company";
      let direction: 1 | -1;
      switch (query.sort) {
        case "created_asc":
          sort = { createdAt: 1, _id: 1 };
          sortField = "createdAt";
          direction = 1;
          break;
        case "deadline_asc":
          // Partial index idx_job_deadline only covers jobs that have one.
          sort = { deadline: 1, _id: 1 };
          sortField = "deadline";
          direction = 1;
          filter.deadline = { $ne: null };
          break;
        case "company_asc":
          sort = { company: 1, _id: 1 };
          sortField = "company";
          direction = 1;
          break;
        default:
          sort = { createdAt: -1, _id: -1 };
          sortField = "createdAt";
          direction = -1;
      }

      if (cursor) {
        if (cursor.v === null) {
          throw new AppError("VALIDATION_ERROR", "Invalid pagination cursor.", 400);
        }
        let value: string | Date = cursor.v;
        if (sortField !== "company") {
          const parsed = new Date(cursor.v);
          if (Number.isNaN(parsed.getTime())) {
            throw new AppError("VALIDATION_ERROR", "Invalid pagination cursor.", 400);
          }
          value = parsed;
        }
        const tie: Record<string, unknown> = {
          [sortField]: value,
          _id: direction === -1 ? { $lt: new ObjectId(cursor.i) } : { $gt: new ObjectId(cursor.i) },
        };
        const primary: Record<string, unknown> = {
          [sortField]: direction === -1 ? { $lt: value } : { $gt: value },
        };
        if (sortField === "createdAt") {
          Object.assign(primary, range);
          Object.assign(tie, range);
        }
        filter.$and = [{ $or: [primary, tie] }];
      } else if (sortField === "createdAt" && (range.$gte || range.$lte)) {
        filter.createdAt = range;
      }

      const documents = await collection
        .find(filter)
        .sort(sort)
        .limit(query.limit + 1)
        .toArray();

      const hasMore = documents.length > query.limit;
      const items = hasMore ? documents.slice(0, query.limit) : documents;
      const last = items[items.length - 1];
      const nextCursor =
        hasMore && last
          ? {
              v:
                sortField === "company"
                  ? last.company
                  : sortField === "deadline"
                    ? (last.deadline?.toISOString() ?? null)
                    : last.createdAt.toISOString(),
              i: last._id.toHexString(),
            }
          : null;

      return { items, nextCursor };
    },

    async update(userId, id, patch: Partial<Omit<JobUpdateInput, "expectedUpdatedAt">>, expectedUpdatedAt, urlNormalized) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      const now = new Date();
      const set: Record<string, unknown> = { ...patch, updatedAt: now };
      if (patch.deadline !== undefined) {
        set.deadline = patch.deadline ? dayStart(patch.deadline) : null;
      }
      delete set.url; // handled with urlNormalized below
      let unset: Record<string, string> | undefined;
      if (patch.url !== undefined) {
        set.url = patch.url ?? null;
        if (patch.url && urlNormalized) {
          set.urlNormalized = urlNormalized;
        } else {
          unset = { urlNormalized: "" };
        }
      }
      const update = {
        $set: set,
        ...(unset ? { $unset: unset } : {}),
      } as UpdateFilter<JobDocument>;
      try {
        return await collection.findOneAndUpdate(
          ownedFilter(userId, { _id: id, updatedAt: expectedUpdatedAt }),
          update,
          { returnDocument: "after" },
        );
      } catch (error) {
        // Unique index backstop when a patch re-uses another job's URL.
        if (isDuplicateKeyError(error)) throw new DuplicateKeyError();
        throw error;
      }
    },

    async delete(userId, id) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      const result = await collection.deleteOne(ownedFilter(userId, { _id: id }));
      return result.deletedCount === 1;
    },

    async findIdsByFilters(userId, filters) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      const filter: Filter<JobDocument> = { userId };
      const clauses: Filter<JobDocument>[] = [];
      if (filters.search) {
        const rx = containsRx(filters.search);
        clauses.push({ $or: [{ title: rx }, { company: rx }, { location: rx }] });
      }
      if (filters.jobTitle) clauses.push({ title: containsRx(filters.jobTitle) });
      if (filters.company) clauses.push({ company: exactRx(filters.company) });
      if (clauses.length) filter.$and = clauses;
      const documents = await collection
        .find(filter, { projection: { _id: 1 } })
        .limit(5000)
        .toArray();
      return documents.map((document) => document._id);
    },

    async findByIds(userId, ids) {
      if (!ids.length) return [];
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      return collection.find(ownedFilter(userId, { _id: { $in: ids } })).toArray();
    },

    async countApplications(userId, jobId) {
      const applications = await applicationLinkProvider();
      return applications.countDocuments(ownedFilter(userId, { jobId }));
    },

    async deleteApplications(userId, jobId) {
      const applications = await applicationLinkProvider();
      const result = await applications.deleteMany(ownedFilter(userId, { jobId }));
      return result.deletedCount;
    },

    async findActiveApplication(userId, jobId) {
      const applications = await applicationLinkProvider();
      const document = await applications.findOne(
        ownedFilter(userId, { jobId, activeJobKey: { $exists: true } }),
        { projection: { status: 1 } },
      );
      return document
        ? { id: document._id.toHexString(), status: document.status }
        : null;
    },

    async findActiveApplicationsByJobIds(userId, jobIds) {
      const map = new Map<string, LinkedApplication>();
      if (!jobIds.length) return map;
      const applications = await applicationLinkProvider();
      const documents = await applications
        .find(
          ownedFilter(userId, { jobId: { $in: jobIds }, activeJobKey: { $exists: true } }),
          { projection: { jobId: 1, status: 1 } },
        )
        .toArray();
      for (const document of documents) {
        map.set(document.jobId.toHexString(), {
          id: document._id.toHexString(),
          status: document.status,
        });
      }
      return map;
    },
  };
}

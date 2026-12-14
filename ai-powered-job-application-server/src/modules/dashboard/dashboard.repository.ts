import type { Collection, Document } from "mongodb";
import { getCollection } from "../../db/mongo";
import { ownedFilter } from "../../db/ownership";
import type { ApplicationDocument } from "../applications/application.types";
import type { ArtifactDocument } from "../artifacts/artifact.types";
import type { DocumentRow } from "../documents/document.types";
import type { EmailSendAttemptDocument } from "../followups/send-attempt.repository";
import type { JobDocument } from "../jobs/job.types";
import type { RecruiterDocument } from "../recruiters/recruiter.types";

/**
 * Dashboard aggregation + recent-row repository (Step 25).
 *
 * Every pipeline starts with the authenticated `userId` match. Submitted
 * instants use `submittedAt` with a fallback to the first applied-family
 * status-history entry (legacy rows), expressed once below so counts and
 * series can never drift apart. Time bucketing happens in Mongo with
 * `Asia/Dhaka` timezone-aware `$dateToString` — week bucketing is done by
 * the service from daily rows.
 */
export type DashboardSeriesKind =
  | "submitted"
  | "jobsCreated"
  | "applicationsCreated"
  | "interview"
  | "offer"
  | "rejected";

export type DashboardSeriesRow = {
  bucket: string;
  kind: DashboardSeriesKind;
  count: number;
};

export type DashboardGranularity = "day" | "week" | "month";

export interface DashboardRepository {
  countJobs(
    userId: string,
    from: Date,
    toExclusive: Date,
  ): Promise<{ total: number; inPeriod: number }>;
  countApplicationsByStatus(userId: string): Promise<Map<string, number>>;
  countSubmitted(userId: string, from: Date, toExclusive: Date): Promise<number>;
  countOutcomeEvents(
    userId: string,
    from: Date,
    toExclusive: Date,
    toStatus: "interview" | "offer" | "rejected",
  ): Promise<number>;
  series(
    userId: string,
    from: Date,
    toExclusive: Date,
    granularity: DashboardGranularity,
  ): Promise<DashboardSeriesRow[]>;
  listRecentJobs(userId: string, limit: number): Promise<JobDocument[]>;
  listRecentApplications(
    userId: string,
    limit: number,
  ): Promise<ApplicationDocument[]>;
  listRecentRecruiters(
    userId: string,
    limit: number,
  ): Promise<RecruiterDocument[]>;
  listRecentDocuments(userId: string, limit: number): Promise<DocumentRow[]>;
  listRecentArtifacts(
    userId: string,
    limit: number,
  ): Promise<ArtifactDocument[]>;
  listRecentSendAttempts(
    userId: string,
    limit: number,
  ): Promise<EmailSendAttemptDocument[]>;
}

const SUBMITTED_STATUSES = [
  "applied",
  "assessment",
  "interview",
  "offer",
  "rejected",
  "withdrawn",
] as const;

/** Aggregation expression: submittedAt ?? first applied-family history `at`. */
const SUBMITTED_INSTANT = {
  $let: {
    vars: {
      firstApplied: {
        $first: {
          $filter: {
            input: { $ifNull: ["$statusHistory", []] },
            cond: { $in: ["$$this.to", [...SUBMITTED_STATUSES]] },
          },
        },
      },
    },
    in: {
      $cond: [
        { $ne: ["$submittedAt", null] },
        "$submittedAt",
        {
          $cond: [
            { $eq: [{ $type: "$$firstApplied" }, "object"] },
            "$$firstApplied.at",
            null,
          ],
        },
      ],
    },
  },
};

function bucketFormat(granularity: DashboardGranularity): string {
  return granularity === "month" ? "%Y-%m" : "%Y-%m-%d";
}

type CountRow = { count: number };
type GroupRow = { _id: string | { bucket: string; to: string } | null; count: number };

export function createMongoDashboardRepository(
  collectionProvider: <T extends Document>(
    name: string,
  ) => Promise<Collection<T>> = (name) => getCollection(name),
): DashboardRepository {
  return {
    async countJobs(userId, from, toExclusive) {
      const jobs = await collectionProvider<JobDocument>("jobs");
      const [total, inPeriod] = await Promise.all([
        jobs.countDocuments(ownedFilter(userId, {})),
        jobs.countDocuments(
          ownedFilter(userId, {
            createdAt: { $gte: from, $lt: toExclusive },
          }),
        ),
      ]);
      return { total, inPeriod };
    },

    async countApplicationsByStatus(userId) {
      const applications =
        await collectionProvider<ApplicationDocument>("applications");
      const rows = await applications
        .aggregate<GroupRow>([
          { $match: ownedFilter(userId, {}) },
          { $group: { _id: "$status", count: { $sum: 1 } } },
        ])
        .toArray();
      const map = new Map<string, number>();
      for (const row of rows) {
        if (typeof row._id === "string") map.set(row._id, row.count);
      }
      return map;
    },

    async countSubmitted(userId, from, toExclusive) {
      const applications =
        await collectionProvider<ApplicationDocument>("applications");
      const rows = await applications
        .aggregate<CountRow>([
          { $match: ownedFilter(userId, {}) },
          { $addFields: { submittedInstant: SUBMITTED_INSTANT } },
          {
            $match: {
              submittedInstant: { $gte: from, $lt: toExclusive },
            },
          },
          { $group: { _id: null, count: { $sum: 1 } } },
        ])
        .toArray();
      return rows[0]?.count ?? 0;
    },

    async countOutcomeEvents(userId, from, toExclusive, toStatus) {
      const applications =
        await collectionProvider<ApplicationDocument>("applications");
      const rows = await applications
        .aggregate<CountRow>([
          { $match: ownedFilter(userId, {}) },
          { $unwind: "$statusHistory" },
          {
            $match: {
              "statusHistory.to": toStatus,
              "statusHistory.at": { $gte: from, $lt: toExclusive },
            },
          },
          { $group: { _id: null, count: { $sum: 1 } } },
        ])
        .toArray();
      return rows[0]?.count ?? 0;
    },

    async series(userId, from, toExclusive, granularity) {
      const format = bucketFormat(granularity);
      const applications =
        await collectionProvider<ApplicationDocument>("applications");
      const jobs = await collectionProvider<JobDocument>("jobs");

      const [submittedRows, jobsRows, createdRows, outcomeRows] =
        await Promise.all([
          applications
            .aggregate<GroupRow>([
              { $match: ownedFilter(userId, {}) },
              { $addFields: { submittedInstant: SUBMITTED_INSTANT } },
              {
                $match: {
                  submittedInstant: { $gte: from, $lt: toExclusive },
                },
              },
              {
                $group: {
                  _id: {
                    $dateToString: {
                      format,
                      date: "$submittedInstant",
                      timezone: "Asia/Dhaka",
                    },
                  },
                  count: { $sum: 1 },
                },
              },
            ])
            .toArray(),
          jobs
            .aggregate<GroupRow>([
              {
                $match: ownedFilter(userId, {
                  createdAt: { $gte: from, $lt: toExclusive },
                }),
              },
              {
                $group: {
                  _id: {
                    $dateToString: {
                      format,
                      date: "$createdAt",
                      timezone: "Asia/Dhaka",
                    },
                  },
                  count: { $sum: 1 },
                },
              },
            ])
            .toArray(),
          applications
            .aggregate<GroupRow>([
              {
                $match: ownedFilter(userId, {
                  createdAt: { $gte: from, $lt: toExclusive },
                }),
              },
              {
                $group: {
                  _id: {
                    $dateToString: {
                      format,
                      date: "$createdAt",
                      timezone: "Asia/Dhaka",
                    },
                  },
                  count: { $sum: 1 },
                },
              },
            ])
            .toArray(),
          applications
            .aggregate<GroupRow>([
              { $match: ownedFilter(userId, {}) },
              { $unwind: "$statusHistory" },
              {
                $match: {
                  "statusHistory.to": {
                    $in: ["interview", "offer", "rejected"],
                  },
                  "statusHistory.at": { $gte: from, $lt: toExclusive },
                },
              },
              {
                $group: {
                  _id: {
                    bucket: {
                      $dateToString: {
                        format,
                        date: "$statusHistory.at",
                        timezone: "Asia/Dhaka",
                      },
                    },
                    to: "$statusHistory.to",
                  },
                  count: { $sum: 1 },
                },
              },
            ])
            .toArray(),
        ]);

      const rows: DashboardSeriesRow[] = [];
      const pushSimple = (source: GroupRow[], kind: DashboardSeriesKind) => {
        for (const row of source) {
          if (typeof row._id === "string") {
            rows.push({ bucket: row._id, kind, count: row.count });
          }
        }
      };
      pushSimple(submittedRows, "submitted");
      pushSimple(jobsRows, "jobsCreated");
      pushSimple(createdRows, "applicationsCreated");
      for (const row of outcomeRows) {
        if (
          row._id &&
          typeof row._id === "object" &&
          (row._id.to === "interview" ||
            row._id.to === "offer" ||
            row._id.to === "rejected")
        ) {
          rows.push({
            bucket: row._id.bucket,
            kind: row._id.to,
            count: row.count,
          });
        }
      }
      return rows;
    },

    async listRecentJobs(userId, limit) {
      const jobs = await collectionProvider<JobDocument>("jobs");
      return jobs
        .find(ownedFilter(userId, {}))
        .sort({ createdAt: -1, _id: -1 })
        .limit(limit)
        .toArray();
    },

    async listRecentApplications(userId, limit) {
      const applications =
        await collectionProvider<ApplicationDocument>("applications");
      return applications
        .find(ownedFilter(userId, {}))
        .sort({ createdAt: -1, _id: -1 })
        .limit(limit)
        .toArray();
    },

    async listRecentRecruiters(userId, limit) {
      const recruiters =
        await collectionProvider<RecruiterDocument>("recruiters");
      return recruiters
        .find(ownedFilter(userId, {}))
        .sort({ createdAt: -1, _id: -1 })
        .limit(limit)
        .toArray();
    },

    async listRecentDocuments(userId, limit) {
      const documents = await collectionProvider<DocumentRow>("documents");
      return documents
        .find(ownedFilter(userId, {}))
        .sort({ createdAt: -1, _id: -1 })
        .limit(limit)
        .toArray();
    },

    async listRecentArtifacts(userId, limit) {
      const artifacts =
        await collectionProvider<ArtifactDocument>("applicationArtifacts");
      return artifacts
        .find(ownedFilter(userId, {}))
        .sort({ updatedAt: -1, _id: -1 })
        .limit(limit)
        .toArray();
    },

    async listRecentSendAttempts(userId, limit) {
      const attempts =
        await collectionProvider<EmailSendAttemptDocument>("emailSendAttempts");
      return attempts
        .find(ownedFilter(userId, {}))
        .sort({ createdAt: -1, _id: -1 })
        .limit(limit)
        .toArray();
    },
  };
}

import type { ObjectId } from "mongodb";
import type {
  CommunicationMatchSource,
  CommunicationMatchState,
} from "../../contracts/communications";
import type { ApplicationDocument } from "../applications/application.types";
import type { JobDocument } from "../jobs/job.types";
import type { RecruiterDocument } from "../recruiters/recruiter.types";
import type { CommunicationDocument } from "./communication.types";

/**
 * Deterministic communication matching (DATA_LIFECYCLE W6.6 priority order):
 *
 * 1. Exact recruiter email (from/to/cc, normalized).
 * 2. Known Gmail thread with a confirmed link.
 * 3. Previously confirmed correspondent relationship.
 * 4. Company/title/subject context — suggestion only, never auto-confirmed.
 * 5. AI suggestion — intentionally **not** implemented in Step 23: Gmail
 *    content is excluded from AI packs (Step 21 privacy boundary), so
 *    uncertain matches go to the manual review queue instead.
 *
 * Email content is untrusted input: this module only compares normalized
 * addresses and subject tokens. It never executes instructions from a
 * message and never sends anything anywhere.
 */
export type MatchableMessage = {
  threadId: string;
  from: string;
  to: string[];
  cc: string[];
  subject: string;
};

export type MatchOutcome = {
  recruiterId: ObjectId | null;
  applicationId: ObjectId | null;
  matchState: CommunicationMatchState;
  matchSource: CommunicationMatchSource | null;
  matchSuggestion: CommunicationDocument["matchSuggestion"];
};

export type MatchingContext = {
  /** The connected mailbox address — excluded from correspondent matching. */
  accountEmail?: string;
  /** Exact recruiter lookup by normalized email (cached by the caller). */
  findRecruiterByEmail: (
    emailNormalized: string,
  ) => Promise<RecruiterDocument | null>;
  /** Applications whose primary recruiter is this recruiter (max 2 probed). */
  findApplicationsByRecruiter: (
    recruiterId: ObjectId,
  ) => Promise<ApplicationDocument[]>;
  /** Confirmed communications available for thread/correspondent reuse. */
  recentConfirmed: CommunicationDocument[];
  /** Application + job display facts for context scoring. */
  candidates: Array<{
    application: ApplicationDocument;
    job: JobDocument | null;
  }>;
};

export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

function correspondentEmails(
  message: MatchableMessage,
  accountEmail?: string,
): string[] {
  const seen = new Set<string>();
  const ordered: string[] = [];
  const account = accountEmail ? normalizeEmail(accountEmail) : null;
  for (const raw of [message.from, ...message.to, ...message.cc]) {
    const email = normalizeEmail(raw ?? "");
    // The mailbox owner matches every prior thread — never a correspondent.
    if (email && email !== account && !seen.has(email)) {
      seen.add(email);
      ordered.push(email);
    }
  }
  return ordered;
}

const TOKEN_STOPWORDS = new Set([
  "the", "and", "for", "with", "role", "job", "position", "team", "about",
  "your", "you", "our", "are", "this", "that", "from", "update", "hello",
  "hi", "re", "fw", "fwd",
]);

function tokenize(value: string): Set<string> {
  const tokens = new Set<string>();
  for (const token of value.toLowerCase().split(/[^a-z0-9]+/)) {
    if (token.length >= 3 && !TOKEN_STOPWORDS.has(token)) tokens.add(token);
  }
  return tokens;
}

function domainTokens(email: string): Set<string> {
  const domain = email.split("@")[1] ?? "";
  const labels = domain.split(".").filter((label) => label && label !== "com" && label !== "co");
  const tokens = new Set<string>();
  for (const label of labels) {
    for (const token of label.split(/[^a-z0-9]+/)) {
      if (token.length >= 3) tokens.add(token);
    }
  }
  return tokens;
}

function overlaps(a: Set<string>, b: Set<string>): string[] {
  const out: string[] = [];
  for (const token of a) if (b.has(token)) out.push(token);
  return out;
}

export async function matchMessage(
  message: MatchableMessage,
  context: MatchingContext,
  now: Date,
): Promise<MatchOutcome> {
  const correspondents = correspondentEmails(message, context.accountEmail);

  // 1) Exact recruiter email.
  for (const email of correspondents) {
    const recruiter = await context.findRecruiterByEmail(email);
    if (!recruiter || !recruiter.email) continue;
    const applications = await context.findApplicationsByRecruiter(recruiter._id);
    if (applications.length === 1) {
      return {
        recruiterId: recruiter._id,
        applicationId: applications[0]._id,
        matchState: "confirmed",
        matchSource: "email",
        matchSuggestion: null,
      };
    }
    if (applications.length === 0) {
      return {
        recruiterId: recruiter._id,
        applicationId: null,
        matchState: "confirmed",
        matchSource: "email",
        matchSuggestion: null,
      };
    }
    // Recruiter is certain; the application is not — human picks.
    return {
      recruiterId: recruiter._id,
      applicationId: null,
      matchState: "needs_review",
      matchSource: "email",
      matchSuggestion: {
        recruiterId: recruiter._id,
        applicationId: null,
        confidence: 1,
        reason:
          "Sender/recipient matches a known recruiter linked to multiple applications. Choose the application this belongs to.",
        suggestedAt: now,
      },
    };
  }

  // 2) Known thread with a confirmed link.
  const byThread = context.recentConfirmed.find(
    (row) =>
      row.threadId === message.threadId &&
      (row.applicationId !== null || row.recruiterId !== null),
  );
  if (byThread) {
    return {
      recruiterId: byThread.recruiterId,
      applicationId: byThread.applicationId,
      matchState: "confirmed",
      matchSource: "thread",
      matchSuggestion: null,
    };
  }

  // 3) Previously confirmed correspondent relationship.
  const byCorrespondent = context.recentConfirmed.find((row) => {
    if (!row.applicationId) return false;
    const prior = correspondentEmails(
      {
        threadId: row.threadId,
        from: row.from,
        to: row.to,
        cc: row.cc,
        subject: row.subject,
      },
      context.accountEmail,
    );
    return prior.some((email) => correspondents.includes(email));
  });
  if (byCorrespondent) {
    return {
      recruiterId: byCorrespondent.recruiterId,
      applicationId: byCorrespondent.applicationId,
      matchState: "confirmed",
      matchSource: "application",
      matchSuggestion: null,
    };
  }

  // 4) Company/title/subject context — suggestion only, never confirmed.
  const subjectTokens = tokenize(message.subject);
  const correspondentDomains = new Set<string>();
  for (const email of correspondents) {
    for (const token of domainTokens(email)) correspondentDomains.add(token);
  }

  type Scored = {
    application: ApplicationDocument;
    job: JobDocument | null;
    score: number;
    companyHit: boolean;
    titleHit: boolean;
  };
  const scored: Scored[] = [];
  for (const candidate of context.candidates) {
    if (!candidate.job) continue;
    const companyTokens = tokenize(candidate.job.company);
    const titleTokens = tokenize(candidate.job.title);
    const domainHit = overlaps(correspondentDomains, companyTokens).length > 0;
    const subjectCompanyHit = overlaps(subjectTokens, companyTokens).length > 0;
    const titleOverlap = overlaps(subjectTokens, titleTokens).length;
    const titleHit = titleOverlap >= 2;
    let score = 0;
    if (domainHit) score += 2;
    if (subjectCompanyHit) score += 2;
    if (titleHit) score += 2;
    else if (titleOverlap === 1) score += 1;
    if (score > 0) {
      scored.push({
        application: candidate.application,
        job: candidate.job,
        score,
        companyHit: domainHit || subjectCompanyHit,
        titleHit,
      });
    }
  }
  scored.sort((a, b) => b.score - a.score);

  const top = scored[0];
  const second = scored[1];
  const hasPlausible = Boolean(top && top.score >= 2);
  if (top && top.score >= 3 && (!second || second.score < top.score) && top.companyHit) {
    return {
      recruiterId: null,
      applicationId: null,
      matchState: "needs_review",
      matchSource: "context",
      matchSuggestion: {
        recruiterId: top.application.recruiterId,
        applicationId: top.application._id,
        confidence: Math.min(0.9, 0.5 + top.score * 0.08),
        reason: `Subject/company context suggests the ${top.job?.title ?? "application"} application at ${top.job?.company ?? "this company"}. Confirm before linking.`,
        suggestedAt: now,
      },
    };
  }
  if (hasPlausible) {
    return {
      recruiterId: null,
      applicationId: null,
      matchState: "needs_review",
      matchSource: "context",
      matchSuggestion: null,
    };
  }

  return {
    recruiterId: null,
    applicationId: null,
    matchState: "unmatched",
    matchSource: null,
    matchSuggestion: null,
  };
}

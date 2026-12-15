import "server-only";

export { getAuth, verifySession } from "./auth/index";
export { isSignUpDisabled } from "./auth/signup-policy";
export type { AppNodeEnv } from "./auth/signup-policy";
export { getServerEnv } from "./env/server";
export { AppError, toSafeError } from "./errors";
export { getProfile, saveProfile } from "./modules/profile/profile.service";
export {
  deleteMasterCv,
  getMasterCv,
  getMasterCvContent,
  uploadMasterCv,
} from "./modules/profile/master-cv.service";
export {
  createJob,
  deleteJob,
  getJob,
  listJobs,
  updateJob,
} from "./modules/jobs/job.service";
export {
  changeApplicationStatus,
  createApplication,
  deleteApplication,
  getApplication,
  getApplicationHistory,
  listApplications,
  updateApplication,
} from "./modules/applications/application.service";
export {
  createRecruiter,
  deleteRecruiter,
  getRecruiter,
  listRecruiterApplications,
  listRecruiters,
  recordRecruiterConfirmedContact,
  updateRecruiter,
} from "./modules/recruiters/recruiter.service";
export {
  deleteDocument,
  getDocument,
  getDocumentContent,
  getDocumentVersions,
  listDocuments,
  replaceDocument,
  updateDocument,
  uploadDocument,
} from "./modules/documents/document.service";
export { cleanupOrphanedGridFsFiles } from "./modules/documents/orphan-cleanup";
export type {
  OrphanCleanupDeps,
  OrphanCleanupReport,
} from "./modules/documents/orphan-cleanup";
export {
  exportArtifactText,
  generateArtifact,
  generateFollowUpDraft,
  getAiConsent,
  getAiUsage,
  setGithubEvidenceConsent,
  getArtifact,
  getJobAnalysisById,
  getJobAnalysisView,
  grantAiConsent,
  listArtifactsForJob,
  regenerateJobAnalysis,
  revokeAiConsent,
  runJobAnalysis,
  saveArtifactVersion,
  updateArtifactWorking,
} from "./modules/ai/ai.service";
export {
  GITHUB_CALLBACK_MESSAGES,
  GITHUB_CALLBACK_OUTCOMES,
  GITHUB_LANDING_PATH,
  GITHUB_OAUTH_COOKIE_NAME,
  GITHUB_PROVIDER,
} from "./contracts/integrations";
export {
  disconnectGitHub,
  getGitHubConnection,
  getSelectedGitHubEvidence,
  githubLandingUrl,
  githubOAuthClearCookieOptions,
  githubOAuthCookieName,
  githubOAuthCookieOptions,
  handleGitHubCallback,
  listGitHubRepositories,
  setGitHubRepositorySelection,
  startGitHubOAuth,
  syncGitHubRepositories,
} from "./modules/integrations/github.service";
export type {
  GitHubAuthorizeSession,
  GitHubCallbackInput,
  GitHubCallbackResult,
  GitHubDisconnectResult,
  GithubServiceDeps,
  GithubServiceEnv,
  GitHubOAuthCookieOptions,
} from "./modules/integrations/github.service";
export {
  GMAIL_CALLBACK_MESSAGES,
  GMAIL_CALLBACK_OUTCOMES,
  GMAIL_LANDING_PATH,
  GMAIL_OAUTH_COOKIE_NAME,
  GMAIL_PROVIDER,
} from "./contracts/gmail";
export {
  authorizeSchedulerRequest,
  disconnectGmail,
  getGmailConnection,
  getGmailSyncStatus,
  gmailLandingUrl,
  gmailOAuthClearCookieOptions,
  gmailOAuthCookieName,
  gmailOAuthCookieOptions,
  handleGmailCallback,
  runScheduledGmailSync,
  startGmailOAuth,
  startGmailSendAuthorization,
  syncGmail,
} from "./modules/integrations/gmail.service";
export type {
  GmailAuthorizeSession,
  GmailCallbackInput,
  GmailCallbackResult,
  GmailOAuthCookieOptions,
  GmailSendAuthorizationSession,
  GmailServiceDeps,
  GmailServiceEnv,
  GmailSyncOptions,
} from "./modules/integrations/gmail.service";
export {
  getCommunication,
  listCommunications,
  listUnmatchedCommunications,
  matchCommunication,
  rejectCommunicationMatch,
} from "./modules/communications/communication.service";
export {
  approveFollowUp,
  generateFollowUp,
  getApplicationFollowUps,
  getEmailSendAttempt,
  getFollowUp,
  listFollowUps,
  listReminders,
  reconcileSendAttempt,
  saveFollowUpDraft,
  sendFollowUp,
  startFollowUpSendAuthorization,
  updateReminder,
} from "./modules/followups/followup.service";
export type { FollowUpServiceDeps } from "./modules/followups/followup.service";
export {
  getApplicationsAnalytics,
  getDashboardOverview,
  getJobSearchAnalytics,
  getRecentActivity,
  parseDashboardRange,
} from "./modules/dashboard/dashboard.service";
export type { DashboardServiceDeps } from "./modules/dashboard/dashboard.service";

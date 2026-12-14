/** Narrow, client-safe user shape returned by the auth DAL. */
export type AuthenticatedUser = {
  id: string;
  email: string;
  name: string;
};

export type AppErrorCode =
  | "CONFIGURATION_ERROR"
  | "DATABASE_UNAVAILABLE"
  | "UNAUTHORIZED"
  | "VALIDATION_ERROR"
  | "INTERNAL_ERROR";

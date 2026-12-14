import type { AppErrorCode } from "./contracts/errors";

/** Error type whose message is always safe to return to the browser. */
export class AppError extends Error {
  readonly code: AppErrorCode;
  readonly status: number;
  /** Optional structured payload (e.g. `existingId` on conflict responses). */
  readonly details: Record<string, unknown> | undefined;

  constructor(
    code: AppErrorCode,
    message: string,
    status = 500,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

/**
 * Internal signal for MongoDB duplicate-key (E11000) violations. Services
 * translate it into a 409 CONFLICT; driver text never reaches a client.
 */
export class DuplicateKeyError extends Error {
  constructor() {
    super("Duplicate key");
    this.name = "DuplicateKeyError";
  }
}

/** Never surface driver errors, stack traces or credentials to clients. */export function toSafeError(error: unknown): {
  code: AppErrorCode;
  message: string;
  status: number;
  details?: Record<string, unknown>;
} {
  if (error instanceof AppError) {
    return {
      code: error.code,
      message: error.message,
      status: error.status,
      ...(error.details ? { details: error.details } : {}),
    };
  }
  return {
    code: "INTERNAL_ERROR",
    message: "An unexpected error occurred. Please try again.",
    status: 500,
  };
}

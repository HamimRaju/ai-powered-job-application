import type { z } from "zod";
import { AppError } from "./errors";

/** Maps Zod issues to the project's field-level 400 (never coerces). */
export function zodValidationError(error: z.ZodError, subject: string): AppError {
  const fields = error.issues.map((issue) => issue.path.join(".") || "body");
  return new AppError(
    "VALIDATION_ERROR",
    `Invalid ${subject}: ${[...new Set(fields)].slice(0, 8).join(", ")}`,
    400,
  );
}

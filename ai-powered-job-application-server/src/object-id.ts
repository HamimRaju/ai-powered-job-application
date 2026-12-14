import { ObjectId } from "mongodb";
import { AppError } from "./errors";

const OBJECT_ID_PATTERN = /^[0-9a-fA-F]{24}$/;

export function isValidObjectId(value: string): boolean {
  return OBJECT_ID_PATTERN.test(value);
}

/**
 * Every path/body id is validated as a 24-hex ObjectId string before any
 * query (DATABASE_SCHEMA §7.2): malformed ids are 400, never a driver
 * CastError and never a 500.
 */
export function parseObjectId(value: string, label = "id"): ObjectId {
  if (!isValidObjectId(value)) {
    throw new AppError("VALIDATION_ERROR", `Invalid ${label}.`, 400);
  }
  return new ObjectId(value);
}

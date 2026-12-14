import { profileInputSchema, type ProfileDto, type ProfileInput } from "../../contracts/profile";
import { AppError } from "../../errors";
import { createMongoProfileRepository } from "./profile.repository";
import { toProfileDto, type ProfileRepository } from "./profile.types";

export async function getProfile(
  userId: string,
  repository: ProfileRepository = createMongoProfileRepository(),
): Promise<ProfileDto | null> {
  if (!userId) throw new AppError("UNAUTHORIZED", "Authentication required.", 401);
  const document = await repository.findByUserId(userId);
  return document ? toProfileDto(document) : null;
}

export async function saveProfile(
  userId: string,
  rawInput: unknown,
  repository: ProfileRepository = createMongoProfileRepository(),
): Promise<ProfileDto> {
  if (!userId) throw new AppError("UNAUTHORIZED", "Authentication required.", 401);
  // Strict parse: unknown keys are rejected, so a client cannot inject userId
  // or internal fields.
  const parsed = profileInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((issue) => issue.path.join(".") || "body");
    throw new AppError(
      "VALIDATION_ERROR",
      `Invalid profile fields: ${[...new Set(fields)].slice(0, 8).join(", ")}`,
      400,
    );
  }
  const input: ProfileInput = parsed.data;
  const document = await repository.save(userId, input);
  return toProfileDto(document);
}

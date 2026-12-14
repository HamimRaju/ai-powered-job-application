import type { ObjectId } from "mongodb";
import type { ProfileDto, ProfileInput } from "../../contracts/profile";

export type ProfileDocument = ProfileInput & {
  _id: ObjectId;
  userId: string;
  createdAt: Date;
  updatedAt: Date;
};

export interface ProfileRepository {
  findByUserId(userId: string): Promise<ProfileDocument | null>;
  save(userId: string, input: ProfileInput): Promise<ProfileDocument>;
}

export function toProfileDto(document: ProfileDocument): ProfileDto {
  return {
    id: document._id.toHexString(),
    userId: document.userId,
    personal: document.personal,
    summary: document.summary ?? null,
    skills: document.skills,
    experience: document.experience,
    education: document.education,
    projects: document.projects,
    certifications: document.certifications,
    achievements: document.achievements,
    createdAt: document.createdAt.toISOString(),
    updatedAt: document.updatedAt.toISOString(),
  };
}

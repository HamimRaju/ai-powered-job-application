import { z } from "zod";

/** Master CV contracts. Size limit is the documented PENDING proposal (10 MB). */
export const MASTER_CV_MAX_BYTES = 10 * 1024 * 1024;

export const MASTER_CV_ALLOWED = {
  pdf: {
    mimeType: "application/pdf",
    extension: "pdf",
    magic: [0x25, 0x50, 0x44, 0x46, 0x2d], // %PDF-
  },
  docx: {
    mimeType:
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    extension: "docx",
    magic: [0x50, 0x4b, 0x03, 0x04], // PK zip
  },
} as const;

export type MasterCvFormat = keyof typeof MASTER_CV_ALLOWED;

export const masterCvDtoSchema = z.object({
  id: z.string(),
  userId: z.string(),
  kind: z.literal("master_cv"),
  state: z.enum(["generating", "stored", "ready", "failed"]),
  format: z.enum(["pdf", "docx", "md", "txt"]),
  originalName: z.string().nullable(),
  mimeType: z.string().nullable(),
  sizeBytes: z.number().int().positive(),
  sha256: z.string().length(64),
  masterCvVersion: z.number().int().positive(),
  isSnapshot: z.boolean(),
  isCurrent: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type MasterCvDto = z.infer<typeof masterCvDtoSchema>;

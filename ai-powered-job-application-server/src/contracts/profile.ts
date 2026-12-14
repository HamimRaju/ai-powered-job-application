import { z } from "zod";

/** Browser-safe profile contracts (no server-only imports). */

const nullableString = (max: number, min = 0) =>
  z.string().min(min).max(max).nullable().optional();

const period = z
  .string()
  .regex(/^\d{4}(-\d{2})?$/, "Use YYYY or YYYY-MM")
  .nullable()
  .optional();

export const personalInfoSchema = z.object({
  fullName: z.string().min(1).max(120),
  headline: nullableString(200),
  email: z.email().max(254).nullable().optional(),
  phone: nullableString(40),
  location: nullableString(200),
  links: z
    .object({
      linkedin: z.url().max(500).nullable().optional(),
      github: z.url().max(500).nullable().optional(),
      portfolio: z.url().max(500).nullable().optional(),
    })
    .optional(),
});

export const skillGroupSchema = z.object({
  category: nullableString(80),
  items: z.array(z.string().min(1).max(80)).max(100),
});

export const experienceSchema = z
  .object({
    id: z.string().min(1),
    title: z.string().min(1).max(120),
    company: z.string().min(1).max(160),
    location: nullableString(200),
    start: period,
    end: period,
    current: z.boolean().default(false),
    description: nullableString(5000),
    bullets: z.array(z.string().min(1).max(1000)).max(50),
  })
  .refine((value) => !value.current || value.end === null, {
    message: "Current roles must not have an end date",
    path: ["end"],
  });

export const educationSchema = z.object({
  id: z.string().min(1),
  institution: z.string().min(1).max(200),
  degree: z.string().min(1).max(160),
  fieldOfStudy: nullableString(160),
  start: period,
  end: period,
  current: z.boolean().default(false),
  details: nullableString(2000),
});

export const projectSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(160),
  description: nullableString(5000),
  tech: z.array(z.string().min(1).max(80)).max(100),
  url: z.url().max(500).nullable().optional(),
});

export const certificationSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(200),
  issuer: nullableString(200),
  issued: period,
  expires: period,
  credentialId: nullableString(200),
  url: z.url().max(500).nullable().optional(),
});

export const achievementSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1).max(200),
  date: period,
  description: nullableString(5000),
});

export const profileInputSchema = z
  .object({
  personal: personalInfoSchema,
  summary: z.string().max(5000).nullable().optional(),
  skills: z.array(skillGroupSchema).max(100),
  experience: z.array(experienceSchema).max(100),
  education: z.array(educationSchema).max(100),
  projects: z.array(projectSchema).max(100),
  certifications: z.array(certificationSchema).max(100),
  achievements: z.array(achievementSchema).max(100),
  })
  .strict();

export type ProfileInput = z.infer<typeof profileInputSchema>;

export type ProfileDto = ProfileInput & {
  id: string;
  userId: string;
  createdAt: string;
  updatedAt: string;
};

export const profileDtoSchema = profileInputSchema.extend({
  id: z.string(),
  userId: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

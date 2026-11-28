import { z } from "zod";
const objectId = z.string().regex(/^[a-f\d]{24}$/i);
export const completionPolicySchema = z.object({
  requiredLessonPercentage: z.number().min(0).max(100),
  requiredSectionIds: z.array(objectId).max(100).refine((ids) => new Set(ids).size === ids.length),
  requiredAssessmentIds: z.array(objectId).max(100).refine((ids) => new Set(ids).size === ids.length),
  minimumAssessmentPercentage: z.number().min(0).max(100),
  instructorApprovalRequired: z.boolean(),
  certificateIssuance: z.enum(["automatic", "instructor"]),
  certificateExpiryDays: z.number().int().min(1).max(36500).nullable(),
}).strict();
export const certificateRevocationSchema = z.object({ reason: z.string().trim().min(5).max(1000) }).strict();
export const certificateIssueSchema = z.object({ studentId: objectId }).strict();
export const certificateSettingsSchema = z.object({ issuerDisplayName: z.string().trim().min(1).max(120) }).strict();

import { z } from "zod";
import { ASSIGNABLE_ORGANIZATION_ROLES } from "@lms/shared";

export const registrationSchema = z.object({
  email: z.string().trim().email().max(254).transform((value) => value.toLowerCase()),
  displayName: z.string().trim().min(1).max(100),
  password: z.string().min(12).max(128),
}).strict();

export const acceptInviteWithPasswordSchema = z.object({
  token: z.string().trim().min(20).max(200),
  displayName: z.string().trim().min(1).max(100).optional(),
  password: z.string().min(12).max(128),
}).strict();

export const adminCreateOrganizationSchema = z.object({
  name: z.string().trim().min(2).max(120),
  slug: z.string().trim().min(3).max(80).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  kind: z.enum(["company", "institution", "program"]),
  adminEmail: z.string().trim().email().max(254).transform((value) => value.toLowerCase()).optional(),
}).strict().superRefine((value, context) => {
  if (value.kind === "company" && value.adminEmail) context.addIssue({ code: "custom", path: ["adminEmail"], message: "External companies do not receive LearnSphere accounts." });
});

export const adminInviteSchema = z.object({
  organizationId: z.string().regex(/^[a-f\d]{24}$/i),
  email: z.string().trim().email().max(254).transform((value) => value.toLowerCase()),
  roles: z.array(z.enum(ASSIGNABLE_ORGANIZATION_ROLES)).min(1).max(4),
}).strict();

export const adminUserStatusSchema = z.object({
  status: z.enum(["active", "suspended"]),
}).strict();
export const adminOrganizationStatusSchema = adminUserStatusSchema;

export const onboardingSubmitSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("INSTRUCTOR"), details: z.object({ organizationName: z.string().trim().min(2).max(120), profile: z.string().trim().min(20).max(4000) }).strict() }).strict(),
  z.object({ type: z.literal("ORGANIZATION"), details: z.object({ name: z.string().trim().min(2).max(120), slug: z.string().trim().min(3).max(80).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/), kind: z.enum(["institution", "program"]), description: z.string().trim().max(1000).optional() }).strict() }).strict(),
]);

export const onboardingDecisionSchema = z.object({ decision: z.enum(["APPROVED", "REJECTED"]), organizationId: z.string().regex(/^[a-f\d]{24}$/i).optional(), note: z.string().trim().max(500).optional() }).strict().superRefine((value, context) => {
  if (value.decision === "REJECTED" && !value.note?.trim()) context.addIssue({ code: "custom", path: ["note"], message: "A review reason is required for rejection." });
});

export const loginSchema = z.object({
  email: z.string().trim().email().max(254).transform((value) => value.toLowerCase()),
  password: z.string().min(1).max(128),
  totpCode: z.string().regex(/^\d{6}$/).optional(),
  recoveryCode: z.string().min(8).max(32).optional(),
}).strict().refine((value) => !(value.totpCode && value.recoveryCode), "Use one MFA method");

export const recoveryInitiationSchema = z.object({ email: z.string().trim().email().max(254).transform((value) => value.toLowerCase()) }).strict();
export const recoveryResetSchema = z.object({ token: z.string().trim().min(20).max(200), password: z.string().min(12).max(128) }).strict();
export const updateProfileSchema = z.object({
  displayName: z.string().trim().min(1).max(100),
}).strict();

export const totpVerifySchema = z.object({ code: z.string().regex(/^\d{6}$/) }).strict();
export const mfaReauthenticateSchema = z.object({ totpCode: z.string().regex(/^\d{6}$/).optional(), recoveryCode: z.string().min(8).max(32).optional() }).strict().refine((value) => Boolean(value.totpCode) !== Boolean(value.recoveryCode), "Provide one verification code");
export const totpDisableSchema = z.object({
  password: z.string().min(1).max(128),
  totpCode: z.string().regex(/^\d{6}$/).optional(),
  recoveryCode: z.string().min(8).max(32).optional(),
}).strict().refine((value) => Boolean(value.totpCode) !== Boolean(value.recoveryCode), "Provide one verification code");

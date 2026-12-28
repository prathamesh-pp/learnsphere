import { z } from "zod";

export const createBatchSchema = z.object({
  name: z.string().trim().min(1).max(120),
  code: z.string().trim().min(2).max(40).regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/),
  description: z.string().trim().max(1000).optional(),
  startsAt: z.string().datetime().nullable().optional(),
  endsAt: z.string().datetime().nullable().optional(),
}).strict();

export const assignBatchMemberSchema = z.object({ role: z.enum(["STUDENT", "INSTRUCTOR"]) }).strict();

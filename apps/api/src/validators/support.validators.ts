import { z } from "zod";

const id = z.string().regex(/^[a-f\d]{24}$/i);
export const supportTicketSchema = z.object({ tenantId: id.optional(), subject: z.string().trim().min(3).max(160), description: z.string().trim().min(10).max(8000), category: z.enum(["ACCOUNT", "BILLING", "COURSE", "ASSESSMENT", "PLACEMENT", "TECHNICAL", "OTHER"]), priority: z.enum(["LOW", "NORMAL", "HIGH", "URGENT"]).optional() }).strict();
export const supportReplySchema = z.object({ body: z.string().trim().min(1).max(8000) }).strict();
export const supportUpdateSchema = z.object({ status: z.enum(["OPEN", "IN_PROGRESS", "WAITING_FOR_RESPONSE", "RESOLVED", "CLOSED"]).optional(), priority: z.enum(["LOW", "NORMAL", "HIGH", "URGENT"]).optional(), assignedToId: id.nullable().optional() }).strict().refine((value) => Object.keys(value).length > 0);
export const supportTicketQuerySchema = z.object({ status: z.enum(["OPEN", "IN_PROGRESS", "WAITING_FOR_RESPONSE", "RESOLVED", "CLOSED"]).optional(), category: z.enum(["ACCOUNT", "BILLING", "COURSE", "ASSESSMENT", "PLACEMENT", "TECHNICAL", "OTHER"]).optional(), search: z.string().trim().max(120).optional(), page: z.coerce.number().int().min(1).max(1000).default(1), limit: z.coerce.number().int().min(1).max(100).default(25) }).strict();

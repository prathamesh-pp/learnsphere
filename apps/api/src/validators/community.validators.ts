import { z } from "zod";
const text = (max: number) => z.string().trim().min(1).max(max);
export const profileSchema = z.object({ headline: z.string().trim().max(160).optional(), bio: z.string().trim().max(4000).optional(), location: z.string().trim().max(120).optional(), locationVisibility: z.enum(["public", "connections", "private"]).optional(), visibility: z.enum(["public", "connections", "private"]).optional(), skills: z.array(text(60)).max(30).optional(), education: z.array(text(200)).max(20).optional(), experience: z.array(text(500)).max(30).optional(), links: z.array(z.object({ label: text(40), url: z.string().url().max(500).refine((url) => url.startsWith("https://")) })).max(10).optional() }).strict().refine((data) => Object.keys(data).length > 0);
// Private attachments are not accepted until their asset ownership and audience ACLs are wired here.
export const postSchema = z.object({ body: text(5000), visibility: z.enum(["public", "connections"]).optional(), attachmentReferences: z.array(z.never()).max(0).optional() }).strict();
export const commentSchema = z.object({ body: text(2000), parentId: z.string().regex(/^[a-f\d]{24}$/i).optional() }).strict();
export const communitySchema = z.object({ name: text(100), description: z.string().trim().max(2000).optional(), privacy: z.enum(["public", "private"]).optional(), rules: z.string().trim().max(4000).optional() }).strict();
export const conversationSchema = z.object({ memberIds: z.array(z.string().regex(/^[a-f\d]{24}$/i)).min(1).max(19), title: z.string().trim().max(100).optional() }).strict();
export const messageSchema = z.object({ body: text(5000), replyToId: z.string().regex(/^[a-f\d]{24}$/i).optional() }).strict();
export const reportSchema = z.object({ targetType: z.enum(["user", "post", "comment", "message", "community"]), targetId: z.string().regex(/^[a-f\d]{24}$/i), reason: text(1000) }).strict();
export const connectionResponseSchema = z.object({ action: z.enum(["accept", "reject"]) }).strict();
export const membershipResponseSchema = z.object({ action: z.enum(["approve", "reject"]) }).strict();
export const notificationPreferencesSchema = z.object({ follows: z.boolean().optional(), connections: z.boolean().optional(), mentions: z.boolean().optional(), comments: z.boolean().optional(), messages: z.boolean().optional(), communities: z.boolean().optional(), jobs: z.boolean().optional(), qa: z.boolean().optional() }).strict().refine((data) => Object.keys(data).length > 0);

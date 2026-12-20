import type { NextFunction, Request, Response } from "express";
import { prismaServices } from "../services/prisma-runtime.js";
import { PrismaCommunityError } from "../services/prisma-community.service.js";

const actor = (req: Request) => req.authContext!.userId;
const service = (req: Request) => prismaServices(req.app.locals.config).community;
const page = (req: Request) => Math.min(50, Math.max(1, Number(req.query.limit) || 20));
function fail(error: unknown, res: Response, next: NextFunction) {
  if (error instanceof PrismaCommunityError) { const status = error.status; res.status(status).json({ error: { code: error.code, message: status === 404 ? "The requested resource was not found." : status === 403 ? "Access is not permitted." : "The request could not be completed." } }); return; }
  next(error);
}
const run = (fn: (req: Request) => Promise<unknown>, status = 200) => async (req: Request, res: Response, next: NextFunction) => { try { res.status(status).json({ data: await fn(req) }); } catch (error) { fail(error, res, next); } };

export const communityController = {
  profile: run((r) => service(r).getProfile(actor(r), r.params.userId ? String(r.params.userId) : undefined)),
  saveProfile: run((r) => service(r).saveProfile(actor(r), r.body)),
  people: run((r) => service(r).searchPeople(actor(r), String(r.query.q ?? "").trim().slice(0, 80), page(r))),
  follow: run(async (r) => { await service(r).followUser(actor(r), String(r.params.userId)); return { following: true }; }, 201),
  unfollow: async (r: Request, res: Response, next: NextFunction) => { try { await service(r).unfollowUser(actor(r), String(r.params.userId)); res.status(204).end(); } catch (e) { fail(e, res, next); } },
  connection: run((r) => service(r).requestConnection(actor(r), String(r.params.userId)), 201),
  respondConnection: run((r) => service(r).respondConnectionRequest(actor(r), String(r.params.requestId), r.body.action)),
  connectionRequests: run((r) => service(r).listConnectionRequests(actor(r), page(r))),
  connections: run((r) => service(r).listConnections(actor(r), page(r))),
  cancelOrRemoveConnection: async (r: Request, res: Response, next: NextFunction) => { try { await service(r).cancelOrRemoveConnection(actor(r), String(r.params.requestId)); res.status(204).end(); } catch (e) { fail(e, res, next); } },
  block: run(async (r) => { await service(r).blockUser(actor(r), String(r.params.userId)); return { blocked: true }; }),
  unblock: async (r: Request, res: Response, next: NextFunction) => { try { await service(r).unblockUser(actor(r), String(r.params.userId)); res.status(204).end(); } catch (e) { fail(e, res, next); } },
  createPost: run((r) => service(r).createPost(actor(r), r.body), 201),
  feed: run((r) => service(r).getFeed(actor(r), { cursor: r.query.cursor ? String(r.query.cursor) : undefined, limit: page(r) })),
  updatePost: run((r) => service(r).updatePost(actor(r), String(r.params.postId), r.body.body)),
  deletePost: async (r: Request, res: Response, next: NextFunction) => { try { await service(r).deletePost(actor(r), String(r.params.postId)); res.status(204).end(); } catch (e) { fail(e, res, next); } },
  comment: run((r) => service(r).createComment(actor(r), String(r.params.postId), r.body), 201),
  comments: run((r) => service(r).listComments(actor(r), String(r.params.postId), page(r))),
  updateComment: run((r) => service(r).updateComment(actor(r), String(r.params.commentId), r.body.body)),
  deleteComment: async (r: Request, res: Response, next: NextFunction) => { try { await service(r).deleteComment(actor(r), String(r.params.commentId)); res.status(204).end(); } catch (e) { fail(e, res, next); } },
  createCommunity: run((r) => service(r).createCommunity(actor(r), r.body), 201),
  communities: run((r) => service(r).listCommunities(actor(r), page(r))),
  joinCommunity: run((r) => service(r).joinCommunity(actor(r), String(r.params.communityId)), 201),
  communityMembers: run((r) => service(r).listCommunityMembers(actor(r), String(r.params.communityId), page(r))),
  membershipRequests: run((r) => service(r).listMembershipRequests(actor(r), String(r.params.communityId), page(r))),
  respondMembership: run((r) => service(r).respondMembershipRequest(actor(r), String(r.params.communityId), String(r.params.userId), r.body.action)),
  removeCommunityMember: async (r: Request, res: Response, next: NextFunction) => { try { await service(r).removeCommunityMember(actor(r), String(r.params.communityId), String(r.params.userId)); res.status(204).end(); } catch (e) { fail(e, res, next); } },
  createConversation: run((r) => service(r).createConversation(actor(r), r.body), 201),
  conversations: run((r) => service(r).listConversations(actor(r), page(r))),
  messages: run((r) => service(r).listMessages(actor(r), String(r.params.conversationId), { before: r.query.before ? String(r.query.before) : undefined, limit: page(r) })),
  sendMessage: async (r: Request, res: Response, next: NextFunction) => { try { const message = await service(r).sendMessage(actor(r), String(r.params.conversationId), r.body); r.app.locals.realtime?.to(`conversation:${r.params.conversationId}`).emit("message:new", { id: message.id, conversationId: String(r.params.conversationId), senderId: actor(r), body: message.body, replyToId: message.replyToId ?? null, createdAt: message.createdAt }); res.status(201).json({ data: message }); } catch (e) { fail(e, res, next); } },
  readConversation: async (r: Request, res: Response, next: NextFunction) => { try { const result = await service(r).markConversationRead(actor(r), String(r.params.conversationId)); r.app.locals.realtime?.to(`conversation:${r.params.conversationId}`).emit("read:receipt", { conversationId: String(r.params.conversationId), userId: actor(r), readAt: result.readAt.toISOString() }); res.json({ data: result }); } catch (e) { fail(e, res, next); } },
  editMessage: run((r) => service(r).editMessage(actor(r), String(r.params.messageId), r.body.body)),
  deleteMessage: async (r: Request, res: Response, next: NextFunction) => { try { const message = await service(r).deleteMessage(actor(r), String(r.params.messageId)); r.app.locals.realtime?.to(`conversation:${message.conversationId}`).emit("message:deleted", { id: message.id, conversationId: message.conversationId }); res.status(204).end(); } catch (e) { fail(e, res, next); } },
  notifications: run((r) => service(r).listNotifications(actor(r), page(r))),
  readNotification: run((r) => service(r).markNotificationRead(actor(r), String(r.params.notificationId))),
  readAllNotifications: run((r) => service(r).markAllNotificationsRead(actor(r))),
  notificationPreferences: run((r) => r.method === "GET" ? service(r).getNotificationPreferences(actor(r)) : service(r).updateNotificationPreferences(actor(r), r.body)),
  report: run((r) => service(r).createReport(actor(r), r.body), 201),
};

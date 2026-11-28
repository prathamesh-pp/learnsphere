import type { Server as HttpServer } from "node:http";
import type { Request } from "express";
import { Server } from "socket.io";
import type { AppConfig } from "../config/env.js";
import { authenticateSession, parseSessionToken } from "../middleware/auth.middleware.js";
import { AuthSessionModel } from "../models/auth-session.model.js";
import { ConversationMemberModel, ConversationModel, SocialMessageModel, SocialNotificationModel, SocialNotificationPreferenceModel, SocialRelationModel } from "../models/community.model.js";
import { UserModel } from "../models/user.model.js";
import { messageSchema } from "../validators/community.validators.js";

const room = (conversationId: string) => `conversation:${conversationId}`;
const validId = (value: unknown): value is string => typeof value === "string" && /^[a-f\d]{24}$/i.test(value);
export function attachCommunityRealtime(server: HttpServer, config: AppConfig): Server {
  const io = new Server(server, { cors: { origin: config.webOrigin, credentials: true }, serveClient: false, maxHttpBufferSize: 64 * 1024 });
  io.use(async (socket, next) => {
    if (socket.handshake.headers.origin !== config.webOrigin) { next(new Error("unauthorized")); return; }
    try {
      const request = socket.request as unknown as Request;
      const token = parseSessionToken(request, config);
      if (!token || !await authenticateSession(request, config, token)) { next(new Error("unauthorized")); return; }
      socket.data.userId = request.authContext!.userId;
      socket.data.sessionId = request.authContext!.sessionId;
      next();
    } catch { next(new Error("unauthorized")); }
  });
  io.on("connection", (socket) => {
    const userId = socket.data.userId as string;
    const sessionId = socket.data.sessionId as string;
    const sessionCheck = setInterval(async () => {
      try { const valid = await AuthSessionModel.exists({ _id: sessionId, userId, revokedAt: null, expiresAt: { $gt: new Date() }, absoluteExpiresAt: { $gt: new Date() } }) && await UserModel.exists({ _id: userId, status: "active" }); if (!valid) socket.disconnect(true); }
      catch { socket.disconnect(true); }
    }, 30_000);
    sessionCheck.unref();
    socket.on("disconnect", () => clearInterval(sessionCheck));
    const sessionIsActive = async () => { const valid = Boolean(await AuthSessionModel.exists({ _id: sessionId, userId, revokedAt: null, expiresAt: { $gt: new Date() }, absoluteExpiresAt: { $gt: new Date() } }) && await UserModel.exists({ _id: userId, status: "active" })); if (!valid) socket.disconnect(true); return valid; };
    const isMember = async (conversationId: string) => Boolean(await ConversationMemberModel.exists({ conversationId, userId }));
    const communicationAllowed = async (conversationId: string) => {
      const others = await ConversationMemberModel.find({ conversationId, userId: { $ne: userId } }).select("userId").lean();
      for (const other of others) if (await SocialRelationModel.exists({ kind: "block", $or: [{ fromUserId: userId, toUserId: other.userId }, { fromUserId: other.userId, toUserId: userId }] })) return false;
      return true;
    };
    socket.on("conversation:join", async (payload: { conversationId?: unknown } = {}) => {
      if (!await sessionIsActive()) return;
      if (!validId(payload.conversationId) || !await isMember(payload.conversationId) || !await communicationAllowed(payload.conversationId)) { socket.emit("realtime:error", { code: "NOT_FOUND" }); return; }
      await socket.join(room(payload.conversationId));
    });
    socket.on("conversation:leave", async (payload: { conversationId?: unknown } = {}) => {
      if (validId(payload.conversationId)) await socket.leave(room(payload.conversationId));
    });
    socket.on("message:send", async (payload: { conversationId?: unknown; body?: unknown; replyToId?: unknown } = {}) => {
      if (!await sessionIsActive()) return;
      if (!validId(payload.conversationId) || !await isMember(payload.conversationId)) { socket.emit("realtime:error", { code: "NOT_FOUND" }); return; }
      const parsed = messageSchema.safeParse({ body: payload.body, ...(payload.replyToId ? { replyToId: payload.replyToId } : {}) });
      if (!parsed.success) { socket.emit("realtime:error", { code: "VALIDATION_ERROR" }); return; }
      if (parsed.data.replyToId && !await SocialMessageModel.exists({ _id: parsed.data.replyToId, conversationId: payload.conversationId, deletedAt: null })) { socket.emit("realtime:error", { code: "NOT_FOUND" }); return; }
      const others = await ConversationMemberModel.find({ conversationId: payload.conversationId, userId: { $ne: userId } }).select("userId").lean();
      for (const other of others) if (await SocialRelationModel.exists({ kind: "block", $or: [{ fromUserId: userId, toUserId: other.userId }, { fromUserId: other.userId, toUserId: userId }] })) { socket.emit("realtime:error", { code: "BLOCKED" }); return; }
      const activeSender = await UserModel.exists({ _id: userId, status: "active" });
      if (!activeSender) { socket.emit("realtime:error", { code: "NOT_FOUND" }); return; }
      const message = await SocialMessageModel.create({ conversationId: payload.conversationId, senderId: userId, ...parsed.data });
      await ConversationModel.updateOne({ _id: payload.conversationId }, { $set: { lastMessageAt: message.createdAt } });
      io.to(room(payload.conversationId)).emit("message:new", { id: message.id, conversationId: payload.conversationId, senderId: userId, body: message.get("body"), replyToId: message.get("replyToId") ?? null, createdAt: message.get("createdAt") });
      await Promise.all(others.map(async (other) => {
        const preference = await SocialNotificationPreferenceModel.findOne({ userId: other.userId }).select("messages").lean();
        if (preference?.messages === false) return;
        const dedupeKey = `message:${message.id}:${other.userId}`;
        await SocialNotificationModel.updateOne({ userId: other.userId, dedupeKey }, { $setOnInsert: { userId: other.userId, actorId: userId, kind: "message", resourceId: message._id, dedupeKey } }, { upsert: true });
      }));
    });
    const typing = async (payload: { conversationId?: unknown } = {}, active: boolean) => {
      if (!await sessionIsActive()) return;
      if (!validId(payload.conversationId) || !await isMember(payload.conversationId) || !await communicationAllowed(payload.conversationId)) return;
      socket.to(room(payload.conversationId)).emit(active ? "typing:start" : "typing:stop", { conversationId: payload.conversationId, userId });
    };
    socket.on("typing:start", (payload) => { void typing(payload, true); });
    socket.on("typing:stop", (payload) => { void typing(payload, false); });
    socket.on("conversation:read", async (payload: { conversationId?: unknown } = {}) => {
      if (!await sessionIsActive()) return;
      if (!validId(payload.conversationId) || !await isMember(payload.conversationId) || !await communicationAllowed(payload.conversationId)) { socket.emit("realtime:error", { code: "NOT_FOUND" }); return; }
      const readAt = new Date();
      await ConversationMemberModel.updateOne({ conversationId: payload.conversationId, userId }, { $set: { lastReadAt: readAt } });
      socket.to(room(payload.conversationId)).emit("read:receipt", { conversationId: payload.conversationId, userId, readAt: readAt.toISOString() });
    });
  });
  return io;
}

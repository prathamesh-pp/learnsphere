import type { Server as HttpServer } from "node:http";
import type { Request } from "express";
import { Server } from "socket.io";
import type { AppConfig } from "../config/env.js";
import { authenticateSession, parseSessionToken } from "../middleware/auth.middleware.js";
import { prismaServices } from "../services/prisma-runtime.js";

const room = (id: string) => `conversation:${id}`;
const validId = (value: unknown): value is string => typeof value === "string" && /^[a-f\d]{24}$/i.test(value);
export function attachCommunityRealtime(server: HttpServer, config: AppConfig): Server {
  const { community } = prismaServices(config);
  const io = new Server(server, { cors: { origin: config.webOrigin, credentials: true }, serveClient: false, maxHttpBufferSize: 64 * 1024 });
  io.use(async (socket, next) => {
    if (!community.validateRealtimeOrigin(socket.handshake.headers.origin, config.webOrigin)) { next(new Error("unauthorized")); return; }
    try {
      const request = socket.request as unknown as Request; const token = parseSessionToken(request, config);
      if (!token) { next(new Error("unauthorized")); return; }
      // Authenticate using the same atomic idle-expiry path as HTTP requests.
      if (!await authenticateSession(request, config, token)) { next(new Error("unauthorized")); return; }
      socket.data.userId = request.authContext!.userId; socket.data.sessionId = request.authContext!.sessionId; next();
    } catch { next(new Error("unauthorized")); }
  });
  io.on("connection", (socket) => {
    const userId = socket.data.userId as string; const sessionId = socket.data.sessionId as string;
    const active = async () => { const valid = await community.verifyRealtimeSession(sessionId, userId).catch(() => false); if (!valid) socket.disconnect(true); return valid; };
    const interval = setInterval(() => { void active(); }, 30_000); interval.unref(); socket.on("disconnect", () => clearInterval(interval));
    socket.on("conversation:join", async (payload: { conversationId?: unknown } = {}) => {
      if (!await active()) return;
      if (!validId(payload.conversationId)) { socket.emit("realtime:error", { code: "NOT_FOUND" }); return; }
      try { await community.authorizeConversationAccess(userId, payload.conversationId); await socket.join(room(payload.conversationId)); }
      catch { socket.emit("realtime:error", { code: "NOT_FOUND" }); }
    });
    socket.on("conversation:leave", async (payload: { conversationId?: unknown } = {}) => { if (validId(payload.conversationId)) await socket.leave(room(payload.conversationId)); });
    socket.on("message:send", async (payload: { conversationId?: unknown; body?: unknown; replyToId?: unknown } = {}) => {
      if (!await active()) return;
      try { await community.sendRealtimeMessage(userId, payload, (event) => { io.to(room(event.conversationId)).emit("message:new", event); }); }
      catch (error) { const code = typeof error === "object" && error !== null && "code" in error ? String(error.code) : "NOT_FOUND"; socket.emit("realtime:error", { code: code === "VALIDATION_ERROR" ? code : "NOT_FOUND" }); }
    });
    socket.on("conversation:read", async (payload: { conversationId?: unknown } = {}) => {
      if (!await active()) return;
      if (!validId(payload.conversationId)) { socket.emit("realtime:error", { code: "NOT_FOUND" }); return; }
      try { await community.markRealtimeConversationRead(userId, payload.conversationId, (event) => { io.to(room(event.conversationId)).emit("read:receipt", event); }); }
      catch { socket.emit("realtime:error", { code: "NOT_FOUND" }); }
    });
  });
  return io;
}

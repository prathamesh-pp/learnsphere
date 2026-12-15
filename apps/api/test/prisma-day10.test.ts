import assert from "node:assert/strict";
import test from "node:test";
import type { PrismaClient } from "@prisma/client";
import { PrismaCommunityError, PrismaCommunityService } from "../src/services/prisma-community.service.js";

const USER_A = "656565656565656565656501";
const USER_B = "656565656565656565656502";
const USER_C = "656565656565656565656503";
const POST_1 = "656565656565656565656511";
const COMMENT_1 = "656565656565656565656521";
const CONV_1 = "656565656565656565656531";
const MSG_1 = "656565656565656565656541";
const MSG_2 = "656565656565656565656542";
const NOTIF_1 = "656565656565656565656551";
const REQ_1 = "656565656565656565656561";
const SESS_1 = "656565656565656565656571";

function createFakeCommunityPrisma(options?: { failMessageCreate?: boolean }) {
  const state = {
    relations: [] as Array<{ id: string; fromUserId: string; toUserId: string; kind: string; status: string; createdAt: Date; updatedAt: Date }>,
    posts: [
      { id: POST_1, authorId: USER_A, body: "Hello world", visibility: "public", removedAt: null as Date | null, editedAt: null as Date | null, createdAt: new Date() },
    ],
    comments: [
      { id: COMMENT_1, postId: POST_1, authorId: USER_A, parentId: null as string | null, body: "First!", removedAt: null as Date | null, editedAt: null as Date | null, createdAt: new Date() },
    ],
    conversationMembers: [
      { id: "cm-1", conversationId: CONV_1, userId: USER_A, role: "OWNER", lastReadAt: new Date(0), archived: false },
      { id: "cm-2", conversationId: CONV_1, userId: USER_B, role: "MEMBER", lastReadAt: new Date(0), archived: false },
    ],
    messages: [
      { id: MSG_2, conversationId: CONV_1, senderId: USER_B, body: "Second", replyToId: null as string | null, deletedAt: null as Date | null, createdAt: new Date(2000) },
      { id: MSG_1, conversationId: CONV_1, senderId: USER_A, body: "First", replyToId: null as string | null, deletedAt: new Date(1500), createdAt: new Date(1000) },
    ],
    notifications: [
      { id: NOTIF_1, userId: USER_B, actorId: USER_A, kind: "connection_request", resourceId: REQ_1, dedupeKey: `connection:${REQ_1}`, readAt: null as Date | null, createdAt: new Date() },
    ],
    reports: new Set<string>(),
    lastMessageAt: null as Date | null,
    activeSessionValid: true,
  };

  const fakePrisma = {
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(fakePrisma),
    user: {
      findFirst: async (args: { where: { id: string } }) =>
        [USER_A, USER_B, USER_C].includes(args.where.id) ? { id: args.where.id, displayName: `User ${args.where.id.slice(-2)}` } : null,
      findMany: async (args: { where: { id?: { in?: string[] } } }) =>
        (args.where.id?.in ?? []).map((id) => ({ id, displayName: `User ${id.slice(-2)}` })),
      count: async () => 2,
    },
    authSession: {
      findFirst: async (args: { where: { id: string; userId: string } }) =>
        state.activeSessionValid && args.where.id === SESS_1 && args.where.userId === USER_A ? { id: SESS_1 } : null,
    },
    socialRelation: {
      findFirst: async (args: { where: Record<string, unknown> }) => {
        const kind = args.where.kind as string | undefined;
        const status = args.where.status as string | undefined;
        const or = args.where.OR as Array<{ fromUserId: string; toUserId: string }> | undefined;
        return (
          state.relations.find((r) => {
            if (args.where.id && r.id !== args.where.id) return false;
            if (args.where.toUserId && r.toUserId !== args.where.toUserId) return false;
            if (kind && r.kind !== kind) return false;
            if (status && r.status !== status) return false;
            if (or) {
              return or.some((cond) => r.fromUserId === cond.fromUserId && r.toUserId === cond.toUserId);
            }
            return true;
          }) ?? null
        );
      },
      findMany: async () => state.relations,
      create: async (args: { data: { fromUserId: string; toUserId: string; kind: string; status: string } }) => {
        const row = { id: REQ_1, ...args.data, createdAt: new Date(), updatedAt: new Date() };
        state.relations.push(row);
        return row;
      },
      update: async (args: { where: { id: string }; data: { status: string } }) => {
        const row = state.relations.find((r) => r.id === args.where.id)!;
        row.status = args.data.status;
        return row;
      },
      delete: async (args: { where: { id: string } }) => {
        const idx = state.relations.findIndex((r) => r.id === args.where.id);
        if (idx >= 0) state.relations.splice(idx, 1);
        return {};
      },
    },
    socialPost: {
      findFirst: async (args: { where: { id: string; authorId?: string; removedAt?: null } }) =>
        state.posts.find(
          (p) =>
            p.id === args.where.id &&
            (!args.where.authorId || p.authorId === args.where.authorId) &&
            (args.where.removedAt === undefined || p.removedAt === null),
        ) ?? null,
      update: async (args: { where: { id: string }; data: { body?: string; editedAt?: Date } }) => {
        const p = state.posts.find((item) => item.id === args.where.id)!;
        if (args.data.body !== undefined) p.body = args.data.body;
        if (args.data.editedAt !== undefined) p.editedAt = args.data.editedAt;
        return p;
      },
      updateMany: async (args: { where: { id: string; authorId?: string; removedAt?: null }; data: { removedAt: Date; body: string } }) => {
        const p = state.posts.find(
          (item) =>
            item.id === args.where.id &&
            (!args.where.authorId || item.authorId === args.where.authorId) &&
            item.removedAt === null,
        );
        if (!p) return { count: 0 };
        p.removedAt = args.data.removedAt;
        p.body = args.data.body;
        return { count: 1 };
      },
    },
    socialComment: {
      findFirst: async (args: { where: { id: string; authorId?: string; removedAt?: null } }) =>
        state.comments.find(
          (c) =>
            c.id === args.where.id &&
            (!args.where.authorId || c.authorId === args.where.authorId) &&
            (args.where.removedAt === undefined || c.removedAt === null),
        ) ?? null,
      create: async (args: { data: { postId: string; authorId: string; body: string; parentId?: string } }) => {
        const c = {
          id: "656565656565656565656522",
          postId: args.data.postId,
          authorId: args.data.authorId,
          parentId: args.data.parentId ?? null,
          body: args.data.body,
          removedAt: null,
          editedAt: null,
          createdAt: new Date(),
        };
        state.comments.push(c);
        return c;
      },
      update: async (args: { where: { id: string }; data: { body: string; editedAt: Date } }) => {
        const c = state.comments.find((item) => item.id === args.where.id)!;
        c.body = args.data.body;
        c.editedAt = args.data.editedAt;
        return c;
      },
      updateMany: async (args: { where: { id: string; authorId?: string; removedAt?: null }; data: { removedAt: Date; body: string } }) => {
        const c = state.comments.find(
          (item) =>
            item.id === args.where.id &&
            (!args.where.authorId || item.authorId === args.where.authorId) &&
            item.removedAt === null,
        );
        if (!c) return { count: 0 };
        c.removedAt = args.data.removedAt;
        c.body = args.data.body;
        return { count: 1 };
      },
    },
    conversationMember: {
      findUnique: async (args: { where: { conversationId_userId: { conversationId: string; userId: string } } }) =>
        state.conversationMembers.find(
          (m) =>
            m.conversationId === args.where.conversationId_userId.conversationId &&
            m.userId === args.where.conversationId_userId.userId,
        ) ?? null,
      findMany: async (args: { where: { conversationId: string; userId?: { not?: string } } }) =>
        state.conversationMembers.filter(
          (m) =>
            m.conversationId === args.where.conversationId &&
            (!args.where.userId?.not || m.userId !== args.where.userId.not),
        ),
      update: async (args: { where: { conversationId_userId: { conversationId: string; userId: string } }; data: { lastReadAt: Date } }) => {
        const m = state.conversationMembers.find(
          (item) =>
            item.conversationId === args.where.conversationId_userId.conversationId &&
            item.userId === args.where.conversationId_userId.userId,
        )!;
        m.lastReadAt = args.data.lastReadAt;
        return m;
      },
    },
    conversation: {
      update: async (args: { data: { lastMessageAt: Date } }) => {
        state.lastMessageAt = args.data.lastMessageAt;
        return {};
      },
    },
    socialMessage: {
      findMany: async (args: { where: { conversationId: string; createdAt?: { lt: Date } }; take?: number }) =>
        state.messages
          .filter(
            (m) =>
              m.conversationId === args.where.conversationId &&
              (!args.where.createdAt?.lt || m.createdAt.getTime() < args.where.createdAt.lt.getTime()),
          )
          .slice(0, args.take ?? 20),
      create: async (args: { data: { conversationId: string; senderId: string; body: string; replyToId?: string } }) => {
        if (options?.failMessageCreate) throw new Error("Simulated DB failure before broadcast");
        const m = {
          id: "656565656565656565656543",
          conversationId: args.data.conversationId,
          senderId: args.data.senderId,
          body: args.data.body,
          replyToId: args.data.replyToId ?? null,
          deletedAt: null,
          createdAt: new Date(3000),
        };
        state.messages.unshift(m);
        return m;
      },
    },
    socialNotification: {
      findFirst: async (args: { where: { id: string; userId: string } }) =>
        state.notifications.find((n) => n.id === args.where.id && n.userId === args.where.userId) ?? null,
      upsert: async () => ({}),
      update: async (args: { where: { id: string }; data: { readAt: Date } }) => {
        const n = state.notifications.find((item) => item.id === args.where.id)!;
        n.readAt = args.data.readAt;
        return n;
      },
    },
    socialNotificationPreference: {
      findUnique: async () => ({ messages: true }),
    },
    socialReport: {
      create: async (args: { data: { reporterId: string; targetType: string; targetId: string; reason: string } }) => {
        const key = `${args.data.reporterId}:${args.data.targetType}:${args.data.targetId}`;
        if (state.reports.has(key)) {
          throw { code: "P2002" };
        }
        state.reports.add(key);
        return { id: "rep-1", status: "open" };
      },
    },
  };

  return { prisma: fakePrisma as unknown as PrismaClient, state };
}

test("PrismaCommunityService handles connection requests, duplicate rejection, accept/reject, and unauthorized modification (mocked PrismaClient)", async () => {
  const { prisma, state } = createFakeCommunityPrisma();
  const service = new PrismaCommunityService(prisma);

  const created = await service.requestConnection(USER_A, USER_B);
  assert.equal(created.id, REQ_1);
  assert.equal(created.status, "pending");

  // Duplicate in either direction must reject with 409 RELATION_EXISTS
  await assert.rejects(
    () => service.requestConnection(USER_A, USER_B),
    (err: unknown) => err instanceof PrismaCommunityError && err.status === 409 && err.code === "RELATION_EXISTS",
  );
  await assert.rejects(
    () => service.requestConnection(USER_B, USER_A),
    (err: unknown) => err instanceof PrismaCommunityError && err.status === 409 && err.code === "RELATION_EXISTS",
  );

  // Outsider or requester cannot accept on behalf of recipient
  await assert.rejects(
    () => service.respondConnectionRequest(USER_C, REQ_1, "accept"),
    (err: unknown) => err instanceof PrismaCommunityError && err.status === 404,
  );
  await assert.rejects(
    () => service.respondConnectionRequest(USER_A, REQ_1, "accept"),
    (err: unknown) => err instanceof PrismaCommunityError && err.status === 404,
  );

  const accepted = await service.respondConnectionRequest(USER_B, REQ_1, "accept");
  assert.equal(accepted.status, "accepted");

  // Outsider cannot remove accepted connection
  await assert.rejects(
    () => service.cancelOrRemoveConnection(USER_C, REQ_1),
    (err: unknown) => err instanceof PrismaCommunityError && err.status === 404,
  );

  // Rejection deletes pending request
  state.relations[0]!.status = "pending";
  const rejected = await service.respondConnectionRequest(USER_B, REQ_1, "reject");
  assert.equal(rejected.status, "rejected");
  assert.equal(state.relations.length, 0);
});

test("PrismaCommunityService enforces post/comment ownership and duplicate report uniqueness (mocked PrismaClient)", async () => {
  const { prisma } = createFakeCommunityPrisma();
  const service = new PrismaCommunityService(prisma);

  await assert.rejects(
    () => service.updatePost(USER_B, POST_1, "Hijacked"),
    (err: unknown) => err instanceof PrismaCommunityError && err.status === 404,
  );
  await assert.rejects(
    () => service.deletePost(USER_B, POST_1),
    (err: unknown) => err instanceof PrismaCommunityError && err.status === 404,
  );

  const updatedPost = await service.updatePost(USER_A, POST_1, "Updated body");
  assert.equal(updatedPost.body, "Updated body");

  await assert.rejects(
    () => service.updateComment(USER_B, COMMENT_1, "Hijacked comment"),
    (err: unknown) => err instanceof PrismaCommunityError && err.status === 404,
  );

  const report = await service.createReport(USER_B, { targetType: "post", targetId: POST_1, reason: "Spam" });
  assert.equal(report.status, "open");
  await assert.rejects(
    () => service.createReport(USER_B, { targetType: "post", targetId: POST_1, reason: "Spam again" }),
    (err: unknown) => err instanceof PrismaCommunityError && err.status === 409 && err.code === "REPORT_EXISTS",
  );
});

test("PrismaCommunityService enforces conversation membership, message ordering/pagination, and notification ownership (mocked PrismaClient)", async () => {
  const { prisma } = createFakeCommunityPrisma();
  const service = new PrismaCommunityService(prisma);

  // Non-member cannot read or send messages
  await assert.rejects(
    () => service.listMessages(USER_C, CONV_1),
    (err: unknown) => err instanceof PrismaCommunityError && err.status === 404,
  );
  await assert.rejects(
    () => service.sendMessage(USER_C, CONV_1, { body: "Intruder" }),
    (err: unknown) => err instanceof PrismaCommunityError && err.status === 404,
  );

  // Chronological ascending order after reversing DB desc query, with deleted masking
  const page1 = await service.listMessages(USER_A, CONV_1, { limit: 10 });
  assert.equal(page1.items.length, 2);
  assert.equal(page1.items[0]!.id, MSG_1);
  assert.equal(page1.items[0]!.body, "[deleted]");
  assert.equal(page1.items[1]!.id, MSG_2);

  // Before-cursor pagination returns only earlier messages
  const pageEarlier = await service.listMessages(USER_A, CONV_1, { before: new Date(1500).toISOString(), limit: 10 });
  assert.equal(pageEarlier.items.length, 1);
  assert.equal(pageEarlier.items[0]!.id, MSG_1);

  // Notification ownership: USER_A cannot mark USER_B's notification as read
  await assert.rejects(
    () => service.markNotificationRead(USER_A, NOTIF_1),
    (err: unknown) => err instanceof PrismaCommunityError && err.status === 404,
  );
  const readNotif = await service.markNotificationRead(USER_B, NOTIF_1);
  assert.ok(readNotif.readAt instanceof Date);
});

test("PrismaCommunityService realtime helpers validate origin/session and never broadcast unpersisted messages (mocked PrismaClient)", async () => {
  const { prisma, state } = createFakeCommunityPrisma();
  const service = new PrismaCommunityService(prisma);

  assert.equal(service.validateRealtimeOrigin("https://app.learnsphere.test", "https://app.learnsphere.test"), true);
  assert.equal(service.validateRealtimeOrigin("https://evil.example", "https://app.learnsphere.test"), false);
  assert.equal(await service.verifyRealtimeSession(SESS_1, USER_A), true);
  state.activeSessionValid = false;
  assert.equal(await service.verifyRealtimeSession(SESS_1, USER_A), false);

  const emitted: unknown[] = [];
  const evt = await service.sendRealtimeMessage(
    USER_A,
    { conversationId: CONV_1, body: "Persisted message" },
    (e) => emitted.push(e),
  );
  assert.equal(emitted.length, 1);
  assert.equal(evt.body, "Persisted message");
  assert.ok(state.lastMessageAt instanceof Date);

  // If DB persistence fails, broadcast callback MUST NOT fire
  const { prisma: failingPrisma } = createFakeCommunityPrisma({ failMessageCreate: true });
  const failingService = new PrismaCommunityService(failingPrisma);
  const failedEmits: unknown[] = [];
  await assert.rejects(
    () =>
      failingService.sendRealtimeMessage(
        USER_A,
        { conversationId: CONV_1, body: "Must not broadcast" },
        (e) => failedEmits.push(e),
      ),
    /Simulated DB failure before broadcast/,
  );
  assert.equal(failedEmits.length, 0);
});

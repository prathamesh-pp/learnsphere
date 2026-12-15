import { Prisma, type PrismaClient } from "@prisma/client";
import { messageSchema } from "../validators/community.validators.js";

export class PrismaCommunityError extends Error {
  constructor(readonly status: 400 | 403 | 404 | 409, readonly code: string) {
    super(code);
    this.name = "PrismaCommunityError";
  }
}

const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;

function assertValidId(value: string, status: 400 | 404 = 404): string {
  if (!OBJECT_ID_PATTERN.test(value)) {
    throw new PrismaCommunityError(status, status === 400 ? "VALIDATION_ERROR" : "NOT_FOUND");
  }
  return value;
}

function clampLimit(limit?: number): number {
  return Math.min(50, Math.max(1, Number(limit) || 20));
}

function isUniqueConstraintError(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === "object" &&
      "code" in error &&
      (error as { code?: unknown }).code === "P2002",
  );
}

export interface RealtimeMessageEvent {
  id: string;
  conversationId: string;
  senderId: string;
  body: string;
  replyToId: string | null;
  createdAt: Date;
}

export interface RealtimeReadEvent {
  conversationId: string;
  userId: string;
  readAt: string;
}

export class PrismaCommunityService {
  constructor(private readonly prisma: PrismaClient) {}

  private async isBlockedPair(db: Prisma.TransactionClient | PrismaClient, userA: string, userB: string): Promise<boolean> {
    const row = await db.socialRelation.findFirst({
      where: {
        kind: "block",
        OR: [
          { fromUserId: userA, toUserId: userB },
          { fromUserId: userB, toUserId: userA },
        ],
      },
      select: { id: true },
    });
    return Boolean(row);
  }

  private async isConnected(db: Prisma.TransactionClient | PrismaClient, userA: string, userB: string): Promise<boolean> {
    const row = await db.socialRelation.findFirst({
      where: {
        kind: "connection",
        status: "accepted",
        OR: [
          { fromUserId: userA, toUserId: userB },
          { fromUserId: userB, toUserId: userA },
        ],
      },
      select: { id: true },
    });
    return Boolean(row);
  }

  private async getBlockedUserIds(db: Prisma.TransactionClient | PrismaClient, selfId: string): Promise<string[]> {
    const rows = await db.socialRelation.findMany({
      where: {
        kind: "block",
        OR: [{ fromUserId: selfId }, { toUserId: selfId }],
      },
      select: { fromUserId: true, toUserId: true },
    });
    return rows.map((r) => (r.fromUserId === selfId ? r.toUserId : r.fromUserId));
  }

  private async activeUserNames(db: Prisma.TransactionClient | PrismaClient, userIds: string[]): Promise<Map<string, string>> {
    const unique = [...new Set(userIds)];
    if (unique.length === 0) return new Map();
    const users = await db.user.findMany({
      where: { id: { in: unique }, status: "active" },
      select: { id: true, displayName: true },
    });
    return new Map(users.map((u) => [u.id, u.displayName]));
  }

  // --- Profiles & People ---

  async getProfile(actorId: string, targetUserId?: string) {
    assertValidId(actorId);
    const target = targetUserId === undefined ? actorId : assertValidId(targetUserId);

    const user = await this.prisma.user.findFirst({
      where: { id: target, status: "active" },
      select: { id: true, displayName: true },
    });
    if (!user) throw new PrismaCommunityError(404, "NOT_FOUND");
    if (target !== actorId && (await this.isBlockedPair(this.prisma, actorId, target))) {
      throw new PrismaCommunityError(404, "NOT_FOUND");
    }

    const profile = await this.prisma.socialProfile.findUnique({ where: { userId: target } });
    if (!profile) throw new PrismaCommunityError(404, "NOT_FOUND");

    const connected = target === actorId ? true : await this.isConnected(this.prisma, actorId, target);
    if (target !== actorId && profile.visibility !== "public" && !connected) {
      throw new PrismaCommunityError(404, "NOT_FOUND");
    }

    const locationVisible =
      target === actorId ||
      profile.locationVisibility === "public" ||
      (profile.locationVisibility === "connections" && connected);

    return {
      user: { id: user.id, displayName: user.displayName },
      profile: {
        headline: profile.headline,
        bio: profile.bio,
        visibility: profile.visibility,
        ...(locationVisible && profile.location ? { location: profile.location } : {}),
        skills: profile.skills,
        education: profile.education,
        experience: profile.experience,
        links: profile.links,
      },
    };
  }

  async saveProfile(actorId: string, input: Record<string, unknown>) {
    assertValidId(actorId);
    const allowed = [
      "headline",
      "bio",
      "location",
      "locationVisibility",
      "visibility",
      "skills",
      "education",
      "experience",
      "links",
    ];
    if (Object.keys(input).some((key) => !allowed.includes(key))) {
      throw new PrismaCommunityError(400, "VALIDATION_ERROR");
    }
    if (
      Array.isArray(input.links) &&
      input.links.some((item: unknown) => {
        try {
          const url = new URL(String((item as { url?: unknown })?.url ?? ""));
          return url.protocol !== "https:";
        } catch {
          return true;
        }
      })
    ) {
      throw new PrismaCommunityError(400, "VALIDATION_ERROR");
    }

    const data: Record<string, unknown> = {};
    for (const key of allowed) {
      if (key in input) data[key] = input[key];
    }

    return this.prisma.socialProfile.upsert({
      where: { userId: actorId },
      create: { userId: actorId, ...data },
      update: data,
    });
  }

  async searchPeople(actorId: string, query?: string, limit?: number) {
    assertValidId(actorId);
    const q = String(query ?? "").trim().slice(0, 80);
    const blocked = await this.getBlockedUserIds(this.prisma, actorId);

    const users = await this.prisma.user.findMany({
      where: {
        status: "active",
        id: { notIn: [actorId, ...blocked] },
        ...(q ? { displayName: { contains: q, mode: "insensitive" } } : {}),
      },
      select: { id: true, displayName: true },
      orderBy: [{ displayName: "asc" }, { id: "asc" }],
      take: clampLimit(limit),
    });

    return users.map((u) => ({ id: u.id, displayName: u.displayName }));
  }

  // --- Follows, Blocks & Connections ---

  async followUser(actorId: string, toUserId: string) {
    assertValidId(actorId);
    assertValidId(toUserId);
    if (actorId === toUserId) throw new PrismaCommunityError(404, "NOT_FOUND");
    if (await this.isBlockedPair(this.prisma, actorId, toUserId)) throw new PrismaCommunityError(404, "NOT_FOUND");

    const target = await this.prisma.user.findFirst({ where: { id: toUserId, status: "active" }, select: { id: true } });
    if (!target) throw new PrismaCommunityError(404, "NOT_FOUND");

    await this.prisma.socialRelation.upsert({
      where: { fromUserId_toUserId_kind: { fromUserId: actorId, toUserId, kind: "follow" } },
      create: { fromUserId: actorId, toUserId, kind: "follow", status: "accepted" },
      update: {},
    });
    return { following: true };
  }

  async unfollowUser(actorId: string, toUserId: string) {
    assertValidId(actorId);
    assertValidId(toUserId);
    await this.prisma.socialRelation.deleteMany({
      where: { fromUserId: actorId, toUserId, kind: "follow" },
    });
  }

  async requestConnection(actorId: string, toUserId: string) {
    assertValidId(actorId);
    assertValidId(toUserId);
    if (actorId === toUserId) throw new PrismaCommunityError(404, "NOT_FOUND");

    try {
      return await this.prisma.$transaction(
        async (tx) => {
          if (await this.isBlockedPair(tx, actorId, toUserId)) throw new PrismaCommunityError(404, "NOT_FOUND");
          const target = await tx.user.findFirst({ where: { id: toUserId, status: "active" }, select: { id: true } });
          if (!target) throw new PrismaCommunityError(404, "NOT_FOUND");

          const existing = await tx.socialRelation.findFirst({
            where: {
              kind: "connection",
              OR: [
                { fromUserId: actorId, toUserId },
                { fromUserId: toUserId, toUserId: actorId },
              ],
            },
            select: { id: true },
          });
          if (existing) throw new PrismaCommunityError(409, "RELATION_EXISTS");

          const created = await tx.socialRelation.create({
            data: { fromUserId: actorId, toUserId, kind: "connection", status: "pending" },
          });

          const dedupeKey = `connection:${created.id}`;
          await tx.socialNotification.upsert({
            where: { userId_dedupeKey: { userId: toUserId, dedupeKey } },
            create: {
              userId: toUserId,
              actorId,
              kind: "connection_request",
              resourceId: created.id,
              dedupeKey,
            },
            update: {},
          });

          return { id: created.id, status: created.status };
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
    } catch (error) {
      if (isUniqueConstraintError(error)) throw new PrismaCommunityError(409, "RELATION_EXISTS");
      throw error;
    }
  }

  async respondConnectionRequest(actorId: string, requestId: string, action: "accept" | "reject") {
    assertValidId(actorId);
    assertValidId(requestId);

    return this.prisma.$transaction(
      async (tx) => {
        const relation = await tx.socialRelation.findFirst({
          where: { id: requestId, toUserId: actorId, kind: "connection", status: "pending" },
        });
        if (!relation || (await this.isBlockedPair(tx, actorId, relation.fromUserId))) {
          throw new PrismaCommunityError(404, "NOT_FOUND");
        }

        if (action === "accept") {
          await tx.socialRelation.update({
            where: { id: relation.id },
            data: { status: "accepted" },
          });
          const dedupeKey = `connected:${relation.id}`;
          await tx.socialNotification.upsert({
            where: { userId_dedupeKey: { userId: relation.fromUserId, dedupeKey } },
            create: {
              userId: relation.fromUserId,
              actorId,
              kind: "connection_accepted",
              dedupeKey,
            },
            update: {},
          });
          return { status: "accepted" as const };
        }

        await tx.socialRelation.delete({ where: { id: relation.id } });
        return { status: "rejected" as const };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async listConnectionRequests(actorId: string, limit?: number) {
    assertValidId(actorId);
    const requests = await this.prisma.socialRelation.findMany({
      where: { toUserId: actorId, kind: "connection", status: "pending" },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: clampLimit(limit),
    });
    const names = await this.activeUserNames(this.prisma, requests.map((r) => r.fromUserId));
    return requests.map((r) => ({
      id: r.id,
      createdAt: r.createdAt,
      user: { id: r.fromUserId, displayName: names.get(r.fromUserId) ?? "Member" },
    }));
  }

  async listConnections(actorId: string, limit?: number) {
    assertValidId(actorId);
    const relations = await this.prisma.socialRelation.findMany({
      where: {
        kind: "connection",
        OR: [{ fromUserId: actorId }, { toUserId: actorId }],
      },
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      take: clampLimit(limit) * 3,
    });
    const peerIds = relations.map((r) => (r.fromUserId === actorId ? r.toUserId : r.fromUserId));
    const names = await this.activeUserNames(this.prisma, peerIds);

    const present = (r: (typeof relations)[number], peerId: string) => ({
      id: r.id,
      createdAt: r.createdAt,
      user: { id: peerId, displayName: names.get(peerId) ?? "Member" },
    });

    return {
      outgoing: relations
        .filter((r) => r.status === "pending" && r.fromUserId === actorId)
        .map((r) => present(r, r.toUserId)),
      connections: relations
        .filter((r) => r.status === "accepted")
        .map((r) => present(r, r.fromUserId === actorId ? r.toUserId : r.fromUserId)),
    };
  }

  async cancelOrRemoveConnection(actorId: string, requestId: string) {
    assertValidId(actorId);
    assertValidId(requestId);

    const relation = await this.prisma.socialRelation.findFirst({
      where: {
        id: requestId,
        kind: "connection",
        OR: [
          { fromUserId: actorId, status: "pending" },
          { fromUserId: actorId, status: "accepted" },
          { toUserId: actorId, status: "accepted" },
        ],
      },
      select: { id: true },
    });
    if (!relation) throw new PrismaCommunityError(404, "NOT_FOUND");
    await this.prisma.socialRelation.delete({ where: { id: relation.id } });
  }

  async blockUser(actorId: string, toUserId: string) {
    assertValidId(actorId);
    assertValidId(toUserId, 400);
    if (actorId === toUserId) throw new PrismaCommunityError(400, "VALIDATION_ERROR");

    await this.prisma.$transaction(async (tx) => {
      await tx.socialRelation.upsert({
        where: { fromUserId_toUserId_kind: { fromUserId: actorId, toUserId, kind: "block" } },
        create: { fromUserId: actorId, toUserId, kind: "block", status: "accepted" },
        update: {},
      });
      await tx.socialRelation.deleteMany({
        where: {
          kind: { in: ["follow", "connection"] },
          OR: [
            { fromUserId: actorId, toUserId },
            { fromUserId: toUserId, toUserId: actorId },
          ],
        },
      });
    });

    return { blocked: true };
  }

  async unblockUser(actorId: string, toUserId: string) {
    assertValidId(actorId);
    assertValidId(toUserId);
    await this.prisma.socialRelation.deleteMany({
      where: { fromUserId: actorId, toUserId, kind: "block" },
    });
  }

  // --- Posts & Comments ---

  async createPost(
    actorId: string,
    input: {
      body: string;
      visibility?: "public" | "connections" | "organization";
      attachmentReferences?: string[];
      organizationId?: string;
      communityId?: string;
    },
  ) {
    assertValidId(actorId);
    if (input.organizationId) {
      assertValidId(input.organizationId);
      const member = await this.prisma.organizationMembership.findFirst({
        where: { tenantId: input.organizationId, userId: actorId, status: "active", organization: { status: "active" } },
        select: { id: true },
      });
      if (!member) throw new PrismaCommunityError(403, "FORBIDDEN");
    }
    if (input.communityId) {
      assertValidId(input.communityId);
      const member = await this.prisma.communityMembership.findFirst({
        where: { communityId: input.communityId, userId: actorId, status: "active" },
        select: { id: true },
      });
      if (!member) throw new PrismaCommunityError(403, "FORBIDDEN");
    }

    return this.prisma.socialPost.create({
      data: {
        authorId: actorId,
        body: input.body,
        visibility: input.visibility ?? "public",
        attachmentReferences: input.attachmentReferences ?? [],
        ...(input.organizationId ? { organizationId: input.organizationId } : {}),
        ...(input.communityId ? { communityId: input.communityId } : {}),
      },
    });
  }

  async getFeed(actorId: string, options?: { cursor?: string; limit?: number }) {
    assertValidId(actorId);
    const limit = clampLimit(options?.limit);

    const [follows, connections, blocks] = await Promise.all([
      this.prisma.socialRelation.findMany({
        where: { fromUserId: actorId, kind: "follow", status: "accepted" },
        select: { toUserId: true },
      }),
      this.prisma.socialRelation.findMany({
        where: { kind: "connection", status: "accepted", OR: [{ fromUserId: actorId }, { toUserId: actorId }] },
        select: { fromUserId: true, toUserId: true },
      }),
      this.prisma.socialRelation.findMany({
        where: { kind: "block", OR: [{ fromUserId: actorId }, { toUserId: actorId }] },
        select: { fromUserId: true, toUserId: true },
      }),
    ]);

    const followingIds = follows.map((r) => r.toUserId);
    const connectionIds = connections.map((r) => (r.fromUserId === actorId ? r.toUserId : r.fromUserId));
    const excluded = new Set(blocks.map((r) => (r.fromUserId === actorId ? r.toUserId : r.fromUserId)));
    const allowedAuthors = [...new Set([actorId, ...followingIds, ...connectionIds])].filter((id) => !excluded.has(id));

    let cursorFilter: Prisma.SocialPostWhereInput | undefined;
    if (options?.cursor) {
      try {
        const decoded = JSON.parse(Buffer.from(options.cursor, "base64url").toString("utf8")) as {
          createdAt?: unknown;
          id?: unknown;
        };
        const timestamp = new Date(String(decoded.createdAt));
        const cursorId = String(decoded.id ?? "");
        if (!Number.isFinite(timestamp.getTime()) || !OBJECT_ID_PATTERN.test(cursorId)) {
          throw new PrismaCommunityError(400, "VALIDATION_ERROR");
        }
        cursorFilter = {
          OR: [{ createdAt: { lt: timestamp } }, { createdAt: timestamp, id: { lt: cursorId } }],
        };
      } catch (err) {
        if (err instanceof PrismaCommunityError) throw err;
        throw new PrismaCommunityError(400, "VALIDATION_ERROR");
      }
    }

    const found = await this.prisma.socialPost.findMany({
      where: {
        removedAt: null,
        authorId: { in: allowedAuthors },
        AND: [
          {
            OR: [
              { visibility: "public" },
              { visibility: "connections", authorId: { in: connectionIds } },
              { authorId: actorId },
            ],
          },
          ...(cursorFilter ? [cursorFilter] : []),
        ],
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit + 1,
    });

    const hasMore = found.length > limit;
    const items = found.slice(0, limit);
    const names = await this.activeUserNames(this.prisma, items.map((i) => i.authorId));
    const lastItem = items.at(-1);
    const nextCursor =
      hasMore && lastItem
        ? Buffer.from(JSON.stringify({ createdAt: lastItem.createdAt, id: lastItem.id })).toString("base64url")
        : null;

    return {
      items: items.map((item) => ({
        ...item,
        author: { id: item.authorId, displayName: names.get(item.authorId) ?? "Member" },
      })),
      hasMore,
      nextCursor,
    };
  }

  async updatePost(actorId: string, postId: string, body: string) {
    assertValidId(actorId);
    assertValidId(postId);

    const post = await this.prisma.socialPost.findFirst({
      where: { id: postId, authorId: actorId, removedAt: null },
    });
    if (!post) throw new PrismaCommunityError(404, "NOT_FOUND");

    return this.prisma.socialPost.update({
      where: { id: post.id },
      data: { body, editedAt: new Date() },
    });
  }

  async deletePost(actorId: string, postId: string) {
    assertValidId(actorId);
    assertValidId(postId);

    const result = await this.prisma.socialPost.updateMany({
      where: { id: postId, authorId: actorId, removedAt: null },
      data: { removedAt: new Date(), body: "[removed]" },
    });
    if (result.count !== 1) throw new PrismaCommunityError(404, "NOT_FOUND");
  }

  private async assertPostReadable(actorId: string, postId: string) {
    const post = await this.prisma.socialPost.findFirst({
      where: { id: postId, removedAt: null },
    });
    if (!post) throw new PrismaCommunityError(404, "NOT_FOUND");
    if (await this.isBlockedPair(this.prisma, actorId, post.authorId)) {
      throw new PrismaCommunityError(404, "NOT_FOUND");
    }
    if (post.authorId !== actorId && post.visibility !== "public") {
      if (post.visibility !== "connections" || !(await this.isConnected(this.prisma, actorId, post.authorId))) {
        throw new PrismaCommunityError(404, "NOT_FOUND");
      }
    }
    return post;
  }

  async createComment(actorId: string, postId: string, input: { body: string; parentId?: string }) {
    assertValidId(actorId);
    assertValidId(postId);
    const post = await this.assertPostReadable(actorId, postId);

    if (input.parentId) {
      assertValidId(input.parentId, 400);
      const parent = await this.prisma.socialComment.findFirst({
        where: { id: input.parentId, postId: post.id, removedAt: null, parentId: null },
        select: { id: true },
      });
      if (!parent) throw new PrismaCommunityError(400, "VALIDATION_ERROR");
    }

    return this.prisma.socialComment.create({
      data: {
        postId: post.id,
        authorId: actorId,
        body: input.body,
        ...(input.parentId ? { parentId: input.parentId } : {}),
      },
    });
  }

  async listComments(actorId: string, postId: string, limit?: number) {
    assertValidId(actorId);
    assertValidId(postId);
    await this.assertPostReadable(actorId, postId);

    const effectiveLimit = clampLimit(limit);
    const items = await this.prisma.socialComment.findMany({
      where: { postId, removedAt: null },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: effectiveLimit,
    });
    const names = await this.activeUserNames(this.prisma, items.map((i) => i.authorId));
    return {
      items: items.map((item) => ({
        ...item,
        author: { id: item.authorId, displayName: names.get(item.authorId) ?? "Member" },
      })),
      hasMore: items.length === effectiveLimit,
    };
  }

  async updateComment(actorId: string, commentId: string, body: string) {
    assertValidId(actorId);
    assertValidId(commentId);

    const existing = await this.prisma.socialComment.findFirst({
      where: { id: commentId, authorId: actorId, removedAt: null },
      select: { id: true },
    });
    if (!existing) throw new PrismaCommunityError(404, "NOT_FOUND");

    return this.prisma.socialComment.update({
      where: { id: existing.id },
      data: { body, editedAt: new Date() },
    });
  }

  async deleteComment(actorId: string, commentId: string) {
    assertValidId(actorId);
    assertValidId(commentId);

    const result = await this.prisma.socialComment.updateMany({
      where: { id: commentId, authorId: actorId, removedAt: null },
      data: { removedAt: new Date(), body: "[removed]" },
    });
    if (result.count !== 1) throw new PrismaCommunityError(404, "NOT_FOUND");
  }

  // --- Communities ---

  async createCommunity(
    actorId: string,
    input: { name: string; description?: string; privacy?: "public" | "private"; rules?: string; organizationId?: string },
  ) {
    assertValidId(actorId);
    return this.prisma.$transaction(async (tx) => {
      if (input.organizationId) {
        assertValidId(input.organizationId);
        const orgMember = await tx.organizationMembership.findFirst({
          where: { tenantId: input.organizationId, userId: actorId, status: "active", organization: { status: "active" } },
          select: { id: true },
        });
        if (!orgMember) throw new PrismaCommunityError(403, "FORBIDDEN");
      }

      const community = await tx.community.create({
        data: {
          ownerId: actorId,
          name: input.name,
          description: input.description ?? "",
          privacy: input.privacy ?? "public",
          rules: input.rules ?? "",
          ...(input.organizationId ? { organizationId: input.organizationId } : {}),
        },
      });
      await tx.communityMembership.create({
        data: { communityId: community.id, userId: actorId, role: "OWNER", status: "active" },
      });
      return community;
    });
  }

  async listCommunities(actorId: string, limit?: number) {
    assertValidId(actorId);
    const memberships = await this.prisma.communityMembership.findMany({
      where: { userId: actorId, status: { in: ["active", "pending"] } },
      select: { communityId: true, role: true, status: true },
    });
    const byId = new Map(memberships.map((m) => [m.communityId, { role: m.role, status: m.status }]));

    const items = await this.prisma.community.findMany({
      where: {
        OR: [{ privacy: "public" }, { id: { in: memberships.map((m) => m.communityId) } }],
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: clampLimit(limit),
    });

    return items.map((item) => ({
      id: item.id,
      name: item.name,
      description: item.description,
      privacy: item.privacy,
      membership: byId.get(item.id) ?? null,
    }));
  }

  async joinCommunity(actorId: string, communityId: string) {
    assertValidId(actorId);
    assertValidId(communityId);

    return this.prisma.$transaction(async (tx) => {
      const community = await tx.community.findUnique({ where: { id: communityId } });
      if (!community) throw new PrismaCommunityError(404, "NOT_FOUND");
      const targetStatus = community.privacy === "public" ? "active" : "pending";

      const existing = await tx.communityMembership.findUnique({
        where: { communityId_userId: { communityId: community.id, userId: actorId } },
      });

      if (!existing) {
        const created = await tx.communityMembership.create({
          data: { communityId: community.id, userId: actorId, role: "MEMBER", status: targetStatus },
        });
        return { status: created.status };
      }

      if (existing.status === "removed") {
        const updated = await tx.communityMembership.update({
          where: { id: existing.id },
          data: { role: "MEMBER", status: targetStatus },
        });
        return { status: updated.status };
      }

      return { status: existing.status };
    });
  }

  async listCommunityMembers(actorId: string, communityId: string, limit?: number) {
    assertValidId(actorId);
    assertValidId(communityId);

    const [community, actorMember] = await Promise.all([
      this.prisma.community.findUnique({ where: { id: communityId }, select: { id: true } }),
      this.prisma.communityMembership.findFirst({
        where: { communityId, userId: actorId, status: "active" },
        select: { id: true },
      }),
    ]);
    if (!community || !actorMember) throw new PrismaCommunityError(404, "NOT_FOUND");

    const members = await this.prisma.communityMembership.findMany({
      where: { communityId, status: "active" },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: clampLimit(limit),
    });
    const names = await this.activeUserNames(this.prisma, members.map((m) => m.userId));
    return members
      .filter((m) => names.has(m.userId))
      .map((m) => ({
        id: m.userId,
        displayName: names.get(m.userId)!,
        role: m.role,
        joinedAt: m.createdAt,
      }));
  }

  async listMembershipRequests(actorId: string, communityId: string, limit?: number) {
    assertValidId(actorId);
    assertValidId(communityId);

    const authorized = await this.prisma.communityMembership.findFirst({
      where: { communityId, userId: actorId, status: "active", role: { in: ["OWNER", "MODERATOR"] } },
      select: { id: true },
    });
    if (!authorized) throw new PrismaCommunityError(404, "NOT_FOUND");

    const requests = await this.prisma.communityMembership.findMany({
      where: { communityId, status: "pending" },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: clampLimit(limit),
    });
    const names = await this.activeUserNames(this.prisma, requests.map((r) => r.userId));
    return requests
      .filter((r) => names.has(r.userId))
      .map((r) => ({
        id: r.userId,
        displayName: names.get(r.userId)!,
        requestedAt: r.createdAt,
      }));
  }

  async respondMembershipRequest(actorId: string, communityId: string, targetUserId: string, action: "approve" | "reject") {
    assertValidId(actorId);
    assertValidId(communityId);
    assertValidId(targetUserId);

    const authorized = await this.prisma.communityMembership.findFirst({
      where: { communityId, userId: actorId, status: "active", role: { in: ["OWNER", "MODERATOR"] } },
      select: { id: true },
    });
    if (!authorized) throw new PrismaCommunityError(404, "NOT_FOUND");

    const updated = await this.prisma.communityMembership.updateMany({
      where: { communityId, userId: targetUserId, status: "pending" },
      data: { status: action === "approve" ? "active" : "removed" },
    });
    if (updated.count !== 1) throw new PrismaCommunityError(404, "NOT_FOUND");
    return { status: action === "approve" ? "active" : "removed" };
  }

  async removeCommunityMember(actorId: string, communityId: string, targetUserId: string) {
    assertValidId(actorId);
    assertValidId(communityId);
    assertValidId(targetUserId);

    return this.prisma.$transaction(
      async (tx) => {
        const community = await tx.community.findUnique({ where: { id: communityId } });
        if (!community) throw new PrismaCommunityError(404, "NOT_FOUND");

        await tx.community.update({
          where: { id: communityId },
          data: { membershipVersion: { increment: 1 } },
        });

        const [actorMember, target] = await Promise.all([
          tx.communityMembership.findFirst({
            where: { communityId, userId: actorId, status: "active", role: { in: ["OWNER", "MODERATOR"] } },
          }),
          tx.communityMembership.findFirst({
            where: { communityId, userId: targetUserId, status: "active" },
          }),
        ]);

        if (
          !actorMember ||
          !target ||
          (target.role === "MODERATOR" && actorMember.role !== "OWNER") ||
          (target.role === "OWNER" && actorMember.role !== "OWNER")
        ) {
          throw new PrismaCommunityError(404, "NOT_FOUND");
        }

        if (target.role === "OWNER") {
          const ownerCount = await tx.communityMembership.count({
            where: { communityId, status: "active", role: "OWNER" },
          });
          if (ownerCount <= 1) throw new PrismaCommunityError(409, "LAST_OWNER");
        }

        const removed = await tx.communityMembership.updateMany({
          where: { id: target.id, status: "active" },
          data: { status: "removed" },
        });
        if (removed.count !== 1) throw new PrismaCommunityError(404, "NOT_FOUND");
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  // --- Conversations & Messaging ---

  async createConversation(actorId: string, input: { memberIds: string[]; title?: string }) {
    assertValidId(actorId);
    const members = [...new Set([actorId, ...input.memberIds])];
    if (members.length < 2 || members.length > 20 || members.some((m) => !OBJECT_ID_PATTERN.test(m))) {
      throw new PrismaCommunityError(400, "VALIDATION_ERROR");
    }

    return this.prisma.$transaction(async (tx) => {
      const activeCount = await tx.user.count({
        where: { id: { in: members }, status: "active" },
      });
      if (activeCount !== members.length) throw new PrismaCommunityError(400, "VALIDATION_ERROR");

      for (const memberId of members) {
        if (memberId !== actorId && (await this.isBlockedPair(tx, actorId, memberId))) {
          throw new PrismaCommunityError(403, "BLOCKED");
        }
      }

      const conversation = await tx.conversation.create({
        data: {
          creatorId: actorId,
          title: input.title ?? null,
          group: members.length > 2,
        },
      });
      await tx.conversationMember.createMany({
        data: members.map((userId) => ({
          conversationId: conversation.id,
          userId,
          role: userId === actorId ? "OWNER" : "MEMBER",
        })),
      });

      return { id: conversation.id, title: conversation.title, group: conversation.group };
    });
  }

  async listConversations(actorId: string, limit?: number) {
    assertValidId(actorId);
    const memberships = await this.prisma.conversationMember.findMany({
      where: { userId: actorId, archived: false },
      orderBy: { updatedAt: "desc" },
      take: clampLimit(limit),
    });
    const ids = memberships.map((m) => m.conversationId);
    if (ids.length === 0) return [];

    const [conversations, allMembers] = await Promise.all([
      this.prisma.conversation.findMany({
        where: { id: { in: ids } },
        orderBy: [{ lastMessageAt: "desc" }, { id: "desc" }],
      }),
      this.prisma.conversationMember.findMany({
        where: { conversationId: { in: ids } },
        select: { conversationId: true, userId: true },
      }),
    ]);

    const names = await this.activeUserNames(this.prisma, allMembers.map((m) => m.userId));
    const result = await Promise.all(
      conversations.map(async (conv) => {
        const members = allMembers.filter((m) => m.conversationId === conv.id);
        for (const member of members) {
          if (member.userId !== actorId && (await this.isBlockedPair(this.prisma, actorId, member.userId))) {
            return null;
          }
        }
        const lastReadAt = memberships.find((m) => m.conversationId === conv.id)?.lastReadAt ?? new Date(0);
        const unreadCount = await this.prisma.socialMessage.count({
          where: {
            conversationId: conv.id,
            createdAt: { gt: lastReadAt },
            senderId: { not: actorId },
            deletedAt: null,
          },
        });
        return {
          id: conv.id,
          title: conv.title ?? null,
          group: conv.group,
          participants: members.map((m) => ({
            id: m.userId,
            displayName: names.get(m.userId) ?? "Member",
          })),
          unreadCount,
        };
      }),
    );

    return result.filter((item): item is NonNullable<typeof item> => item !== null);
  }

  async authorizeConversationAccess(actorId: string, conversationId: string) {
    assertValidId(actorId);
    assertValidId(conversationId);

    const member = await this.prisma.conversationMember.findUnique({
      where: { conversationId_userId: { conversationId, userId: actorId } },
    });
    if (!member) throw new PrismaCommunityError(404, "NOT_FOUND");

    const others = await this.prisma.conversationMember.findMany({
      where: { conversationId, userId: { not: actorId } },
      select: { userId: true },
    });
    for (const other of others) {
      if (await this.isBlockedPair(this.prisma, actorId, other.userId)) {
        throw new PrismaCommunityError(403, "BLOCKED");
      }
    }
    return { member, others };
  }

  async listMessages(actorId: string, conversationId: string, options?: { before?: string; limit?: number }) {
    assertValidId(actorId);
    assertValidId(conversationId);

    try {
      await this.authorizeConversationAccess(actorId, conversationId);
    } catch (err) {
      if (err instanceof PrismaCommunityError && err.code === "BLOCKED") {
        throw new PrismaCommunityError(404, "NOT_FOUND");
      }
      throw err;
    }

    const before = options?.before ? new Date(options.before) : new Date();
    if (!Number.isFinite(before.getTime())) throw new PrismaCommunityError(400, "VALIDATION_ERROR");

    const limit = clampLimit(options?.limit);
    const items = await this.prisma.socialMessage.findMany({
      where: { conversationId, createdAt: { lt: before } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit,
    });

    return {
      items: items.reverse().map((m) =>
        m.deletedAt
          ? { id: m.id, senderId: m.senderId, body: "[deleted]", createdAt: m.createdAt }
          : m,
      ),
      hasMore: items.length === limit,
    };
  }

  async sendMessage(actorId: string, conversationId: string, input: { body: string; replyToId?: string }) {
    assertValidId(actorId);
    assertValidId(conversationId);

    return this.prisma.$transaction(
      async (tx) => {
        const member = await tx.conversationMember.findUnique({
          where: { conversationId_userId: { conversationId, userId: actorId } },
        });
        if (!member) throw new PrismaCommunityError(404, "NOT_FOUND");

        const activeSender = await tx.user.findFirst({
          where: { id: actorId, status: "active" },
          select: { id: true },
        });
        if (!activeSender) throw new PrismaCommunityError(404, "NOT_FOUND");

        if (input.replyToId) {
          assertValidId(input.replyToId);
          const replyTarget = await tx.socialMessage.findFirst({
            where: { id: input.replyToId, conversationId, deletedAt: null },
            select: { id: true },
          });
          if (!replyTarget) throw new PrismaCommunityError(404, "NOT_FOUND");
        }

        const others = await tx.conversationMember.findMany({
          where: { conversationId, userId: { not: actorId } },
          select: { userId: true },
        });
        for (const other of others) {
          if (await this.isBlockedPair(tx, actorId, other.userId)) {
            throw new PrismaCommunityError(403, "BLOCKED");
          }
        }

        const message = await tx.socialMessage.create({
          data: {
            conversationId,
            senderId: actorId,
            body: input.body,
            ...(input.replyToId ? { replyToId: input.replyToId } : {}),
          },
        });

        await tx.conversation.update({
          where: { id: conversationId },
          data: { lastMessageAt: message.createdAt },
        });

        await Promise.all(
          others.map(async (other) => {
            const pref = await tx.socialNotificationPreference.findUnique({
              where: { userId: other.userId },
              select: { messages: true },
            });
            if (pref?.messages === false) return;
            const dedupeKey = `message:${message.id}:${other.userId}`;
            await tx.socialNotification.upsert({
              where: { userId_dedupeKey: { userId: other.userId, dedupeKey } },
              create: {
                userId: other.userId,
                actorId,
                kind: "message",
                resourceId: message.id,
                dedupeKey,
              },
              update: {},
            });
          }),
        );

        return message;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async markConversationRead(actorId: string, conversationId: string) {
    assertValidId(actorId);
    assertValidId(conversationId);

    try {
      await this.authorizeConversationAccess(actorId, conversationId);
    } catch (err) {
      if (err instanceof PrismaCommunityError && err.code === "BLOCKED") {
        throw new PrismaCommunityError(404, "NOT_FOUND");
      }
      throw err;
    }

    const readAt = new Date();
    const updated = await this.prisma.conversationMember.update({
      where: { conversationId_userId: { conversationId, userId: actorId } },
      data: { lastReadAt: readAt },
    });
    return { readAt: updated.lastReadAt ?? readAt };
  }

  async editMessage(actorId: string, messageId: string, body: string) {
    assertValidId(actorId);
    assertValidId(messageId);

    const existing = await this.prisma.socialMessage.findFirst({
      where: { id: messageId, senderId: actorId, deletedAt: null },
    });
    if (!existing || Date.now() - existing.createdAt.getTime() > 15 * 60_000) {
      throw new PrismaCommunityError(404, "NOT_FOUND");
    }

    const member = await this.prisma.conversationMember.findUnique({
      where: { conversationId_userId: { conversationId: existing.conversationId, userId: actorId } },
      select: { id: true },
    });
    if (!member) throw new PrismaCommunityError(404, "NOT_FOUND");

    return this.prisma.socialMessage.update({
      where: { id: existing.id },
      data: { body, editedAt: new Date() },
    });
  }

  async deleteMessage(actorId: string, messageId: string) {
    assertValidId(actorId);
    assertValidId(messageId);

    const existing = await this.prisma.socialMessage.findFirst({
      where: { id: messageId, senderId: actorId, deletedAt: null },
    });
    if (!existing) throw new PrismaCommunityError(404, "NOT_FOUND");

    const member = await this.prisma.conversationMember.findUnique({
      where: { conversationId_userId: { conversationId: existing.conversationId, userId: actorId } },
      select: { id: true },
    });
    if (!member) throw new PrismaCommunityError(404, "NOT_FOUND");

    const updated = await this.prisma.socialMessage.updateMany({
      where: { id: existing.id, senderId: actorId, deletedAt: null },
      data: { deletedAt: new Date(), body: "" },
    });
    if (updated.count !== 1) throw new PrismaCommunityError(404, "NOT_FOUND");

    return { id: existing.id, conversationId: existing.conversationId };
  }

  // --- Notifications & Reports ---

  async listNotifications(actorId: string, limit?: number) {
    assertValidId(actorId);
    const [items, unreadCount] = await Promise.all([
      this.prisma.socialNotification.findMany({
        where: { userId: actorId },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: clampLimit(limit),
      }),
      this.prisma.socialNotification.count({
        where: { userId: actorId, readAt: null },
      }),
    ]);

    const actorIds = items.flatMap((i) => (i.actorId ? [i.actorId] : []));
    const names = await this.activeUserNames(this.prisma, actorIds);

    return {
      items: items.map((item) => ({
        ...item,
        actor: item.actorId ? { id: item.actorId, displayName: names.get(item.actorId) ?? "Member" } : null,
      })),
      unreadCount,
    };
  }

  async markNotificationRead(actorId: string, notificationId: string) {
    assertValidId(actorId);
    assertValidId(notificationId);

    const existing = await this.prisma.socialNotification.findFirst({
      where: { id: notificationId, userId: actorId },
      select: { id: true },
    });
    if (!existing) throw new PrismaCommunityError(404, "NOT_FOUND");

    return this.prisma.socialNotification.update({
      where: { id: existing.id },
      data: { readAt: new Date() },
    });
  }

  async markAllNotificationsRead(actorId: string) {
    assertValidId(actorId);
    const result = await this.prisma.socialNotification.updateMany({
      where: { userId: actorId, readAt: null },
      data: { readAt: new Date() },
    });
    return { updated: result.count };
  }

  async getNotificationPreferences(actorId: string) {
    assertValidId(actorId);
    return this.prisma.socialNotificationPreference.upsert({
      where: { userId: actorId },
      create: { userId: actorId },
      update: {},
    });
  }

  async updateNotificationPreferences(actorId: string, input: Record<string, unknown>) {
    assertValidId(actorId);
    return this.prisma.socialNotificationPreference.upsert({
      where: { userId: actorId },
      create: { userId: actorId, ...input },
      update: input,
    });
  }

  async createReport(
    actorId: string,
    input: { targetType: "post" | "comment" | "user" | "community" | "message"; targetId: string; reason: string },
  ) {
    assertValidId(actorId);
    assertValidId(input.targetId);

    try {
      const report = await this.prisma.socialReport.create({
        data: {
          reporterId: actorId,
          targetType: input.targetType,
          targetId: input.targetId,
          reason: input.reason,
        },
      });
      return { id: report.id, status: report.status };
    } catch (error) {
      if (isUniqueConstraintError(error)) throw new PrismaCommunityError(409, "REPORT_EXISTS");
      throw error;
    }
  }

  // --- Realtime Session & Event Helpers ---

  validateRealtimeOrigin(origin: string | undefined, expectedWebOrigin: string): boolean {
    return typeof origin === "string" && origin === expectedWebOrigin;
  }

  async verifyRealtimeSession(sessionId: string, userId: string): Promise<boolean> {
    if (!OBJECT_ID_PATTERN.test(sessionId) || !OBJECT_ID_PATTERN.test(userId)) return false;
    const now = new Date();
    const session = await this.prisma.authSession.findFirst({
      where: {
        id: sessionId,
        userId,
        revokedAt: null,
        expiresAt: { gt: now },
        absoluteExpiresAt: { gt: now },
        user: { status: "active" },
      },
      select: { id: true },
    });
    return Boolean(session);
  }

  async sendRealtimeMessage(
    userId: string,
    payload: { conversationId?: unknown; body?: unknown; replyToId?: unknown },
    emitMessage: (event: RealtimeMessageEvent) => void,
  ) {
    if (typeof payload.conversationId !== "string" || !OBJECT_ID_PATTERN.test(payload.conversationId)) {
      throw new PrismaCommunityError(404, "NOT_FOUND");
    }
    const parsed = messageSchema.safeParse({
      body: payload.body,
      ...(payload.replyToId ? { replyToId: payload.replyToId } : {}),
    });
    if (!parsed.success) throw new PrismaCommunityError(400, "VALIDATION_ERROR");

    // Persist in PostgreSQL BEFORE broadcasting; if sendMessage throws, emitMessage is never called.
    const message = await this.sendMessage(userId, payload.conversationId, {
      body: parsed.data.body,
      ...(parsed.data.replyToId ? { replyToId: parsed.data.replyToId } : {}),
    });

    const event: RealtimeMessageEvent = {
      id: message.id,
      conversationId: payload.conversationId,
      senderId: userId,
      body: message.body,
      replyToId: message.replyToId ?? null,
      createdAt: message.createdAt,
    };
    emitMessage(event);
    return event;
  }

  async markRealtimeConversationRead(
    userId: string,
    conversationId: string,
    emitRead: (event: RealtimeReadEvent) => void,
  ) {
    const { readAt } = await this.markConversationRead(userId, conversationId);
    const event: RealtimeReadEvent = {
      conversationId,
      userId,
      readAt: readAt.toISOString(),
    };
    emitRead(event);
    return event;
  }
}

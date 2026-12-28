import assert from "node:assert/strict";
import { test } from "node:test";
import { PrismaSupportError, PrismaSupportService } from "../src/services/prisma-support.service.js";
import { PrismaSubscriptionError, PrismaSubscriptionService } from "../src/services/prisma-subscription.service.js";
import { PrismaRateLimitStore } from "../src/middleware/prisma-rate-limit.store.js";

const actorId = "111111111111111111111111";
const otherId = "222222222222222222222222";
const tenantId = "aaaaaaaaaaaaaaaaaaaaaaaa";
const ticket = { id: "bbbbbbbbbbbbbbbbbbbbbbbb", requesterId: actorId, tenantId, organization: { id: tenantId } };

test("support ticket reads enforce requester, organization-admin, and platform support boundaries", async () => {
  let admin = false;
  const prisma = {
    supportTicket: {
      findUnique: async () => ticket,
      findUniqueOrThrow: async () => ({ ...ticket, replies: [] }),
    },
    organizationMembership: {
      findFirst: async ({ where }: { where: { userId: string } }) => admin && where.userId === otherId ? { id: "membership" } : null,
      findMany: async () => [],
    },
  };
  const service = new PrismaSupportService(prisma as never);
  assert.equal((await service.get(ticket.id, actorId)).id, ticket.id);
  await assert.rejects(() => service.get(ticket.id, otherId), (error: unknown) => error instanceof PrismaSupportError && error.status === 404);
  admin = true;
  assert.equal((await service.get(ticket.id, otherId)).id, ticket.id);
  assert.equal((await service.get(ticket.id, "333333333333333333333333", true)).id, ticket.id);
});

test("support list scopes non-admins to their own tickets and org admins to their tenant", async () => {
  let seenWhere: unknown;
  const prisma = {
    supportTicket: { findMany: async ({ where }: { where: unknown }) => { seenWhere = where; return []; }, count: async () => 0 },
    organizationMembership: { findMany: async () => [{ tenantId }] },
  };
  const service = new PrismaSupportService(prisma as never);
  await service.list(actorId);
  assert.deepEqual(seenWhere, { OR: [{ requesterId: actorId }, { tenantId: { in: [tenantId] } }] });
  await service.list(actorId, true);
  assert.deepEqual(seenWhere, {});
});

test("subscription seat and course limits block overage while organizations without a plan remain grandfathered", async () => {
  let assigned = true;
  const tx = {
    organizationSubscription: { findFirst: async () => assigned ? { plan: { studentLimit: 1, instructorLimit: 5, courseLimit: 2 } } : null },
    organizationMembership: { count: async () => 1 },
    organizationInvitation: { count: async () => 0 },
    course: { count: async () => 2 },
  };
  const service = new PrismaSubscriptionService({} as never);
  await assert.rejects(() => service.assertCanAdd(tx as never, tenantId, "STUDENT"), (error: unknown) => error instanceof PrismaSubscriptionError && error.code === "STUDENT_LIMIT_REACHED");
  await assert.rejects(() => service.assertCanAdd(tx as never, tenantId, "COURSE"), (error: unknown) => error instanceof PrismaSubscriptionError && error.code === "COURSE_LIMIT_REACHED");
  assigned = false;
  await service.assertCanAdd(tx as never, tenantId, "STUDENT");
});

test("subscription storage limits reserve in-flight upload sizes", async () => {
  const tx = {
    organizationSubscription: { findFirst: async () => ({ plan: { storageLimitBytes: 100n } }) },
    mediaAsset: { aggregate: async () => ({ _sum: { sizeBytes: 70n } }) },
    mediaUploadIntent: { aggregate: async () => ({ _sum: { expectedSizeBytes: 20n } }) },
  };
  const service = new PrismaSubscriptionService({} as never);
  await assert.rejects(() => service.assertStorageAvailable(tx as never, tenantId, 11), (error: unknown) => error instanceof PrismaSubscriptionError && error.code === "STORAGE_LIMIT_REACHED");
  await service.assertStorageAvailable(tx as never, tenantId, 10);
});

test("shared rate-limit store blocks excess requests and opens a new window after expiry", async () => {
  let count = 0; let resetAt = new Date(2000);
  const prisma = {
    $queryRaw: async () => {
      const now = 1000;
      if (resetAt.getTime() <= now) { count = 0; resetAt = new Date(now + 1000); }
      count += 1;
      return [{ count, resetAt }];
    },
    $executeRaw: async () => 0,
  };
  const store = new PrismaRateLimitStore(prisma as never);
  assert.deepEqual(await store.consume("/login:127.0.0.1", 1, 1000, 1000), { allowed: true, retryAfterSeconds: 1 });
  assert.deepEqual(await store.consume("/login:127.0.0.1", 1, 1000, 1000), { allowed: false, retryAfterSeconds: 1 });
  count = 0; resetAt = new Date(1000);
  assert.deepEqual(await store.consume("/login:127.0.0.1", 1, 1000, 2000), { allowed: true, retryAfterSeconds: 1 });
});

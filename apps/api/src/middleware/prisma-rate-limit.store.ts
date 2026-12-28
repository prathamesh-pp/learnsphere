import { Prisma, type PrismaClient } from "@prisma/client";
import type { RateLimitStore } from "./auth-rate-limit.middleware.js";

/** Atomic shared rate-limit buckets for deployments with multiple API instances. */
export class PrismaRateLimitStore implements RateLimitStore {
  private calls = 0;
  constructor(private readonly prisma: PrismaClient) {}
  async consume(key: string, limit: number, windowMs: number, now: number) {
    const nextReset = new Date(now + windowMs);
    const rows = await this.prisma.$queryRaw<Array<{ count: number; resetAt: Date }>>(Prisma.sql`
      INSERT INTO "rate_limit_buckets" ("key", "count", "resetAt", "updatedAt")
      VALUES (${key}, 1, ${nextReset}, ${new Date(now)})
      ON CONFLICT ("key") DO UPDATE SET
        "count" = CASE WHEN "rate_limit_buckets"."resetAt" <= ${new Date(now)} THEN 1 ELSE "rate_limit_buckets"."count" + 1 END,
        "resetAt" = CASE WHEN "rate_limit_buckets"."resetAt" <= ${new Date(now)} THEN ${nextReset} ELSE "rate_limit_buckets"."resetAt" END,
        "updatedAt" = ${new Date(now)}
      RETURNING "count", "resetAt"
    `);
    this.calls += 1;
    if (this.calls % 64 === 0) await this.prisma.$executeRaw(Prisma.sql`DELETE FROM "rate_limit_buckets" WHERE "resetAt" < ${new Date(now - 60 * 60 * 1000)}`);
    const row = rows[0];
    if (!row) throw new Error("Rate limit persistence did not return a bucket.");
    return { allowed: row.count <= limit, retryAfterSeconds: Math.max(1, Math.ceil((row.resetAt.getTime() - now) / 1000)) };
  }
}

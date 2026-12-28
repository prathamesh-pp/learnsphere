CREATE TYPE "SupportTicketStatus" AS ENUM ('OPEN', 'IN_PROGRESS', 'WAITING_FOR_RESPONSE', 'RESOLVED', 'CLOSED');
CREATE TYPE "SupportTicketPriority" AS ENUM ('LOW', 'NORMAL', 'HIGH', 'URGENT');

CREATE TABLE "subscription_plans" (
  "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
  "name" VARCHAR(80) NOT NULL,
  "code" VARCHAR(40) NOT NULL,
  "description" VARCHAR(1000) NOT NULL DEFAULT '',
  "active" BOOLEAN NOT NULL DEFAULT true,
  "studentLimit" INTEGER,
  "instructorLimit" INTEGER,
  "courseLimit" INTEGER,
  "storageLimitBytes" BIGINT,
  "features" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "subscription_plans_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "subscription_plans_code_key" ON "subscription_plans"("code");
CREATE INDEX "subscription_plans_active_name_idx" ON "subscription_plans"("active", "name");

CREATE TABLE "organization_subscriptions" (
  "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
  "tenantId" VARCHAR(24) NOT NULL,
  "planId" VARCHAR(24) NOT NULL,
  "status" VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
  "startsAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "endsAt" TIMESTAMPTZ(3),
  "assignedBy" VARCHAR(24) NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "organization_subscriptions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "organization_subscriptions_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "organization_subscriptions_planId_fkey" FOREIGN KEY ("planId") REFERENCES "subscription_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "organization_subscriptions_assignedBy_fkey" FOREIGN KEY ("assignedBy") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "organization_subscriptions_status_check" CHECK ("status" IN ('TRIAL','ACTIVE','EXPIRED','SUSPENDED','CANCELLED')),
  CONSTRAINT "organization_subscriptions_dates_check" CHECK ("endsAt" IS NULL OR "endsAt" > "startsAt")
);
CREATE INDEX "organization_subscriptions_tenantId_status_startsAt_idx" ON "organization_subscriptions"("tenantId", "status", "startsAt" DESC);
CREATE INDEX "organization_subscriptions_planId_status_idx" ON "organization_subscriptions"("planId", "status");

CREATE TABLE "support_tickets" (
  "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
  "reference" VARCHAR(20) NOT NULL,
  "requesterId" VARCHAR(24) NOT NULL,
  "tenantId" VARCHAR(24),
  "assignedToId" VARCHAR(24),
  "subject" VARCHAR(160) NOT NULL,
  "description" VARCHAR(8000) NOT NULL,
  "category" VARCHAR(40) NOT NULL,
  "priority" "SupportTicketPriority" NOT NULL DEFAULT 'NORMAL',
  "status" "SupportTicketStatus" NOT NULL DEFAULT 'OPEN',
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "support_tickets_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "support_tickets_requesterId_fkey" FOREIGN KEY ("requesterId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "support_tickets_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "support_tickets_assignedToId_fkey" FOREIGN KEY ("assignedToId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "support_tickets_reference_key" ON "support_tickets"("reference");
CREATE INDEX "support_tickets_requesterId_updatedAt_idx" ON "support_tickets"("requesterId", "updatedAt" DESC);
CREATE INDEX "support_tickets_tenantId_status_updatedAt_idx" ON "support_tickets"("tenantId", "status", "updatedAt" DESC);
CREATE INDEX "support_tickets_status_priority_updatedAt_idx" ON "support_tickets"("status", "priority", "updatedAt" DESC);

CREATE TABLE "support_ticket_replies" (
  "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
  "ticketId" VARCHAR(24) NOT NULL,
  "authorId" VARCHAR(24) NOT NULL,
  "body" VARCHAR(8000) NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "support_ticket_replies_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "support_ticket_replies_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "support_tickets"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "support_ticket_replies_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "support_ticket_replies_ticketId_createdAt_idx" ON "support_ticket_replies"("ticketId", "createdAt");

CREATE TABLE "rate_limit_buckets" (
  "key" VARCHAR(320) NOT NULL,
  "count" INTEGER NOT NULL DEFAULT 0,
  "resetAt" TIMESTAMPTZ(3) NOT NULL,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "rate_limit_buckets_pkey" PRIMARY KEY ("key")
);
CREATE INDEX "rate_limit_buckets_resetAt_idx" ON "rate_limit_buckets"("resetAt");

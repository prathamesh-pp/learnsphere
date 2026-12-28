CREATE TYPE "BatchStatus" AS ENUM ('active', 'archived');
CREATE TYPE "BatchMemberRole" AS ENUM ('STUDENT', 'INSTRUCTOR');

CREATE TABLE "batches" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "tenantId" VARCHAR(24) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "code" VARCHAR(40) NOT NULL,
    "description" VARCHAR(1000) NOT NULL DEFAULT '',
    "startsAt" TIMESTAMPTZ(3),
    "endsAt" TIMESTAMPTZ(3),
    "status" "BatchStatus" NOT NULL DEFAULT 'active',
    "createdBy" VARCHAR(24) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "batches_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "batch_memberships" (
    "batchId" VARCHAR(24) NOT NULL,
    "tenantId" VARCHAR(24) NOT NULL,
    "userId" VARCHAR(24) NOT NULL,
    "role" "BatchMemberRole" NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "batch_memberships_pkey" PRIMARY KEY ("batchId", "userId")
);

CREATE TABLE "batch_courses" (
    "batchId" VARCHAR(24) NOT NULL,
    "tenantId" VARCHAR(24) NOT NULL,
    "courseId" VARCHAR(24) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "batch_courses_pkey" PRIMARY KEY ("batchId", "courseId")
);

CREATE UNIQUE INDEX "batches_tenantId_code_key" ON "batches"("tenantId", "code");
CREATE INDEX "batches_tenantId_status_createdAt_idx" ON "batches"("tenantId", "status", "createdAt" DESC);
CREATE INDEX "batch_memberships_tenantId_userId_role_idx" ON "batch_memberships"("tenantId", "userId", "role");
CREATE INDEX "batch_courses_tenantId_courseId_idx" ON "batch_courses"("tenantId", "courseId");

ALTER TABLE "batches" ADD CONSTRAINT "batches_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "batches" ADD CONSTRAINT "batches_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "batch_memberships" ADD CONSTRAINT "batch_memberships_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "batches"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "batch_memberships" ADD CONSTRAINT "batch_memberships_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "batch_memberships" ADD CONSTRAINT "batch_memberships_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "batch_courses" ADD CONSTRAINT "batch_courses_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "batches"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "batch_courses" ADD CONSTRAINT "batch_courses_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "batch_courses" ADD CONSTRAINT "batch_courses_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "courses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

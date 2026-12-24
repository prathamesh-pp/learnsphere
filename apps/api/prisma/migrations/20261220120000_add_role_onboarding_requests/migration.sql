CREATE TYPE "OnboardingRequestType" AS ENUM ('INSTRUCTOR', 'RECRUITER', 'ORGANIZATION');

CREATE TYPE "OnboardingRequestStatus" AS ENUM ('DRAFT', 'PENDING', 'APPROVED', 'REJECTED');

CREATE TABLE "onboardingrequests" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "userId" VARCHAR(24) NOT NULL,
    "type" "OnboardingRequestType" NOT NULL,
    "status" "OnboardingRequestStatus" NOT NULL DEFAULT 'DRAFT',
    "details" JSONB NOT NULL DEFAULT '{}',
    "organizationId" VARCHAR(24),
    "reviewedBy" VARCHAR(24),
    "reviewNote" VARCHAR(500),
    "submittedAt" TIMESTAMPTZ(3),
    "reviewedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "onboardingrequests_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "onboardingrequests_userId_type_key" ON "onboardingrequests"("userId", "type");
CREATE INDEX "onboardingrequests_status_createdAt_idx" ON "onboardingrequests"("status", "createdAt");
CREATE INDEX "onboardingrequests_organizationId_status_idx" ON "onboardingrequests"("organizationId", "status");

ALTER TABLE "onboardingrequests" ADD CONSTRAINT "onboardingrequests_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "onboardingrequests" ADD CONSTRAINT "onboardingrequests_reviewedBy_fkey" FOREIGN KEY ("reviewedBy") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "onboardingrequests" ADD CONSTRAINT "onboardingrequests_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

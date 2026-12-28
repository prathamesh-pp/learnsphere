CREATE TYPE "PlacementDriveStatus" AS ENUM ('DRAFT', 'OPEN', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED');
CREATE TYPE "PlacementRoundType" AS ENUM ('SCREENING', 'APTITUDE', 'TECHNICAL', 'HR', 'FINAL');
CREATE TYPE "PlacementOutcomeStatus" AS ENUM ('SELECTED', 'OFFERED', 'PLACED', 'DECLINED', 'NOT_SELECTED');

ALTER TABLE "joblistings"
  ADD COLUMN "placementOnly" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "placementCompanyId" VARCHAR(24);
ALTER TABLE "jobinterviews" ADD COLUMN "placementRoundId" VARCHAR(24);

CREATE TABLE "placement_company_links" (
  "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
  "tenantId" VARCHAR(24) NOT NULL,
  "companyProfileId" VARCHAR(24) NOT NULL,
  "contactName" VARCHAR(120) NOT NULL DEFAULT '',
  "contactEmail" VARCHAR(320) NOT NULL DEFAULT '',
  "contactPhone" VARCHAR(40) NOT NULL DEFAULT '',
  "internalNotes" VARCHAR(4000) NOT NULL DEFAULT '',
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "placement_company_links_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "placement_company_links_tenant_fkey" FOREIGN KEY ("tenantId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "placement_company_links_profile_fkey" FOREIGN KEY ("companyProfileId") REFERENCES "jobcompanyprofiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "placement_company_links_tenant_profile_key" ON "placement_company_links"("tenantId", "companyProfileId");
CREATE UNIQUE INDEX "placement_company_links_tenant_id_key" ON "placement_company_links"("tenantId", "id");
CREATE INDEX "placement_company_links_tenant_updated_idx" ON "placement_company_links"("tenantId", "updatedAt" DESC);

CREATE TABLE "student_academic_profiles" (
  "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
  "tenantId" VARCHAR(24) NOT NULL,
  "studentId" VARCHAR(24) NOT NULL,
  "graduationYear" INTEGER NOT NULL,
  "percentage" DOUBLE PRECISION,
  "cgpa" DOUBLE PRECISION,
  "activeBacklogs" INTEGER NOT NULL DEFAULT 0,
  "skills" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "experienceYears" INTEGER NOT NULL DEFAULT 0,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "student_academic_profiles_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "student_academic_profiles_tenant_fkey" FOREIGN KEY ("tenantId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "student_academic_profiles_student_fkey" FOREIGN KEY ("studentId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "student_academic_profiles_percentage_check" CHECK ("percentage" IS NULL OR ("percentage" >= 0 AND "percentage" <= 100)),
  CONSTRAINT "student_academic_profiles_cgpa_check" CHECK ("cgpa" IS NULL OR ("cgpa" >= 0 AND "cgpa" <= 10)),
  CONSTRAINT "student_academic_profiles_backlogs_check" CHECK ("activeBacklogs" >= 0),
  CONSTRAINT "student_academic_profiles_experience_check" CHECK ("experienceYears" >= 0)
);
CREATE UNIQUE INDEX "student_academic_profiles_tenant_student_key" ON "student_academic_profiles"("tenantId", "studentId");
CREATE INDEX "student_academic_profiles_tenant_year_idx" ON "student_academic_profiles"("tenantId", "graduationYear");

CREATE TABLE "placement_eligibility_rules" (
  "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
  "tenantId" VARCHAR(24) NOT NULL,
  "listingId" VARCHAR(24) NOT NULL,
  "minimumPercentage" DOUBLE PRECISION,
  "minimumCgpa" DOUBLE PRECISION,
  "maximumBacklogs" INTEGER,
  "graduationYear" INTEGER,
  "eligibleCourseIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "eligibleBatchIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "requiredSkills" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "minimumExperienceYears" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "placement_eligibility_rules_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "placement_eligibility_rules_tenant_fkey" FOREIGN KEY ("tenantId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "placement_eligibility_rules_listing_fkey" FOREIGN KEY ("listingId") REFERENCES "joblistings"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "placement_eligibility_rules_min_pct_check" CHECK ("minimumPercentage" IS NULL OR ("minimumPercentage" >= 0 AND "minimumPercentage" <= 100)),
  CONSTRAINT "placement_eligibility_rules_min_cgpa_check" CHECK ("minimumCgpa" IS NULL OR ("minimumCgpa" >= 0 AND "minimumCgpa" <= 10)),
  CONSTRAINT "placement_eligibility_rules_max_backlogs_check" CHECK ("maximumBacklogs" IS NULL OR "maximumBacklogs" >= 0),
  CONSTRAINT "placement_eligibility_rules_experience_check" CHECK ("minimumExperienceYears" >= 0)
);
CREATE UNIQUE INDEX "placement_eligibility_rules_listing_key" ON "placement_eligibility_rules"("listingId");
CREATE INDEX "placement_eligibility_rules_tenant_year_idx" ON "placement_eligibility_rules"("tenantId", "graduationYear");

CREATE TABLE "placement_drives" (
  "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
  "tenantId" VARCHAR(24) NOT NULL,
  "companyLinkId" VARCHAR(24) NOT NULL,
  "name" VARCHAR(160) NOT NULL,
  "description" VARCHAR(5000) NOT NULL DEFAULT '',
  "status" "PlacementDriveStatus" NOT NULL DEFAULT 'DRAFT',
  "registrationDeadline" TIMESTAMPTZ(3),
  "applicationDeadline" TIMESTAMPTZ(3),
  "startsAt" TIMESTAMPTZ(3),
  "endsAt" TIMESTAMPTZ(3),
  "location" VARCHAR(240) NOT NULL DEFAULT '',
  "meetingDetails" VARCHAR(1000) NOT NULL DEFAULT '',
  "minimumPercentage" DOUBLE PRECISION,
  "minimumCgpa" DOUBLE PRECISION,
  "maximumBacklogs" INTEGER,
  "graduationYear" INTEGER,
  "eligibleCourseIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "eligibleBatchIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "requiredSkills" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "createdBy" VARCHAR(24) NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "placement_drives_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "placement_drives_tenant_fkey" FOREIGN KEY ("tenantId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "placement_drives_company_fkey" FOREIGN KEY ("companyLinkId") REFERENCES "placement_company_links"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "placement_drives_creator_fkey" FOREIGN KEY ("createdBy") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "placement_drives_min_pct_check" CHECK ("minimumPercentage" IS NULL OR ("minimumPercentage" >= 0 AND "minimumPercentage" <= 100)),
  CONSTRAINT "placement_drives_min_cgpa_check" CHECK ("minimumCgpa" IS NULL OR ("minimumCgpa" >= 0 AND "minimumCgpa" <= 10)),
  CONSTRAINT "placement_drives_max_backlogs_check" CHECK ("maximumBacklogs" IS NULL OR "maximumBacklogs" >= 0),
  CONSTRAINT "placement_drives_dates_check" CHECK ("endsAt" IS NULL OR "startsAt" IS NULL OR "endsAt" > "startsAt")
);
CREATE UNIQUE INDEX "placement_drives_tenant_id_key" ON "placement_drives"("tenantId", "id");
CREATE INDEX "placement_drives_tenant_status_start_idx" ON "placement_drives"("tenantId", "status", "startsAt");

CREATE TABLE "placement_drive_vacancies" (
  "tenantId" VARCHAR(24) NOT NULL,
  "driveId" VARCHAR(24) NOT NULL,
  "listingId" VARCHAR(24) NOT NULL,
  CONSTRAINT "placement_drive_vacancies_pkey" PRIMARY KEY ("driveId", "listingId"),
  CONSTRAINT "placement_drive_vacancies_drive_fkey" FOREIGN KEY ("driveId") REFERENCES "placement_drives"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "placement_drive_vacancies_listing_fkey" FOREIGN KEY ("listingId") REFERENCES "joblistings"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "placement_drive_vacancies_tenant_listing_idx" ON "placement_drive_vacancies"("tenantId", "listingId");

CREATE TABLE "placement_rounds" (
  "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
  "tenantId" VARCHAR(24) NOT NULL,
  "driveId" VARCHAR(24) NOT NULL,
  "name" VARCHAR(120) NOT NULL,
  "type" "PlacementRoundType" NOT NULL,
  "position" INTEGER NOT NULL,
  "description" VARCHAR(2000) NOT NULL DEFAULT '',
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "placement_rounds_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "placement_rounds_drive_fkey" FOREIGN KEY ("driveId") REFERENCES "placement_drives"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "placement_rounds_drive_position_key" ON "placement_rounds"("driveId", "position");
CREATE UNIQUE INDEX "placement_rounds_tenant_id_key" ON "placement_rounds"("tenantId", "id");
CREATE INDEX "placement_rounds_tenant_drive_idx" ON "placement_rounds"("tenantId", "driveId");

CREATE TABLE "placement_drive_applications" (
  "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
  "tenantId" VARCHAR(24) NOT NULL,
  "driveId" VARCHAR(24) NOT NULL,
  "applicationId" VARCHAR(24) NOT NULL,
  "registeredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "placement_drive_applications_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "placement_drive_applications_tenant_fkey" FOREIGN KEY ("tenantId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "placement_drive_applications_drive_fkey" FOREIGN KEY ("driveId") REFERENCES "placement_drives"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "placement_drive_applications_application_fkey" FOREIGN KEY ("applicationId") REFERENCES "jobapplications"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "placement_drive_applications_drive_application_key" ON "placement_drive_applications"("driveId", "applicationId");
CREATE INDEX "placement_drive_applications_tenant_drive_registered_idx" ON "placement_drive_applications"("tenantId", "driveId", "registeredAt");

CREATE TABLE "placement_outcomes" (
  "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
  "tenantId" VARCHAR(24) NOT NULL,
  "applicationId" VARCHAR(24) NOT NULL,
  "status" "PlacementOutcomeStatus" NOT NULL,
  "annualPackagePaise" BIGINT,
  "internalNotes" VARCHAR(4000) NOT NULL DEFAULT '',
  "studentVisible" BOOLEAN NOT NULL DEFAULT false,
  "recordedBy" VARCHAR(24) NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "placement_outcomes_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "placement_outcomes_tenant_fkey" FOREIGN KEY ("tenantId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "placement_outcomes_application_fkey" FOREIGN KEY ("applicationId") REFERENCES "jobapplications"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "placement_outcomes_recorder_fkey" FOREIGN KEY ("recordedBy") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "placement_outcomes_package_check" CHECK ("annualPackagePaise" IS NULL OR "annualPackagePaise" >= 0)
);
CREATE UNIQUE INDEX "placement_outcomes_application_key" ON "placement_outcomes"("applicationId");
CREATE INDEX "placement_outcomes_tenant_status_updated_idx" ON "placement_outcomes"("tenantId", "status", "updatedAt" DESC);

ALTER TABLE "joblistings" ADD CONSTRAINT "joblistings_placement_company_fkey" FOREIGN KEY ("placementCompanyId") REFERENCES "placement_company_links"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "jobinterviews" ADD CONSTRAINT "jobinterviews_placement_round_fkey" FOREIGN KEY ("placementRoundId") REFERENCES "placement_rounds"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Tenant-aware parent keys. These constraints make a mismatched tenantId fail
-- at the database boundary even if a future service query is accidentally broad.
CREATE UNIQUE INDEX "joblistings_organization_id_id_key" ON "joblistings"("organizationId", "id");
CREATE UNIQUE INDEX "jobapplications_organization_id_id_key" ON "jobapplications"("organizationId", "id");
CREATE UNIQUE INDEX "jobinterviews_organization_id_id_key" ON "jobinterviews"("organizationId", "id");

ALTER TABLE "joblistings" ADD CONSTRAINT "joblistings_placement_company_tenant_fkey"
  FOREIGN KEY ("organizationId", "placementCompanyId") REFERENCES "placement_company_links"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "placement_eligibility_rules" ADD CONSTRAINT "placement_eligibility_listing_tenant_fkey"
  FOREIGN KEY ("tenantId", "listingId") REFERENCES "joblistings"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "placement_drives" ADD CONSTRAINT "placement_drive_company_tenant_fkey"
  FOREIGN KEY ("tenantId", "companyLinkId") REFERENCES "placement_company_links"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "placement_drive_vacancies" ADD CONSTRAINT "placement_drive_vacancy_drive_tenant_fkey"
  FOREIGN KEY ("tenantId", "driveId") REFERENCES "placement_drives"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "placement_drive_vacancies" ADD CONSTRAINT "placement_drive_vacancy_listing_tenant_fkey"
  FOREIGN KEY ("tenantId", "listingId") REFERENCES "joblistings"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "placement_rounds" ADD CONSTRAINT "placement_round_drive_tenant_fkey"
  FOREIGN KEY ("tenantId", "driveId") REFERENCES "placement_drives"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "placement_drive_applications" ADD CONSTRAINT "placement_drive_application_drive_tenant_fkey"
  FOREIGN KEY ("tenantId", "driveId") REFERENCES "placement_drives"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "placement_drive_applications" ADD CONSTRAINT "placement_drive_application_application_tenant_fkey"
  FOREIGN KEY ("tenantId", "applicationId") REFERENCES "jobapplications"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "placement_outcomes" ADD CONSTRAINT "placement_outcome_application_tenant_fkey"
  FOREIGN KEY ("tenantId", "applicationId") REFERENCES "jobapplications"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "jobinterviews" ADD CONSTRAINT "jobinterviews_placement_round_tenant_fkey"
  FOREIGN KEY ("organizationId", "placementRoundId") REFERENCES "placement_rounds"("tenantId", "id") ON DELETE SET NULL ON UPDATE CASCADE;

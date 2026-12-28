-- Composite keys let PostgreSQL enforce tenant agreement on newly written batch relationships.
-- NOT VALID leaves pre-existing rows untouched while enforcing all future inserts and updates.
CREATE UNIQUE INDEX IF NOT EXISTS "courses_tenant_id_id_key" ON "courses"("tenantId", "id");
CREATE UNIQUE INDEX IF NOT EXISTS "batches_tenant_id_id_key" ON "batches"("tenantId", "id");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'batch_memberships_batch_tenant_fkey' AND conrelid = 'batch_memberships'::regclass) THEN
    ALTER TABLE "batch_memberships"
      ADD CONSTRAINT "batch_memberships_batch_tenant_fkey"
      FOREIGN KEY ("tenantId", "batchId") REFERENCES "batches"("tenantId", "id") ON DELETE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'batch_memberships_org_user_tenant_fkey' AND conrelid = 'batch_memberships'::regclass) THEN
    ALTER TABLE "batch_memberships"
      ADD CONSTRAINT "batch_memberships_org_user_tenant_fkey"
      FOREIGN KEY ("tenantId", "userId") REFERENCES "organizationmemberships"("tenantId", "userId") ON DELETE RESTRICT NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'batch_courses_batch_tenant_fkey' AND conrelid = 'batch_courses'::regclass) THEN
    ALTER TABLE "batch_courses"
      ADD CONSTRAINT "batch_courses_batch_tenant_fkey"
      FOREIGN KEY ("tenantId", "batchId") REFERENCES "batches"("tenantId", "id") ON DELETE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'batch_courses_course_tenant_fkey' AND conrelid = 'batch_courses'::regclass) THEN
    ALTER TABLE "batch_courses"
      ADD CONSTRAINT "batch_courses_course_tenant_fkey"
      FOREIGN KEY ("tenantId", "courseId") REFERENCES "courses"("tenantId", "id") ON DELETE RESTRICT NOT VALID;
  END IF;
END $$;

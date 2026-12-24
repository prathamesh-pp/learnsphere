ALTER TYPE "MediaPurpose" ADD VALUE IF NOT EXISTS 'assignment';
ALTER TABLE "mediaassets" ADD COLUMN "assessmentAttemptId" VARCHAR(24);
ALTER TABLE "mediauploadintents" ADD COLUMN "assessmentAttemptId" VARCHAR(24);
ALTER TABLE "mediaassets" ADD CONSTRAINT "mediaassets_assessmentAttemptId_fkey" FOREIGN KEY ("assessmentAttemptId") REFERENCES "assessment_attempts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "mediauploadintents" ADD CONSTRAINT "mediauploadintents_assessmentAttemptId_fkey" FOREIGN KEY ("assessmentAttemptId") REFERENCES "assessment_attempts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "mediaassets_tenantId_courseId_assessmentAttemptId_state_idx" ON "mediaassets"("tenantId", "courseId", "assessmentAttemptId", "state");
CREATE INDEX "mediauploadintents_assessmentAttemptId_uploaderId_state_expiresAt_idx" ON "mediauploadintents"("assessmentAttemptId", "uploaderId", "state", "expiresAt");
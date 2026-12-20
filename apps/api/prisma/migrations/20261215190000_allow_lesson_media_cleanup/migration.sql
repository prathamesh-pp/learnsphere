ALTER TABLE "mediaassets" DROP CONSTRAINT "mediaassets_lessonId_fkey";
ALTER TABLE "mediaassets" ALTER COLUMN "lessonId" DROP NOT NULL;
ALTER TABLE "mediaassets" ADD CONSTRAINT "mediaassets_lessonId_fkey"
  FOREIGN KEY ("lessonId") REFERENCES "lessons"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "mediauploadintents" DROP CONSTRAINT "mediauploadintents_lessonId_fkey";
ALTER TABLE "mediauploadintents" ALTER COLUMN "lessonId" DROP NOT NULL;
ALTER TABLE "mediauploadintents" ADD CONSTRAINT "mediauploadintents_lessonId_fkey"
  FOREIGN KEY ("lessonId") REFERENCES "lessons"("id") ON DELETE SET NULL ON UPDATE CASCADE;

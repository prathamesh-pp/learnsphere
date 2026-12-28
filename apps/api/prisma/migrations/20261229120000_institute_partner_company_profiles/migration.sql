-- Add institute-owned partner-company details without rewriting legacy profile links.
ALTER TABLE "placement_company_links"
  ALTER COLUMN "companyProfileId" DROP NOT NULL,
  ADD COLUMN "companyName" VARCHAR(120) NOT NULL DEFAULT '',
  ADD COLUMN "companyNameNormalized" VARCHAR(120),
  ADD COLUMN "industry" VARCHAR(100) NOT NULL DEFAULT '',
  ADD COLUMN "website" VARCHAR(500),
  ADD COLUMN "address" VARCHAR(500) NOT NULL DEFAULT '',
  ADD COLUMN "description" VARCHAR(5000) NOT NULL DEFAULT '';

CREATE UNIQUE INDEX "placement_company_links_tenantId_companyNameNormalized_key"
  ON "placement_company_links"("tenantId", "companyNameNormalized");

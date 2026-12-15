-- CreateTable
CREATE TABLE "passwordresettokens" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "userId" VARCHAR(24) NOT NULL,
    "tokenHash" VARCHAR(64) NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "usedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "passwordresettokens_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "passwordresettokens_tokenHash_key" ON "passwordresettokens"("tokenHash");

-- CreateIndex
CREATE INDEX "passwordresettokens_userId_usedAt_idx" ON "passwordresettokens"("userId", "usedAt");

-- CreateIndex
CREATE INDEX "passwordresettokens_expiresAt_idx" ON "passwordresettokens"("expiresAt");

-- AddForeignKey
ALTER TABLE "passwordresettokens" ADD CONSTRAINT "passwordresettokens_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

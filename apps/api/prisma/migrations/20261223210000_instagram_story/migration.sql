-- CreateTable
CREATE TABLE "StoryClaim" (
    "sender" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMPTZ NOT NULL,
    "claimedAt" TIMESTAMPTZ,

    CONSTRAINT "StoryClaim_pkey" PRIMARY KEY ("sender")
);

-- CreateTable
CREATE TABLE "InstagramToken" (
    "source" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "refreshedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InstagramToken_pkey" PRIMARY KEY ("source")
);

-- CreateIndex
CREATE UNIQUE INDEX "StoryClaim_codeHash_key" ON "StoryClaim"("codeHash");

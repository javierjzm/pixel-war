-- CreateTable
CREATE TABLE "Cell" (
    "id" INTEGER NOT NULL,
    "country" CHAR(2) NOT NULL,
    "userId" UUID,
    "paintedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Cell_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Paint" (
    "id" BIGSERIAL NOT NULL,
    "cell" INTEGER NOT NULL,
    "country" CHAR(2) NOT NULL,
    "userId" UUID,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Paint_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdView" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "startedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMPTZ,

    CONSTRAINT "AdView_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Cell_userId_idx" ON "Cell"("userId");

-- CreateIndex
CREATE INDEX "Paint_userId_idx" ON "Paint"("userId");

-- CreateIndex
CREATE INDEX "AdView_userId_completedAt_idx" ON "AdView"("userId", "completedAt");

-- AddForeignKey
ALTER TABLE "Cell" ADD CONSTRAINT "Cell_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Paint" ADD CONSTRAINT "Paint_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdView" ADD CONSTRAINT "AdView_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Last line of defence against overspending.
ALTER TABLE "User" ADD CONSTRAINT "User_balance_check" CHECK ("balance" >= 0);

-- One account per real mailbox. Must match canonicalEmail() in src/abuse.ts.
ALTER TABLE "User" ADD COLUMN "emailKey" TEXT;
UPDATE "User" SET "emailKey" =
  CASE WHEN split_part("email", '@', 2) IN ('gmail.com', 'googlemail.com')
    THEN replace(regexp_replace(split_part("email", '@', 1), '(.)\+.*$', '\1'), '.', '') || '@gmail.com'
    ELSE regexp_replace(split_part("email", '@', 1), '(.)\+.*$', '\1') || '@' || split_part("email", '@', 2)
  END;
ALTER TABLE "User" ALTER COLUMN "emailKey" SET NOT NULL;
CREATE UNIQUE INDEX "User_emailKey_key" ON "User"("emailKey");

ALTER TABLE "User" ADD COLUMN "gifts" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "User" ADD COLUMN "network" TEXT;
CREATE INDEX "User_network_idx" ON "User"("network");

-- CreateTable
CREATE TABLE "Device" (
    "hash" TEXT NOT NULL,
    "userId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Device_pkey" PRIMARY KEY ("hash")
);
CREATE INDEX "Device_userId_idx" ON "Device"("userId");
ALTER TABLE "Device" ADD CONSTRAINT "Device_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "User" ADD COLUMN "invitedById" UUID;
CREATE INDEX "User_invitedById_idx" ON "User"("invitedById");
ALTER TABLE "User" ADD CONSTRAINT "User_invitedById_fkey" FOREIGN KEY ("invitedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

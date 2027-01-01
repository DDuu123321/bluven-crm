-- Everybody who writes to customers can keep templates of their own. One without an owner is for
-- everybody, as all of them were until now.
-- This only adds.
ALTER TABLE "EmailTemplate" ADD COLUMN "ownerId" TEXT;
CREATE INDEX "EmailTemplate_ownerId_idx" ON "EmailTemplate"("ownerId");
ALTER TABLE "EmailTemplate" ADD CONSTRAINT "EmailTemplate_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

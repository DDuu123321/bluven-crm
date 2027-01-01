-- A picture that stands in the text of a letter is kept like a file attached to it. This is what
-- the text calls it by; a file that was attached has none.
ALTER TABLE "EmailAttachment" ADD COLUMN "contentId" TEXT;

-- When the pictures in a letter are to be fetched: later, because the mail service did not hand
-- them out at first. Empty when there is nothing to do.
ALTER TABLE "EmailMessage" ADD COLUMN "picturesDueAt" TIMESTAMP(3),
ADD COLUMN "picturesTries" INTEGER NOT NULL DEFAULT 0;

CREATE INDEX "EmailMessage_accountId_picturesDueAt_idx" ON "EmailMessage"("accountId", "picturesDueAt");

-- The letters received in the last thirty days were read without looking for pictures in their
-- text. Those that have one are due: they have been since they came in.
UPDATE "EmailMessage" SET "picturesDueAt" = "createdAt"
WHERE "direction" = 'IN' AND NOT "viaWebsite" AND "accountId" IS NOT NULL AND "providerMessageId" IS NOT NULL AND "providerFolderId" IS NOT NULL
  AND "sentAt" > (now() AT TIME ZONE 'UTC') - INTERVAL '30 days' AND "bodyHtml" ILIKE '%<img%';

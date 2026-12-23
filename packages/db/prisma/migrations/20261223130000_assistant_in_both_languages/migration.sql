-- What the assistant writes for colleagues, in Chinese next to the English.
ALTER TABLE "EmailAttachment" ADD COLUMN "aiNoteZh" TEXT;
ALTER TABLE "BillReading" ADD COLUMN "tariffZh" TEXT NOT NULL DEFAULT '', ADD COLUMN "notesZh" TEXT NOT NULL DEFAULT '';
ALTER TABLE "QuoteReading" ADD COLUMN "notesZh" TEXT NOT NULL DEFAULT '';

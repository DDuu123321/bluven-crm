-- An admin can delete a user. The row stays, because orders, documents and the audit log name the
-- person who did the work; this says when they were deleted.
ALTER TABLE "User" ADD COLUMN "deletedAt" TIMESTAMP(3);

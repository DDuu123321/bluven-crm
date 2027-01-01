-- A connection approval that has been applied for is waited for, and every wait has a limit: so
-- many working days after the application went in. This says when that was.
--
-- For the approvals that are applied for today the day is not on record. They take the moment
-- their job was last changed, which is the latest the application can have gone in, so that none
-- of them reads as overdue earlier than it is.
ALTER TABLE "OpsJob" ADD COLUMN "caAppliedAt" TIMESTAMP(3);

UPDATE "OpsJob" SET "caAppliedAt" = "updatedAt" WHERE "caStatus" = 'APPLIED';

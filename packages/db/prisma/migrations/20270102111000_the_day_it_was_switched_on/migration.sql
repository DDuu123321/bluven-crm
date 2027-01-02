-- The day a system was really switched on, which warranties and the rebate count from, and the rebate
-- period somebody has said a job may be installed in though its price was worked out for another.
-- This only adds. A job that is done starts with its installation date, or with the day it was marked
-- as done where that came first or there is no other.
ALTER TABLE "OpsJob" ADD COLUMN "commissionedOn" DATE;
ALTER TABLE "OpsJob" ADD COLUMN "devicesListedAt" TIMESTAMP(3);
ALTER TABLE "OpsJob" ADD COLUMN "rebatePeriodOk" TEXT;
ALTER TABLE "OpsJob" ADD COLUMN "rebatePeriodOkAt" TIMESTAMP(3);
ALTER TABLE "OpsJob" ADD COLUMN "rebatePeriodOkById" TEXT;
UPDATE "OpsJob" j
SET "commissionedOn" = LEAST(j."installDate", (o."jobDoneAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Australia/Sydney')::date)
FROM "Order" o
WHERE o."id" = j."orderId" AND o."jobDoneAt" IS NOT NULL;

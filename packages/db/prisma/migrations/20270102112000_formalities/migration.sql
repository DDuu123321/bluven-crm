-- What has to be settled with somebody outside for a job, in one table: whom it is with, their number,
-- when it was applied for and when it was done. The connection approval and the certificates stay on
-- the job, which gets the distributor's name and the day the approval came.
-- This only adds.
ALTER TABLE "OpsJob" ADD COLUMN "caParty" TEXT NOT NULL DEFAULT '';
ALTER TABLE "OpsJob" ADD COLUMN "caApprovedOn" DATE;

CREATE TABLE "Formality" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL DEFAULT '',
    "party" TEXT NOT NULL DEFAULT '',
    "reference" TEXT NOT NULL DEFAULT '',
    "state" TEXT NOT NULL DEFAULT 'TODO',
    "appliedOn" DATE,
    "doneOn" DATE,
    "waitDays" INTEGER,
    "note" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Formality_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "Formality_orderId_idx" ON "Formality"("orderId");
CREATE INDEX "Formality_state_idx" ON "Formality"("state");
ALTER TABLE "Formality" ADD CONSTRAINT "Formality_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

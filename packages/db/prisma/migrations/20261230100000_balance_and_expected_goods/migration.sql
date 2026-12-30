-- The balance after the installation: what the customer was asked for, and the salesperson's word
-- that it has been paid. And the day a purchase order's goods are expected. New columns only,
-- empty for everything that is there.
ALTER TABLE "OpsJob" ADD COLUMN "balanceAskedCents" INTEGER,
ADD COLUMN "balancePaidSaidAt" TIMESTAMP(3),
ADD COLUMN "balancePaidSaidById" TEXT;

ALTER TABLE "PurchaseOrder" ADD COLUMN "expectedOn" DATE;

-- Free stock is kept for the jobs that wait for it by the CRM itself. Two things it has to know.
--
-- A line of a job's list where a person decides what comes from stock: the CRM leaves it alone.
-- Every line there is today counts as one the CRM looks after.
ALTER TABLE "JobEquipment" ADD COLUMN "stockByHand" BOOLEAN NOT NULL DEFAULT false;

-- The state a warehouse serves, such as "NSW": the CRM keeps its stock by itself for jobs in that
-- state only. Empty: for jobs anywhere, as every warehouse has been until now.
ALTER TABLE "Warehouse" ADD COLUMN "state" TEXT NOT NULL DEFAULT '';

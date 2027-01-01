-- How a customer was followed up, said with one press, is an entry of the timeline of its own kind.
-- A version of the proposal notes when the customer, who has it, asked for changes: the order is at
-- the design again until the next version goes out.
-- This only adds. Orders and versions that are there keep everything they have.
ALTER TYPE "ActivityType" ADD VALUE 'FOLLOW_UP';
ALTER TABLE "Quote" ADD COLUMN "changesWantedAt" TIMESTAMP(3);

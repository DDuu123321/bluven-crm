-- A deposit that was confirmed with a wrong amount or day could not be put right. Operations and
-- finance can correct what was received from now on: the amount, the day and the bank's reference.
-- These two say when that was done last and by whom. What sales recorded stays as it was.
--
-- Empty for every deposit until today: none of them was corrected.
ALTER TABLE "Deposit" ADD COLUMN "correctedAt" TIMESTAMP(3);
ALTER TABLE "Deposit" ADD COLUMN "correctedById" TEXT;

ALTER TABLE "Deposit" ADD CONSTRAINT "Deposit_correctedById_fkey" FOREIGN KEY ("correctedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

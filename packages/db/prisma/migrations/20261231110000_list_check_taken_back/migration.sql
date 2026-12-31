-- "Mark the list as checked" is one click, and it opens ordering and booking for the job. It
-- can be taken back from now on. What the click overwrote is kept beside it: why the list was to
-- be checked, and when, by whom and against which reading it was checked before.
--
-- Empty for every list checked until today: one of them that is taken back is to be checked
-- again without a reason given.
ALTER TABLE "OpsJob" ADD COLUMN "listCheckBefore" JSONB;

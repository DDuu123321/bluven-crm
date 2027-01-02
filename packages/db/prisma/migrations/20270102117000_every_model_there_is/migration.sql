-- The models there are. Every panel, inverter and battery on the official lists of approved
-- products stands in the catalogue, so that it can be found, ordered and counted without being typed
-- in first. What the company works with itself is told apart from the rest ("inUse").
-- This only adds columns. Every entry there is today counts as in use.
ALTER TABLE "Equipment"
  ADD COLUMN "series" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "maker" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "modelKey" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "listKey" TEXT,
  ADD COLUMN "approvedUntil" DATE,
  ADD COLUMN "inUse" BOOLEAN NOT NULL DEFAULT true;

CREATE UNIQUE INDEX "Equipment_listKey_key" ON "Equipment"("listKey");
CREATE INDEX "Equipment_modelKey_idx" ON "Equipment"("modelKey");

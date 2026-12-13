-- What the 1 December meeting settled for the time after the hand-over: whether a job comes with
-- a rebate, what is noted about the rebate, a list of electricians to choose from, and the
-- customer's agreement to the installation date.

ALTER TABLE "Order" ADD COLUMN "hasRebate" BOOLEAN;

CREATE TABLE "Installer" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "contact" TEXT NOT NULL DEFAULT '',
    "licence" TEXT NOT NULL DEFAULT '',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,

    CONSTRAINT "Installer_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "OpsJob"
    ADD COLUMN "installerId" TEXT,
    ADD COLUMN "installDateConfirmedAt" TIMESTAMP(3),
    ADD COLUMN "installDateConfirmedById" TEXT,
    ADD COLUMN "rebateAmountCents" INTEGER,
    ADD COLUMN "rebateMethod" TEXT,
    ADD COLUMN "rebateReceivedAt" TIMESTAMP(3),
    ADD COLUMN "rebateReceivedById" TEXT;

-- The names typed on jobs so far become the first entries of the list: one per name, whatever
-- its capitals and spaces, with a licence number where one was typed next to it.
INSERT INTO "Installer" ("id", "name", "licence")
SELECT 'ins_' || upper(replace(gen_random_uuid()::text, '-', '')), min(btrim("installerName")), coalesce(max(nullif(btrim("electricianLicence"), '')), '')
FROM "OpsJob"
WHERE btrim("installerName") <> ''
GROUP BY lower(btrim("installerName"));

UPDATE "OpsJob" j
SET "installerId" = i."id"
FROM "Installer" i
WHERE btrim(j."installerName") <> '' AND lower(btrim(j."installerName")) = lower(i."name");

ALTER TABLE "OpsJob" DROP COLUMN "installerName", DROP COLUMN "electricianLicence";

CREATE INDEX "OpsJob_installerId_idx" ON "OpsJob"("installerId");

ALTER TABLE "OpsJob" ADD CONSTRAINT "OpsJob_installerId_fkey" FOREIGN KEY ("installerId") REFERENCES "Installer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

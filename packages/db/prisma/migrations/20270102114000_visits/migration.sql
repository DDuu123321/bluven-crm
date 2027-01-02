-- Every visit to a property as a record of its own: the installation, coming back to finish it, and
-- visits after the sale. Each change of a day is kept with who wanted it.
-- This only adds. A job that has a day or an electrician starts with the visit of its installation;
-- its day, its electrician and the customer's word stay on the job as well, where they are changed.
CREATE TABLE "Visit" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "requestId" TEXT,
    "deviceId" TEXT,
    "day" DATE,
    "installerId" TEXT,
    "task" TEXT NOT NULL DEFAULT '',
    "agreedAt" TIMESTAMP(3),
    "agreedById" TEXT,
    "agreedOnPage" BOOLEAN NOT NULL DEFAULT false,
    "takenAt" TIMESTAMP(3),
    "wishBy" TEXT,
    "wishDay" DATE,
    "wishNote" TEXT NOT NULL DEFAULT '',
    "wishAt" TIMESTAMP(3),
    "saidDoneAt" TIMESTAMP(3),
    "saidDoneOn" DATE,
    "saidComeBack" BOOLEAN NOT NULL DEFAULT false,
    "saidNote" TEXT NOT NULL DEFAULT '',
    "state" TEXT NOT NULL DEFAULT 'BOOKED',
    "doneOn" DATE,
    "outcome" TEXT NOT NULL DEFAULT '',
    "closedAt" TIMESTAMP(3),
    "closedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Visit_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "Visit_orderId_idx" ON "Visit"("orderId");
CREATE INDEX "Visit_requestId_idx" ON "Visit"("requestId");
CREATE INDEX "Visit_deviceId_idx" ON "Visit"("deviceId");
CREATE INDEX "Visit_installerId_idx" ON "Visit"("installerId");
CREATE INDEX "Visit_state_day_idx" ON "Visit"("state", "day");
ALTER TABLE "Visit" ADD CONSTRAINT "Visit_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Visit" ADD CONSTRAINT "Visit_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "ServiceRequest"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Visit" ADD CONSTRAINT "Visit_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "InstalledDevice"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Visit" ADD CONSTRAINT "Visit_installerId_fkey" FOREIGN KEY ("installerId") REFERENCES "Installer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "VisitMove" (
    "id" TEXT NOT NULL,
    "visitId" TEXT NOT NULL,
    "fromDay" DATE NOT NULL,
    "toDay" DATE,
    "reason" TEXT NOT NULL DEFAULT '',
    "note" TEXT NOT NULL DEFAULT '',
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "byId" TEXT,

    CONSTRAINT "VisitMove_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "VisitMove_visitId_idx" ON "VisitMove"("visitId");
CREATE INDEX "VisitMove_at_idx" ON "VisitMove"("at");
ALTER TABLE "VisitMove" ADD CONSTRAINT "VisitMove_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "Visit"("id") ON DELETE CASCADE ON UPDATE CASCADE;

INSERT INTO "Visit" ("id", "orderId", "kind", "day", "installerId", "agreedAt", "agreedById", "state", "doneOn", "closedAt", "closedById", "createdAt", "updatedAt")
SELECT
  'vis_' || substr(j."orderId", 5),
  j."orderId",
  'INSTALL',
  j."installDate",
  j."installerId",
  j."installDateConfirmedAt",
  j."installDateConfirmedById",
  CASE WHEN o."jobDoneAt" IS NOT NULL THEN 'DONE' WHEN o."sideState" = 'CANCELLED' THEN 'CANCELLED' ELSE 'BOOKED' END,
  CASE WHEN o."jobDoneAt" IS NOT NULL THEN j."commissionedOn" END,
  CASE WHEN o."jobDoneAt" IS NOT NULL THEN o."jobDoneAt" WHEN o."sideState" = 'CANCELLED' THEN o."cancelledAt" END,
  CASE WHEN o."jobDoneAt" IS NOT NULL THEN o."jobDoneById" END,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM "OpsJob" j
JOIN "Order" o ON o."id" = j."orderId"
WHERE j."installDate" IS NOT NULL OR j."installerId" IS NOT NULL;

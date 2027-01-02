-- Two pages that are opened without signing in: the customer's page of their order, and the sheet an
-- electrician has of one visit. For each file somebody can say whether it is shown there. A warehouse
-- gets its address, for the electrician who picks goods up. A request can come from the customer's
-- page.
-- This only adds.
ALTER TYPE "RequestChannel" ADD VALUE 'PAGE';
ALTER TABLE "Document" ADD COLUMN "forCustomer" BOOLEAN;
ALTER TABLE "Document" ADD COLUMN "forElectrician" BOOLEAN;
ALTER TABLE "Warehouse" ADD COLUMN "address" TEXT NOT NULL DEFAULT '';

CREATE TABLE "ShareLink" (
    "id" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "visitId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,
    "openedAt" TIMESTAMP(3),
    "opens" INTEGER NOT NULL DEFAULT 0,
    "endedAt" TIMESTAMP(3),
    "endedById" TEXT,

    CONSTRAINT "ShareLink_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ShareLink_token_key" ON "ShareLink"("token");
CREATE UNIQUE INDEX "ShareLink_visitId_key" ON "ShareLink"("visitId");
CREATE INDEX "ShareLink_orderId_kind_idx" ON "ShareLink"("orderId", "kind");
ALTER TABLE "ShareLink" ADD CONSTRAINT "ShareLink_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ShareLink" ADD CONSTRAINT "ShareLink_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "Visit"("id") ON DELETE CASCADE ON UPDATE CASCADE;

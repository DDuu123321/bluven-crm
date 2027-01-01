-- Where the goods of a job are, step by step: on their way to a warehouse, on their way to the
-- customer, or at the customer's. A job keeps the day its equipment was delivered. A purchase
-- order says where its goods are to go: a warehouse, or straight to the customer. Goods can be
-- brought over from one warehouse to another, or to the customer, for a job that needs them. A
-- warehouse can serve the jobs of several states. A line of a job's list that a person took off its
-- catalogue entry is not matched to one by itself again.
-- This only adds. The states a warehouse serves start as the one state it had, which stays as it is.
ALTER TABLE "OpsJob" ADD COLUMN "deliveredOn" DATE;
ALTER TABLE "OpsJob" ADD COLUMN "deliveredAt" TIMESTAMP(3);
ALTER TABLE "OpsJob" ADD COLUMN "deliveredById" TEXT;

ALTER TABLE "PurchaseOrder" ADD COLUMN "shipTo" TEXT;
ALTER TABLE "PurchaseOrder" ADD COLUMN "shipToWarehouseId" TEXT;
CREATE INDEX "PurchaseOrder_shipToWarehouseId_idx" ON "PurchaseOrder"("shipToWarehouseId");
ALTER TABLE "PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_shipToWarehouseId_fkey" FOREIGN KEY ("shipToWarehouseId") REFERENCES "Warehouse"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Warehouse" ADD COLUMN "states" TEXT[] DEFAULT ARRAY[]::TEXT[];
UPDATE "Warehouse" SET "states" = ARRAY["state"] WHERE "state" <> '';

ALTER TABLE "JobEquipment" ADD COLUMN "matchByHand" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "StockTransfer" (
    "id" TEXT NOT NULL,
    "equipmentId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "orderId" TEXT,
    "fromWarehouseId" TEXT NOT NULL,
    "toWarehouseId" TEXT,
    "sentOn" DATE NOT NULL,
    "expectedOn" DATE,
    "arrivedOn" DATE,
    "arrivedMarkedById" TEXT,
    "note" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,

    CONSTRAINT "StockTransfer_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "StockTransfer_orderId_idx" ON "StockTransfer"("orderId");
CREATE INDEX "StockTransfer_equipmentId_idx" ON "StockTransfer"("equipmentId");
CREATE INDEX "StockTransfer_fromWarehouseId_idx" ON "StockTransfer"("fromWarehouseId");
CREATE INDEX "StockTransfer_toWarehouseId_idx" ON "StockTransfer"("toWarehouseId");
ALTER TABLE "StockTransfer" ADD CONSTRAINT "StockTransfer_equipmentId_fkey" FOREIGN KEY ("equipmentId") REFERENCES "Equipment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StockTransfer" ADD CONSTRAINT "StockTransfer_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "StockTransfer" ADD CONSTRAINT "StockTransfer_fromWarehouseId_fkey" FOREIGN KEY ("fromWarehouseId") REFERENCES "Warehouse"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StockTransfer" ADD CONSTRAINT "StockTransfer_toWarehouseId_fkey" FOREIGN KEY ("toWarehouseId") REFERENCES "Warehouse"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

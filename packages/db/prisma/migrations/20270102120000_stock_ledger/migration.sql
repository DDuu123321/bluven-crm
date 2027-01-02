-- The stock gets a ledger: every time goods come onto a shelf or leave it there is a row, arrivals
-- and goods brought over included, which were read from their own lines until now. And what is kept
-- for the lines of jobs gets a table of its own, so that a line can take from several warehouses and
-- from goods that are still on their way.
-- This only adds: columns to the movements, one table, and rows that say again what is on record
-- already, so that every shelf adds up to what it did before. No row that is there is changed.

ALTER TABLE "StockMovement"
    ADD COLUMN "document" TEXT NOT NULL DEFAULT '',
    ADD COLUMN "purchaseOrderLineId" TEXT,
    ADD COLUMN "transferId" TEXT,
    ADD COLUMN "reversesId" TEXT,
    ADD COLUMN "happenedOn" DATE;

-- The rule for the rows, with the new kinds and with rows that take another back.
ALTER TABLE "StockMovement" DROP CONSTRAINT "StockMovement_reason_check";
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_reason_check" CHECK (
    -- A count says what was on the shelf.
    ("reason" = 'COUNT' AND "orderId" IS NULL AND "counted" IS NOT NULL AND "counted" >= 0 AND "reversesId" IS NULL)
    -- Goods that left for a job, or did not after all.
    OR ("reason" IN ('SENT', 'USED', 'LOST') AND "counted" IS NULL AND (("quantity" < 0 AND "reversesId" IS NULL) OR ("quantity" > 0 AND "reversesId" IS NOT NULL)))
    -- Arrivals, goods that came in and were passed to another job since, and goods brought over.
    -- Whose they are is said by their own line.
    OR ("reason" IN ('RECEIVED', 'PASSED', 'MOVED_OUT', 'MOVED_IN') AND "counted" IS NULL AND "orderId" IS NULL AND "quantity" <> 0)
);

CREATE UNIQUE INDEX "StockMovement_reversesId_key" ON "StockMovement"("reversesId");
CREATE INDEX "StockMovement_purchaseOrderLineId_idx" ON "StockMovement"("purchaseOrderLineId");
CREATE INDEX "StockMovement_transferId_idx" ON "StockMovement"("transferId");
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_purchaseOrderLineId_fkey" FOREIGN KEY ("purchaseOrderLineId") REFERENCES "PurchaseOrderLine"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_transferId_fkey" FOREIGN KEY ("transferId") REFERENCES "StockTransfer"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_reversesId_fkey" FOREIGN KEY ("reversesId") REFERENCES "StockMovement"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

CREATE TABLE "JobStock" (
    "id" TEXT NOT NULL,
    "jobEquipmentId" TEXT NOT NULL,
    "warehouseId" TEXT,
    "purchaseOrderLineId" TEXT,
    "transferId" TEXT,
    "quantity" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "JobStock_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "JobStock_place_check" CHECK (num_nonnulls("warehouseId", "purchaseOrderLineId", "transferId") = 1),
    CONSTRAINT "JobStock_quantity_check" CHECK ("quantity" > 0)
);
CREATE UNIQUE INDEX "JobStock_jobEquipmentId_warehouseId_key" ON "JobStock"("jobEquipmentId", "warehouseId");
CREATE UNIQUE INDEX "JobStock_jobEquipmentId_purchaseOrderLineId_key" ON "JobStock"("jobEquipmentId", "purchaseOrderLineId");
CREATE UNIQUE INDEX "JobStock_jobEquipmentId_transferId_key" ON "JobStock"("jobEquipmentId", "transferId");
CREATE INDEX "JobStock_warehouseId_idx" ON "JobStock"("warehouseId");
CREATE INDEX "JobStock_purchaseOrderLineId_idx" ON "JobStock"("purchaseOrderLineId");
CREATE INDEX "JobStock_transferId_idx" ON "JobStock"("transferId");
ALTER TABLE "JobStock" ADD CONSTRAINT "JobStock_jobEquipmentId_fkey" FOREIGN KEY ("jobEquipmentId") REFERENCES "JobEquipment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "JobStock" ADD CONSTRAINT "JobStock_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "Warehouse"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "JobStock" ADD CONSTRAINT "JobStock_purchaseOrderLineId_fkey" FOREIGN KEY ("purchaseOrderLineId") REFERENCES "PurchaseOrderLine"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "JobStock" ADD CONSTRAINT "JobStock_transferId_fkey" FOREIGN KEY ("transferId") REFERENCES "StockTransfer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------------------------
-- What is on record already, said in the new rows
-- ---------------------------------------------------------------------------------------------

-- What the lines of jobs take from stock: one warehouse each until now.
INSERT INTO "JobStock" ("id", "jobEquipmentId", "warehouseId", "quantity", "createdAt")
SELECT 'jst_' || upper(substr(md5('kept ' || "id"), 1, 26)), "id", "stockWarehouseId", "fromStock", "createdAt"
FROM "JobEquipment"
WHERE "fromStock" > 0;

-- What came in on purchase orders. The moment it was marked as arrived is in the log, with what was
-- marked. Where the log does not have it: the middle of the day it arrived on, as the business has it.
INSERT INTO "StockMovement" ("id", "equipmentId", "warehouseId", "reason", "quantity", "document", "purchaseOrderLineId", "happenedOn", "createdAt", "createdById")
SELECT 'stk_' || upper(substr(md5('received ' || l."id"), 1, 26)), l."equipmentId", l."arrivedWarehouseId", 'RECEIVED', l."quantity", p."poNumber", l."id", l."arrivedOn",
    COALESCE(
        (SELECT max(a."at") FROM "AuditLog" a
         WHERE a."entityType" = 'PurchaseOrder' AND a."entityId" = p."id" AND a."action" = 'purchase.arrived'
           AND left(a."after" ->> 'arrivedOn', 10) = to_char(l."arrivedOn", 'YYYY-MM-DD')
           AND CASE WHEN jsonb_typeof(a."after" -> 'lines') = 'array' THEN EXISTS (
                   SELECT 1 FROM jsonb_array_elements(a."after" -> 'lines') m WHERE m ->> 'equipment' = e."name" AND m ->> 'quantity' = l."quantity"::text
               ) ELSE false END),
        (SELECT max(a."at") FROM "AuditLog" a
         WHERE a."entityType" = 'PurchaseOrder' AND a."entityId" = p."id" AND a."action" = 'purchase.arrived'
           AND left(a."after" ->> 'arrivedOn', 10) = to_char(l."arrivedOn", 'YYYY-MM-DD')),
        GREATEST(l."createdAt", l."arrivedOn" + interval '2 hours')
    ),
    l."arrivedMarkedById"
FROM "PurchaseOrderLine" l
JOIN "PurchaseOrder" p ON p."id" = l."purchaseOrderId"
JOIN "Equipment" e ON e."id" = l."equipmentId"
WHERE l."arrivedPlace" = 'WAREHOUSE';

-- What was brought over: off the shelf it left from the moment it was entered,
INSERT INTO "StockMovement" ("id", "equipmentId", "warehouseId", "reason", "quantity", "note", "transferId", "happenedOn", "createdAt", "createdById")
SELECT 'stk_' || upper(substr(md5('moved out ' || t."id"), 1, 26)), t."equipmentId", t."fromWarehouseId", 'MOVED_OUT', -t."quantity", COALESCE('To ' || w."name", 'To the customer'), t."id", t."sentOn", t."createdAt", t."createdById"
FROM "StockTransfer" t
LEFT JOIN "Warehouse" w ON w."id" = t."toWarehouseId";

-- and on the other one from the moment it was marked as arrived there.
INSERT INTO "StockMovement" ("id", "equipmentId", "warehouseId", "reason", "quantity", "note", "transferId", "happenedOn", "createdAt", "createdById")
SELECT 'stk_' || upper(substr(md5('moved in ' || t."id"), 1, 26)), t."equipmentId", t."toWarehouseId", 'MOVED_IN', t."quantity", 'From ' || w."name", t."id", t."arrivedOn",
    GREATEST(
        t."createdAt" + interval '1 millisecond',
        COALESCE((SELECT max(a."at") FROM "AuditLog" a WHERE a."entityType" = 'StockTransfer' AND a."entityId" = t."id" AND a."action" = 'stock.transfer_arrived'), t."arrivedOn" + interval '2 hours')
    ),
    t."arrivedMarkedById"
FROM "StockTransfer" t
JOIN "Warehouse" w ON w."id" = t."fromWarehouseId"
WHERE t."arrivedOn" IS NOT NULL AND t."toWarehouseId" IS NOT NULL;

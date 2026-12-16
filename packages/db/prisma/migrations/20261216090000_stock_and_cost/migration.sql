-- Stock, cost and the whole of what the customer bought.
--
-- A job's list now holds every line of the quote: goods, work done on site and fees. Goods can
-- come from purchase orders, from stock at a warehouse, or another way (the electrician brings
-- them, the customer has them). Arrivals say where the goods came in. Stock is kept per warehouse:
-- how much is on the shelf, held for jobs and free is worked out from the arrivals, the units jobs
-- take from stock and the movements stored here (counts, and goods that left for a job). The
-- catalogue carries a purchase price and a weight, and a job carries the costs that are not goods.
--
-- Nothing has been used in earnest before this change. Rows from development that need a
-- warehouse (goods marked as arrived, units taken from stock) are given one created here, so that
-- every rule below holds without exceptions. Goods that came in for a job that is done or
-- cancelled are recorded as having come in on its site: they were used, or stayed with it, and are
-- on no shelf. What jobs still open took from stock is put on that warehouse's shelf by an opening
-- count, so that nothing there starts below zero.

-- ---------------------------------------------------------------------------------------------
-- Warehouses
-- ---------------------------------------------------------------------------------------------

CREATE TABLE "Warehouse" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,

    CONSTRAINT "Warehouse_pkey" PRIMARY KEY ("id")
);

-- Two people adding "Main" and "main" at once would split the stock.
CREATE UNIQUE INDEX "Warehouse_name_lower_key" ON "Warehouse" (lower("name"));

-- ---------------------------------------------------------------------------------------------
-- The catalogue: price and weight
-- ---------------------------------------------------------------------------------------------

ALTER TABLE "Equipment" ADD COLUMN "priceCents" INTEGER,
ADD COLUMN "weightGrams" INTEGER;

ALTER TABLE "Equipment" ADD CONSTRAINT "Equipment_price_check" CHECK ("priceCents" IS NULL OR "priceCents" >= 0);
ALTER TABLE "Equipment" ADD CONSTRAINT "Equipment_weight_check" CHECK ("weightGrams" IS NULL OR "weightGrams" > 0);

-- ---------------------------------------------------------------------------------------------
-- A job's list: every line of the quote
-- ---------------------------------------------------------------------------------------------

ALTER TABLE "JobEquipment" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'GOODS',
ADD COLUMN "text" TEXT NOT NULL DEFAULT '',
ADD COLUMN "source" TEXT NOT NULL DEFAULT 'MANUAL',
ADD COLUMN "stockWarehouseId" TEXT,
ADD COLUMN "otherSupply" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "unitPriceCents" INTEGER,
ALTER COLUMN "equipmentId" DROP NOT NULL;

CREATE INDEX "JobEquipment_stockWarehouseId_idx" ON "JobEquipment"("stockWarehouseId");

ALTER TABLE "JobEquipment" ADD CONSTRAINT "JobEquipment_stockWarehouseId_fkey" FOREIGN KEY ("stockWarehouseId") REFERENCES "Warehouse"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Whether operations is to check the list against the quote, and why: the page says what to look
-- for, which depends on how the list came to need it. Also what the quote's reading listed when the
-- list was last checked, as the reader stored it: a later reading that lists the same, both matched
-- to the catalogue as it stands then, has nothing new to check.
ALTER TABLE "OpsJob" ADD COLUMN "listCheckDue" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "listCheckedAt" TIMESTAMP(3),
ADD COLUMN "listCheckedById" TEXT,
ADD COLUMN "listCheckReason" TEXT,
ADD COLUMN "listCheckedItems" JSONB;

-- ---------------------------------------------------------------------------------------------
-- Where goods arrived, and since when goods ordered for a job are stock
-- ---------------------------------------------------------------------------------------------

-- Goods ordered for a job become stock when the job is cancelled, or its line for them is taken off
-- its list or turns out not to be that entry, whether they were still on order or had come in at a
-- warehouse (what came in on the job's site stays the job's); and when the job is done while they
-- are still on order. The moment is kept: their freight counts in the stock's only for a job closed
-- after it, so that a job done or cancelled before then keeps the figure it had, even when this
-- happens later the same day. The order whose cancellation made them stock counts their freight
-- too, at that same moment.
ALTER TABLE "PurchaseOrderLine" ADD COLUMN "arrivedPlace" TEXT,
ADD COLUMN "arrivedWarehouseId" TEXT,
ADD COLUMN "stockSince" TIMESTAMP(3);

CREATE INDEX "PurchaseOrderLine_arrivedWarehouseId_idx" ON "PurchaseOrderLine"("arrivedWarehouseId");

ALTER TABLE "PurchaseOrderLine" ADD CONSTRAINT "PurchaseOrderLine_arrivedWarehouseId_fkey" FOREIGN KEY ("arrivedWarehouseId") REFERENCES "Warehouse"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------------------------
-- Development rows: a warehouse for what arrived and what was taken from stock
-- ---------------------------------------------------------------------------------------------

-- A job is open, and holds goods at a warehouse, while operations has it and it is neither done
-- nor cancelled. What came in for any other job is on no shelf.
UPDATE "PurchaseOrderLine" SET "arrivedPlace" = 'SITE'
WHERE "arrivedOn" IS NOT NULL
  AND "orderId" IS NOT NULL
  AND NOT EXISTS (
      SELECT 1 FROM "Order" o JOIN "OpsJob" j ON j."orderId" = o."id"
      WHERE o."id" = "PurchaseOrderLine"."orderId" AND o."jobDoneAt" IS NULL AND o."sideState" <> 'CANCELLED'
  );

INSERT INTO "Warehouse" ("id", "name")
SELECT 'whs_migrated', 'Warehouse'
WHERE EXISTS (SELECT 1 FROM "PurchaseOrderLine" WHERE "arrivedOn" IS NOT NULL AND "arrivedPlace" IS NULL)
   OR EXISTS (SELECT 1 FROM "JobEquipment" WHERE "fromStock" > 0);

UPDATE "PurchaseOrderLine" SET "arrivedPlace" = 'WAREHOUSE', "arrivedWarehouseId" = 'whs_migrated' WHERE "arrivedOn" IS NOT NULL AND "arrivedPlace" IS NULL;
UPDATE "JobEquipment" SET "stockWarehouseId" = 'whs_migrated' WHERE "fromStock" > 0;

-- ---------------------------------------------------------------------------------------------
-- The rules the numbers keep
-- ---------------------------------------------------------------------------------------------

ALTER TABLE "JobEquipment" ADD CONSTRAINT "JobEquipment_kind_check" CHECK ("kind" IN ('GOODS', 'WORK', 'FEE'));
ALTER TABLE "JobEquipment" ADD CONSTRAINT "JobEquipment_source_check" CHECK ("source" IN ('QUOTE', 'MANUAL'));
-- Work and fees are not in the catalogue, and nothing of them is supplied.
ALTER TABLE "JobEquipment" ADD CONSTRAINT "JobEquipment_goods_check" CHECK ("kind" = 'GOODS' OR ("equipmentId" IS NULL AND "fromStock" = 0 AND "otherSupply" = 0));
-- Only goods in the catalogue can be taken from stock, and units from stock come from one warehouse.
ALTER TABLE "JobEquipment" ADD CONSTRAINT "JobEquipment_stock_check" CHECK (("fromStock" = 0) = ("stockWarehouseId" IS NULL) AND ("equipmentId" IS NOT NULL OR "fromStock" = 0));
-- No more come another way than the job needs. From stock, a line may take more than that: as
-- many more as were written off for the job, to replace them.
ALTER TABLE "JobEquipment" ADD CONSTRAINT "JobEquipment_quantity_check" CHECK ("quantity" >= 1 AND "fromStock" >= 0 AND "otherSupply" >= 0 AND "otherSupply" <= "quantity");
ALTER TABLE "JobEquipment" ADD CONSTRAINT "JobEquipment_price_check" CHECK ("unitPriceCents" IS NULL OR "unitPriceCents" >= 0);

ALTER TABLE "PurchaseOrderLine" ADD CONSTRAINT "PurchaseOrderLine_place_check" CHECK (
    ("arrivedOn" IS NULL) = ("arrivedPlace" IS NULL)
    AND ("arrivedPlace" IS NULL OR "arrivedPlace" IN ('WAREHOUSE', 'SITE'))
    AND COALESCE("arrivedPlace" = 'WAREHOUSE', false) = ("arrivedWarehouseId" IS NOT NULL)
    -- Goods for stock come in at a warehouse.
    AND ("orderId" IS NOT NULL OR "arrivedPlace" IS DISTINCT FROM 'SITE')
);

-- ---------------------------------------------------------------------------------------------
-- What the stock records besides the lines: counts, and goods that left for a job
-- ---------------------------------------------------------------------------------------------

CREATE TABLE "StockMovement" (
    "id" TEXT NOT NULL,
    "equipmentId" TEXT NOT NULL,
    "warehouseId" TEXT NOT NULL,
    "orderId" TEXT,
    "reason" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "counted" INTEGER,
    "note" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,

    CONSTRAINT "StockMovement_pkey" PRIMARY KEY ("id"),
    -- A count says what was on the shelf; everything else is goods going out for a job.
    CONSTRAINT "StockMovement_reason_check" CHECK (
        ("reason" = 'COUNT' AND "orderId" IS NULL AND "counted" IS NOT NULL AND "counted" >= 0)
        OR ("reason" IN ('SENT', 'USED', 'LOST') AND "quantity" < 0 AND "counted" IS NULL)
    )
);

CREATE INDEX "StockMovement_equipmentId_warehouseId_idx" ON "StockMovement"("equipmentId", "warehouseId");
CREATE INDEX "StockMovement_orderId_idx" ON "StockMovement"("orderId");
CREATE INDEX "StockMovement_warehouseId_createdAt_idx" ON "StockMovement"("warehouseId", "createdAt");

ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_equipmentId_fkey" FOREIGN KEY ("equipmentId") REFERENCES "Equipment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "Warehouse"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Development rows: what open jobs took from stock goes on the shelf of the warehouse created
-- above, as an opening count, so that what they hold there is on it. What is on that shelf: what
-- came in there, and the count.
INSERT INTO "StockMovement" ("id", "equipmentId", "warehouseId", "orderId", "reason", "quantity", "counted", "note")
SELECT 'stk_migrated_' || t."equipmentId", t."equipmentId", 'whs_migrated', NULL, 'COUNT', t."taken",
       (t."taken" + COALESCE((SELECT SUM(l."quantity") FROM "PurchaseOrderLine" l WHERE l."equipmentId" = t."equipmentId" AND l."arrivedWarehouseId" = 'whs_migrated'), 0))::INTEGER,
       'Opening stock: what jobs had taken from stock before stock was kept per warehouse.'
FROM (
    SELECT e."equipmentId", SUM(e."fromStock")::INTEGER AS "taken"
    FROM "JobEquipment" e
    JOIN "Order" o ON o."id" = e."orderId"
    JOIN "OpsJob" j ON j."orderId" = o."id"
    WHERE e."fromStock" > 0 AND e."stockWarehouseId" = 'whs_migrated' AND o."jobDoneAt" IS NULL AND o."sideState" <> 'CANCELLED'
    GROUP BY e."equipmentId"
) t;

-- ---------------------------------------------------------------------------------------------
-- Costs of a job that are not goods
-- ---------------------------------------------------------------------------------------------

CREATE TABLE "JobCost" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "JobCost_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "JobCost_kind_check" CHECK ("kind" IN ('DELIVERY', 'INSTALLATION', 'OTHER')),
    CONSTRAINT "JobCost_amount_check" CHECK ("amountCents" >= 0)
);

CREATE INDEX "JobCost_orderId_idx" ON "JobCost"("orderId");

ALTER TABLE "JobCost" ADD CONSTRAINT "JobCost_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------------------------
-- What the assistant read from the accepted quote, per submission to operations
-- ---------------------------------------------------------------------------------------------

CREATE TABLE "QuoteReading" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "packageId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "documentIds" TEXT[],
    "items" JSONB NOT NULL,
    "notes" TEXT NOT NULL DEFAULT '',
    "model" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,

    CONSTRAINT "QuoteReading_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "QuoteReading_status_check" CHECK ("status" IN ('READ', 'NO_FILE', 'UNREADABLE', 'NOT_A_QUOTE'))
);

CREATE UNIQUE INDEX "QuoteReading_packageId_key" ON "QuoteReading"("packageId");
CREATE INDEX "QuoteReading_orderId_idx" ON "QuoteReading"("orderId");

ALTER TABLE "QuoteReading" ADD CONSTRAINT "QuoteReading_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "QuoteReading" ADD CONSTRAINT "QuoteReading_packageId_fkey" FOREIGN KEY ("packageId") REFERENCES "HandoffPackage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

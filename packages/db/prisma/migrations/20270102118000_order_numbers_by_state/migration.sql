-- Order numbers that begin with the state: "WA-0043". An order can get another number: the state of
-- its address becomes known, or finance puts it in line with the company's own list. It is still
-- found by the numbers it had before, which are kept here.
-- This only adds a table and a column. Every order keeps the number it has today.
ALTER TABLE "Order" ADD COLUMN "orderNoByHand" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "FormerOrderNo" (
    "orderId" TEXT NOT NULL,
    "orderNo" TEXT NOT NULL,
    "until" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FormerOrderNo_pkey" PRIMARY KEY ("orderId","orderNo")
);

CREATE INDEX "FormerOrderNo_orderNo_idx" ON "FormerOrderNo"("orderNo");

ALTER TABLE "FormerOrderNo" ADD CONSTRAINT "FormerOrderNo_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

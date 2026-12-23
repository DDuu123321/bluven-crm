-- The pricing calculation somebody saved for an order, with every figure it was made from.
CREATE TABLE "OrderPricing" (
    "orderId" TEXT NOT NULL,
    "inputs" JSONB NOT NULL,
    "savedAt" TIMESTAMP(3) NOT NULL,
    "savedById" TEXT,

    CONSTRAINT "OrderPricing_pkey" PRIMARY KEY ("orderId")
);

ALTER TABLE "OrderPricing" ADD CONSTRAINT "OrderPricing_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "OrderPricing" ADD CONSTRAINT "OrderPricing_savedById_fkey" FOREIGN KEY ("savedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A change to what was sold, made while operations has the order: what is added or left out, by how
-- much the price changes, and how the customer agreed.
-- This only adds.
CREATE TABLE "Variation" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "quoteId" TEXT,
    "askedBy" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "lines" JSONB NOT NULL DEFAULT '[]',
    "priceCents" INTEGER NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'OPEN',
    "agreedHow" TEXT,
    "agreedName" TEXT NOT NULL DEFAULT '',
    "agreedNote" TEXT NOT NULL DEFAULT '',
    "documentId" TEXT,
    "settledAt" TIMESTAMP(3),
    "settledById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Variation_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "Variation_quoteId_idx" ON "Variation"("quoteId");
CREATE INDEX "Variation_documentId_idx" ON "Variation"("documentId");
CREATE UNIQUE INDEX "Variation_orderId_number_key" ON "Variation"("orderId", "number");
ALTER TABLE "Variation" ADD CONSTRAINT "Variation_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Variation" ADD CONSTRAINT "Variation_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES "Quote"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Variation" ADD CONSTRAINT "Variation_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE SET NULL ON UPDATE CASCADE;

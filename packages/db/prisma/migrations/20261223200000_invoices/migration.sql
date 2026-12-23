-- The invoice of an order, and why it did not go out by itself.
CREATE TABLE "Invoice" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ISSUED',
    "issuedOn" DATE NOT NULL,
    "seller" JSONB NOT NULL,
    "billToName" TEXT NOT NULL,
    "billToAddress" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "payableCents" INTEGER NOT NULL,
    "rebateCents" INTEGER NOT NULL DEFAULT 0,
    "gstCents" INTEGER NOT NULL,
    "documentId" TEXT,
    "automatic" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voidedAt" TIMESTAMP(3),
    "voidedById" TEXT,
    "voidReason" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "Invoice_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Invoice_number_key" ON "Invoice"("number");
CREATE UNIQUE INDEX "Invoice_documentId_key" ON "Invoice"("documentId");
CREATE INDEX "Invoice_orderId_idx" ON "Invoice"("orderId");
CREATE INDEX "Invoice_status_createdAt_idx" ON "Invoice"("status", "createdAt");
-- One that counts per order. Prisma cannot say this in the schema.
CREATE UNIQUE INDEX "Invoice_one_live_per_order" ON "Invoice" ("orderId") WHERE "status" = 'ISSUED';

ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "OpsJob" ADD COLUMN "invoiceHeld" TEXT NOT NULL DEFAULT '';

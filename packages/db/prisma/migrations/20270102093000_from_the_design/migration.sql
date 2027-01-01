-- What the CRM takes from the design tool besides the price. A version of the proposal keeps the
-- equipment its design lists, and an entry of the catalogue keeps which component of the design
-- tool it is, so that the same one is found again. An order keeps the address of the site in its
-- parts, to be offered for the customer's property. A version also keeps the moment the customer
-- accepted it: what they wrote before it is answered by it.
-- This only adds. For a version that is accepted today the moment is the one its signed copy was
-- filed, or else the last time the version was changed.
ALTER TABLE "Equipment" ADD COLUMN "pylonSku" TEXT;
ALTER TABLE "Equipment" ADD COLUMN "brand" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Equipment" ADD COLUMN "model" TEXT NOT NULL DEFAULT '';
CREATE UNIQUE INDEX "Equipment_pylonSku_key" ON "Equipment"("pylonSku");

ALTER TABLE "Quote" ADD COLUMN "equipment" JSONB;
ALTER TABLE "Quote" ADD COLUMN "acceptedAt" TIMESTAMP(3);
UPDATE "Quote" SET "acceptedAt" = COALESCE((SELECT max(c."createdAt") FROM "Contract" c WHERE c."quoteId" = "Quote"."id" AND c."voidedAt" IS NULL), "Quote"."updatedAt") WHERE "isAccepted";

ALTER TABLE "Order" ADD COLUMN "siteAddress" JSONB;

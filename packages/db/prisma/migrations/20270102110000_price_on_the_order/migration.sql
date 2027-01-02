-- What one unit costs on a purchase order, where it is not what the catalogue says: a dear batch then
-- shows in what its job costs.
-- This only adds. An order without prices goes by the catalogue, as all of them did until now.
ALTER TABLE "PurchaseOrderLine" ADD COLUMN "unitPriceCents" INTEGER;

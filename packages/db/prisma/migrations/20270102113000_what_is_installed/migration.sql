-- What is installed at each property: the make and model, the serial numbers, when it was switched on,
-- and for how long the maker stands by it. The catalogue gets the years of each maker and the papers
-- that go with a model. A request can say which piece of equipment it is about.
-- This only adds. The list of a job that is done already is written by the background worker.
ALTER TABLE "Equipment" ADD COLUMN "warrantyYears" INTEGER;
ALTER TABLE "Equipment" ADD COLUMN "outputWarrantyYears" INTEGER;

CREATE TABLE "EquipmentFile" (
    "id" TEXT NOT NULL,
    "equipmentId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "storageKey" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,

    CONSTRAINT "EquipmentFile_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "EquipmentFile_equipmentId_idx" ON "EquipmentFile"("equipmentId");
ALTER TABLE "EquipmentFile" ADD CONSTRAINT "EquipmentFile_equipmentId_fkey" FOREIGN KEY ("equipmentId") REFERENCES "Equipment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "InstalledDevice" (
    "id" TEXT NOT NULL,
    "propertyId" TEXT NOT NULL,
    "orderId" TEXT,
    "equipmentId" TEXT,
    "category" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "serials" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "installedOn" DATE NOT NULL,
    "warrantyFrom" DATE NOT NULL,
    "warrantyYears" INTEGER,
    "outputWarrantyYears" INTEGER,
    "state" TEXT NOT NULL DEFAULT 'IN_USE',
    "endedOn" DATE,
    "replacesId" TEXT,
    "replacedSerials" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "note" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InstalledDevice_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "InstalledDevice_propertyId_idx" ON "InstalledDevice"("propertyId");
CREATE INDEX "InstalledDevice_orderId_idx" ON "InstalledDevice"("orderId");
CREATE INDEX "InstalledDevice_equipmentId_idx" ON "InstalledDevice"("equipmentId");
CREATE INDEX "InstalledDevice_state_installedOn_idx" ON "InstalledDevice"("state", "installedOn");
ALTER TABLE "InstalledDevice" ADD CONSTRAINT "InstalledDevice_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "InstalledDevice" ADD CONSTRAINT "InstalledDevice_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "InstalledDevice" ADD CONSTRAINT "InstalledDevice_equipmentId_fkey" FOREIGN KEY ("equipmentId") REFERENCES "Equipment"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "InstalledDevice" ADD CONSTRAINT "InstalledDevice_replacesId_fkey" FOREIGN KEY ("replacesId") REFERENCES "InstalledDevice"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "ServiceRequest" ADD COLUMN "deviceId" TEXT;
ALTER TABLE "ServiceRequest" ADD CONSTRAINT "ServiceRequest_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "InstalledDevice"("id") ON DELETE SET NULL ON UPDATE CASCADE;

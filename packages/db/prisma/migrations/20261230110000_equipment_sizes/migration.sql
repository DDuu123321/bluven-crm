-- How large a panel or a battery of the catalogue is, so that the pricing calculator can take the
-- size of a system and its purchase prices from the models chosen. New columns, empty for every entry.
ALTER TABLE "Equipment" ADD COLUMN "watts" INTEGER,
ADD COLUMN "usableWh" INTEGER,
ADD COLUMN "nominalWh" INTEGER;
